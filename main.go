//go:build windows

// MDLite – lengvas Markdown skaitytuvas ir redaktorius (Win32 langas + WebView2).
package main

import (
	"bytes"
	"compress/gzip"
	"embed"
	"encoding/json"
	"io"
	"log"
	"mime"
	"net/url"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
	"unsafe"

	"github.com/wailsapp/go-webview2/pkg/edge"
	"golang.org/x/sys/windows"
)

//go:embed assets/*.gz
var assets embed.FS

const (
	appName  = "MDLite"
	origin   = "http://mdlite.localhost/"
	csp      = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' https: http: data: blob:; media-src 'self' https: http: data:; form-action 'none'; base-uri 'none'; frame-src 'none'"
	wmQueue  = wmApp + 1 // žinutės iš puslapio
	wmChange = wmApp + 2 // failas pakeistas diske
	wmDone   = wmApp + 3 // baigtas darbas fone
)

type request struct {
	ID    int    `json:"id"`
	Op    string `json:"op"`
	Path  string `json:"path"`
	Text  string `json:"text"`
	EOL   string `json:"eol"`
	Enc   string `json:"enc"`
	Force bool   `json:"force"`
	On    bool   `json:"on"`
}

type document struct {
	Path string `json:"path"`
	Name string `json:"name"`
	Text string `json:"text"`
	EOL  string `json:"eol"`
	Enc  string `json:"enc"`
	New  bool   `json:"new,omitempty"`
	Err  string `json:"err,omitempty"`
}

type state struct {
	X, Y, W, H int32
	Max, Dark  bool
}

var (
	hwnd    uintptr
	web     *edge.Chromium
	loaded  bool
	closing bool
	dirty   bool
	st      state
	dataDir string
	queue   []request
	done    chan func() = make(chan func(), 16)

	mu       sync.Mutex // saugo curPath ir curStat (juos skaito stebėjimo gija)
	curPath  string
	curStat  fileStat
	startArg string

	browserArgs string // tik testų surinkimui (-X main.browserArgs)
)

type fileStat struct {
	mod  time.Time
	size int64
	ok   bool
}

func statOf(p string) fileStat {
	if fi, err := os.Stat(p); err == nil && !fi.IsDir() {
		return fileStat{fi.ModTime(), fi.Size(), true}
	}
	return fileStat{}
}

func main() {
	runtime.LockOSThread()
	windows.CoInitializeEx(0, windows.COINIT_APARTMENTTHREADED)

	for i, a := range os.Args[1:] {
		if p, err := filepath.Abs(a); err == nil {
			if i == 0 {
				startArg = p
			} else {
				spawn(p)
			}
		}
	}
	base, err := os.UserCacheDir() // %LOCALAPPDATA%
	if err != nil {
		base = os.TempDir()
	}
	dataDir = filepath.Join(base, appName)
	os.MkdirAll(dataDir, 0o755)
	loadState()

	hwnd = createWindow()
	web = edge.NewChromium()
	web.DataPath = filepath.Join(dataDir, "WebView2")
	if browserArgs != "" {
		web.AdditionalBrowserArgs = []string{browserArgs}
	}
	web.SetErrorCallback(func(err error) {
		log.Print("webview2: ", err)
		if loaded {
			return // smulki klaida neturi uždaryti programos su neįrašytu tekstu
		}
		if closing {
			os.Exit(0) // langas uždarytas dar nespėjus pasileisti
		}
		messageBox("Nepavyko paleisti WebView2: "+err.Error()+
			"\n\nJei WebView2 neįdiegtas, atsisiųskite jį iš Microsoft:\nhttps://go.microsoft.com/fwlink/p/?LinkId=2124703", mbIconError)
		os.Exit(1)
	})
	web.SetGlobalPermission(edge.CoreWebView2PermissionStateDeny)
	web.MessageCallback = func(m string, _ *edge.ICoreWebView2, a *edge.ICoreWebView2WebMessageReceivedEventArgs) {
		onMessage(m, a, "")
	}
	web.MessageWithAdditionalObjectsCallback = func(m string, _ *edge.ICoreWebView2, a *edge.ICoreWebView2WebMessageReceivedEventArgs) {
		onMessage(m, a, droppedPath(a))
	}
	web.WebResourceRequestedCallback = serve
	web.ProcessFailedCallback = func(*edge.ICoreWebView2, *edge.ICoreWebView2ProcessFailedEventArgs) {
		dirty = false
		messageBox("WebView2 procesas netikėtai sustojo. Uždarykite ir paleiskite programą iš naujo.", mbIconError)
	}
	web.Embed(hwnd)
	if s, err := web.GetSettings(); err == nil {
		s.PutAreDevToolsEnabled(false)
		s.PutIsStatusBarEnabled(false)
		s.PutAreBrowserAcceleratorKeysEnabled(false)
		s.PutIsZoomControlEnabled(false)
		s.PutAreHostObjectsAllowed(false)
		s.PutIsSwipeNavigationEnabled(false)
	}
	setDark(st.Dark)
	web.AddWebResourceRequestedFilter(origin+"*", edge.COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL)
	web.Resize()
	loaded = true
	web.Navigate(origin + "index.html")
	web.Focus()

	go watch()
	go cleanOld()
	messageLoop()
}

func spawn(args ...string) {
	if exe, err := os.Executable(); err == nil {
		if c := exec.Command(exe, args...); c.Start() == nil {
			c.Process.Release()
		}
	}
}

// ---------- puslapio resursai ----------

func serve(req *edge.ICoreWebView2WebResourceRequest, args *edge.ICoreWebView2WebResourceRequestedEventArgs) {
	uri, _ := req.GetUri()
	u, err := url.Parse(uri)
	if err != nil {
		return
	}
	name := strings.TrimPrefix(u.Path, "/")
	var body []byte
	ctype, code := "application/octet-stream", 200
	if name == "local" {
		// Vietiniai paveikslėliai ir medija, į kuriuos rodo dokumentas.
		p, ok := resolve(u.Query().Get("p"))
		ctype = mime.TypeByExtension(strings.ToLower(filepath.Ext(p)))
		if t, _, _ := strings.Cut(ctype, "/"); ok && (t == "image" || t == "video" || t == "audio") {
			body, err = os.ReadFile(p)
			ok = err == nil
		} else {
			ok = false
		}
		if !ok {
			body, code, ctype = nil, 404, "text/plain"
		}
	} else if z, e := assets.ReadFile("assets/" + path.Base(name) + ".gz"); e == nil {
		if r, e := gzip.NewReader(bytes.NewReader(z)); e == nil {
			body, _ = io.ReadAll(r)
		}
		switch path.Ext(name) {
		case ".html":
			ctype = "text/html; charset=utf-8"
		case ".js":
			ctype = "text/javascript; charset=utf-8"
		case ".css":
			ctype = "text/css; charset=utf-8"
		case ".woff2":
			ctype = "font/woff2"
		}
	} else {
		code = 404
	}
	head := "Content-Type: " + ctype + "\r\nX-Content-Type-Options: nosniff\r\nCache-Control: no-store\r\nContent-Security-Policy: " + csp
	reason := "OK"
	if code != 200 {
		reason = "Not Found"
	}
	resp, err := web.Environment().CreateWebResourceResponse(body, code, reason, head)
	if err != nil {
		return
	}
	defer resp.Release()
	args.PutResponse(resp)
}

func isUNC(p string) bool {
	return len(p) > 1 && (p[0] == '\\' || p[0] == '/') && (p[1] == '\\' || p[1] == '/')
}

// resolve paverčia dokumente nurodytą kelią absoliučiu. Tinklo (UNC) kelių
// neleidžia, nebent pats dokumentas yra toje pačioje tinklo vietoje:
// kitaip svetimas .md galėtų priversti Windows jungtis prie svetimo serverio.
func resolve(ref string) (string, bool) {
	if ref == "" {
		return "", false
	}
	mu.Lock()
	doc := curPath
	mu.Unlock()
	if l := strings.ToLower(ref); strings.HasPrefix(l, "file:") {
		ref = ref[5:]
		if strings.HasPrefix(ref, "///") {
			ref = ref[3:]
		}
	}
	p := filepath.FromSlash(ref)
	if !isUNC(p) && filepath.VolumeName(p) == "" {
		if doc == "" {
			return "", false
		}
		if strings.HasPrefix(p, `\`) {
			p = filepath.VolumeName(doc) + p
		} else {
			p = filepath.Join(filepath.Dir(doc), p)
		}
	}
	p = filepath.Clean(p)
	// Tik paprastas diskas (X:) arba ta pati vieta kaip dokumento; atmeta ir \\?\, \??\ formas.
	vol := filepath.VolumeName(p)
	drive := len(vol) == 2 && vol[1] == ':'
	if !drive && (doc == "" || !strings.EqualFold(vol, filepath.VolumeName(doc))) {
		return "", false
	}
	return p, filepath.IsAbs(p)
}

// ---------- žinutės iš puslapio ----------

func droppedPath(a *edge.ICoreWebView2WebMessageReceivedEventArgs) string {
	objs, err := a.GetAdditionalObjects()
	if err != nil || objs == nil {
		return ""
	}
	defer objs.Release()
	if n, _ := objs.GetCount(); n == 0 {
		return ""
	}
	o, err := objs.GetValueAtIndex(0)
	if err != nil || o == nil {
		return ""
	}
	f := (*edge.ICoreWebView2File)(unsafe.Pointer(o))
	defer f.Release()
	p, _ := f.GetPath()
	return p
}

// onMessage tik įdeda į eilę: modalinio dialogo negalima atidaryti WebView2 įvykio viduje.
func onMessage(m string, a *edge.ICoreWebView2WebMessageReceivedEventArgs, dropped string) {
	if src, err := a.GetSource(); err != nil || !strings.HasPrefix(src, origin) {
		return
	}
	var r request
	if json.Unmarshal([]byte(m), &r) != nil {
		return
	}
	if r.Op == "drop" {
		r.Path = dropped
	}
	queue = append(queue, r)
	post(wmQueue)
}

func drain() {
	for len(queue) > 0 {
		r := queue[0]
		queue = queue[1:]
		switch r.Op { // tinklo darbai – fone, kad langas nesustingtų
		case "updateCheck":
			background(r.ID, func() any { return checkUpdate() })
		case "updateInstall":
			background(r.ID, func() any { return installUpdate() })
		default:
			reply(r.ID, handle(r))
		}
	}
}

func background(id int, f func() any) {
	go func() {
		v := f()
		done <- func() { reply(id, v) }
		post(wmDone)
	}()
}

func reply(id int, v any) {
	if id == 0 {
		return
	}
	j, _ := json.Marshal(v)
	web.Eval("__reply(" + itoa(id) + "," + string(j) + ")")
}

func handle(r request) any {
	switch r.Op {
	case "ready":
		if startArg != "" {
			p := startArg
			startArg = ""
			return open(p)
		}
		mu.Lock()
		p := curPath
		mu.Unlock()
		if p != "" {
			return open(p)
		}
		return nil
	case "open":
		if p := fileDialog(false, ""); p != "" {
			return open(p)
		}
		return nil
	case "openPath", "drop":
		if r.Path == "" {
			return nil
		}
		return open(r.Path)
	case "link": // santykinė nuoroda dokumente
		p, ok := resolve(r.Path)
		if !ok {
			return document{Err: "Nuorodos atidaryti negalima: " + r.Path}
		}
		if _, err := os.Stat(p); err != nil {
			return document{Err: "Failas nerastas: " + p}
		}
		if isMarkdown(p) {
			return document{Path: p}
		}
		reveal(p) // kitų failų nevykdom, tik parodom aplanke
		return nil
	case "new":
		setCurrent("")
		return nil
	case "save":
		return save(r)
	case "saveAs":
		mu.Lock()
		def := curPath
		mu.Unlock()
		p := fileDialog(true, def)
		if p == "" {
			return nil
		}
		r.Path, r.Force = p, true
		return save(r)
	case "confirm":
		return messageBox(r.Text, mbYesNoCancel|mbIconWarning)
	case "ask":
		return messageBox(r.Text, mbYesNo|mbIconWarning)
	case "dirty":
		dirty = r.On
		setTitle(r.Text)
	case "theme":
		st.Dark = r.On
		setDark(r.On)
	case "external":
		if u, err := url.Parse(r.Path); err == nil {
			switch strings.ToLower(u.Scheme) {
			case "http", "https", "mailto":
				shellOpen(u.String())
			}
		}
	case "reveal":
		mu.Lock()
		p := curPath
		mu.Unlock()
		if p != "" {
			reveal(p)
		}
	case "window":
		if r.Path != "" {
			spawn(r.Path)
		} else {
			spawn()
		}
	case "assoc":
		if err := associate(r.On); err != nil {
			return err.Error()
		}
		return ""
	case "version":
		return version
	case "restart":
		mu.Lock()
		p := curPath
		mu.Unlock()
		dirty = false
		saveState()
		if p != "" {
			spawn(p)
		} else {
			spawn()
		}
		post(wmClose)
	case "quit":
		dirty = false
		post(wmClose)
	}
	return nil
}

func isMarkdown(p string) bool {
	switch strings.ToLower(filepath.Ext(p)) {
	case ".md", ".markdown", ".mdown", ".mkd", ".mdx", ".txt":
		return true
	}
	return false
}

func setCurrent(p string) {
	mu.Lock()
	curPath = p
	curStat = fileStat{}
	if p != "" {
		curStat = statOf(p)
	}
	mu.Unlock()
}

func open(p string) document {
	if a, err := filepath.Abs(p); err == nil {
		p = a
	}
	s := statOf(p)
	d, err := read(p)
	if os.IsNotExist(err) {
		d = document{Path: p, Name: filepath.Base(p), EOL: "\r\n", Enc: "UTF-8", New: true}
	} else if err != nil {
		return document{Path: p, Err: "Nepavyko atidaryti " + p + ": " + err.Error()}
	}
	mu.Lock()
	curPath, curStat = p, s
	mu.Unlock()
	return d
}

func save(r request) any {
	mu.Lock()
	defer mu.Unlock()
	p := r.Path
	if p == "" {
		p = curPath
	}
	if !r.Force && statOf(p) != curStat {
		return map[string]any{"conflict": true}
	}
	if err := os.WriteFile(p, encode(r.Text, r.EOL, r.Enc), 0o644); err != nil {
		return document{Err: "Nepavyko įrašyti: " + err.Error()}
	}
	curPath, curStat = p, statOf(p)
	enc := r.Enc
	if enc == "ANSI" {
		enc = "UTF-8"
	}
	return document{Path: p, Name: filepath.Base(p), EOL: r.EOL, Enc: enc}
}

// watch kartą per sekundę tikrina, ar failo nepakeitė kita programa.
func watch() {
	for {
		time.Sleep(time.Second)
		mu.Lock()
		p, old := curPath, curStat
		mu.Unlock()
		if p == "" {
			continue
		}
		now := statOf(p)
		if !now.ok || now == old {
			continue
		}
		time.Sleep(150 * time.Millisecond) // palaukiam, kol rašymas baigsis
		now = statOf(p)
		mu.Lock()
		send := now.ok && curPath == p && curStat == old
		if send {
			curStat = now
		}
		mu.Unlock()
		if send {
			post(wmChange)
		}
	}
}

func fileChanged() {
	mu.Lock()
	p := curPath
	mu.Unlock()
	if d, err := read(p); err == nil {
		j, _ := json.Marshal(d)
		web.Eval("__changed(" + string(j) + ")")
	}
}

// ---------- lango būsena ----------

func loadState() {
	st = state{W: 1180, H: 800, X: -1, Y: -1, Dark: systemDark()}
	if b, err := os.ReadFile(filepath.Join(dataDir, "window.json")); err == nil {
		json.Unmarshal(b, &st)
	}
	if st.W < 420 || st.H < 300 {
		st.W, st.H = 1180, 800
	}
}

func saveState() {
	readPlacement()
	if b, err := json.Marshal(st); err == nil {
		os.WriteFile(filepath.Join(dataDir, "window.json"), b, 0o644)
	}
}
