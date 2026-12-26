import { expect, it, vi } from "vitest";
import { text } from "node:stream/consumers";
import { renderToStaticMarkup } from "react-dom/server";
import { prerenderToNodeStream } from "react-dom/static";
import TransactionsPage from "./page";
import { TransactionDrawer } from "./drawer";
import { requireWorkspace } from "@/lib/auth";
import { STOCK_STATE } from "@/lib/customize/layout";

vi.mock("@/lib/auth", () => ({ requireWorkspace: vi.fn() }));
const shared = vi.hoisted(() => ({ people: [] as { id: string; name: string }[], shares: [] as Record<string, unknown>[], reviews: [] as Record<string, unknown>[], allocations: [] as Record<string, unknown>[] }));
vi.mock("@/lib/finance/shared-expenses", async original => ({
  ...await original<typeof import("@/lib/finance/shared-expenses")>(),
  listSharedExpensePeople: async () => shared.people,
  listExpensePersonAccounts: async () => ({}),
  sharedWith: async () => ({}),
  listSharedExpenseShares: async () => shared.shares,
  listSharedPaybackReviews: async () => shared.reviews,
  listSharedPaybackAllocations: async () => shared.allocations,
  createSharedExpensePerson: async () => { throw new Error("not in this test"); },
  decideSharedPayback: async () => {},
  undoSharedPayback: async () => {},
}));
vi.mock("../shared-expenses/actions", () => ({ decidePaybackSafely: async () => ({}), undoPaybackAllocationSafely: async () => ({}) }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("./actions", () => Object.fromEntries(["applyCategoryToSimilar", "bulkEditTransactions", "clearLink", "createManualTransaction", "createManualTransactionSafely", "quickEditTransactionSafely", "undoCorrectionSafely", "verifiedLinkSafely", "undoVerifiedLinkSafely", "undoManualTransactionSafely", "restoreManualTransactionSafely", "applyCategoryToSimilarSafely", "undoTransactionBatchSafely", "markRefundSafely", "markOwnAccountTransferSafely", "clearLinkSafely", "splitTransactionSafely", "undoTransactionSplitsSafely", "bulkEditTransactionsSafely", "markRefund", "quickEditTransaction", "splitTransaction", "undoCorrection", "undoTransactionSplits", "undoVerifiedLink", "verifiedLink"].map(name => [name, vi.fn()])));
vi.mock("../views/actions", () => ({ deleteTransactionView: vi.fn(), renameTransactionView: vi.fn(), saveTransactionView: vi.fn(), updateTransactionViewFilters: vi.fn() }));
vi.mock("@/lib/customize/store", () => ({ loadCustomization: async () => STOCK_STATE }));
vi.mock("./drawer", async original => ({ ...await original<typeof import("./drawer")>(), EditingHistory: () => null }));

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const tx = (n: number, category: string | null, amount: string, posted_on = "2026-09-0" + n) => ({ id: id(n), version: 1, posted_on, description: `Row ${n}`, amount_minor: amount, currency_code: "EUR", status: "posted", kind: "ordinary",
  account_id: id(50), category_id: category, merchant_id: null, tags: [], event_name: null, review_reasons: [], note: "", transfer_id: null, refund_of_id: null });
const tables: Record<string, unknown> = {
  accounts: [{ id: id(50), name: "Checking", currency_code: "EUR", archived_at: null }],
  categories: [{ id: id(60), name: "Groceries" }, { id: id(61), name: "Dining" }],
  merchants: [], transaction_views: [],
  transactions: [tx(1, id(60), "-9007199254740993"), tx(2, id(61), "-500"), tx(3, id(60), "-7")],
  correction_events: [{ id: id(70), before: { category_id: id(60), note: "", version: 0 }, after: { category_id: id(61), note: "lunch", version: 1 }, undone: false, created_at: "2026-09-02T10:00:00Z" }],
};
const calls: unknown[][] = [];
function client() {
  return { rpc: async () => ({ data: [], error: null }), from: (table: string) => {
    let single = false;
    const chain: Record<string, unknown> = {};
    for (const method of ["select", "eq", "neq", "is", "order", "limit", "range", "or", "ilike", "contains", "gte", "lte", "gt", "lt", "in", "filter"]) chain[method] = (...args: unknown[]) => { calls.push([table, method, ...args]); return chain; };
    chain.maybeSingle = () => { single = true; return chain; };
    chain.then = (resolve: (value: unknown) => unknown) => {
      const rows = (tables[table] ?? []) as unknown[];
      return Promise.resolve({ data: single ? (table === "transactions" ? rows[0] : null) : rows, error: null, count: rows.length }).then(resolve);
    };
    return chain;
  } };
}
vi.mocked(requireWorkspace).mockResolvedValue({ supabase: client(), workspace: { id: id(10), locale: "en-US", timezone: "UTC", display_currency: "EUR" } } as never);

const rendered = async (page: React.ReactNode) => (await text((await prerenderToNodeStream(page)).prelude)).replaceAll("<!-- -->", "");

it("groups by category with exact subtotals under the chosen filters", async () => {
  const html = await rendered(await TransactionsPage({ searchParams: Promise.resolve({ group: "category", status: "posted", minAmount: "-1000" }) }));
  expect(html).toContain("Groceries");
  expect(html).toContain("2 transactions");
  expect(html).toContain("-€90,071,992,547,410.00");
  expect(html).toContain("-€10.00");
  expect(html).toContain("Row 1");
  expect(calls).toContainEqual(["transactions", "eq", "status", "posted"]);
  expect(calls).toContainEqual(["transactions", "gte", "amount_minor", "-1000"]);
});

it("drawer shows exact money, readable correction history, its undo and the saved category", async () => {
  const html = renderToStaticMarkup(await TransactionDrawer({ id: id(1), query: "", linkSearch: "", accountNames: { [id(50)]: "Checking" }, categories: tables.categories as never, merchants: [] }));
  expect(html).toContain("-€90,071,992,547,409.93");
  expect(html).toContain("Category: Groceries → Dining");
  expect(html).toContain(`name="eventId" value="${id(70)}"`);
  expect(html).toContain('name="originalCategory" value="Groceries"');
});

it("drawer shows who owes what on a split purchase, with the payment linked back", async () => {
  shared.people = [{ id: id(81), name: "Ali" }];
  shared.shares = [{ id: id(80), personId: id(81), personName: "Ali", transactionId: id(1), transactionVersion: 1, description: "Row 1 purchase", postedOn: "2026-09-01", currencyCode: "EUR", originalMinor: "3000", openMinor: "1000" }];
  shared.allocations = [{ id: id(83), paymentId: id(84), paymentVersion: 1, shareId: id(80), amountMinor: "2000", currencyCode: "EUR", description: "Bank transfer from Ali", postedOn: "2026-09-03" }];
  try {
    const html = renderToStaticMarkup(await TransactionDrawer({ id: id(1), query: "", linkSearch: "", accountNames: { [id(50)]: "Checking" }, categories: tables.categories as never, merchants: [] }));
    expect(html).toContain("Shared with people");
    expect(html).toContain("Ali");
    const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(text).toContain("Bank transfer from Ali €20.00");
    expect(text).toContain("€10.00 owed");
    expect(html).toContain(`transaction=${id(84)}`);
    expect(html).toContain("/money/people");
  } finally {
    shared.people = []; shared.shares = []; shared.allocations = [];
  }
});
