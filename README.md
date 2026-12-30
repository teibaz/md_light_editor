# MDLite

A lightweight Markdown reader and editor for Windows (x64): one small `.exe`, no installer, works offline.
View, source and side-by-side modes with live preview, Mermaid diagrams, KaTeX math, GitHub alerts, task lists, footnotes, code highlighting, and change marks against the last saved version. The interface is in Lithuanian.

**Download:** [latest release](https://github.com/teibaz/md_light_editor/releases/latest) · [Code signing policy](#code-signing-policy) · [Privacy](PRIVACY.md) · [MIT license](LICENSE)

**Uninstall:** in the `⋯` menu choose *Pašalinti .md susiejimą* (only if you associated `.md` files), then delete `MDLite.exe` and the folder `%LOCALAPPDATA%\MDLite`.

## Lietuviškai

Lengvas Markdown skaitytuvas ir redaktorius: vienas `MDLite.exe`, be diegimo. Režimai: Kodas (Ctrl+1), Greta (Ctrl+2), Vaizdas (Ctrl+3). Sintaksės pavyzdys: [`examples/demo.md`](examples/demo.md).

**Atnaujinimas.** Programa sutikus kartą per dieną patikrina naujausią [leidimą](https://github.com/teibaz/md_light_editor/releases) ir pasiūlo atsinaujinti. Rankiniu būdu: `⋯` → *Tikrinti atnaujinimus*. Prieš sukeičiant failą tikrinama SHA-256 suma, o jei dabartinė versija pasirašyta – ir tas pats leidėjo parašas.

### Naujos versijos išleidimas

[Actions → build → *Run workflow*](https://github.com/teibaz/md_light_editor/actions/workflows/build.yml), įrašyti versiją (pvz., `1.2.0`). Arba žyma: `git tag v1.2.0 && git push origin v1.2.0`.

GitHub Actions surenka programą, patikrina ją tikrame Windows, pasirašo (kai SignPath sukonfigūruotas) ir paskelbia leidimą. Programos jį pamato pačios.

### Surinkimas

```sh
cd ui && npm ci && npm run build && cd ..   # sąsaja -> assets/
./build.sh 1.2.3                            # reikia go ir binutils-mingw-w64-x86-64
```

- `main.go` – failai, stebėjimas, saugumas; `win.go` – langas, dialogai, .md susiejimas; `text.go` – koduotės; `update.go` – atnaujinimas
- `ui/md.js` – sintaksė; `ui/app.js` – redaktorius, peržiūra, pakeitimų žymėjimas
- `third_party/go-webview2` – MIT biblioteka su trimis pataisymais (pažymėti `MDLite patch`)
- `tests/ui_test.py` – sąsajos testai naršyklėje; `main_test.go`, `tests/windows_e2e.py` ir `tests/windows_stress.py` – testai Windows aplinkoje
- `release/MDLite.exe` – versijos, su kuria darytas paskutinis įkėlimas, kopija; naujausia visada yra tarp [leidimų](https://github.com/teibaz/md_light_editor/releases/latest)
- `THIRD-PARTY-LICENSES.txt` – įdėtų bibliotekų licencijos (`python3 ui/licenses.py`)

## Code signing policy

Status: application to the SignPath Foundation program is being prepared; releases are not signed yet. Once approved:

> Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by [SignPath Foundation](https://signpath.org).

- Committers and reviewers: [teibaz](https://github.com/teibaz)
- Approvers: [teibaz](https://github.com/teibaz)

Only binaries built from this repository by its GitHub Actions workflow are submitted for signing, and each release is approved manually.

Privacy: this program will not transfer any information to other networked systems unless specifically requested by the user. See [PRIVACY.md](PRIVACY.md).
