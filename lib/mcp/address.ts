import { ACCESS_SCOPES, MCP_PATH } from "./access";

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

const hostOf = (headers: Headers) => (headers.get("x-forwarded-host") ?? headers.get("host") ?? "").toLowerCase();

function hostname(host: string) {
  try { return new URL(`http://${host}`).hostname; } catch { return ""; }
}

export const isLoopback = (name: string) => LOOPBACK.has(name);
const isOwnDevice = (name: string) => name.endsWith(".ts.net");
export const isOwn = (name: string) => isLoopback(name) || isOwnDevice(name);

export function serverOrigin(headers: Headers): string | null {
  const host = hostOf(headers), name = hostname(host);
  if (!isOwn(hostname(headers.get("host") ?? ""))) return null;
  if (isLoopback(name)) return `http://${host}`;
  return isOwnDevice(name) ? `https://${host}` : null;
}

export const resourceUrl = (origin: string) => `${origin}${MCP_PATH}`;
export const resourceMetadataUrl = (origin: string) => `${origin}/.well-known/oauth-protected-resource${MCP_PATH}`;

export function sameResource(asked: string, resource: string) {
  try { return new URL(asked).href.replace(/\/$/, "") === resource; } catch { return false; }
}

export function trustedOrigin(headers: Headers, options: { sameOriginOnly?: boolean } = {}): string | null {
  const own = serverOrigin(headers);
  if (!own) return null;
  const origin = headers.get("origin");
  if (options.sameOriginOnly) return origin === own ? own : null;
  if (origin === null || origin === own) return own;
  try { return isLoopback(new URL(origin).hostname) ? own : null; } catch { return null; }
}

export function resourceMetadata(origin: string) {
  return { resource: resourceUrl(origin), authorization_servers: [origin], scopes_supported: ACCESS_SCOPES, bearer_methods_supported: ["header"], resource_name: "Moneo" };
}

export function authorizationServerMetadata(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/mcp/authorize`,
    token_endpoint: `${origin}${MCP_PATH}/token`,
    registration_endpoint: `${origin}${MCP_PATH}/register`,
    revocation_endpoint: `${origin}${MCP_PATH}/revoke`,
    scopes_supported: ACCESS_SCOPES,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  };
}
