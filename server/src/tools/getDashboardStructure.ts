import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  downloadWorkbookXml,
  filterPublishedDatasources,
  getView,
  getWorkbook,
  listWorkbookDatasources,
  listWorkbookViews,
} from "../lib/tableauRest.js";
import { parseTwb, type TwbDashboard, type TwbSheet, type TwbZone } from "../lib/twb.js";
import { buildRecipe, chartTypeHint } from "../lib/recipe.js";

const inputSchema = {
  viewId: z
    .string()
    .describe(
      "The view LUID of a published dashboard or worksheet (from resolve-view-url, list-views, or get-workbook). " +
        "Works for both: dashboards return every sheet with layout zones; plain worksheets return a single-entry sheets[].",
    ),
};

export function registerGetDashboardStructure(server: McpServer) {
  server.registerTool(
    "get-dashboard-structure",
    {
      title: "Get a Tableau dashboard's full structure",
      description:
        "Returns the complete structure of a published view (dashboard or worksheet), including every " +
        "sheet (visible and hidden), layout zones, fields with shelves and aggregations, sheet-level " +
        "filters, upstream datasource LUIDs, and a pre-built fetchRecipe per sheet that callers can " +
        "execute as-is against existing tools (get-view-data or query-datasource).\n\n" +
        "Use this as the primary entry point for dashboard-to-external-format workflows (PowerPoint, " +
        "Slides, PDF, HTML). Do NOT call get-view-data on a dashboard LUID — it silently returns only " +
        "the primary sheet; this tool surfaces every sheet.\n\n" +
        "If the view is a simple worksheet rather than a dashboard, sheets[] will have a single entry " +
        "whose fetchRecipe points to get-view-data. Callers do not need to branch on isDashboard.\n\n" +
        "**Zone positioning — use `zoneFraction`, not raw `zone`.** Each sheet carries both:\n" +
        "  - `zone`         — raw values from the .twb XML. Unit varies per workbook: pixels for " +
        "fixed-size dashboards, per-100000 (parts of canvas) for automatic/range-sized dashboards. " +
        "The `canvas.zoneUnits` field reports which.\n" +
        "  - `zoneFraction` — always 0-1 fractions of the canvas. Multiply by your target slide " +
        "dimensions to position tiles. **This is the safe path** — it avoids branching on unit detection.\n\n" +
        "**Workbook calculated fields are inlined.** When a sheet uses a workbook-level calc, the tool " +
        "extracts the calc's formula, recursively resolves references to other workbook calcs down to " +
        "base datasource fields, and emits the recipe as an ad-hoc VDS calculation: " +
        "`{ fieldCaption, calculation, fieldAlias }`. That means the recipe runs as-is even for sheets " +
        "whose measures are all calcs.\n\n" +
        "Each sheet also carries:\n" +
        '  - `markType`      — Tableau\'s mark setting (bar, line, automatic, etc.). May be "automatic".\n' +
        "  - `chartTypeHint` — the concrete chart type Tableau would render, with \"automatic\" resolved " +
        "server-side. Prefer this over markType.\n" +
        '  - `tier` — 1: sheet is published as its own view (recipe = get-view-data); 2: upstream ' +
        "PUBLISHED datasource LUID known (recipe = query-datasource); 3: no queryable data — the sheet " +
        "is not published as a view and its datasource is embedded in the workbook or self-contained " +
        "(recipe = null; crop the dashboard screenshot to the zone instead). Embedded datasources are " +
        "detected up front and never emitted as tier-2 recipes, because VizQL Data Service rejects " +
        "their ids at query time.\n" +
        '  - `recipeStatus` — "executable" (run recipe verbatim), "requires_workbook_context" (calc ' +
        "references a parameter; try once, fall back to a cropped screenshot), or \"no_data_access\".\n\n" +
        "On failure the error message carries a `fallback` hint (e.g. switch to get-view-image + " +
        "query-datasource when the site disables workbook download).",
      inputSchema,
    },
    async ({ viewId }) => {
      // 1. REST lookups.
      const view = await getView(viewId);
      const workbookId = view.workbook?.id;
      if (!workbookId) {
        throw new Error(
          `View ${viewId} has no workbook reference. fallback: use get-view-image + query-datasource.`,
        );
      }
      const [workbook, wbViews, wbConnections] = await Promise.all([
        getWorkbook(workbookId),
        listWorkbookViews(workbookId).catch(() => []),
        listWorkbookDatasources(workbookId).catch(() => []),
      ]);
      // Embedded workbook datasources also appear in the connections list, but
      // VDS rejects their ids at query time — only PUBLISHED datasources may
      // back a tier-2 recipe. Sheets whose only datasource is embedded fall
      // through to tier 3 / no_data_access (image fallback) instead.
      const wbDatasources = await filterPublishedDatasources(wbConnections).catch(() => []);

      // 2. Download + parse the .twb.
      let twb;
      try {
        twb = parseTwb(await downloadWorkbookXml(workbookId));
      } catch (e) {
        throw new Error(
          `${(e as Error).message} fallback: switch to get-view-image for the dashboard plus ` +
            `query-datasource/get-view-data per sheet (see the skill's twb-parsing reference).`,
        );
      }

      // 3. Find the dashboard (or worksheet) this view LUID refers to.
      //    REST contentUrl is "WorkbookUrl/sheets/ViewUrl"; the .twb uses display names.
      const isDashboard = twb.dashboards.has(view.name);
      const dashboard = isDashboard ? twb.dashboards.get(view.name)! : null;
      if (!dashboard && !twb.worksheets.has(view.name)) {
        const available = [...twb.dashboards.keys(), ...twb.worksheets.keys()];
        throw new Error(
          `View "${view.name}" not found in the workbook XML. Available sheets: ${available.join(", ")}. ` +
            `fallback: use get-view-image + get-view-data on the view LUID directly.`,
        );
      }

      // Sheet-name → published-view LUID map (tier 1). The dashboard's own LUID
      // must not be used for its member sheets.
      const viewLuidBySheetName = new Map<string, string>();
      for (const v of wbViews) {
        if (v.id !== viewId || !isDashboard) viewLuidBySheetName.set(v.name, v.id);
      }

      // Datasource LUID lookup by name (REST names ≈ .twb captions).
      const dsLuidByName = new Map<string, string>();
      for (const ds of wbDatasources) dsLuidByName.set(ds.name.toLowerCase(), ds.id);

      const canvas = dashboard
        ? {
            width: dashboard.sizeW,
            height: dashboard.sizeH,
            zoneUnits: dashboard.zoneUnits,
          }
        : null;

      // 4. Assemble sheets[] — worksheet zones (dashboards) or the single sheet.
      const sheets: Record<string, unknown>[] = [];
      if (dashboard) {
        for (const zone of dashboard.zones) {
          if (zone.kind === "text") {
            sheets.push({
              kind: "text",
              textContent: zone.textContent,
              ...(zone.fontSize !== undefined ? { fontSize: zone.fontSize } : {}),
              bold: Boolean(zone.bold),
              zone: rawZone(zone),
              zoneFraction: zoneFraction(zone, dashboard),
            });
            continue;
          }
          const ws = twb.worksheets.get(zone.name!);
          sheets.push(
            sheetEntry(zone.name!, ws ?? null, zone, dashboard, viewLuidBySheetName, dsLuidByName, twb.datasourceCaptions),
          );
        }
        // Hidden sheets referenced by the dashboard but without a zone are rare;
        // sheets used only as filters/tooltips are intentionally omitted.
      } else {
        const ws = twb.worksheets.get(view.name)!;
        sheets.push(
          sheetEntry(view.name, ws, null, null, new Map([[view.name, viewId]]), dsLuidByName, twb.datasourceCaptions),
        );
      }

      const result = {
        ok: true,
        view: {
          luid: viewId,
          name: view.name,
          contentUrl: view.contentUrl,
          isDashboard,
          title: dashboard?.title ?? null,
          workbook: {
            luid: workbook.id,
            name: workbook.name,
            contentUrl: workbook.contentUrl,
          },
          canvas,
        },
        dashboardFilters: dashboard?.filters ?? [],
        sheets,
      };

      return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }] };
    },
  );
}

// ---------------------------------------------------------------------------

function rawZone(zone: TwbZone) {
  return { x: zone.x, y: zone.y, w: zone.w, h: zone.h };
}

function zoneFraction(zone: TwbZone, dashboard: TwbDashboard) {
  const denomW = dashboard.zoneUnits === "pixels" && dashboard.sizeW ? dashboard.sizeW : 100000;
  const denomH = dashboard.zoneUnits === "pixels" && dashboard.sizeH ? dashboard.sizeH : 100000;
  return {
    x: round4(zone.x / denomW),
    y: round4(zone.y / denomH),
    w: round4(zone.w / denomW),
    h: round4(zone.h / denomH),
  };
}

function round4(n: number): number {
  return Number(n.toFixed(4));
}

function sheetEntry(
  name: string,
  ws: TwbSheet | null,
  zone: TwbZone | null,
  dashboard: TwbDashboard | null,
  viewLuidBySheetName: Map<string, string>,
  dsLuidByName: Map<string, string>,
  datasourceCaptions: Map<string, string>,
): Record<string, unknown> {
  const luid = viewLuidBySheetName.get(name) ?? null;

  let upstreamDatasource: { name: string; luid: string | null } | null = null;
  if (ws?.datasourceName) {
    const caption =
      ws.datasourceCaption ?? datasourceCaptions.get(ws.datasourceName) ?? ws.datasourceName;
    const dsLuid = dsLuidByName.get(caption.toLowerCase()) ?? null;
    upstreamDatasource = { name: caption, luid: dsLuid };
  }

  const recipe = ws
    ? buildRecipe(ws, {
        sheetViewLuid: luid,
        datasourceLuid: upstreamDatasource?.luid ?? null,
      })
    : { tier: 3 as const, fetchRecipe: null, recipeStatus: "no_data_access" as const };

  return {
    kind: "worksheet",
    name,
    luid,
    markType: ws?.markType ?? null,
    chartTypeHint: ws ? chartTypeHint(ws) : null,
    fields:
      ws?.fields.map((f) => ({
        caption: f.caption,
        role: f.role,
        dataType: f.dataType,
        aggregation: f.aggregation,
        shelf: f.shelf,
        isCalculated: f.isCalculated,
        ...(f.isCalculated
          ? { rawFormula: f.rawFormula ?? null, resolvedFormula: f.resolvedFormula ?? null }
          : {}),
      })) ?? [],
    sheetFilters: ws?.filters ?? [],
    upstreamDatasource,
    tier: recipe.tier,
    fetchRecipe: recipe.fetchRecipe,
    recipeStatus: recipe.recipeStatus,
    ...(zone && dashboard
      ? { zone: rawZone(zone), zoneFraction: zoneFraction(zone, dashboard) }
      : { zone: null, zoneFraction: null }),
  };
}
