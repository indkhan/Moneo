import { expect, it } from "vitest";
import { rateBook } from "@/lib/finance/fx";
import { monthlyFlow } from "./monthly-flow";

const book = rateBook([{ id: "r", from_currency: "USD", to_currency: "EUR", rate_text: "0.5", rate_date: "2026-01-01", source: "synthetic" }], "EUR");
const row = (posted_on: string, amount_minor: string, currency_code = "EUR", kind = "ordinary") => ({ posted_on, amount_minor, currency_code, kind });
const rows = [row("2026-10-31", "-500"), row("2026-11-01", "-9007199254740993"), row("2026-11-30", "200000"), row("2026-11-15", "-300", "USD"), row("2026-11-16", "-4", "CHF"), row("2026-12-05", "-700")];

it("totals only the chosen month in one currency, names what has no rate, while the bars keep the whole year", () => {
  const flow = monthlyFlow(rows, { today: "2026-12-23", from: "2026-11-01", to: "2026-11-30", book });
  expect(flow.totals).toEqual({ in: "200000", out: "9007199254741143" });
  expect(flow.missing).toEqual(["CHF"]);
  expect(flow.selected).toBe("2026-11");
  expect(flow.months.map(month => month.key)).toHaveLength(12);
  expect(flow.months.at(-1)).toMatchObject({ key: "2026-12", out: "700" });
  expect(flow.months.at(-3)).toMatchObject({ key: "2026-10", from: "2026-10-01", to: "2026-10-31", out: "500" });
});

it("moves the year back to reach a month further away and marks no month for a partial range", () => {
  const flow = monthlyFlow([row("2024-02-29", "-100")], { today: "2026-12-23", from: "2024-02-10", to: "2024-02-29", book });
  expect(flow.months.at(-1)).toMatchObject({ key: "2024-02", to: "2024-02-29", out: "100" });
  expect(flow.selected).toBeNull();
});

it("takes money back off what went out instead of counting it as earned", () => {
  const flow = monthlyFlow([row("2026-11-03", "-8400"), row("2026-11-03", "3450", "EUR", "refund"), row("2026-11-25", "210000")], { today: "2026-11-30", from: "2026-11-01", to: "2026-11-30", book });
  expect(flow.totals).toEqual({ in: "210000", out: "4950" });
});
