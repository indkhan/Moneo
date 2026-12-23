import { z } from "zod";
import { requireWorkspace } from "@/lib/auth";
import { logError } from "@/lib/log";
import { ACCESS_LEVELS } from "@/lib/mcp/access";
import { trustedOrigin } from "@/lib/mcp/address";
import { answerTo, authorizeFields, readAuthorization } from "@/lib/mcp/authorize";
import { NO_STORE, readSmallBody, refused, WRONG_ADDRESS } from "@/lib/mcp/http";
import { issueCode } from "@/lib/mcp/tokens";

const MAX_BODY = 32_768;
const decisionSchema = z.object({ decision: z.enum(["allow", "deny"]), access: z.enum(ACCESS_LEVELS), name: z.string().trim().min(1).max(80) });
const back = (location: string) => new Response(null, { status: 303, headers: { location, ...NO_STORE } });

export async function POST(request: Request) {
  const origin = trustedOrigin(request.headers, { sameOriginOnly: true });
  if (!origin) return refused(403, "access_denied", WRONG_ADDRESS);
  try {
    const { workspace } = await requireWorkspace();
    const body = await readSmallBody(request, MAX_BODY);
    if (body === null) return refused(413, "invalid_request", "This request is too large");
    const form = new URLSearchParams(body), fields = authorizeFields(name => form.get(name) ?? undefined);
    const outcome = await readAuthorization(fields, origin);
    if ("problem" in outcome) return refused(400, "invalid_request", outcome.problem);
    if ("redirect" in outcome) return back(outcome.redirect);
    const { client, redirectUri, codeChallenge, resource } = outcome.ask;
    if (form.get("decision") === "deny") return back(answerTo(redirectUri, origin, fields.state, { error: "access_denied" }));
    const choice = decisionSchema.safeParse(Object.fromEntries(form));
    if (!choice.success) return refused(400, "invalid_request", "Choose what this app may do");
    const code = await issueCode({ workspaceId: workspace.id, clientId: client.id, name: choice.data.name, access: choice.data.access, redirectUri, codeChallenge, resource });
    return back(answerTo(redirectUri, origin, fields.state, { code }));
  } catch (cause) {
    logError("server", "mcp_consent_failed", "agent connection was not saved", cause);
    return refused(500, "server_error", "Moneo could not connect this app. Try again");
  }
}
