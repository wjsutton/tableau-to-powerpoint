# tableau-to-powerpoint

Turn Tableau dashboards and views into **native, editable PowerPoint charts** —
not screenshots — from inside Claude.

This repo is **three things in one**:

1. A **Claude plugin** (`.claude-plugin/`) that bundles the skill + both MCP servers.
2. A **Claude skill** (`skills/tableau-to-powerpoint/`) that teaches Claude the export
   workflow and generates the `.pptx` (python-pptx / PptxGenJS scripts, native charts).
3. A **companion MCP server** (`server/`) that adds two Tableau-side tools:
   `resolve-view-url` and `get-dashboard-structure`.

The plugin runs the **official Tableau MCP server** (`@tableau/mcp-server`) for
data access, *alongside* the companion server in this repo. Nothing is forked —
you always get Tableau's latest tools via `npx ...@latest`, with the companion
tools layered on top.

## How it works

```
┌────────────────────────── Claude plugin: tableau-to-powerpoint ──────────────────────────┐
│                                                                                          │
│  MCP server "tableau-powerpoint"      MCP server "tableau"       skill: tableau-to-powerpoint │
│  @wjsutton/tableau-powerpoint-tools   @tableau/mcp-server@latest (workflow + pptx scripts)│
│  resolve-view-url                     (official, unforked)                                │
│  get-dashboard-structure                                                                  │
│        │ resolve URL, plan sheets ───────► fetch data ───────► draw native, editable chart│
└──────────────────────────────────────────────────────────────────────────────────────────┘
```

1. **`tableau-powerpoint`** (this repo) resolves a pasted view URL to LUIDs
   (`resolve-view-url`) and extracts the dashboard's full structure — layout
   zones, fields, filters, chart-type hints, and a pre-built `fetchRecipe` per
   sheet (`get-dashboard-structure`). Both tools make their own authenticated
   Tableau REST calls with the same auth env vars.
2. **`tableau`** (official) executes those recipes: `get-view-data`,
   `query-datasource`, `get-view-image`, …
3. **The skill** shapes the results into series and generates the deck locally
   with **python-pptx** (or the bundled PptxGenJS script) — real Office chart
   objects (`ppt/charts/*.xml`) the recipient can edit, never screenshots.

Generation dependencies (either one is enough): `pip install python-pptx`
(preferred) or `npm install pptxgenjs` for `skills/tableau-to-powerpoint/scripts/generate-pptx.js`.

## Install (Claude)

```text
/plugin marketplace add wjsutton/tableau-to-powerpoint
/plugin install tableau-to-powerpoint@tableau-to-powerpoint
```

The plugin's `.mcp.json` ships configured for **PAT** authentication (the most
common case) — set these environment variables and you're done:

| Variable             | Example                                |
|----------------------|----------------------------------------|
| `TABLEAU_SERVER`     | `https://your-site.online.tableau.com` |
| `TABLEAU_SITE_NAME`  | `yourSiteName`                         |
| `TABLEAU_PAT_NAME`   | `my-pat`                               |
| `TABLEAU_PAT_VALUE`  | `••••••••`                             |

Not using PATs? See [Authentication](#authentication) below — both servers
support Connected Apps (Direct Trust) and Unified Access Tokens too.

Optional: `TABLEAU_PPTX_OUTPUT_DIR` to control where decks are saved
(default `<home>/tableau-to-powerpoint`).

## Authentication

Both servers follow the official Tableau MCP server's
[`AUTH` contract](https://tableau.github.io/tableau-mcp/docs/configuration/mcp-config/authentication):
the `AUTH` env var picks the method, and each method has its own small set of
variables. The companion server implements all three non-interactive methods
natively (JWT signing via `node:crypto`, no extra dependencies) and requests
only the scopes it needs (`tableau:content:read`, `tableau:workbooks:download`).

`SERVER` and `SITE_NAME` are always required. To use a method other than PAT,
put its `env` block below on **both** servers in your MCP config (for the
Claude plugin, edit `.mcp.json`; for other clients, your client's MCP config).

### PAT — Personal Access Token (default, shipped config)

You have a [Personal Access Token](https://help.tableau.com/current/server/en-us/security_personal_access_tokens.htm).
This is what the bundled `.mcp.json` uses — just set the `TABLEAU_*` variables
from the install table above. Equivalent explicit block:

```json
"env": {
  "SERVER": "https://your-site.online.tableau.com",
  "SITE_NAME": "yourSiteName",
  "AUTH": "pat",
  "PAT_NAME": "my-pat",
  "PAT_VALUE": "..."
}
```

Note: PATs expire after ~15 days of inactivity, and a PAT can only hold one
session at a time.

### Direct Trust — Connected App (no PAT needed)

PATs disabled on your site, or you want a service identity a site admin sets up
once? Create a [Direct Trust Connected App](https://help.tableau.com/current/online/en-us/connected_apps.htm#direct-trust)
and the servers sign short-lived JWTs themselves:

```json
"env": {
  "SERVER": "https://your-site.online.tableau.com",
  "SITE_NAME": "yourSiteName",
  "AUTH": "direct-trust",
  "JWT_SUB_CLAIM": "user@yourorg.com",
  "CONNECTED_APP_CLIENT_ID": "...",
  "CONNECTED_APP_SECRET_ID": "...",
  "CONNECTED_APP_SECRET_VALUE": "..."
}
```

`JWT_SUB_CLAIM` is the Tableau username the tools act as (must be licensed on
the site). Optional: `JWT_ADDITIONAL_PAYLOAD` — a JSON string of extra JWT
claims/user attributes.

### UAT — Unified Access Tokens (Tableau Cloud, Dec 2025+)

Your Cloud site uses a [Unified Access Token configuration](https://help.tableau.com/current/api/cloud-manager/en-us/docs/unified_access_tokens.html)
with your own issuer and RSA key pair:

```json
"env": {
  "SERVER": "https://your-pod.online.tableau.com",
  "SITE_NAME": "yourSiteName",
  "AUTH": "uat",
  "UAT_TENANT_ID": "...",
  "UAT_ISSUER": "https://your-issuer.example/uat",
  "UAT_USERNAME_CLAIM": "user@yourorg.com",
  "UAT_PRIVATE_KEY_PATH": "/absolute/path/to/private-key.pem"
}
```

Provide the key inline via `UAT_PRIVATE_KEY` **or** by file via
`UAT_PRIVATE_KEY_PATH` (not both). Optional: `UAT_KEY_ID` (required when your
UAT config defines a `jwks_uri`), `UAT_USERNAME_CLAIM_NAME` (defaults to
`email`), `JWT_ADDITIONAL_PAYLOAD`.

### OAuth / passthrough

These drive the official server's **HTTP/hosted** deployments (e.g.
`https://mcp.tableau.com`) with a per-user browser sign-in — they can't drive a
local stdio server that needs non-interactive machine credentials. The pattern
that works: point your MCP client at the hosted Tableau MCP URL for data, and
give the companion server one of the three methods above. The companion also
honours `TABLEAU_POWERPOINT_AUTH`, which overrides `AUTH` for it alone — handy
when the two servers need different methods.

## Install (any other MCP client)

The companion server is a normal npm package, so any MCP client can run it next
to the official Tableau server. Add both to your client's MCP config (Cursor:
`.cursor/mcp.json`; Windsurf: `~/.codeium/windsurf/mcp_config.json`; VS Code uses
a `"servers"` key). The example uses PAT — swap in a [Direct Trust or UAT env block](#authentication) if you don't use PATs:

```json
{
  "mcpServers": {
    "tableau": {
      "command": "npx",
      "args": ["-y", "@tableau/mcp-server@latest"],
      "env": { "SERVER": "...", "SITE_NAME": "...", "AUTH": "pat", "PAT_NAME": "...", "PAT_VALUE": "..." }
    },
    "tableau-powerpoint": {
      "command": "npx",
      "args": ["-y", "@wjsutton/tableau-powerpoint-tools@latest"],
      "env": { "SERVER": "...", "SITE_NAME": "...", "AUTH": "pat", "PAT_NAME": "...", "PAT_VALUE": "..." }
    }
  }
}
```

(Other MCP clients won't auto-load the skill — copy `skills/tableau-to-powerpoint/`
into the client's skills location, or just describe the workflow in your prompt.)

## Develop the companion server

```bash
cd server
npm install
npm run build      # compile TypeScript → dist/
npm test           # offline smoke test (registration, parsers, recipes, auth)
npm start          # run the server on stdio (for manual testing)
```

Add a new tool by dropping a file in `server/src/tools/` and registering it in
`server/src/index.ts` (one-tool-per-file, mirroring the official server's layout).

## Publish

See `SETUP.md` for the full publish checklist (npm scope, GitHub release with an
`.mcpb` bundle, and the official MCP Registry).

## License

Apache-2.0 (matches the upstream Tableau MCP server). See `LICENSE`.
