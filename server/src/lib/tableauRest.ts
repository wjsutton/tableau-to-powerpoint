/**
 * Minimal Tableau REST API client — just enough for the two tools this server
 * ships (resolve-view-url, get-dashboard-structure). Credentials come from the
 * same env vars the official Tableau MCP server uses (interpolated into the
 * plugin's .mcp.json from the user's TABLEAU_* environment):
 *   SERVER, SITE_NAME, PAT_NAME, PAT_VALUE
 *
 * Uses the global fetch available in Node >= 18. No external HTTP dependency.
 * Never writes to stdout (stdio transport owns it) — diagnostics go to stderr.
 */

import { inflateRawSync } from "node:zlib";
import { buildSignInCredentials } from "./auth.js";

function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v || v.trim().length === 0) {
    throw new Error(
      `Missing env var ${name}. The tableau-powerpoint server always needs SERVER and SITE_NAME, ` +
        `plus the credentials for its AUTH method (default: pat → PAT_NAME + PAT_VALUE; also ` +
        `supported: direct-trust, uat). Set the TABLEAU_* variables in your environment; the ` +
        `plugin's .mcp.json maps them through.`,
    );
  }
  return v.trim();
}

export interface Session {
  server: string;
  apiVer: string;
  token: string;
  siteId: string;
  siteContentUrl: string;
}

let cached: { session: Session; at: number } | null = null;
const SESSION_TTL_MS = 100 * 60 * 1000; // Tableau tokens last 120 min; refresh at 100.

/**
 * Discover a usable REST API version, then sign in with the configured AUTH
 * method (pat → PAT credentials; direct-trust / uat → a freshly signed JWT).
 */
export async function signIn(): Promise<Session> {
  if (cached && Date.now() - cached.at < SESSION_TTL_MS) return cached.session;

  const server = requireEnv("SERVER").replace(/\/+$/, "");
  const site = requireEnv("SITE_NAME");

  // serverinfo is available on a low, always-present version and tells us the
  // highest REST API version this server supports.
  let apiVer = "3.4";
  try {
    const info = await fetch(`${server}/api/3.4/serverinfo`, {
      headers: { Accept: "application/json" },
    }).then((r) => r.json() as Promise<any>);
    if (info?.serverInfo?.restApiVersion) apiVer = info.serverInfo.restApiVersion;
  } catch {
    // fall back to 3.4
  }

  const res = await fetch(`${server}/api/${apiVer}/auth/signin`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      credentials: {
        ...buildSignInCredentials(),
        site: { contentUrl: site },
      },
    }),
  });
  const body = (await res.json()) as any;
  const token = body?.credentials?.token;
  const siteId = body?.credentials?.site?.id;
  if (!res.ok || !token || !siteId) {
    throw new Error(
      `Tableau sign-in failed (${res.status}). Check SERVER/SITE_NAME and the credentials for ` +
        `your AUTH method (pat: PAT_NAME/PAT_VALUE; direct-trust: Connected App vars + a ` +
        `Connected App that is enabled on the site; uat: UAT_* vars). ` +
        `Response: ${JSON.stringify(body).slice(0, 300)}`,
    );
  }
  const session: Session = {
    server,
    apiVer,
    token,
    siteId,
    siteContentUrl: body?.credentials?.site?.contentUrl ?? site,
  };
  cached = { session, at: Date.now() };
  return session;
}

/** GET a site-scoped REST resource and return parsed JSON. */
export async function restGet(pathAndQuery: string): Promise<any> {
  const { server, apiVer, token, siteId } = await signIn();
  const url = `${server}/api/${apiVer}/sites/${siteId}/${pathAndQuery}`;
  const res = await fetch(url, {
    headers: { "X-Tableau-Auth": token, Accept: "application/json" },
  });
  const body = (await res.json().catch(() => ({}))) as any;
  if (!res.ok) {
    const detail = body?.error?.detail ?? body?.error?.summary ?? "";
    const err = new Error(
      `Tableau REST GET ${pathAndQuery} failed (${res.status})${detail ? `: ${detail}` : ""}`,
    );
    (err as any).status = res.status;
    throw err;
  }
  return body;
}

export interface RestView {
  id: string;
  name: string;
  contentUrl: string; // "WorkbookUrl/sheets/ViewUrl"
  sheetType?: string; // "dashboard" | "worksheet" | "story" (newer servers only)
  workbook?: { id: string; name?: string; contentUrl?: string };
}

function normalizeViews(body: any): RestView[] {
  const raw = body?.views?.view ?? [];
  return (Array.isArray(raw) ? raw : [raw]).filter(Boolean).map((v: any) => ({
    id: v.id,
    name: v.name,
    contentUrl: v.contentUrl ?? "",
    sheetType: v.sheetType,
    workbook: v.workbook
      ? { id: v.workbook.id, name: v.workbook.name, contentUrl: v.workbook.contentUrl }
      : undefined,
  }));
}

const VIEW_FIELDS =
  "fields=id,name,contentUrl,sheetType,workbook.id,workbook.name,workbook.contentUrl";

/**
 * Query views with a REST filter expression (e.g. "viewUrlName:eq:MyView").
 * Throws on 400 so callers can fall back to an older-server strategy.
 */
export async function listViewsFiltered(filterExpr: string): Promise<RestView[]> {
  const body = await restGet(
    `views?filter=${encodeURIComponent(filterExpr)}&${VIEW_FIELDS}&pageSize=100`,
  );
  return normalizeViews(body);
}

/** Capped, paginated unfiltered view scan — the last-resort strategy. */
export async function listViewsUnfiltered(maxPages = 5): Promise<RestView[]> {
  const out: RestView[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const body = await restGet(`views?${VIEW_FIELDS}&pageSize=500&pageNumber=${page}`);
    const views = normalizeViews(body);
    out.push(...views);
    const total = Number(body?.pagination?.totalAvailable ?? 0);
    if (out.length >= total || views.length === 0) break;
  }
  return out;
}

export async function getView(viewId: string): Promise<RestView> {
  const body = await restGet(`views/${viewId}?${VIEW_FIELDS}`);
  const v = body?.view;
  if (!v?.id) throw new Error(`View ${viewId} not found on this site.`);
  return {
    id: v.id,
    name: v.name,
    contentUrl: v.contentUrl ?? "",
    sheetType: v.sheetType,
    workbook: v.workbook
      ? { id: v.workbook.id, name: v.workbook.name, contentUrl: v.workbook.contentUrl }
      : undefined,
  };
}

export interface RestWorkbook {
  id: string;
  name: string;
  contentUrl: string;
}

export async function getWorkbook(workbookId: string): Promise<RestWorkbook> {
  const body = await restGet(`workbooks/${workbookId}`);
  const w = body?.workbook;
  if (!w?.id) throw new Error(`Workbook ${workbookId} not found on this site.`);
  return { id: w.id, name: w.name, contentUrl: w.contentUrl ?? "" };
}

/** All published views in a workbook — maps sheet names to view LUIDs (tier 1). */
export async function listWorkbookViews(workbookId: string): Promise<RestView[]> {
  const body = await restGet(`workbooks/${workbookId}/views?${VIEW_FIELDS}`);
  return normalizeViews(body);
}

export interface RestDatasourceRef {
  id: string;
  name: string;
}

/**
 * Published datasources this workbook connects to. Used to attach an
 * `upstreamDatasource.luid` to each sheet (tier 2 recipes).
 */
export async function listWorkbookDatasources(workbookId: string): Promise<RestDatasourceRef[]> {
  const body = await restGet(`workbooks/${workbookId}/connections`);
  const raw = body?.connections?.connection ?? [];
  const conns = Array.isArray(raw) ? raw : [raw];
  const seen = new Map<string, RestDatasourceRef>();
  for (const c of conns) {
    const ds = c?.datasource;
    if (ds?.id && !seen.has(ds.id)) seen.set(ds.id, { id: ds.id, name: ds.name ?? "" });
  }
  return [...seen.values()];
}

// ---------------------------------------------------------------------------
// Workbook download (.twb / .twbx)
// ---------------------------------------------------------------------------

/**
 * Extract the first .twb entry from a .twbx (zip) buffer without any external
 * dependency. Reads the central directory and inflates stored/deflated entries.
 */
export function extractTwbFromTwbx(buf: Buffer): string {
  // Locate End Of Central Directory (EOCD) — scan back for PK\x05\x06.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65536); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("TWBX_PARSE_ERROR: zip end-of-central-directory not found.");
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);

  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) break;
    const method = buf.readUInt16LE(off + 10);
    const compSize = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const localOff = buf.readUInt32LE(off + 42);
    const name = buf.toString("utf8", off + 46, off + 46 + nameLen);

    if (name.toLowerCase().endsWith(".twb")) {
      // Local file header: recompute data start (its name/extra lengths differ).
      const lNameLen = buf.readUInt16LE(localOff + 26);
      const lExtraLen = buf.readUInt16LE(localOff + 28);
      const dataStart = localOff + 30 + lNameLen + lExtraLen;
      const data = buf.subarray(dataStart, dataStart + compSize);
      if (method === 0) return data.toString("utf8");
      if (method === 8) return inflateRawSync(data).toString("utf8");
      throw new Error(`TWBX_PARSE_ERROR: unsupported zip compression method ${method}.`);
    }
    off += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error("TWB_NOT_FOUND: the .twbx archive contains no .twb entry.");
}

/**
 * Download a workbook's content and return its .twb XML text. Tableau returns
 * raw .twb XML when the workbook has no embedded extract, or a .twbx (zip)
 * otherwise — both are handled.
 */
export async function downloadWorkbookXml(workbookId: string): Promise<string> {
  const { server, apiVer, token, siteId } = await signIn();
  const res = await fetch(
    `${server}/api/${apiVer}/sites/${siteId}/workbooks/${workbookId}/content?includeExtract=false`,
    { headers: { "X-Tableau-Auth": token } },
  );
  if (!res.ok) {
    throw new Error(
      `TWB_NOT_FOUND: workbook download failed (${res.status}) for id ${workbookId}. ` +
        `The site may disable workbook download or the PAT may lack permission.`,
    );
   }
  const buf = Buffer.from(await res.arrayBuffer());
  // "PK" magic => zip (.twbx). "<" (possibly after a BOM) => xml (.twb).
  if (buf[0] === 0x50 && buf[1] === 0x4b) return extractTwbFromTwbx(buf);
  return buf.toString("utf8");
}
