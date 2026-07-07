# Changelog

## 0.3.0 (2026-07-07)

### Plugin
- **Restricted the official Tableau server's tool surface.** `.mcp.json` now
  sets `INCLUDE_TOOLS` on the `tableau` server so it exposes only the seven
  tools the PowerPoint workflow uses: `search-content`, `list-views`,
  `list-datasources`, `get-datasource-metadata`, `query-datasource`,
  `get-view-data`, `get-view-image`. Admin, Pulse, and destructive tools
  (e.g. `delete-datasource`) are no longer exposed to the model.

### Credentials placeholder
- **`.claude/settings.json` now ships in the repo** with dummy values — clone,
  paste in your `TABLEAU_*` values, launch `claude` in the repo root, and both
  servers start (the root `.mcp.json` doubles as a project-scoped MCP config).
  `.gitignore` narrowed from `.claude/` to `.claude/*` + `!.claude/settings.json`
  so personal files (`settings.local.json`) stay private.
- Removed `example_output.pptx` from the working tree (already untracked).

### Docs
- README: new **"Where to set the variables"** section — user-level
  `~/.claude/settings.json` for installed-plugin use, the shipped project-level
  placeholder for repo testing, a don't-commit-your-PAT warning
  (`git update-index --skip-worktree`), OS-level alternatives and their
  caveats, value gotchas (bare server URL, site content-URL vs display name,
  empty for Default site), restart requirement, and how to verify/diagnose a 401.
- README: new **"Tool surface"** section documenting the `INCLUDE_TOOLS`
  restriction and how to lift it.
- README: new **"Test end-to-end from this repo"** section (project-scoped
  servers vs installed-plugin testing).

## 0.2.0 — vs. the scaffold (2026-07-06)

Resolves PRD Open Questions Q1–Q3 and replaces the scaffold's example tools
with the real toolset.

### Decisions (from Q&A)
- **Q1 — real tools:** `resolve-view-url` + `get-dashboard-structure`, both
  **self-fetching** (own authenticated Tableau REST calls via the shared PAT
  env vars). The companion MCP server ships *only* these two tools.
- **PowerPoint creation moved out of the MCP server into the skill.** The
  skill generates decks locally with python-pptx (primary) or the bundled
  `scripts/generate-pptx.js` (PptxGenJS). Native charts (`ppt/charts/*.xml`)
  verified either way.
- **Q2 — editing an existing .pptx: IN scope for v1**, delivered as a
  skill-side python-pptx path (template injection via `chart.replace_data`),
  not an MCP tool. No Python dependency added to the server.
- **Q3 — naming:** npm scope `@wjsutton`, GitHub `wjsutton/tableau-to-powerpoint`,
  author Will Sutton. All placeholders replaced.

### Server (`server/`, `@wjsutton/tableau-powerpoint-tools` 0.1.0 → 0.2.0)
- **Multi-auth:** mirrors the official server's `AUTH` contract. `pat`
  (default), `direct-trust` (Connected App HS256 JWT) and `uat` (Unified
  Access Token RS256 JWT, Tableau Cloud Dec 2025+) are implemented natively in
  `lib/auth.ts` via `node:crypto` (no new dependencies); JWTs carry only
  `tableau:content:read` + `tableau:workbooks:download` scopes.
  `TABLEAU_POWERPOINT_AUTH` overrides `AUTH` for this server only;
  `oauth`/`passthrough` fail with guidance (they are HTTP-deployment methods).
  The shipped `.mcp.json` stays PAT-first for simplicity; the README's
  Authentication section documents a drop-in env block per method.
- **Removed** example/pptx tools and libs: `create_pptx_from_data`,
  `add_chart_slide`, `add_layout_slide`, `get_dashboard_layout`,
  `lib/output.ts`, `lib/deckStore.ts`, `lib/dashboardLayout.ts`; dropped the
  `pptxgenjs` dependency.
- **Added** `tools/resolveViewUrl.ts` — URL → LUIDs. Handles all three
  Cloud/Server URL shapes, extracts `filter-<Field>=value` params, resolves
  via `viewUrlName:eq:` with `contentUrl:eq:` and capped-unfiltered-scan
  fallbacks (`filterStrategy` reported), disambiguates by workbook, returns
  `match`/`ambiguous` + `recommendedNextCall`.
- **Added** `tools/getDashboardStructure.ts` — view LUID → full structure:
  sheets (worksheet + text zones) with raw `zone` and normalised
  `zoneFraction` (+ `canvas.zoneUnits` pixels vs per-100000 detection),
  fields with shelves/aggregations, sheet + dashboard filters, upstream
  datasource LUIDs, `markType` + server-resolved `chartTypeHint`, tier
  (1/2/3) and per-sheet `fetchRecipe` for `get-view-data` /
  `query-datasource` with `recipeStatus`. Workbook calculated fields are
  recursively inlined as VDS ad-hoc calculations. Date-truncation
  aggregations are emitted with the matching `TRUNC_*`/date-part function.
  Errors carry `fallback` hints.
- **Extended** `lib/tableauRest.ts`: session caching, filtered/paginated view
  queries, workbook views + connections lookups, and `.twbx` handling (the
  scaffold errored on packaged workbooks; now a dependency-free zip reader
  extracts the `.twb`).
- **Added** `lib/twb.ts` (workbook XML parsing via `fast-xml-parser` — new
  runtime dependency, pure JS), `lib/recipe.ts`, `lib/viewUrl.ts`.
- **Replaced** the smoke test: MCP registration check + offline parser/recipe
  assertions against `test/fixtures/sample.twb` (no live site needed);
  wired up as `npm test`.

### Skill (`skills/tableau-to-powerpoint/`)
- Replaced the scaffold's 3-file skill with the production workflow: Fast
  Path + conversational walkthrough, batch mode, view classification,
  recipe patching, dashboard scaffold, template injection/style-guide modes,
  strong titles, Tableau palettes, slide types, python-pptx + PptxGenJS
  patterns, and `scripts/generate-pptx.js`.
- Renamed references to match the PRD contract: `chart-mapping.md`,
  `troubleshooting.md` (now also covers auth, empty data, edit-existing,
  unsupported viz).
- Added division-of-labour and when-NOT-to-use sections (FR9/FR11).
- `generate-pptx.js` now applies the plugin's output-path rule: absolute
  path → `$TABLEAU_PPTX_OUTPUT_DIR` → `<home>/tableau-to-powerpoint`
  (dir created, never the OS temp dir).

### Plugin / repo
- **Security:** removed a hard-coded PAT from `.mcp.json`; both servers now
  use `${TABLEAU_*}` env interpolation (FR13/NFR5). **Revoke the old PAT.**
- `.mcp.json` launches the companion server via
  `npx -y @wjsutton/tableau-powerpoint-tools@latest` (PRD §5); the local-dev
  `node ${CLAUDE_PLUGIN_ROOT}/server/dist/index.js` variant is documented in
  SETUP.md.
- `plugin.json` and `server.json` bumped to 0.2.0 in lockstep with
  `server/package.json` (NFR4).
- README, SETUP and server README rewritten for the new architecture; added
  `.claude/` to `.gitignore`.

### Deviations from the PRD (called out)
- **§7.2 / AC2:** the PRD lists `create_pptx_from_data` / `add_chart_slide`
  as the v1 tool contracts. Per Q1, the two real tools are Tableau-side
  fetch tools and .pptx creation moved to the skill. AC2 is met in spirit:
  the skill's generators produce archives containing `ppt/charts/chart1.xml`
  (verified via `unzip -l`), but no MCP *tool* writes the file.
- **FR4** (output-path resolution) now applies to the skill's generator
  scripts rather than server tools, implemented in `generate-pptx.js` and
  documented for the python-pptx path.
- **N3 (v1 non-goal)** overridden by Q2 answer: editing an existing `.pptx`
  is in scope via the skill's python-pptx path.
- `fast-xml-parser` added as a server dependency (the scaffold was
  dependency-free beyond the SDK): hand-rolled regex parsing is not robust
  against the deeply nested `.twb` element tree.
