# Surenka įdėtų bibliotekų licencijas: python3 ui/licenses.py (po npm ci)
import json, os, subprocess
R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
rd = lambda p: open(p, encoding='utf-8', errors='replace').read()
goroot = subprocess.check_output(['go', 'env', 'GOROOT'], text=True).strip()
out, kinds = ['Trečiųjų šalių bibliotekos, įdėtos į MDLite.exe, ir jų licencijos.\n'], {}
for p, v in sorted(json.loads(rd(R + '/ui/package-lock.json'))['packages'].items()):
    d = f'{R}/ui/{p}'
    if not p or v.get('dev') or '/@types/' in p or not os.path.isdir(d): continue
    lic = str(v.get('license') or json.loads(rd(d + '/package.json')).get('license'))
    kinds[lic] = kinds.get(lic, 0) + 1
    f = [x for x in os.listdir(d) if x.lower().startswith(('license', 'licence', 'copying')) and os.path.isfile(f'{d}/{x}')]
    out.append('=' * 70 + f"\n{p.split('node_modules/')[-1]} {v['version']} ({lic})\n\n" + (rd(f'{d}/{f[0]}') if f else 'Licencijos tekstas pakete nepateiktas.'))
for n, f in (('Go', goroot + '/LICENSE'), ('go-webview2', R + '/third_party/go-webview2/LICENSE'), ('golang.org/x/sys', R + '/vendor/golang.org/x/sys/LICENSE')):
    out.append('=' * 70 + f'\n{n}\n\n' + rd(f))
open(R + '/THIRD-PARTY-LICENSES.txt', 'w', encoding='utf-8').write('\n\n'.join(out))
print(kinds)
