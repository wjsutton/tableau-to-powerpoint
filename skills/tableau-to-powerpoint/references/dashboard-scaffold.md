# Dashboard Scaffold — parameterised one-slide layout

Every dashboard export has the same shell: **title / optional KPI row / chart grid scaled from sheet zones / source footer**. Drop the output of `get-dashboard-structure` into the scaffold below and you skip the bespoke 200-line layout code that used to make this pipeline slow.

## Response schema

`get-dashboard-structure(viewId)` returns:

| Field | Detail |
|---|---|
| `view` | Name, LUID, workbook metadata, dashboard `title` (from XML, separate from REST `name`), `canvas { width, height, zoneUnits }` |
| `dashboardFilters[]` | Dashboard-level filters: field, type, values |
| `sheets[]` | One entry per worksheet placement **and** per text zone — see below |

Each `sheets[]` entry:

| Field | Detail |
|---|---|
| `kind` | `"worksheet"` or `"text"` |
| `zone` | `{ x, y, w, h }` raw values from `.twb` XML. Unit varies per workbook (pixels for fixed-size, per-100,000 for automatic/range-sized). `canvas.zoneUnits` reports which. |
| `zoneFraction` | `{ x, y, w, h }` always 0–1 of canvas. **Use this** for placement: `x_inches = slideWidthIn * zoneFraction.x`. Avoids unit detection. |
| `markType` | Tableau's mark setting; may be `"automatic"`. |
| `chartTypeHint` | Concrete chart type (`bar`/`line`/`circle`/...) with `"automatic"` resolved server-side. **Prefer this** over `markType`. |
| `fields[]` | Every field used: role (DIMENSION/MEASURE), dataType, aggregation, shelf, plus `isCalculated`, `rawFormula`, `resolvedFormula` for calculated fields. May also carry `aggregationConflict` (recipe already suppresses the bogus function in this case). |
| `sheetFilters[]` | Filters scoped to this sheet only |
| `upstreamDatasource` | `{ name, luid }` for the published datasource (null if embedded-only) |
| `tier` | `1` / `2` / `3` (see below) |
| `fetchRecipe` | Pre-built call for the next tool. Execute as-is or ignore if null. For `line`/`area` charts, sorted ASC by date; other charts sort DESC by first measure. |
| `recipeStatus` | `"executable"` / `"requires_workbook_context"` / `"no_data_access"` |

### Tiers

| Tier | Meaning | What to do |
|---|---|---|
| 1 | `sheet.luid` is non-null — sheet is published as its own view | Run `fetchRecipe` (`get-view-data`) |
| 2 | Upstream datasource LUID is known | Run `fetchRecipe` (`query-datasource`) — filters baked in, workbook calcs inlined as ad-hoc calculations |
| 3 | Neither — self-contained extract | `fetchRecipe` is null; crop dashboard screenshot to `zone` |

Callers don't need to branch on `tier` — just execute `fetchRecipe` when it's non-null **and** `recipeStatus === "executable"`.

**Workbook calcs are inlined.** For workbook-scoped calcs ("Survival Rate", "Difference from Average", etc.), the server extracts the Tableau formula, recursively resolves `[Calculation_NNN]` references down to base datasource fields, and emits a VDS ad-hoc calculation: `{ fieldCaption, calculation, fieldAlias }`. No manual reconstruction.

### `recipeStatus` decisions

| Status | Meaning | Action |
|---|---|---|
| `executable` | All fields (including calcs) resolve to base datasource fields | Run the recipe verbatim (after applying [recipe-patching.md](recipe-patching.md)) |
| `requires_workbook_context` | A calc references a parameter, missing calc body, or something VDS can't see. Recipe contains best-effort formula | Try once; if VDS rejects, crop screenshot to `sheet.zone` |
| `no_data_access` | No LUID, no upstream datasource | Crop screenshot — data unreachable |

**Never call `get-view-data(dashboardLuid)`** — it silently returns only the primary sheet. Always go through `get-dashboard-structure`.

Inputs the scaffold consumes:

- `title` — the slide's declarative title (see [strong-titles.md](strong-titles.md)). Often equals `structure.view.title` if the dashboard surfaces one.
- `structure` — the full `get-dashboard-structure` response
- `tuples[sheetName]` — the rows returned by each sheet's `fetchRecipe`
- `palette` — a named Tableau palette or a list of hex colors
- `sourceLine` — e.g. `"Source: Tableau Cloud — Cancer Survival"`

Outputs a single slide where each worksheet tile is placed at a position scaled from its Tableau `zoneFraction`. Text zones become textboxes in the same layout. Unsupported sheets (`recipeStatus === "requires_workbook_context"` with VDS failure, or tier 3) fall back to a cropped screenshot.

## Use `zoneFraction`, not raw `zone` — and never divide by `canvas.width`

`get-dashboard-structure` returns each sheet with **two zone fields**:

- `zone` — raw values from the .twb XML. Unit varies per workbook (pixels for fixed-size dashboards, per-100,000 for automatic/range-sized dashboards). `canvas.zoneUnits` reports which.
- `zoneFraction` — always 0–1 fractions of the canvas. **Multiply by your target slide dimensions** to get inches/pixels:
  ```
  x_inches = slideWidthIn * zoneFraction.x
  ```

**Use `zoneFraction`. Always.** The legacy formula `sx = slideWidthIn / canvas.width` only works for pixel-mode workbooks; on a per-100,000 workbook it produces 30× over-sized coordinates that overflow the slide. The MCP server already did the unit detection — don't redo it on the client.

Reserve top/bottom margins for title and source line; scale `zoneFraction` into the remaining plot area:

```
PLOT_LEFT_MARGIN   = 0.15    # inches
PLOT_RIGHT_MARGIN  = 0.15
PLOT_TOP           = 0.9     # title sits above
PLOT_BOTTOM        = 7.15    # source line sits below
PLOT_WIDTH         = SLIDE_W_IN - PLOT_LEFT_MARGIN - PLOT_RIGHT_MARGIN
PLOT_HEIGHT        = PLOT_BOTTOM - PLOT_TOP
```

## Python scaffold (preferred — works offline, no npm install)

```python
from pptx import Presentation
from pptx.util import Inches, Pt
from pptx.dml.color import RGBColor

SLIDE_W_IN = 13.333
SLIDE_H_IN = 7.5
PLOT_LEFT_MARGIN = 0.15
PLOT_RIGHT_MARGIN = 0.15
PLOT_TOP = 0.9
PLOT_BOTTOM = 7.15
PLOT_WIDTH = SLIDE_W_IN - PLOT_LEFT_MARGIN - PLOT_RIGHT_MARGIN
PLOT_HEIGHT = PLOT_BOTTOM - PLOT_TOP

def scaffold_dashboard_slide(out_path, title, structure, tuples_by_sheet,
                              palette, source_line, fallback_image_path=None):
    prs = Presentation()
    prs.slide_width = Inches(SLIDE_W_IN)
    prs.slide_height = Inches(SLIDE_H_IN)
    slide = prs.slides.add_slide(prs.slide_layouts[6])  # blank

    # Title — prefer the explicit title arg, fall back to the structure's title
    declarative_title = title or structure["view"].get("title") or structure["view"]["name"]
    tb = slide.shapes.add_textbox(Inches(0.3), Inches(0.2), Inches(12.7), Inches(0.6))
    tb.text_frame.text = declarative_title
    tb.text_frame.paragraphs[0].font.size = Pt(20)
    tb.text_frame.paragraphs[0].font.bold = True

    for sheet in structure["sheets"]:
        fraction = sheet.get("zoneFraction")
        if fraction is None:
            continue  # hidden sheet with no placement
        x = Inches(PLOT_LEFT_MARGIN + fraction["x"] * PLOT_WIDTH)
        y = Inches(PLOT_TOP + fraction["y"] * PLOT_HEIGHT)
        w = Inches(fraction["w"] * PLOT_WIDTH)
        h = Inches(fraction["h"] * PLOT_HEIGHT)

        if sheet["kind"] == "text":
            box = slide.shapes.add_textbox(x, y, w, h)
            p = box.text_frame.paragraphs[0]
            p.text = sheet.get("textContent", "")
            if sheet.get("fontSize"):
                p.font.size = Pt(sheet["fontSize"])
            p.font.bold = bool(sheet.get("bold"))
            continue

        # kind == "worksheet"
        name = sheet["name"]
        status = sheet.get("recipeStatus", "executable")
        rows = tuples_by_sheet.get(name)

        if status != "executable" or not rows:
            # Fall back to a cropped screenshot of this zone if we have one
            if fallback_image_path:
                slide.shapes.add_picture(fallback_image_path, x, y, width=w, height=h)
            continue

        add_chart_tile(slide, sheet, rows, palette, x, y, w, h)

    # Source line
    sb = slide.shapes.add_textbox(Inches(0.3), Inches(7.2), Inches(12.7), Inches(0.25))
    p = sb.text_frame.paragraphs[0]
    p.text = source_line
    p.font.size = Pt(9)
    p.font.color.rgb = RGBColor(0x99, 0x99, 0x99)

    prs.save(out_path)


def add_chart_tile(slide, sheet, rows, palette, x, y, w, h):
    """Build a single chart from a sheet's chart type and rows. Keep tile titles
    short (≤ 10pt) but keep the declarative sentence format."""
    from pptx.chart.data import CategoryChartData
    from pptx.enum.chart import XL_CHART_TYPE

    # Prefer chartTypeHint over markType — the server has already resolved
    # "automatic" marks to the concrete type Tableau would render.
    mark = (sheet.get("chartTypeHint") or sheet.get("markType") or "bar").lower()
    chart_type = {
        "bar": XL_CHART_TYPE.BAR_CLUSTERED,
        "line": XL_CHART_TYPE.LINE,
        "area": XL_CHART_TYPE.AREA,
        "circle": XL_CHART_TYPE.XY_SCATTER,
    }.get(mark, XL_CHART_TYPE.BAR_CLUSTERED)

    data = CategoryChartData()
    # Assume rows is a list of { dim_caption: ..., measure_caption: ... }
    dim_key = next(
        (f["caption"] for f in sheet["fields"] if f["role"] == "DIMENSION"), None
    )
    measure_keys = [f["caption"] for f in sheet["fields"] if f["role"] == "MEASURE"]
    if not dim_key or not measure_keys:
        return
    data.categories = [str(r.get(dim_key, "")) for r in rows]
    for mk in measure_keys[:1]:  # keep tiles simple — one measure per chart
        data.add_series(mk, [_to_num(r.get(mk)) for r in rows])

    shape = slide.shapes.add_chart(chart_type, x, y, w, h, data).chart
    shape.has_title = False
    shape.has_legend = False
    # Apply palette (see tableau-color-palettes.md)
    # ...


def _to_num(v):
    if v is None: return 0
    if isinstance(v, (int, float)): return v
    s = str(v).replace("$", "").replace(",", "").replace("%", "").replace("(", "-").replace(")", "")
    try: return float(s)
    except ValueError: return 0
```

## PptxGenJS scaffold (when python-pptx is unavailable)

The `generate-pptx.js` script accepts a `charts` array per slide — each with its own `x/y/w/h` and chart config. Multiply `zoneFraction` by the plot dimensions; emit one slide with N charts:

```js
const PLOT_LEFT_MARGIN = 0.15;
const PLOT_TOP = 0.9;
const PLOT_WIDTH = 13.333 - 0.15 * 2;
const PLOT_HEIGHT = 7.15 - 0.9;

const slide = {
  title,
  subtitle: sourceLine,
  charts: structure.sheets
    .filter((s) => s.kind === "worksheet" && s.zoneFraction)
    .map((sheet) => {
      const f = sheet.zoneFraction;
      return {
        x: PLOT_LEFT_MARGIN + f.x * PLOT_WIDTH,
        y: PLOT_TOP + f.y * PLOT_HEIGHT,
        w: f.w * PLOT_WIDTH,
        h: f.h * PLOT_HEIGHT,
        chartType: mapMarkToChartType(sheet.chartTypeHint || sheet.markType),
        data: tuplesToPptxData(tuples[sheet.name], sheet),
        colors: paletteFor(sheet, palette),
        showLegend: false,
      };
    }),
};
```

## Picking a chart type — use `chartTypeHint`

`get-dashboard-structure` returns both `markType` (Tableau's mark setting, may be `"automatic"`) and `chartTypeHint` (the concrete type Tableau would render). Always prefer `chartTypeHint`:

| `markType` | `chartTypeHint` (typical) | What to render |
|---|---|---|
| `"bar"` | `"bar"` | `BAR_CLUSTERED` |
| `"line"` | `"line"` | `LINE` |
| `"automatic"` (date dim + measure) | `"line"` | `LINE` |
| `"automatic"` (categorical dim + measure) | `"bar"` | `BAR_CLUSTERED` |
| `"automatic"` (two measures, no dim) | `"circle"` | `XY_SCATTER` |
| `"map"` | `"map"` | image fallback |

If both fields are null, fall back to `BAR_CLUSTERED`.

## When to use Option A (one-chart-per-slide) instead

- Executive deck — each chart deserves discussion → one chart per slide
- Complex dashboard (> 6 tiles) — a single-slide recreation is too cramped → decompose

For 3–4 chart dashboards, the scaffold above is almost always the right call. For > 6, default to one-chart-per-slide and use the same `fetchRecipe` data but discard the zone math.
