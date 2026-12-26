import { z } from "zod";
import { withWorkspace } from "@/lib/cron";
import { EnableBankingError, enableBankingClient, enableBankingConfigured } from "@/lib/bank/enable-banking";
import { consentValidUntil, enableBankingErrorMessage, psuFrom } from "@/lib/bank/enable-banking";
import { serviceDb } from "@/lib/service-db";
import { BANK_REDIRECT_URL } from "@/lib/bank/enable-banking";
import { connectOnComputer, fromRemoteDevice } from "@/lib/remote-device";
import { hasDatabase } from "@/lib/env";
import { jsonBodyOrNull } from "@/lib/database";
import { logError } from "@/lib/log";

const bodySchema = z.object({ aspspName: z.string().trim().min(1).max(200), country: z.string().regex(/^[A-Z]{2}$/) }).strict();

export const POST = withWorkspace(async (context, request: Request) => {
  if (fromRemoteDevice(request.headers)) return Response.json({ error: connectOnComputer("The bank login") }, { status: 409 });
  if (!(await enableBankingConfigured()) || !hasDatabase()) return Response.json({ error: "Bank sync is not configured" }, { status: 503 });
  const body = bodySchema.safeParse(await jsonBodyOrNull(request));
  if (!body.success) return Response.json({ error: "Choose a bank" }, { status: 400 });
  try {
    const client = await enableBankingClient();
    const aspsp = (await client.listAspsps(body.data.country)).find(bank => bank.name === body.data.aspspName);
    if (!aspsp) return Response.json({ error: "That bank is not available" }, { status: 400 });
    const pending = await serviceDb().from("bank_connections").insert({ workspace_id: context.workspace.id, aspsp_name: aspsp.name, aspsp_country: aspsp.country })
      .select("auth_state").single();
    if (pending.error) throw pending.error;
    const { url } = await client.startAuthorization({
      aspsp: { name: aspsp.name, country: aspsp.country }, validUntil: consentValidUntil(aspsp.maximum_consent_validity),
      state: pending.data.auth_state, redirectUrl: BANK_REDIRECT_URL, psu: psuFrom(request),
    });
    return Response.json({ url });
  } catch (error) {
    logError("sync", "bank_connect_failed", "bank connect failed", error instanceof EnableBankingError ? error.message : error instanceof Error ? error.name : "unknown error");
    return Response.json({ error: enableBankingErrorMessage(error, "The bank connection could not be started") }, { status: 502 });
  }
});
