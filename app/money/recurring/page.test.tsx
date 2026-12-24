import { expect, it, vi } from "vitest";
import { STOCK_STATE } from "@/lib/customize/document";
import { renderToReadableStream } from "react-dom/server";

vi.mock("./detected", () => ({ DetectedPatterns: () => null }));
vi.mock("./occurrences", () => ({ OccurrenceReview: () => null }));
vi.mock("./review", () => ({ RecurringReview: () => null }));
vi.mock("@/app/plan/history", () => ({ PlanningHistory: () => null }));
vi.mock("@/lib/finance/price-changes", () => ({ loadPriceChanges: async () => new Map() }));
vi.mock("@/lib/customize/store", () => ({ loadCustomization: async () => STOCK_STATE }));
const schedules = [
  { id: "a", name: "Streaming", account_id: "acc", amount_minor: "-1299", currency_code: "EUR", cadence: "monthly", starts_on: "2026-01-20", ends_on: null, schedule_anchor_on: null, source: "recurring_confirmed", confirmed: true, enabled: true, version: 1 },
  { id: "b", name: "Gym", account_id: "acc", amount_minor: "-1000", currency_code: "EUR", cadence: "weekly", starts_on: "2026-10-12", ends_on: null, schedule_anchor_on: null, source: "user", confirmed: true, enabled: true, version: 1 },
  { id: "c", name: "Old plan", account_id: null, amount_minor: "-500", currency_code: "EUR", cadence: "monthly", starts_on: "2025-01-01", ends_on: "2025-06-01", schedule_anchor_on: null, source: "user", confirmed: true, enabled: true, version: 1 },
];
const query = (data: unknown[]) => { const q = { select: () => q, eq: () => q, is: () => q, in: () => q, order: () => q, limit: () => q, then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data, error: null }).then(resolve) }; return q; };
vi.mock("@/lib/auth", () => ({ requireWorkspace: async () => ({ workspace: { id: "w", locale: "en-GB", display_currency: "EUR", timezone: "UTC" },
  supabase: { rpc: async () => ({ data: [], error: null }), from: (table: string) => query(table === "accounts" ? [{ id: "acc", name: "Checking" }] : schedules) } }) }));
const { default: BillsPage } = await import("./page");

it("lists bills by next date with an exact monthly total that leaves ended ones out", async () => {
  vi.useFakeTimers({ now: new Date("2026-10-16T12:00:00Z"), toFake: ["Date"] });
  const stream = await renderToReadableStream(await BillsPage());
  await stream.allReady;
  const html = (await new Response(stream).text()).replaceAll("<!-- -->", "");
  vi.useRealTimers();
  expect(html.indexOf("Gym")).toBeLessThan(html.indexOf("Streaming"));
  expect(html).toContain("19 Oct"); expect(html).toContain("20 Oct");
  expect(html).toContain("Ended");
  expect(html).toMatch(/[-−]€56\.32/);
});
