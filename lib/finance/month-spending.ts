import type { Db } from "@/lib/database";
import type { ExpenditureRate } from "@/lib/finance/expenditure";
import { loadSpendingRows, periodTotal, type SpendingRow } from "@/lib/finance/dashboard-spending";

const MONTHS = 12;
export const monthStart = (month: string, offset = 0) => {
  const [year = NaN, number = NaN] = month.split("-").map(Number);
  return new Date(Date.UTC(year, number - 1 + offset, 1)).toISOString().slice(0, 10);
};
const monthEnd = (month: string) => new Date(Date.parse(`${monthStart(month, 1)}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
const earlier = (a: string, b: string) => a < b ? a : b;
type Metric = "spendingMinor" | "incomeMinor";

export function summarizeMonth(rows: SpendingRow[], rates: ExpenditureRate[], currency: string, month: string, today: string) {
  const byDay = Map.groupBy(rows, row => row.posted_on);
  const within = (from: string, to: string) => [...byDay].flatMap(([day, items]) => day >= from && day <= to ? items : []);
  const sum = (items: SpendingRow[], from: string, to: string) => periodTotal(items, rates, currency, from, to);
  const last = month > today.slice(0, 7) ? month : today.slice(0, 7) < monthStart(month, MONTHS).slice(0, 7) ? today.slice(0, 7) : month;
  const months = Array.from({ length: MONTHS }, (_, index) => monthStart(last, index - MONTHS + 1).slice(0, 7)).map(key => {
    const from = monthStart(key), to = monthEnd(key);
    return { month: key, from, to, ...sum(within(from, to), from, to) };
  });
  const from = monthStart(month), to = monthEnd(month), previous = monthStart(month, -1).slice(0, 7);
  const current = within(from, to), days = (key: string, until: string) => {
    let total = 0n;
    return Array.from({ length: Number(until.slice(8)) }, (_, index) => {
      const day = `${key}-${String(index + 1).padStart(2, "0")}`;
      total += sum(byDay.get(day) ?? [], day, day).spendingMinor;
      return total.toString();
    });
  };
  const groups = (key: "category_id" | "merchant_id", metric: Metric) => [...Map.groupBy(current, row => row[key])]
    .map(([id, items]) => ({ id, minor: sum(items, from, to)[metric], count: items.length })).filter(group => group.minor > 0n).sort((a, b) => a.minor < b.minor ? 1 : a.minor > b.minor ? -1 : 0);
  const pace = days(month, month > today.slice(0, 7) ? `${month}-00` : earlier(to, today));
  const before = days(previous, monthEnd(previous));
  return { from, to, previous, months, total: sum(current, from, to), pace, before, beforeSoFarMinor: BigInt(before[Math.max(0, Math.min(before.length, pace.length) - 1)] ?? "0"),
    categories: groups("category_id", "spendingMinor"), merchants: groups("merchant_id", "spendingMinor"), sources: groups("merchant_id", "incomeMinor") };
}

export async function loadMonthSpending(db: Db, workspaceId: string, currency: string, month: string, today: string) {
  const from = earlier(monthStart(month, -1), monthStart(today.slice(0, 7), 1 - MONTHS)), lower = month < monthStart(today.slice(0, 7), 1 - MONTHS).slice(0, 7) ? monthStart(month, 1 - MONTHS) : from;
  const { rows, rates } = await loadSpendingRows(db, workspaceId, currency, lower, earlier(monthEnd(month) > today ? monthEnd(month) : today, "2100-12-31"));
  return summarizeMonth(rows, rates, currency, month, today);
}
