import { afterEach, expect, it, vi } from "vitest";
import { evaluatePlanForWorkspace } from "./model";
import { requireWorkspace } from "@/lib/auth";
import { loadBalanceEvidence } from "./balances";
import { defined } from "@/lib/testing";

const fixture = vi.hoisted(() => ({ asOf: "2026-09-28T12:00:00Z", allocations: 0, pending: false, includeAssumptions: false, debt: false, archived: false, peopleRows: [] as Record<string, unknown>[], peopleAllocations: [] as Record<string, unknown>[], preferences: null as null | { currency_code: string; safety_buffer_minor: string; daily_spending_minor: string; uncertainty_bps: number; spending_account_id: string | null; spending_starts_on: string | null; version: number } }));
vi.mock("@/lib/auth", () => ({ requireWorkspace: async () => ({ workspace: { id: "workspace", display_currency: "EUR", timezone: "Europe/Berlin" },
  supabase: { rpc: async () => ({ data: [], error: null }), from: (table: string) => {
    const filters = new Map<string, unknown>();
    const data = table === "goal_allocations" ? Array.from({ length: fixture.allocations }, (_, i) => ({ account_id: "00000000-0000-4000-8000-000000000001", amount_minor: i === 1000 ? "9999" : "1" })) : table === "accounts" ? [{ id: "00000000-0000-4000-8000-000000000001", name: "Cash", type: "checking", currency_code: "EUR", archived_at: fixture.archived ? "2026-10-01T10:00:00Z" : null }] :
      table === "balance_snapshots" ? [{ id: "balance", account_id: "00000000-0000-4000-8000-000000000001", amount_minor: "10000", currency_code: "EUR", as_of: fixture.asOf, provenance: "manual" }] :
        table === "transactions" && fixture.pending ? [{ id: "hold", account_id: "00000000-0000-4000-8000-000000000001", amount_minor: "-2000", currency_code: "EUR", posted_on: "2026-10-01", status: "pending" }] :
          table === "financial_assumptions" && fixture.includeAssumptions ? [{ account_id: "00000000-0000-4000-8000-000000000001", amount_minor: "-1000", currency_code: "EUR", cadence: "once", starts_on: "2026-10-02", ends_on: null, enabled: true, confirmed: true }] : table === "wealth_items" && fixture.debt ? [{ id: "loan", name: "Loan", kind: "debt", amount_minor: "-5000", currency_code: "EUR", as_of: "2026-10-01", payment_account_id: "00000000-0000-4000-8000-000000000001", annual_rate_text: "0", monthly_payment_minor: "2000", next_payment_on: "2026-10-01", payment_assumption_id: null, payment_transaction_id: fixture.pending ? "hold" : null, removed_at: null }] : table === "effective_transactions" ? fixture.peopleRows : table === "shared_payback_allocation_rows" ? fixture.peopleAllocations : [];
    const query = { select: () => query, in: () => query, eq: (key: string, value: unknown) => { filters.set(key, value); return query; }, is: () => query, not: () => query, maybeSingle: async () => ({ data: fixture.preferences, error: null }), order: () => query, range: async (from: number, to: number) => ({ data: data.slice(from, to + 1), error: null }),
      then: (resolve: (result: { data: unknown[]; error: null }) => unknown) => {
        const assumptions = [true, false].map(confirmed => ({ account_id: "00000000-0000-4000-8000-000000000001", amount_minor: "-1000", currency_code: "EUR", cadence: "once", starts_on: "2026-10-02", ends_on: null, enabled: true, confirmed }));
        return Promise.resolve({ data: table === "financial_assumptions" && fixture.includeAssumptions ? assumptions.filter(item => filters.get("confirmed") === undefined || item.confirmed === filters.get("confirmed")) : data.slice(0, 1000), error: null }).then(resolve);
      } };
    return query;
  } },
}) }));
afterEach(() => vi.useRealTimers());
async function evaluatePlan(horizonDays = 30) {
  const { supabase, workspace } = await requireWorkspace();
  return evaluatePlanForWorkspace(supabase, workspace, horizonDays);
}

it("reuses the page's in-flight evidence without scanning the ledger and wealth again", async () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-01T12:00:00Z"));
  const { supabase, workspace } = await requireWorkspace();
  const balanceEvidence = Promise.resolve(await loadBalanceEvidence(supabase, workspace.id, new Date().toISOString()));
  const queries = vi.spyOn(supabase, "from");
  const result = await evaluatePlanForWorkspace(supabase, workspace, 30, undefined, { balanceEvidence, wealth: Promise.resolve([]) });
  expect(result.input.missingInputs).not.toContain("balance:00000000-0000-4000-8000-000000000001:stale");
  expect(queries.mock.calls.map(([table]) => table).filter(table => ["accounts", "balance_snapshots", "transactions", "transaction_link_fees", "wealth_items"].includes(table))).toEqual([]);
});

it("uses confirmed recurring assumptions rather than unreviewed inferences", async () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-01T12:00:00Z"));
  fixture.asOf = "2026-10-01T08:00:00Z"; fixture.includeAssumptions = true;
  try { expect((await evaluatePlan(30)).input.events).toHaveLength(1); }
  finally { fixture.includeAssumptions = false; fixture.asOf = "2026-09-28T12:00:00Z"; }
});

it("funds a forecast from an older balance plus later recorded activity", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-01T12:00:00Z"));
  const result = await evaluatePlan(30);
  expect(defined(result.input.accounts[0]).balanceMinor).not.toBeNull();
  expect(result.input.missingInputs).not.toContain("balance:00000000-0000-4000-8000-000000000001:stale");
});

it("deducts negative pending book-balance holds once", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-01T12:00:00Z"));
  fixture.asOf = "2026-10-01T08:00:00Z";
  fixture.pending = true;
  try {
    const result = await evaluatePlan(30);
    expect(result.available).toMatchObject({ status: "available", amountMinor: 8000n });
  } finally { fixture.pending = false; fixture.asOf = "2026-09-28T12:00:00Z"; }
});

it("uses an exact current balance and Berlin calendar date", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-09-30T22:30:00Z"));
  fixture.asOf = "2026-09-30T22:15:00Z";
  const result = await evaluatePlan(30);
  expect(result.input.startDate).toBe("2026-10-01");
  expect(defined(result.input.accounts[0]).balanceMinor).toBe(10000n);
  expect(result.available).toMatchObject({ status: "available", amountMinor: 10000n });
  fixture.asOf = "2026-09-28T12:00:00Z";
});

it("funds debt repayments from liquid cash and consumes a linked pending hold once", async () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-01T12:00:00Z"));
  fixture.asOf = "2026-10-01T08:00:00Z"; fixture.debt = true;
  try {
    const result = await evaluatePlan(30);
    expect(result.input.accounts).toHaveLength(1);
    expect(result.input.events).toMatchObject([{ accountId: "00000000-0000-4000-8000-000000000001", date: "2026-10-01", expectedMinor: -2000n }]);
    expect(result.available).toMatchObject({ status: "available", amountMinor: 8000n });
    fixture.pending = true;
    const held = await evaluatePlan(30);
    expect(held.input.events).toEqual([]);
    expect(held.available).toMatchObject({ status: "available", amountMinor: 8000n });
  } finally { fixture.debt = false; fixture.pending = false; fixture.asOf = "2026-09-28T12:00:00Z"; }
});

it("protects the buffer once and adds only the explicitly estimated variable spending", async () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-01T12:00:00Z"));
  fixture.asOf = "2026-10-01T08:00:00Z";
  fixture.preferences = { currency_code: "EUR", safety_buffer_minor: "500", daily_spending_minor: "1000", uncertainty_bps: 1000, spending_account_id: "00000000-0000-4000-8000-000000000001", spending_starts_on: "2026-10-01", version: 2 };
  try {
    const result = await evaluatePlan(2);
    expect(result.forecast).toMatchObject({ status: "available", days: [{ expectedMinor: 9000n, conservativeMinor: 8900n }, { expectedMinor: 8000n, conservativeMinor: 7800n }] });
    expect(result.available).toMatchObject({ status: "available", amountMinor: 7300n, limitingDate: "2026-10-02" });
    expect(result.input.workspaceBufferMinor).toBe(500n);
    expect(result.input.accounts.every(account => !account.safetyBufferMinor)).toBe(true);
    fixture.preferences.currency_code = "USD";
    expect((await evaluatePlan(2)).available.status).toBe("unavailable");
  } finally { fixture.preferences = null; fixture.asOf = "2026-09-28T12:00:00Z"; }
});

it("keeps archived account evidence while excluding its cash and surfacing linked obligations", async () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-01T12:00:00Z"));
  fixture.archived = true; fixture.includeAssumptions = true; fixture.asOf = "2026-10-01T08:00:00Z";
  try {
    const result = await evaluatePlan(30);
    expect(result.input.accounts).toEqual([]);
    expect(result.available.status).toBe("unavailable");
    expect(result.input.missingInputs).toContain("assumption account");
  } finally { fixture.archived = false; fixture.includeAssumptions = false; fixture.asOf = "2026-09-28T12:00:00Z"; }
});

it("shows money owed by people apart from usable cash", async () => {
  fixture.peopleRows = [
    { id: "ali-share", parent_transaction_id: "dinner", person_id: "00000000-0000-4000-8000-0000000000aa", amount_minor: "-3000", currency_code: "EUR", posted_on: "2026-09-27", refund_of_id: null },
    { id: "sara-share", parent_transaction_id: "dinner", person_id: "00000000-0000-4000-8000-0000000000bb", amount_minor: "-3000", currency_code: "EUR", posted_on: "2026-09-27", refund_of_id: null },
  ];
  try {
    const result = await evaluatePlan(30);
    expect(result.peopleOwed).toMatchObject({
      byCurrency: [{ currencyCode: "EUR", owedToYouMinor: "6000", youOweMinor: "0", netMinor: "6000", convertedNetMinor: "6000" }],
      netConvertedMinor: "6000", missingCurrencies: [], countedInUsableCash: false,
    });
    expect(result.available).toMatchObject({ status: "available", amountMinor: 10000n });
  } finally { fixture.peopleRows = []; fixture.peopleAllocations = []; }
});

it("includes reservations beyond the Supabase first-page limit", async () => {
  fixture.allocations = 1001;
  try {
    expect(defined((await evaluatePlan()).input.accounts[0]).reservedMinor).toBe(10999n);
  } finally { fixture.allocations = 0; }
});
