import { createMcpHandler } from "@modelcontextprotocol/server";
import { revalidatePath } from "next/cache";
import { workspaceOf } from "@/lib/auth";
import { logError } from "@/lib/log";
import { ACCESS_SCOPES } from "@/lib/mcp/access";
import { resourceMetadataUrl, resourceUrl, trustedOrigin } from "@/lib/mcp/server";
import { refused, WRONG_ADDRESS } from "@/lib/mcp/server";
import { buildServer } from "@/lib/mcp/server";
import { bearerToken, verifyToken } from "@/lib/mcp/server";

export const maxDuration = 300;
const MAX_BODY = 15 * 1024 * 1024;

const reportFailure = (cause: unknown) => logError("server", "mcp_failed", "agent request failed", cause instanceof Error ? cause.name : undefined);

async function answer(request: Request): Promise<Response> {
  const origin = trustedOrigin(request.headers);
  if (!origin) return refused(403, "access_denied", WRONG_ADDRESS);
  const challenge = `Bearer resource_metadata="${resourceMetadataUrl(origin)}", scope="${ACCESS_SCOPES.join(" ")}"`;
  const token = bearerToken(request.headers);
  if (!token) return refused(401, "invalid_token", "Connect to Moneo first", { "www-authenticate": challenge });
  try {
    const connection = await verifyToken(token, resourceUrl(origin));
    if (!connection) return refused(401, "invalid_token", "This connection has expired or was revoked", { "www-authenticate": `${challenge}, error="invalid_token"` });
    const context = { ...await workspaceOf(connection.ownerId), connection: { id: connection.id, name: connection.name, access: connection.access } };
    const handler = createMcpHandler(() => buildServer(context, { origin, onChange: () => revalidatePath("/", "layout") }), { responseMode: "json", maxRequestBodySize: MAX_BODY, onerror: reportFailure });
    return await handler.fetch(request);
  } catch (cause) {
    reportFailure(cause);
    return refused(500, "server_error", "Moneo could not answer. Try again");
  }
}

export { answer as GET, answer as POST, answer as DELETE };
