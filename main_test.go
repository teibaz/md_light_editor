//go:build windows

package main

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"golang.org/x/sys/windows/registry"
)

func TestResolve(t *testing.T) {
	curPath = `C:\docs\a.md`
	for in, want := range map[string]string{
		"img/pic 1.png": `C:\docs\img\pic 1.png`, "../x.md": `C:\x.md`, `C:\z\q.png`: `C:\z\q.png`, "file:///C:/z/q.png": `C:\z\q.png`, "/r.md": `C:\r.md`,
		`\\evil\share\x.png`: "", "//evil/share/x.png": "", "file://evil/share/x.png": "", `\\?\UNC\evil\s\x.png`: "", `\??\UNC\evil\s\x.png`: "", "": "",
	} {
		got, ok := resolve(in)
		if !ok {
			got = ""
		}
		if got != want {
			t.Errorf("%q: %q, want %q", in, got, want)
		}
	}
	curPath = `\\nas\md\a.md`
	if g, ok := resolve("i.png"); !ok || g != `\\nas\md\i.png` {
		t.Error("unc doc", g)
	}
	if _, ok := resolve(`\\evil\md\i.png`); ok {
		t.Error("foreign unc")
	}
}

func TestFiles(t *testing.T) {
	p := filepath.Join(t.TempDir(), "ąžuolas.md")
	for _, e := range []string{"UTF-8", "UTF-8 BOM", "UTF-16 LE", "UTF-16 BE"} {
		for _, eol := range []string{"\n", "\r\n"} {
			txt := "# Ąčę 🚀\n\nabc\n"
			if r := save(request{Text: txt, EOL: eol, Enc: e, Path: p, Force: true}).(document); r.Err != "" {
				t.Fatal(r.Err)
			}
			if d := open(p); d.Text != txt || d.EOL != eol || d.Enc != e {
				t.Errorf("%s %q: %+v", e, eol, d)
			}
		}
	}
	os.WriteFile(p, []byte{'a', 0xE0, '\r', '\n'}, 0o644)
	if d := open(p); d.Enc != "ANSI" {
		t.Error(d)
	}
	time.Sleep(20 * time.Millisecond)
	os.WriteFile(p, []byte("kita programa"), 0o644)
	if r, ok := save(request{Text: "x", EOL: "\n"}).(map[string]any); !ok || r["conflict"] != true {
		t.Error("no conflict", r)
	}
	if d := open(filepath.Join(filepath.Dir(p), "naujas.md")); !d.New || d.Err != "" {
		t.Error("new", d)
	}
}

func TestAssoc(t *testing.T) {
	if err := associate(true); err != nil {
		t.Fatal(err)
	}
	const key = `Software\Classes\MDLite.Markdown`
	k, err := registry.OpenKey(registry.CURRENT_USER, key+`\shell\open\command`, registry.QUERY_VALUE)
	if err != nil {
		t.Fatal(err)
	}
	k.Close()
	associate(false)
	if k, err := registry.OpenKey(registry.CURRENT_USER, key, registry.QUERY_VALUE); err == nil {
		k.Close()
		t.Error("not removed")
	}
}

func TestVersions(t *testing.T) {
	for _, c := range []struct {
		a, b string
		want bool
	}{{"1.10.0", "1.9.9", true}, {"1.0.0", "1.0.0", false}, {"1.0.0", "1.0.1", false}, {"2.0.0", "1.9.9", true}, {"x", "1.0.0", false}} {
		if newer(c.a, c.b) != c.want {
			t.Error(c)
		}
	}
}

func TestUpdateRejectsBadFiles(t *testing.T) {
	var body string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/latest" {
			w.Write([]byte(body))
		} else {
			w.Write([]byte("MZ netikras"))
		}
	}))
	defer srv.Close()
	version, releaseAPI, assetBase = "1.0.0", srv.URL+"/latest", srv.URL+"/dl/"
	asset := func(url, digest string) string {
		return `{"tag_name":"v2.0.0","assets":[{"name":"MDLite.exe","size":11,"browser_download_url":"` + url + `","digest":"` + digest + `"}]}`
	}
	zero := "sha256:0000000000000000000000000000000000000000000000000000000000000000"
	for name, b := range map[string]string{
		"digest mismatch": asset(srv.URL+"/dl/x", zero), "no digest": asset(srv.URL+"/dl/x", ""), "foreign url": asset("http://example.com/x", zero),
		"same version": `{"tag_name":"v1.0.0"}`, "garbage": `<html>`, "no asset": `{"tag_name":"v2.0.0"}`,
	} {
		body = b
		if e := installUpdate(); e == "" {
			t.Error(name, "accepted")
		} else {
			t.Log(name, "->", e)
		}
	}
}

func TestSwapKeepsPublisher(t *testing.T) {
	edge := ""
	for _, p := range []string{os.Getenv("ProgramFiles(x86)"), os.Getenv("ProgramFiles")} {
		if f := filepath.Join(p, `Microsoft\Edge\Application\msedge.exe`); statOf(f).ok {
			edge = f
		}
	}
	if edge == "" {
		t.Skip("no signed sample")
	}
	if s, err := signer(edge); s != "Microsoft Corporation" {
		t.Fatalf("signer %q %v", s, err)
	}
	b, _ := os.ReadFile(edge)
	exe := filepath.Join(t.TempDir(), "a.exe")
	os.WriteFile(exe, b, 0o755)
	if swapExe(exe, []byte("MZ nepasirašytas")) == nil {
		t.Error("unsigned replaced signed")
	}
	if n, _ := os.ReadFile(exe); len(n) != len(b) {
		t.Error("exe damaged")
	}
	b[len(b)/2] ^= 1
	bad := filepath.Join(t.TempDir(), "b.exe")
	os.WriteFile(bad, b, 0o755)
	if s, err := signer(bad); err == nil {
		t.Error("tampered file trusted", s)
	}
	if swapExe(bad, b) == nil {
		t.Error("unverifiable exe treated as unsigned")
	}
	self, _ := os.Executable()
	if s, err := signer(self); s != "" || err != nil {
		t.Error("unsigned file", s, err)
	}
}
