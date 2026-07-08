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
both servers install from npm at launch (pinned to their current major, so you
get Tableau's updates without surprise breaking changes), with the companion
tools layered on top.

## How it works

```
┌────────────────────────── Claude plugin: tableau-to-powerpoint ──────────────────────────┐
│                                                                                          │
│  MCP server "tableau-powerpoint"      MCP server "tableau"       skill: tableau-to-powerpoint │
│  @wjsutton/tableau-powerpoint-tools   @tableau/mcp-server@^2   (workflow + pptx scripts)  │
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

## Install

### Prerequisites

- **Node.js 18+** on your PATH — both MCP servers run via `npx`.
- **A Tableau Personal Access Token** — create one in Tableau under
  *My Account Settings > Personal Access Tokens*. Copy the secret when it's
  shown; it appears only once.
- **VizQL Data Service + Metadata API enabled** on your Tableau site (needed
  for `query-datasource`; a site admin can check this in site settings).
- For deck generation, either `pip install python-pptx` (preferred) or
  `npm install pptxgenjs`.

### Claude Code

```text
/plugin marketplace add wjsutton/tableau-to-powerpoint
/plugin install tableau-to-powerpoint@tableau-to-powerpoint
```

Enabling the plugin opens a **configuration dialog** — fill in the four fields
and you're done. No environment variables, no file editing, no restart beyond
the install itself:

| Field | What to enter |
|---|---|
| Tableau Server URL | The bare server address, e.g. `https://your-pod.online.tableau.com` — no `/#/site/...` path, no trailing slash |
| Site name | The segment after `/site/` in your browser's address bar. **Leave blank** for a Tableau Server *Default* site |
| Personal access token name | The name you gave the PAT |
| Personal access token value | The secret shown once at creation (input is masked) |

To verify, ask Claude to *"test my Tableau connection"* — the companion
server's `test-connection` tool signs in and reports the server version and
authenticated user, or tells you exactly what to fix.

### Cowork / Claude desktop

Install the plugin via **Settings > Capabilities**, then fill in the same
configuration dialog when prompted.

### Changing values later (e.g. a renewed PAT)

PATs expire after ~15 days of inactivity. When that happens, create a new
token in Tableau, then open `/plugin` → *tableau-to-powerpoint* → *Configure*
and paste the new value. Run `/reload-plugins` (or restart Claude Code) so the
MCP servers pick up the change, then ask Claude to *"test my Tableau
connection"*.

> **Version note:** the configuration dialog needs a Claude Code version with
> plugin `userConfig` support (verified working on 2.1.202; the exact minimum
> is not documented). If no dialog appears on install, run `claude update`.

**Where values are stored:** the PAT secret goes to your OS keychain (or
`~/.claude/.credentials.json` where no keychain exists) — never to
`settings.json` or any plaintext plugin file. The three non-sensitive fields
live under `pluginConfigs` in `settings.json`.

Optional: set the `TABLEAU_PPTX_OUTPUT_DIR` environment variable to control
where decks are saved (default `<home>/tableau-to-powerpoint`).

Not using PATs? See [Authentication](#authentication) below — both servers
also support Connected Apps (Direct Trust) and Unified Access Tokens via
environment variables.

### Where credentials must live, per client (env-var setups)

**Short answer: use the configuration dialog above.** It is the only method
that works on every client for **both** MCP servers. Environment variables
still work, but *where* they take effect differs by client — this was a real
stumbling block, so the table below records what was actually verified
(2026-07-07, plugin ≥ 0.3.0):

| Client | `env` block in `~/.claude/settings.json` | OS-level env vars (`setx` / System Properties) | Configuration dialog |
|---|---|---|---|
| **Claude Code CLI** | ✅ works (restart the CLI after changing) | ✅ works | ✅ |
| **Desktop app / Cowork (Windows)** | ❌ not applied to plugin MCP servers (confirmed by live probe) | ⚠️ partial — see below | ✅ **recommended** |
| **Desktop app (macOS)** | ❌ same as above | ❌ shell-profile `export`s never reach GUI apps | ✅ **recommended** |

The four variables, when you do use them:

| Variable | Example | Gotchas |
|---|---|---|
| `TABLEAU_SERVER` | `https://your-pod.online.tableau.com` | Bare URL — no `/#/site/...` path, no trailing slash |
| `TABLEAU_SITE_NAME` | `yourSiteContentUrl` | The segment after `/site/` in the browser URL; **empty** for a Server *Default* site |
| `TABLEAU_PAT_NAME` | `my-pat` | |
| `TABLEAU_PAT_VALUE` | `••••••••` | PATs expire after ~15 days of inactivity |

**Why "partial" on the Windows desktop app:** the desktop/Cowork plugin runner
does not expand the `${TABLEAU_*}` references inside a plugin's MCP config
(verified live — the server received the literal `${TABLEAU_SERVER}` string).
The **companion** server (≥ 0.3.0) survives this: it detects the unexpanded
placeholder and reads `TABLEAU_*` directly from its process environment, so
OS-level vars + a **full app restart** (quit from the system tray too) get
`resolve-view-url` / `get-dashboard-structure` / `test-connection` working.
The **official `@tableau/mcp-server` does not** have that fallback — with
env-vars-only on desktop/Cowork it will not start, and data fetching breaks.
The dialog is the fix, not more env vars.

On the **CLI**, expansion is documented and works — but note that if a
referenced variable is unset (no `:-` default), Claude Code refuses to parse
the config and the server won't start at all; that is what a silently
"missing" tableau server usually means.

**Precedence** when both the dialog and env vars are set (companion server,
first non-empty wins): explicit `SERVER`/`SITE_NAME`/`PAT_NAME`/`PAT_VALUE` →
`TABLEAU_*` → the dialog's `CLAUDE_PLUGIN_OPTION_TABLEAU_*` export. An empty
value falls through, except *Site name*, where empty is meaningful (Default
site).

**Verify after any change:** restart the client fully, then ask Claude to
*"test my Tableau connection"* — the reply names exactly which value is wrong
(server URL, site name, or an expired PAT).

### Tool surface

The bundled config sets `INCLUDE_TOOLS` on the official server so it exposes
only what the PowerPoint workflow needs — content discovery
(`search-content`, `list-views`, `list-datasources`), data
(`get-datasource-metadata`, `query-datasource`, `get-view-data`) and the image
fallback for maps/complex viz (`get-view-image`). Admin, Pulse, and destructive
tools (e.g. `delete-datasource`) are never exposed. Want the full toolset?
Remove the `INCLUDE_TOOLS` line from `.mcp.json`.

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
This is what the plugin's configuration dialog collects — install the plugin
and fill in the dialog (see [Install](#install)); no env vars needed.
For non-plugin MCP clients, the equivalent explicit block:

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
      "args": ["-y", "@tableau/mcp-server@^2"],
      "env": { "SERVER": "...", "SITE_NAME": "...", "AUTH": "pat", "PAT_NAME": "...", "PAT_VALUE": "..." }
    },
    "tableau-powerpoint": {
      "command": "npx",
      "args": ["-y", "@wjsutton/tableau-powerpoint-tools@^0.3.0"],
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

### Test end-to-end from this repo

The full flow (both servers + dialog) is best tested through the plugin path:
add the repo as a local marketplace and install from it —

```text
/plugin marketplace add <path-to-your-clone>
/plugin install tableau-to-powerpoint@tableau-to-powerpoint
```

— then fill in the configuration dialog and ask Claude to *"test my Tableau
connection"*, followed by exporting a view, e.g.
*"turn https://your-server/#/site/YourSite/views/Wb/View into a deck"*.

The repo root's `.mcp.json` also doubles as a project-scoped MCP config, which
exercises the **companion server only** without installing the plugin: put
`TABLEAU_*` values in an `env` block in `.claude/settings.local.json`
(gitignored) and launch `claude` in the repo root. The companion server picks
them up via its env-var fallback chain; the official `tableau` server won't
start this way, because outside a plugin the `${user_config.*}` placeholders in
`.mcp.json` never expand — that's expected, use the plugin path for full-flow
testing.

Add a new tool by dropping a file in `server/src/tools/` and registering it in
`server/src/index.ts` (one-tool-per-file, mirroring the official server's layout).

## Publish

See `SETUP.md` for the full publish checklist (npm scope, GitHub release with an
`.mcpb` bundle, and the official MCP Registry).

## License

Apache-2.0 (matches the upstream Tableau MCP server). See `LICENSE`.
