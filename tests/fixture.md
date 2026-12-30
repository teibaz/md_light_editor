---
title: "Demonstracija"
tags: [md, mermaid]
---
# MDLite demonstracija

[[toc]]

## Tekstas {#tekstas}
**Riebus**, *kursyvas*, ~~nubraukta~~, ==pažymėta==, ++pabraukta++, H~2~O, x^2^, `kodas`, :rocket:, <kbd>Ctrl</kbd>+<kbd>S</kbd>. README.md nėra nuoroda, o www.lrt.lt ir https://example.com yra. Kelias /users/{id}

HTML yra kalba.[^1] Kaina $5 ir $10.

*[HTML]: HyperText Markup Language
[^1]: Išnašos tekstas.

- [x] Atlikta
- [ ] Neatlikta
  - [ ] Vidinė
1. Pirmas
2. Antras

Terminas
: Apibrėžimas

> Citata
> > Gilesnė

## Įspėjimai
> [!WARNING]
> Atsargiai su **šituo**.

> [!tip]- Suskleistas patarimas
> Slaptas tekstas

::: danger Pavojus gyvybei
Neliesti.
:::

<details>
<summary>Išsamiau</summary>

Viduje **markdown**.

</details>

## Lentelė ir kodas
| Kairė | Centras | Dešinė |
|:--|:-:|--:|
| a | b | 1 |

```js
const a = 1; // komentaras
function f() { return `x${a}`; }
```

```diff
- sena
+ nauja
```

## Matematika
Eilutėje $e^{i\pi}+1=0$ ir bloku:

$$\int_0^\infty e^{-x^2}dx=\frac{\sqrt\pi}{2}$$

## Diagramos
```mermaid
flowchart LR
  A[Failas] --> B{Pakeistas?}
  B -->|Taip| C[Įrašyti]
  B -->|Ne| D[Skaityti]
```

```mermaid
sequenceDiagram
  Vartotojas->>MDLite: Redaguoja
  MDLite-->>Vartotojas: Rodo iškart
```

```mermaid
gantt
  title Planas
  dateFormat YYYY-MM-DD
  section A
  Darbas :a1, 2026-01-01, 10d
```

```mermaid
pie title Dalys
  "A" : 40
  "B" : 60
```

![vietinis](img/pic%201.png) [[Kitas failas|wiki]] [kitas](kitas.md#x)

<img src=x onerror="window.PWN=1"><script>window.PWN=1</script><a href="javascript:window.PWN=1">js</a>
