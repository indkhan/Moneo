import { NextResponse } from "next/server";
import { z } from "zod";
import { requireWorkspace } from "@/lib/auth";
import { connectionReturn } from "@/lib/desktop-bridge";
import { EnableBankingError, enableBankingClient } from "@/lib/bank/enable-banking";
import { bankAccountNames, enableBankingErrorMessage, psuFrom } from "@/lib/bank/enable-banking";
import { serviceDb } from "@/lib/service-db";
import { startBankSync } from "@/lib/bank/accounts";
import { encryptToken } from "@/lib/bank/enable-banking";
import { compactIban } from "@/lib/iban";
import { logError, logInfo } from "@/lib/log";

const sessionEndsWithItsConsent = () => undefined;

const querySchema = z.object({ state: z.string().uuid(), code: z.string().min(1).max(2000).optional(), error: z.string().max(200).optional() });

export async function GET(request: Request) {
  const back = (result: "invalid" | "error" | "unlinked") => connectionReturn(request.url, `/money/accounts?bank=${result}#connected`);
  let context: Awaited<ReturnType<typeof requireWorkspace>>;
  try { context = await requireWorkspace(); } catch { return NextResponse.redirect(new URL("/setup", request.url), 303); }
  const query = querySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!query.success) return back("invalid");
  const db = serviceDb();
  const workspaceId = context.workspace.id;
  const pending = await db.from("bank_connections").select("id, aspsp_name, created_at").eq("auth_state", query.data.state)
    .eq("workspace_id", workspaceId).eq("status", "pending").maybeSingle();
  if (pending.error || !pending.data || Date.now() - Date.parse(pending.data.created_at) > 3_600_000) return back("invalid");
  const connectionId: string = pending.data.id;
  const fail = async (message: string, result: "error" | "unlinked" = "error") => {
    logError("sync", "bank_not_connected", message);
    const forgotten = await db.from("bank_connections").delete().eq("id", connectionId).eq("status", "pending");
    if (forgotten.error) logError("sync", "bank_not_forgotten", "a bank that did not connect is still saved", forgotten.error);
    return back(result);
  };
  if (!query.data.code || query.data.error) return fail(query.data.error ? `The bank returned ${query.data.error}` : "The bank did not return a consent code");
  try {
    const psu = psuFrom(request);
    const client = await enableBankingClient(), session = await client.createSession(query.data.code, psu);
    if (!session.accounts.length) {
      await client.deleteSession(session.session_id, psu).catch(sessionEndsWithItsConsent);
      return await fail(`${pending.data.aspsp_name} sent no accounts`, "unlinked");
    }
    const names = bankAccountNames(pending.data.aspsp_name, session.accounts);
    const linked = await db.from("bank_connection_accounts").insert(session.accounts.map((account, index) => ({
      connection_id: connectionId, workspace_id: workspaceId, provider_account_uid: account.uid,
      iban: account.account_id?.iban ? compactIban(account.account_id.iban) : null, currency_code: account.currency, account_name: names[index],
    })));
    if (linked.error) throw linked.error;
    const activated = await db.from("bank_connections").update({ status: "active", session_id_encrypted: encryptToken(session.session_id, connectionId),
      valid_until: session.access.valid_until, last_error: null }).eq("id", connectionId).eq("status", "pending").select("id").single();
    if (activated.error) throw activated.error;
    await db.from("bank_connections").update({ status: "revoked", session_id_encrypted: null }).eq("workspace_id", workspaceId)
      .eq("aspsp_name", pending.data.aspsp_name).in("status", ["active", "expired", "error"]).neq("id", connectionId);
    logInfo("sync", "bank.connected", `Bank connected with ${session.accounts.length} accounts`, { connectionId, accounts: session.accounts.length }, { workspaceId });
    await startBankSync(connectionId, workspaceId, psu);
    return connectionReturn(request.url, `/money/arrivals/bank/${connectionId}`);
  } catch (error) {
    logError("sync", "bank_session_failed", "bank session failed", error instanceof EnableBankingError ? error.message : error instanceof Error ? error.name : "unknown error");
    return fail(enableBankingErrorMessage(error, "The bank session could not be created"));
  }
}
