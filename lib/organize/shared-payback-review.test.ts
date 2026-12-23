import { beforeEach, expect, it, vi } from "vitest";
import { deferredPaybackIds, refreshSharedPaybackReviews } from "./shared-payback-review";
import type { PersonLine, PersonLoan, SharedExpenseShare, SharedPaybackReview, SharedPaybackSuggestion } from "@/lib/finance/shared-expense-types";

type Row = Record<string, unknown>;

const state = vi.hoisted(() => ({
  transactions: [] as Row[],
  sources: [] as Row[],
  links: [] as Row[],
  identities: [] as Row[],
  aliases: [] as Row[],
  merchants: [] as Row[],
  people: [] as { id: string; name: string }[],
  shares: new Map<string, PersonLine[]>(),
  reviews: new Map<string, SharedPaybackReview[]>(),
  queued: [] as SharedPaybackSuggestion[][],
  rpcCalls: [] as string[],
  rawByPayment: new Map<string, Row>(),
  ownTracked: new Map<string, string>(),
  ownUntracked: new Map<string, string>(),
  loanPayouts: new Set<string>(),
  rates: [] as Row[],
}));

vi.mock("@/lib/finance/shared-expenses", () => ({
  listSharedExpensePeople: vi.fn(async () => state.people),
  listPersonLines: vi.fn(async () => [...state.shares.values()].flat()),
  listSharedPaybackReviews: vi.fn(async (_db: unknown, _workspaceId: string, filter?: { paymentId?: string }) =>
    filter?.paymentId ? state.reviews.get(filter.paymentId) ?? [] : [...state.reviews.values()].flat()),
  queueSharedPaybackReviews: vi.fn(async (_db: unknown, _workspaceId: string, suggestions: SharedPaybackSuggestion[]) => {
    state.queued.push(suggestions);
    for (const suggestion of suggestions) {
      const existing = state.reviews.get(suggestion.paymentId) ?? [];
      state.reviews.set(suggestion.paymentId, [...existing.filter(review => review.paymentVersion !== suggestion.paymentVersion), {
        paymentId: suggestion.paymentId,
        paymentVersion: suggestion.paymentVersion,
        personId: suggestion.personId,
        candidatePersonIds: suggestion.candidatePersonIds,
        suggestedShareIds: suggestion.suggestedShareIds,
        description: "",
        postedOn: "2026-10-02",
        currencyCode: "EUR",
        amountMinor: "3000",
        remainingMinor: "3000",
        status: "pending",
      } satisfies SharedPaybackReview]);
    }
  }),
}));

vi.mock("@/lib/finance/iou", () => ({ loadLoanPayoutIds: vi.fn(async () => state.loanPayouts) }));

vi.mock("@/lib/bank/raw-context", () => ({
  loadRawContext: vi.fn(async (_db: unknown, _workspaceId: string, ids: string[]) =>
    new Map(ids.flatMap(id => state.rawByPayment.has(id) ? [[id, state.rawByPayment.get(id)]] as const : []))),
}));

vi.mock("@/lib/finance/own-transfers", async () => {
  const { normalizeIban } = await import("@/lib/iban");
  return {
    loadOwnAccounts: vi.fn(async () => ({ tracked: state.ownTracked, untracked: state.ownUntracked })),
    sourceIbans: (row: unknown) => !row || typeof row !== "object"
      ? []
      : Object.values(row).flatMap(value => typeof value === "string" ? [normalizeIban(value)].filter((iban): iban is string => Boolean(iban)) : []),
  };
});

type Filter = { column: string; op: string; value: unknown };

function matches(row: Row, filters: Filter[]): boolean {
  return filters.every(filter => {
    if (filter.op === "or") return String(filter.value).split(",").some(part => part === "amount_minor.gt.0" ? BigInt(String(row.amount_minor)) > 0n : part === "amount_minor.lt.0" && BigInt(String(row.amount_minor)) < 0n);
    const value = row[filter.column];
    if (filter.op === "eq") return value === filter.value;
    if (filter.op === "in") return Array.isArray(filter.value) && filter.value.includes(value);
    if (filter.op === "is") return filter.value === null ? value === null || value === undefined : value === filter.value;
    if (filter.op === "ilike") {
      const needle = String(filter.value).replace(/^%|%$/g, "").toLowerCase();
      return typeof value === "string" && value.toLowerCase().includes(needle);
    }
    return true;
  });
}

function sortRows(rows: Row[], orders: { column: string; ascending: boolean }[]): Row[] {
  return [...rows].sort((a, b) => {
    for (const order of orders) {
      const av = String(a[order.column] ?? ""), bv = String(b[order.column] ?? "");
      const compared = av.localeCompare(bv);
      if (compared) return order.ascending ? compared : -compared;
    }
    return 0;
  });
}

function sliceRows<T>(rows: T[], range: [number, number] | null, limit: number | null): T[] {
  const ranged = range ? rows.slice(range[0], range[1] + 1) : rows;
  return limit === null ? ranged : ranged.slice(0, limit);
}

function makeDb() {
  const from = (table: string) => {
    const filters: Filter[] = [];
    const orders: { column: string; ascending: boolean }[] = [];
    let range: [number, number] | null = null;
    let limit: number | null = null;
    const builder: Record<string, unknown> = {};
    const add = (op: string) => (column: string, value: unknown) => { filters.push({ column, op, value }); return builder; };
    Object.assign(builder, {
      select: () => builder,
      eq: add("eq"),
      or: (value: string, options?: { referencedTable?: string }) => add("or")(options?.referencedTable ? `${options.referencedTable}.amount_minor` : "amount_minor", value),
      is: add("is"), ilike: add("ilike"),
      in: add("in"),
      order: (column: string, options?: { ascending?: boolean }) => { orders.push({ column, ascending: options?.ascending !== false }); return builder; },
      range: (fromValue: number, toValue: number) => { range = [fromValue, toValue]; return builder; },
      limit: (value: number) => { limit = value; return builder; },
      then: (resolve: (result: { data: unknown; error: null }) => unknown) => Promise.resolve(run()).then(resolve),
    });
    const run = () => {
      if (table === "source_transactions") {
        const transactionPath = "transaction_sources.transactions.";
        const own = filters.filter(filter => !filter.column.startsWith(transactionPath));
        const nested = filters
          .filter(filter => filter.column.startsWith(transactionPath))
          .map(filter => ({ ...filter, column: filter.column.slice(transactionPath.length) }));
        const rows = sortRows(state.sources.filter(source => matches(source, own)), orders)
          .flatMap(source => {
            const linked = state.links.filter(link => link.source_transaction_id === source.id);
            return linked.flatMap(link => {
              const tx = state.transactions.find(row => row.id === link.transaction_id);
              return tx && matches(tx, nested) ? [{ source, tx }] : [];
            });
          });
        return {
          data: sliceRows(rows, range, limit).map(({ source, tx }) => ({
            original_row: source.original_row,
            transaction_sources: [{ transactions: tx }],
          })),
          error: null,
        };
      }
      if (table === "transactions") {
        const rows = sortRows(state.transactions.filter(row => matches(row, filters)), orders)
          .map(row => ({
            ...row,
            transaction_sources: state.links
              .filter(link => link.transaction_id === row.id)
              .flatMap(link => {
                const source = state.sources.find(item => item.id === link.source_transaction_id);
                return source ? [{ source_transactions: { original_row: source.original_row } }] : [];
              }),
          }));
        return { data: sliceRows(rows, range, limit), error: null };
      }
      const tables: Record<string, Row[]> = {
        organize_identities: state.identities,
        organize_identity_aliases: state.aliases,
        merchants: state.merchants,
      };
      const rows = tables[table] ?? [];
      return { data: sliceRows(sortRows(rows.filter(row => matches(row, filters)), orders), range, limit), error: null };
    };
    return builder;
  };
  return {
    from,
    rpc: vi.fn(async (name: string) => { if (name === "exchange_rates_for") return { data: [...state.rates], error: null }; state.rpcCalls.push(name); return { data: null, error: null }; }),
  } as never;
}

const WS = "ws-1";
const ALI_IBAN = "DE89370400440532013000";
function reset() {
  state.transactions.length = 0;
  state.sources.length = 0;
  state.links.length = 0;
  state.identities.length = 0;
  state.aliases.length = 0;
  state.merchants.length = 0;
  state.people = [];
  state.shares.clear();
  state.reviews.clear();
  state.queued.length = 0;
  state.rpcCalls.length = 0;
  state.rawByPayment.clear();
  state.ownTracked.clear();
  state.ownUntracked.clear();
  state.loanPayouts.clear();
  state.rates.length = 0;
}

function payment(over: Partial<Row> = {}): Row {
  return {
    id: "pay-1", workspace_id: WS, version: 1, description: "Transfer from Ali Khan",
    amount_minor: "3000", currency_code: "EUR", posted_on: "2026-10-02", account_id: "acc-1",
    identity_id: "ident-ali", merchant_id: null, kind: "ordinary", status: "posted",
    refund_of_id: null, transfer_id: null, ...over,
  };
}

function addPayment(row: Row, originalRow: Row = { counterparty: "Ali Khan", counterparty_iban: ALI_IBAN }) {
  state.transactions.push(row);
  const sourceId = `source-${row.id}`;
  state.sources.push({ id: sourceId, workspace_id: WS, import_id: "import-1", original_row: originalRow });
  state.links.push({ transaction_id: row.id, source_transaction_id: sourceId });
}

function raw(over: Row = {}): Row {
  return {
    payment_type: "transfer", bank_code: null, bank_sub_code: null, mcc: null,
    counterparty_name: "Ali Khan", counterparty_iban: ALI_IBAN, counterparty_bic: null,
    counterparty_ids: [], own_side_ids: [], creditor_id: null, mandate_ref: null,
    instructed_amount: null, instructed_currency: null, exchange_rate: null, own_account: false, ...over,
  };
}

function share(personId: string, over: Partial<SharedExpenseShare> = {}): SharedExpenseShare {
  return {
    id: `share-${personId}-1`, personId, personName: personId === "ali" ? "Ali Khan" : "Ali Khan",
    transactionId: "dinner-1", transactionVersion: 1, description: "Dinner", postedOn: "2026-10-01",
    currencyCode: "EUR", originalMinor: "3000", openMinor: "3000", ...over,
  };
}

function trustedAli() {
  state.people = [{ id: "ali", name: "Ali Khan" }];
  state.identities.push({ id: "ident-ali", workspace_id: WS, kind: "person", display_name: "Ali Khan", person_id: "ali" });
  state.aliases.push({ workspace_id: WS, identity_id: "ident-ali", alias_type: "iban", value: ALI_IBAN });
  state.aliases.push({ workspace_id: WS, identity_id: "ident-ali", alias_type: "counterparty_name", value: "ali khan" });
  state.shares.set("ali", [share("ali")]);
}

function review(over: Partial<SharedPaybackReview>): SharedPaybackReview {
  return {
    paymentId: "pay-1", paymentVersion: 1, personId: "ali", candidatePersonIds: ["ali"],
    suggestedShareIds: ["share-ali-1"], description: "Transfer", postedOn: "2026-10-02",
    currencyCode: "EUR", amountMinor: "3000", remainingMinor: "3000", status: "pending", ...over,
  };
}

const queuedFlat = () => state.queued.flat();

beforeEach(reset);

it("queues the strongest match for confirmation and never allocates", async () => {
  trustedAli();
  addPayment(payment({ description: "Dinner payback share-ali-1" }));
  state.rawByPayment.set("pay-1", raw());
  await refreshSharedPaybackReviews(makeDb(), WS, { importId: "import-1" });
  expect(queuedFlat()).toEqual([{
    paymentId: "pay-1", paymentVersion: 1, personId: "ali",
    candidatePersonIds: ["ali"], suggestedShareIds: ["share-ali-1"],
  }]);
  expect(state.rpcCalls).toEqual([]);
  expect([...state.reviews.values()].flat().map(row => row.status)).toEqual(["pending"]);
});

it("queues a partial payment against the open share", async () => {
  trustedAli();
  addPayment(payment({ amount_minor: "2000" }));
  state.rawByPayment.set("pay-1", raw());
  await refreshSharedPaybackReviews(makeDb(), WS, { importId: "import-1" });
  expect(queuedFlat()).toMatchObject([{ paymentId: "pay-1", suggestedShareIds: ["share-ali-1"] }]);
});

it("queues an excess payment against the open share", async () => {
  trustedAli();
  addPayment(payment({ amount_minor: "5000" }));
  state.rawByPayment.set("pay-1", raw());
  await refreshSharedPaybackReviews(makeDb(), WS, { importId: "import-1" });
  expect(queuedFlat()).toMatchObject([{ paymentId: "pay-1", suggestedShareIds: ["share-ali-1"] }]);
});

it("asks about a payment in another currency without a guess when there is no rate", async () => {
  trustedAli();
  addPayment(payment({ amount_minor: "3000", currency_code: "USD" }));
  state.rawByPayment.set("pay-1", raw());
  await refreshSharedPaybackReviews(makeDb(), WS, { importId: "import-1" });
  expect(queuedFlat()).toEqual([{
    paymentId: "pay-1", paymentVersion: 1, personId: "ali",
    candidatePersonIds: ["ali"], suggestedShareIds: [],
  }]);
});

it("uses instructed conversion evidence only to suggest a cross-currency share", async () => {
  trustedAli();
  addPayment(payment({ amount_minor: "3100", currency_code: "USD" }));
  state.rawByPayment.set("pay-1", raw({ instructed_amount: "30.00", instructed_currency: "EUR" }));
  await refreshSharedPaybackReviews(makeDb(), WS, { importId: "import-1" });
  expect(queuedFlat()).toMatchObject([{ paymentId: "pay-1", suggestedShareIds: ["share-ali-1"] }]);
});

it("recognises a payment in another currency by the day's rate", async () => {
  trustedAli();
  state.rates.push({ id: "r1", from_currency: "EUR", to_currency: "USD", rate_text: "1.10", rate_date: "2026-10-01", source: "synthetic" });
  addPayment(payment({ amount_minor: "3300", currency_code: "USD" }));
  state.rawByPayment.set("pay-1", raw());
  await refreshSharedPaybackReviews(makeDb(), WS, { importId: "import-1" });
  expect(queuedFlat()).toMatchObject([{ paymentId: "pay-1", suggestedShareIds: ["share-ali-1"] }]);
});

it("knows a friend saved by first name when the bank sends the full name", async () => {
  state.people = [{ id: "ali", name: "Ali" }, { id: "al", name: "Al" }];
  state.shares.set("ali", [share("ali")]);
  state.shares.set("al", [share("al")]);
  addPayment(payment({ description: "SEPA credit", identity_id: null }));
  state.rawByPayment.set("pay-1", raw());
  await refreshSharedPaybackReviews(makeDb(), WS, { importId: "import-1" });
  expect(queuedFlat()).toEqual([{ paymentId: "pay-1", paymentVersion: 1, personId: null, candidatePersonIds: ["ali"], suggestedShareIds: ["share-ali-1"] }]);
});

it("asks about an unknown person who sends exactly one open share, and about nobody else", async () => {
  state.people = [{ id: "mimi", name: "Mimi" }];
  state.shares.set("mimi", [share("mimi", { originalMinor: "2340", openMinor: "2340" })]);
  const unknown = { description: "Thanks", identity_id: null };
  addPayment(payment({ ...unknown, id: "exact", amount_minor: "2340" }), { counterparty: "Maria Schmidt" });
  addPayment(payment({ ...unknown, id: "other-amount", amount_minor: "2300" }), { counterparty: "Maria Schmidt" });
  addPayment(payment({ ...unknown, id: "company", amount_minor: "2340" }), { counterparty: "Online Handel GmbH" });
  addPayment(payment({ ...unknown, id: "before", amount_minor: "2340", posted_on: "2026-09-30" }), { counterparty: "Maria Schmidt" });
  await refreshSharedPaybackReviews(makeDb(), WS, { importId: "import-1" });
  expect(queuedFlat()).toEqual([{ paymentId: "exact", paymentVersion: 1, personId: null, candidatePersonIds: ["mimi"], suggestedShareIds: ["share-mimi-1"] }]);
});

it("treats a name-only sender as a candidate, never as trusted", async () => {
  state.people = [{ id: "ali", name: "Ali Khan" }];
  state.identities.push({ id: "ident-ali", workspace_id: WS, kind: "person", display_name: "Ali Khan", person_id: null });
  state.shares.set("ali", [share("ali")]);
  addPayment(payment());
  state.rawByPayment.set("pay-1", raw({ counterparty_iban: null }));
  await refreshSharedPaybackReviews(makeDb(), WS, { importId: "import-1" });
  expect(queuedFlat()).toEqual([{
    paymentId: "pay-1", paymentVersion: 1, personId: null,
    candidatePersonIds: ["ali"], suggestedShareIds: ["share-ali-1"],
  }]);
});

it("finds a file-import sender named only in the description", async () => {
  state.people = [{ id: "ali", name: "Ali Khan" }];
  state.identities.push({ id: "ident-ali", workspace_id: WS, kind: "merchant", display_name: "Transfer from Ali Khan", person_id: null });
  state.shares.set("ali", [share("ali")]);
  addPayment(payment(), {});
  await refreshSharedPaybackReviews(makeDb(), WS, { importId: "import-1" });
  expect(queuedFlat()).toMatchObject([{ paymentId: "pay-1", personId: null, candidatePersonIds: ["ali"] }]);
});

it("asks who sent it when two people share the name", async () => {
  state.people = [{ id: "ali", name: "Ali Khan" }, { id: "ali-other", name: "Ali Khan" }];
  state.identities.push({ id: "ident-ali", workspace_id: WS, kind: "person", display_name: "Ali Khan", person_id: null });
  state.shares.set("ali", [share("ali")]);
  state.shares.set("ali-other", [share("ali-other")]);
  addPayment(payment());
  state.rawByPayment.set("pay-1", raw({ counterparty_iban: null }));
  await refreshSharedPaybackReviews(makeDb(), WS, { importId: "import-1" });
  expect(queuedFlat()).toEqual([{
    paymentId: "pay-1", paymentVersion: 1, personId: null,
    candidatePersonIds: ["ali", "ali-other"], suggestedShareIds: [],
  }]);
});

it("keeps conflicting remembered bank identities as a choice and starts with the first of equal shares", async () => {
  trustedAli();
  const secondIban = "GB82WEST12345698765432";
  state.people.push({ id: "sara", name: "Sara" });
  state.identities.push({ id: "ident-sara", workspace_id: WS, kind: "person", display_name: "Sara", person_id: "sara" });
  state.aliases.push({ workspace_id: WS, identity_id: "ident-sara", alias_type: "iban", value: secondIban });
  state.shares.set("sara", [share("sara")]);
  state.shares.set("ali", [share("ali"), share("ali", { id: "share-ali-2", transactionId: "lunch-1" })]);
  addPayment(payment({ id: "pay-conflicting" }), { counterparty_iban: secondIban });
  addPayment(payment({ id: "pay-same-amount" }));
  state.rawByPayment.set("pay-conflicting", raw());
  state.rawByPayment.set("pay-same-amount", raw());
  await refreshSharedPaybackReviews(makeDb(), WS, { importId: "import-1" });
  expect(queuedFlat()).toMatchObject([
    { paymentId: "pay-conflicting", personId: null, candidatePersonIds: ["ali", "sara"], suggestedShareIds: [] },
    { paymentId: "pay-same-amount", personId: "ali", candidatePersonIds: ["ali"], suggestedShareIds: ["share-ali-1"] },
  ]);
});

it("preserves an unrelated answer for that payment and queues the sender's next distinct payment", async () => {
  trustedAli();
  addPayment(payment());
  addPayment(payment({ id: "pay-2", description: "Second transfer", posted_on: "2026-10-05" }));
  state.rawByPayment.set("pay-1", raw());
  state.rawByPayment.set("pay-2", raw());
  state.reviews.set("pay-1", [review({ status: "unrelated" })]);
  await refreshSharedPaybackReviews(makeDb(), WS, { importId: "import-1" });
  expect(queuedFlat().map(row => row.paymentId)).toEqual(["pay-2"]);
});

it("is retry-safe: a second refresh queues nothing new", async () => {
  trustedAli();
  addPayment(payment());
  state.rawByPayment.set("pay-1", raw());
  const db = makeDb();
  await refreshSharedPaybackReviews(db, WS, { importId: "import-1" });
  await refreshSharedPaybackReviews(db, WS, { importId: "import-1" });
  expect(queuedFlat()).toHaveLength(1);
  expect(state.reviews.get("pay-1")).toHaveLength(1);
});

it("does not reopen a stale confirmed answer when the payment version moved", async () => {
  trustedAli();
  addPayment(payment({ version: 2 }));
  state.rawByPayment.set("pay-1", raw());
  state.reviews.set("pay-1", [review({ paymentVersion: 1, status: "confirmed", remainingMinor: "0" })]);
  await refreshSharedPaybackReviews(makeDb(), WS, { importId: "import-1" });
  expect(queuedFlat()).toEqual([]);
});

it("refreshes a stale pending suggestion at the current version", async () => {
  trustedAli();
  addPayment(payment({ version: 2 }));
  state.rawByPayment.set("pay-1", raw());
  state.reviews.set("pay-1", [review({ paymentVersion: 1, status: "pending" })]);
  await refreshSharedPaybackReviews(makeDb(), WS, { importId: "import-1" });
  expect(queuedFlat()).toMatchObject([{ paymentId: "pay-1", paymentVersion: 2 }]);
});

it("skips own-account transfers and merchant refunds", async () => {
  trustedAli();
  addPayment(payment({ id: "pay-own", kind: "transfer", description: "Own transfer" }));
  addPayment(payment({ id: "pay-refund", kind: "refund", refund_of_id: "dinner-1", description: "Merchant refund" }));
  addPayment(payment({ id: "pay-raw-own", description: "Own account credit" }));
  state.rawByPayment.set("pay-own", raw());
  state.rawByPayment.set("pay-refund", raw());
  state.rawByPayment.set("pay-raw-own", raw({ own_account: true }));
  await refreshSharedPaybackReviews(makeDb(), WS, { importId: "import-1" });
  expect(queuedFlat()).toEqual([]);
});

it("queues nothing when the identified person owes nothing", async () => {
  trustedAli();
  state.shares.set("ali", [share("ali", { openMinor: "0" })]);
  addPayment(payment());
  state.rawByPayment.set("pay-1", raw());
  await refreshSharedPaybackReviews(makeDb(), WS, { importId: "import-1" });
  expect(queuedFlat()).toEqual([]);
});

it("rechecks booked payments when a split lands later", async () => {
  state.people = [{ id: "ali", name: "Ali Khan" }];
  state.identities.push({ id: "ident-ali", workspace_id: WS, kind: "person", display_name: "Ali Khan", person_id: null });
  state.aliases.push({ workspace_id: WS, identity_id: "ident-ali", alias_type: "counterparty_name", value: "ali khan" });
  addPayment(payment());
  state.rawByPayment.set("pay-1", raw({ counterparty_iban: null }));
  const db = makeDb();
  await refreshSharedPaybackReviews(db, WS, { importId: "import-1" });
  expect(queuedFlat()).toEqual([]);
  state.shares.set("ali", [share("ali")]);
  const identity = state.identities[0];
  if (identity) identity.person_id = "ali";
  await refreshSharedPaybackReviews(db, WS, { personIds: ["ali"] });
  expect(queuedFlat()).toMatchObject([{ paymentId: "pay-1", candidatePersonIds: ["ali"] }]);
  expect(queuedFlat()[0]?.suggestedShareIds).toEqual(["share-ali-1"]);
});

const loan = (over: Partial<PersonLoan> = {}): PersonLoan => ({ id: "loan-1", personId: "ali", personName: "Ali Khan", description: "Loan", postedOn: "2026-09-01",
  currencyCode: "EUR", originalMinor: "50000", openMinor: "50000", loanVersion: 1, valuedOn: "2026-09-01", ...over });

it("asks about a loan repayment from the remembered account, whatever the payment says", async () => {
  trustedAli();
  state.shares.set("ali", [loan()]);
  addPayment(payment({ description: "Thanks!", amount_minor: "20000" }));
  state.rawByPayment.set("pay-1", raw({ counterparty_name: "A. K." }));
  await refreshSharedPaybackReviews(makeDb(), WS, { importId: "import-1" });
  expect(queuedFlat()).toEqual([{ paymentId: "pay-1", paymentVersion: 1, personId: "ali", candidatePersonIds: ["ali"], suggestedShareIds: ["loan-1"] }]);
});

it("starts with the oldest when a payment covers only part of what is open", async () => {
  trustedAli();
  state.shares.set("ali", [share("ali"), loan(), loan({ id: "loan-2", openMinor: "8000" })]);
  addPayment(payment({ amount_minor: "20000" }));
  state.rawByPayment.set("pay-1", raw());
  await refreshSharedPaybackReviews(makeDb(), WS, { importId: "import-1" });
  expect(queuedFlat()).toMatchObject([{ paymentId: "pay-1", suggestedShareIds: ["loan-1"] }]);
});

it("updates an open question when a new loan changes the best answer", async () => {
  trustedAli();
  addPayment(payment({ amount_minor: "20000" }));
  state.rawByPayment.set("pay-1", raw());
  await refreshSharedPaybackReviews(makeDb(), WS, { importId: "import-1" });
  state.shares.set("ali", [share("ali"), loan()]);
  await refreshSharedPaybackReviews(makeDb(), WS, { personIds: ["ali"] });
  expect(queuedFlat().map(row => row.suggestedShareIds)).toEqual([["share-ali-1"], ["loan-1"]]);
});

it("asks about money sent only when the owner owes that person", async () => {
  trustedAli();
  state.shares.set("ali", [loan()]);
  addPayment(payment({ amount_minor: "-5000", description: "To Ali Khan" }));
  state.rawByPayment.set("pay-1", raw());
  await refreshSharedPaybackReviews(makeDb(), WS, { importId: "import-1" });
  expect(queuedFlat()).toEqual([]);
  state.shares.set("ali", [loan({ openMinor: "-5000" })]);
  await refreshSharedPaybackReviews(makeDb(), WS, { importId: "import-1" });
  expect(queuedFlat()).toMatchObject([{ paymentId: "pay-1", suggestedShareIds: ["loan-1"] }]);
});

it("never asks about the transfer that made the loan, or a payment older than the loan's value", async () => {
  trustedAli();
  state.shares.set("ali", [loan(), share("ali", { openMinor: "0" })]);
  addPayment(payment({ id: "pay-out" }));
  addPayment(payment({ id: "pay-early", posted_on: "2026-08-31" }));
  state.loanPayouts.add("pay-out");
  await refreshSharedPaybackReviews(makeDb(), WS, { importId: "import-1" });
  expect(queuedFlat()).toEqual([]);
});

it("defers pending, needs-fix and fully allocated paybacks from ordinary labeling", () => {
  const deferred = deferredPaybackIds([
    review({ paymentId: "a", status: "pending" }),
    review({ paymentId: "b", status: "needs_fix" }),
    review({ paymentId: "c", status: "confirmed", remainingMinor: "0" }),
    review({ paymentId: "d", status: "confirmed", remainingMinor: "500" }),
    review({ paymentId: "e", status: "unrelated", remainingMinor: "3000" }),
  ]);
  expect([...deferred].sort()).toEqual(["a", "b", "c"]);
});
