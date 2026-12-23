import type { RateBook } from "./fx";
import type { NetWorthPoint } from "./net-worth";
import { dayTime } from "./calendar";

export type WorthDay = { date: string; cash: string; invested: string; people: string; things: string; debts: string; uncertain?: string };

export function worthDates(earliest: string, today: string, dailyDays = 366) {
  const day = 86400000, end = dayTime(today), start = Math.min(dayTime(earliest), end), dates: string[] = [];
  for (let time = end; time >= start; time -= time > end - dailyDays * day ? day : 7 * day) dates.push(new Date(time).toISOString().slice(0, 10));
  return dates.reverse();
}

export function worthHistory(points: NetWorthPoint[], book: RateBook, items: { loans: Set<string>; things: Set<string> }): WorthDay[] {
  return points.filter(point => point.known).map(point => {
    const convert = (amounts: Iterable<readonly [string, bigint]>) => book.total(amounts, point.date);
    const held = [...point.itemValues ?? []], worthOfItems = (ids: Set<string>, keep: (minor: bigint) => boolean) => convert(held.filter(([id, value]) => ids.has(id) && keep(value.minor)).map(([, value]) => [value.currency, value.minor] as const));
    const lent = convert([...point.people].filter(([, minor]) => minor > 0n)) + worthOfItems(items.loans, minor => minor > 0n), borrowed = convert([...point.people].filter(([, minor]) => minor < 0n)) + worthOfItems(items.loans, minor => minor < 0n);
    const things = worthOfItems(items.things, minor => minor > 0n);
    return { date: point.date, cash: (convert(point.accounts) + convert(point.transit)).toString(), invested: (convert(point.assets) - lent - things).toString(), people: (lent + borrowed).toString(), things: things.toString(),
      debts: (convert(point.debts) - borrowed).toString(), ...(point.uncertain.length ? { uncertain: point.uncertain.join(". ") } : {}) };
  });
}

export const worthOf = (day: Omit<WorthDay, "date" | "uncertain">) => [day.cash, day.invested, day.people, day.things, day.debts].reduce((sum, minor) => sum + BigInt(minor), 0n);
