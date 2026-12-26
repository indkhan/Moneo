import { withWorkspace } from "@/lib/cron";
import { z } from "zod";
import { requireWorkspace } from "@/lib/auth";
import { checkEnableBankingCredentials, EnableBankingError } from "@/lib/bank/enable-banking";
import { enableBankingErrorMessage } from "@/lib/bank/enable-banking";
import { serviceDb } from "@/lib/service-db";
import { removeServiceKeys, saveServiceKeys } from "@/lib/service-keys";
import { hasBankTokenKey } from "@/lib/env";
import { jsonBodyOrNull } from "@/lib/database";
import { logError } from "@/lib/log";

const bodySchema = z.object({
  appId: z.string().trim().min(1, "Enter the App ID").max(200),
  privateKey: z.string().trim().max(10_000, "That private key is too long").refine(value => /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(value), "Paste the private key file, starting with -----BEGIN PRIVATE KEY-----"),
}).strict();

export const POST = withWorkspace(async (context, request: Request) => {
  if (!hasBankTokenKey()) return Response.json({ error: "Moneo isn't set up yet. Run npm run setup, then restart Moneo." }, { status: 503 });
  const body = bodySchema.safeParse(await jsonBodyOrNull(request));
  if (!body.success) return Response.json({ error: body.error.issues[0].message }, { status: 400 });
  const { appId, privateKey } = body.data;
  try { await checkEnableBankingCredentials({ appId, privateKey }); } catch (error) {
    logError("sync", "bank_credentials_check_failed", "bank credentials check failed", error instanceof Error ? error.message : "unknown error");
    const message = !(error instanceof EnableBankingError) ? "Couldn't reach Enable Banking to check the App ID and key. Try again."
      : error.code === "INVALID_PRIVATE_KEY" ? "That private key could not be read. Paste the whole .pem file or upload it."
      : error.status === 401 || error.status === 403 ? "Enable Banking rejected the App ID or private key. Check that the key belongs to this App ID."
      : enableBankingErrorMessage(error, "Enable Banking couldn't check the App ID and key");
    return Response.json({ error: message }, { status: 400 });
  }
  try { await saveServiceKeys({ enable_banking_app_id: appId, enable_banking_private_key: privateKey }); }
  catch { return Response.json({ error: "The App ID and key could not be saved" }, { status: 500 }); }
  const resumed = await serviceDb().from("bank_connection_accounts").update({ next_allowed_at: null }).eq("workspace_id", context.workspace.id).is("last_error", null).not("next_allowed_at", "is", null);
  if (resumed.error) return Response.json({ error: "The App ID and key were saved, but bank syncing could not be resumed. Save them again to retry." }, { status: 500 });
  return Response.json({ saved: true });
});

export async function DELETE() {
  try { await requireWorkspace(); } catch { return Response.json({ error: "Unauthorized" }, { status: 401 }); }
  try { await removeServiceKeys(["enable_banking_app_id", "enable_banking_private_key"]); }
  catch { return Response.json({ error: "The App ID and key could not be removed" }, { status: 500 }); }
  return Response.json({ removed: true });
}
