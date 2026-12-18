import { expect, it } from "vitest";
import type { ReadonlyDb } from "@/lib/database";
import { loadSuggestions, priceChanges } from "./suggestions";

const account = "00000000-0000-4000-8000-0000000000a1";
const tx = (n: number, posted_on: string, amount_minor = "-1635") => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  posted_on, description: "Netto Marken-Discount", amount_minor, currency_code: "EUR", account_id: account,
  merchant_id: null, version: 1, status: "posted", kind: "ordinary", review_reasons: [],
});

function fakeDb(transactions: unknown[], stored: unknown[]) {
  const from = (table: string) => {
    const query: Record<string, unknown> = {};
    for (const name of ["select", "eq", "filter", "order", "or", "range"]) query[name] = () => query;
    query.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data: table === "transactions" ? transactions : stored, error: null }).then(resolve);
    return query;
  };
  return { from } as unknown as ReadonlyDb;
}

it("treats a quarterly candidate as already dismissed when its payments were dismissed under another cadence", async () => {
  const first = tx(1, "2026-01-10");
  const rows = [first, tx(2, "2026-04-10"), tx(3, "2026-07-10")];
  const stored = [{
    id: "00000000-0000-4000-8000-000000000099", account_id: account, normalized_label: `run:${first.id}`,
    cadence: "monthly", currency_code: "EUR", status: "dismissed", assumption_id: null, run_anchor_id: first.id,
    label: "Netto Marken-Discount", evidence_invalidated: false, evidence_baseline: null,
    recurring_series_transactions: [{ transaction_id: first.id }], assumption: null,
  }];
  const result = await loadSuggestions(fakeDb(rows, stored), { id: "w1" });
  expect(result.pending).toEqual([]);
  expect(result.reviewed).toHaveLength(1);
  expect(result.reviewed[0]?.status).toBe("dismissed");
});

it("does not raise a pending suggestion or price change for a cross-cadence confirmed overlap", async () => {
  const first = tx(10, "2026-01-10", "-1635");
  const rows = [first, tx(11, "2026-04-10", "-1635"), tx(12, "2026-07-10", "-1700")];
  const stored = [{
    id: "00000000-0000-4000-8000-000000000098", account_id: account, normalized_label: `run:${first.id}`,
    cadence: "monthly", currency_code: "EUR", status: "confirmed", assumption_id: "00000000-0000-4000-8000-000000000077", run_anchor_id: first.id,
    label: "Netto Marken-Discount", evidence_invalidated: false, evidence_baseline: null,
    recurring_series_transactions: [{ transaction_id: first.id }],
    assumption: { id: "00000000-0000-4000-8000-000000000077", name: "Netto", amount_minor: "-1635", cadence: "monthly", starts_on: "2026-04-10", source: "recurring_confirmed", confirmed: true, enabled: true, removed_at: null, category: null },
  }];
  const result = await loadSuggestions(fakeDb(rows, stored), { id: "w2" });
  expect(result.pending).toEqual([]);
  expect(priceChanges(result.candidates)).toEqual([]);
});
