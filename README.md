# MDLite

Lengvas Markdown skaitytuvas ir redaktorius, skirtas Windows (x64). Paruošta programa: [`release/MDLite.exe`](release/MDLite.exe).

Režimai: Kodas (Ctrl+1), Greta (Ctrl+2), Vaizdas (Ctrl+3). Sintaksės pavyzdys: [`examples/demo.md`](examples/demo.md).

Win32 langas (Go) + WebView2. Visi resursai įdėti į vieną `MDLite.exe`, interneto nereikia.

## Surinkimas

```sh
cd ui && npm ci && node build.mjs && cd ..      # tik jei keičiate ui/
go build -mod=vendor -buildvcs=false -trimpath -ldflags "-s -w -H windowsgui" -o MDLite.exe .
```

- `main.go` – failai, stebėjimas, saugumas; `win.go` – langas, dialogai, .md susiejimas; `text.go` – koduotės
- `ui/md.js` – sintaksė; `ui/app.js` – redaktorius, peržiūra, pakeitimų žymėjimas
- `third_party/go-webview2` – MIT biblioteka su trimis pataisymais (pažymėti `MDLite patch`)
- `assets/` – surinkta sąsaja (`node build.mjs` rezultatas), kad `go build` veiktų ir be Node
- `tests/ui_test.py` – sąsajos testai naršyklėje
- `rsrc_windows_amd64.syso` – ikona ir manifestas: `rsrc -arch amd64 -manifest app.manifest -ico app.ico -o rsrc_windows_amd64.syso`
- `THIRD-PARTY-LICENSES.txt` – įdėtų bibliotekų licencijos

## Licencija

[MIT](LICENSE). Įdėtų bibliotekų licencijos: [THIRD-PARTY-LICENSES.txt](THIRD-PARTY-LICENSES.txt) (atnaujinama su `python3 ui/licenses.py`).
