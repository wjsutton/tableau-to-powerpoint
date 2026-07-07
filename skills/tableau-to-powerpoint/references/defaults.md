# Style defaults, supported chart types, dependencies, QA

The skill's defaults — what gets produced if the user expresses no preferences. Override anything by setting the relevant field in the slide config or by specifying preferences in conversation.

## Supported chart types

| Type | Config value | Best for |
|---|---|---|
| Horizontal bar | `bar` | Rankings, categorical comparisons |
| Vertical bar (column) | `column` | Time comparisons, few categories |
| Stacked bar | `stackedBar` | Part-to-whole across categories |
| Stacked column | `stackedColumn` | Part-to-whole over time |
| Line | `line` | Trends, time series |
| Pie | `pie` | Proportions (2–6 segments max) |
| Doughnut | `doughnut` | Modern alternative to pie |
| Scatter | `scatter` | Correlation, two numeric variables |
| Diverging bar | `divergingBar` | Positive/negative comparisons, variance from baseline |
| Image only | `image` | Fallback for complex visualizations |

## Style defaults

All charts use Tableau-inspired styling by default:

- White background, clean and borderless
- Subtle gray gridlines (value-axis only)
- Arial font; dark gray titles (16pt bold); medium gray axis labels (10pt)
- Colors extracted from the Tableau view image; Tableau 10 palette as fallback
- Legend at bottom for multi-series; hidden for single series
- Zero-based value axis unless the Tableau view itself uses a non-zero baseline or the data contains negatives

## Dependencies

| Tool | Role | Install |
|---|---|---|
| **python-pptx** | Primary generation tool — charts, templates, multi-chart slides | `pip install python-pptx` |
| **Tableau MCP tools** | Server access | provided by the host MCP server: `resolve-view-url`, `list-workbooks`, `get-workbook`, `get-dashboard-structure`, `get-view-data`, `get-view-image`, `query-datasource`, `get-datasource-metadata`, `search-content` |
| **Node.js + pptxgenjs** | Optional enhancement for simple chart slides via `generate-pptx.js` | `npm install pptxgenjs` |

Use python-pptx unless a single-chart slide pipeline through `generate-pptx.js` is faster for the case at hand.

## QA process

After generating the PPTX, verify before delivery:

1. **Source line on every slide.** Default: `"Source: Tableau Server — [workbook name]"`. Position at slide bottom (`y = 6.8` widescreen), 9pt, light gray (#999999).
2. **Slide dimensions match the template.** Standard `10 × 7.5"` vs widescreen `13.333 × 7.5"` — adjust positioning constants accordingly.
3. **Thumbnail inspection** if the PPTX skill's QA workflow is available — catches format-code bugs (`8310%'`), title overflow, mis-scaled tiles.
4. **Report to the user**: output path, slide count, chart types per slide, any views that fell back to image/summary, reminder that charts are editable in PowerPoint.
