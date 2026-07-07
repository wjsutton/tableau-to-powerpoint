# Chart Type Detection & Mapping

## Detection Heuristics

When analyzing data from `get-view-data` (CSV) and `get-view-image` (screenshot), apply these rules in order to determine the best chart type.

### 1. Visual Inspection (Highest Priority)

Look at the `get-view-image` screenshot first. Claude can directly see the chart type:
- **Bars going sideways** → `bar`
- **Bars going up** → `column`
- **Bars stacked on each other** → `stackedBar` or `stackedColumn`
- **Lines connecting points over time** → `line`
- **Circular segments** → `pie` or `doughnut`
- **Dots scattered across two axes** → `scatter`
- **Bars extending both left and right from a central axis** → `divergingBar`
- **Map, heatmap, treemap, Gantt, or other complex viz** → `image` (fallback)

### 2. View Name Hints (Secondary Signal)

View names in Tableau often contain chart type hints:
| Name contains | Suggested type |
|---|---|
| "bar", "horizontal" | `bar` |
| "column", "vertical" | `column` |
| "line", "trend", "time", "monthly", "weekly", "daily", "yearly" | `line` |
| "pie", "share", "proportion", "breakdown" | `pie` |
| "donut", "doughnut" | `doughnut` |
| "scatter", "correlation", "xy" | `scatter` |
| "diverging", "variance", "deviation", "change", "difference" | `divergingBar` |
| "stack" | `stackedBar` or `stackedColumn` |

### 3. Data Shape Analysis (Fallback)

When image inspection is inconclusive, analyze the CSV structure:

| First Column Type | Numeric Columns | Row Count | Recommended |
|---|---|---|---|
| Text/categories | 1 | 2-6 | `pie` or `bar` (ask user) |
| Text/categories | 1 | 7+ | `bar` (horizontal fits long lists) |
| Text/categories | 2+ | Any | `column` (grouped, multi-series) |
| Date/time | 1 | Any | `line` |
| Date/time | 2+ | Any | `line` (multi-series) |
| Numeric | 1 numeric | Any | `scatter` |
| Any | 0 | 1 | KPI/text slide (not a chart) |
| Any | 10+ | Any | `image` fallback (likely crosstab) |

### Detecting Date Columns

The first column is a date if its values match any of:
- ISO format: `2025-01-15`, `2025-01-15T00:00:00Z`
- Month-year: `Jan 2025`, `January 2025`, `2025-01`
- Quarter: `Q1 2025`, `Q1`, `2025 Q1`
- Year only: `2024`, `2025` (and all values are 4-digit numbers in a plausible year range)
- Day formats: `15-Jan-2025`, `01/15/2025`, `15/01/2025`

### Detecting Numeric Columns

A column is numeric if, after stripping `$`, `,`, `%`, `(`, `)`, the values parse as floats. Columns with headers like "Name", "Category", "Segment", "Region", "Department" are text even if they happen to contain numbers.

## Decision Flow

```
1. Look at get-view-image → can you identify the chart type?
   YES → use it
   NO  → continue

2. Does the view name contain a chart type hint?
   YES → use it, confirm with data shape
   NO  → continue

3. Analyze CSV:
   - Is first column dates/times? → line chart
   - Is first column text with 2-6 rows, 1 numeric col? → ask user: pie or bar?
   - Is first column text with 7+ rows? → bar (horizontal)
   - Multiple numeric columns? → grouped column or line (based on whether first col is date)
   - Two numeric columns, no text? → scatter
   - Only 1 row of data? → KPI text slide
   - 10+ columns? → image fallback

4. Present recommendation to user, allow override
```

## Edge Cases

### KPI / Single Value
- CSV has 1 row with 1-3 numeric values
- Don't make a chart — create a text slide with large formatted numbers
- Example: "Total Revenue: $2.3M | YoY Growth: +15%"

### Crosstab / Pivot Table
- CSV has many columns (>10) or is a dense matrix
- Can't meaningfully recreate as a single chart
- Use `image` fallback with the Tableau screenshot

### Multi-Sheet Dashboard
- A Tableau view may show multiple charts in one dashboard
- The CSV will contain data for the entire view, which may not map cleanly to one chart
- Classify per Step 3b View Classification, then decompose per Step 4b or create insight summary

### Unreliable CSV from Dashboards
For dashboard views, `get-view-data` returns data for the primary/first sheet, not the full dashboard. Apply this decision tree:

```
CSV has "Measure Names" column? → Pivot: group by dimension, spread measures into columns
CSV has lat/long columns? → Geographic view → image fallback + key stats
CSV has >100 rows of detail? → Aggregate or use query-datasource for clean data
CSV first column is "Customer Name" or "Order ID"? → Detail table → summary slide
CSV has only 1 aggregate row for a multi-chart dashboard? → Use query-datasource or visual extraction
```

Prefer `query-datasource` over `get-view-data` for dashboards — it lets you write targeted aggregation queries (e.g., `SUM(Sales) GROUP BY Region`) against the underlying datasource for clean chart data.

### Diverging / Variance Bar Chart
- Bars extend in both directions from a central zero or baseline axis
- Data contains both positive and negative values (e.g., profit/loss, variance from target, difference from average)
- Detection: visually two-directional bars in the screenshot, or CSV has a mix of positive and negative numbers in a single numeric column
- Implementation: use standard `bar` chart type with per-bar conditional coloring — positive values get one color (e.g., blue `4E79A7`), negative values get another (e.g., red `E15759`)
- In python-pptx, use the per-point color formatting pattern to assign colors based on sign (see [python-pptx-patterns.md](python-pptx-patterns.md))
- In PptxGenJS, pre-split the data into two series (positive and negative) with matching category arrays, each with its own color

### Percentage Data
- If all values in a numeric column sum to approximately 100, or the column header contains "%"
- Suggest `pie` or `doughnut` chart
- Set `showPercent: true` in the config

### Colour Encoding Cues

Not all colour variation is series colouring. Look for these signals that colour is encoding a data dimension:

| Visual signal | What it means | Action |
|---|---|---|
| Bars shift pink → gray → black across categories | "Difference from average" or diverging scale | Per-point colour pattern, map each bar individually |
| Bars graduate light → dark (single hue) | Magnitude or rank encoding | Per-point colour pattern with `interpolate_colors` |
| Bars strictly two-coloured by sign (positive/negative) | Diverging bar | Per-point conditional colour by sign |
| Dashed horizontal/vertical line crossing all bars | Reference line (average, target, threshold) | `add_vertical_reference_line` / `add_horizontal_reference_line` from [python-pptx-patterns.md](python-pptx-patterns.md#reference-lines) |

When colour encodes data, a single-hue gradient or palette fallback loses the data meaning. Use the per-point colour pattern in [python-pptx-patterns.md](python-pptx-patterns.md#per-point-color-formatting) and assign each point its exact colour from the screenshot.
