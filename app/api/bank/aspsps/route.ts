import { z } from "zod";
import { withWorkspace } from "@/lib/cron";
import { enableBankingClient, enableBankingConfigured, enableBankingErrorMessage } from "@/lib/bank/enable-banking";
import { logError } from "@/lib/log";

export const GET = withWorkspace(async (_context, request: Request) => {
  if (!(await enableBankingConfigured())) return Response.json({ error: "Bank sync is not configured" }, { status: 503 });
  const country = z.string().regex(/^[A-Z]{2}$/).safeParse(new URL(request.url).searchParams.get("country"));
  if (!country.success) return Response.json({ error: "Choose a two-letter country code" }, { status: 400 });
  try {
    const banks = await (await enableBankingClient()).listAspsps(country.data);
    return Response.json({ banks: banks.map(({ name, country, logo }) => ({ name, country, logo: logo ?? null })) },
      { headers: { "cache-control": "private, max-age=86400" } });
  } catch (error) {
    logError("sync", "bank_list_failed", "bank list failed", error instanceof Error ? error.message : "unknown error");
    return Response.json({ error: enableBankingErrorMessage(error, "Banks could not be loaded") }, { status: 502 });
  }
});
