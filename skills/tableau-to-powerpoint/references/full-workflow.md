# Full conversational workflow

Read this when the Fast Path in `SKILL.md` is not enough — long-form walkthrough of every step, including the conversational flow for vague requests, batch mode for large workbooks, view classification, and the three modes (from-scratch / template-as-style-guide / template-injection).

The 7-step structure is the long form of the 6-step Fast Path. Use whichever fits the conversation:

| Situation | Use |
|---|---|
| User pasted a URL and wants editable charts | Fast Path in `SKILL.md` |
| User said "export my Tableau stuff" or has a template | This walkthrough |
| Workbook has > 4 views or user said "all views" | [Batch mode](#batch-mode-large-workbooks) below |

## Quick Export Shortcut

If the user provides a specific Tableau URL, view name, or workbook name upfront:
- **Skip Steps 2–3.** Go directly to Step 4 using the identified content.
- **Single view in workbook.** If the workbook contains only one view, don't ask which view to export — proceed automatically.
- **Reserve the interactive browsing flow** (Steps 2–3) for vague requests like "export my Tableau stuff".

## Batch Mode (large workbooks)

When the user says "all views" or the workbook has more than 4 views, switch to batch mode to avoid 7×N conversational steps:

1. **Classify all views in one pass** — fetch image + CSV for every view, then classify each (see [Step 3b](#step-3b-view-classification)).
2. **Present a single summary table** for approval:

   ```
   | # | View       | Classification     | Slide Type           |
   |---|------------|--------------------|----------------------|
   | 1 | Overview   | KPI Dashboard      | KPI callout slide    |
   | 2 | Product    | Crosstab + Scatter | Image + insight text |
   | 3 | Customers  | Multi-chart        | Bar chart + summary  |
   | 4 | Shipping   | Multi-chart        | Insight summary      |
   ```

3. **Let the user approve or override the whole batch** at once, then generate all slides in one go.
4. This collapses 7×N steps into 3 steps: classify all → confirm batch → generate all.

## Step 1: Determine Mode

| Input | Mode |
|---|---|
| User provides a `.pptx` template **with existing chart placeholders** | **Template injection mode** |
| User provides a `.pptx` template **as a brand/style guide** (logos, colours, layouts, but no chart placeholders) | **Template as style guide mode** — see [template-analysis.md](template-analysis.md) |
| Anything else | **From-scratch mode** (default) |

Note any styling preferences the user mentions (colors, fonts, branding). **Check slide dimensions:** templates may use standard (`10 × 7.5"`) instead of widescreen (`13.333 × 7.5"`) — adjust positioning constants accordingly.

### Mode summaries

- **From-Scratch.** New PPTX from scratch using python-pptx (preferred) or PptxGenJS. Each Tableau view becomes a slide with an editable chart styled to match Tableau's look.
- **Template as Style Guide.** Brand template with no chart placeholders. Analyse the template for brand colours, fonts, and layouts; map layouts to slide types; generate new slides using those layouts and colours; remove style-guide-only slides from the final output.
- **Template Injection.** Existing `.pptx` template with chart placeholders. Use python-pptx's `CategoryChartData` to inject Tableau data — chart type and styling are inherited from the template.

## Step 2: Resolve the Tableau URL (or browse)

**If the user pasted a URL** (the common case), skip browsing entirely:

```
resolve-view-url          (tableau-powerpoint server)        # raw URL → viewLuid + isDashboard + viewFilters
```

The response carries a `recommendedNextCall` field — drop it into the next step as-is. For dashboards it points at `get-dashboard-structure`; for worksheets at `get-view-image`. No `list-views` filter-guessing required. **`isDashboard` is best-effort and may be `null`** — don't branch on it; just follow `recommendedNextCall`.

**Only browse when the user gave no URL** (e.g. "export my Tableau stuff"):

```
search-content            (tableau server)          # fuzzy search across workbooks + views (preferred default)
list-workbooks            (tableau server)          # full inventory
```

`search-content` is the right default for "I know the name". `list-views` with `name:eq:` matches display names, not URL slugs — for slugs use `viewUrlname:eq:{slug}` or `resolve-view-url`.

## Step 3: Select Views

If Step 2 returned a single `match` (from `resolve-view-url`), skip this step.

For workbook-browsing flows:

```
get-workbook              (tableau server)            # workbook details including views (requires workbookId)
```

Present views as a numbered list. The user can select specific views or say "all".

**Template mode:** after selecting views, also map each view to a chart placeholder in the template. Scan the template for charts and present the mapping for user confirmation.

### Step 3b: View Classification

Before chart-type detection, classify each view to determine the right **slide type** — not every view maps to an editable chart. Fetch `get-view-image` and `get-view-data`, then classify:

| Classification | Signal | Slide Type |
|---|---|---|
| **Simple chart** | CSV has 1 dimension + 1–3 measures, image shows a single chart | Editable chart slide (proceed to Step 4) |
| **KPI dashboard** | CSV has 1 row or few rows with many measures, image shows big numbers | KPI callout slide (see [slide-types.md](slide-types.md)) |
| **Multi-chart dashboard** | Image shows 3+ distinct chart areas, CSV is messy/concatenated | Decompose per Step 4b, or insight summary slide |
| **Crosstab / table** | CSV has 10+ columns, image shows a grid | Image fallback slide or table summary |
| **Map / geographic** | CSV contains lat/long or state/country columns, image shows a map | Image fallback + key stats from data |
| **Interactive / parameter** | View has input controls, "What If" in name | Description + link slide |
| **Forecast** | View shows confidence bands, "Forecast" in name | Chart slide (actuals only) + forecast note |
| **Detail table** | View name contains "Detail" / "Details", CSV has Order ID / Customer Name columns | Summary slide, not a chart |

Only **Simple chart** views proceed to the full Step 4 chart detection flow.

### Step 3c: Dashboard Structure (Dashboards Only)

When the view is a dashboard, call `get-dashboard-structure(viewId)`. One call replaces the legacy workflow (Metadata API + `.twb` download + XML parsing).

```
get-dashboard-structure   (tableau-powerpoint server)   # viewId (string)
```

The full schema and tier-handling are in [dashboard-scaffold.md](dashboard-scaffold.md#response-schema). The short version:

- **Use `zoneFraction`** (always 0–1 of canvas) for tile placement. Never divide by `canvas.width`.
- **Execute `fetchRecipe`** when `recipeStatus === "executable"`. Workbook calcs are inlined as VDS ad-hoc calculations — no manual formula reconstruction.
- **`recipeStatus` decisions:**

  | Status | Action |
  |---|---|
  | `executable` | Run the recipe verbatim (after date-truncation patch — see [recipe-patching.md](recipe-patching.md)) |
  | `requires_workbook_context` | Try once; if VDS rejects, crop screenshot to `sheet.zone` |
  | `no_data_access` | Crop screenshot — data is genuinely unreachable |

- **Fallback if `get-dashboard-structure` itself fails** (server disables workbook download, OAuth scope missing, older Tableau version): switch to the deep-inspection path — download the `.twb` and parse manually per [twb-parsing.md](twb-parsing.md), then `query-datasource` + `get-datasource-metadata` per sheet.

## Step 4: Chart Type & Color Detection

For each selected view, retrieve both data and a visual reference:

```
get-view-data             (tableau server)           # CSV (requires viewId)
get-view-image            (tableau server)          # screenshot (requires viewId; pass outputPath for a file on disk)
```

Use `width: 1200, height: 800` for clarity, or `width: 1600, height: 900` if embedding the image into a slide. Pass `outputPath` to write bytes to disk; without it the response carries a `data:image/png;base64,...` text block. Either way the bytes are reachable.

### Detection rules at a glance

| Step | Rule |
|---|---|
| Chart type | (1) Visually inspect screenshot; (2) check view name for hints; (3) analyse CSV shape as fallback. Full heuristics in [chart-mapping.md](chart-mapping.md). |
| Colours | Identify hex colours per bar/segment in the screenshot. Match against [tableau-color-palettes.md](tableau-color-palettes.md). Fall back to Tableau 10 only when no encoding is visible. |
| Encoded colour scales | If bars shade differently from each other (bright → muted, pink → gray → black), it's data encoding, not a series colour. Recreate with the per-point pattern in [python-pptx-patterns.md](python-pptx-patterns.md#per-point-color-formatting). A single-hue gradient loses the data meaning. |
| Axis baseline | Zero-based by default (`val_axis_min=0`). Only override when the Tableau view itself uses a non-zero baseline or when data contains negatives. |
| Reference lines | Dashed average/target lines → recreate with `add_vertical_reference_line` / `add_horizontal_reference_line` from [python-pptx-patterns.md](python-pptx-patterns.md#reference-lines). See also [reference-lines-and-ramps.md](reference-lines-and-ramps.md). |

Present the recommendation: "This looks like a **bar chart** with 3 categories. I'll use [blue, orange, red] from the Tableau view. Does that look right?" — and allow overrides (different chart type, "image only", custom colors).

**Template mode:** chart type is inherited from the template — skip type detection but still extract data.

### Step 4b: Dashboard Layout Mapping (Dashboards Only)

Use the `sheets[]` and `dashboardFilters[]` returned by Step 3c — the structure call already identified every component and its position. Each `kind: "worksheet"` entry gives chart placement; each `kind: "text"` entry gives a title/caption to render as a textbox.

| Option | When to use | How |
|---|---|---|
| **A — One chart per slide** | Each chart needs discussion (executive deck) | Decompose dashboard into individual slides, one per `worksheet` entry |
| **B — Dashboard-style single slide** | Executive summary or overview | Use `zoneFraction` to place every tile on one slide. Full scaffold in [dashboard-scaffold.md](dashboard-scaffold.md). Falls back to cropped screenshot for any sheet with `recipeStatus !== "executable"` |
| **C — Image-only** | Dashboard too complex to decompose | Use the screenshot as-is |

If a dashboard has more than 6 sheets or feels too cramped on one slide, prefer Option A. Reuse the same `fetchRecipe` data — just discard the zone math.

For **KPI tiles** within dashboards, extract the numeric value and label from the screenshot and render as large formatted text (KPI text slide pattern in [python-pptx-patterns.md](python-pptx-patterns.md)).

## Step 5: Data Transformation

Parse the CSV from `get-view-data` (or the rows from a `fetchRecipe`) into the chart data format:

```json
[{ "name": "Series Name", "labels": ["Cat A", "Cat B"], "values": [100, 200] }]
```

### Transformation rules

| Rule | Detail |
|---|---|
| First column → `labels` | Categories on the discrete axis |
| Each subsequent numeric column → its own `series` | Use column header as `name` |
| Clean values | Strip `$`, `,`, `%`, `(`, `)` before converting to numbers |
| Replace nulls | Use `0` |
| Format date labels | Short strings: `"Jan 2025"`, `"Q1"`, `"2025"` |

Full CSV-to-JSON rules in [pptxgenjs-patterns.md](pptxgenjs-patterns.md).

### Sort-order preservation

| Chart | Sort |
|---|---|
| Horizontal bar | Sort **ascending** (smallest first). PowerPoint renders bars bottom-to-top, so largest ends up on top — matching Tableau's typical largest-at-top display. Snippet: `pairs = sorted(zip(labels, values), key=lambda x: x[1])` |
| All other types | Preserve Tableau's visual order exactly as shown in the screenshot |

### Data rescue (when CSV doesn't match the screenshot)

For dashboards, `get-view-data` returns the primary sheet only — usually not the clean dataset you need. Apply in order:

1. **`query-datasource`** (preferred for dashboards): `get-datasource-metadata` to discover fields, then targeted aggregation queries (`SUM(Sales) GROUP BY Region`). Filters from the dashboard are baked into `fetchRecipe` already.
2. **Read KPIs from the image** — for KPI dashboards.
3. **Defensive CSV parsing**:
   - `Measure Names` column → pivot: group by dimension, spread measures into columns.
   - lat/long columns → image fallback.
   - `>100` rows of detail → aggregate before charting, or image fallback.
   - First column is `Customer Name` / `Order ID` → detail table → summary slide.
4. **Insight narrative** — extract 3–5 most important numbers, write a text-based summary slide ([slide-types.md](slide-types.md)).
5. **Visual extraction** — read data labels, bar heights, KPI values from the screenshot. Always prefer image labels over guessing. Flag approximate values to the user.

## Step 6: Generate Strong Chart Titles

Write a **declarative sentence title** that communicates the key finding. Full guide in [strong-titles.md](strong-titles.md).

Two non-obvious rules to remember regardless:

- **Wire titles as text boxes, not as the chart's built-in title.** python-pptx defaults `chart.has_title = True`, which renders the series name as the chart title for single-series charts. Always set `chart.has_title = False` and render the declarative title via `add_textbox` above the chart (pattern in [python-pptx-patterns.md](python-pptx-patterns.md#per-chart-title-styling-on-dashboard-slides)).
- **Titles on every chart, including dashboard tiles.** For multi-chart slides scale to 8–10pt but keep the declarative-sentence format. A quarter-slide chart still deserves a finding, not a label.

## Step 7: Generate PowerPoint & Deliver

### Choose the generation tool

| Tool | When | Check |
|---|---|---|
| **python-pptx** (primary) | Default. All chart types, per-point formatting, multi-chart slides, template analysis. | `python -c "import pptx"` |
| **PptxGenJS** (optional) | Single-chart slides where the JSON-config-to-PPTX pipeline is faster. | `node -e "require('pptxgenjs')"` |

If python-pptx is available, use it. If both are available, use `generate-pptx.js` only for simple single-chart slides.

Patterns: [python-pptx-patterns.md](python-pptx-patterns.md) for chart creation, [slide-types.md](slide-types.md) for positioning constants.

### From-Scratch mode

Build a JSON config and run `generate-pptx.js`:

```json
{
  "outputPath": "Tableau_Export.pptx",
  "title": "Optional Presentation Title",
  "slides": [
    {
      "title": "Strong declarative chart title",
      "subtitle": "Source: Tableau Server — Superstore",
      "chartType": "bar",
      "data": [{"name": "Sales", "labels": ["A","B","C"], "values": [100,200,150]}],
      "colors": ["4E79A7", "F28E2B", "E15759"],
      "showLegend": true,
      "showDataLabels": false,
      "showPercent": false,
      "axisMin": 0,
      "axisMax": null
    }
  ]
}
```

Write the config to a temp file, then:

```bash
node scripts/generate-pptx.js /path/to/config.json
```

Script path is relative to this skill's directory (`scripts/generate-pptx.js`). A relative `outputPath` resolves under `$TABLEAU_PPTX_OUTPUT_DIR` when set, otherwise `<home>/tableau-to-powerpoint` (never the OS temp dir); an absolute path is used as-is.

### Template Injection mode

For an existing template with chart placeholders:

Use python-pptx (`pip install python-pptx`) — it opens the existing deck and swaps each placeholder chart's data in place, keeping the template's type and styling:

```python
from pptx import Presentation
from pptx.chart.data import CategoryChartData

prs = Presentation("template.pptx")
for slide in prs.slides:
    for shape in slide.shapes:
        if shape.has_chart:
            chart_data = CategoryChartData()
            chart_data.categories = labels
            chart_data.add_series(series_name, values)
            shape.chart.replace_data(chart_data)
prs.save("output.pptx")
```

### Source attribution (required)

Every slide must carry a source line in the footer:

- Format: `"Source: Tableau Server — [Workbook Name]"` or `"Source: Tableau Cloud — [Workbook Name]"`. Optionally include export date: `"… (exported 2026-03-20)"`.
- Position: bottom of slide (`y = 6.8` widescreen, using subtitle position).
- Style: 9pt, light gray (`#999999`).
- Template mode: use the template's footer style if it has one.

In a JSON config, set the `subtitle` field on every slide. In python-pptx, use the `add_source_line()` helper — see [defaults.md](defaults.md) and [python-pptx-patterns.md](python-pptx-patterns.md).

### Delivery report

Tell the user:

- Output file path
- Number of slides created
- Chart types used per slide
- Any views that fell back to image-only mode
- Reminder that charts are fully editable in PowerPoint
