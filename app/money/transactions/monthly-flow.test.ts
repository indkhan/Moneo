import { expect, it } from "vitest";
import { monthlyFlow } from "./monthly-flow";

const row = (posted_on: string, amount_minor: string, currency_code = "EUR") => ({ posted_on, amount_minor, currency_code });
const rows = [row("2026-10-31", "-500"), row("2026-11-01", "-9007199254740993"), row("2026-11-30", "200000"), row("2026-11-15", "-300", "USD"), row("2026-12-05", "-700")];

it("totals only the chosen month, exactly and per currency, while the bars keep the whole year", () => {
  const flow = monthlyFlow(rows, { today: "2026-12-23", from: "2026-11-01", to: "2026-11-30", currency: "EUR" });
  expect(flow.totals).toEqual({ in: "200000", out: "9007199254740993" });
  expect(flow.others).toEqual([{ currency: "USD", in: "0", out: "300" }]);
  expect(flow.selected).toBe("2026-11");
  expect(flow.months.map(month => month.key)).toHaveLength(12);
  expect(flow.months.at(-1)).toMatchObject({ key: "2026-12", out: "700" });
  expect(flow.months.at(-3)).toMatchObject({ key: "2026-10", from: "2026-10-01", to: "2026-10-31", out: "500" });
});

it("moves the year back to reach a month further away and marks no month for a partial range", () => {
  const flow = monthlyFlow([row("2024-02-29", "-100")], { today: "2026-12-23", from: "2024-02-10", to: "2024-02-29", currency: "EUR" });
  expect(flow.months.at(-1)).toMatchObject({ key: "2024-02", to: "2024-02-29", out: "100" });
  expect(flow.selected).toBeNull();
});
