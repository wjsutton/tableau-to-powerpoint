# Number format codes (avoid the `0'%'` footgun)

OOXML number format codes use `"..."` or `\c` to wrap literal text — **never single quotes**. Single quotes survive as a literal character in LibreOffice (the QA renderer) and older PowerPoint versions, so a label intended as `83%` renders as `83%'`.

Also remember: the bare `%` format code multiplies values by 100 before display. If your data is already in raw-percent form (e.g. `83.1` meaning 83.1%), use `0"%"`, not `0%` — otherwise you get `8310%`.

## Cheat sheet

| Input value | Desired display | Correct format code |
|---|---|---|
| `0.831` (fraction) | `83%` | `0%` |
| `0.831` (fraction) | `83.1%` | `0.0%` |
| `83.1` (raw percent) | `83.1%` | `0.0"%"` |
| `83.1` (raw percent) | `83%` | `0"%"` |
| `1234` | `1,234` | `#,##0` |
| `1234.5` | `1,234.50` | `#,##0.00` |
| `1234567` | `1.2M` | `0.0,,"M"` |
| `1234567` | `$1.2M` | `"$"0.0,,"M"` |
| `0.0421` | `4.2%` | `0.0%` |
| `-1234` | `(1,234)` | `#,##0;(#,##0)` |
| `45123` (Excel date serial) | `Jan 2024` | `mmm yyyy` |

## The `0'%'` bug, explained

If a percentage label renders as `8310.0%'` in PowerPoint, this is the classic compound failure:

1. The data was raw percent (e.g. `83.1`) but the format code was `0%` — the `%` multiplier turned it into `8310`.
2. The author tried to escape the percent sign with single quotes (`0'%'`) — but single quotes don't escape in OOXML, so the `'` ended up as a trailing literal character.

**Fix:** decide which form the data is in *first*, then pick the format from the table above. Either:

- Convert raw percents to fractions in your data pipeline (`0.831`) and use `0%`, or
- Keep raw percents and use `0"%"` (double quotes around the literal `%`).

## Common Tableau-to-PowerPoint mappings

| Tableau format | OOXML equivalent |
|---|---|
| `Number (Custom)` `0%` on a fraction | `0%` |
| `Percentage 1 dp` on a fraction | `0.0%` |
| `Currency $ 0 dp` | `"$"#,##0` |
| `Currency $ 2 dp` | `"$"#,##0.00` |
| `Number (Standard)` thousand-separated | `#,##0` |
| `Abbreviated K/M/B` | `0.0,"K"` / `0.0,,"M"` / `0.0,,,"B"` |
| Date `Mar 2025` | `mmm yyyy` |
| Date `2025 Q1` | `yyyy "Q"q` (quarter requires a helper column — Excel formats don't have a native quarter token across all renderers) |
