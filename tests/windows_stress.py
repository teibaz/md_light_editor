# Daug paleidimų su labai dažnu atminties valymu (GOGC=1): išryškina atminties klaidas, kurios šiaip pasitaiko retai.
# python tests/windows_stress.py <MDLite.exe> <kartai>
import ctypes, os, pathlib, shutil, subprocess, sys, tempfile, time
exe, n = pathlib.Path(sys.argv[1]).resolve(), int(sys.argv[2])
W = pathlib.Path(tempfile.mkdtemp()); os.environ.update(GOGC='1', LOCALAPPDATA=str(W / 'data'))
(W / 'img').mkdir()
pics = []
for i in range(40):
    (W / 'img' / f'{i}.svg').write_text('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"/>'); pics.append(f'![p](img/{i}.svg)')
doc = W / 'stresas.md'; doc.write_text('# Stresas\n\n' + '\n'.join(pics) + '\n\n```mermaid\ngraph LR\nA-->B\n```\n')
bad = 0
def title():
    b = ctypes.create_unicode_buffer(300)
    ctypes.windll.user32.GetWindowTextW(ctypes.windll.user32.FindWindowW('MDLiteWindow', None), b, 300)
    return b.value
for i in range(n):
    with open(W / 'err', 'wb') as e:
        p = subprocess.Popen([str(exe), str(doc)], stderr=e)
        end = time.time() + 60
        while 'stresas' not in title() and p.poll() is None and time.time() < end: time.sleep(.2)
        if time.time() >= end: bad += 1; print('FAIL', i, 'never loaded', title(), flush=True)
        for k in range(10): # failas keičiamas, kad dirbtų ir stebėjimas, ir perpiešimas
            time.sleep(.5)
            if p.poll() is not None: break
            if k % 3 == 2: doc.write_text(doc.read_text() + f'\neilute {i}-{k}\n')
        early = p.poll()
        subprocess.run(['taskkill', '/PID', str(p.pid)], capture_output=True)
        try: code = p.wait(15)
        except subprocess.TimeoutExpired: p.kill(); code = 'hang'
    if early is not None or code != 0:
        bad += 1; print('FAIL', i, 'early exit' if early is not None else 'close', code, (W / 'err').read_text(errors='replace')[:1500], flush=True)
print(f'stress {exe.name}: {n - bad} of {n} ok')
sys.exit(1 if bad else 0)
