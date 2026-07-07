# Reference Lines and Color Ramps

Two patterns that come up in virtually every Tableau dashboard export but aren't handled by plain `generate-pptx.js` config. Both belong in your toolbelt before you start building a dashboard slide.

## Reference lines (dashed averages, targets, bands)

Tableau often renders a dashed line across a chart at a constant value — an "average survival rate" line, a quota, or a forecast benchmark. There are two ways to recreate this in native PowerPoint charts; pick based on whether the chart might be resized.

### Option A — overlay LINE shape (simpler)

Draws a separate PowerPoint line shape on top of the chart at the computed y (or x) coordinate. Simple, but **won't move if the chart is resized**. Use this for static layouts.

```python
from pptx.util import Inches, Pt, Emu
from pptx.enum.shapes import MSO_CONNECTOR
from pptx.dml.color import RGBColor

def add_horizontal_reference_line(slide, chart_shape, value, axis_min, axis_max,
                                   color=(130, 130, 130)):
    """Draw a dashed horizontal line across the plot area at `value`.
    Approximates plot area as 80% of chart height, offset 10% from the top."""
    cx, cy = chart_shape.left, chart_shape.top
    cw, ch = chart_shape.width, chart_shape.height
    plot_top = cy + int(ch * 0.10)
    plot_h   = int(ch * 0.80)
    if axis_max == axis_min:
        return
    frac = (axis_max - value) / (axis_max - axis_min)
    y = plot_top + int(plot_h * frac)
    x1 = cx + int(cw * 0.08)
    x2 = cx + int(cw * 0.95)
    line = slide.shapes.add_connector(MSO_CONNECTOR.STRAIGHT, x1, y, x2, y)
    line.line.color.rgb = RGBColor(*color)
    line.line.width = Pt(1)
    line.line.dash_style = 7  # MSO_LINE.DASH
    return line

def add_vertical_reference_line(slide, chart_shape, value, axis_min, axis_max,
                                 color=(130, 130, 130)):
    cx, cy = chart_shape.left, chart_shape.top
    cw, ch = chart_shape.width, chart_shape.height
    plot_left = cx + int(cw * 0.08)
    plot_w    = int(cw * 0.87)
    if axis_max == axis_min:
        return
    frac = (value - axis_min) / (axis_max - axis_min)
    x = plot_left + int(plot_w * frac)
    y1 = cy + int(ch * 0.10)
    y2 = cy + int(ch * 0.90)
    line = slide.shapes.add_connector(MSO_CONNECTOR.STRAIGHT, x, y1, x, y2)
    line.line.color.rgb = RGBColor(*color)
    line.line.width = Pt(1)
    line.line.dash_style = 7
    return line
```

### Option B — add the reference as a chart series (robust)

Add a second series with a constant value so PowerPoint's chart engine handles positioning. Stays aligned if the chart is resized.

- Add a series named "Average" whose values are the constant repeated per category.
- Set its chart type to line, its marker to none, and its line style to dashed.
- Hide its legend entry if the label is noisy.

```python
from pptx.chart.data import CategoryChartData
from pptx.enum.chart import XL_CHART_TYPE

data = CategoryChartData()
data.categories = category_labels
data.add_series("Survival Rate", measure_values)
data.add_series("Average", [average_value] * len(category_labels))

chart = slide.shapes.add_chart(XL_CHART_TYPE.BAR_CLUSTERED, x, y, w, h, data).chart
# After creation, change the second series to a dashed line overlay:
avg_series = chart.series[1]
avg_series.format.line.dash_style = 7
avg_series.smooth = False
# (Setting per-series chart type requires editing the chart XML directly.)
```

## Color ramps for data-encoded marks

When Tableau bars are shaded differently from each other — bright → muted, pink → gray → black, red → blue — the **color is the data**, not a series color. Replicating this with a single flat color loses the meaning.

### Divergent (e.g. "difference from average")

Use a two-poled ramp. Positive values get one hue, negative values the other, with a neutral midpoint.

```python
def divergent_color(value, max_abs, pos=(220, 90, 90), neg=(90, 120, 200), mid=(200, 200, 200)):
    """Return a hex color string for a value on a divergent ramp."""
    if max_abs == 0:
        return "%02X%02X%02X" % mid
    t = max(-1.0, min(1.0, value / max_abs))
    if t >= 0:
        r = int(mid[0] + (pos[0] - mid[0]) * t)
        g = int(mid[1] + (pos[1] - mid[1]) * t)
        b = int(mid[2] + (pos[2] - mid[2]) * t)
    else:
        t = -t
        r = int(mid[0] + (neg[0] - mid[0]) * t)
        g = int(mid[1] + (neg[1] - mid[1]) * t)
        b = int(mid[2] + (neg[2] - mid[2]) * t)
    return "%02X%02X%02X" % (r, g, b)
```

Wire into a chart by passing the array of per-point hexes via `chartColors` (PptxGenJS) or by setting each data point's fill individually in python-pptx (see the per-point pattern in [python-pptx-patterns.md](python-pptx-patterns.md#per-point-color-formatting)).

### Sequential (single-hue darkness)

Ramp from a light variant to the full-saturation color as the value grows.

```python
def sequential_color(value, vmin, vmax, base=(78, 121, 167)):
    """Light variant at vmin, full base at vmax. Use when values are all positive."""
    if vmax == vmin: t = 1.0
    else: t = (value - vmin) / (vmax - vmin)
    t = max(0.0, min(1.0, t))
    r = int(245 + (base[0] - 245) * t)
    g = int(245 + (base[1] - 245) * t)
    b = int(245 + (base[2] - 245) * t)
    return "%02X%02X%02X" % (r, g, b)
```

### Named Tableau palettes (fallback for categorical encodings)

| Palette | Hex |
|---|---|
| Tableau 10 | `4E79A7 F28E2B E15759 76B7B2 59A14F EDC948 B07AA1 FF9DA7 9C755F BAB0AC` |
| Tableau 20 | `4E79A7 A0CBE8 F28E2B FFBE7D 59A14F 8CD17D B6992D F1CE63 499894 86BCB6 E15759 FF9D9A 79706E BAB0AC D37295 FABFD2 B07AA1 D4A6C8 9D7660 D7B5A6` |
| Classic Red-Blue 11 (divergent) | `5F9EA0 7FB3B4 9EC9CA BFE0E0 DFEBEC F0F0F0 F5DAB0 EFBC79 E69B44 DA7917 B75405` |

Also see [tableau-color-palettes.md](tableau-color-palettes.md) for the full reference.

## When to NOT rebuild the chart

If the sheet's mark type is a map, a densely packed scatter, a Gantt, or anything with overlapping marks, don't try to rebuild. Crop the dashboard screenshot to the sheet's `zone` and ship that tile as an image — the `fetchRecipe` gives you the data if you want to label key points on top, but the main visual stays as-is. This is exactly what `recipeStatus: "requires_workbook_context"` signals when it appears: trust the fallback.
