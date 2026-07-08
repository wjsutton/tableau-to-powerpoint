#!/usr/bin/env node
/**
 * Companion MCP server: adds Tableau-side helper tools that sit alongside the
 * official @tableau/mcp-server. This server does NOT fork or wrap Tableau's
 * server — it runs as a second MCP server in the same Claude plugin.
 *
 * Division of labour:
 *   - This server RESOLVES a pasted view URL (resolve-view-url) and EXTRACTS a
 *     dashboard's full structure with per-sheet fetch recipes
 *     (get-dashboard-structure), making its own authenticated Tableau REST
 *     calls with the same PAT env vars the official server uses.
 *   - The official Tableau server FETCHES the data (get-view-data,
 *     query-datasource, get-view-image, ...).
 *   - The bundled skill DRAWS the PowerPoint (python-pptx / PptxGenJS scripts)
 *     with native, editable chart objects.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { registerResolveViewUrl } from "./tools/resolveViewUrl.js";
import { registerGetDashboardStructure } from "./tools/getDashboardStructure.js";
import { registerTestConnection } from "./tools/testConnection.js";

const server = new McpServer({
  name: "tableau-powerpoint-tools",
  version: "0.3.0",
});

// Register each tool. Add new tools by creating a file in ./tools and
// registering it here — same one-tool-per-file pattern the official server uses.
registerResolveViewUrl(server);
registerGetDashboardStructure(server);
registerTestConnection(server);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  // Never write to stdout — stdio transport owns it. Log to stderr only.
  console.error("[tableau-powerpoint-tools] MCP server running on stdio");
}

main().catch((err) => {
  console.error("[tableau-powerpoint-tools] fatal:", err);
  process.exit(1);
});
