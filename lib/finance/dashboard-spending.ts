import { cache } from "react";
import { loadLoanPayoutIds } from "@/lib/finance/iou";
import type { Db } from "@/lib/database";
import { expenditurePosting, reportExpenditure } from "@/lib/finance/expenditure";
import type { StoredRate } from "@/lib/finance/fx";
import { loadRates } from "@/lib/finance/rates";
import { allPages } from "@/lib/all-pages";

export type SpendingRow = Parameters<typeof expenditurePosting>[0] & { category_id: string | null; merchant_id: string | null };
type Total = { incomeMinor: bigint; spendingMinor: bigint; partial: boolean; missing: string[] };

const day = (year: number, monthIndex: number, date: number) => new Date(Date.UTC(year, monthIndex, date)).toISOString().slice(0, 10);
const min = (a: string, b: string) => a < b ? a : b;
const LARGEST = 5;
const ROW_LIMIT = 50_000;

export function periodTotal(rows: SpendingRow[], rates: StoredRate[], currencyCode: string, from: string, to: string): Total {
  const report = reportExpenditure(rows.filter(row => row.posted_on >= from && row.posted_on <= to).map(expenditurePosting), rates, { view: "base", currencyCode, from, to });
  return { incomeMinor: BigInt(report.availableTotals.incomeMinor), spendingMinor: BigInt(report.availableTotals.spendingMinor), partial: report.status === "incomplete",
    missing: [...new Set(report.exclusions.flatMap(row => row.reason === "missing-rate" ? [row.currencyCode] : []))] };
}

export function summarizeSpending(rows: SpendingRow[], rates: StoredRate[], currencyCode: string, today: string) {
  const [year = NaN, month = NaN, date = NaN] = today.split("-").map(Number);
  const total = (from: string, to: string, among = rows) => ({ from, to, ...periodTotal(among, rates, currencyCode, from, to) });
  const thisMonth = total(day(year, month - 1, 1), today);
  const lastMonthToDate = total(day(year, month - 2, 1), min(day(year, month - 2, date), day(year, month - 1, 0)));
  const categories = [...Map.groupBy(rows.filter(row => row.posted_on >= thisMonth.from), row => row.category_id)]
    .map(([id, group]) => ({ id, spendingMinor: total(thisMonth.from, today, group).spendingMinor }))
    .filter(group => group.spendingMinor !== 0n)
    .sort((a, b) => a.spendingMinor === b.spendingMinor ? 0 : a.spendingMinor < b.spendingMinor ? 1 : -1)
    .slice(0, LARGEST);
  return { thisMonth, lastMonthToDate, categories };
}

export async function loadSpendingRows(db: Db, workspaceId: string, currencyCode: string, from: string, to: string) {
  async function loadRows() {
    const rows = await allPages<SpendingRow>((start, end, count) => db.from("effective_transactions")
      .select("id, parent_transaction_id, account_id, posted_on:counts_on, version, amount_minor::text, currency_code, status, kind, review_reasons, category_id, merchant_id, person_id", count ? { count } : undefined)
      .eq("workspace_id", workspaceId).gte("counts_on", from).lte("counts_on", to).order("id").range(start, end), 1000);
    if (rows.length > ROW_LIMIT) throw new Error("Spending history exceeds the summary limit");
    return rows;
  }
  const [rows, rates, loans] = await Promise.all([loadRows(), loadRates(db, workspaceId, currencyCode, { from, to }), loadLoanPayoutIds(db, workspaceId)]);
  return { rows: rows.map(row => loans.has(row.parent_transaction_id ?? row.id) ? { ...row, kind: "transfer" } : row), rates };
}

export const loadHomeSpending = cache(async (db: Db, workspaceId: string, currencyCode: string, today: string) => {
  const [year = NaN, month = NaN] = today.split("-").map(Number);
  const [{ rows, rates }, categories] = await Promise.all([loadSpendingRows(db, workspaceId, currencyCode, day(year, month - 2, 1), today),
    db.from("categories").select("id, name").eq("workspace_id", workspaceId).order("name").limit(500)]);
  if (categories.error) throw categories.error;
  return { ...summarizeSpending(rows, rates, currencyCode, today), categoryNames: new Map(categories.data.map(row => [row.id, row.name])) };
});
