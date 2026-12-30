//go:build windows

package main

import (
	"crypto/sha256"
	"debug/pe"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Nustatoma renkant: -ldflags "-X main.version=1.2.3". Adresai keičiami tik testams.
var (
	version    = "0.0.0"
	releaseAPI = "https://api.github.com/repos/teibaz/md_light_editor/releases/latest"
	assetBase  = "https://github.com/teibaz/md_light_editor/releases/download/"
	homePage   = "https://github.com/teibaz/md_light_editor/releases"
)

const maxDownload = 100 << 20

type release struct {
	Version string `json:"version"`
	Page    string `json:"page"`
	Newer   bool   `json:"newer"`
	Err     string `json:"err,omitempty"`
	asset   string
	digest  string
	size    int64
}

// checkUpdate klausia GitHub, kokia naujausia išleista versija. Siunčiamas tik programos pavadinimas ir versija.
func checkUpdate() release {
	b, err := httpGet(releaseAPI, 4<<20)
	if err != nil {
		return release{Err: err.Error()}
	}
	r, err := parseRelease(b)
	if err != nil {
		return release{Err: err.Error()}
	}
	r.Newer = r.asset != "" && newer(r.Version, version) // leidimas be failo dar nebaigtas
	return r
}

func parseRelease(b []byte) (release, error) {
	var g struct {
		Tag    string `json:"tag_name"`
		Assets []struct {
			Name   string `json:"name"`
			URL    string `json:"browser_download_url"`
			Size   int64  `json:"size"`
			Digest string `json:"digest"`
		} `json:"assets"`
	}
	if err := json.Unmarshal(b, &g); err != nil {
		return release{}, errors.New("nesuprastas GitHub atsakymas")
	}
	r := release{Version: strings.TrimPrefix(g.Tag, "v"), Page: homePage}
	if _, ok := parseVersion(r.Version); !ok {
		return release{}, errors.New("nesuprasta versija: " + g.Tag)
	}
	for _, a := range g.Assets {
		if a.Name == "MDLite.exe" {
			r.asset, r.size = a.URL, a.Size
			r.digest, _ = strings.CutPrefix(a.Digest, "sha256:")
		}
	}
	return r, nil
}

func parseVersion(s string) (v [3]int, ok bool) {
	p := strings.Split(s, ".")
	if len(p) != 3 {
		return v, false
	}
	for i, x := range p {
		n, err := strconv.Atoi(x)
		if err != nil || n < 0 {
			return v, false
		}
		v[i] = n
	}
	return v, true
}

func newer(a, b string) bool {
	x, ok := parseVersion(a)
	y, ok2 := parseVersion(b)
	if !ok || !ok2 {
		return false
	}
	for i := range x {
		if x[i] != y[i] {
			return x[i] > y[i]
		}
	}
	return false
}

// installUpdate atsisiunčia, patikrina ir sukeičia .exe. Veikianti programa lieka atmintyje, kol persileidžia.
func installUpdate() string {
	r := checkUpdate()
	if r.Err != "" {
		return r.Err
	}
	if !r.Newer {
		return "naujesnės versijos dar nėra"
	}
	if !strings.HasPrefix(r.asset, assetBase) || len(r.digest) != 64 || r.size <= 0 || r.size > maxDownload {
		return "leidime trūksta MDLite.exe arba jo kontrolinės sumos"
	}
	b, err := httpGet(r.asset, r.size+1)
	if err != nil {
		return err.Error()
	}
	sum := sha256.Sum256(b)
	if int64(len(b)) != r.size || !strings.EqualFold(hex.EncodeToString(sum[:]), r.digest) || b[0] != 'M' || b[1] != 'Z' {
		return "atsisiųstas failas sugadintas (nesutampa kontrolinė suma)"
	}
	exe, err := os.Executable()
	if err != nil {
		return err.Error()
	}
	if err := swapExe(exe, b); err != nil {
		return err.Error()
	}
	return ""
}

func swapExe(exe string, b []byte) error {
	id := fmt.Sprintf("%d", os.Getpid())
	next, old := exe+".new-"+id, exe+".old-"+id
	if err := os.WriteFile(next, b, 0o755); err != nil {
		return fmt.Errorf("programos aplanke negalima rašyti: %w", err)
	}
	defer os.Remove(next)
	// Jei dabartinė versija pasirašyta, nauja privalo turėti galiojantį to paties leidėjo parašą.
	// Klaida tikrinant reiškia „ne“: neaiškus parašas nelaikomas nepasirašytu.
	who, err := signer(exe)
	if err != nil {
		return err
	}
	if who != "" {
		if got, err := signer(next); err != nil || got != who {
			return errors.New("nauja versija nepasirašyta to paties leidėjo")
		}
	}
	if err := os.Rename(exe, old); err != nil {
		return err
	}
	if err := os.Rename(next, exe); err != nil {
		os.Rename(old, exe)
		return err
	}
	return nil
}

// cleanOld ištrina ankstesnes versijas, kurių nebenaudoja joks langas.
func cleanOld() {
	exe, err := os.Executable()
	if err != nil {
		return
	}
	dir, pre := filepath.Dir(exe), strings.ToLower(filepath.Base(exe))
	es, _ := os.ReadDir(dir)
	for _, e := range es {
		if n := strings.ToLower(e.Name()); strings.HasPrefix(n, pre+".old-") {
			os.Remove(filepath.Join(dir, e.Name()))
		}
	}
}

// signer grąžina Authenticode parašo leidėją, "" jei failas nepasirašytas, arba klaidą, jei parašas yra, bet negalioja.
func signer(file string) (string, error) {
	has, err := hasSignature(file)
	if err != nil || !has {
		return "", err
	}
	for i := 0; i < 10; i++ { // ką tik įrašytą failą gali būti užėmusi antivirusinė
		if s := verifiedSigner(file); s != "" {
			return s, nil
		}
		time.Sleep(200 * time.Millisecond)
	}
	return "", errors.New("nepavyko patikrinti programos parašo")
}

// hasSignature žiūri PE antraštę: ar yra sertifikatų lentelė.
func hasSignature(file string) (bool, error) {
	f, err := pe.Open(file)
	if err != nil {
		return false, err
	}
	defer f.Close()
	switch h := f.OptionalHeader.(type) {
	case *pe.OptionalHeader64:
		return h.DataDirectory[pe.IMAGE_DIRECTORY_ENTRY_SECURITY].Size > 0, nil
	case *pe.OptionalHeader32:
		return h.DataDirectory[pe.IMAGE_DIRECTORY_ENTRY_SECURITY].Size > 0, nil
	}
	return false, errors.New("nesuprastas .exe formatas")
}

func verifiedSigner(file string) string {
	name, err := windows.UTF16PtrFromString(file)
	if err != nil {
		return ""
	}
	fi := windows.WinTrustFileInfo{FilePath: name}
	fi.Size = uint32(unsafe.Sizeof(fi))
	d := windows.WinTrustData{UIChoice: windows.WTD_UI_NONE, RevocationChecks: windows.WTD_REVOKE_NONE, UnionChoice: windows.WTD_CHOICE_FILE,
		StateAction: windows.WTD_STATEACTION_VERIFY, FileOrCatalogOrBlobOrSgnrOrCert: unsafe.Pointer(&fi)}
	d.Size = uint32(unsafe.Sizeof(d))
	verr := windows.WinVerifyTrustEx(windows.InvalidHWND, &windows.WINTRUST_ACTION_GENERIC_VERIFY_V2, &d)
	d.StateAction = windows.WTD_STATEACTION_CLOSE
	windows.WinVerifyTrustEx(windows.InvalidHWND, &windows.WINTRUST_ACTION_GENERIC_VERIFY_V2, &d)
	if verr != nil {
		return ""
	}
	crypt32 := windows.NewLazySystemDLL("crypt32.dll")
	var store, m windows.Handle
	const embeddedPKCS7, binary = 1 << 10, 1 << 1
	if windows.CryptQueryObject(windows.CERT_QUERY_OBJECT_FILE, unsafe.Pointer(name), embeddedPKCS7, binary, 0, nil, nil, nil, &store, &m, nil) != nil {
		return ""
	}
	defer windows.CertCloseStore(store, 0)
	defer crypt32.NewProc("CryptMsgClose").Call(uintptr(m))
	param := crypt32.NewProc("CryptMsgGetParam")
	var n uint32
	const signerCertInfo = 7
	param.Call(uintptr(m), signerCertInfo, 0, 0, uintptr(unsafe.Pointer(&n)))
	if n == 0 {
		return ""
	}
	info := make([]uint64, n/8+1)
	if ok, _, _ := param.Call(uintptr(m), signerCertInfo, 0, uintptr(unsafe.Pointer(&info[0])), uintptr(unsafe.Pointer(&n))); ok == 0 {
		return ""
	}
	cert, err := windows.CertFindCertificateInStore(store, windows.X509_ASN_ENCODING|windows.PKCS_7_ASN_ENCODING, 0, windows.CERT_FIND_SUBJECT_CERT, unsafe.Pointer(&info[0]), nil)
	if err != nil {
		return ""
	}
	defer windows.CertFreeCertificateContext(cert)
	var buf [512]uint16
	windows.CertGetNameString(cert, windows.CERT_NAME_SIMPLE_DISPLAY_TYPE, 0, nil, &buf[0], uint32(len(buf)))
	return windows.UTF16ToString(buf[:])
}

var winhttp = windows.NewLazySystemDLL("winhttp.dll")

//go:uintptrescapes
func httpCall(name string, a ...uintptr) (uintptr, error) {
	r, _, e := winhttp.NewProc(name).Call(a...)
	if r == 0 {
		return 0, fmt.Errorf("nepavyko prisijungti prie serverio (%v)", e)
	}
	return r, nil
}

// httpGet naudoja Windows WinHTTP: sistemos proxy, sertifikatai, ir .exe nedidėja.
func httpGet(link string, limit int64) ([]byte, error) {
	u, err := url.Parse(link)
	if err != nil {
		return nil, err
	}
	secure := u.Scheme == "https"
	port := uintptr(80)
	if secure {
		port = 443
	}
	if p, err := strconv.Atoi(u.Port()); err == nil {
		port = uintptr(p)
	}
	closeH := winhttp.NewProc("WinHttpCloseHandle")
	ses, err := httpCall("WinHttpOpen", uintptr(unsafe.Pointer(u16("MDLite/"+version))), 4, 0, 0, 0)
	if err != nil {
		return nil, err
	}
	defer closeH.Call(ses)
	httpCall("WinHttpSetTimeouts", ses, 10000, 10000, 15000, 30000)
	con, err := httpCall("WinHttpConnect", ses, uintptr(unsafe.Pointer(u16(u.Hostname()))), port, 0)
	if err != nil {
		return nil, err
	}
	defer closeH.Call(con)
	flags := uintptr(0)
	if secure {
		flags = 0x00800000
	}
	req, err := httpCall("WinHttpOpenRequest", con, uintptr(unsafe.Pointer(u16("GET"))), uintptr(unsafe.Pointer(u16(u.RequestURI()))), 0, 0, 0, flags)
	if err != nil {
		return nil, err
	}
	defer closeH.Call(req)
	if _, err = httpCall("WinHttpSendRequest", req, 0, 0, 0, 0, 0, 0); err != nil {
		return nil, err
	}
	if _, err = httpCall("WinHttpReceiveResponse", req, 0); err != nil {
		return nil, err
	}
	var status, n uint32 = 0, 4
	if _, err = httpCall("WinHttpQueryHeaders", req, 19|0x20000000, 0, uintptr(unsafe.Pointer(&status)), uintptr(unsafe.Pointer(&n)), 0); err != nil {
		return nil, err
	}
	switch {
	case status == 404:
		return nil, errors.New("leidimų dar nėra")
	case status != 200:
		return nil, fmt.Errorf("%s atsakė klaida %d", u.Host, status)
	}
	var out []byte
	buf := make([]byte, 64<<10)
	for {
		if _, err = httpCall("WinHttpReadData", req, uintptr(unsafe.Pointer(&buf[0])), uintptr(len(buf)), uintptr(unsafe.Pointer(&n))); err != nil {
			return nil, err
		}
		if n == 0 {
			return out, nil
		}
		out = append(out, buf[:n]...)
		if int64(len(out)) > limit {
			return nil, errors.New("atsakymas per didelis")
		}
	}
}
