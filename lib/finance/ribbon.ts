import { availableToSpend, forecastDaily, openingBalance, usableForecastInput, type ForecastInput } from "./calculations";
import type { RateBook } from "./fx";
import { monthEndBefore, netWorth, type NetWorthPoint } from "./net-worth";

export type RibbonDay = { date: string; minor: string; low?: string; high?: string };
type RibbonEvent = { date: string; accountId: string; name: string; minor: string };
type RibbonSeries = { nowMinor: string; past: RibbonDay[]; future: RibbonDay[]; monthChangeMinor: string | null };
export type Ribbon = {
  today: string; currency: string; events: RibbonEvent[]; leftOut: string[];
  worth: RibbonSeries | null; cash: RibbonSeries | null; free: (RibbonSeries & { limitingDate: string }) | null;
};

export function buildRibbon({ today, points, book, accountCurrencies, worthNowMinor, worthMonthChangeMinor, plan }: {
  today: string; points: NetWorthPoint[]; book: RateBook; accountCurrencies: Map<string, string>;
  worthNowMinor: bigint | null; worthMonthChangeMinor: bigint | null; plan: ForecastInput | null;
}): Ribbon {
  const { currency } = book;
  const known = points.filter(point => point.known && point.date < today);
  const monthStart = monthEndBefore(today, 0);
  const changeSince = (past: RibbonDay[], now: bigint) => {
    const base = past.find(day => day.date === monthStart);
    return base ? (now - BigInt(base.minor)).toString() : null;
  };
  const worth = worthNowMinor === null ? null : {
    nowMinor: worthNowMinor.toString(), monthChangeMinor: worthMonthChangeMinor?.toString() ?? null, future: [],
    past: [...known.map(point => ({ date: point.date, minor: book.total(netWorth(point), point.date).toString() })), { date: today, minor: worthNowMinor.toString() }],
  };
  const usable = plan && usableForecastInput(plan);
  const leftOut = usable ? usable.excluded.filter(id => book.quote(accountCurrencies.get(id) ?? currency, today)) : [];
  const forecast = usable && forecastDaily(usable.input), available = usable && availableToSpend(usable.input);
  if (!usable || forecast?.status !== "available" || available?.status !== "available") return { today, currency, events: [], leftOut, worth, cash: null, free: null };
  const included = new Set(usable.input.accounts.map(account => account.id)), opening = forecast.opening.conservativeMinor;
  const past = known.map(point => ({ date: point.date, minor: book.total([...point.accountValues ?? []].flatMap(([id, amount]) => {
    const from = accountCurrencies.get(id);
    return from && included.has(id) ? [[from, amount] as const] : [];
  }), point.date).toString() }));
  const held = usable.input.accounts.reduce((sum, account) => account.balanceMinor === null ? sum : sum + account.balanceMinor - openingBalance(account), 0n), cashMinor = opening + held;
  const now = { date: today, minor: cashMinor.toString() };
  const ahead = forecast.days.filter(day => day.date > today);
  const freeMinor = available.amountMinor, lowest = [forecast.opening, ...forecast.days].find(day => day.date === available.limitingDate);
  const protectedMinor = (lowest?.conservativeMinor ?? opening) - freeMinor;
  return {
    today, currency, leftOut, worth,
    events: usable.input.events.filter(event => event.source !== "estimated" && event.date >= today).sort((a, b) => a.date.localeCompare(b.date))
      .map(event => ({ date: event.date, accountId: event.accountId, name: event.name ?? "", minor: event.expectedMinor.toString() })),
    cash: { nowMinor: cashMinor.toString(), monthChangeMinor: changeSince(past, cashMinor), past: [...past, now],
      future: [{ ...now, low: now.minor, high: now.minor }, ...ahead.map(day => ({ date: day.date, minor: day.expectedMinor.toString(), low: day.conservativeMinor.toString(), high: day.optimisticMinor.toString() }))] },
    free: { nowMinor: freeMinor.toString(), monthChangeMinor: null, past: [], limitingDate: available.limitingDate,
      future: [{ date: today, minor: (opening - protectedMinor).toString() }, ...ahead.map(day => ({ date: day.date, minor: (day.conservativeMinor - protectedMinor).toString() }))] },
  };
}
