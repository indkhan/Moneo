import type { ReadonlyDb } from "@/lib/database";
import type { StoredRate } from "./fx";

export async function loadRates(db: ReadonlyDb, workspaceId: string, currency: string, period: { from: string; to: string }): Promise<StoredRate[]> {
  const { data, error } = await db.rpc("exchange_rates_for", { p_workspace_id: workspaceId, p_currency: currency, p_from: period.from, p_to: period.to });
  if (error) throw error;
  return data ?? [];
}
