# Patching `fetchRecipe` — the date-truncation gotcha

`get-dashboard-structure` returns a `fetchRecipe` for every sheet, but the recipe builder has a known blind spot: **date dimensions with a Tableau truncation aggregation are emitted without the matching VDS function**. Executing the recipe verbatim then returns row-level (daily) data instead of the aggregated buckets the chart actually plots.

This is the single most common reason a 3-chart dashboard suddenly costs 12,000 rows of CSV instead of 36.

## How to spot it

The metadata in `sheet.fields[]` is correct — the recipe is what's wrong:

```jsonc
// sheet.fields[] — metadata is correct
{ "caption": "Order Date", "role": "DIMENSION", "dataType": "date",
  "aggregation": "Month-Trunc" }   // ← truncation declared

// sheet.fetchRecipe — but the recipe omits it
{ "fieldCaption": "Order Date", "sortDirection": "ASC" }
//                                      ↑ no `function: "TRUNC_MONTH"`
```

## The mapping

Walk `sheet.fields[]` before executing any recipe and patch matching recipe fields. The mapping is one-to-one:

| Field `aggregation` | VDS `function` to inject |
|---|---|
| `Year-Trunc`     | `TRUNC_YEAR`     |
| `Quarter-Trunc`  | `TRUNC_QUARTER`  |
| `Month-Trunc`    | `TRUNC_MONTH`    |
| `Week-Trunc`     | `TRUNC_WEEK`     |
| `Day-Trunc`      | `TRUNC_DAY`      |
| `Year` (date-part, not trunc)    | `YEAR`    |
| `Quarter` (date-part)            | `QUARTER` |
| `Month` (date-part)              | `MONTH`   |
| `Week` (date-part)               | `WEEK`    |
| `Day` (date-part)                | `DAY`     |

## Minimal patch (Python)

```python
TRUNC_MAP = {
    "Year-Trunc": "TRUNC_YEAR", "Quarter-Trunc": "TRUNC_QUARTER",
    "Month-Trunc": "TRUNC_MONTH", "Week-Trunc": "TRUNC_WEEK",
    "Day-Trunc": "TRUNC_DAY",
    "Year": "YEAR", "Quarter": "QUARTER", "Month": "MONTH",
    "Week": "WEEK", "Day": "DAY",
}

def patch_recipe(sheet):
    recipe = sheet.get("fetchRecipe")
    if not recipe or recipe["tool"] != "query-datasource":
        return recipe
    by_caption = {f["caption"]: f for f in sheet["fields"]}
    for rf in recipe["params"]["query"]["fields"]:
        if "function" in rf:                      # already aggregated
            continue
        meta = by_caption.get(rf["fieldCaption"])
        if meta and meta["dataType"] == "date":
            fn = TRUNC_MAP.get(meta.get("aggregation"))
            if fn:
                rf["function"] = fn
    return recipe
```

## Sanity check against the image

After patching, the row count returned should match what the chart shows:

| Chart shows | Expected rows over 4 years |
|---|---|
| Yearly | ~4 |
| Quarterly | ~16 |
| Monthly | ~48 |
| Weekly | ~208 |
| Daily | ~1,460 |

If you get back hundreds or thousands of rows for a "Monthly X" tile, the patch was missed — go back and apply it. **Always look at the dashboard screenshot before executing recipes** so you know what row counts to expect.

## When the recipe is `get-view-data` (tier 1) instead

Tier-1 sheets call `get-view-data` rather than `query-datasource`. The truncation is enforced server-side from the published view, so no patching is needed — the gotcha only applies to tier-2 (`query-datasource`) recipes.
