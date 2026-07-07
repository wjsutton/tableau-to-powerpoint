/**
 * Parse the URL shapes Tableau Cloud and Server produce for views:
 *
 *   https://host/#/site/MySite/views/WorkbookUrl/ViewUrl?:iid=1&filter-Region=West
 *   https://host/#/views/WorkbookUrl/ViewUrl                  (default site)
 *   https://host/t/MySite/views/WorkbookUrl/ViewUrl           (legacy embed)
 *
 * Extracts the workbook/view URL slugs, the site (if present), and any
 * `filter-<Field>=value` query parameters.
 */

export interface ParsedViewUrl {
  host: string;
  site: string | null;
  workbookUrlName: string;
  viewUrlName: string;
  /** `filter-<Field>=value` query params, keyed by field name. */
  viewFilters: Record<string, string>;
}

function collectFilters(search: string, hashQuery: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const q of [search, hashQuery]) {
    if (!q) continue;
    const params = new URLSearchParams(q.replace(/^\?/, ""));
    for (const [k, v] of params.entries()) {
      if (k.toLowerCase().startsWith("filter-")) out[k.slice("filter-".length)] = v;
    }
  }
  return out;
}

export function parseViewUrl(raw: string): ParsedViewUrl {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error(`URL_PARSE_ERROR: "${raw}" is not a valid URL.`);
  }

  // The interesting path may live in the fragment (SPA routes) or the path.
  const hash = url.hash.startsWith("#") ? url.hash.slice(1) : url.hash; // "/site/X/views/W/V?:iid=1"
  const [hashPath, hashQuery = ""] = hash.split("?");

  let site: string | null = null;
  let rest: string[] = [];

  const hashSegs = hashPath.split("/").filter(Boolean);
  const pathSegs = url.pathname.split("/").filter(Boolean);

  if (hashSegs.length > 0) {
    // "#/site/MySite/views/W/V" or "#/views/W/V"
    if (hashSegs[0] === "site" && hashSegs.length >= 2) {
      site = decodeURIComponent(hashSegs[1]);
      rest = hashSegs.slice(2);
    } else {
      rest = hashSegs;
    }
  } else if (pathSegs[0] === "t" && pathSegs.length >= 2) {
    // "/t/MySite/views/W/V" (legacy embed)
    site = decodeURIComponent(pathSegs[1]);
    rest = pathSegs.slice(2);
  } else {
    rest = pathSegs;
  }

  const viewsIdx = rest.indexOf("views");
  if (viewsIdx === -1 || rest.length < viewsIdx + 3) {
    throw new Error(
      `URL_PARSE_ERROR: could not find "/views/<WorkbookUrl>/<ViewUrl>" in "${raw}". ` +
        `Accepted shapes: https://host/#/site/S/views/W/V, https://host/#/views/W/V, ` +
        `https://host/t/S/views/W/V.`,
    );
  }

  const workbookUrlName = decodeURIComponent(rest[viewsIdx + 1]);
  // Strip any embed suffixes from the view slug (e.g. "MyView?:iid=1").
  const viewUrlName = decodeURIComponent(rest[viewsIdx + 2].split("?")[0]);

  return {
    host: url.host,
    site,
    workbookUrlName,
    viewUrlName,
    viewFilters: collectFilters(url.search, hashQuery),
  };
}
