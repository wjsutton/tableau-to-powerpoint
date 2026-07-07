# python-pptx Chart Patterns for Tableau-Style Charts

python-pptx is the preferred tool when you need **per-point color formatting** (gradient bars, diverging colors), **multiple charts on one slide**, or when Python is available but Node.js is not.

## When to Use python-pptx vs PptxGenJS

| Scenario | Preferred Tool |
|---|---|
| Single standard chart per slide | Either — use whichever runtime is available |
| Per-bar/per-point color formatting | **python-pptx** (PptxGenJS has no native per-point support) |
| Multiple charts on one slide (dashboard layout) | **python-pptx** (more natural API for positioning) |
| Diverging bar chart with conditional colors | **python-pptx** |
| KPI text slides with formatted numbers | Either |
| Python available, Node.js not installed | **python-pptx** |
| Node.js available, Python not installed | **PptxGenJS** |

## Installation

```bash
pip install python-pptx
```

## Creating a Presentation from Scratch

```python
from pptx import Presentation
from pptx.util import Inches, Pt, Emu
from pptx.dml.color import RGBColor
from pptx.enum.chart import XL_CHART_TYPE, XL_LEGEND_POSITION, XL_LABEL_POSITION, XL_TICK_MARK
from pptx.enum.shapes import MSO_CONNECTOR
from pptx.enum.dml import MSO_LINE_DASH_STYLE
from pptx.chart.data import CategoryChartData

prs = Presentation()

# Set widescreen 16:9 dimensions (13.333 x 7.5 inches)
prs.slide_width = Inches(13.333)
prs.slide_height = Inches(7.5)

# Use blank layout
blank_layout = prs.slide_layouts[6]
slide = prs.slides.add_slide(blank_layout)
```

## Always use the enum constants, not raw integers

python-pptx exposes enums (`XL_TICK_MARK`, `XL_LEGEND_POSITION`, `MSO_CONNECTOR`, `MSO_LINE_DASH_STYLE`, etc.) that wrap the underlying OOXML integer values. **Always import and use the enum** — `axis.major_tick_mark = XL_TICK_MARK.NONE`, never `axis.major_tick_mark = 2`.

The raw integers do not validate at assignment time on every property — and where they do, the validators are inconsistent. For example:
- `axis.major_tick_mark = 0` raises `ValueError: 0 is not a valid XL_TICK_MARK` (0 *is* the enum value of `XL_TICK_MARK.NONE`, but the property setter coerces through the enum and rejects raw ints below 1).
- `axis.major_tick_mark = 2` is silently accepted and means `XL_TICK_MARK.OUTSIDE`, which is the opposite of what you want when hiding tick marks.

If you mean "no tick marks", write `XL_TICK_MARK.NONE`. The integer values exist for serialisation, not for application code.

## Tableau Style Constants

```python
# Match these to the Tableau style constants in tableau-color-palettes.md
STYLE = {
    "bg_color": RGBColor(0xFF, 0xFF, 0xFF),
    "title_color": RGBColor(0x33, 0x33, 0x33),
    "title_font_size": Pt(16),
    "title_font": "Arial",
    "subtitle_color": RGBColor(0x99, 0x99, 0x99),
    "subtitle_font_size": Pt(9),
    "axis_label_color": RGBColor(0x66, 0x66, 0x66),
    "axis_label_size": Pt(10),
    "gridline_color": RGBColor(0xE6, 0xE6, 0xE6),
    "data_label_color": RGBColor(0x33, 0x33, 0x33),
}

# Tableau 10 palette as RGBColor objects
TABLEAU_10 = [
    RGBColor(0x4E, 0x79, 0xA7), RGBColor(0xF2, 0x8E, 0x2B),
    RGBColor(0xE1, 0x57, 0x59), RGBColor(0x76, 0xB7, 0xB2),
    RGBColor(0x59, 0xA1, 0x4F), RGBColor(0xED, 0xC9, 0x48),
    RGBColor(0xB0, 0x7A, 0xA1), RGBColor(0xFF, 0x9D, 0xA7),
    RGBColor(0x9C, 0x75, 0x5F), RGBColor(0xBA, 0xB0, 0xAC),
]
```

## Bar Chart (Horizontal)

> **⚠️ Category ordering gotcha — always reverse for descending visual order.**
> `python-pptx` renders horizontal bar categories **bottom→top**. Data returned by
> `query-datasource` with `sortDirection: "DESC"` arrives highest-first (index 0 = West,
> index 3 = South). If you pass it straight to `CategoryChartData`, West ends up at the
> *bottom* of the chart — the opposite of what Tableau shows. **Reverse the list** before
> building `chart_data` so the highest value appears at the top:
>
> ```python
> rows = sorted(rows, key=lambda r: r["SUM(Sales)"])   # ASC → renders top-to-bottom as DESC
> ```
>
> Rule of thumb: **VDS DESC → reverse before passing to CategoryChartData.**

```python
from pptx.chart.data import CategoryChartData

chart_data = CategoryChartData()
# Reverse DESC-sorted data so highest value renders at the top of a horizontal bar chart
chart_data.categories = ["Home Office", "Corporate", "Consumer"]
chart_data.add_series("Sales", (440068, 715806, 1170659))

chart = slide.shapes.add_chart(
    XL_CHART_TYPE.BAR_CLUSTERED, Inches(0.5), Inches(1.4),
    Inches(12.33), Inches(5.2), chart_data
).chart

# Style the chart
chart.has_legend = False
chart.has_title = False  # prevent series name leaking as built-in chart title
plot = chart.plots[0]
plot.gap_width = 80

# Axis styling — use helper; val_axis_min=0 enforces a zero-based axis by default
style_axes_tableau(chart, val_axis_min=0)

# Series color
series = chart.series[0]
series.format.fill.solid()
series.format.fill.fore_color.rgb = RGBColor(0x4E, 0x79, 0xA7)
```

## Column Chart (Vertical Bars)

Same as bar chart but use `XL_CHART_TYPE.COLUMN_CLUSTERED`:

```python
chart = slide.shapes.add_chart(
    XL_CHART_TYPE.COLUMN_CLUSTERED, Inches(0.5), Inches(1.4),
    Inches(12.33), Inches(5.2), chart_data
).chart

chart.has_title = False  # prevent series name leaking as built-in chart title
style_axes_tableau(chart, val_axis_min=0)
```

## Stacked Bar / Stacked Column

```python
# Stacked horizontal
XL_CHART_TYPE.BAR_STACKED
# Stacked vertical
XL_CHART_TYPE.COLUMN_STACKED

# Apply colors to each series
for i, series in enumerate(chart.series):
    series.format.fill.solid()
    series.format.fill.fore_color.rgb = TABLEAU_10[i % len(TABLEAU_10)]
```

## Line Chart

```python
chart_data = CategoryChartData()
chart_data.categories = ["Jan", "Feb", "Mar", "Apr", "May", "Jun"]
chart_data.add_series("Admissions", (420, 385, 350, 310, 295, 280))

chart = slide.shapes.add_chart(
    XL_CHART_TYPE.LINE_MARKERS, Inches(0.5), Inches(1.4),
    Inches(12.33), Inches(5.2), chart_data
).chart

# Line styling
series = chart.series[0]
series.format.line.fill.solid()
series.format.line.fill.fore_color.rgb = RGBColor(0x4E, 0x79, 0xA7)
series.format.line.width = Pt(2.5)
series.smooth = False
```

## Pie / Doughnut Chart

```python
chart_data = CategoryChartData()
chart_data.categories = ["Consumer", "Corporate", "Home Office"]
chart_data.add_series("Sales", (1170659, 715806, 440068))

# Use XL_CHART_TYPE.PIE or XL_CHART_TYPE.DOUGHNUT
chart = slide.shapes.add_chart(
    XL_CHART_TYPE.PIE, Inches(2.5), Inches(1.4),
    Inches(8.33), Inches(5.2), chart_data
).chart

# Data labels with percentages
plot = chart.plots[0]
plot.has_data_labels = True
data_labels = plot.data_labels
data_labels.number_format = '0%'
data_labels.font.size = Pt(10)
data_labels.font.color.rgb = RGBColor(0x33, 0x33, 0x33)

# Per-slice colors
for i, point in enumerate(chart.series[0].points):
    point.format.fill.solid()
    point.format.fill.fore_color.rgb = TABLEAU_10[i]

# Legend
chart.has_legend = True
chart.legend.position = XL_LEGEND_POSITION.BOTTOM
chart.legend.font.size = Pt(9)
chart.legend.include_in_layout = False
```

## Per-Point Color Formatting

This is the key pattern that python-pptx supports and PptxGenJS does not. Use it for gradient bars, diverging bars, or any chart where each data point needs its own color.

```python
series = chart.series[0]
colors = ["C6DBEF", "9ECAE1", "6BAED6", "4292C6", "2171B5", "084594"]

for i, point in enumerate(series.points):
    point.format.fill.solid()
    point.format.fill.fore_color.rgb = RGBColor.from_string(colors[i])
```

### Diverging Bar (Conditional Coloring by Sign)

```python
positive_color = RGBColor(0x4E, 0x79, 0xA7)  # blue
negative_color = RGBColor(0xE1, 0x57, 0x59)  # red

series = chart.series[0]
for i, point in enumerate(series.points):
    point.format.fill.solid()
    if values[i] >= 0:
        point.format.fill.fore_color.rgb = positive_color
    else:
        point.format.fill.fore_color.rgb = negative_color
```

### Gradient Interpolation

```python
def interpolate_colors(color1_hex, color2_hex, n):
    """Generate n colors between two hex endpoints (without # prefix)."""
    r1, g1, b1 = int(color1_hex[:2], 16), int(color1_hex[2:4], 16), int(color1_hex[4:], 16)
    r2, g2, b2 = int(color2_hex[:2], 16), int(color2_hex[2:4], 16), int(color2_hex[4:], 16)
    return [
        f"{int(r1 + (r2 - r1) * i / (n - 1)):02X}"
        f"{int(g1 + (g2 - g1) * i / (n - 1)):02X}"
        f"{int(b1 + (b2 - b1) * i / (n - 1)):02X}"
        for i in range(n)
    ]

# Example: navy to pink gradient across 17 bars
colors = interpolate_colors("084594", "E15759", 17)
for i, point in enumerate(series.points):
    point.format.fill.solid()
    point.format.fill.fore_color.rgb = RGBColor.from_string(colors[i])
```

## Reference Lines

Recreate Tableau reference lines (averages, targets, thresholds) using an overlay connector shape on the slide, positioned in chart-relative coordinates. The chart's plot area insets are unreliable to query, so position the line using the chart shape's bounding box and the axis range.

```python
from pptx.util import Pt, Inches, Emu
from pptx.dml.color import RGBColor

def add_vertical_reference_line(slide, chart_shape, value, axis_min, axis_max,
                                label=None, color=RGBColor(0x66, 0x66, 0x66)):
    """Draw a dashed vertical reference line at `value` across a horizontal bar chart.

    chart_shape — the shape returned by slide.shapes.add_chart(...)
    axis_min/axis_max — must match the chart's minimum_scale/maximum_scale values.
    """
    # Approximate plot area inside chart shape. Tune these per layout if needed.
    plot_left_frac = 0.18     # left padding for category labels
    plot_right_frac = 0.98
    plot_top_frac = 0.05
    plot_bottom_frac = 0.92

    cx, cy, cw, ch = chart_shape.left, chart_shape.top, chart_shape.width, chart_shape.height
    x_frac = plot_left_frac + (value - axis_min) / (axis_max - axis_min) * (plot_right_frac - plot_left_frac)
    x = cx + int(cw * x_frac)
    y_top = cy + int(ch * plot_top_frac)
    y_bot = cy + int(ch * plot_bottom_frac)

    line = slide.shapes.add_connector(MSO_CONNECTOR.STRAIGHT, x, y_top, x, y_bot)
    line.line.color.rgb = color
    line.line.width = Pt(1)
    line.line.dash_style = MSO_LINE_DASH_STYLE.DASH

    if label:
        lbl = slide.shapes.add_textbox(x - Inches(0.4), y_top - Inches(0.25), Inches(0.8), Inches(0.25))
        p = lbl.text_frame.paragraphs[0]
        p.text = label
        p.font.size = Pt(8)
        p.font.color.rgb = color


def add_horizontal_reference_line(slide, chart_shape, value, axis_min, axis_max,
                                  label=None, color=RGBColor(0x66, 0x66, 0x66)):
    """Draw a dashed horizontal reference line at `value` across a column/line chart."""
    plot_left_frac = 0.08
    plot_right_frac = 0.97
    plot_top_frac = 0.05
    plot_bottom_frac = 0.88

    cx, cy, cw, ch = chart_shape.left, chart_shape.top, chart_shape.width, chart_shape.height
    y_frac = plot_bottom_frac - (value - axis_min) / (axis_max - axis_min) * (plot_bottom_frac - plot_top_frac)
    y = cy + int(ch * y_frac)
    x_left = cx + int(cw * plot_left_frac)
    x_right = cx + int(cw * plot_right_frac)

    line = slide.shapes.add_connector(MSO_CONNECTOR.STRAIGHT, x_left, y, x_right, y)
    line.line.color.rgb = color
    line.line.width = Pt(1)
    line.line.dash_style = MSO_LINE_DASH_STYLE.DASH

    if label:
        lbl = slide.shapes.add_textbox(x_right + Inches(0.05), y - Inches(0.15), Inches(0.6), Inches(0.25))
        p = lbl.text_frame.paragraphs[0]
        p.text = label
        p.font.size = Pt(8)
        p.font.color.rgb = color
```

The `plot_*_frac` values are approximations — tune them per chart if the line drifts from the correct position. Always pass `axis_min`/`axis_max` values that exactly match what you set on `val_axis.minimum_scale`/`maximum_scale`.

## Multi-Chart Slide Layouts

Use explicit `Inches()` positioning to place multiple charts on a single 13.333 x 7.5" slide.

### Positioning Reference

| Layout | Chart | x | y | w | h |
|---|---|---|---|---|---|
| **2 side-by-side** | Left | 0.3 | 1.2 | 6.2 | 5.5 |
| | Right | 6.8 | 1.2 | 6.2 | 5.5 |
| **2 stacked** | Top | 0.3 | 1.0 | 12.5 | 2.8 |
| | Bottom | 0.3 | 4.0 | 12.5 | 2.8 |
| **3 (1 wide + 2 bottom)** | Top | 0.3 | 1.0 | 12.5 | 2.8 |
| | Bottom-left | 0.3 | 4.2 | 6.2 | 2.8 |
| | Bottom-right | 6.8 | 4.2 | 6.2 | 2.8 |
| **4 (2x2 grid)** | Top-left | 0.3 | 1.0 | 6.2 | 2.8 |
| | Top-right | 6.8 | 1.0 | 6.2 | 2.8 |
| | Bottom-left | 0.3 | 4.2 | 6.2 | 2.8 |
| | Bottom-right | 6.8 | 4.2 | 6.2 | 2.8 |
| **KPI banner + chart** | KPI text | 0.3 | 0.8 | 12.5 | 1.2 |
| | Chart | 0.3 | 2.3 | 12.5 | 4.5 |

### Example: Two Charts Side by Side

```python
from pptx import Presentation
from pptx.util import Inches, Pt
from pptx.enum.chart import XL_CHART_TYPE
from pptx.chart.data import CategoryChartData
from pptx.dml.color import RGBColor

prs = Presentation()
prs.slide_width = Inches(13.333)
prs.slide_height = Inches(7.5)

slide = prs.slides.add_slide(prs.slide_layouts[6])

# Chart 1 (left)
data1 = CategoryChartData()
data1.categories = ["A", "B", "C"]
data1.add_series("Series 1", (100, 200, 150))

chart1 = slide.shapes.add_chart(
    XL_CHART_TYPE.BAR_CLUSTERED,
    Inches(0.3), Inches(1.6), Inches(6.2), Inches(5.1), data1
).chart

# Chart 1 title
slide.shapes.add_textbox(Inches(0.3), Inches(1.0), Inches(6.2), Inches(0.5)).text_frame.paragraphs[0].text = "Chart 1 title"

# Chart 2 (right)
data2 = CategoryChartData()
data2.categories = ["X", "Y", "Z"]
data2.add_series("Series 2", (300, 250, 400))

chart2 = slide.shapes.add_chart(
    XL_CHART_TYPE.BAR_CLUSTERED,
    Inches(6.8), Inches(1.6), Inches(6.2), Inches(5.1), data2
).chart

# Chart 2 title
slide.shapes.add_textbox(Inches(6.8), Inches(1.0), Inches(6.2), Inches(0.5)).text_frame.paragraphs[0].text = "Chart 2 title"

prs.save("multi_chart.pptx")
```

### Per-Chart Title Styling on Dashboard Slides

Always render chart titles as **text boxes above the chart** (as shown here), and set `chart.has_title = False` on the chart itself. The built-in chart title auto-populates from the series name when there is a single series, producing a duplicate title.

```python
from pptx.util import Inches, Pt
from pptx.dml.color import RGBColor

txBox = slide.shapes.add_textbox(Inches(x), Inches(y - 0.5), Inches(w), Inches(0.4))
tf = txBox.text_frame
tf.word_wrap = True
p = tf.paragraphs[0]
p.text = "Declarative title even on small charts"
p.font.size = Pt(10)  # 8-10pt for dashboard charts
p.font.bold = True
p.font.color.rgb = RGBColor(0x33, 0x33, 0x33)
```

## KPI Text Slides

For single-value KPIs extracted from dashboards:

```python
slide = prs.slides.add_slide(prs.slide_layouts[6])

# KPI label
label_box = slide.shapes.add_textbox(Inches(1), Inches(2.0), Inches(11), Inches(0.8))
p = label_box.text_frame.paragraphs[0]
p.text = "Overall Survival Rate"
p.font.size = Pt(18)
p.font.color.rgb = RGBColor(0x66, 0x66, 0x66)
p.alignment = 1  # PP_ALIGN.CENTER

# KPI value
value_box = slide.shapes.add_textbox(Inches(1), Inches(3.0), Inches(11), Inches(1.5))
p = value_box.text_frame.paragraphs[0]
p.text = "54.7%"
p.font.size = Pt(60)
p.font.bold = True
p.font.color.rgb = RGBColor(0x4E, 0x79, 0xA7)
p.alignment = 1  # PP_ALIGN.CENTER
```

### Multiple KPIs in a Row

```python
kpis = [("Survival Rate", "54.7%"), ("Median Age", "62"), ("Total Patients", "1,247")]
kpi_width = 12.5 / len(kpis)

for i, (label, value) in enumerate(kpis):
    x = 0.4 + i * kpi_width

    # Label
    lb = slide.shapes.add_textbox(Inches(x), Inches(2.5), Inches(kpi_width - 0.2), Inches(0.5))
    p = lb.text_frame.paragraphs[0]
    p.text = label
    p.font.size = Pt(14)
    p.font.color.rgb = RGBColor(0x66, 0x66, 0x66)
    p.alignment = 1

    # Value
    vb = slide.shapes.add_textbox(Inches(x), Inches(3.2), Inches(kpi_width - 0.2), Inches(1.2))
    p = vb.text_frame.paragraphs[0]
    p.text = value
    p.font.size = Pt(44)
    p.font.bold = True
    p.font.color.rgb = RGBColor(0x4E, 0x79, 0xA7)
    p.alignment = 1
```

## Legend and Axis Styling

### Full Tableau-Style Axis Setup

```python
def style_axes_tableau(chart, show_cat_gridlines=False, val_axis_min=0, val_axis_max=None,
                       number_format="#,##0"):
    """Apply Tableau-style formatting to chart axes.

    val_axis_min defaults to 0 — zero-based axes are the default for rate/percentage/
    count data. Pass None only when the chart has negative values or a deliberately
    truncated baseline matching the Tableau view.

    number_format defaults to '#,##0' (integer with thousands separator) — matching
    Tableau's default number display. Always pass an explicit format; leaving it as
    'General' produces raw floats (e.g. 739813.6) instead of 739,814.
    Common values: '#,##0' → 739,814 | '#,##0.00' → 739,813.61 | '0%' → 83% | '"$"#,##0' → $739,814
    See format-codes.md for the full cheat sheet.
    """
    # Category axis
    cat_axis = chart.category_axis
    cat_axis.tick_labels.font.size = Pt(10)
    cat_axis.tick_labels.font.color.rgb = RGBColor(0x66, 0x66, 0x66)
    cat_axis.has_major_gridlines = show_cat_gridlines
    if not show_cat_gridlines:
        cat_axis.major_tick_mark = XL_TICK_MARK.NONE

    # Value axis
    val_axis = chart.value_axis
    val_axis.tick_labels.font.size = Pt(10)
    val_axis.tick_labels.font.color.rgb = RGBColor(0x66, 0x66, 0x66)
    val_axis.tick_labels.number_format = number_format   # ← REQUIRED: prevents raw floats
    val_axis.has_major_gridlines = True
    val_axis.major_gridlines.format.line.fill.solid()
    val_axis.major_gridlines.format.line.fill.fore_color.rgb = RGBColor(0xE6, 0xE6, 0xE6)
    val_axis.major_gridlines.format.line.width = Pt(0.5)
    if val_axis_min is not None:
        val_axis.minimum_scale = val_axis_min
    if val_axis_max is not None:
        val_axis.maximum_scale = val_axis_max

def style_legend_tableau(chart, position=XL_LEGEND_POSITION.BOTTOM):
    """Apply Tableau-style legend formatting."""
    chart.has_legend = True
    chart.legend.position = position
    chart.legend.font.size = Pt(9)
    chart.legend.font.color.rgb = RGBColor(0x66, 0x66, 0x66)
    chart.legend.include_in_layout = False
```

## Saving the Presentation

```python
prs.save("Tableau_Export.pptx")
print(f"SUCCESS: Tableau_Export.pptx")
```
