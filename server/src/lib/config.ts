/**
 * Connection-config resolution and error classification for the companion
 * server's Tableau REST calls.
 *
 * Each of the four connection values (SERVER, SITE_NAME, PAT_NAME, PAT_VALUE)
 * resolves through a fallback chain:
 *
 *   1. The direct env var (SERVER, ...) — set by the plugin's .mcp.json via
 *      `${user_config.*}` substitution, by another MCP client's config, or by
 *      hand. A value that still contains an unexpanded `${...}` placeholder is
 *      treated as unset.
 *   2. The TABLEAU_-prefixed env var (TABLEAU_SERVER, ...) — the pre-userConfig
 *      developer setup, inherited from the OS environment. Kept so existing
 *      env-var installs keep working.
 *   3. CLAUDE_PLUGIN_OPTION_TABLEAU_* — Claude Code exports every plugin
 *      userConfig value to plugin subprocesses under this name, so
 *      dialog-entered values reach us even on clients where `${user_config.*}`
 *      substitution in .mcp.json is unavailable.
 *   4. Fail with a user-directed error naming the fix.
 *
 * Empty string counts as UNSET for SERVER / PAT_NAME / PAT_VALUE. Empty string
 * is a VALID value for SITE_NAME — it means the Default site (the Tableau REST
 * API accepts an empty contentUrl) — so SITE_NAME only falls through a source
 * when the variable is truly absent, and resolves to "" when absent everywhere.
 */

export const MISSING_CONFIG_MESSAGE =
  "Tableau connection not configured. Open /plugin > tableau-to-powerpoint > Configure " +
  "and enter your server URL and personal access token.";

/** A value that still looks like an unexpanded `${...}` placeholder is unset. */
function isPlaceholder(v: string): boolean {
  return v.includes("${");
}

/** Read one env var; undefined when absent or an unexpanded placeholder. */
function rawEnv(name: string): string | undefined {
  const v = process.env[name];
  if (v === undefined || isPlaceholder(v)) return undefined;
  return v;
}

const SOURCES: Record<string, string[]> = {
  SERVER: ["SERVER", "TABLEAU_SERVER", "CLAUDE_PLUGIN_OPTION_TABLEAU_SERVER"],
  SITE_NAME: ["SITE_NAME", "TABLEAU_SITE_NAME", "CLAUDE_PLUGIN_OPTION_TABLEAU_SITE_NAME"],
  PAT_NAME: ["PAT_NAME", "TABLEAU_PAT_NAME", "CLAUDE_PLUGIN_OPTION_TABLEAU_PAT_NAME"],
  PAT_VALUE: ["PAT_VALUE", "TABLEAU_PAT_VALUE", "CLAUDE_PLUGIN_OPTION_TABLEAU_PAT_VALUE"],
};

/**
 * Resolve SERVER / PAT_NAME / PAT_VALUE through the chain. Empty or
 * whitespace-only values are treated as unset at every source.
 * Returns undefined when no source provides a non-empty value.
 */
export function resolveValue(key: "SERVER" | "PAT_NAME" | "PAT_VALUE"): string | undefined {
  for (const name of SOURCES[key]) {
    const v = rawEnv(name);
    if (v !== undefined && v.trim().length > 0) return v.trim();
  }
  return undefined;
}

/**
 * Resolve SITE_NAME: the first source where the variable is PRESENT wins,
 * even when its value is "" (Default site). Absent everywhere → "" — the
 * REST API accepts an empty contentUrl for the Default site.
 */
export function resolveSiteName(): string {
  for (const name of SOURCES.SITE_NAME) {
    const v = rawEnv(name);
    if (v !== undefined) return v.trim();
  }
  return "";
}

export class ConfigError extends Error {}

export interface ServerUrlNormalization {
  url: string;
  warning?: string;
}

/**
 * Normalize common server-URL mistakes before failing:
 *  - trims whitespace and strips trailing slashes;
 *  - a pasted full view URL (".../#/site/S/views/W/V" or ".../t/S/views/...")
 *    is reduced to its origin, with a warning;
 *  - a missing scheme gets https:// prepended, with a warning
 *    (http:// is preserved when given explicitly).
 */
export function normalizeServerUrl(raw: string): ServerUrlNormalization {
  let text = raw.trim().replace(/\/+$/, "");
  let warning: string | undefined;

  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(text)) {
    text = `https://${text}`;
    warning = `Server URL had no scheme — assuming "${text}". Use an explicit http:// if your server is not HTTPS.`;
  }

  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new ConfigError(
      `The configured Tableau Server URL "${raw}" is not a valid URL. ` +
        `Enter the bare server address, e.g. https://tableauserver.example.com — ` +
        `open /plugin > tableau-to-powerpoint > Configure to fix it.`,
    );
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ConfigError(
      `The configured Tableau Server URL "${raw}" must use http:// or https://. ` +
        `Open /plugin > tableau-to-powerpoint > Configure to fix it.`,
    );
  }

  // A full view/site URL pasted into the server field → keep only the origin.
  if (url.pathname !== "/" || url.hash || url.search) {
    warning =
      `Server URL looked like a full Tableau page URL — using its origin "${url.origin}". ` +
      `Configure just the server address (and put the site name in the Site name field).`;
  }

  return { url: url.origin, warning };
}

export interface ConnectionConfig {
  /** Normalized origin, e.g. https://tableau.example.com — no trailing slash. */
  server: string;
  /** Site content URL segment; "" = Default site. */
  siteName: string;
  /** Non-fatal normalization notes, for stderr / test-connection output. */
  warnings: string[];
}

/** Resolve and normalize SERVER + SITE_NAME, or throw the R4 missing-config error. */
export function getConnectionConfig(): ConnectionConfig {
  const rawServer = resolveValue("SERVER");
  if (!rawServer) throw new ConfigError(MISSING_CONFIG_MESSAGE);
  const { url, warning } = normalizeServerUrl(rawServer);
  return {
    server: url,
    siteName: resolveSiteName(),
    warnings: warning ? [warning] : [],
  };
}

// ---------------------------------------------------------------------------
// Secret redaction — PAT_VALUE must never appear in errors or logs, even when
// an upstream response echoes it back.
// ---------------------------------------------------------------------------

function secretValues(): string[] {
  const out: string[] = [];
  for (const name of [...SOURCES.PAT_VALUE, "CONNECTED_APP_SECRET_VALUE", "UAT_PRIVATE_KEY"]) {
    const v = process.env[name];
    if (v && v.trim().length > 0 && !isPlaceholder(v)) out.push(v.trim());
  }
  return out;
}

/** Replace any configured secret occurring in `text` with a redaction marker. */
export function redactSecrets(text: string): string {
  let out = text;
  for (const secret of secretValues()) {
    out = out.split(secret).join("[redacted]");
  }
  return out;
}

// ---------------------------------------------------------------------------
// Sign-in / network failure classification (R4)
// ---------------------------------------------------------------------------

export interface SignInFailureContext {
  status: number;
  body: unknown;
  server: string;
  siteName: string;
}

/**
 * Turn a failed POST /auth/signin into a user-directed error naming the fix.
 * Classification:
 *  - 401 whose detail mentions the site → wrong site name (includes the value tried);
 *  - other 401 → expired/revoked/wrong PAT, with the ~15-day inactivity note;
 *  - 404 / non-REST response → the URL doesn't point at a Tableau REST API;
 *  - anything else → generic, with the redacted response detail.
 */
export function classifySignInFailure(ctx: SignInFailureContext): Error {
  const { status, body, server, siteName } = ctx;
  const detail: string =
    (body as any)?.error?.detail ?? (body as any)?.error?.summary ?? "";
  const siteLabel = siteName === "" ? "(blank — the Default site)" : `"${siteName}"`;

  if (status === 401 && /site/i.test(detail)) {
    return new ConfigError(
      `Tableau sign-in failed: the site was not found or not accessible. Site name tried: ` +
        `${siteLabel} on ${server}. The site name is the segment after /site/ in your browser's ` +
        `address bar (leave it blank for the Default site). Open /plugin > tableau-to-powerpoint > ` +
        `Configure to correct it.`,
    );
  }
  if (status === 401) {
    return new ConfigError(
      `Tableau sign-in failed (401): the personal access token was rejected. PATs expire after ` +
        `~15 days of inactivity and are revoked when regenerated — create a new one in Tableau ` +
        `(My Account Settings > Personal Access Tokens) and update the plugin configuration ` +
        `(/plugin > tableau-to-powerpoint > Configure). Site tried: ${siteLabel}.`,
    );
  }
  if (status === 404) {
    return new ConfigError(
      `Tableau sign-in failed (404): ${server} does not look like a Tableau REST API endpoint. ` +
        `Check the server URL in /plugin > tableau-to-powerpoint > Configure — it should be the ` +
        `bare address, e.g. https://tableauserver.example.com.`,
    );
  }
  return new ConfigError(
    redactSecrets(
      `Tableau sign-in failed (${status}) against ${server}, site ${siteLabel}. ` +
        `${detail ? `Server said: ${detail}` : `Response: ${JSON.stringify(body).slice(0, 300)}`}`,
    ),
  );
}

/** Turn a fetch()/network error into an unreachable-server error naming the URL tried. */
export function classifyNetworkError(err: unknown, server: string): Error {
  const cause = (err as any)?.cause ?? err;
  const code: string = cause?.code ?? "";
  const what =
    code === "ENOTFOUND" || code === "EAI_AGAIN"
      ? "the hostname could not be resolved"
      : code === "ECONNREFUSED"
        ? "the connection was refused"
        : code === "ETIMEDOUT" || code === "UND_ERR_CONNECT_TIMEOUT" || (err as any)?.name === "TimeoutError"
          ? "the connection timed out"
          : code === "CERT_HAS_EXPIRED" || code === "DEPTH_ZERO_SELF_SIGNED_CERT" || code === "UNABLE_TO_VERIFY_LEAF_SIGNATURE"
            ? "its TLS certificate could not be verified"
            : "it could not be reached";
  return new ConfigError(
    redactSecrets(
      `Tableau server unreachable: ${what}. URL tried: ${server}${code ? ` (${code})` : ""}. ` +
        `Check the server URL (and your network/VPN), then update it via ` +
        `/plugin > tableau-to-powerpoint > Configure if it's wrong.`,
    ),
  );
}
