/**
 * Authentication strategies for the companion server's own Tableau REST calls.
 *
 * Mirrors the official @tableau/mcp-server's AUTH contract
 * (https://tableau.github.io/tableau-mcp/docs/configuration/mcp-config/authentication)
 * so one set of env vars configures both servers:
 *
 *   AUTH=pat (default)   — PAT_NAME + PAT_VALUE
 *   AUTH=direct-trust    — Connected App (Direct Trust): JWT_SUB_CLAIM +
 *                          CONNECTED_APP_CLIENT_ID / _SECRET_ID / _SECRET_VALUE
 *                          (+ optional JWT_ADDITIONAL_PAYLOAD). HS256 JWT.
 *   AUTH=uat             — Unified Access Tokens (Tableau Cloud, Dec 2025+):
 *                          UAT_TENANT_ID + UAT_ISSUER + UAT_PRIVATE_KEY or
 *                          UAT_PRIVATE_KEY_PATH (+ UAT_KEY_ID,
 *                          UAT_USERNAME_CLAIM_NAME/UAT_USERNAME_CLAIM,
 *                          JWT_ADDITIONAL_PAYLOAD). RS256 JWT.
 *   AUTH=oauth | passthrough — not applicable to this stdio companion server;
 *                          we fail with guidance (see error text below).
 *
 * All JWT signing uses node:crypto — no extra dependencies.
 */

import { createHmac, createPrivateKey, createSign, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { ConfigError, MISSING_CONFIG_MESSAGE, resolveValue } from "./config.js";

/**
 * JWT scopes covering everything this server calls: REST content reads
 * (views/workbooks queries) and workbook download (for .twb parsing).
 */
export const JWT_SCOPES = ["tableau:content:read", "tableau:workbooks:download"];

function env(name: string): string | undefined {
  const v = process.env[name];
  return v && v.trim().length > 0 ? v.trim() : undefined;
}

function requireEnv(name: string, context: string): string {
  const v = env(name);
  if (!v) throw new Error(`Missing env var ${name} (required when ${context}).`);
  return v;
}

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

function additionalPayload(): Record<string, unknown> {
  const raw = env("JWT_ADDITIONAL_PAYLOAD");
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    throw new Error("JWT_ADDITIONAL_PAYLOAD is not valid JSON.");
  }
}

/** Build and HS256-sign a Tableau Connected App (Direct Trust) JWT. */
export function buildDirectTrustJwt(): string {
  const clientId = requireEnv("CONNECTED_APP_CLIENT_ID", "AUTH=direct-trust");
  const secretId = requireEnv("CONNECTED_APP_SECRET_ID", "AUTH=direct-trust");
  const secretValue = requireEnv("CONNECTED_APP_SECRET_VALUE", "AUTH=direct-trust");
  const sub = requireEnv("JWT_SUB_CLAIM", "AUTH=direct-trust");

  const header = { alg: "HS256", typ: "JWT", kid: secretId, iss: clientId };
  const payload = {
    iss: clientId,
    exp: Math.floor(Date.now() / 1000) + 5 * 60, // Tableau max is 10 min
    jti: randomUUID(),
    aud: "tableau",
    sub,
    scp: JWT_SCOPES,
    ...additionalPayload(),
  };
  const signingInput = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
  const signature = createHmac("sha256", secretValue).update(signingInput).digest("base64url");
  return `${signingInput}.${signature}`;
}

/** Build and RS256-sign a Tableau Unified Access Token (UAT) JWT. */
export function buildUatJwt(): string {
  const tenantId = requireEnv("UAT_TENANT_ID", "AUTH=uat");
  const issuer = requireEnv("UAT_ISSUER", "AUTH=uat");

  const keyInline = env("UAT_PRIVATE_KEY");
  const keyPath = env("UAT_PRIVATE_KEY_PATH");
  if (Boolean(keyInline) === Boolean(keyPath)) {
    throw new Error(
      "AUTH=uat requires exactly one of UAT_PRIVATE_KEY or UAT_PRIVATE_KEY_PATH.",
    );
  }
  // Inline keys are often provided with literal "\n" escapes — normalise them.
  const pem = (keyInline ?? readFileSync(keyPath!, "utf8")).replace(/\\n/g, "\n");

  const usernameClaimName = env("UAT_USERNAME_CLAIM_NAME") ?? "email";
  const usernameClaim = env("UAT_USERNAME_CLAIM") ?? env("JWT_SUB_CLAIM");
  if (!usernameClaim) {
    throw new Error(
      "AUTH=uat requires UAT_USERNAME_CLAIM (or JWT_SUB_CLAIM as a fallback) — the Tableau username.",
    );
  }

  const keyId = env("UAT_KEY_ID");
  const header: Record<string, unknown> = { alg: "RS256", typ: "JWT" };
  if (keyId) header.kid = keyId;

  const payload: Record<string, unknown> = {
    iss: issuer,
    exp: Math.floor(Date.now() / 1000) + 5 * 60,
    jti: randomUUID(),
    aud: "tableau",
    "https://tableau.com/tenantId": tenantId,
    [usernameClaimName]: usernameClaim,
    scp: JWT_SCOPES,
    ...additionalPayload(),
  };

  const signingInput = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
  const signature = createSign("RSA-SHA256")
    .update(signingInput)
    .sign(createPrivateKey(pem), "base64url");
  return `${signingInput}.${signature}`;
}

export type SignInCredentials =
  | { personalAccessTokenName: string; personalAccessTokenSecret: string }
  | { jwt: string };

/**
 * Build the `credentials` body for POST /auth/signin according to AUTH.
 * The site is added by the caller.
 */
export function buildSignInCredentials(): SignInCredentials {
  // TABLEAU_POWERPOINT_AUTH lets this server use a different method than the
  // official server (e.g. official on oauth, companion on direct-trust).
  const auth = (env("TABLEAU_POWERPOINT_AUTH") ?? env("AUTH") ?? "pat").toLowerCase();

  switch (auth) {
    case "pat": {
      // PAT credentials resolve through the userConfig/env fallback chain
      // (see config.ts); missing values get the user-directed configure hint.
      const patName = resolveValue("PAT_NAME");
      const patValue = resolveValue("PAT_VALUE");
      if (!patName || !patValue) throw new ConfigError(MISSING_CONFIG_MESSAGE);
      return {
        personalAccessTokenName: patName,
        personalAccessTokenSecret: patValue,
      };
    }
    case "direct-trust":
      return { jwt: buildDirectTrustJwt() };
    case "uat":
      return { jwt: buildUatJwt() };
    case "oauth":
    case "passthrough":
      throw new Error(
        `AUTH=${auth} applies to the official Tableau MCP server's HTTP/hosted deployments and ` +
          `cannot drive this local stdio companion server, which needs non-interactive machine ` +
          `credentials for its own REST calls. Keep AUTH=${auth} for the "tableau" server if you ` +
          `use it, and give this server its own method via TABLEAU_POWERPOINT_AUTH: "pat", ` +
          `"direct-trust" (Connected App — the usual choice when PATs are disabled), or "uat".`,
      );
    default:
      throw new Error(
        `Unknown AUTH value "${auth}". Supported here: pat (default), direct-trust, uat.`,
      );
  }
}
