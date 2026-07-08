# Release & publish checklist

User-facing setup lives in [README.md](README.md). This file is the maintainer
checklist for shipping a release.

## 1 — Test

```bash
cd server
npm install
npm test                 # build + offline smoke test (no live site needed)
```

End-to-end: install from a local marketplace and fill in the configuration
dialog (README § Test end-to-end from this repo), export a view, then verify
the deck has native charts:

```bash
unzip -l <deck>.pptx | grep charts     # expect ppt/charts/chart1.xml
```

To test the *installed-plugin* path before publishing, point `.mcp.json`'s
`tableau-powerpoint` entry at the local build
(`"command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/server/dist/index.js"]`),
then `claude plugin validate .` and install from a local marketplace.
Revert to the pinned `npx -y @wjsutton/tableau-powerpoint-tools@^0.3.0` form
before publishing — and publish the npm version **first**, or the pin cannot
resolve.

> ⚠️ Known quirk: in some Claude Code versions `claude --plugin-dir .` does
> **not** start bundled MCP servers — only a real `claude plugin install`
> does. If the tools don't appear, install from a local marketplace.

## 2 — Version bumps

| Artifact         | Where                        | Bump when |
|------------------|------------------------------|-----------|
| Companion server | `server/package.json`        | server code changes |
| Registry listing | `server/server.json`         | match server version |
| Plugin           | `.claude-plugin/plugin.json` | skill OR `.mcp.json` changes — or users keep the cached copy |

Update `CHANGELOG.md`.

## 3 — Publish

- **Plugin** (skill / `.mcp.json` / docs changes): just push to GitHub — the
  repo is its own marketplace.
- **Server** (only when `server/src` changed):

  ```bash
  cd server
  npm publish --access public
  ```

- **Optional, once stable (≥ 1.0.0):** list on the official MCP Registry
  (`npx @modelcontextprotocol/mcp-publisher init|login|publish`; keep
  `server.json` version matching npm), and attach an `.mcpb` bundle
  (`npx @anthropic-ai/mcpb init && npx @anthropic-ai/mcpb pack`) to a GitHub
  Release for one-click Claude Desktop installs.

## Community

GitHub Issues/Discussions is home base. Announce in the DataDev
`#tableau-ai-solutions` Slack channel; open a Discussion on the upstream
`tableau/tableau-mcp` repo. Skip Tableau Exchange (no MCP/skill category).
Once on the MCP Registry you'll surface on PulseMCP/Glama automatically.
