# tableau-to-powerpoint — Setup & Publish Guide

This guide takes the scaffold from zero to a published Claude plugin that bundles
the official Tableau MCP server with your PowerPoint-export tools.

## What you have

A single repo that is simultaneously a **Claude plugin**, a **marketplace**, a
**skill**, and a **companion MCP server**:

```
tableau-to-powerpoint/
├── .claude-plugin/
│   ├── plugin.json          # the plugin manifest
│   └── marketplace.json     # lets this same repo be a marketplace
├── .mcp.json                # launches BOTH servers (official + companion)
├── skills/
│   └── tableau-to-powerpoint/
│       ├── SKILL.md         # the export workflow Claude follows
│       ├── references/      # chart mapping, recipe patching, troubleshooting, …
│       └── scripts/         # generate-pptx.js (PptxGenJS fallback generator)
├── server/                  # the companion MCP server (TypeScript)
│   ├── src/
│   │   ├── index.ts         # registers the tools, starts stdio server
│   │   ├── lib/             # tableauRest.ts, twb.ts, recipe.ts, viewUrl.ts
│   │   └── tools/           # resolveViewUrl.ts, getDashboardStructure.ts
│   ├── test/                # smoke.mjs + fixtures (offline, no live site needed)
│   ├── server.json          # manifest for the official MCP Registry
│   ├── package.json
│   └── tsconfig.json
├── README.md
└── LICENSE                  # Apache-2.0 (replace placeholder with full text)
```

The key design: **`.mcp.json` declares two servers.** The `tableau` one runs
`@tableau/mcp-server@latest` (never forked — you always get Tableau's newest
tools); the `tableau-powerpoint` one runs your companion package. Claude sees one
merged toolset.

## Step 0 — Naming

All placeholders are already set: npm scope `@wjsutton`, GitHub
`wjsutton/tableau-to-powerpoint`, author Will Sutton, and `LICENSE` carries the
full Apache-2.0 text. If you fork this repo, search-and-replace `wjsutton` and
`Will Sutton` with your own names.

## Step 1 — Build & test the server locally

```bash
cd server
npm install
npm run build
```

Then run the offline smoke test (no live Tableau site needed — it checks MCP
tool registration, URL parsing, .twb structure parsing, and recipe building
against a fixture workbook):

```bash
npm test
```

The server ships two tools — `resolve-view-url` and `get-dashboard-structure`
(see `server/README.md`). PowerPoint generation lives in the skill: verify a
generated deck contains native charts with

```bash
unzip -l <deck>.pptx | grep charts     # expect ppt/charts/chart1.xml
```

Add further tools by dropping a file in `server/src/tools/`, keeping the
one-tool-per-file + `registerXxx(server)` pattern, and registering it in
`server/src/index.ts`.

## Step 2 — Test the plugin in Claude (before publishing)

You can test the plugin with a local path while the npm package isn't published
yet. Temporarily point `.mcp.json`'s `tableau-powerpoint` entry at your local build:

```json
"tableau-powerpoint": {
  "command": "node",
  "args": ["${CLAUDE_PLUGIN_ROOT}/server/dist/index.js"],
  "env": { "SERVER": "...", "SITE_NAME": "...", "AUTH": "pat", "PAT_NAME": "...", "PAT_VALUE": "..." }
}
```

Then:

```bash
claude plugin validate .
claude --plugin-dir .        # loads skill + commands
```

> ⚠️ Known quirk: in some Claude Code versions `--plugin-dir` does **not** start
> bundled MCP servers — only a real `claude plugin install` does. If your tools
> don't appear, do a full install from a local marketplace to verify MCP loading.

Revert `.mcp.json` to the `npx ...@latest` form before publishing.

## Step 3 — Publish the companion server to npm

```bash
cd server
npm login
npm publish --access public     # required for first publish of a scoped package
```

Register your `@wjsutton` on npmjs.com first (free) so nobody squats it.
Bump `version` in `server/package.json` on every release.

## Step 4 — (Optional) list on the official MCP Registry

Maximises discovery for non-Claude MCP users; auto-propagates to PulseMCP/Glama.

```bash
cd server
npx @modelcontextprotocol/mcp-publisher init     # or: mcp-publisher
npx @modelcontextprotocol/mcp-publisher login    # GitHub OAuth for io.github.* namespace
npx @modelcontextprotocol/mcp-publisher publish
```

The `server.json` is already scaffolded; just confirm the version matches npm.
Do this once the server is stable (≥ 1.0.0).

## Step 5 — (Optional) ship an .mcpb bundle for one-click Claude Desktop install

```bash
cd server
npx @anthropic-ai/mcpb init
npx @anthropic-ai/mcpb pack
```

Attach the resulting `.mcpb` to a GitHub Release. This gives non-technical Claude
Desktop users a one-click install of the companion server.

## Step 6 — Publish the plugin (push to GitHub)

The repo already contains `.claude-plugin/marketplace.json`, so the repo *is* the
marketplace. Push it, then anyone installs with:

```text
/plugin marketplace add wjsutton/tableau-to-powerpoint
/plugin install tableau-to-powerpoint@tableau-to-powerpoint
```

Bump `version` in `.claude-plugin/plugin.json` on every release, or users keep the
cached copy.

## Step 7 — Share with the Tableau community

- **GitHub** — your home base. Enable Issues + Discussions for feedback.
- **DataDev** — join the Tableau Developer Program; post in the
  **`#tableau-ai-solutions`** Slack channel (the official Tableau MCP docs point
  people there).
- **Tableau MCP repo** — open a Discussion describing the PowerPoint-export use
  case; if either of your tools is generally useful, consider upstreaming it as a
  PR (you'll need to sign the Salesforce CLA).
- **Aggregators** — once on the MCP Registry, you'll appear on PulseMCP / Glama;
  optionally PR to `awesome-mcp-servers`.
- **Don't** target Tableau Exchange — it only lists JDBC connectors, dashboard/viz
  extensions, and Accelerators. There's no category for an MCP server or skill.

## Versioning cheatsheet

| Artifact                         | Where               | Bump when |
|----------------------------------|---------------------|-----------|
| Companion server                 | `server/package.json` | server code changes |
| Registry listing                 | `server/server.json`  | match server version |
| Plugin                           | `.claude-plugin/plugin.json` | skill OR `.mcp.json` changes |

Keep them independent but documented in your release notes.

## Maintenance model (why this stays low-effort)

- **No fork to maintain.** `@tableau/mcp-server@latest` means Tableau's upstream
  improvements arrive automatically; you never rebase.
- **Your surface area is small** — two tools + a skill. Upstream changes to
  Tableau's server can't break your build because you don't depend on its
  internals; you only depend on Claude routing data between the two servers.
- The only coupling is the **env var names** (`SERVER`, `SITE_NAME`, `AUTH` and
  the per-method credential vars); if Tableau renames those, update `.mcp.json`
  and `server/src/lib/auth.ts`.
