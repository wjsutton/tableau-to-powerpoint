# tableau-to-powerpoint — setup diagnosis & checklist

*Session diagnosis, 2026-07-07.*

## What was found

| Component | Status | Why |
|---|---|---|
| Plugin (skill + `.mcp.json`) | ✅ installed, skill loads | — |
| Companion server `tableau-powerpoint` | ✅ connected | Authenticates lazily — connects even without credentials |
| Official server `tableau` | ❌ not connected | `@tableau/mcp-server` validates `SERVER`/PAT at **startup** and exits if missing/invalid |
| `TABLEAU_*` env vars | ❌ not reaching the servers | Repo `.claude/settings.json` still has placeholder values; project-level settings don't apply to an installed plugin anyway |
| Old standalone `tableau-to-pptx` skill | ⚠️ still installed | Same triggers as the plugin skill — causes wrong-skill / wrong-server confusion |

The symptom "Claude picks another MCP server that isn't connected" is the direct
result of the official `tableau` server failing to start: the skill tells Claude
to call `get-view-data` / `query-datasource` / `get-view-image`, those tools
don't exist, and Claude falls back to anything else Tableau-shaped.

Nothing in the plugin uses the Anthropic API — both servers only call the
Tableau REST/VizQL APIs, and the deck is generated locally (python-pptx or
PptxGenJS). Suggestions to use other connectors are fallback noise from the
missing server.

## Confirmed by live probe (2026-07-07)

Calling the companion server inside a Cowork session with credentials present in
`~/.claude/settings.json` returned: **"Missing env var SITE_NAME"**. Conclusion:
**Cowork does not apply the `env` block from `~/.claude/settings.json` when
spawning plugin MCP servers.** That block works for Claude Code CLI, but not
Cowork. (Update README — "identical across CLI, desktop app, and Cowork" is wrong.)

## Fix checklist

1. **Windows: set user-level environment variables** — GUI apps inherit these
   (unlike macOS). In a regular terminal:

   ```
   setx TABLEAU_SERVER "https://your-pod.online.tableau.com"
   setx TABLEAU_SITE_NAME "yourSiteContentUrl"
   setx TABLEAU_PAT_NAME "my-pat"
   setx TABLEAU_PAT_VALUE "..."
   ```

   - `TABLEAU_SERVER`: bare `https://` URL, no `/#/site/...` path
   - `TABLEAU_SITE_NAME`: the segment after `/site/` in the browser URL; empty for a Server **Default** site
   - PATs expire after ~15 days of inactivity and hold one session at a time
   - Keep the `env` block in `~/.claude/settings.json` too — it covers Claude Code CLI runs.

2. **Fully quit the Claude desktop app** (system tray included) and relaunch —
   `setx` only affects newly started processes, and MCP servers snapshot the
   environment at spawn.

3. **Remove the old standalone skill** `tableau-to-pptx` (Settings → Capabilities)
   so only the plugin's `tableau-to-powerpoint` skill triggers.

4. **Verify**: both servers should show connected (`/mcp` in Claude Code), and
   "list views on my Tableau site" should work. A later `401` = expired PAT.

## Other requirements

- **Node.js/npx** on PATH — both servers are spawned via `npx -y`.
- **One of**: `pip install python-pptx` (preferred) or `npm install pptxgenjs` — for deck generation.
- Optional: `TABLEAU_PPTX_OUTPUT_DIR` to control where decks land (default `<home>/tableau-to-powerpoint`).

## Notes on files in this repo

- `.claude/settings.json` — tracked placeholder for *testing from a clone*. If you
  fill it in, run `git update-index --skip-worktree .claude/settings.json` or use
  `.claude/settings.local.json` instead.
- `.claude/settings.local.json` → `disabledMcpjsonServers: ["tableau", "tableau-powerpoint"]`
  disables the *project-level* copies so the installed plugin's servers are the only
  ones running. Correct for installed-plugin testing — but if the plugin is ever
  uninstalled, this leaves the repo with no Tableau servers at all.
