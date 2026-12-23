import { cronRoute } from "@/lib/cron";
import { hasDatabase } from "@/lib/env";
import { refreshExchangeRates } from "@/lib/exchange-rates";
import { serviceDb } from "@/lib/service-db";
import { loadWorkspaceSettings } from "@/lib/settings";

export const GET = cronRoute(async () => {
  if (!hasDatabase()) return Response.json({ error: "Database unavailable" }, { status: 503 });
  const db = serviceDb(), { data, error } = await db.from("workspaces").select("id");
  if (error) throw error;
  let added = 0;
  for (const { id } of data) if ((await loadWorkspaceSettings(db, id)).exchange_rates === "daily") added += (await refreshExchangeRates(db, id)).added;
  return Response.json({ added });
});
