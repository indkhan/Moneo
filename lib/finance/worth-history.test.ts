import { expect, it } from "vitest";
import { rateBook } from "./fx";
import type { NetWorthPoint } from "./net-worth";
import { worthDates, worthHistory, worthOf } from "./worth-history";

const point = (values: Partial<NetWorthPoint>): NetWorthPoint => ({ date: "2026-05-01", accounts: new Map(), assets: new Map(), debts: new Map(), transit: new Map(), people: new Map(), known: true, uncertain: [], ...values });

it("splits a day into parts that add up to the net worth, counting each loan once and only under people", () => {
  const [day] = worthHistory([point({
    accounts: new Map([["EUR", 100_00n]]), transit: new Map([["EUR", 5_00n]]), people: new Map([["EUR", 30_00n], ["USD", -10_00n]]),
    assets: new Map([["EUR", 80_00n]]), debts: new Map([["EUR", -20_00n], ["USD", -10_00n]]),
    itemValues: new Map([["loan", { currency: "EUR", minor: 15_00n }], ["bike", { currency: "EUR", minor: 5_00n }], ["fund", { currency: "EUR", minor: 30_00n }]]),
  })], rateBook([{ id: "r", from_currency: "USD", to_currency: "EUR", rate_text: "0.5", rate_date: "2026-05-01", source: "synthetic" }], "EUR"), { loans: new Set(["loan"]), things: new Set(["bike"]) });
  expect(day).toMatchObject({ cash: "10500", invested: "3000", people: "4000", things: "500", debts: "-2000" });
  expect(day && worthOf(day)).toBe(160_00n);
});

it("reads every recent day and one a week before that, always ending today", () => {
  const dates = worthDates("2025-05-01", "2026-05-01", 30);
  expect(dates.at(-1)).toBe("2026-05-01");
  expect(dates.at(-31)).toBe("2026-04-01");
  expect(dates.at(-32)).toBe("2026-03-25");
  expect(worthDates("2026-05-09", "2026-05-01")).toEqual(["2026-05-01"]);
});
