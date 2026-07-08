# Troubleshooting & fallback strategies

When a tool call fails or returns unexpected data, work down the table for the matching symptom. Tables are organised by failure category — auth, recipe-related, schema-related, transport-related, data-shape-related.

## Auth / connection errors (either server)

| Symptom | Action |
|---|---|
| Sign-in / 401 / config errors from `resolve-view-url`, `get-dashboard-structure`, or the `tableau` server's tools | Call `test-connection` (companion server) first — it signs in via REST and returns either the connection details or a classified error (not configured, unreachable server, wrong site name, expired/revoked PAT) with the exact fix to relay to the user. |
| `test-connection` says "not configured" | The user hasn't filled the plugin's configuration dialog: `/plugin` > tableau-to-powerpoint > Configure (server URL, site name, PAT name + value). Advanced installs can instead set env vars per the README's Authentication section. |
| Sign-in worked before, fails now (AUTH=pat) | The PAT has expired — PATs lapse after ~15 days of inactivity and are revoked when regenerated. Create a new one and update it in `/plugin` > tableau-to-powerpoint > Configure, or switch to `direct-trust` (Connected App) which doesn't expire per-user. |
| `AUTH=oauth` / `passthrough` error from the companion server | Those are HTTP/hosted-deployment methods of the official server. Set the companion's env block to one of the non-interactive methods (`pat`, `direct-trust`, `uat` — README Authentication section); `TABLEAU_POWERPOINT_AUTH` overrides `AUTH` for the companion only. |
| Direct Trust sign-in rejected (10084/10085) | Check the Connected App is enabled on the site, the secret hasn't been rotated, and `TABLEAU_JWT_SUB_CLAIM` is a licensed username on that site. |
| `query-datasource` rejects everything | Only **published** data sources are queryable, and VizQL Data Service + Metadata API must be enabled on the site. |

## Editing an existing .pptx

`generate-pptx.js` (PptxGenJS) only **writes new** files. For "add charts to this existing deck" or template injection, use **python-pptx** — it opens an existing file and can append slides or `chart.replace_data(...)` placeholder charts in place (see full-workflow.md § Template Injection and python-pptx-patterns.md).

## Recipe & data-fetch failures

| Symptom | Action |
|---|---|
| Recipe returns thousands of daily rows for a chart that shows months/quarters/years | Date-truncation gotcha — the recipe omitted `function: "TRUNC_MONTH"` (or similar). Patch per [recipe-patching.md](recipe-patching.md), then re-execute. |
| Sheet returned with `recipeStatus: "no_data_access"` (tier 3, null `fetchRecipe`) | Crop the dashboard screenshot to `sheet.zone` and ship as an image tile — data is genuinely unreachable. |
| Sheet returned with `recipeStatus: "requires_workbook_context"` | Try the recipe once. If VDS rejects it, crop the screenshot for that tile. The unresolved formula is in `sheet.fields[].rawFormula` if you want to inspect it. |
| `get-view-data` returns single value/KPI for a multi-chart dashboard | You called it on a dashboard LUID by mistake. Switch to `get-dashboard-structure`. **Never call `get-view-data` on a dashboard LUID** — it silently returns only the primary sheet. |
| `get-view-data` returns empty CSV | Use `get-view-image` → image-only slide. |

## Dashboard-structure failures

| Symptom | Action |
|---|---|
| `get-dashboard-structure` fails with scope/permission error | Fall back to screenshot-only identification + per-sheet `query-datasource` using manually-resolved datasource LUIDs. |
| `get-dashboard-structure` returns JSON `{ code: "XML_ENTITY_LIMIT" \| "XML_EXPANDED_LENGTH_LIMIT" \| "XML_UNPARSEABLE" \| "TWB_NOT_FOUND" }` | The `.twb` couldn't be parsed server-side. **Do not retry.** Read the `fallback` field in the error JSON and switch to: `get-view-image` for layout + `search-content`/`list-datasources` + `query-datasource` for data. For `TWB_NOT_FOUND` the workbook is corrupted — ask the user to re-export or republish. |
| `get-datasource-metadata` returns `{ data, warning }` (no `isError`) | Schema drift, **not a failure**. The upstream payload is in `data` and is usable. The piece that broke validation is noted in `warning`. |

## Image / rendering failures

| Symptom | Action |
|---|---|
| `get-view-image` fails | Create slide with title + "Visualization not available" note. |
| `get-view-image` exceeds size limit | Retry with smaller dimensions (`width: 800, height: 600`), or create a text-only insight slide. |

## Data-shape mismatches

| Symptom | Action |
|---|---|
| CSV has too many columns (>10) | Likely a crosstab → image-only slide. |
| CSV has only 1 row | KPI/summary → text slide with large formatted numbers (see [slide-types.md](slide-types.md)). |
| CSV has `Measure Names` column | Pivot the data: group by dimension, spread measures into separate columns. |
| CSV has lat/long columns | Geographic view → image fallback + extract key stats from data. |
| CSV has >100 rows of detail | Aggregate before charting, or use image fallback with summary. |
| View name contains "Detail" / "Details" | Likely row-level table → summary slide or image fallback, not a chart. |
| Complex multi-level visualization | Image-only slide with source note. |
| View is a dashboard (multiple charts) | Call `get-dashboard-structure` first, then decompose using [dashboard-scaffold.md](dashboard-scaffold.md). |

## View-type quirks

| Symptom | Action |
|---|---|
| View contains forecasts with confidence bands | Chart actuals only as a line chart + add a note about forecast availability. |
| View has interactive parameters | Description + link slide explaining the parameters (see [slide-types.md](slide-types.md)). |

## Tool / environment failures

| Symptom | Action |
|---|---|
| Node.js or `pptxgenjs` not installed | Use python-pptx instead — it's the primary tool. PptxGenJS is optional. |
| python-pptx not installed | `pip install python-pptx`. If that fails, fall back to PptxGenJS via `generate-pptx.js`. |
