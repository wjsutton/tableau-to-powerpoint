/**
 * Build the per-sheet outputs of get-dashboard-structure that go beyond raw
 * .twb parsing: the concrete chartTypeHint (resolving "automatic" marks), the
 * tier classification, and the pre-built fetchRecipe the caller can execute
 * verbatim against get-view-data (tier 1) or query-datasource (tier 2).
 */

import type { TwbField, TwbFilter, TwbSheet } from "./twb.js";

// ---------------------------------------------------------------------------
// chartTypeHint — resolve Tableau's mark setting to a concrete chart type
// ---------------------------------------------------------------------------

const DATE_TYPES = new Set(["date", "datetime"]);

function isDateField(f: TwbField): boolean {
  return DATE_TYPES.has(f.dataType.toLowerCase());
}

/**
 * Resolve markType (which may be "automatic") into the concrete chart type
 * Tableau would render, using the shelf composition.
 */
export function chartTypeHint(sheet: TwbSheet): string | null {
  const mark = (sheet.markType ?? "automatic").toLowerCase();
  const axisFields = sheet.fields.filter((f) => f.shelf === "rows" || f.shelf === "cols");
  const dims = axisFields.filter((f) => f.role === "DIMENSION");
  const measures = axisFields.filter((f) => f.role === "MEASURE");
  const hasDateDim = dims.some(isDateField) || axisFields.some((f) => isDateField(f) && f.aggregation !== null);

  const direct: Record<string, string> = {
    bar: "bar",
    line: "line",
    area: "area",
    pie: "pie",
    circle: "circle",
    shape: "circle",
    square: "square",
    text: "text",
    polygon: "map",
    multipolygon: "map",
    map: "map",
    heatmap: "square",
    "gantt bar": "gantt",
    gantt: "gantt",
  };
  if (mark !== "automatic" && direct[mark]) return direct[mark];
  if (mark !== "automatic") return mark;

  // Tableau's "automatic" mark resolution, simplified to the common cases:
  if (hasDateDim && measures.length >= 1) return "line"; // continuous date axis
  if (dims.length === 0 && measures.length >= 2) return "circle"; // measure vs measure
  if (dims.length >= 1 && measures.length >= 1) return "bar"; // categorical
  if (measures.length === 1) return "bar";
  if (dims.length >= 2 && measures.length === 0) return "text"; // crosstab of dims
  return null;
}

// ---------------------------------------------------------------------------
// fetchRecipe — pre-built next call
// ---------------------------------------------------------------------------

/** Tableau derivations → VizQL Data Service functions. */
const VDS_FUNCTION: Record<string, string> = {
  Sum: "SUM",
  Avg: "AVG",
  Min: "MIN",
  Max: "MAX",
  Count: "COUNT",
  CountD: "COUNTD",
  Median: "MEDIAN",
  "Year-Trunc": "TRUNC_YEAR",
  "Quarter-Trunc": "TRUNC_QUARTER",
  "Month-Trunc": "TRUNC_MONTH",
  "Week-Trunc": "TRUNC_WEEK",
  "Day-Trunc": "TRUNC_DAY",
  Year: "YEAR",
  Quarter: "QUARTER",
  Month: "MONTH",
  Week: "WEEK",
  Day: "DAY",
};

export type RecipeStatus = "executable" | "requires_workbook_context" | "no_data_access";

export interface FetchRecipe {
  tool: "get-view-data" | "query-datasource";
  params: Record<string, unknown>;
}

export interface RecipeResult {
  tier: 1 | 2 | 3;
  fetchRecipe: FetchRecipe | null;
  recipeStatus: RecipeStatus;
}

export interface RecipeContext {
  /** Sheet's published-view LUID, when the sheet is itself a published view. */
  sheetViewLuid: string | null;
  /** Upstream published datasource LUID, when known. */
  datasourceLuid: string | null;
  /** Dashboard-level view filters to bake into tier-1 calls (field → value). */
  viewFilters?: Record<string, string>;
}

/**
 * Build the tiered fetch recipe for one sheet.
 *
 * Tier 1 — the sheet is published as its own view → get-view-data(viewLuid).
 * Tier 2 — upstream datasource LUID known → query-datasource with the sheet's
 *          fields (aggregations mapped to VDS functions, workbook calcs inlined
 *          as ad-hoc calculations) and SET filters from the sheet's filters.
 * Tier 3 — neither → no recipe; callers crop the dashboard screenshot.
 */
export function buildRecipe(sheet: TwbSheet, ctx: RecipeContext): RecipeResult {
  if (ctx.sheetViewLuid) {
    const params: Record<string, unknown> = { viewId: ctx.sheetViewLuid };
    if (ctx.viewFilters && Object.keys(ctx.viewFilters).length > 0) {
      params.viewFilters = ctx.viewFilters;
    }
    return {
      tier: 1,
      fetchRecipe: { tool: "get-view-data", params },
      recipeStatus: "executable",
    };
  }

  if (!ctx.datasourceLuid) {
    return { tier: 3, fetchRecipe: null, recipeStatus: "no_data_access" };
  }

  // Tier 2 — build a VDS query from the sheet's axis + label fields.
  const queryFields: Record<string, unknown>[] = [];
  let requiresContext = false;

  const usable = sheet.fields.filter(
    (f) => f.shelf === "rows" || f.shelf === "cols" || f.shelf === "color" || f.shelf === "label",
  );
  const dims = usable.filter((f) => f.role !== "MEASURE");
  const measures = usable.filter((f) => f.role === "MEASURE");
  const hint = chartTypeHint(sheet);

  const seen = new Set<string>();
  for (const f of [...dims, ...measures]) {
    if (seen.has(f.caption)) continue;
    seen.add(f.caption);

    if (f.isCalculated) {
      if (f.referencesParameter || !f.resolvedFormula) {
        requiresContext = true;
      }
      // Workbook calcs are inlined as VDS ad-hoc calculations.
      queryFields.push({
        fieldCaption: f.caption,
        calculation: f.resolvedFormula ?? f.rawFormula,
        fieldAlias: f.caption,
      });
      continue;
    }

    const entry: Record<string, unknown> = { fieldCaption: f.caption };
    const fn = f.aggregation ? VDS_FUNCTION[f.aggregation] : undefined;
    if (fn) entry.function = fn;
    else if (f.role === "MEASURE") entry.function = "SUM"; // sensible default

    // Sort: line/area sort ASC by the date dimension; other charts DESC by
    // the first measure, so bars arrive largest-first.
    if ((hint === "line" || hint === "area") && f.role !== "MEASURE" && isDateField(f)) {
      entry.sortDirection = "ASC";
      entry.sortPriority = 1;
    } else if (
      hint !== "line" &&
      hint !== "area" &&
      f.role === "MEASURE" &&
      !queryFields.some((q) => q.sortDirection)
    ) {
      entry.sortDirection = "DESC";
      entry.sortPriority = 1;
    }
    queryFields.push(entry);
  }

  if (queryFields.length === 0) {
    return { tier: 2, fetchRecipe: null, recipeStatus: "no_data_access" };
  }

  const filters = sheetFiltersToVds(sheet.filters);

  return {
    tier: 2,
    fetchRecipe: {
      tool: "query-datasource",
      params: {
        datasourceLuid: ctx.datasourceLuid,
        query: {
          fields: queryFields,
          ...(filters.length > 0 ? { filters } : {}),
        },
      },
    },
    recipeStatus: requiresContext ? "requires_workbook_context" : "executable",
  };
}

/** Categorical sheet filters → VDS SET filters (best-effort). */
function sheetFiltersToVds(filters: TwbFilter[]): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const f of filters) {
    if (f.class !== "categorical" || f.values.length === 0) continue;
    if (f.values.some((v) => v.startsWith("range:"))) continue;
    out.push({
      field: { fieldCaption: f.field },
      filterType: "SET",
      values: f.values,
      exclude: f.exclude,
    });
  }
  return out;
}
