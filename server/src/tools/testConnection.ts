import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { redactSecrets } from "../lib/config.js";
import { restGet, signIn } from "../lib/tableauRest.js";

export function registerTestConnection(server: McpServer) {
  server.registerTool(
    "test-connection",
    {
      title: "Test the Tableau connection",
      description:
        "Signs in to Tableau via the REST API with the configured credentials and reports the " +
        "result. Call this FIRST whenever any Tableau tool fails with an authentication, " +
        "configuration, or connection error — it isolates whether the problem is the server URL, " +
        "the site name, or the personal access token, and returns a message telling the user " +
        "exactly what to fix.\n\n" +
        "On success returns { ok: true, serverUrl, siteName, serverVersion, authenticatedUser } " +
        "(siteName \"\" means the Default site; serverVersion/authenticatedUser may be null when " +
        "the server does not expose them). On failure returns { ok: false, error } where `error` " +
        "is one of the classified cases: connection not configured, unreachable server (with the " +
        "URL tried), wrong site name (with the site tried), or an expired/revoked PAT — each with " +
        "the remediation the user should perform.",
      inputSchema: {},
    },
    async () => {
      try {
        // Bypass the session cache so a just-fixed configuration is retested.
        const session = await signIn(true);

        // Resolve the signed-in user's display name; fall back to the LUID.
        let authenticatedUser: string | null = session.userId;
        if (session.userId) {
          try {
            const body = await restGet(`users/${session.userId}`);
            authenticatedUser = body?.user?.name ?? session.userId;
          } catch {
            // users/<id> needs no special permission, but don't fail the whole
            // check over it — the sign-in itself already succeeded.
          }
        }

        const result = {
          ok: true,
          serverUrl: session.server,
          siteName: session.siteContentUrl,
          serverVersion: session.serverVersion,
          authenticatedUser,
          ...(session.configWarnings.length > 0 ? { warnings: session.configWarnings } : {}),
        };
        return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        const message = redactSecrets(err instanceof Error ? err.message : String(err));
        return {
          isError: true,
          content: [
            { type: "text" as const, text: JSON.stringify({ ok: false, error: message }, null, 2) },
          ],
        };
      }
    },
  );
}
