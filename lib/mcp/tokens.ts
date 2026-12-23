import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { serviceDb } from "@/lib/service-db";
import { logError } from "@/lib/log";
import { accessScope, type Access, type TokenLifetime } from "./access";
import { sameResource } from "./address";

const ACCESS_SECONDS = 3600;
const REFRESH_MS = 60 * 86_400_000;
const CODE_MS = 60_000;
const REPEATED_REFRESH_GRACE_MS = 30_000;
const LAST_USED_STEP_MS = 60_000;

export type McpConnection = { id: string; name: string; access: Access; workspaceId: string; ownerId: string };
export type TokenAnswer = { access_token: string; token_type: "Bearer"; expires_in: number; refresh_token: string; scope: string };
type OAuthFailure = { error: "invalid_grant" | "invalid_target" };

const newSecret = (kind: "pat" | "at" | "rt" | "code") => `moneo_${kind}_${randomBytes(32).toString("base64url")}`;
export const hashSecret = (secret: string) => createHash("sha256").update(secret).digest("hex");

function ok<T>(result: { data: T; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message);
  return result.data;
}

function saved<T>(result: { data: T; error: { message: string } | null }): NonNullable<T> {
  const data = ok(result);
  if (data === null || data === undefined) throw new Error("Nothing was saved");
  return data;
}

export async function createPersonalToken(workspaceId: string, name: string, access: Access, lifetime: TokenLifetime) {
  const db = serviceDb(), token = newSecret("pat");
  const connection = saved(await db.from("mcp_connections").insert({ workspace_id: workspaceId, name, kind: "token", access }).select("id").single());
  const expires = lifetime === "never" ? null : new Date(Date.now() + Number(lifetime) * 86_400_000).toISOString();
  const stored = await db.from("mcp_tokens").insert({ hash: hashSecret(token), connection_id: connection.id, kind: "personal", expires_at: expires });
  if (stored.error) { await db.from("mcp_connections").delete().eq("id", connection.id); throw new Error(stored.error.message); }
  return token;
}

export async function revokeConnection(connectionId: string, workspaceId?: string) {
  const db = serviceDb();
  let revoking = db.from("mcp_connections").update({ revoked_at: new Date().toISOString() }).eq("id", connectionId).is("revoked_at", null);
  if (workspaceId) revoking = revoking.eq("workspace_id", workspaceId);
  const revoked = ok(await revoking.select("id"));
  if (!revoked?.length) return false;
  ok(await db.from("mcp_tokens").delete().eq("connection_id", connectionId).select("hash"));
  return true;
}

async function removeUnfinishedConnections(workspaceId: string) {
  const db = serviceDb();
  const waiting = ok(await db.from("mcp_connections").select("id, mcp_tokens(hash)").eq("workspace_id", workspaceId).eq("kind", "oauth").is("revoked_at", null).is("last_used_at", null)
    .lt("created_at", new Date(Date.now() - CODE_MS).toISOString()).limit(200)) ?? [];
  const unfinished = waiting.filter(row => !row.mcp_tokens.length).map(row => row.id);
  if (unfinished.length) ok(await db.from("mcp_connections").delete().in("id", unfinished).select("id"));
}

export async function issueCode(input: { workspaceId: string; clientId: string; name: string; access: Access; redirectUri: string; codeChallenge: string; resource: string }) {
  await removeUnfinishedConnections(input.workspaceId);
  const db = serviceDb(), code = newSecret("code");
  const connection = saved(await db.from("mcp_connections").insert({ workspace_id: input.workspaceId, name: input.name, kind: "oauth", access: input.access, client_id: input.clientId }).select("id").single());
  ok(await db.from("mcp_codes").insert({ hash: hashSecret(code), connection_id: connection.id, client_id: input.clientId, redirect_uri: input.redirectUri, code_challenge: input.codeChallenge,
    resource: input.resource, expires_at: new Date(Date.now() + CODE_MS).toISOString() }).select("hash"));
  return code;
}

async function issuePair(connectionId: string, access: Access, resource: string): Promise<TokenAnswer> {
  const token = newSecret("at"), refresh = newSecret("rt"), now = Date.now();
  ok(await serviceDb().from("mcp_tokens").insert([
    { hash: hashSecret(token), connection_id: connectionId, kind: "access", resource, expires_at: new Date(now + ACCESS_SECONDS * 1000).toISOString() },
    { hash: hashSecret(refresh), connection_id: connectionId, kind: "refresh", resource, expires_at: new Date(now + REFRESH_MS).toISOString() },
  ]).select("hash"));
  return { access_token: token, token_type: "Bearer", expires_in: ACCESS_SECONDS, refresh_token: refresh, scope: accessScope(access) };
}

export async function exchangeCode(input: { code: string; clientId: string; redirectUri: string; verifier: string; resource?: string }): Promise<TokenAnswer | OAuthFailure> {
  const db = serviceDb(), hash = hashSecret(input.code), now = new Date().toISOString();
  const claimed = ok(await db.from("mcp_codes").update({ used_at: now }).eq("hash", hash).is("used_at", null).select("*, mcp_connections(access, revoked_at)").maybeSingle());
  if (!claimed) {
    const reused = ok(await db.from("mcp_codes").select("connection_id").eq("hash", hash).maybeSingle());
    if (reused) await revokeConnection(reused.connection_id);
    return { error: "invalid_grant" };
  }
  const connection = claimed.mcp_connections;
  const proven = createHash("sha256").update(input.verifier).digest("base64url") === claimed.code_challenge;
  const valid = proven && !connection.revoked_at && Date.parse(claimed.expires_at) > Date.now() && claimed.client_id === input.clientId && claimed.redirect_uri === input.redirectUri;
  const wrongTarget = input.resource !== undefined && !sameResource(input.resource, claimed.resource);
  if (!valid || wrongTarget) {
    await revokeConnection(claimed.connection_id);
    return { error: valid ? "invalid_target" : "invalid_grant" };
  }
  return issuePair(claimed.connection_id, connection.access as Access, claimed.resource);
}

export async function refreshTokens(input: { refreshToken: string; clientId: string; resource?: string }): Promise<TokenAnswer | OAuthFailure> {
  const db = serviceDb(), hash = hashSecret(input.refreshToken), now = new Date();
  const stored = ok(await db.from("mcp_tokens").select("connection_id, resource, expires_at, used_at, mcp_connections(access, client_id, revoked_at)").eq("hash", hash).eq("kind", "refresh").maybeSingle());
  if (!stored || !stored.resource || !stored.expires_at || Date.parse(stored.expires_at) <= now.getTime() || stored.mcp_connections.revoked_at || stored.mcp_connections.client_id !== input.clientId) return { error: "invalid_grant" };
  if (input.resource !== undefined && !sameResource(input.resource, stored.resource)) return { error: "invalid_target" };
  const claimed = ok(await db.from("mcp_tokens").update({ used_at: now.toISOString() }).eq("hash", hash).is("used_at", null).select("hash"));
  if (!claimed?.length) {
    const latest = ok(await db.from("mcp_tokens").select("used_at").eq("hash", hash).maybeSingle());
    if (!latest?.used_at || now.getTime() - Date.parse(latest.used_at) > REPEATED_REFRESH_GRACE_MS) {
      await revokeConnection(stored.connection_id);
      return { error: "invalid_grant" };
    }
  }
  ok(await db.from("mcp_tokens").delete().eq("connection_id", stored.connection_id).lt("expires_at", now.toISOString()).select("hash"));
  return issuePair(stored.connection_id, stored.mcp_connections.access as Access, stored.resource);
}

export async function revokeToken(token: string) {
  const found = ok(await serviceDb().from("mcp_tokens").select("connection_id").eq("hash", hashSecret(token)).maybeSingle());
  if (found) await revokeConnection(found.connection_id);
}

export const bearerToken = (headers: Headers) => /^Bearer +([\w~+/.=-]{20,200})$/i.exec(headers.get("authorization")?.trim() ?? "")?.[1] ?? null;

export async function verifyToken(token: string, resource: string): Promise<McpConnection | null> {
  const db = serviceDb();
  const row = ok(await db.from("mcp_tokens").select("kind, resource, expires_at, mcp_connections(id, name, access, revoked_at, last_used_at, workspace_id, workspaces(owner_id))").eq("hash", hashSecret(token)).maybeSingle());
  if (!row || row.kind === "refresh" || (row.expires_at && Date.parse(row.expires_at) <= Date.now())) return null;
  if (row.kind === "access" && row.resource !== resource) return null;
  const connection = row.mcp_connections;
  if (connection.revoked_at) return null;
  if (!connection.last_used_at || Date.now() - Date.parse(connection.last_used_at) > LAST_USED_STEP_MS) {
    const noted = await db.from("mcp_connections").update({ last_used_at: new Date().toISOString() }).eq("id", connection.id);
    if (noted.error) logError("server", "mcp_last_used_not_saved", "mcp last use not saved", noted.error);
  }
  return { id: connection.id, name: connection.name, access: connection.access as Access, workspaceId: connection.workspace_id, ownerId: connection.workspaces.owner_id };
}

export async function setConnectionAccess(connectionId: string, workspaceId: string, access: Access) {
  const changed = ok(await serviceDb().from("mcp_connections").update({ access }).eq("id", connectionId).eq("workspace_id", workspaceId).is("revoked_at", null).select("id"));
  if (!changed?.length) throw new Error("This connection was revoked");
}
