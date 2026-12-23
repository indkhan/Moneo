import type { Db } from "@/lib/database";

export type LedgerRow = {
  id: string; date: string; description: string; amountMinor: bigint; currency: string; accountId: string;
  categoryId: string | null; payee: string | null; kind: string; status: string; reviewReasons: string[];
};

export const reviewed = (row: LedgerRow) => row.status === "posted" && row.kind === "ordinary" && !row.reviewReasons.length;

export const median = (values: bigint[]) => {
  const sorted = [...values].sort((a, b) => a < b ? -1 : a > b ? 1 : 0), upper = sorted[Math.floor(sorted.length / 2)] ?? 0n, lower = sorted[Math.floor((sorted.length - 1) / 2)] ?? 0n;
  return (lower + upper + (lower === upper ? 0n : 1n)) / 2n;
};

type Stored = { id: string; date: string; description: string; amount_minor: string; currency_code: string; account_id: string; category_id: string | null; merchant_id: string | null; kind: string; status: string; review_reasons: string[] | null };
const MOST = 10_000;

export async function loadLedger(db: Db, workspaceId: string, since: string, table: "transactions" | "effective_transactions" = "transactions") {
  const rows: LedgerRow[] = [], date = table === "transactions" ? "posted_on" : "counts_on";
  for (let offset = 0; offset < MOST; offset += 1000) {
    const page = await db.from(table as "transactions").select(`id, date:${date}, description, amount_minor::text, currency_code, account_id, category_id, merchant_id, kind, status, review_reasons`).eq("workspace_id", workspaceId).neq("status", "voided").gte(date, since)
      .order(date, { ascending: false }).order("id", { ascending: false }).range(offset, offset + 999).overrideTypes<Stored[], { merge: false }>();
    if (page.error) throw new Error(page.error.message);
    rows.push(...page.data.map(row => ({ id: row.id, date: row.date, description: row.description, amountMinor: BigInt(row.amount_minor), currency: row.currency_code, accountId: row.account_id,
      categoryId: row.category_id, payee: row.merchant_id, kind: row.kind, status: row.status, reviewReasons: row.review_reasons ?? [] })));
    if (page.data.length < 1000) break;
  }
  return rows;
}
