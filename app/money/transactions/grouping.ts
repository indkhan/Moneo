import type { RateBook } from "@/lib/finance/fx";
import type { TransactionGroup } from "./filters";
import { counts } from "./labels";

type GroupRow = { category_id: string | null; merchant_id: string | null; posted_on: string; amount_minor: string; currency_code: string; kind: string; meaning: string | null };
export type GroupSummary = { count: number; totals: Record<string, string> };

export function groupKey(row: Pick<GroupRow, "category_id" | "merchant_id" | "posted_on" | "kind">, by: TransactionGroup): string {
  if (by === "month") return row.posted_on.slice(0, 7);
  if (by === "category" && row.kind === "transfer" && !row.category_id) return "transfer";
  return (by === "category" ? row.category_id : row.merchant_id) ?? "none";
}

export function addConverted(totals: Record<string, string>, row: Pick<GroupRow, "posted_on" | "amount_minor" | "currency_code">, book: RateBook) {
  const amount = BigInt(row.amount_minor), converted = book.convert(amount, row.currency_code, row.posted_on), currency = converted === null ? row.currency_code : book.currency;
  totals[currency] = (BigInt(totals[currency] ?? "0") + (converted ?? amount)).toString();
}

export function summarizeGroups(rows: GroupRow[], by: TransactionGroup, book: RateBook, all = false): Map<string, GroupSummary> {
  const groups = new Map<string, GroupSummary>();
  for (const row of rows) {
    const key = groupKey(row, by);
    const group = groups.get(key) ?? { count: 0, totals: {} };
    group.count += 1;
    if (all || counts(row)) addConverted(group.totals, row, book);
    groups.set(key, group);
  }
  return groups;
}

export function orderByGroup<T extends Parameters<typeof groupKey>[0]>(rows: T[], by: TransactionGroup): T[] {
  const order = new Map<string, number>();
  for (const row of rows) { const key = groupKey(row, by); if (!order.has(key)) order.set(key, order.size); }
  return rows.map((row, index) => ({ row, index, group: order.get(groupKey(row, by))! }))
    .sort((a, b) => a.group - b.group || a.index - b.index).map(item => item.row);
}
