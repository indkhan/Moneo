import { expect, it, vi } from "vitest";
import { latestPublishedDate, parseOfficialRates, refreshExchangeRates } from "./exchange-rates";

const file = `<Cube><Cube time="2026-12-22"><Cube currency="USD" rate="1.0690"/><Cube currency="INR" rate="99.1975"/></Cube><Cube time='2026-12-21'><Cube currency='USD' rate='1.07'/></Cube></Cube>`;
const database = (used: { currency_code: string; last_official_on: string | null }[]) => {
  const saved: unknown[] = [];
  return { saved, db: { rpc: async () => ({ data: used, error: null }), from: () => ({ upsert: async (rows: unknown[]) => { saved.push(...rows); return { error: null }; } }) } as never };
};
const answering = () => vi.fn<typeof fetch>(async () => new Response(file));
const now = new Date("2026-12-22T18:00:00Z");

it("reads every day and currency of the published file", () => {
  expect(parseOfficialRates(file)).toEqual([{ currency: "USD", date: "2026-12-22", rate: "1.0690" }, { currency: "INR", date: "2026-12-22", rate: "99.1975" }, { currency: "USD", date: "2026-12-21", rate: "1.07" }]);
});

it("expects the last working day's rates, and today's only once they are out", () => {
  expect(latestPublishedDate(new Date("2026-12-22T09:00:00Z"))).toBe("2026-12-21");
  expect(latestPublishedDate(new Date("2026-12-22T15:30:00Z"))).toBe("2026-12-22");
  expect(latestPublishedDate(new Date("2026-12-20T18:00:00Z"))).toBe("2026-12-18");
  expect(latestPublishedDate(new Date("2026-12-21T09:00:00Z"))).toBe("2026-12-18");
});

it("contacts nobody while one currency is used, or rates are already up to date", async () => {
  const fetcher = answering();
  expect(await refreshExchangeRates(database([{ currency_code: "USD", last_official_on: null }]).db, "w", { now, fetcher })).toEqual({ added: 0 });
  expect(await refreshExchangeRates(database([{ currency_code: "EUR", last_official_on: null }, { currency_code: "USD", last_official_on: "2026-12-22" }, { currency_code: "PKR", last_official_on: null }]).db, "w", { now, fetcher })).toEqual({ added: 0 });
  expect(fetcher).not.toHaveBeenCalled();
});

it("saves only days it does not have, for the currencies in use, from a file that names none of them", async () => {
  const fetcher = answering(), { db, saved } = database([{ currency_code: "EUR", last_official_on: null }, { currency_code: "USD", last_official_on: "2026-12-21" }]);
  expect(await refreshExchangeRates(db, "w", { now, fetcher })).toEqual({ added: 1 });
  expect(saved).toEqual([expect.objectContaining({ from_currency: "EUR", to_currency: "USD", rate_text: "1.0690", rate_date: "2026-12-22" })]);
  expect(String(fetcher.mock.calls[0]?.[0])).toBe("https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml");
});

it("reads the whole history for a currency seen for the first time", async () => {
  const fetcher = answering(), { db, saved } = database([{ currency_code: "EUR", last_official_on: null }, { currency_code: "USD", last_official_on: null }]);
  await refreshExchangeRates(db, "w", { now, fetcher });
  expect(saved).toHaveLength(2);
  expect(String(fetcher.mock.calls[0]?.[0])).toContain("eurofxref-hist.xml");
});
