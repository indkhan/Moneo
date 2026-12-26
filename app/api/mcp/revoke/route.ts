import { NO_STORE, oauthForm } from "@/lib/mcp/server";
import { revokeToken } from "@/lib/mcp/server";

export const POST = oauthForm("mcp_revoke_failed", async form => {
  await revokeToken(form.get("token") ?? "");
  return new Response(null, { status: 200, headers: NO_STORE });
});
