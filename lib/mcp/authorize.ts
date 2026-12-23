import "server-only";
import { z } from "zod";
import { requestedAccess, type Access } from "./access";
import { isLoopback, resourceUrl, sameResource } from "./address";
import { loadClient, redirectMatches, type McpClient } from "./clients";

export const AUTHORIZE_FIELDS = ["response_type", "client_id", "redirect_uri", "code_challenge", "code_challenge_method", "state", "scope", "resource"] as const;
export type AuthorizeFields = Partial<Record<(typeof AUTHORIZE_FIELDS)[number], string>>;
export type Authorization = { client: McpClient; redirectUri: string; returnsTo: string; onThisComputer: boolean; codeChallenge: string; resource: string; asked: Access | null };
export type AuthorizeOutcome = { ask: Authorization } | { problem: string } | { redirect: string };

const single = z.string().max(2000).optional().catch(undefined);
export const authorizeFields = (read: (name: string) => unknown): AuthorizeFields => Object.fromEntries(AUTHORIZE_FIELDS.flatMap(name => { const value = single.parse(read(name)); return value === undefined ? [] : [[name, value]]; }));

export function answerTo(redirectUri: string, origin: string, state: string | undefined, fields: Record<string, string>) {
  const url = new URL(redirectUri);
  for (const [name, value] of Object.entries({ ...fields, ...(state === undefined ? {} : { state }), iss: origin })) url.searchParams.set(name, value);
  return url.href;
}

const unreadable = () => null;

export async function readAuthorization(fields: AuthorizeFields, origin: string): Promise<AuthorizeOutcome> {
  const client = fields.client_id ? await loadClient(fields.client_id).catch(unreadable) : null;
  if (!client) return { problem: "Moneo does not know this app. Start the connection again from it." };
  const redirectUri = fields.redirect_uri;
  if (!redirectUri || !redirectMatches(client, redirectUri)) return { problem: "This app asked to return to an address it did not register." };
  const fail = (error: string, error_description: string) => ({ redirect: answerTo(redirectUri, origin, fields.state, { error, error_description }) });
  if (fields.response_type !== "code") return fail("unsupported_response_type", "Only the code flow is supported");
  if (fields.code_challenge_method !== "S256" || !/^[\w-]{43}$/.test(fields.code_challenge ?? "")) return fail("invalid_request", "PKCE with S256 is required");
  if (fields.resource !== undefined && !sameResource(fields.resource, resourceUrl(origin))) return fail("invalid_target", "This is not the address of this Moneo");
  const target = new URL(redirectUri);
  return { ask: { client, redirectUri, returnsTo: target.host, onThisComputer: isLoopback(target.hostname), codeChallenge: fields.code_challenge ?? "", resource: resourceUrl(origin), asked: requestedAccess(fields.scope) } };
}
