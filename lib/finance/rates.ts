import { cache } from "react";
import type { ReadonlyDb } from "@/lib/database";
import type { StoredRate } from "./fx";

type CachedRange = { from: string; to: string; promise: Promise<StoredRate[]> };
const rateCache = cache(() => new WeakMap<ReadonlyDb, Map<string, CachedRange[]>>());

export function loadRates(db: ReadonlyDb, workspaceId: string, currency: string, period: { from: string; to: string }): Promise<StoredRate[]> {
  const memo = rateCache();
  let byKey = memo.get(db);
  if (!byKey) memo.set(db, byKey = new Map());
  const key = `${workspaceId}:${currency}`;
  const ranges = byKey.get(key) ?? [];
  const covered = ranges.find(item => item.from <= period.from && item.to === period.to);
  if (covered) return covered.promise;
  const promise = (async () => {
    const { data, error } = await db.rpc("exchange_rates_for", { p_workspace_id: workspaceId, p_currency: currency, p_from: period.from, p_to: period.to });
    if (error) throw error;
    return data ?? [];
  })();
  const entry: CachedRange = { from: period.from, to: period.to, promise };
  ranges.push(entry);
  byKey.set(key, ranges);
  promise.catch(() => { const at = ranges.indexOf(entry); if (at >= 0) ranges.splice(at, 1); });
  return promise;
}
