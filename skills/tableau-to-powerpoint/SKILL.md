---
name: tableau-to-powerpoint
description: >
  Export Tableau Server dashboards and views to PowerPoint with editable charts.
  Use this skill when the user asks to "export Tableau to PowerPoint", "make a
  deck from Tableau", "create slides from Tableau", "make editable charts from
  Tableau", "Tableau to pptx", "turn Tableau dashboards into a presentation",
  "export views to slides", or mentions Tableau + PowerPoint/pptx/slides/deck
  together. Also triggers when a user has a .pptx template and wants to inject
  Tableau data into its chart placeholders.
---

# Tableau to PowerPoint

Export Tableau Server views as **editable** PowerPoint charts that match Tableau's visual style. Unlike Tableau's native export (which embeds static images), this produces charts recipients can modify in PowerPoint.

## Division of labour (two MCP servers + this skill)

This plugin ships two MCP servers; the skill drives both and then draws the deck itself:

1. **`tableau-powerpoint`** (companion server, this repo) — `resolve-view-url` and `get-dashboard-structure`. These make their own authenticated Tableau REST calls (same auth env vars) to turn a pasted URL into LUIDs and a dashboard into a sheet-by-sheet plan with pre-built fetch recipes.
2. **`tableau`** (the official Tableau MCP server, unforked) — fetches the data: `get-view-data`, `query-datasource`, `get-view-image`, `get-datasource-metadata`, `list-workbooks`, `search-content`, …
3. **This skill** — shapes the tuples into series and generates the `.pptx` locally with **python-pptx** (preferred) or the bundled `scripts/generate-pptx.js` (PptxGenJS). Both produce native, editable Office chart objects (`ppt/charts/*.xml`), never screenshots.

## When NOT to use this skill

- **Pixel-perfect fidelity asks** ("I want it to look exactly like the dashboard") — use the `tableau` server's `get-view-image` and place the image; say so up front.
- **No Tableau content involved** — a plain "make me a PowerPoint" belongs to a general pptx workflow, not this skill.
- **Viz types with no native Office equivalent** (maps, heatmaps, gantt, bullet) — export those as images instead ([troubleshooting.md](references/troubleshooting.md)).

## Step 0 — Pick a mode

Ask once, up front:

> "Editable native charts (recipients can modify) or an image of the dashboard on a slide (layout preserved exactly, faster)?"

| Answer | Path | Tool calls |
|---|---|---|
| Image on a slide | `resolve-view-url` → `get-view-image({ outputPath })` → image-slide scaffold | 2 |
| Editable charts (default) | Fast Path below | 5–10 |
| User has a `.pptx` template with chart placeholders | Template injection — see [full-workflow.md](references/full-workflow.md#template-injection-mode) | varies |

When unsure, default to **editable** and fall back to image per [troubleshooting.md](references/troubleshooting.md). If the user's request is vague ("export my Tableau stuff") or involves browsing a workbook, use the conversational walkthrough in [full-workflow.md](references/full-workflow.md) instead of the Fast Path.

## Fast Path (editable charts)

```
1. resolve-view-url(url)                          → viewLuid + isDashboard + viewFilters [1 call]
2. get-view-image(viewLuid, outputPath)           → screenshot — visual sanity check     [1 call]
3. get-dashboard-structure(viewLuid)              → sheets[] with fetchRecipes           [1 call]
4. PATCH each fetchRecipe (date truncation etc.)  → corrected recipes                    [0 calls]
5. for each sheet.fetchRecipe: execute            → tuples                               [N calls]
6. run the scaffold locally                       → PPTX                                 [0 calls]
```

For a 3-chart dashboard with calculated measures: **6 tool calls, ~12 s**.

**Step 2 is mandatory, not optional.** Look at the image *before* executing recipes — granularity (months vs days, % vs raw, top-10 vs all) is visible at a glance. A line chart whose x-axis says "2021 / 2022 / 2023" expects ~36 monthly points; if a recipe is about to return 1,000+ rows, the recipe is wrong. See [recipe-patching.md](references/recipe-patching.md).

**Step 4 is critical.** `get-dashboard-structure` has a known blind spot for date-truncation aggregations — execute the recipe verbatim and you'll get row-level data instead of bucketed data. The patch is mechanical and documented in [recipe-patching.md](references/recipe-patching.md).

## MCP tool cheat sheet

| If you have… | Call | Output |
|---|---|---|
| A URL the user pasted | `resolve-view-url(url)` | `viewLuid`, `isDashboard`, `viewFilters`, `recommendedNextCall` |
| A view LUID (dashboard or worksheet) | `get-dashboard-structure(viewId)` | `sheets[]` with `zoneFraction` and pre-built `fetchRecipe` |
| A sheet's `fetchRecipe` | Execute it verbatim (after patching dates) | CSV or JSON tuples |
| A view to render as image | `get-view-image({ viewId, outputPath })` | File on disk + `{ path, bytes, mimeType }` |
| A sheet with `recipeStatus !== "executable"` | Crop dashboard screenshot to `sheet.zoneFraction` | Image fallback |

**Never call `get-view-data` on a dashboard LUID** — it silently returns only the primary sheet.

## Reference index

| When you need to… | Read |
|---|---|
| Walk through the full conversational workflow (vague requests, batch mode, three modes) | [full-workflow.md](references/full-workflow.md) |
| Patch `fetchRecipe` for date truncations / aggregations | [recipe-patching.md](references/recipe-patching.md) |
| Lay out a multi-chart dashboard on one slide (and the full `get-dashboard-structure` schema) | [dashboard-scaffold.md](references/dashboard-scaffold.md) |
| Recreate dashed reference lines or color ramps | [reference-lines-and-ramps.md](references/reference-lines-and-ramps.md) |
| Pick a chart type from image + CSV | [chart-mapping.md](references/chart-mapping.md) |
| Write a strong, declarative chart title | [strong-titles.md](references/strong-titles.md) |
| Match Tableau colors / pick a palette | [tableau-color-palettes.md](references/tableau-color-palettes.md) |
| Write OOXML number format codes (`0%`, `#,##0`, …) | [format-codes.md](references/format-codes.md) |
| Pick a slide type for non-chart views (KPI, table, map) | [slide-types.md](references/slide-types.md) |
| Generate PPTX with python-pptx | [python-pptx-patterns.md](references/python-pptx-patterns.md) |
| Generate PPTX with PptxGenJS | [pptxgenjs-patterns.md](references/pptxgenjs-patterns.md) |
| Analyse a brand template before generating | [template-analysis.md](references/template-analysis.md) |
| Parse a `.twb` directly (deep-inspection fallback) | [twb-parsing.md](references/twb-parsing.md) |
| Handle a tool failure | [troubleshooting.md](references/troubleshooting.md) |
| Look up style defaults, supported chart types, dependencies, QA | [defaults.md](references/defaults.md) |

## Common fallbacks (full list in [troubleshooting.md](references/troubleshooting.md))

| Symptom | Action |
|---|---|
| Any Tableau call fails with an auth/sign-in/config error | Call `test-connection` first — it classifies the failure (bad URL, wrong site, expired PAT, not configured) and returns the exact fix to relay to the user |
| Recipe returns thousands of daily rows for a monthly chart | Date-truncation patch missed — see [recipe-patching.md](references/recipe-patching.md) |
| `recipeStatus: "no_data_access"` or recipe rejected by VDS | Crop screenshot to `sheet.zoneFraction`, ship as image tile |
| `get-dashboard-structure` returns `XML_ENTITY_LIMIT` / `TWB_NOT_FOUND` | Read `fallback` field in error — switch to `get-view-image` + `query-datasource` |

## Source attribution (required default)

Every slide must carry: `"Source: Tableau Server — [Workbook Name]"` (or `Tableau Cloud`), 9pt light gray, bottom of slide. Set the `subtitle` field on each slide config or use the `add_source_line()` helper in [python-pptx-patterns.md](references/python-pptx-patterns.md). Full QA checklist in [defaults.md](references/defaults.md).
