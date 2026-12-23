import fc from "fast-check";
import { expect, test } from "vitest";
import { balanceWindows, coveredTransaction, resolveBalances, type BalanceSnapshot, type BalanceTransaction } from "./balances";

const NOW = "2026-12-20T15:00:00.000Z", ZONES = ["UTC", "Europe/Berlin", "Pacific/Kiritimati", "America/Los_Angeles"];
const instant = fc.integer({ min: Date.parse("2026-11-01T00:00:00Z"), max: Date.parse("2026-12-22T00:00:00Z") }).map(time => new Date(time).toISOString());
const account = fc.constantFrom("a", "b", "c");
const row = fc.record({ account_id: account, amount: fc.integer({ min: -50_000, max: 50_000 }), at: instant, timed: fc.boolean(), status: fc.constantFrom("posted", "posted", "pending") });
const snapshot = fc.record({ account_id: account, amount: fc.integer({ min: 0, max: 900_000 }), as_of: instant, kind: fc.constantFrom("date_only", "after_transaction", "reviewed_activity") });

test("the sidebar's shorter ledger gives every account the balance the whole ledger gives", () => {
  fc.assert(fc.property(fc.array(row, { maxLength: 40 }), fc.array(snapshot, { maxLength: 6 }), fc.constantFrom(...ZONES), (rows, dated, timeZone) => {
    const ledger = rows.map(({ account_id, amount, at, timed, status }, index): BalanceTransaction => ({ id: `t${index}`, account_id, amount_minor: String(amount), currency_code: "EUR", posted_on: at.slice(0, 10),
      posted_at: timed ? at : null, status, version: 1 }));
    const snapshots = dated.map(({ account_id, amount, as_of, kind }, index): BalanceSnapshot => ({ id: `s${index}`, account_id, amount_minor: String(amount), currency_code: "EUR", as_of, provenance: "manual", boundary_kind: kind,
      covered_transactions: kind === "reviewed_activity" ? ledger.filter(item => item.account_id === account_id && item.status === "posted" && item.posted_on === as_of.slice(0, 10)).map(coveredTransaction) : null }));
    const accounts = ["a", "b", "c"].map(id => ({ id, name: id, currency_code: "EUR" }));
    const from = new Map(balanceWindows(accounts, snapshots, NOW).map(item => [item.accountId, item.from]));
    const recent = ledger.filter(item => { const day = from.get(item.account_id); return day !== undefined && (item.posted_on >= day || (item.posted_at ?? "") >= day); });
    const balances = (given: BalanceTransaction[]) => resolveBalances(accounts, snapshots, given, NOW, timeZone).map(item => item.balance);
    expect(balances(recent)).toEqual(balances(ledger));
  }), { numRuns: 400 });
});
