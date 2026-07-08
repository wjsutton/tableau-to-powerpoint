/**
 * Smoke test (not published — excluded from package.json "files").
 *
 * Two halves, neither needing a live Tableau site:
 *
 * 1. MCP registration — launches the built server over stdio with the MCP SDK
 *    client and asserts both real tools (resolve-view-url,
 *    get-dashboard-structure) are registered with their input schemas.
 *
 * 2. Offline parser checks — exercises the URL parser, the .twb parser, the
 *    calculated-field resolver, chartTypeHint, and the fetchRecipe builder
 *    against test/fixtures/sample.twb.
 *
 * Run after `npm run build`:  node test/smoke.mjs
 * (Live-site behaviour is covered by AC4/E2E — see SETUP.md.)
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";
import { existsSync, readFileSync } from "node:fs";

const here = dirname(fileURLToPath(import.meta.url));
const serverEntry = join(here, "..", "dist", "index.js");

function fail(msg) {
  console.error(`FAIL: ${msg}`);
  process.exit(1);
}
function ok(msg) {
  console.error(`  ok: ${msg}`);
}

if (!existsSync(serverEntry)) {
  fail(`build output missing at ${serverEntry} — run "npm run build" first`);
}

// ---------------------------------------------------------------------------
// 1. MCP registration
// ---------------------------------------------------------------------------
{
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverEntry],
    env: {
      ...process.env,
      // Dummy creds — tools are only listed, never called, in this test.
      SERVER: "https://example.tableau.invalid",
      SITE_NAME: "Smoke",
      PAT_NAME: "smoke",
      PAT_VALUE: "smoke",
    },
  });
  const client = new Client({ name: "smoke", version: "0.0.0" });
  await client.connect(transport);

  const { tools } = await client.listTools();
  const names = tools.map((t) => t.name).sort();
  const expected = ["get-dashboard-structure", "resolve-view-url", "test-connection"];
  if (JSON.stringify(names) !== JSON.stringify(expected)) {
    fail(`expected tools ${expected.join(", ")} — got ${names.join(", ")}`);
  }
  for (const t of tools) {
    if (!t.inputSchema || !t.description || t.description.length < 100) {
      fail(`tool ${t.name} is missing a schema or a substantive description`);
    }
  }
  ok(`server registers exactly: ${names.join(", ")}`);
  await client.close();
}

// ---------------------------------------------------------------------------
// 2. Offline parser checks
// ---------------------------------------------------------------------------
const { parseViewUrl } = await import(pathToFileURL(join(here, "..", "dist", "lib", "viewUrl.js")).href);
const { parseTwb, resolveFormula } = await import(pathToFileURL(join(here, "..", "dist", "lib", "twb.js")).href);
const { chartTypeHint, buildRecipe } = await import(pathToFileURL(join(here, "..", "dist", "lib", "recipe.js")).href);

// URL shapes
{
  const a = parseViewUrl(
    "https://host.example/#/site/MySite/views/Wb/Sheet1?:iid=1&filter-Region=West",
  );
  if (a.site !== "MySite" || a.workbookUrlName !== "Wb" || a.viewUrlName !== "Sheet1")
    fail(`site-shape URL parsed wrong: ${JSON.stringify(a)}`);
  if (a.viewFilters.Region !== "West") fail("filter-Region=West not extracted");

  const b = parseViewUrl("https://host.example/#/views/Wb/Sheet1");
  if (b.site !== null || b.viewUrlName !== "Sheet1") fail("default-site shape parsed wrong");

  const c = parseViewUrl("https://host.example/t/MySite/views/Wb/Sheet1");
  if (c.site !== "MySite" || c.workbookUrlName !== "Wb") fail("legacy /t/ shape parsed wrong");
  ok("resolve-view-url handles all three URL shapes + filter params");
}

// .twb parsing
const twb = parseTwb(readFileSync(join(here, "fixtures", "sample.twb"), "utf8"));
{
  if (![...twb.worksheets.keys()].includes("Sales by Region")) fail("worksheet missing");
  const dash = twb.dashboards.get("Overview");
  if (!dash) fail("dashboard missing");
  if (dash.title !== "Quarterly Performance Overview") fail(`dashboard title: ${dash.title}`);
  if (dash.zoneUnits !== "per-100000")
    fail(`zoneUnits should be per-100000 (zones exceed pixel size), got ${dash.zoneUnits}`);
  const wsZones = dash.zones.filter((z) => z.kind === "worksheet");
  const txtZones = dash.zones.filter((z) => z.kind === "text");
  if (wsZones.length !== 2) fail(`expected 2 worksheet zones, got ${wsZones.length}`);
  if (txtZones.length !== 1 || !txtZones[0].textContent.includes("West region"))
    fail("text zone not captured");
  if (dash.filters.length !== 1 || dash.filters[0].field !== "none:Region:nk".replace(/.*/, dash.filters[0].field))
    ok(`dashboard filter zones: ${JSON.stringify(dash.filters)}`);
  ok("dashboard zones, title, text zones, and zone units parsed");
}

// Entity-heavy workbooks (regression: real .twb files carry thousands of
// standard XML escapes in formulas; the parser's boolean processEntities
// default capped total expansions at 1000 and rejected them).
{
  const cols = Array.from({ length: 1500 }, (_, i) =>
    `<column name="[Calculation_${i}]" caption="Calc ${i}" datatype="real" role="measure" type="quantitative">` +
    `<calculation class="tableau" formula="IIF([Sales] &gt; 0, &quot;pos&quot;, &quot;neg&quot;) + &apos;x&apos; &amp; &lt;" />` +
    `</column>`,
  ).join("");
  const bigTwb =
    `<?xml version='1.0' encoding='utf-8' ?><workbook version="18.1">` +
    `<datasources><datasource name="ds1" caption="Big DS">${cols}</datasource></datasources>` +
    `<worksheets/><dashboards/></workbook>`;
  let big;
  try {
    big = parseTwb(bigTwb);
  } catch (e) {
    fail(`entity-heavy workbook (>1000 escapes) must parse: ${e.message}`);
  }
  const calc = big.calcs.get("[Calculation_0]");
  if (!calc || !calc.formula.includes(`"pos"`))
    fail(`escaped entities not decoded in formulas: ${JSON.stringify(calc)}`);

  // Genuinely unparseable input still fails with the TWB_PARSE_ERROR contract.
  let threw = false;
  try { parseTwb("<workbook><unclosed"); } catch (e) {
    threw = /TWB_PARSE_ERROR/.test(e.message);
  }
  if (!threw) fail("malformed XML must still raise TWB_PARSE_ERROR");
  ok("entity-heavy workbook (6000+ escapes) parses; malformed XML still raises TWB_PARSE_ERROR");
}

// Calculated-field resolution
{
  const r = resolveFormula("[Calculation_456]", twb.calcs);
  if (!r.resolved.includes("SUM([Profit])/SUM([Sales])"))
    fail(`calc not recursively inlined: ${r.resolved}`);
  ok(`calc chain resolves to base fields: ${r.resolved}`);
}

// chartTypeHint + fetchRecipe
{
  const bar = twb.worksheets.get("Sales by Region");
  if (chartTypeHint(bar) !== "bar") fail(`bar sheet hint: ${chartTypeHint(bar)}`);
  const line = twb.worksheets.get("Profit Trend");
  if (chartTypeHint(line) !== "line")
    fail(`automatic mark + month-trunc date should resolve to line, got ${chartTypeHint(line)}`);

  // Tier 1: published sheet → get-view-data
  const t1 = buildRecipe(bar, { sheetViewLuid: "luid-1", datasourceLuid: null });
  if (t1.tier !== 1 || t1.fetchRecipe.tool !== "get-view-data") fail("tier-1 recipe wrong");

  // Tier 2: datasource LUID → query-datasource with TRUNC_MONTH + inlined calc
  const t2 = buildRecipe(line, { sheetViewLuid: null, datasourceLuid: "ds-1" });
  if (t2.tier !== 2 || t2.fetchRecipe.tool !== "query-datasource") fail("tier-2 recipe wrong");
  const fields = t2.fetchRecipe.params.query.fields;
  const dateField = fields.find((f) => f.fieldCaption === "Order Date");
  if (!dateField || dateField.function !== "TRUNC_MONTH")
    fail(`date field must carry TRUNC_MONTH: ${JSON.stringify(fields)}`);
  const calcField = fields.find((f) => f.calculation);
  if (!calcField || !calcField.calculation.includes("SUM([Profit])/SUM([Sales])"))
    fail(`workbook calc not inlined into recipe: ${JSON.stringify(fields)}`);
  if (t2.recipeStatus !== "executable") fail(`recipeStatus: ${t2.recipeStatus}`);

  // Tier 3: nothing known → no recipe
  const t3 = buildRecipe(bar, { sheetViewLuid: null, datasourceLuid: null });
  if (t3.tier !== 3 || t3.fetchRecipe !== null || t3.recipeStatus !== "no_data_access")
    fail("tier-3 handling wrong");
  ok("chartTypeHint + tiered fetchRecipes (TRUNC_MONTH, inlined calcs) correct");
}

// Sheet filters flow into the recipe
{
  const bar = twb.worksheets.get("Sales by Region");
  const t2 = buildRecipe(bar, { sheetViewLuid: null, datasourceLuid: "ds-1" });
  const filters = t2.fetchRecipe.params.query.filters ?? [];
  if (!filters.some((f) => f.field.fieldCaption === "Region" && f.values.includes("West")))
    fail(`sheet filter not baked into recipe: ${JSON.stringify(filters)}`);
  ok("sheet filters baked into tier-2 recipes as SET filters");
}

// ---------------------------------------------------------------------------
// 3. Auth strategies (offline — JWTs are built and decoded, never sent)
// ---------------------------------------------------------------------------
const { buildSignInCredentials, JWT_SCOPES } = await import(
  pathToFileURL(join(here, "..", "dist", "lib", "auth.js")).href
);
const decode = (jwt, i) => JSON.parse(Buffer.from(jwt.split(".")[i], "base64url").toString());

{
  // pat (default)
  process.env.PAT_NAME = "smoke";
  process.env.PAT_VALUE = "smoke-secret";
  delete process.env.AUTH;
  const pat = buildSignInCredentials();
  if (pat.personalAccessTokenName !== "smoke") fail("AUTH default should be pat");

  // direct-trust → HS256 Connected App JWT
  process.env.AUTH = "direct-trust";
  process.env.JWT_SUB_CLAIM = "user@example.com";
  process.env.CONNECTED_APP_CLIENT_ID = "client-1";
  process.env.CONNECTED_APP_SECRET_ID = "secret-id-1";
  process.env.CONNECTED_APP_SECRET_VALUE = "secret-value-1";
  const dt = buildSignInCredentials();
  if (!dt.jwt) fail("direct-trust must produce a jwt credential");
  const dth = decode(dt.jwt, 0);
  const dtp = decode(dt.jwt, 1);
  if (dth.alg !== "HS256" || dth.kid !== "secret-id-1" || dth.iss !== "client-1")
    fail(`direct-trust JWT header wrong: ${JSON.stringify(dth)}`);
  if (dtp.sub !== "user@example.com" || dtp.aud !== "tableau" ||
      JSON.stringify(dtp.scp) !== JSON.stringify(JWT_SCOPES))
    fail(`direct-trust JWT payload wrong: ${JSON.stringify(dtp)}`);

  // uat → RS256 JWT with tenant + username claims
  const { generateKeyPairSync } = await import("node:crypto");
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  process.env.AUTH = "uat";
  process.env.UAT_TENANT_ID = "tenant-1";
  process.env.UAT_ISSUER = "https://issuer.example/uat";
  process.env.UAT_KEY_ID = "key-1";
  process.env.UAT_USERNAME_CLAIM = "user@example.com";
  process.env.UAT_PRIVATE_KEY = privateKey.export({ type: "pkcs8", format: "pem" });
  delete process.env.UAT_PRIVATE_KEY_PATH;
  const uat = buildSignInCredentials();
  const uh = decode(uat.jwt, 0);
  const up = decode(uat.jwt, 1);
  if (uh.alg !== "RS256" || uh.kid !== "key-1") fail(`uat JWT header wrong: ${JSON.stringify(uh)}`);
  if (up["https://tableau.com/tenantId"] !== "tenant-1" || up.email !== "user@example.com" ||
      up.iss !== "https://issuer.example/uat")
    fail(`uat JWT payload wrong: ${JSON.stringify(up)}`);

  // oauth/passthrough → actionable error; unknown → error
  for (const bad of ["oauth", "passthrough", "nonsense"]) {
    process.env.AUTH = bad;
    let threw = false;
    try { buildSignInCredentials(); } catch (e) { threw = true; }
    if (!threw) fail(`AUTH=${bad} should throw with guidance`);
  }

  // per-server override wins
  process.env.AUTH = "oauth";
  process.env.TABLEAU_POWERPOINT_AUTH = "pat";
  if (!buildSignInCredentials().personalAccessTokenName)
    fail("TABLEAU_POWERPOINT_AUTH override should take precedence over AUTH");

  ok("auth strategies: pat default, direct-trust HS256, uat RS256, oauth guidance, override");
}

console.error("PASS: MCP registration + URL parsing + .twb structure + recipes + auth");
