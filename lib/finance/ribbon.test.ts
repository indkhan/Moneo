import { expect, it } from "vitest";
import type { ForecastInput } from "./calculations";
import { rateBook } from "./fx";
import { defined } from "@/lib/testing";
import type { NetWorthPoint } from "./net-worth";
import { buildRibbon } from "./expenditure";

const plan: ForecastInput = { startDate: "2026-10-07", horizonDays: 3, currencyCode: "EUR",
  accounts: [{ id: "checking", balanceMinor: 60000n, currencyCode: "EUR" }, { id: "savings", balanceMinor: 100000n, currencyCode: "EUR", reservedMinor: 30000n }],
  events: [{ date: "2026-10-08", accountId: "checking", expectedMinor: -50000n, name: "Rent", source: "confirmed" }, { date: "2026-10-09", accountId: "checking", expectedMinor: -1000n, source: "estimated" }] };
const point = (date: string, checking: bigint, house: bigint): NetWorthPoint => ({ date, known: true, uncertain: [], accounts: new Map([["EUR", checking + house]]), assets: new Map(), debts: new Map(), transit: new Map(), people: new Map(), accountValues: new Map([["checking", checking], ["house-loan", house]]) });
const build = (changes: Partial<Parameters<typeof buildRibbon>[0]> = {}) => buildRibbon({ today: "2026-10-07", points: [], book: rateBook([], "EUR"), accountCurrencies: new Map([["checking", "EUR"], ["savings", "EUR"], ["house-loan", "EUR"]]),
  worthNowMinor: 500000n, worthMonthChangeMinor: null, plan, ...changes });

it("frees only what is left at the tightest day after what goals have set aside", () => {
  const ribbon = build();
  expect(defined(ribbon.cash).nowMinor).toBe("160000");
  expect(defined(ribbon.free).nowMinor).toBe("79000");
  expect(defined(ribbon.free).limitingDate).toBe("2026-10-09");
  expect(ribbon.events).toEqual([{ date: "2026-10-08", accountId: "checking", name: "Rent", minor: "-50000" }]);
});

it("names an account without a balance instead of counting it as zero", () => {
  const ribbon = build({ plan: { ...plan, accounts: [...plan.accounts, { id: "cash", balanceMinor: null, currencyCode: "EUR" }, { id: "abroad", balanceMinor: null, currencyCode: "EUR" }] }, accountCurrencies: new Map([["cash", "EUR"], ["abroad", "PKR"]]) });
  expect(ribbon.leftOut).toEqual(["cash"]);
  expect(defined(ribbon.cash).nowMinor).toBe("160000");
});

it("shows no cash or free figure when no account has a known balance, and keeps net worth", () => {
  const ribbon = build({ plan: { ...plan, accounts: plan.accounts.map(account => ({ ...account, balanceMinor: null })) } });
  expect(ribbon.cash).toBeNull(); expect(ribbon.free).toBeNull();
  expect(defined(ribbon.worth).nowMinor).toBe("500000");
});

it("draws the cash history from the same accounts as the forecast, so it meets today's figure", () => {
  const ribbon = build({ points: [point("2026-09-30", 55000n, -900000n)] });
  expect(defined(ribbon.cash).past).toEqual([{ date: "2026-09-30", minor: "55000" }, { date: "2026-10-07", minor: "160000" }]);
  expect(defined(ribbon.cash).monthChangeMinor).toBe("105000");
});

it("counts money on hold as still yours, but not as free to spend", () => {
  const ribbon = build({ plan: { ...plan, accounts: plan.accounts.map(account => account.id === "checking" ? { ...account, pendingHoldMinor: 2500n } : account) } });
  expect(defined(ribbon.cash).nowMinor).toBe("160000");
  expect(defined(ribbon.free).nowMinor).toBe("76500");
});
