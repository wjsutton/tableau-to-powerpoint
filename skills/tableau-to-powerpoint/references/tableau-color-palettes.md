# Tableau Color Palettes & Style Constants

## Template Brand Colour Extraction

When the user provides a branded template, extract colours from it before falling back to Tableau palettes:

1. **Look for colour swatch slides** — commonly titled "Our Colours", "Brand Guidelines", "Style Guide", "Colour Palette":
```python
for slide in prs.slides:
    for shape in slide.shapes:
        if shape.has_text_frame:
            for para in shape.text_frame.paragraphs:
                text = para.text.strip()
                if text.startswith('#') and len(text) == 7:
                    print(f"Brand colour: {text[1:]}")  # Strip # for PptxGenJS format
        try:
            if hasattr(shape, 'fill') and shape.fill.type is not None:
                rgb = shape.fill.fore_color.rgb
                print(f"Shape fill: {rgb}")
        except (AttributeError, TypeError):
            pass
```

2. **Use brand colours instead of Tableau palette** when generating charts from a template.

See [template-analysis.md](template-analysis.md) for the full template analysis workflow.

## Color Extraction from View Images (Primary Approach)

When you have a `get-view-image` screenshot, visually identify the colors used for each series/segment in the chart. Extract approximate hex values. To improve accuracy, match against the known Tableau palettes below — if a color is close to a known Tableau color, use the exact Tableau hex value.

### Tips for identifying colors from images
- Bar/column charts: look at each bar's fill color
- Line charts: look at each line's stroke color
- Pie/doughnut: look at each segment's fill color
- If the chart uses a single color with varying shades, note the base hue and create a gradient array
- If you can't confidently identify colors, fall back to the Tableau 10 palette

## Tableau Standard Palettes

### Tableau 10 (Default)
The most commonly used Tableau palette. Use as fallback when colors can't be extracted.
```
4E79A7  F28E2B  E15759  76B7B2  59A14F
EDC948  B07AA1  FF9DA7  9C755F  BAB0AC
```

### Tableau 20
Extended version with lighter alternates for each color.
```
4E79A7  A0CBE8  F28E2B  FFBE7D  E15759  FF9D9A
76B7B2  8CD17D  59A14F  B6992D  EDC948  F1CE63
B07AA1  D4A6C8  FF9DA7  FFC0CB  9C755F  BAB0AC
```

### Tableau Color Blind
Accessible palette for color-blind-friendly visualizations.
```
1170AA  FC7D0B  A3ACB9  57606C  5FA2CE
C85200  7B848F  E8E8E8  A7C6ED  FFDBA5
```

### Tableau Seattle Grays
Muted palette for professional/corporate settings.
```
767F8B  B3B7B8  D4D4D4  989CA3  A2ACBD
C8C8C8  7F7F7F  E5E5E5  CDCED0  9B9FA3
```

### Tableau Jewel Bright
Vibrant palette for impact.
```
EB1E2C  FD6F30  F9A729  F9D23C  5FB7E5
60CEAC  9673C5  F891CF  C5E3AB  E18AAC
```

### Tableau Classic 10
Legacy default palette (pre-2016).
```
1F77B4  FF7F0E  2CA02C  D62728  9467BD
8C564B  E377C2  7F7F7F  BCBD22  17BECF
```

## Style Constants (Tableau Default Look)

| Property | Value | Notes |
|---|---|---|
| Background | `FFFFFF` | Clean white |
| Title color | `333333` | Dark gray, not pure black |
| Title font size | 16pt | Bold |
| Title font | `Arial` | Fallback for Tableau Book/Benton Sans |
| Axis label color | `666666` | Medium gray |
| Axis label size | 10pt | Regular weight |
| Value gridlines | `E6E6E6` at 0.5pt | Subtle light gray |
| Category gridlines | Hidden | `style: "none"` |
| Legend font size | 9pt | |
| Legend color | `666666` | Same as axis labels |
| Legend position | Bottom (`b`) | For multi-series; hidden for single series |
| Data label color | `333333` | Same as title |
| Chart area border | None | Clean, borderless |
| Subtitle/source color | `999999` | Light gray, 9pt |

## PptxGenJS Color Format
- All colors are 6-character hex strings **without** the `#` prefix
- Example: `"4E79A7"` not `"#4E79A7"`

## Per-Bar Gradient Colors (Sequential/Diverging Schemes)

When Tableau applies a **sequential** or **diverging** color scheme across bars in a single series (each bar is a different shade rather than the same series color), you need per-point color formatting.

### Detecting Gradient Color Usage
- All bars in a single series have different shades of the same hue (sequential) or transition between two hues (diverging)
- Common in ranking charts with intensity encoding, heatmap-style bars, or variance/deviation charts
- Look at the screenshot: if bars gradually shift in color from one end to the other, this is a gradient scheme

### Color Interpolation Approach
1. Extract the two **endpoint colors** from the screenshot (lightest and darkest bars, or the two extremes of a diverging scheme)
2. Interpolate between them based on each bar's position or value rank
3. For diverging schemes, also identify the **midpoint color** (often white or light gray)

### Interpolation Helper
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
```

### PptxGenJS Workaround
PptxGenJS does not natively support per-point colors in a single series. Workaround: create **one series per data point**, each with its own color. Each series has one value and `null` for other categories:

```json
{
  "data": [
    { "name": " ", "labels": ["A","B","C"], "values": [100, null, null] },
    { "name": " ", "labels": ["A","B","C"], "values": [null, 200, null] },
    { "name": " ", "labels": ["A","B","C"], "values": [null, null, 150] }
  ],
  "colors": ["C6DBEF", "6BAED6", "2171B5"],
  "showLegend": false
}
```

### python-pptx Implementation (Preferred for Gradients)
python-pptx supports true per-point formatting — see [python-pptx-patterns.md](python-pptx-patterns.md) for full examples:

```python
from pptx.dml.color import RGBColor

series = chart.series[0]
colors = interpolate_colors("C6DBEF", "2171B5", len(series.points))
for i, point in enumerate(series.points):
    point.format.fill.solid()
    point.format.fill.fore_color.rgb = RGBColor.from_string(colors[i])
```
