import type { RateBook } from "@/lib/finance/fx";
import { dayTime } from "@/lib/finance/calendar";

type FlowRow = { posted_on: string; amount_minor: string; currency_code: string; kind: string };
type Sums = { in: bigint; out: bigint };
const MONTHS = 12;

const monthsBefore = (month: string, count: number) => {
  const date = new Date(dayTime(`${month}-01`));
  date.setUTCMonth(date.getUTCMonth() - count);
  return date.toISOString().slice(0, 7);
};
const lastDay = (month: string) => {
  const date = new Date(dayTime(`${month}-01`));
  date.setUTCMonth(date.getUTCMonth() + 1, 0);
  return date.toISOString().slice(0, 10);
};
const add = (sums: Sums, minor: bigint, kind: string) => { if (minor > 0n && kind !== "refund") sums.in += minor; else sums.out -= minor; };
const shown = (sums: Sums) => ({ in: sums.in.toString(), out: sums.out.toString() });

export function monthlyFlow(rows: FlowRow[], { today, from, to, book }: { today: string; from?: string; to?: string; book: RateBook }) {
  const thisMonth = today.slice(0, 7), wanted = (to ?? today).slice(0, 7);
  const last = wanted > thisMonth || wanted < monthsBefore(thisMonth, MONTHS - 1) ? wanted : thisMonth;
  const keys = Array.from({ length: MONTHS }, (_, index) => monthsBefore(last, MONTHS - 1 - index));
  const start = `${keys[0]}-01`, end = lastDay(last);
  const first = from ?? (to ? undefined : start), final = to ?? (from ? undefined : end);
  const months = new Map(keys.map(key => [key, { in: 0n, out: 0n }])), totals: Sums = { in: 0n, out: 0n }, missing = new Set<string>();
  for (const row of rows) {
    const minor = book.total([[row.currency_code, BigInt(row.amount_minor)]], row.posted_on, missing), month = months.get(row.posted_on.slice(0, 7));
    if (month) add(month, minor, row.kind);
    if ((first && row.posted_on < first) || (final && row.posted_on > final)) continue;
    add(totals, minor, row.kind);
  }
  const month = from?.slice(0, 7);
  return {
    readFrom: from || to ? (from && from > start ? start : from) : start,
    readTo: from || to ? (to && to < end ? end : to) : end,
    months: [...months].map(([key, sums]) => ({ key, from: `${key}-01`, to: lastDay(key), ...shown(sums) })),
    totals: shown(totals),
    missing: [...missing],
    selected: month && from === `${month}-01` && to === lastDay(month) ? month : null,
  };
}
