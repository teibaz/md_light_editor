# Tikra programa tikrame Windows: atidarymas, redagavimas, įrašymas, atsinaujinimas iš vietinio serverio.
# python tests/windows_e2e.py <nauja.exe> <sena.exe> <nauja versija> <leidimo MDLite.exe>; pirmi du surinkti su derinimo prievadu, žr. build.yml
import hashlib, http.server, json, os, pathlib, shutil, subprocess, sys, threading, time
from playwright.sync_api import sync_playwright
new, old, ver = pathlib.Path(sys.argv[1]).resolve(), pathlib.Path(sys.argv[2]).resolve(), sys.argv[3]
W = pathlib.Path('e2e').resolve(); shutil.rmtree(W, ignore_errors=True); (W / 'img').mkdir(parents=True)
os.environ['LOCALAPPDATA'] = str(W / 'data')
exe, doc = W / 'MDLite.exe', W / 'bandymas ąč.md'
shutil.copy(old, exe)
(W / 'img' / 'a b.svg').write_text('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="red"/></svg>')
doc.write_bytes('# Labas\r\n\r\n![p](img/a%20b.svg)\r\n\r\n```mermaid\r\ngraph LR\r\nA-->B\r\n```\r\n'.encode())
blob = new.read_bytes()
class H(http.server.BaseHTTPRequestHandler):
    def log_message(s, *a): pass
    def do_GET(s):
        b = blob if s.path.endswith('.exe') else json.dumps({'tag_name': 'v' + ver, 'assets': [{'name': 'MDLite.exe', 'size': len(blob),
            'browser_download_url': 'http://127.0.0.1:8765/MDLite.exe', 'digest': 'sha256:' + hashlib.sha256(blob).hexdigest()}]}).encode()
        s.send_response(200); s.send_header('Content-Length', str(len(b))); s.end_headers(); s.wfile.write(b)
threading.Thread(target=http.server.ThreadingHTTPServer(('127.0.0.1', 8765), H).serve_forever, daemon=True).start()
fails = 0
def ok(name, c, info=''):
    global fails
    fails += not c; print('ok  ' if c else 'FAIL', name, info, flush=True)
def until(f, t=30):
    end = time.time() + t
    while time.time() < end:
        try:
            v = f()
            if v: return v
        except Exception as e: until.err = e
        time.sleep(.3)
    return None
until.err = None
import atexit
@atexit.register
def crash():
    f = W / 'stderr.txt'
    if f.exists() and f.stat().st_size: print('STDERR', f.read_text(errors='replace')[:6000])
with sync_playwright() as p:
    def attach():
        def f():
            b = p.chromium.connect_over_cdp('http://127.0.0.1:9333')
            for c in b.contexts:
                for g in c.pages:
                    if 'mdlite' in g.url and g.evaluate("!!document.querySelector('#doc h1')"): return g
            b.close()
        g = until(f, 60)
        if not g:
            print('attach', until.err)
            from PIL import ImageGrab
            ImageGrab.grab().save(W / 'desktop.png')
            print(subprocess.run(['powershell', '-c', "Get-CimInstance Win32_Process | ? { $_.Name -match 'MDLite|webview2' } | % { $_.Name + ' ' + $_.CommandLine.Substring(0, [Math]::Min(700, $_.CommandLine.Length)) }"], capture_output=True, text=True).stdout)
            sys.exit(1)
        return g
    t = time.time(); log = open(W / 'stderr.txt', 'wb'); proc = subprocess.Popen([str(exe), str(doc)], stderr=log); g = attach(); print('started in %.1fs' % (time.time() - t))
    q = g.evaluate
    ok('document shown', q("document.querySelector('#doc h1').textContent") == 'Labas')
    ok('local image', until(lambda: q("document.querySelector('#doc img').naturalWidth") == 40))
    ok('mermaid', until(lambda: q("!!document.querySelector('.mermaid-box svg')")))
    ok('asks before network', until(lambda: 'github.com' in q("document.getElementById('note').innerText")))
    g.click('#noteB')
    g.keyboard.press('Control+2'); g.click('.cm-content'); g.keyboard.press('Control+Home'); g.keyboard.press('End'); g.keyboard.type(' pasauli')
    ok('live preview', until(lambda: q("document.querySelector('#doc h1').textContent") == 'Labas pasauli'))
    g.keyboard.press('Control+s')
    ok('saved, CRLF kept', until(lambda: doc.read_bytes().startswith('# Labas pasauli\r\n\r\n'.encode())))
    time.sleep(1.5); doc.write_bytes(doc.read_bytes().replace(b'Labas', b'Sveikas'))
    ok('external change', until(lambda: q("document.querySelector('#doc h1').textContent") == 'Sveikas pasauli'))
    g.screenshot(path=str(W / 'app.png'))
    g.click('#bMenu'); g.click('#menu button:has-text("Tikrinti atnaujinimus")')
    ok('update offered', until(lambda: ver in q("document.getElementById('note').innerText")), q("document.getElementById('note').innerText"))
    g.click('#noteA')
    ok('exe replaced', until(lambda: exe.read_bytes() == blob, 60), [x.name for x in W.iterdir()])
    ok('old process exits', until(lambda: proc.poll() is not None))
    g = attach(); q = g.evaluate
    ok('new version runs with same file', q("document.querySelector('#doc h1').textContent") == 'Sveikas pasauli')
    ok('says updated', until(lambda: ver in q("document.getElementById('note').innerText")), q("document.getElementById('note').innerText"))
    g.screenshot(path=str(W / 'updated.png'))
subprocess.run(['taskkill', '/IM', 'MDLite.exe'], capture_output=True)
ok('closes cleanly', until(lambda: b'MDLite.exe' not in subprocess.run(['tasklist'], capture_output=True).stdout))
p2 = subprocess.Popen([str(exe), str(doc)])
ok('old exe removed on next start', until(lambda: not list(W.glob('*.old-*'))), [x.name for x in W.iterdir()])
subprocess.run(['taskkill', '/F', '/IM', 'MDLite.exe'], capture_output=True)
# Leidimui skirtas failas: be derinimo prievado, tad tikrinam langą ir ekrano nuotrauką.
time.sleep(2); shutil.copy(sys.argv[4], exe); p3 = subprocess.Popen([str(exe), str(doc)])
title = lambda: subprocess.run(['powershell', '-c', '[Console]::OutputEncoding=[Text.Encoding]::UTF8; (Get-Process MDLite).MainWindowTitle'], capture_output=True, encoding='utf-8').stdout.strip()
ok('release exe shows document', until(lambda: title() == 'bandymas ąč.md – MDLite'), title())
time.sleep(4)
from PIL import ImageGrab
ImageGrab.grab().save(W / 'release.png')
subprocess.run(['taskkill', '/IM', 'MDLite.exe'], capture_output=True)
ok('release exe closes', until(lambda: p3.poll() == 0), p3.poll())
sys.exit(1 if fails else 0)
