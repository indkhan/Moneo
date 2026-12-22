type FlowRow = { posted_on: string; amount_minor: string; currency_code: string };
type Sums = { in: bigint; out: bigint };
const MONTHS = 12;

const monthsBefore = (month: string, count: number) => {
  const date = new Date(`${month}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() - count);
  return date.toISOString().slice(0, 7);
};
const lastDay = (month: string) => {
  const date = new Date(`${month}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + 1, 0);
  return date.toISOString().slice(0, 10);
};
const add = (sums: Sums, minor: bigint) => { if (minor > 0n) sums.in += minor; else sums.out -= minor; };
const shown = (sums: Sums) => ({ in: sums.in.toString(), out: sums.out.toString() });

export function monthlyFlow(rows: FlowRow[], { today, from, to, currency }: { today: string; from?: string; to?: string; currency: string }) {
  const thisMonth = today.slice(0, 7), wanted = (to ?? today).slice(0, 7);
  const last = wanted > thisMonth || wanted < monthsBefore(thisMonth, MONTHS - 1) ? wanted : thisMonth;
  const keys = Array.from({ length: MONTHS }, (_, index) => monthsBefore(last, MONTHS - 1 - index));
  const start = `${keys[0]}-01`, end = lastDay(last);
  const first = from ?? (to ? undefined : start), final = to ?? (from ? undefined : end);
  const months = new Map(keys.map(key => [key, { in: 0n, out: 0n }])), totals = new Map<string, Sums>();
  for (const row of rows) {
    const minor = BigInt(row.amount_minor), month = months.get(row.posted_on.slice(0, 7));
    if (month && row.currency_code === currency) add(month, minor);
    if ((first && row.posted_on < first) || (final && row.posted_on > final)) continue;
    const sums = totals.get(row.currency_code) ?? { in: 0n, out: 0n };
    add(sums, minor);
    totals.set(row.currency_code, sums);
  }
  const month = from?.slice(0, 7);
  return {
    readFrom: from || to ? (from && from > start ? start : from) : start,
    readTo: from || to ? (to && to < end ? end : to) : end,
    months: [...months].map(([key, sums]) => ({ key, from: `${key}-01`, to: lastDay(key), ...shown(sums) })),
    totals: shown(totals.get(currency) ?? { in: 0n, out: 0n }),
    others: [...totals].filter(([code]) => code !== currency).map(([code, sums]) => ({ currency: code, ...shown(sums) })),
    selected: month && from === `${month}-01` && to === lastDay(month) ? month : null,
  };
}
