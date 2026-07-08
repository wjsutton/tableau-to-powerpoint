/**
 * Unit + mock-REST tests for the public-setup PRD (R3/R4/R5):
 *
 * 1. Config resolution chain — direct env var, legacy TABLEAU_* var,
 *    CLAUDE_PLUGIN_OPTION_TABLEAU_* plugin export, precedence, empty-vs-absent
 *    handling (empty = unset for SERVER/PAT_NAME/PAT_VALUE, empty = valid for
 *    SITE_NAME), unexpanded ${...} placeholders treated as unset, and the
 *    missing-config error.
 * 2. Server-URL normalization — trailing slash, pasted full view URL → origin,
 *    scheme preservation and defaulting.
 * 3. Sign-in / network error classification — expired PAT, wrong site,
 *    unreachable server, non-REST endpoint — each naming the fix; secrets
 *    redacted from echoed response bodies.
 * 4. test-connection end-to-end against a local mock Tableau REST endpoint —
 *    happy path, each failure class, plugin-option-only config, URL
 *    normalization, and PAT redaction.
 *
 * Run after `npm run build`:  node test/config-and-connection.mjs
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createServer } from "node:http";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";
import { existsSync } from "node:fs";

const here = dirname(fileURLToPath(import.meta.url));
const serverEntry = join(here, "..", "dist", "index.js");

function fail(msg) {
  console.error(`FAIL: ${msg}`);
  process.exit(1);
}
function ok(msg) {
  console.error(`  ok: ${msg}`);
}
function assert(cond, msg) {
  if (!cond) fail(msg);
}

if (!existsSync(serverEntry)) {
  fail(`build output missing at ${serverEntry} — run "npm run build" first`);
}

// Every env var the config chain or auth reads — scrubbed before each case so
// the developer's real TABLEAU_* setup can't leak into assertions.
const CONFIG_VARS = [
  "SERVER", "SITE_NAME", "PAT_NAME", "PAT_VALUE", "AUTH", "TABLEAU_POWERPOINT_AUTH",
  "TABLEAU_SERVER", "TABLEAU_SITE_NAME", "TABLEAU_PAT_NAME", "TABLEAU_PAT_VALUE",
  "CLAUDE_PLUGIN_OPTION_TABLEAU_SERVER", "CLAUDE_PLUGIN_OPTION_TABLEAU_SITE_NAME",
  "CLAUDE_PLUGIN_OPTION_TABLEAU_PAT_NAME", "CLAUDE_PLUGIN_OPTION_TABLEAU_PAT_VALUE",
];
function scrub(env = process.env) {
  for (const name of CONFIG_VARS) delete env[name];
}
function cleanChildEnv(overrides = {}) {
  const env = { ...process.env };
  scrub(env);
  return { ...env, ...overrides };
}

const { getConnectionConfig, resolveValue, resolveSiteName, normalizeServerUrl,
        classifySignInFailure, classifyNetworkError, redactSecrets,
        MISSING_CONFIG_MESSAGE, ConfigError } =
  await import(pathToFileURL(join(here, "..", "dist", "lib", "config.js")).href);

// ---------------------------------------------------------------------------
// 1. Config resolution chain
// ---------------------------------------------------------------------------
{
  // Source 1: direct env var.
  scrub();
  process.env.SERVER = "https://direct.example.com";
  assert(resolveValue("SERVER") === "https://direct.example.com", "direct SERVER not used");

  // Source 2: legacy TABLEAU_* var.
  scrub();
  process.env.TABLEAU_SERVER = "https://legacy.example.com";
  assert(resolveValue("SERVER") === "https://legacy.example.com", "TABLEAU_SERVER fallback not used");

  // Source 3: plugin userConfig export.
  scrub();
  process.env.CLAUDE_PLUGIN_OPTION_TABLEAU_SERVER = "https://plugin.example.com";
  assert(resolveValue("SERVER") === "https://plugin.example.com", "CLAUDE_PLUGIN_OPTION fallback not used");

  // Precedence: direct beats legacy beats plugin option.
  scrub();
  process.env.SERVER = "https://direct.example.com";
  process.env.TABLEAU_SERVER = "https://legacy.example.com";
  process.env.CLAUDE_PLUGIN_OPTION_TABLEAU_SERVER = "https://plugin.example.com";
  assert(resolveValue("SERVER") === "https://direct.example.com", "direct env should win over both fallbacks");
  delete process.env.SERVER;
  assert(resolveValue("SERVER") === "https://legacy.example.com", "TABLEAU_* should win over plugin option");

  // Empty string = unset for SERVER — falls through to the next source.
  scrub();
  process.env.SERVER = "";
  process.env.CLAUDE_PLUGIN_OPTION_TABLEAU_SERVER = "https://plugin.example.com";
  assert(resolveValue("SERVER") === "https://plugin.example.com", "empty SERVER should fall through");

  // Unexpanded ${user_config.*} placeholder = unset.
  scrub();
  process.env.SERVER = "${user_config.tableau_server}";
  process.env.TABLEAU_SERVER = "https://legacy.example.com";
  assert(resolveValue("SERVER") === "https://legacy.example.com", "placeholder SERVER should fall through");

  // Same chain for PAT values; empty falls through.
  scrub();
  process.env.PAT_VALUE = "";
  process.env.CLAUDE_PLUGIN_OPTION_TABLEAU_PAT_VALUE = "tok";
  assert(resolveValue("PAT_VALUE") === "tok", "empty PAT_VALUE should fall through");

  // Neither present → undefined; getConnectionConfig throws the R4 error.
  scrub();
  assert(resolveValue("SERVER") === undefined, "unset SERVER should resolve to undefined");
  let threw = null;
  try { getConnectionConfig(); } catch (e) { threw = e; }
  assert(threw instanceof ConfigError && threw.message === MISSING_CONFIG_MESSAGE,
    `missing config must throw the configure-dialog message, got: ${threw?.message}`);
  assert(/\/plugin/.test(MISSING_CONFIG_MESSAGE) && /Configure/.test(MISSING_CONFIG_MESSAGE),
    "missing-config message must point at /plugin > Configure");

  ok("config chain: direct > TABLEAU_* > CLAUDE_PLUGIN_OPTION_*, empty/placeholder fall through, R4 error");
}

// SITE_NAME: empty is a VALID value (Default site); only absence falls through.
{
  scrub();
  process.env.SITE_NAME = "";
  process.env.TABLEAU_SITE_NAME = "ShouldNotWin";
  assert(resolveSiteName() === "", "present-but-empty SITE_NAME must mean Default site, not fall through");

  scrub();
  process.env.TABLEAU_SITE_NAME = "LegacySite";
  assert(resolveSiteName() === "LegacySite", "absent SITE_NAME must fall through to TABLEAU_SITE_NAME");

  scrub();
  process.env.CLAUDE_PLUGIN_OPTION_TABLEAU_SITE_NAME = "";
  assert(resolveSiteName() === "", "empty plugin-option site name is valid (Default site)");

  scrub();
  assert(resolveSiteName() === "", "absent everywhere → \"\" (REST accepts empty contentUrl)");

  scrub();
  process.env.SITE_NAME = "${user_config.tableau_site_name}";
  process.env.CLAUDE_PLUGIN_OPTION_TABLEAU_SITE_NAME = "Real";
  assert(resolveSiteName() === "Real", "placeholder SITE_NAME must fall through");

  ok("SITE_NAME: empty-vs-absent distinction (empty = Default site, absent = next source / \"\")");
}

// ---------------------------------------------------------------------------
// 2. Server-URL normalization
// ---------------------------------------------------------------------------
{
  assert(normalizeServerUrl("https://tab.example.com/").url === "https://tab.example.com",
    "trailing slash not stripped");
  assert(normalizeServerUrl("https://tab.example.com///").url === "https://tab.example.com",
    "multiple trailing slashes not stripped");

  const view = normalizeServerUrl("https://tab.example.com/#/site/Sales/views/Wb/View?:iid=1");
  assert(view.url === "https://tab.example.com" && view.warning,
    `pasted view URL should reduce to origin with a warning, got ${JSON.stringify(view)}`);

  const legacy = normalizeServerUrl("https://tab.example.com/t/Sales/views/Wb/View");
  assert(legacy.url === "https://tab.example.com" && legacy.warning, "legacy /t/ URL should reduce to origin");

  assert(normalizeServerUrl("http://tab.internal:8000").url === "http://tab.internal:8000",
    "explicit http + port must be preserved");
  assert(normalizeServerUrl("https://tab.example.com").url === "https://tab.example.com",
    "https must be preserved");

  const bare = normalizeServerUrl("tab.example.com");
  assert(bare.url === "https://tab.example.com" && bare.warning, "schemeless URL should default to https with a warning");

  for (const bad of ["", "https://exa mple.com", "ftp://tab.example.com"]) {
    let threw = false;
    try { normalizeServerUrl(bad); } catch (e) { threw = e instanceof ConfigError; }
    assert(threw, `"${bad}" should throw a ConfigError`);
  }

  ok("URL normalization: trailing slash, view-URL → origin, scheme preserved/defaulted, invalid rejected");
}

// ---------------------------------------------------------------------------
// 3. Error classification + redaction (direct calls)
// ---------------------------------------------------------------------------
{
  scrub();
  const base = { server: "https://tab.example.com", siteName: "Sales" };

  const patErr = classifySignInFailure({ status: 401, body: { error: { detail: "Login failed: token invalid" } }, ...base });
  assert(/15 days/.test(patErr.message) && /plugin configuration|Configure/.test(patErr.message),
    `401 PAT error must carry the expiry note + configure fix: ${patErr.message}`);

  const siteErr = classifySignInFailure({ status: 401, body: { error: { detail: "Site 'Sales' was not found" } }, ...base });
  assert(/"Sales"/.test(siteErr.message) && /Configure/.test(siteErr.message),
    `wrong-site error must name the site tried: ${siteErr.message}`);

  const blankSiteErr = classifySignInFailure({ status: 401, body: { error: { detail: "site not found" } }, server: base.server, siteName: "" });
  assert(/Default site/.test(blankSiteErr.message), "blank site must be reported as the Default site");

  const notRest = classifySignInFailure({ status: 404, body: {}, ...base });
  assert(/https:\/\/tab\.example\.com/.test(notRest.message) && /server URL/i.test(notRest.message),
    `404 must point at the server URL: ${notRest.message}`);

  // Redaction: a response body echoing the PAT secret must never surface it.
  process.env.PAT_VALUE = "super-secret-pat-123";
  const leaky = classifySignInFailure({
    status: 500,
    body: { error: { detail: "token super-secret-pat-123 rejected" } },
    ...base,
  });
  assert(!leaky.message.includes("super-secret-pat-123") && leaky.message.includes("[redacted]"),
    `PAT value leaked into error message: ${leaky.message}`);
  assert(redactSecrets("x super-secret-pat-123 y") === "x [redacted] y", "redactSecrets direct check");
  scrub();

  for (const [code, needle] of [["ENOTFOUND", /resolved/], ["ECONNREFUSED", /refused/], ["ETIMEDOUT", /timed out/]]) {
    const e = classifyNetworkError({ cause: { code } }, "https://tab.example.com");
    assert(needle.test(e.message) && /https:\/\/tab\.example\.com/.test(e.message),
      `${code} must classify (${needle}) and include the URL tried: ${e.message}`);
  }
  const t = classifyNetworkError(Object.assign(new Error("t"), { name: "TimeoutError" }), "https://x.example");
  assert(/timed out/.test(t.message), "TimeoutError must classify as timeout");

  ok("classification: expired PAT, wrong site (+Default), non-REST 404, network codes; secrets redacted");
}

// ---------------------------------------------------------------------------
// 4. test-connection against a mock Tableau REST endpoint
// ---------------------------------------------------------------------------
const API = "3.24";
const mock = createServer((req, res) => {
  let data = "";
  req.on("data", (c) => (data += c));
  req.on("end", () => {
    const send = (status, body) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (req.url === "/api/3.4/serverinfo") {
      return send(200, { serverInfo: { restApiVersion: API, productVersion: { value: "2025.1.3" } } });
    }
    if (req.url === `/api/${API}/auth/signin`) {
      const creds = JSON.parse(data).credentials;
      const site = creds.site?.contentUrl ?? "";
      const patName = creds.personalAccessTokenName ?? "";
      if (site === "nosite")
        return send(401, { error: { summary: "Signin Error", detail: `Site 'nosite' was not found` } });
      if (patName === "expired")
        return send(401, { error: { summary: "Signin Error", detail: "Login failed: personal access token invalid or expired" } });
      if (patName === "leaky")
        return send(500, { error: { summary: "Signin Error", detail: `token ${creds.personalAccessTokenSecret} rejected` } });
      return send(200, {
        credentials: { token: "tok-1", site: { id: "site-luid", contentUrl: site }, user: { id: "user-luid" } },
      });
    }
    if (req.url.startsWith(`/api/${API}/sites/site-luid/users/user-luid`)) {
      return send(200, { user: { id: "user-luid", name: "will@example.com" } });
    }
    if (req.url.startsWith(`/api/${API}/sites/site-luid/datasources/pub-1`)) {
      return send(200, { datasource: { id: "pub-1", name: "Published DS", contentUrl: "PublishedDS" } });
    }
    if (req.url.startsWith(`/api/${API}/sites/site-luid/datasources/emb-2`)) {
      // Embedded datasources can be REST-visible (200) yet not VDS-queryable —
      // marked by $embedded$ contentUrl + parentType Workbook (live 2025.3 shape).
      return send(200, {
        datasource: {
          id: "emb-2", name: "Embedded but visible", type: "sqlproxy",
          contentUrl: "$embedded$_b4dbc285-cc0f-4472-a223-4709349a5353", parentType: "Workbook",
        },
      });
    }
    // Any other datasource id 404s, like older-server embedded datasources.
    return send(404, { error: { summary: "not found" } });
  });
});
await new Promise((resolve) => mock.listen(0, "127.0.0.1", resolve));
const MOCK = `http://127.0.0.1:${mock.address().port}`;

/** Spawn the built server with the given env, call test-connection, return { isError, parsed }. */
async function callTestConnection(envOverrides) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverEntry],
    env: cleanChildEnv(envOverrides),
  });
  const client = new Client({ name: "config-test", version: "0.0.0" });
  await client.connect(transport);
  try {
    const result = await client.callTool({ name: "test-connection", arguments: {} });
    return { isError: result.isError === true, parsed: JSON.parse(result.content[0].text) };
  } finally {
    await client.close();
  }
}

const GOOD = { SERVER: MOCK, SITE_NAME: "Sales", PAT_NAME: "good", PAT_VALUE: "secret-1" };

// Happy path.
{
  const { isError, parsed } = await callTestConnection(GOOD);
  assert(!isError && parsed.ok === true, `happy path failed: ${JSON.stringify(parsed)}`);
  assert(parsed.serverUrl === MOCK, `serverUrl: ${parsed.serverUrl}`);
  assert(parsed.siteName === "Sales", `siteName: ${parsed.siteName}`);
  assert(parsed.serverVersion === "2025.1.3", `serverVersion: ${parsed.serverVersion}`);
  assert(parsed.authenticatedUser === "will@example.com", `authenticatedUser: ${parsed.authenticatedUser}`);
  ok("test-connection happy path: serverUrl, siteName, serverVersion, authenticatedUser");
}

// Dialog values arriving ONLY as CLAUDE_PLUGIN_OPTION_* (no ${user_config.*} substitution).
{
  const { isError, parsed } = await callTestConnection({
    CLAUDE_PLUGIN_OPTION_TABLEAU_SERVER: MOCK,
    CLAUDE_PLUGIN_OPTION_TABLEAU_SITE_NAME: "",
    CLAUDE_PLUGIN_OPTION_TABLEAU_PAT_NAME: "good",
    CLAUDE_PLUGIN_OPTION_TABLEAU_PAT_VALUE: "secret-1",
  });
  assert(!isError && parsed.ok === true && parsed.siteName === "",
    `plugin-option-only config failed: ${JSON.stringify(parsed)}`);
  ok("test-connection succeeds from CLAUDE_PLUGIN_OPTION_* alone (empty site = Default)");
}

// A pasted full view URL as the server value still connects, with a warning.
{
  const { isError, parsed } = await callTestConnection({
    ...GOOD,
    SERVER: `${MOCK}/#/site/Sales/views/Wb/View?:iid=1`,
  });
  assert(!isError && parsed.ok === true && parsed.serverUrl === MOCK && Array.isArray(parsed.warnings),
    `view-URL normalization failed: ${JSON.stringify(parsed)}`);
  ok("test-connection normalizes a pasted view URL to the origin and reports a warning");
}

// Failure classes.
{
  const missing = await callTestConnection({});
  assert(missing.isError && missing.parsed.error === MISSING_CONFIG_MESSAGE,
    `missing config: ${JSON.stringify(missing.parsed)}`);

  const expired = await callTestConnection({ ...GOOD, PAT_NAME: "expired" });
  assert(expired.isError && /15 days/.test(expired.parsed.error) && /Configure/.test(expired.parsed.error),
    `expired PAT: ${JSON.stringify(expired.parsed)}`);

  const badSite = await callTestConnection({ ...GOOD, SITE_NAME: "nosite" });
  assert(badSite.isError && /"nosite"/.test(badSite.parsed.error),
    `bad site: ${JSON.stringify(badSite.parsed)}`);

  const unreachable = await callTestConnection({ ...GOOD, SERVER: "http://127.0.0.1:9" });
  assert(unreachable.isError && /unreachable/i.test(unreachable.parsed.error) &&
    unreachable.parsed.error.includes("http://127.0.0.1:9"),
    `unreachable: ${JSON.stringify(unreachable.parsed)}`);

  ok("test-connection failure classes: not configured, expired PAT, wrong site, unreachable server");
}

// Published-vs-embedded datasource detection (tier-2 recipe gating): the
// connections list includes embedded datasource ids, but only published ones
// resolve via GET datasources/{id} — embedded ids must be filtered out so
// sheets downgrade to tier 3 instead of carrying recipes that VDS 404s on.
{
  scrub();
  process.env.SERVER = MOCK;
  process.env.SITE_NAME = "Sales";
  process.env.PAT_NAME = "good";
  process.env.PAT_VALUE = "secret-1";
  const { isPublishedDatasource, filterPublishedDatasources } =
    await import(pathToFileURL(join(here, "..", "dist", "lib", "tableauRest.js")).href);

  assert((await isPublishedDatasource("pub-1")) === true, "published datasource must resolve");
  assert((await isPublishedDatasource("emb-1")) === false, "embedded datasource (404) must be rejected");
  assert((await isPublishedDatasource("emb-2")) === false,
    "REST-visible embedded datasource ($embedded$ contentUrl / parentType Workbook) must be rejected");

  const kept = await filterPublishedDatasources([
    { id: "pub-1", name: "Published DS" },
    { id: "emb-1", name: "Embedded DS" },
    { id: "emb-2", name: "Embedded but visible" },
  ]);
  assert(kept.length === 1 && kept[0].id === "pub-1",
    `only the published datasource should survive filtering: ${JSON.stringify(kept)}`);
  scrub();
  ok("embedded datasources filtered out of tier-2 recipe candidates (published-only)");
}

// Redaction end-to-end: a server response echoing the PAT secret never reaches the caller.
{
  const leaky = await callTestConnection({ ...GOOD, PAT_NAME: "leaky", PAT_VALUE: "super-secret-pat-123" });
  assert(leaky.isError && !JSON.stringify(leaky.parsed).includes("super-secret-pat-123") &&
    leaky.parsed.error.includes("[redacted]"),
    `PAT leaked through test-connection: ${JSON.stringify(leaky.parsed)}`);
  ok("PAT value redacted from errors end-to-end");
}

mock.close();
console.error("PASS: config chain + SITE_NAME semantics + URL normalization + error classification + test-connection");
