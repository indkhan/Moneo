import { availableToSpend, forecastDaily, usableForecastInput, type ForecastInput } from "./calculations";
import { convertFx } from "./fx";
import { monthEndBefore, netWorth, type NetWorthPoint } from "./net-worth";

export type RibbonDay = { date: string; minor: string; low?: string; high?: string };
export type RibbonEvent = { date: string; accountId: string; name: string; minor: string };
export type RibbonSeries = { nowMinor: string; past: RibbonDay[]; future: RibbonDay[]; monthChangeMinor: string | null };
export type Ribbon = {
  today: string; currency: string; events: RibbonEvent[]; leftOut: string[];
  worth: RibbonSeries | null; cash: RibbonSeries | null; free: (RibbonSeries & { limitingDate: string }) | null;
};
type Rate = { from_currency: string; rate_text: string; rate_date: string; source: string };

function atLatestRate(rates: Rate[], currency: string) {
  return (amounts: Iterable<readonly [string, bigint]>) => {
    let total = 0n;
    for (const [from, amountMinor] of amounts) {
      if (from === currency) { total += amountMinor; continue; }
      const rate = rates.find(row => row.from_currency === from);
      if (!rate) continue;
      const result = convertFx({ amountMinor, from, to: currency, rate: rate.rate_text, source: rate.source, date: String(rate.rate_date).slice(0, 10) });
      if (result.status === "available") total += result.converted.amountMinor;
    }
    return total;
  };
}

export function buildRibbon({ today, currency, points, rates, accountCurrencies, worthNowMinor, worthMonthChangeMinor, plan }: {
  today: string; currency: string; points: NetWorthPoint[]; rates: Rate[]; accountCurrencies: Map<string, string>;
  worthNowMinor: bigint | null; worthMonthChangeMinor: bigint | null; plan: ForecastInput | null;
}): Ribbon {
  const convert = atLatestRate(rates, currency);
  const known = points.filter(point => point.known && point.date < today);
  const monthStart = monthEndBefore(today, 0);
  const changeSince = (past: RibbonDay[], now: bigint) => {
    const base = past.find(day => day.date === monthStart);
    return base ? (now - BigInt(base.minor)).toString() : null;
  };
  const worth = worthNowMinor === null ? null : {
    nowMinor: worthNowMinor.toString(), monthChangeMinor: worthMonthChangeMinor?.toString() ?? null, future: [],
    past: [...known.map(point => ({ date: point.date, minor: convert(netWorth(point)).toString() })), { date: today, minor: worthNowMinor.toString() }],
  };
  const usable = plan && usableForecastInput(plan);
  const forecast = usable && forecastDaily(usable.input), available = usable && availableToSpend(usable.input);
  if (!usable || forecast?.status !== "available" || available?.status !== "available") return { today, currency, events: [], leftOut: usable?.excluded ?? [], worth, cash: null, free: null };
  const included = new Set(usable.input.accounts.map(account => account.id)), opening = forecast.opening.conservativeMinor;
  const past = known.map(point => ({ date: point.date, minor: convert([...point.accountValues ?? []].flatMap(([id, amount]) => {
    const from = accountCurrencies.get(id);
    return from && included.has(id) ? [[from, amount] as const] : [];
  })).toString() }));
  const now = { date: today, minor: opening.toString() };
  const ahead = forecast.days.filter(day => day.date > today);
  const freeMinor = available.amountMinor, lowest = [forecast.opening, ...forecast.days].find(day => day.date === available.limitingDate);
  const protectedMinor = (lowest?.conservativeMinor ?? opening) - freeMinor;
  return {
    today, currency, leftOut: usable.excluded, worth,
    events: usable.input.events.filter(event => event.source !== "estimated" && event.date >= today).sort((a, b) => a.date.localeCompare(b.date))
      .map(event => ({ date: event.date, accountId: event.accountId, name: event.name ?? "", minor: event.expectedMinor.toString() })),
    cash: { nowMinor: opening.toString(), monthChangeMinor: changeSince(past, opening), past: [...past, now],
      future: [{ ...now, low: now.minor, high: now.minor }, ...ahead.map(day => ({ date: day.date, minor: day.expectedMinor.toString(), low: day.conservativeMinor.toString(), high: day.optimisticMinor.toString() }))] },
    free: { nowMinor: freeMinor.toString(), monthChangeMinor: null, past: [], limitingDate: available.limitingDate,
      future: [{ date: today, minor: (opening - protectedMinor).toString() }, ...ahead.map(day => ({ date: day.date, minor: (day.conservativeMinor - protectedMinor).toString() }))] },
  };
}
