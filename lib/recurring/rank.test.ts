import { expect, it, vi } from "vitest";

vi.mock("react", async original => ({ ...await original<typeof import("react")>(), cache: <T,>(fn: T) => fn }));
const { rankSuggestions } = await import("@/lib/finance/recurring");

const suggestion = (label: string, low: bigint, high: bigint, occurrences = 3, more: { payeePayments?: number; cadence?: "weekly" | "monthly"; meaning?: string } = {}) => ({ evidence: [{ meaning: more.meaning ?? null }],
  series: { label, currencyCode: "EUR", cadence: more.cadence ?? "monthly" as const, occurrences, observedOccurrences: occurrences, payeePayments: more.payeePayments ?? occurrences, amountMinMinor: low, amountMaxMinor: high } });

it("leads with one steady suggestion per merchant and keeps the rest under Less likely", () => {
  const rent = suggestion("Rent", -90000n, -90000n, 12);
  const weekly = suggestion("ALDI SUED", -2000n, -2000n, 3), monthly = suggestion("aldi sued", -2000n, -2000n, 4);
  const groceries = suggestion("Rewe", -9000n, -1500n, 20);
  const { likely, lessLikely } = rankSuggestions([groceries, weekly, rent, monthly]);
  expect(likely).toEqual([rent, monthly]);
  expect(lessLikely).toEqual(expect.arrayContaining([weekly, groceries]));
  expect(lessLikely).toHaveLength(2);
});

it("does not call a small price change unlikely", () => {
  const gym = suggestion("Gym", -3300n, -3000n, 6);
  expect(rankSuggestions([gym]).likely).toEqual([gym]);
});

it("does not call a shop a bill because a few of its many payments line up", () => {
  const shop = suggestion("Market", -5200n, -4800n, 6, { payeePayments: 40, cadence: "weekly" }), kiosk = suggestion("Kiosk", -450n, -450n, 7, { payeePayments: 30, cadence: "weekly" });
  const membership = suggestion("Shop membership", -899n, -899n, 6, { payeePayments: 40 });
  const { likely, sure, lessLikely } = rankSuggestions([shop, kiosk, membership]);
  expect(likely).toEqual([membership]);
  expect(sure).toEqual([]);
  expect(lessLikely).toEqual(expect.arrayContaining([shop, kiosk]));
});

it("only counts incoming money as regular when it was earned", () => {
  const salary = suggestion("Employer", 280000n, 280000n, 6, { meaning: "earned" }), friend = suggestion("Friend", 3500n, 3500n, 6, { meaning: "back" });
  expect(rankSuggestions([salary, friend])).toMatchObject({ sure: [salary], lessLikely: [friend] });
});

it("asks about changing amounts until they came often enough", () => {
  const visits = suggestion("Market", -3400n, -3100n, 3), power = suggestion("Power", -6900n, -6400n, 8), rent = suggestion("Rent", -98000n, -98000n, 3);
  const { likely, sure } = rankSuggestions([visits, power, rent]);
  expect(likely).toHaveLength(3);
  expect(sure).toEqual([rent, power]);
});
