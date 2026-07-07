# Template Analysis Guide

When a user provides a .pptx template, analyse it to extract brand styling and layout information before generating slides. This covers the common case where the template is a **branded style guide** (not a file with pre-existing chart placeholders).

## Three Template Scenarios

| Scenario | Signal | Approach |
|---|---|---|
| **Brand template** (most common) | Template has title slides, colour swatches, branded layouts, logos — but no chart placeholders | Analyse the template for brand colours, fonts, and layouts. Generate new slides using those styles. |
| **Chart placeholder template** | Template has slides with empty or sample charts | Inject Tableau data into existing chart shapes using `chart.replace_data()` |
| **Style reference only** | User says "match this style" but wants a new file | Extract colours and fonts from the template, then generate a new PPTX from scratch using those styles |

## Template Analysis Checklist

### 1. Visual Inspection

Generate thumbnails of all slides to understand the template structure:

```python
from pptx import Presentation
from pptx.util import Inches

prs = Presentation("template.pptx")
print(f"Slide dimensions: {prs.slide_width.inches}\" x {prs.slide_height.inches}\"")
print(f"Total slides: {len(prs.slides)}")
print(f"Available layouts: {len(prs.slide_layouts)}")

for i, layout in enumerate(prs.slide_layouts):
    print(f"  Layout {i}: {layout.name}")
    for ph in layout.placeholders:
        print(f"    Placeholder {ph.placeholder_format.idx}: {ph.placeholder_format.type}, {ph.name}")
```

### 2. Extract Brand Colours

Look for colour definition slides (commonly titled "Our Colours", "Brand Guidelines", "Style Guide", "Colour Palette"):

```python
brand_colours = []

for slide in prs.slides:
    for shape in slide.shapes:
        # Check text for hex colour labels
        if shape.has_text_frame:
            for para in shape.text_frame.paragraphs:
                text = para.text.strip()
                if text.startswith('#') and len(text) == 7:
                    brand_colours.append(text[1:])  # Strip # for PptxGenJS format

        # Extract shape fill colours
        try:
            if hasattr(shape, 'fill') and shape.fill.type is not None:
                rgb = shape.fill.fore_color.rgb
                brand_colours.append(str(rgb))
        except (AttributeError, TypeError):
            pass
```

Also check the slide master's colour theme:

```python
# Theme colours are in the slide master
master = prs.slide_masters[0]
# Access theme XML for accent colours
theme = master.element.find('.//{http://schemas.openxmlformats.org/drawingml/2006/main}theme')
```

### 3. Extract Fonts

```python
fonts_found = set()
for slide in prs.slides:
    for shape in slide.shapes:
        if shape.has_text_frame:
            for para in shape.text_frame.paragraphs:
                for run in para.runs:
                    if run.font.name:
                        fonts_found.add(run.font.name)

print(f"Fonts used: {fonts_found}")
# Use the most common font as the chart font
```

### 4. Map Layouts to Slide Types

Identify which template layouts to use for each slide type:

| Slide Type | Look For | Fallback |
|---|---|---|
| Title slide | Layout named "Title Slide", or layout with large centered text placeholder | First layout |
| Section divider | Layout named "Section Header" or similar | Title layout with smaller text |
| Chart slide | Layout with a content placeholder or blank layout | Blank layout (index 6) |
| KPI callout | Layout with multiple small text boxes | Blank layout + manual positioning |
| Image slide | Layout with picture placeholder | Blank layout + add_image |
| Closing slide | Same style as title or a dedicated "Thank You" layout | Title layout |

### 5. Determine Slide Dimensions

```python
width_inches = prs.slide_width.inches
height_inches = prs.slide_height.inches

if abs(width_inches - 13.333) < 0.1:
    print("Widescreen 16:9 (13.333 x 7.5)")
elif abs(width_inches - 10.0) < 0.1:
    print("Standard 4:3 (10 x 7.5)")
else:
    print(f"Custom: {width_inches} x {height_inches}")
```

Adjust all positioning constants based on the actual slide dimensions. The skill's default positioning assumes widescreen (13.333 x 7.5"). For standard (10 x 7.5"), scale x-positions and widths by 10/13.333 = 0.75.

### 6. Check for Existing Charts

```python
for i, slide in enumerate(prs.slides):
    for shape in slide.shapes:
        if shape.has_chart:
            chart = shape.chart
            print(f"Slide {i+1}: Chart found - {chart.chart_type}, {len(chart.series)} series")
```

If charts exist, this is a **chart placeholder template** — use the injection approach (replace data, keep styling).

## Applying Template Styles to Generated Slides

Once you've analysed the template, use the extracted information:

1. **Open the template** as the base presentation (not a blank one):
   ```python
   prs = Presentation("template.pptx")
   ```

2. **Use template layouts** for new slides:
   ```python
   chart_layout = prs.slide_layouts[layout_index]  # From your mapping
   slide = prs.slides.add_slide(chart_layout)
   ```

3. **Apply brand colours** to charts instead of Tableau palette:
   ```python
   brand_palette = ["212135", "4FBEF3", "FF8C00", "00B388", "E15759"]
   # Use brand_palette wherever you would use TABLEAU_10
   ```

4. **Use template fonts** for titles and labels:
   ```python
   p.font.name = "Montserrat"  # Or whatever the template uses
   ```

5. **Remove template sample slides** if they were just for reference:
   ```python
   # Delete colour swatch / style guide slides that shouldn't appear in final output
   for i in range(len(prs.slides) - 1, -1, -1):
       slide = prs.slides[i]
       # Check if it's a guide slide to remove
       rId = prs.slides._sldIdLst[i].get('r:id')
       prs.part.drop_rel(rId)
       del prs.slides._sldIdLst[i]
   ```
