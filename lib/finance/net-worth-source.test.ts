import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { netWorth } from "@/lib/finance/net-worth";
import { buildReviewEvidence } from "./review";
import { resolveBalances } from "./balances";
import { convertedNetWorth, describeMonthSplit, loadNetWorthEvidence, netWorthModel, readNetWorth } from "./net-worth-source";
import { rateBook, type StoredRate } from "./fx";
import { defined } from "@/lib/testing";

const WS = "w", TODAY = "2026-11-08";
const workspace = { id: WS, timezone: "UTC", display_currency: "EUR", locale: "en-GB" };
type Row = Record<string, unknown>;
let tables: Record<string, Row[]>;
const table = (name: string) => defined(tables[name], name);

function from(name: string) {
  const filters: ((row: Row) => boolean)[] = [];
  const rows = () => (tables[name] ?? []).filter(row => filters.every(test => test(row)));
  const query: Record<string, unknown> = {
    select: () => query, order: () => query, gte: () => query, limit: () => query, range: (start: number, end: number) => ({ then: (done: (value: unknown) => unknown) => Promise.resolve({ data: rows().slice(start, end + 1), error: null }).then(done) }),
    eq: (column: string, value: unknown) => { filters.push(row => row[column] === undefined || row[column] === value); return query; },
    is: (column: string, value: unknown) => { filters.push(row => (row[column] ?? null) === value); return query; },
    not: (column: string, _op: string, value: unknown) => { filters.push(row => (row[column] ?? null) !== value); return query; },
    in: () => query, maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
    then: (done: (value: unknown) => unknown) => Promise.resolve({ data: rows(), error: null }).then(done),
  };
  return query;
}
const euros = rateBook([], "EUR");
let rates: StoredRate[] = [];
const db = { from, rpc: async () => ({ data: rates, error: null }) } as never;
const snapshot = (account_id: string, amount_minor: string, as_of: string, over: Row = {}) => ({ id: `${account_id}:${as_of}`, account_id, amount_minor, currency_code: "EUR", as_of, provenance: "bank:CLBD", boundary_kind: "date_only", created_at: as_of, ...over });
const posting = (id: string, account_id: string, amount_minor: string, posted_on: string, over: Row = {}) => ({ id, account_id, amount_minor, currency_code: "EUR", posted_on, status: "posted", kind: "ordinary", description: id, version: 1, transaction_sources: [], ...over });
const item = (id: string, name: string, kind: string, amount_minor: string, as_of: string, over: Row = {}) => ({ id, name, kind, amount_minor, as_of, currency_code: "EUR", linked_account_id: null, removed_at: null, version: 1, quantity_text: null, unit_price_text: null, cost_basis_minor: null, payment_account_id: null, annual_rate_text: null, monthly_payment_minor: null, next_payment_on: null, payment_assumption_id: null, payment_transaction_id: null, ...over });
const event = (row: ReturnType<typeof item>, created_at: string) => ({ id: `e:${row.id}:${created_at}`, item_id: row.id, before: null, after: row, created_at, undone_at: null });

beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date(`${TODAY}T12:00:00Z`));
  rates = [];
  tables = { accounts: [{ id: "bank", name: "Bank", type: "checking", currency_code: "EUR", archived_at: null, version: 1 }], balance_snapshots: [snapshot("bank", "100000", "2026-10-01T00:00:00Z")], transactions: [], wealth_items: [], wealth_events: [] };
});
afterEach(() => vi.useRealTimers());

const load = async () => netWorthModel(await loadNetWorthEvidence(db, workspace));
const headline = async () => convertedNetWorth(await load(), euros).totalMinor;

describe("one source", () => {
  it("gives Home, Wealth and chat the same total on the same data, ending the graph on it", async () => {
    tables.transactions = [posting("rent", "bank", "-30000", "2026-11-01"), posting("out", "bank", "-20000", "2026-11-02", { kind: "transfer" })];
    const fund = item("fund", "Fund", "asset", "50000", "2026-10-01"), owed = item("loan", "Car loan", "debt", "-10000", "2026-10-01", { annual_rate_text: "0", monthly_payment_minor: "0" });
    tables.wealth_items = [fund, owed]; tables.wealth_events = [event(fund, "2026-10-01T00:00:00Z"), event(owed, "2026-10-01T00:00:00Z")];
    const model = await load();
    const home = convertedNetWorth(model, euros).totalMinor;
    const wealth = netWorth(model.now).get("EUR");
    const chat = await readNetWorth({ supabase: db, workspace }, {});
    const graph = netWorth(defined(model.points([`2026-11-07`, TODAY]).at(-1))).get("EUR");
    expect(home).toBe(90000n);
    expect(wealth).toBe(home);
    expect(graph).toBe(home);
    expect(chat).toMatchObject({ amountMinor: "90000", amountFormatted: expect.stringContaining("900") });
  });

  it("reads a past date the same way the graph does, and says when it can't", async () => {
    tables.transactions = [posting("rent", "bank", "-30000", "2026-11-01")];
    const model = await load();
    const past = await readNetWorth({ supabase: db, workspace }, { date: "2026-10-31" });
    expect(past).toMatchObject({ known: true, amountMinor: defined(netWorth(defined(model.points(["2026-10-31"])[0])).get("EUR")).toString() });
    expect(await readNetWorth({ supabase: db, workspace }, { date: "2020-01-01" })).toMatchObject({ known: false });
    await expect(readNetWorth({ supabase: db, workspace }, { date: "2030-01-01" })).rejects.toThrow("future");
    expect(await readNetWorth({ supabase: db, workspace }, { days: 3 })).toMatchObject({ trend: [{ date: "2026-11-06" }, { date: "2026-11-07" }, { date: TODAY, amountMinor: "70000" }] });
  });

  it("names what it left out and how fresh each input is", async () => {
    table("accounts").push({ id: "empty", name: "No balance", type: "checking", currency_code: "EUR", archived_at: null, version: 1 });
    const old = item("car", "Car", "asset", "500", "2026-11-01");
    tables.wealth_items = [old]; tables.wealth_events = [event(old, "2026-11-01T00:00:00Z")];
    const answer = await readNetWorth({ supabase: db, workspace }, {}) as { leftOut: string[]; freshness: { valuesNotFromToday: { name: string }[] } };
    expect(answer.leftOut.join(" ")).toContain("No balance");
    expect(answer.freshness.valuesNotFromToday).toEqual([expect.objectContaining({ name: "Car" })]);
  });

  it("leaves an archived account out of today and every reader, and keeps its past days", async () => {
    table("accounts").push({ id: "old", name: "Old", type: "checking", currency_code: "EUR", archived_at: "2026-11-05T10:00:00Z", version: 2 });
    table("balance_snapshots").push(snapshot("old", "5000", "2026-10-01T00:00:00Z"));
    const model = await load();
    expect(netWorth(model.now).get("EUR")).toBe(100000n);
    expect(netWorth(defined(model.points(["2026-11-04"])[0])).get("EUR")).toBe(105000n);
    expect(netWorth(defined(model.points(["2026-11-05"])[0])).get("EUR")).toBe(100000n);
  });

  it("lets every balance reader agree when one statement row was imported twice", async () => {
    const copies = [snapshot("bank", "100000", "2026-10-01T00:00:00Z", { id: "a", provenance: "import:a:row:1", source_transaction_id: "s1", created_at: "2026-10-02T00:00:00Z" }), snapshot("bank", "100000", "2026-10-01T00:00:00Z", { id: "b", provenance: "import:b:row:9", source_transaction_id: "s2", created_at: "2026-10-03T00:00:00Z" })];
    tables.balance_snapshots = copies;
    const accounts = tables.accounts as { id: string; name: string; currency_code: string }[];
    const strict = defined(resolveBalances(accounts, copies as never[], [], `${TODAY}T12:00:00Z`, "UTC")[0]).balance;
    const review = buildReviewEvidence(accounts, copies as never[], [], TODAY, TODAY, { asOf: `${TODAY}T12:00:00Z`, ledger: [], timeZone: "UTC" });
    expect(strict).toMatchObject({ amount_minor: "100000", status: "stale", conflicts: [] });
    expect(review.netWorth).toEqual({ EUR: "100000" });
    expect(await headline()).toBe(100000n);
    expect(netWorth(defined((await load()).points(["2026-10-15"])[0])).get("EUR")).toBe(100000n);
  });
});

describe("money shared with people", () => {
  const movement = (personId: string, deltaMinor: string, postedOn: string, source: "purchase" | "refund" | "payback" = "payback") =>
    ({ personId, currencyCode: "EUR", postedOn, deltaMinor, source, sourceTransactionId: "synthetic", shareId: null });
  const loadWithPeople = async (movements: ReturnType<typeof movement>[]) =>
    netWorthModel(await loadNetWorthEvidence(db, workspace, { people: Promise.resolve(movements) }));

  it("counts the dinner at €170, keeps gross cash intact, and clears each share once", async () => {
    tables.balance_snapshots = [snapshot("bank", "20000", "2026-10-01T00:00:00Z")];
    tables.transactions = [
      posting("dinner", "bank", "-9000", "2026-10-02"),
      posting("ali-pay", "bank", "3000", "2026-10-03"),
      posting("sara-pay", "bank", "3000", "2026-10-04"),
    ];
    const model = await loadWithPeople([
      movement("ali", "3000", "2026-10-02", "purchase"), movement("sara", "3000", "2026-10-02", "purchase"),
      movement("ali", "-3000", "2026-10-03"), movement("sara", "-3000", "2026-10-04"),
    ]);
    const points = model.points(["2026-10-02", "2026-10-03", TODAY]);
    expect(points.map(point => netWorth(point).get("EUR"))).toEqual([17000n, 17000n, 17000n]);
    expect(model.now.accounts.get("EUR")).toBe(17000n);
    expect(model.now.people.size).toBe(0);
    expect(convertedNetWorth(model, euros)).toMatchObject({ totalMinor: 17000n, parts: { cash: 17000n, people: 0n } });
  });

  it("shows the provisional €200 while Ali's payment awaits its decision, with €0 recognised income", async () => {
    tables.balance_snapshots = [snapshot("bank", "20000", "2026-10-01T00:00:00Z")];
    tables.transactions = [
      posting("dinner", "bank", "-9000", "2026-10-02"),
      posting("ali-pay", "bank", "3000", "2026-10-03"),
    ];
    const model = await loadWithPeople([
      movement("ali", "3000", "2026-10-02", "purchase"), movement("sara", "3000", "2026-10-02", "purchase"),
    ]);
    expect(model.now.accounts.get("EUR")).toBe(14000n);
    expect(model.now.people.get("EUR")).toBe(6000n);
    expect(netWorth(model.now).get("EUR")).toBe(20000n);
    const converted = convertedNetWorth(model, euros);
    expect(converted).toMatchObject({ totalMinor: 20000n, parts: { cash: 14000n, assets: 6000n, people: 6000n } });
    tables.effective_transactions = [
      { id: "ali-share", parent_transaction_id: "dinner", person_id: "00000000-0000-4000-8000-0000000000aa", amount_minor: "-3000", currency_code: "EUR", posted_on: "2026-10-02", refund_of_id: null, status: "posted", kind: "transfer" },
      { id: "sara-share", parent_transaction_id: "dinner", person_id: "00000000-0000-4000-8000-0000000000bb", amount_minor: "-3000", currency_code: "EUR", posted_on: "2026-10-02", refund_of_id: null, status: "posted", kind: "transfer" },
    ];
    const answer = await readNetWorth({ supabase: db, workspace }, {});
    expect(answer).toMatchObject({ amountMinor: "20000", parts: { peopleNetFormatted: "€60.00" } });
  });

  it("reopens Sara's share when her payment is reversed, and keeps a legacy loan counting once beside it", async () => {
    tables.balance_snapshots = [snapshot("bank", "20000", "2026-09-30T00:00:00Z")];
    tables.transactions = [
      posting("dinner", "bank", "-9000", "2026-10-02"),
      posting("ali-pay", "bank", "3000", "2026-10-03"),
      posting("sara-pay", "bank", "3000", "2026-10-04", { status: "voided" }),
      posting("lend", "bank", "-5000", "2026-10-01"),
    ];
    const loan = item("sam", "Lent to Sam", "asset", "5000", "2026-10-01");
    tables.wealth_items = [loan]; tables.wealth_events = [event(loan, "2026-10-01T00:00:00Z")];
    const model = await loadWithPeople([
      movement("ali", "3000", "2026-10-02", "purchase"), movement("sara", "3000", "2026-10-02", "purchase"),
      movement("ali", "-3000", "2026-10-03"),
    ]);
    expect(model.now.accounts.get("EUR")).toBe(9000n);
    expect(model.now.people.get("EUR")).toBe(3000n);
    expect(model.now.assets.get("EUR")).toBe(8000n);
    expect(netWorth(model.now).get("EUR")).toBe(17000n);
    expect(convertedNetWorth(model, euros).totalMinor).toBe(17000n);
  });

  it("applies the proportional refund: Sara still owes €20 and Ali's remainder clears", async () => {
    tables.balance_snapshots = [snapshot("bank", "20000", "2026-10-01T00:00:00Z")];
    tables.transactions = [
      posting("dinner", "bank", "-9000", "2026-10-02"),
      posting("ali-pay", "bank", "2000", "2026-10-03"),
      posting("refund", "bank", "3000", "2026-10-05"),
    ];
    const model = await loadWithPeople([
      movement("ali", "3000", "2026-10-02", "purchase"), movement("sara", "3000", "2026-10-02", "purchase"),
      movement("ali", "-2000", "2026-10-03"),
      movement("ali", "-1000", "2026-10-05", "refund"), movement("sara", "-1000", "2026-10-05", "refund"),
    ]);
    expect(model.now.accounts.get("EUR")).toBe(16000n);
    expect(model.now.people.get("EUR")).toBe(2000n);
    expect(netWorth(model.now).get("EUR")).toBe(18000n);
    expect(netWorth(defined(model.points(["2026-10-04"])[0])).get("EUR")).toBe(17000n);
  });
});

describe("own money between accounts, on every screen", () => {
  const leg = (id: string, account: string, amount: string, on: string, other: string | null, over: Row = {}) => posting(id, account, amount, on, { kind: "transfer", transfer_id: other, ...over });
  it("corrects past days without touching today's total, and the Scalable seam counts it once", async () => {
    const cash = item("cash", "Scalable cash", "asset", "60000", TODAY);
    tables.wealth_items = [cash]; tables.wealth_events = [event({ ...cash, as_of: "2026-11-07" }, "2026-11-07T10:00:00Z"), event(cash, `${TODAY}T10:00:00Z`)];
    tables.scalable_connections = [{ portfolio: { itemIds: ["cash"] }, transfers_backfilled_at: "2026-11-07T10:00:00Z" }];
    tables.scalable_value_history = ["2026-10-30", "2026-10-31"].map(on_date => ({ on_date, currency_code: "EUR", total_minor: "0" })).concat(["2026-11-01", "2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06"].map(on_date => ({ on_date, currency_code: "EUR", total_minor: "60000" })));
    tables.scalable_transfers = [{ provider_id: "D", type: "DEPOSIT", amount_minor: "60000", currency_code: "EUR", on_date: "2026-11-01", occurred_at: "2026-11-01T00:00:00Z", status: "SETTLED", is_cancellation: false, returns_provider_id: null, description: "Note on it" }];
    tables.own_account_identifiers = [{ id: "i", iban: "DE00BROKER000000000000", label: "Scalable Capital", account_id: null }];
    tables.transactions = [leg("pay", "bank", "-60000", "2026-11-02", null, { transaction_sources: [{ source_transactions: { original_row: { counterparty_iban: "DE00BROKER000000000000" } } }] })];
    tables.balance_snapshots = [snapshot("bank", "100000", "2026-10-01T00:00:00Z")];
    const model = await load();
    const totals = model.points(["2026-10-31", "2026-11-01", "2026-11-02", "2026-11-06", "2026-11-07", TODAY]).map(point => netWorth(point).get("EUR"));
    expect(totals).toEqual([100000n, 100000n, 100000n, 100000n, 100000n, 100000n]);
    expect(model.now.transit.size).toBe(0);
    expect(model.unresolved).toEqual([]);
    expect(model.windows).toMatchObject([{ kind: "matched", from: "2026-11-01", to: "2026-11-02", amountMinor: -60000n }]);
  });

  it("leaves one side showing as it is, marked unresolved, until the other lands", async () => {
    const cash = item("cash", "Scalable cash", "asset", "60000", "2026-11-07");
    tables.wealth_items = [cash]; tables.wealth_events = [event(cash, "2026-11-07T10:00:00Z")];
    tables.scalable_connections = [{ portfolio: { itemIds: ["cash"] }, transfers_backfilled_at: "2026-11-07T10:00:00Z" }];
    tables.scalable_transfers = [{ provider_id: "D", type: "DEPOSIT", amount_minor: "60000", currency_code: "EUR", on_date: "2026-11-07", occurred_at: "2026-11-07T00:00:00Z", status: "SETTLED", is_cancellation: false, returns_provider_id: null, description: null }];
    const model = await load();
    expect(netWorth(model.now).get("EUR")).toBe(160000n);
    expect(model.unresolved).toMatchObject([{ key: "broker:D", reason: "missing" }]);
  });

  it("doesn't list a broker transfer from before every account has data: its other side can't be on record", async () => {
    const broker = (provider_id: string, on_date: string) => ({ provider_id, type: "DEPOSIT", amount_minor: "13000", currency_code: "EUR", on_date, occurred_at: `${on_date}T00:00:00Z`, status: "SETTLED", is_cancellation: false, returns_provider_id: null, description: null });
    table("accounts").push({ id: "newer", name: "Newer", type: "checking", currency_code: "EUR", archived_at: null, version: 1 });
    tables.transactions = [posting("a", "bank", "-100", "2024-12-05"), posting("b", "newer", "-100", "2025-11-09")];
    tables.scalable_connections = [{ portfolio: { itemIds: [] }, transfers_backfilled_at: "2026-11-07T10:00:00Z" }];
    tables.scalable_transfers = [broker("old", "2025-02-03"), broker("recent", "2026-01-10")];
    expect((await load()).unresolved.map(row => row.key)).toEqual(["broker:recent"]);
  });
});

describe("this month, split", () => {
  it("shows a new bank as newly added, in the total but not in the change", async () => {
    table("accounts").push({ id: "new", name: "New bank", type: "checking", currency_code: "EUR", archived_at: null, version: 1 });
    table("balance_snapshots").push(snapshot("new", "250000", "2026-11-05T00:00:00Z"));
    tables.transactions = [posting("rent", "bank", "-30000", "2026-11-01")];
    const split = defined((await load()).monthSplit(euros));
    expect(await headline()).toBe(320000n);
    expect(split).toMatchObject({ baseMinor: 100000n, totalChangeMinor: 220000n, newlyAddedMinor: 250000n, changeMinor: -30000n, moneyMinor: -30000n, investmentsMinor: 0n });
  });

  it("shows a hand-added item as newly added, and a later revaluation as a real move", async () => {
    const first = item("car", "Car", "asset", "800000", "2026-11-03"), later = { ...first, amount_minor: "750000", as_of: "2026-11-06" };
    tables.wealth_items = [later]; tables.wealth_events = [event(first, "2026-11-03T10:00:00Z"), event(later, "2026-11-06T10:00:00Z")];
    expect((await load()).monthSplit(euros)).toMatchObject({ newlyAddedMinor: 800000n, investmentsMinor: -50000n, moneyMinor: 0n, changeMinor: -50000n, totalChangeMinor: 750000n });
  });

  it("treats a market move as investments, and moving your own money as neither", async () => {
    const before = item("fund", "Fund", "holding", "100000", "2026-10-01", { quantity_text: "1", unit_price_text: "1000" }), now = { ...before, amount_minor: "165000", as_of: TODAY };
    tables.wealth_items = [now]; tables.wealth_events = [event(before, "2026-10-01T10:00:00Z"), event(now, `${TODAY}T10:00:00Z`)];
    tables.scalable_connections = [{ portfolio: { itemIds: ["fund"] }, transfers_backfilled_at: null }];
    tables.scalable_value_history = [{ on_date: "2026-09-30", currency_code: "EUR", total_minor: "1" }];
    tables.scalable_transfers = [{ provider_id: "D", type: "DEPOSIT", amount_minor: "6000", currency_code: "EUR", on_date: "2026-11-02", occurred_at: "2026-11-02T00:00:00Z", status: "SETTLED", is_cancellation: false, returns_provider_id: null, description: null }];
    tables.transactions = [posting("pay", "bank", "-6000", "2026-11-02", { kind: "transfer" })];
    const split = defined((await load()).monthSplit(euros));
    expect(split).toMatchObject({ investmentsMinor: 59000n, moneyMinor: 0n, newlyAddedMinor: 0n, changeMinor: 59000n });
  });

  it("doesn't treat a transfer the broker's value doesn't show as an investment loss", async () => {
    const fund = item("car", "Car", "asset", "100000", "2026-10-01");
    tables.wealth_items = [fund]; tables.wealth_events = [event(fund, "2026-10-01T10:00:00Z")];
    tables.scalable_transfers = [{ provider_id: "D", type: "DEPOSIT", amount_minor: "7700", currency_code: "EUR", on_date: "2026-11-07", occurred_at: "2026-11-07T10:00:00Z", status: "SETTLED", is_cancellation: false, returns_provider_id: null, description: null }];
    expect((await load()).monthSplit(euros)).toMatchObject({ investmentsMinor: 0n, moneyMinor: 0n, changeMinor: 0n });
  });

  it("keeps a loan and its bank payment out of newly added: they net out in money in and out", async () => {
    const loan = item("iou", "Lent to Sam", "asset", "20000", "2026-11-03");
    tables.wealth_items = [loan]; tables.wealth_events = [event(loan, "2026-11-03T10:00:00Z")];
    tables.transactions = [posting("lend", "bank", "-20000", "2026-11-03")];
    expect((await load()).monthSplit(euros)).toMatchObject({ newlyAddedMinor: 0n, moneyMinor: 0n, investmentsMinor: 0n, changeMinor: 0n });
  });

  it("values each day at its own rate and names what the rate alone did to the month", async () => {
    table("accounts").push({ id: "dollars", name: "Dollars", type: "checking", currency_code: "USD", archived_at: null, version: 1 });
    table("balance_snapshots").push(snapshot("dollars", "100000", "2026-10-01T00:00:00Z", { currency_code: "USD" }));
    tables.transactions = [posting("lunch", "dollars", "-10000", "2026-11-04", { currency_code: "USD" })];
    const rate = (rate_text: string, rate_date: string) => ({ id: rate_date, from_currency: "EUR", to_currency: "USD", rate_text, rate_date, source: "synthetic" });
    rates = [rate("1.25", "2026-10-30"), rate("1", "2026-11-06")];
    const model = await load();
    expect(convertedNetWorth(model, rateBook(rates, "EUR"))).toMatchObject({ totalMinor: 190000n, missingInputs: [] });
    expect(model.monthSplit(rateBook(rates, "EUR"))).toMatchObject({ baseMinor: 180000n, changeMinor: 10000n, ratesMinor: 20000n, moneyMinor: -10000n, investmentsMinor: 0n, newlyAddedMinor: 0n });
    expect(await readNetWorth({ supabase: db, workspace }, { date: "2026-10-31" })).toMatchObject({ amountMinor: "180000" });
  });

  it("has nothing to compare with before last month's end is on record", async () => {
    tables.balance_snapshots = [snapshot("bank", "100000", "2026-11-05T00:00:00Z")];
    expect((await load()).monthSplit(euros)).toBeNull();
  });
});

describe("describeMonthSplit", () => {
  const split = { base: "2026-10-31", baseMinor: 0n, totalChangeMinor: 0n, changeMinor: 0n, moneyMinor: 0n, investmentsMinor: 0n, ratesMinor: 0n, newlyAddedMinor: 0n };
  const money = (minor: bigint) => `${minor}`;
  it("says nothing when the month changed nothing", () => {
    expect(describeMonthSplit(null, money)).toBeNull();
    expect(describeMonthSplit(split, money)).toBeNull();
  });
  it("names money, investments and only then what's new", () => {
    expect(describeMonthSplit({ ...split, changeMinor: -5n, moneyMinor: -10n, investmentsMinor: 5n }, money)).toBe("-10 money in and out · +5 investments");
    expect(describeMonthSplit({ ...split, moneyMinor: 0n, newlyAddedMinor: 7n }, money)).toBe("0 money in and out · 0 investments · +7 newly added");
  });
});
