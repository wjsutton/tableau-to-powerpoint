/**
 * Parse a Tableau workbook (.twb XML) into the pieces get-dashboard-structure
 * needs: dashboards (zones, size, title, filter zones), worksheets (marks,
 * shelves, fields with aggregations, filters, datasource references) and
 * calculated-field formulas (with recursive resolution down to base fields).
 *
 * Uses fast-xml-parser (pure JS, no native deps) — the .twb element tree is too
 * nested for regex slicing to stay correct.
 */

import { XMLParser } from "fast-xml-parser";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface TwbField {
  caption: string;
  /** Internal bracketed name, e.g. "[Sales]" or "[Calculation_123]". */
  name: string;
  role: "DIMENSION" | "MEASURE" | "UNKNOWN";
  dataType: string;
  /** Tableau derivation, e.g. "Sum", "CountD", "Month-Trunc", "Year", or null. */
  aggregation: string | null;
  /** rows | cols | color | size | label | detail | tooltip | text | shape */
  shelf: string | null;
  isCalculated: boolean;
  rawFormula?: string;
  resolvedFormula?: string;
  /** True when the formula references something only the workbook can see (parameters). */
  referencesParameter?: boolean;
}

export interface TwbFilter {
  field: string;
  class: string; // categorical | quantitative | relative-date | ...
  values: string[];
  exclude: boolean;
}

export interface TwbSheet {
  name: string;
  markType: string | null;
  fields: TwbField[];
  filters: TwbFilter[];
  datasourceName: string | null;
  datasourceCaption: string | null;
}

export interface TwbZone {
  kind: "worksheet" | "text";
  /** Worksheet name (kind=worksheet). */
  name?: string;
  /** Text content (kind=text). */
  textContent?: string;
  fontSize?: number;
  bold?: boolean;
  /** RAW zone values from the .twb XML (unit = dashboard.zoneUnits). */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TwbDashboardFilter {
  field: string;
  type: string;
}

export interface TwbDashboard {
  name: string;
  title: string | null;
  /** Pixel size from <size>; null when the dashboard is automatic/range sized. */
  sizeW: number | null;
  sizeH: number | null;
  zoneUnits: "pixels" | "per-100000";
  zones: TwbZone[];
  filters: TwbDashboardFilter[];
}

export interface TwbCalc {
  name: string; // "[Calculation_123]"
  caption: string;
  formula: string;
  datasourceName: string | null;
}

export interface TwbWorkbook {
  worksheets: Map<string, TwbSheet>;
  dashboards: Map<string, TwbDashboard>;
  /** Calculated fields declared anywhere in the workbook, keyed by internal name. */
  calcs: Map<string, TwbCalc>;
  /** Internal datasource name → caption. */
  datasourceCaptions: Map<string, string>;
}

// ---------------------------------------------------------------------------
// XML helpers
// ---------------------------------------------------------------------------

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  allowBooleanAttributes: true,
  parseAttributeValue: false,
  parseTagValue: false,
  trimValues: false,
  ignoreDeclaration: true,
  processEntities: {
    enabled: true,
    // fast-xml-parser counts every STANDARD escape (&quot; &lt; &gt; &amp;)
    // toward maxTotalExpansions, and the boolean `true` form caps it at 1000.
    // Real .twb files carry thousands of escapes inside calculation formulas,
    // so that cap rejects ordinary workbooks. Raise only the total count;
    // billion-laughs protection stays intact via maxExpandedLength (caps
    // DOCTYPE-entity expansion size) — and .twb files define no DOCTYPE
    // entities in the first place.
    maxTotalExpansions: 1_000_000,
    maxExpandedLength: 100_000,
  },
});

function asArray<T>(v: T | T[] | undefined | null): T[] {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v : [v];
}

function attr(node: any, name: string): string | undefined {
  const v = node?.[`@_${name}`];
  return v === undefined || v === null ? undefined : String(v);
}

/** Depth-first collect of every node named `tag` under `node`. */
function collect(node: any, tag: string, out: any[] = []): any[] {
  if (node === null || typeof node !== "object") return out;
  for (const [key, value] of Object.entries(node)) {
    if (key.startsWith("@_") || key === "#text") continue;
    for (const child of asArray(value as any)) {
      if (child === null || typeof child !== "object") continue;
      if (key === tag) out.push(child);
      collect(child, tag, out);
    }
  }
  return out;
}

/** Concatenate all #text content beneath a node. */
function textContent(node: any): string {
  if (node === null || node === undefined) return "";
  if (typeof node === "string") return node;
  if (typeof node !== "object") return String(node);
  let out = "";
  for (const [key, value] of Object.entries(node)) {
    if (key.startsWith("@_")) continue;
    if (key === "#text") {
      out += String(value);
      continue;
    }
    for (const child of asArray(value as any)) out += textContent(child);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Field / instance-name helpers
// ---------------------------------------------------------------------------

/** "[federated.abc].[sum:Sales:qk]" → { ds: "federated.abc", inst: "[sum:Sales:qk]" } */
function splitQualified(ref: string): { ds: string | null; inst: string } {
  const m = ref.match(/^\[([^\]]+)\]\.(\[[^\]]+\])$/);
  if (m) return { ds: m[1], inst: m[2] };
  return { ds: null, inst: ref };
}

/** Tableau instance-name prefixes → canonical derivation captions. */
const PREFIX_DERIVATION: Record<string, string> = {
  none: "None",
  sum: "Sum",
  avg: "Avg",
  min: "Min",
  max: "Max",
  cnt: "Count",
  ctd: "CountD",
  med: "Median",
  usr: "User",
  attr: "Attr",
  yr: "Year",
  qr: "Quarter",
  mn: "Month",
  wk: "Week",
  dy: "Day",
  tyr: "Year-Trunc",
  tqr: "Quarter-Trunc",
  tmn: "Month-Trunc",
  twk: "Week-Trunc",
  tdy: "Day-Trunc",
};

/** "[sum:Sales:qk]" → { base: "[Sales]", derivation: "Sum" } */
function parseInstanceName(inst: string): { base: string; derivation: string | null } {
  const inner = inst.replace(/^\[|\]$/g, "");
  const m = inner.match(/^([a-z]+):(.+):(n?q?o?k)$/i);
  if (!m) return { base: `[${inner}]`, derivation: null };
  return { base: `[${m[2]}]`, derivation: PREFIX_DERIVATION[m[1].toLowerCase()] ?? null };
}

/** Extract every "[...]" or "[...].[...]" reference from shelf text. */
function shelfRefs(shelfText: string): string[] {
  if (!shelfText) return [];
  const out: string[] = [];
  const re = /(\[[^\]]+\]\.\[[^\]]+\])|(\[[^\]]+\])/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(shelfText)) !== null) out.push(m[0]);
  return out;
}

// ---------------------------------------------------------------------------
// Calculated-field resolution
// ---------------------------------------------------------------------------

const PARAM_RE = /\[Parameters?\]\s*\.\s*\[/i;

/**
 * Recursively replace [Calculation_NNN] references with the referenced
 * formula (wrapped in parentheses) until only base fields remain. Reports
 * whether the resolved formula references parameters or an unresolvable calc.
 */
export function resolveFormula(
  formula: string,
  calcs: Map<string, TwbCalc>,
  depth = 0,
): { resolved: string; referencesParameter: boolean; unresolved: boolean } {
  let referencesParameter = PARAM_RE.test(formula);
  let unresolved = false;
  if (depth > 10) return { resolved: formula, referencesParameter, unresolved: true };

  const resolved = formula.replace(/\[[^\]]+\]/g, (ref) => {
    const calc = calcs.get(ref);
    if (!calc) return ref; // base field (or parameter, flagged above)
    const inner = resolveFormula(calc.formula, calcs, depth + 1);
    referencesParameter = referencesParameter || inner.referencesParameter;
    unresolved = unresolved || inner.unresolved;
    return `(${inner.resolved})`;
  });
  return { resolved, referencesParameter, unresolved };
}

// ---------------------------------------------------------------------------
// Main parse
// ---------------------------------------------------------------------------

export function parseTwb(xml: string): TwbWorkbook {
  let doc: any;
  try {
    doc = parser.parse(xml);
  } catch (e) {
    throw new Error(`TWB_PARSE_ERROR: workbook XML could not be parsed: ${(e as Error).message}`);
  }
  const workbook = doc?.workbook;
  if (!workbook) throw new Error("TWB_PARSE_ERROR: no <workbook> root element found.");

  // --- datasources: captions + calculated columns ---------------------------
  const datasourceCaptions = new Map<string, string>();
  const calcs = new Map<string, TwbCalc>();

  for (const ds of collect(workbook, "datasource")) {
    const dsName = attr(ds, "name");
    const dsCaption = attr(ds, "caption");
    if (dsName && dsCaption) datasourceCaptions.set(dsName, dsCaption);
    for (const col of collect(ds, "column")) {
      const name = attr(col, "name");
      const calcNode = asArray(col?.calculation)[0];
      const formula = calcNode ? attr(calcNode, "formula") : undefined;
      if (name && formula) {
        // First declaration wins; workbook-level re-declarations are identical.
        if (!calcs.has(name)) {
          calcs.set(name, {
            name,
            caption: attr(col, "caption") ?? name.replace(/^\[|\]$/g, ""),
            formula,
            datasourceName: dsName ?? null,
          });
        }
      }
    }
  }

  // --- worksheets ------------------------------------------------------------
  const worksheets = new Map<string, TwbSheet>();
  for (const ws of asArray(doc?.workbook?.worksheets?.worksheet)) {
    const sheet = parseWorksheet(ws, calcs);
    if (sheet) worksheets.set(sheet.name, sheet);
  }

  // --- dashboards ------------------------------------------------------------
  const dashboards = new Map<string, TwbDashboard>();
  for (const db of asArray(doc?.workbook?.dashboards?.dashboard)) {
    const parsed = parseDashboard(db);
    if (parsed) dashboards.set(parsed.name, parsed);
  }

  return { worksheets, dashboards, calcs, datasourceCaptions };
}

// ---------------------------------------------------------------------------
// Worksheet parsing
// ---------------------------------------------------------------------------

const ENCODING_SHELVES = ["color", "size", "text", "shape", "detail", "tooltip", "lod"] as const;

function parseWorksheet(ws: any, calcs: Map<string, TwbCalc>): TwbSheet | null {
  const name = attr(ws, "name");
  if (!name) return null;

  const view = asArray(ws?.table?.view)[0] ?? ws?.table?.view ?? ws;

  // Datasource reference (first non-Parameters datasource in the view).
  let datasourceName: string | null = null;
  let datasourceCaption: string | null = null;
  for (const ds of collect(view?.datasources ?? {}, "datasource")) {
    const n = attr(ds, "name");
    if (!n || n === "Parameters") continue;
    datasourceName = n;
    datasourceCaption = attr(ds, "caption") ?? null;
    break;
  }

  // Column metadata + instances from datasource-dependencies.
  const columnMeta = new Map<
    string,
    { caption: string; dataType: string; role: "DIMENSION" | "MEASURE" | "UNKNOWN"; formula?: string }
  >();
  const instances = new Map<string, { base: string; derivation: string | null }>();

  for (const dep of collect(ws, "datasource-dependencies")) {
    for (const col of asArray(dep?.column)) {
      const colName = attr(col, "name");
      if (!colName) continue;
      const role = (attr(col, "role") ?? "").toLowerCase();
      const calcNode = asArray(col?.calculation)[0];
      columnMeta.set(colName, {
        caption: attr(col, "caption") ?? colName.replace(/^\[|\]$/g, ""),
        dataType: attr(col, "datatype") ?? "string",
        role: role === "measure" ? "MEASURE" : role === "dimension" ? "DIMENSION" : "UNKNOWN",
        formula: calcNode ? attr(calcNode, "formula") : undefined,
      });
    }
    for (const inst of asArray(dep?.["column-instance"])) {
      const instName = attr(inst, "name");
      const column = attr(inst, "column");
      if (!instName || !column) continue;
      instances.set(instName, {
        base: column,
        derivation: attr(inst, "derivation") ?? parseInstanceName(instName).derivation,
      });
    }
  }

  // Shelf membership: rows/cols from shelf text, encodings from panes.
  const shelfOf = new Map<string, string>(); // instance or column ref → shelf
  const rowsText = textContent(ws?.table?.rows ?? ws?.rows);
  const colsText = textContent(ws?.table?.cols ?? ws?.cols);
  for (const ref of shelfRefs(rowsText)) shelfOf.set(splitQualified(ref).inst, "rows");
  for (const ref of shelfRefs(colsText)) shelfOf.set(splitQualified(ref).inst, "cols");

  let markType: string | null = null;
  for (const pane of collect(ws, "pane")) {
    const mark = asArray(pane?.mark)[0];
    const cls = mark ? attr(mark, "class") : undefined;
    if (cls && !markType) markType = cls.toLowerCase();
    const encodings = asArray(pane?.encodings)[0];
    if (encodings) {
      for (const shelf of ENCODING_SHELVES) {
        for (const enc of asArray(encodings?.[shelf])) {
          const column = attr(enc, "column");
          if (column && !shelfOf.has(splitQualified(column).inst)) {
            shelfOf.set(splitQualified(column).inst, shelf === "text" ? "label" : shelf);
          }
        }
      }
    }
  }

  // Assemble fields: every shelf instance, resolved to its base column.
  const fields: TwbField[] = [];
  const seen = new Set<string>();
  for (const [instOrCol, shelf] of shelfOf.entries()) {
    const inst = instances.get(instOrCol);
    const base = inst?.base ?? parseInstanceName(instOrCol).base;
    const derivation = inst?.derivation ?? parseInstanceName(instOrCol).derivation;
    const meta = columnMeta.get(base);
    const key = `${base}|${shelf}|${derivation ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const calc = calcs.get(base);
    const rawFormula = meta?.formula ?? calc?.formula;
    let resolvedFormula: string | undefined;
    let referencesParameter = false;
    if (rawFormula) {
      const r = resolveFormula(rawFormula, calcs);
      resolvedFormula = r.resolved;
      referencesParameter = r.referencesParameter || r.unresolved;
    }

    fields.push({
      caption: meta?.caption ?? calc?.caption ?? base.replace(/^\[|\]$/g, ""),
      name: base,
      role:
        meta?.role ??
        (derivation && !/(None|Year|Quarter|Month|Week|Day)/.test(derivation)
          ? "MEASURE"
          : "UNKNOWN"),
      dataType: meta?.dataType ?? "string",
      aggregation: derivation === "None" ? null : derivation,
      shelf,
      isCalculated: Boolean(rawFormula),
      ...(rawFormula ? { rawFormula, resolvedFormula, referencesParameter } : {}),
    });
  }

  // Filters (worksheet scope).
  const filters: TwbFilter[] = [];
  for (const f of collect(view ?? ws, "filter")) {
    const column = attr(f, "column");
    if (!column) continue;
    const { inst } = splitQualified(column);
    const base = parseInstanceName(inst).base;
    const meta = columnMeta.get(base);
    const values: string[] = [];
    let exclude = false;
    for (const gf of collect(f, "groupfilter")) {
      const fn = attr(gf, "function") ?? "";
      if (fn === "member") {
        const member = attr(gf, "member");
        if (member) values.push(member.replace(/^["']|["']$/g, ""));
      } else if (fn === "except") {
        exclude = true;
      } else if (fn === "range") {
        values.push(`range:${attr(gf, "from") ?? ""}:${attr(gf, "to") ?? ""}`);
      }
    }
    filters.push({
      field: meta?.caption ?? base.replace(/^\[|\]$/g, ""),
      class: attr(f, "class") ?? "categorical",
      values,
      exclude,
    });
  }

  return { name, markType, fields, filters, datasourceName, datasourceCaption };
}

// ---------------------------------------------------------------------------
// Dashboard parsing
// ---------------------------------------------------------------------------

const NON_CONTENT_ZONE_TYPES = new Set([
  "layout-basic",
  "layout-flow",
  "paramctrl",
  "filter",
  "color",
  "size",
  "shape",
  "measures",
  "highlight",
  "empty",
  "web",
  "bitmap",
]);

function parseDashboard(db: any): TwbDashboard | null {
  const name = attr(db, "name");
  if (!name) return null;

  const sizeNode = collect(db, "size")[0];
  const sizeW = sizeNode ? Number(attr(sizeNode, "maxwidth") ?? attr(sizeNode, "minwidth")) : NaN;
  const sizeH = sizeNode ? Number(attr(sizeNode, "maxheight") ?? attr(sizeNode, "minheight")) : NaN;
  const hasFixedSize = Number.isFinite(sizeW) && Number.isFinite(sizeH) && sizeW > 0 && sizeH > 0;

  const allZones = collect(db, "zone");

  // Unit detection: fixed-size dashboards store pixel coords; automatic/range
  // dashboards store parts-per-100,000 of the canvas. When coordinates exceed
  // the declared pixel size they must be grid units.
  let maxExtent = 0;
  for (const z of allZones) {
    const x = Number(attr(z, "x") ?? 0);
    const y = Number(attr(z, "y") ?? 0);
    const w = Number(attr(z, "w") ?? 0);
    const h = Number(attr(z, "h") ?? 0);
    maxExtent = Math.max(maxExtent, x + w, y + h);
  }
  const zoneUnits: "pixels" | "per-100000" =
    hasFixedSize && maxExtent <= Math.max(sizeW, sizeH) * 1.5 ? "pixels" : "per-100000";

  let title: string | null = null;
  const zones: TwbZone[] = [];

  for (const z of allZones) {
    const zName = attr(z, "name");
    const typeV2 = attr(z, "type-v2") ?? attr(z, "type");
    const x = Number(attr(z, "x"));
    const y = Number(attr(z, "y"));
    const w = Number(attr(z, "w"));
    const h = Number(attr(z, "h"));
    const hasRect = [x, y, w, h].every((n) => Number.isFinite(n));

    if (typeV2 === "title") {
      const t = textContent(collect(z, "formatted-text")[0] ?? z).trim();
      if (t) title = t;
      continue;
    }

    if (typeV2 === "text") {
      if (!hasRect) continue;
      const ft = collect(z, "formatted-text")[0];
      const runs = ft ? collect(ft, "run") : [];
      const text = (ft ? textContent(ft) : "").trim();
      if (!text) continue;
      const firstRun = runs[0];
      const fontSizeRaw = firstRun ? Number(attr(firstRun, "fontsize")) : NaN;
      zones.push({
        kind: "text",
        textContent: text,
        ...(Number.isFinite(fontSizeRaw) ? { fontSize: fontSizeRaw } : {}),
        bold: runs.some((r) => (attr(r, "bold") ?? "").length > 0 || attr(r, "fontweight") === "bold"),
        x,
        y,
        w,
        h,
      });
      continue;
    }

    // Worksheet zone: has a name and no (or a viz) type-v2.
    if (zName && (!typeV2 || !NON_CONTENT_ZONE_TYPES.has(typeV2)) && hasRect) {
      zones.push({ kind: "worksheet", name: zName, x, y, w, h });
    }
  }

  // Dashboard-level filter zones.
  const filters: TwbDashboardFilter[] = [];
  for (const z of allZones) {
    const typeV2 = attr(z, "type-v2") ?? attr(z, "type");
    if (typeV2 !== "filter") continue;
    const param = attr(z, "param");
    if (!param) continue;
    const { inst } = splitQualified(param);
    filters.push({ field: parseInstanceName(inst).base.replace(/^\[|\]$/g, ""), type: "filter" });
  }

  return {
    name,
    title,
    sizeW: hasFixedSize ? sizeW : null,
    sizeH: hasFixedSize ? sizeH : null,
    zoneUnits,
    zones,
    filters,
  };
}
