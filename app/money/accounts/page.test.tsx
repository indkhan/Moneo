import { expect, it, vi } from "vitest";
import { text } from "node:stream/consumers";
import { prerenderToNodeStream } from "react-dom/static";

vi.mock("@/lib/customize/store", async () => ({ loadCustomization: async () => (await import("@/lib/customize/layout")).STOCK_STATE }));
vi.mock("@/components/app-shell", async original => ({ ...await original<typeof import("@/components/app-shell")>(), SafeForm: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@/components/connected-banks", () => ({ ConnectedArea: ({ feeds, scalable }: { feeds: Record<string, React.ReactNode>; scalable: React.ReactNode }) =>
  <>{Object.entries(feeds).map(([id, feed]) => <section key={id} data-bank={id}>{feed}</section>)}{scalable}</> }));
vi.mock("@/components/scalable-connection", () => ({ ScalableCard: ({ children }: { children: React.ReactNode }) => <section data-scalable>{children}</section> }));
vi.mock("./actions", () => ({ setScalableArtifactDataSafely: async () => ({}),  editAccount: async () => ({}), updateBalance: async () => ({}), undoBalanceSafely: async () => ({}), undoMoneyMetadataSafely: async () => ({}), removeOwnAccountSafely: async () => ({}), findTransfersSafely: async () => ({}), addAccount: async () => {}, addAccountSafely: async () => ({}), addOwnAccountSafely: async () => ({}), addOwnAccount: async () => {}, removeOwnAccount: async () => {}, findTransfersBetweenOwnAccounts: async () => {} }));
const query = (data: unknown[] | unknown) => { const q = { select: () => q, eq: () => q, gte: () => q, is: () => q, range: () => q, in: () => q, not: () => q, order: () => q, limit: () => q, maybeSingle: () => q,
  then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data, error: null }).then(resolve) }; return q; };
const portfolio = { asOf: "2026-11-06", currency: "EUR", totalMinor: "1234500", securitiesMinor: "1000000", cryptoMinor: "34500", cashMinor: "200000",
  performance: [{ timeframe: "ONE_MONTH", returnMinor: "-4200" }] };
vi.mock("@/lib/auth", () => ({ requireWorkspace: async () => ({
  workspace: { id: "w", locale: "en-US", timezone: "UTC", display_currency: "EUR" }, settings: { artifact_scalable_data: "snapshot" },
  supabase: { rpc: async () => ({ data: [], error: null }), from: (table: string) => query(table === "money_metadata_events" ? [
    { id: "e1", entity_type: "account", entity_id: "imported", before: { name: "Old", version: 1 }, after: { name: "Checking", version: 2 }, created_at: "2026-10-01T00:00:00Z", undone_at: null, undo_of: null },
  ] : table === "bank_connection_accounts" ? [{ connection_id: "c1", provider_account_uid: "u1", account_id: "empty", account_name: "Bank ••3000", currency_code: "EUR", iban: "DE89370400440532013000", last_booked_on: "2026-10-15", bank_connections: { status: "active" } }]
    : table === "own_account_identifiers" ? [{ id: "i1", account_id: null, iban: "DE02120300000000202051", label: "Savings at DKB" }]
    : table === "scalable_connections" ? { portfolio } : []) },
}) }));
vi.mock("@/lib/finance/balances", async original => ({ ...await original<typeof import("@/lib/finance/balances")>(), loadBalanceEvidence: async () => ({
  asOf: "2026-10-16T12:00:00Z",
  accounts: [
    { id: "imported", name: "account-statement_2025-11-05_en · Current", type: "checking", currency_code: "EUR", archived_at: null, version: 2 },
    { id: "empty", name: "Cash jar", type: "cash", currency_code: "EUR", archived_at: null, version: 1 },
    { id: "old", name: "Closed card", type: "credit", currency_code: "EUR", archived_at: "2026-01-01T00:00:00Z", version: 3 },
  ],
  snapshots: [
    { id: "s1", account_id: "imported", amount_minor: "10000", currency_code: "EUR", as_of: "2026-09-01T12:00:00Z", provenance: "import", created_at: "2026-09-01T12:00:00Z", version: 1 },
    { id: "s2", account_id: "imported", amount_minor: "12000", currency_code: "EUR", as_of: "2026-10-10T12:00:00Z", provenance: "manual", actor_id: "me", created_at: "2026-10-10T12:00:00Z", version: 1 },
  ],
  ledger: [{ id: "t1", account_id: "imported", amount_minor: "-500", currency_code: "EUR", posted_on: "2026-10-12", status: "posted", version: 1 }],
}) }));
const { default: AccountsPage } = await import("./page");

async function render(options?: Parameters<typeof AccountsPage>[0]) {
  const { prelude } = await prerenderToNodeStream(await AccountsPage(options));
  return (await text(prelude)).replaceAll("<!-- -->", "");
}

it("counts only accounts with a balance in the total and keeps the archived one out", async () => {
  const html = await render();
  expect(html).toMatch(/highlighter[^>]*>€115.00/);
  expect(html).toContain("1 without a balance");
  expect(html).toContain('name="eventId" value="e1"');
});

it("offers an update, an undo of the newest balance and a readable name inside an account", async () => {
  const html = await render({ searchParams: Promise.resolve({ account: "imported" }) });
  expect(html).toContain('name="expectedSnapshotId" value="s2"');
  expect(html).toContain('name="snapshotId" value="s2"');
  expect(html).not.toContain('name="snapshotId" value="s1"');
  expect(html).toContain('name="name" value="Revolut Current"');
});

it("never offers to type a balance over one the bank sends", async () => {
  expect(await render({ searchParams: Promise.resolve({ account: "empty" }) })).not.toContain('name="expectedSnapshotId"');
});

it("masks own IBANs and opens the found transfers", async () => {
  const html = await render({ searchParams: Promise.resolve({ transfers: "2-1-0" }) });
  expect(html).toContain("Savings at DKB ••2051");
  expect(html).not.toContain("DE02120300000000202051");
  expect(html).toContain("3 transfers found.");
});

it("lists a bank-fed account once, under its bank", async () => {
  const html = await render(), bank = html.slice(html.indexOf('data-bank="c1"'), html.indexOf("</section>", html.indexOf('data-bank="c1"')));
  expect(bank).toContain('aria-label="Cash jar"');
  expect(html.match(/aria-label="Cash jar"/g)).toHaveLength(1);
});
