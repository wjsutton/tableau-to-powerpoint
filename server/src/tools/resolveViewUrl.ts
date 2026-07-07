import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { parseViewUrl } from "../lib/viewUrl.js";
import { listViewsFiltered, listViewsUnfiltered, type RestView } from "../lib/tableauRest.js";

const inputSchema = {
  url: z
    .string()
    .describe(
      "A Tableau view URL — e.g. https://10ax.online.tableau.com/#/site/MySite/views/WorkbookUrl/ViewUrl?:iid=1&filter-Region=West. " +
        "Both Cloud and Server URL shapes are accepted, with or without a site segment.",
    ),
};

type FilterStrategy = "viewUrlname" | "contentUrl" | "unfiltered";

export function registerResolveViewUrl(server: McpServer) {
  server.registerTool(
    "resolve-view-url",
    {
      title: "Resolve a Tableau view URL",
      description:
        "Resolves a Tableau view URL into the LUIDs and metadata needed for downstream tool calls — " +
        "view LUID, workbook LUID, workbook name, whether the view is a dashboard, and any " +
        "`filter-<Field>=value` query parameters embedded in the URL. Replaces the 2–3 call dance of " +
        "`list-views` + `get-workbook` that every URL-paste workflow otherwise starts with.\n\n" +
        "Accepts the URL shapes Tableau Cloud and Server produce:\n" +
        "  - https://host/#/site/MySite/views/WorkbookUrl/ViewUrl?:iid=1&filter-Region=West\n" +
        "  - https://host/#/views/WorkbookUrl/ViewUrl                          (default site)\n" +
        "  - https://host/t/MySite/views/WorkbookUrl/ViewUrl                   (legacy embed)\n\n" +
        "Returns:\n" +
        "  - `match` with { viewLuid, viewName, workbookLuid, workbookName, workbookContentUrl, " +
        "isDashboard } when a unique view is found. `isDashboard` is best-effort: inferred from " +
        "the REST sheetType when available, otherwise null.\n" +
        "  - `ambiguous` populated when multiple views on the site share the same `viewUrlname` " +
        "across different workbooks and no workbook could be disambiguated. The caller picks " +
        "the right one from the workbookContentUrl match.\n" +
        "  - `viewFilters` — any `filter-<Field>=value` query params extracted from the URL, ready " +
        "to pass to `get-view-image` or `get-view-data`.\n" +
        "  - `filterStrategy` — which REST filter actually produced the candidates: " +
        '"viewUrlname" on Tableau Server 2023.1+ and Tableau Cloud (fast path, one call), ' +
        '"contentUrl" on mid-era builds that don\'t recognise viewUrlname, ' +
        '"unfiltered" on older builds that reject both — a capped paginated scan with a ' +
        "client-side match on the contentUrl suffix.\n" +
        "  - `recommendedNextCall` — always points at `get-dashboard-structure`, because it handles " +
        "both dashboards and worksheets correctly (dashboards return their full sheet layout; " +
        "worksheets return a single-entry sheets[]). This avoids the silent-downgrade trap where " +
        "a dashboard gets treated as a single worksheet.",
      inputSchema,
    },
    async ({ url }) => {
      const parsed = parseViewUrl(url);
      const expectedContentUrl = `${parsed.workbookUrlName}/sheets/${parsed.viewUrlName}`;

      let candidates: RestView[] = [];
      let filterStrategy: FilterStrategy = "viewUrlname";

      // Fast path: viewUrlName REST filter (Tableau Server 2023.1+ / Cloud).
      try {
        candidates = await listViewsFiltered(`viewUrlName:eq:${parsed.viewUrlName}`);
      } catch {
        candidates = [];
      }

      // Mid-era fallback: contentUrl filter.
      if (candidates.length === 0) {
        filterStrategy = "contentUrl";
        try {
          candidates = await listViewsFiltered(`contentUrl:eq:${expectedContentUrl}`);
        } catch {
          candidates = [];
        }
      }

      // Last resort: capped unfiltered scan + client-side suffix match.
      if (candidates.length === 0) {
        filterStrategy = "unfiltered";
        const all = await listViewsUnfiltered();
        candidates = all.filter(
          (v) =>
            v.contentUrl === expectedContentUrl ||
            v.contentUrl.endsWith(`/sheets/${parsed.viewUrlName}`),
        );
      }

      // Disambiguate by workbook contentUrl when several views share the slug.
      let match: RestView | null = null;
      if (candidates.length === 1) {
        match = candidates[0];
      } else if (candidates.length > 1) {
        const byWorkbook = candidates.filter(
          (v) =>
            v.workbook?.contentUrl === parsed.workbookUrlName ||
            v.contentUrl.startsWith(`${parsed.workbookUrlName}/`),
        );
        if (byWorkbook.length === 1) match = byWorkbook[0];
      }

      const toCandidate = (v: RestView) => ({
        viewLuid: v.id,
        viewName: v.name,
        workbookLuid: v.workbook?.id ?? null,
        workbookName: v.workbook?.name ?? null,
        workbookContentUrl: v.workbook?.contentUrl ?? v.contentUrl.split("/")[0] ?? null,
        isDashboard: v.sheetType ? v.sheetType.toLowerCase() === "dashboard" : null,
      });

      const result = {
        ok: candidates.length > 0,
        match: match ? toCandidate(match) : null,
        ambiguous: !match && candidates.length > 1 ? candidates.map(toCandidate) : null,
        viewFilters: parsed.viewFilters,
        filterStrategy,
        recommendedNextCall: match
          ? { tool: "get-dashboard-structure", params: { viewId: match.id } }
          : null,
        ...(candidates.length === 0
          ? {
              error:
                `No view found on this site matching "${expectedContentUrl}". Check the URL, the ` +
                `SITE_NAME env var (URL site: ${parsed.site ?? "default"}), and that the PAT's user can see the view.`,
            }
          : {}),
      };

      return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }] };
    },
  );
}
