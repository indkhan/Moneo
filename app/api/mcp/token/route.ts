import { NO_STORE, oauthForm, refused } from "@/lib/mcp/server";
import { exchangeCode, refreshTokens } from "@/lib/mcp/server";

export const POST = oauthForm("mcp_token_failed", async form => {
  const field = (name: string) => form.get(name) ?? "";
  const clientId = field("client_id"), resource = form.get("resource") ?? undefined;
  const grant = field("grant_type");
  if (grant !== "authorization_code" && grant !== "refresh_token") return refused(400, "unsupported_grant_type", "Use authorization_code or refresh_token");
  const answer = grant === "authorization_code"
    ? await exchangeCode({ code: field("code"), clientId, redirectUri: field("redirect_uri"), verifier: field("code_verifier"), resource })
    : await refreshTokens({ refreshToken: field("refresh_token"), clientId, resource });
  return "error" in answer ? refused(400, answer.error, "Connect again from your app") : Response.json(answer, { headers: NO_STORE });
});
