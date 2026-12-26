import { logError } from "@/lib/log";
import { trustedOrigin } from "@/lib/mcp/server";
import { registerClient, registrationSchema } from "@/lib/mcp/server";
import { NO_STORE, readSmallBody, refused, WRONG_ADDRESS } from "@/lib/mcp/server";

const MAX_BODY = 32_768;
const notJson = () => undefined;

export async function POST(request: Request) {
  if (!trustedOrigin(request.headers)) return refused(403, "access_denied", WRONG_ADDRESS);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return refused(415, "invalid_client_metadata", "Send JSON");
  const body = await readSmallBody(request, MAX_BODY);
  if (body === null) return refused(413, "invalid_client_metadata", "This request is too large");
  const input = registrationSchema.safeParse(await new Response(body).json().catch(notJson));
  if (!input.success) return refused(400, "invalid_client_metadata", input.error.issues[0]?.message ?? "Check the client details");
  try {
    const client = await registerClient(input.data);
    if (!client) return refused(429, "temporarily_unavailable", "Too many apps have registered. Try again tomorrow or use a token from Settings");
    return Response.json({ client_id: client.id, client_id_issued_at: Math.floor(Date.now() / 1000), client_name: client.name, redirect_uris: client.redirectUris,
      grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" }, { status: 201, headers: NO_STORE });
  } catch (cause) {
    logError("server", "mcp_register_failed", "agent registration failed", cause);
    return refused(500, "server_error", "Moneo could not answer. Try again");
  }
}
