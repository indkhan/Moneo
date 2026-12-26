import { cache } from "react";
import { allPages } from "@/lib/all-pages";
import type { ReadonlyDb } from "@/lib/database";

export type WorkspaceCategory = { id: string; name: string };
export type WorkspaceGoal = {
  id: string;
  name: string;
  target_minor: string;
  currency_code: string;
  target_date: string | null;
  recorded_saved_minor: string | null;
  saved_as_of: string | null;
  status: string;
  priority: number;
};
export type EffectiveTransactionRow = {
  id: string;
  parent_transaction_id: string | null;
  account_id: string;
  description: string | null;
  posted_on: string;
  version: number;
  amount_minor: string;
  currency_code: string;
  status: string;
  kind: string;
  review_reasons: string[];
  category_id: string | null;
  merchant_id: string | null;
  person_id: string | null;
};

export const loadWorkspaceCategories = cache(async (db: ReadonlyDb, workspaceId: string): Promise<WorkspaceCategory[]> => {
  const collected = await allPages<WorkspaceCategory>((from, to, count) =>
    db.from("categories").select("id, name", count ? { count } : undefined).eq("workspace_id", workspaceId).order("id").range(from, to));
  return collected;
});

export const loadWorkspaceGoals = cache(async (db: ReadonlyDb, workspaceId: string): Promise<WorkspaceGoal[]> => {
  const collected = await allPages<WorkspaceGoal>((from, to, count) =>
    db.from("goals").select("id, name, target_minor::text, currency_code, target_date, recorded_saved_minor::text, saved_as_of, status, priority", count ? { count } : undefined)
      .eq("workspace_id", workspaceId).order("id").range(from, to));
  return collected;
});

type CachedRange = { from: string; to: string; promise: Promise<EffectiveTransactionRow[]> };
const effectiveCache = cache(() => new WeakMap<ReadonlyDb, Map<string, CachedRange[]>>());
const EFFECTIVE_COLUMNS = "id,parent_transaction_id,account_id,description,posted_on:counts_on,version,amount_minor::text,currency_code,status,kind,review_reasons,category_id,merchant_id,person_id";

const rowDate = (row: EffectiveTransactionRow) => row.posted_on ?? (row as unknown as { counts_on?: string }).counts_on ?? "";

export function loadEffectiveTransactionsRange(
  db: ReadonlyDb,
  workspaceId: string,
  from: string,
  to: string,
  limit = 50_000,
): Promise<EffectiveTransactionRow[]> {
  const memo = effectiveCache();
  let byWorkspace = memo.get(db);
  if (!byWorkspace) memo.set(db, byWorkspace = new Map());
  const ranges = byWorkspace.get(workspaceId) ?? [];
  const covered = ranges.find(item => item.from <= from && item.to >= to);
  if (covered) {
    return covered.promise.then(rows => {
      const filtered = covered.from === from && covered.to === to ? rows : rows.filter(row => {
        const date = rowDate(row);
        return date >= from && date <= to;
      });
      if (filtered.length > limit) throw new Error("Effective transaction range exceeds limit");
      return filtered;
    });
  }
  const promise = allPages<EffectiveTransactionRow>((start, end, count) =>
    db.from("effective_transactions").select(EFFECTIVE_COLUMNS, count ? { count } : undefined)
      .eq("workspace_id", workspaceId).gte("counts_on", from).lte("counts_on", to).order("id").range(start, end), 1000);
  const entry: CachedRange = { from, to, promise };
  ranges.push(entry);
  byWorkspace.set(workspaceId, ranges);
  promise.catch(() => { const at = ranges.indexOf(entry); if (at >= 0) ranges.splice(at, 1); });
  return promise.then(rows => {
    if (rows.length > limit) throw new Error("Effective transaction range exceeds limit");
    return rows;
  });
}
