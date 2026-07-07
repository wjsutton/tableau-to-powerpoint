# Slide Type Catalogue

Not every Tableau view maps to a chart slide. This catalogue defines the slide types available and when to use each one, with positioning constants for both widescreen (13.333 x 7.5") and standard (10 x 7.5") slides.

## Slide Type Decision

| View Classification | Slide Type |
|---|---|
| Simple chart (1 dimension + 1-3 measures) | Full-width chart slide |
| KPI dashboard (big numbers, few metrics) | KPI callout slide |
| Multi-chart dashboard (3+ chart areas) | Insight summary slide or chart + insight slide |
| Crosstab / detail table | Image fallback slide or table slide |
| Map / geographic | Image fallback slide + key stats |
| Interactive / parameter view | Description + link slide |
| Forecast with confidence bands | Chart slide (actuals only) + forecast note |

## Positioning Constants

All values in inches. Use `Inches()` in python-pptx or direct numbers in PptxGenJS.

### Widescreen (13.333 x 7.5") — `LAYOUT_WIDE`

```python
WIDE = {
    "title_x": 0.5, "title_y": 0.3, "title_w": 12.33, "title_h": 0.8,
    "chart_x": 0.5, "chart_y": 1.4, "chart_w": 12.33, "chart_h": 5.2,
    "subtitle_x": 0.5, "subtitle_y": 6.8, "subtitle_w": 12.33, "subtitle_h": 0.4,
}
```

### Standard (10 x 7.5") — `LAYOUT_4x3`

```python
STD = {
    "title_x": 0.4, "title_y": 0.3, "title_w": 9.2, "title_h": 0.8,
    "chart_x": 0.4, "chart_y": 1.4, "chart_w": 9.2, "chart_h": 5.2,
    "subtitle_x": 0.4, "subtitle_y": 6.8, "subtitle_w": 9.2, "subtitle_h": 0.4,
}
```

---

## 1. Title Slide

Opening slide with presentation name and attribution.

```python
slide = prs.slides.add_slide(prs.slide_layouts[0])  # Or template's title layout

# Title
add_text(slide, "Superstore Sales Analysis", x=0.5, y=2.2, w=12.33, h=1.5,
         font_size=Pt(32), bold=True, color="333333", align="center")

# Subtitle
add_text(slide, "Source: Tableau Server — exported 2026-03-20", x=0.5, y=4.0, w=12.33, h=0.6,
         font_size=Pt(14), color="999999", align="center")
```

---

## 2. KPI Callout Slide

For dashboards dominated by large headline numbers. Supports 1-7 KPIs in a row.

```python
kpis = [
    ("Total Sales", "$2.3M"),
    ("Total Profit", "$286K"),
    ("Profit Ratio", "12.5%"),
    ("Total Orders", "9,994"),
]

kpi_width = 12.33 / len(kpis)
for i, (label, value) in enumerate(kpis):
    x = 0.5 + i * kpi_width

    # Value (large)
    add_text(slide, value, x=x, y=2.5, w=kpi_width - 0.2, h=1.2,
             font_size=Pt(44), bold=True, color="4E79A7", align="center")

    # Label (small, below)
    add_text(slide, label, x=x, y=3.8, w=kpi_width - 0.2, h=0.5,
             font_size=Pt(12), color="666666", align="center")
```

**Optional insight box** below KPIs:

```python
# Insight box at bottom
add_text(slide, "Consumer segment drives 53% of total sales, with Technology as the top category",
         x=1.0, y=5.0, w=11.33, h=0.8, font_size=Pt(14), color="333333", italic=True, align="center")
```

---

## 3. Full-Width Chart Slide

The default for simple single-chart views. Chart fills most of the slide.

```python
# Title at top
add_text(slide, "Consumer segment drives 53% of total sales", x=0.5, y=0.3, w=12.33, h=0.8,
         font_size=Pt(16), bold=True, color="333333")

# Chart (full width)
chart = add_chart(slide, chart_type, data, x=0.5, y=1.4, w=12.33, h=5.2)

# Source line at bottom
add_text(slide, "Source: Tableau Server — Superstore", x=0.5, y=6.8, w=12.33, h=0.4,
         font_size=Pt(9), color="999999")
```

---

## 4. Chart + Insight Slide

Chart on left (60%), insight text on right (40%). Best for views where narrative context matters.

### Widescreen Layout

```python
# Chart (left 60%)
chart = add_chart(slide, chart_type, data, x=0.3, y=1.4, w=7.5, h=5.2)

# Insight panel (right 40%)
add_text(slide, "Key Findings", x=8.2, y=1.4, w=4.6, h=0.5,
         font_size=Pt(14), bold=True, color="333333")

insights = [
    "Consumer segment leads with $1.17M in sales (53% of total)",
    "Technology is the top category across all segments",
    "West region outperforms with 32% of total revenue",
]
for j, insight in enumerate(insights):
    add_text(slide, f"• {insight}", x=8.2, y=2.1 + j * 0.8, w=4.6, h=0.7,
             font_size=Pt(11), color="333333")
```

---

## 5. Insight Summary Slide (3-Column Cards)

For complex dashboards that can't be recreated as editable charts. Extract the top 3-4 insights and present as cards.

### Widescreen Layout (3 columns)

```python
cards = [
    ("Sales Performance", "$2.3M total sales\n+15% YoY growth\nConsumer: 53% of total"),
    ("Product Analysis", "Technology leads\n1,847 products\nCopiers: highest profit ratio"),
    ("Shipping Efficiency", "46% shipped early\n4.0 day avg ship time\nStandard class: 60% of orders"),
]

card_w = 3.8
gap = 0.45
start_x = 0.5

for i, (header, body) in enumerate(cards):
    x = start_x + i * (card_w + gap)

    # Card background (light gray rectangle)
    shape = slide.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(x), Inches(1.6), Inches(card_w), Inches(4.5))
    shape.fill.solid()
    shape.fill.fore_color.rgb = RGBColor(0xF5, 0xF5, 0xF5)
    shape.line.fill.background()

    # Card header
    add_text(slide, header, x=x + 0.2, y=1.8, w=card_w - 0.4, h=0.5,
             font_size=Pt(14), bold=True, color="333333")

    # Card body
    add_text(slide, body, x=x + 0.2, y=2.5, w=card_w - 0.4, h=3.2,
             font_size=Pt(11), color="555555")
```

---

## 6. Description + Link Slide

For interactive views, parameter-driven dashboards, or detail tables that don't translate to static slides.

```python
# View name
add_text(slide, "What If Forecast Tool", x=0.5, y=1.5, w=12.33, h=0.8,
         font_size=Pt(20), bold=True, color="333333", align="center")

# Description
add_text(slide, "This interactive view allows users to adjust forecast parameters "
         "(growth rate, seasonality, discount impact) and see real-time projections. "
         "It requires live interaction with Tableau Server.",
         x=1.5, y=2.8, w=10.33, h=1.5, font_size=Pt(14), color="555555", align="center")

# Link callout
add_text(slide, "View on Tableau Server →\nhttps://tableau.example.com/views/Superstore/WhatIfForecast",
         x=2.0, y=5.0, w=9.33, h=1.0, font_size=Pt(12), color="4E79A7", align="center")
```

---

## 7. Closing Slide

Matches the title slide style. Optional contact info or next steps.

```python
add_text(slide, "Thank You", x=0.5, y=2.5, w=12.33, h=1.0,
         font_size=Pt(28), bold=True, color="333333", align="center")

add_text(slide, "Data source: Tableau Server — Superstore\nExported: 2026-03-20\nQuestions? Contact the Analytics Team",
         x=0.5, y=4.0, w=12.33, h=1.5, font_size=Pt(12), color="999999", align="center")
```

---

## Source Attribution

**Every slide** should include a source line. Make this the default:

```python
def add_source_line(slide, text="Source: Tableau Server", layout="wide"):
    """Add a source attribution line at the bottom of the slide."""
    pos = WIDE if layout == "wide" else STD
    txBox = slide.shapes.add_textbox(
        Inches(pos["subtitle_x"]), Inches(pos["subtitle_y"]),
        Inches(pos["subtitle_w"]), Inches(pos["subtitle_h"])
    )
    p = txBox.text_frame.paragraphs[0]
    p.text = text
    p.font.size = Pt(9)
    p.font.color.rgb = RGBColor(0x99, 0x99, 0x99)
```
