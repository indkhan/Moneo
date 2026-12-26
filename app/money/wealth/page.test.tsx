import { beforeEach, expect, it, vi } from "vitest";
import { renderToReadableStream } from "react-dom/server";

vi.mock("@/lib/customize/store", async () => ({ loadCustomization: async () => (await import("@/lib/customize/layout")).STOCK_STATE }));
vi.mock("@/components/app-shell", async original => ({ ...await original<typeof import("@/components/app-shell")>(), SafeForm: ({ children }: { children: React.ReactNode }) => children }));
const shared = vi.hoisted(() => ({ people: [] as { id: string; name: string }[], shares: [] as Record<string, unknown>[], reviews: [] as Record<string, unknown>[], allocations: [] as Record<string, unknown>[], repayments: [] as Record<string, unknown>[] }));
vi.mock("@/lib/finance/shared-expenses", async original => ({
  ...await original<typeof import("@/lib/finance/shared-expenses")>(),
  listSharedExpensePeople: async () => shared.people,
  listPersonLines: async () => shared.shares,
  listLoanRepayments: async () => shared.repayments,
  listSharedPaybackReviews: async () => shared.reviews,
  listSharedPaybackAllocations: async () => shared.allocations,
  listExpensePersonAccounts: async () => ({}),
  loadSharedPeopleMovements: async () => [
    ...shared.shares.filter(share => share.transactionId).map(share => ({ personId: share.personId as string, currencyCode: share.currencyCode as string, postedOn: share.postedOn as string, deltaMinor: share.originalMinor as string, source: "purchase" as const, sourceTransactionId: share.transactionId as string, shareId: share.id as string })),
    ...shared.allocations.map(allocation => ({ personId: "", currencyCode: allocation.currencyCode as string, postedOn: allocation.postedOn as string, deltaMinor: (-BigInt(allocation.amountMinor as string)).toString(), source: "payback" as const, sourceTransactionId: allocation.paymentId as string, shareId: allocation.shareId as string })),
  ],
  createSharedExpensePerson: async () => { throw new Error("not in this test"); },
  decideSharedPayback: async () => {},
  undoSharedPayback: async () => {},
}));
vi.mock("../shared-expenses/actions", () => ({ decidePaybackSafely: async () => ({}), undoPaybackAllocationSafely: async () => ({}), undoLoanRepaymentSafely: async () => ({}), addPersonAccountSafely: async () => ({}), forgetPersonAccountSafely: async () => ({}) }));
vi.mock("./actions", () => ({ saveWealthItem: async () => {}, saveWealthItemSafely: async () => ({}), saveLoanSafely: async () => ({}), removeWealthItemSafely: async () => ({}), undoWealthEventSafely: async () => ({}) }));
vi.mock("next/link", () => ({ default: "a", useLinkStatus: () => ({ pending: false }) }));
const item = (id: string, kind: string, name: string, amount_minor: string, as_of: string) => ({ id, kind, name, amount_minor, as_of, currency_code: "EUR", quantity_text: kind === "holding" ? "1" : null, unit_price_text: kind === "holding" ? "20.00" : null,
  cost_basis_minor: null, linked_account_id: null, payment_account_id: null, annual_rate_text: kind === "debt" ? "0" : null, monthly_payment_minor: null, next_payment_on: null,
  payment_assumption_id: null, payment_transaction_id: null, version: 1, removed_at: null });
const tables: Record<string, unknown[]> = {
  wealth_items: [item("fund", "holding", "Index fund", "2000", "2026-10-16"), item("loan", "debt", "Car loan", "-1500", "2026-05-01")],
  wealth_events: [{ id: "e1", item_id: "fund", before: null, after: item("fund", "holding", "Index fund", "1000", "2026-06-01"), created_at: "2026-06-01T00:00:00Z", undone_at: null }],
  balance_snapshots: [{ account_id: "acc", amount_minor: "5000", currency_code: "EUR", as_of: "2026-04-01T00:00:00Z", undone_at: null }],
  transactions: [{ id: "t1", account_id: "acc", amount_minor: "-1000", currency_code: "EUR", posted_on: "2026-10-10", posted_at: null, status: "posted", version: 1 }],
  accounts: [{ id: "acc", name: "Checking", type: "checking", currency_code: "EUR", archived_at: null }],
};
const initialTables = { ...tables };
beforeEach(() => { for (const name of Object.keys(tables)) delete tables[name]; Object.assign(tables, initialTables); });
const query = (data: unknown[]) => { const q = { select: () => q, eq: () => q, is: () => q, in: () => q, not: () => q, order: () => q, limit: () => q, range: async () => ({ data, error: null }),
  maybeSingle: async () => ({ data: data[0] ?? null, error: null }),
  then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data, error: null }).then(resolve) }; return q; };
vi.mock("@/lib/auth", () => ({ requireWorkspace: async () => ({ workspace: { id: "w", locale: "en-US", timezone: "UTC", display_currency: "EUR" },
  supabase: { rpc: async () => ({ data: [], error: null }), from: (table: string) => query(tables[table] ?? []) } }) }));
const { default: WealthPage } = await import("./page");

async function render() {
  const stream = await renderToReadableStream(await WealthPage());
  await stream.allReady;
  return (await new Response(stream).text()).replaceAll("<!-- -->", "");
}

it("adds accounts, assets and debts into one figure and keeps every change undoable", async () => {
  vi.useFakeTimers({ now: new Date("2026-10-16T12:00:00Z"), toFake: ["Date"] });
  const html = await render();
  vi.useRealTimers();
  expect(html).toMatch(/highlighter[^>]*>€45.00/);
  expect(html).toMatch(/Cash<\/dt><dd[^>]*>€40.00/);
  expect(html).toMatch(/Investments<\/dt><dd[^>]*>€20.00/);
  expect(html).toMatch(/Debts<\/dt><dd[^>]*>-€15.00/);
  expect(html).toContain('name="eventId" value="e1"');
});

it("shows the Scalable portfolio with today's move and each position's gain, and never as an editable item", async () => {
  vi.useFakeTimers({ now: new Date("2026-10-16T12:00:00Z"), toFake: ["Date"] });
  const etf = { ...item("etf", "holding", "Tech ETF", "3549", "2026-10-16"), quantity_text: "8", unit_price_text: "4.43625", cost_basis_minor: "7089" };
  tables.wealth_items = [...tables.wealth_items!, etf, item("cash", "asset", "Scalable cash", "2313", "2026-10-16")];
  tables.wealth_events = [...tables.wealth_events!, { id: "e2", item_id: "etf", before: null, after: { ...etf, amount_minor: "3600", as_of: "2026-10-15" }, created_at: "2026-10-15T08:00:00Z", undone_at: null }];
  tables.scalable_connections = [{ status: "active", last_synced_at: "2026-10-16T06:00:00Z", portfolio: { currency: "EUR", asOf: "2026-10-16", totalMinor: "5862", securitiesMinor: "3549", cryptoMinor: "0", cashMinor: "2313",
    performance: [{ timeframe: "INTRADAY", returnMinor: "136" }, { timeframe: "ONE_YEAR", returnMinor: "-3511" }], itemIds: ["etf", "cash"],
    activity: [{ id: "t", date: "2026-10-14", status: "SETTLED", type: "buy", description: "Tech ETF", shares: "3", amountMinor: "-2463", currencyCode: "EUR" }] } }];
  const html = await render();
  vi.useRealTimers();
  expect(html).toContain("+€1.36");
  expect(html).toContain("-€35.11");
  expect(html).toContain("-€35.40"); expect(html).toContain("-49.9%");
  expect(html).toContain("-€24.63"); expect(html).toContain("€23.13");
  expect(html.match(/Tech ETF<\/span>/g)).toHaveLength(2);
  expect(html).toContain('href="/money/wealth?position=etf"');
});

it("totals each person over shares and loans both ways, and leaves their loans out of things and debts", async () => {
  vi.useFakeTimers({ now: new Date("2026-10-16T12:00:00Z"), toFake: ["Date"] });
  const person = "00000000-0000-4000-8000-000000000081", dinner = "00000000-0000-4000-8000-000000000082";
  shared.people = [{ id: person, name: "Ali" }];
  shared.shares = [
    { id: "s1", personId: person, personName: "Ali", transactionId: dinner, transactionVersion: 2, description: "Dinner", postedOn: "2026-10-01", currencyCode: "EUR", originalMinor: "3000", openMinor: "3000" },
    { id: "lent", personId: person, personName: "Ali", description: "Loan", postedOn: "2026-08-01", currencyCode: "EUR", originalMinor: "9000", openMinor: "5000", loanVersion: 2, valuedOn: "2026-10-05" },
    { id: "borrowed", personId: person, personName: "Ali", description: "Loan", postedOn: "2026-08-02", currencyCode: "EUR", originalMinor: "700", openMinor: "-700", loanVersion: 1, valuedOn: "2026-08-02" },
  ];
  tables.wealth_items = [...tables.wealth_items!, item("lent", "asset", "Lent to Ali", "5000", "2026-10-05"), item("borrowed", "debt", "Owed to Ali", "-700", "2026-08-02")];
  try {
    const html = await render();
    vi.useRealTimers();
    expect(html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")).toContain("Ali €73.00 owes you");
    expect(html).not.toContain("Lent to Ali");
    expect(html).not.toContain("Owed to Ali");
    expect(html).toContain("Index fund");
  } finally {
    vi.useRealTimers();
    shared.people = []; shared.shares = [];
  }
});
