# PptxGenJS Chart Patterns for Tableau-Style Charts

All patterns use the `generate-pptx.js` script's JSON config format. These are reference examples showing how each chart type maps to the config schema.

## Data Format

All chart types (except scatter) use the same data structure:
```json
[
  {
    "name": "Series Name",
    "labels": ["Category A", "Category B", "Category C"],
    "values": [1500, 2300, 1800]
  }
]
```

Multi-series example:
```json
[
  { "name": "2024", "labels": ["Q1","Q2","Q3","Q4"], "values": [100,150,130,180] },
  { "name": "2025", "labels": ["Q1","Q2","Q3","Q4"], "values": [120,160,140,200] }
]
```

## Bar Chart (Horizontal)

Best for: categorical comparisons, rankings, few-to-many categories.

```json
{
  "title": "Consumer segment leads with 53% of total sales",
  "chartType": "bar",
  "data": [{ "name": "Sales", "labels": ["Consumer","Corporate","Home Office"], "values": [1170659, 715806, 440068] }],
  "colors": ["4E79A7"],
  "showLegend": false,
  "showDataLabels": true
}
```

Notes:
- Single series: use one color, hide legend
- Multiple series: use array of colors, show legend
- Horizontal bars work well with long category labels

## Column Chart (Vertical Bars)

Best for: time-based comparisons, small number of categories.

```json
{
  "title": "Q4 orders surged 40% above quarterly average",
  "chartType": "column",
  "data": [{ "name": "Orders", "labels": ["Q1","Q2","Q3","Q4"], "values": [245, 312, 289, 428] }],
  "colors": ["4E79A7"],
  "showLegend": false
}
```

## Stacked Bar Chart

Best for: part-to-whole comparisons across categories.

```json
{
  "title": "Technology leads revenue across all regions",
  "chartType": "stackedBar",
  "data": [
    { "name": "Technology", "labels": ["East","West","Central","South"], "values": [450,520,310,280] },
    { "name": "Furniture", "labels": ["East","West","Central","South"], "values": [320,380,250,210] },
    { "name": "Office Supplies", "labels": ["East","West","Central","South"], "values": [280,310,220,190] }
  ],
  "colors": ["4E79A7", "F28E2B", "E15759"],
  "showLegend": true
}
```

## Stacked Column Chart

Same as stacked bar but vertical orientation.

```json
{
  "title": "Revenue grew steadily across all categories in 2025",
  "chartType": "stackedColumn",
  "data": [
    { "name": "Technology", "labels": ["Jan","Feb","Mar","Apr"], "values": [150,160,175,190] },
    { "name": "Furniture", "labels": ["Jan","Feb","Mar","Apr"], "values": [100,110,105,120] }
  ],
  "colors": ["4E79A7", "F28E2B"],
  "showLegend": true
}
```

## Line Chart

Best for: trends over time, time series data.

```json
{
  "title": "Patient admissions peaked in January before declining through spring",
  "chartType": "line",
  "data": [
    { "name": "Admissions", "labels": ["Jan","Feb","Mar","Apr","May","Jun"], "values": [420,385,350,310,295,280] }
  ],
  "colors": ["4E79A7"],
  "showLegend": false
}
```

Multi-series line:
```json
{
  "title": "Emergency visits rose while scheduled procedures remained flat",
  "chartType": "line",
  "data": [
    { "name": "Emergency", "labels": ["Jan","Feb","Mar","Apr","May","Jun"], "values": [180,195,210,225,240,255] },
    { "name": "Scheduled", "labels": ["Jan","Feb","Mar","Apr","May","Jun"], "values": [300,305,298,310,302,308] }
  ],
  "colors": ["E15759", "4E79A7"],
  "showLegend": true
}
```

## Pie Chart

Best for: part-to-whole with 2-6 segments. Avoid for more than 6 categories.

```json
{
  "title": "Consumer segment accounts for more than half of all sales",
  "chartType": "pie",
  "data": [{ "name": "Sales", "labels": ["Consumer","Corporate","Home Office"], "values": [1170659, 715806, 440068] }],
  "colors": ["4E79A7", "F28E2B", "E15759"],
  "showPercent": true,
  "showLegend": true
}
```

Notes:
- Pie charts only use the first series in the data array
- Always show percent labels for pie charts
- Consider doughnut as a modern alternative

## Doughnut Chart

Same data format as pie, modern alternative.

```json
{
  "title": "Three departments account for 85% of total budget spend",
  "chartType": "doughnut",
  "data": [{ "name": "Budget", "labels": ["Surgery","Emergency","Radiology","Other"], "values": [2400000, 1800000, 950000, 850000] }],
  "colors": ["4E79A7", "F28E2B", "E15759", "76B7B2"],
  "showPercent": true,
  "showLegend": true
}
```

## Scatter Chart

Best for: correlation analysis, two numeric variables.

```json
{
  "title": "Higher marketing spend correlates with increased patient referrals",
  "chartType": "scatter",
  "data": [
    {
      "name": "Departments",
      "labels": [1000, 2000, 3000, 4000, 5000],
      "values": [45, 82, 95, 130, 158]
    }
  ],
  "colors": ["4E79A7"]
}
```

Notes:
- For scatter charts, `labels` contains X-axis values (numeric) and `values` contains Y-axis values
- PptxGenJS scatter requires numeric labels

## Image-Only Slide (Fallback)

For complex visualizations that can't be recreated as editable charts:

```json
{
  "title": "Department utilization heatmap",
  "chartType": "image",
  "imagePath": "/tmp/tableau_view_abc123.png",
  "subtitle": "Source: Tableau Server - exported 2026-03-20"
}
```

## CSV to Data Transformation Rules

When converting Tableau `get-view-data` CSV output to the JSON data format:

1. **First column** → `labels` array (categories)
2. **Each subsequent numeric column** → a separate series object with that column header as `name` and values as `values`
3. **Clean numeric values**: strip `$`, `,`, `%` and other formatting characters before converting to numbers
4. **Handle nulls**: replace null/empty values with `0`
5. **Date columns**: if the first column contains dates, format them as short labels (e.g. "Jan 2025", "Q1", "2025")

Example CSV:
```
Segment,Sales,Profit
Consumer,1170659.78,134119.21
Corporate,715806.13,91979.13
Home Office,440068.43,60298.68
```

Becomes:
```json
[
  { "name": "Sales", "labels": ["Consumer","Corporate","Home Office"], "values": [1170659.78, 715806.13, 440068.43] },
  { "name": "Profit", "labels": ["Consumer","Corporate","Home Office"], "values": [134119.21, 91979.13, 60298.68] }
]
```
