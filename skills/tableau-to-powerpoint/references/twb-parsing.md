# TWB Parsing for PPTX Export

> **Primary path is `get-dashboard-structure`** — call the MCP tool first (see [SKILL.md Step 3c](../SKILL.md)). It returns zones, fields, filters, and pre-built fetchRecipes directly from the server, no download or XML parsing required. Use this document only when the tool is unavailable (older Tableau versions, missing `tableau:workbooks:download` scope, workbooks the tool can't handle) or when you need deeper inspection (colour palettes, calculation formulas, LOD expressions).

Extract metadata from a downloaded Tableau workbook for chart generation. Each function returns a compact summary — never load the raw XML into context.

## Schema & Tool References

- **TWB XSD schemas**: [tableau/tableau-document-schemas](https://github.com/tableau/tableau-document-schemas)
- **Analysis tool patterns**: [wjsutton/tableau-public-mcp](https://github.com/wjsutton/tableau-public-mcp) — provides `analyse_workbook_structure`, `parse_calculations`, `extract_lod_expressions`, and `profile_data_files` tools (do not use its download tool — workbooks come from Tableau Server via REST API)

## TWB XML Element Tree

Key paths for PPTX export metadata:

```
workbook
├── datasources
│   └── datasource (name, caption)
│       ├── connection (class, server, dbname)
│       └── column (name, datatype, role, caption)
│           └── calculation (formula)
├── worksheets
│   └── worksheet (name)
│       └── table
│           └── view
│               ├── datasources → datasource references
│               ├── datasource-dependencies
│               │   └── column-instance (column, derivation)
│               └── filter (column, class)
│                   └── groupfilter (function, member, from, to)
├── dashboards
│   └── dashboard (name)
│       ├── size (maxwidth, maxheight)
│       └── zones
│           └── zone (name, type-v2, x, y, w, h)
└── preferences
    └── color-palette (name, type)
        └── color (#HEXCOLOR)
```

## Download & Extract

Download the `.twbx` via REST API (exclude extracts) and unzip:

```python
import zipfile, os

def extract_twb(twbx_path, output_dir="/tmp/twb_extract"):
    """Extract .twb from .twbx ZIP archive."""
    os.makedirs(output_dir, exist_ok=True)
    with zipfile.ZipFile(twbx_path, 'r') as z:
        twb_files = [f for f in z.namelist() if f.endswith('.twb')]
        if not twb_files:
            raise ValueError("No .twb found in archive")
        z.extract(twb_files[0], output_dir)
        return os.path.join(output_dir, twb_files[0])
```

If the download returns a `.twb` directly (plain XML), skip extraction.

## Workbook Structure

Compact summary of sheets, dashboards, and datasources:

```python
import xml.etree.ElementTree as ET

def parse_structure(twb_path):
    tree = ET.parse(twb_path)
    root = tree.getroot()

    worksheets = [ws.get('name', '')
                  for ws in root.findall('.//worksheet')]

    dashboards = []
    for db in root.findall('.//dashboard'):
        size = db.find('.//size')
        dashboards.append({
            "name": db.get('name', ''),
            "width": size.get('maxwidth') if size is not None else None,
            "height": size.get('maxheight') if size is not None else None,
        })

    datasources = []
    for ds in root.findall('.//datasource'):
        name = ds.get('name', '')
        if name and name != 'Parameters':
            datasources.append({
                "name": name,
                "caption": ds.get('caption', name),
            })

    return {
        "worksheets": worksheets,
        "dashboards": dashboards,
        "datasources": datasources,
    }
```

## Filter Extraction

Filters appear at two levels in the TWB XML:

1. **Datasource-level**: `//datasource/filter` — applies to all sheets using that datasource
2. **Worksheet-level**: `//worksheet//filter` — applies to one sheet

Both use `<groupfilter>` for values. The `function` attribute controls logic: `member` for individual values, `except` for exclusions, `range` for numeric ranges.

```python
def extract_filters(twb_path):
    tree = ET.parse(twb_path)
    root = tree.getroot()
    filters = {}

    for ws in root.findall('.//worksheet'):
        ws_name = ws.get('name', '')
        ws_filters = []

        for f in ws.findall('.//filter'):
            column = f.get('column', '')
            field_name = column.split('].')[-1].strip('[]')

            values = []
            exclude = False
            for gf in f.findall('.//groupfilter'):
                fn = gf.get('function', '')
                if fn == 'member':
                    member = gf.get('member')
                    if member:
                        values.append(member.strip('"').strip("'"))
                elif fn == 'except':
                    exclude = True
                elif fn == 'range':
                    values.append(
                        f"range:{gf.get('from','')}:{gf.get('to','')}"
                    )
                # Recurse into nested groupfilters
                for nested in gf.findall('.//groupfilter'):
                    member = nested.get('member')
                    if member:
                        values.append(member.strip('"').strip("'"))

            if column:
                ws_filters.append({
                    "field": field_name,
                    "values": values,
                    "exclude": exclude,
                })

        if ws_filters:
            filters[ws_name] = ws_filters

    return filters
```

**Usage**: Apply the extracted filter values to `query-datasource` calls using SET filters to replicate the dashboard's data scope.

## Colour Extraction

Colours live in three places in TWB XML:

1. `//preferences/color-palette` — named palettes with hex values
2. `//worksheet//encoding[@attr='color']` — field-to-colour mappings
3. `//worksheet//style-rule//element[@color]` — mark default colours

```python
def extract_colours(twb_path):
    tree = ET.parse(twb_path)
    root = tree.getroot()
    result = {"palettes": {}, "encodings": {}}

    # Named palettes
    for p in root.findall('.//color-palette'):
        name = p.get('name', '')
        colours = [c.text for c in p.findall('color') if c.text]
        if colours:
            result["palettes"][name] = colours

    # Per-worksheet colour encodings
    for ws in root.findall('.//worksheet'):
        ws_name = ws.get('name', '')
        ws_colours = []

        for enc in ws.findall('.//encoding'):
            if enc.get('attr') == 'color':
                field = enc.get('field', '')
                palette = enc.get('palette', '')
                colour_map = {}
                for m in enc.findall('.//map'):
                    colour_map[m.text or ''] = m.get('to', '')
                ws_colours.append({
                    "field": field,
                    "palette": palette,
                    "map": colour_map,
                })

        # Mark default colours from style rules
        for rule in ws.findall('.//style-rule'):
            for elem in rule.findall('.//element'):
                color = elem.get('color')
                if color:
                    ws_colours.append({
                        "field": "__mark__",
                        "palette": "",
                        "map": {"default": color},
                    })

        if ws_colours:
            result["encodings"][ws_name] = ws_colours

    return result
```

## Dashboard Layout

Zone positions for mapping to slide coordinates. Positions are in Tableau pixels.

```python
def extract_dashboard_layout(twb_path, dashboard_name=None):
    tree = ET.parse(twb_path)
    root = tree.getroot()
    layouts = {}

    for db in root.findall('.//dashboard'):
        db_name = db.get('name', '')
        if dashboard_name and db_name != dashboard_name:
            continue

        size = db.find('.//size')
        db_w = int(size.get('maxwidth', 1200)) if size is not None else 1200
        db_h = int(size.get('maxheight', 800)) if size is not None else 800

        zones = []
        for zone in db.findall('.//zone'):
            z_name = zone.get('name', '')
            z_type = zone.get('type-v2', zone.get('type', ''))

            # Skip layout containers, keep named viz zones
            if not z_name or z_type in ('layout-basic', 'layout-flow'):
                continue

            zones.append({
                "name": z_name,
                "type": z_type,
                "x": int(zone.get('x', 0)),
                "y": int(zone.get('y', 0)),
                "w": int(zone.get('w', 0)),
                "h": int(zone.get('h', 0)),
            })

        layouts[db_name] = {
            "width": db_w, "height": db_h, "zones": zones,
        }

    return layouts
```

### Scaling Zones to Slide Positions

Convert Tableau pixel positions to PowerPoint inches:

```python
def scale_zone_to_slide(zone, db_w, db_h,
                        slide_w=13.333, slide_h=7.5,
                        margin=0.3, title_h=1.0):
    usable_w = slide_w - 2 * margin
    usable_h = slide_h - title_h - margin

    return {
        "x": margin + zone["x"] * (usable_w / db_w),
        "y": title_h + zone["y"] * (usable_h / db_h),
        "w": zone["w"] * (usable_w / db_w),
        "h": zone["h"] * (usable_h / db_h),
    }
```

## Sheet Field Mappings

Which fields each worksheet uses — for writing targeted `query-datasource` calls:

```python
def extract_sheet_fields(twb_path):
    tree = ET.parse(twb_path)
    root = tree.getroot()
    sheet_fields = {}

    for ws in root.findall('.//worksheet'):
        ws_name = ws.get('name', '')
        fields = set()

        for ci in ws.findall('.//column-instance'):
            col = ci.get('column', '')
            if col:
                fields.add(col.strip('[]'))

        for col in ws.findall('.//datasource-dependencies//column'):
            name = col.get('name', '')
            if name:
                fields.add(name.strip('[]'))

        if fields:
            sheet_fields[ws_name] = sorted(fields)

    return sheet_fields
```

## Combined Introspection

Run all functions and return a single compact dict:

```python
def introspect_workbook(twb_path):
    """Full workbook introspection for PPTX export."""
    return {
        "structure": parse_structure(twb_path),
        "filters": extract_filters(twb_path),
        "colours": extract_colours(twb_path),
        "layout": extract_dashboard_layout(twb_path),
        "sheet_fields": extract_sheet_fields(twb_path),
    }
```

This dict contains everything needed to drive chart generation without loading the raw XML into context.
