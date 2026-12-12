import { beforeEach, expect, it, vi } from "vitest";
import { refreshSharedPaybacksAfterOwnerChange } from "@/lib/organize/shared-payback-review";
import { applySharedSplitProposal, createSharedSplitProposal, explicitSharedSplitConfirmation, readSharedExpenses, resolveSharedSplitDraft } from "./shared-split";
import { confirmSharedSplit } from "./shared-split-confirm";
import { defined } from "@/lib/testing";

vi.mock("@/lib/organize/shared-payback-review", () => ({ refreshSharedPaybacksAfterOwnerChange: vi.fn(async () => undefined) }));

const WS = "00000000-0000-4000-8000-000000000001";
const OTHER_WS = "00000000-0000-4000-8000-000000000099";
const ALI = "00000000-0000-4000-8000-000000000002";
const SARA = "00000000-0000-4000-8000-000000000003";
const DINNER = "00000000-0000-4000-8000-000000000004";
const PAYMENT = "00000000-0000-4000-8000-000000000005";
const FOOD = "00000000-0000-4000-8000-000000000006";
const DRAFT_REQUEST = "00000000-0000-4000-8000-000000000007";
const PROPOSAL = "00000000-0000-4000-8000-000000000008";
const SET_ID = "00000000-0000-4000-8000-000000000009";
const VOICE_CONVERSATION = "00000000-0000-4000-8000-000000000010";
const CONFIRM_REQUEST = "00000000-0000-4000-8000-000000000011";

type Row = Record<string, unknown>;
type Filter = [string, "eq" | "in" | "is" | "ilike", unknown];

function matches(row: Row, filters: Filter[]) {
  return filters.every(([column, operation, value]) => {
    if (operation === "eq") return row[column] === value;
    if (operation === "in") return Array.isArray(value) && value.includes(row[column]);
    if (operation === "is") return (row[column] ?? null) === value;
    const pattern = String(value).replace(/[%_]/g, (char) => char === "%" ? ".*" : ".");
    return new RegExp(`^${pattern}$`, "i").test(String(row[column] ?? ""));
  });
}

function makeDb(seed: Record<string, Row[]>) {
  const tables: Record<string, Row[]> = Object.fromEntries(Object.entries(seed).map(([table, rows]) => [table, rows.map(row => ({ ...row }))]));
  const calls: { name: string; args: Row }[] = [];
  let sequence = 900;
  const nextId = () => `00000000-0000-4000-8000-${String(++sequence).padStart(12, "0")}`;
  const from = (table: string) => {
    const rows = tables[table] ??= [];
    const filters: Filter[] = [];
    let updateValues: Row | undefined;
    let inserted: Row[] = [];
    let limitValue: number | undefined;
    const filtered = () => rows.filter(row => matches(row, filters));
    const flushUpdate = () => {
      if (!updateValues) return [];
      const matched = filtered();
      for (const row of matched) Object.assign(row, updateValues);
      updateValues = undefined;
      return matched;
    };
    const query: Row = {
      select: () => query,
      eq: (column: string, value: unknown) => { filters.push([column, "eq", value]); return query; },
      in: (column: string, value: unknown) => { filters.push([column, "in", value]); return query; },
      is: (column: string, value: unknown) => { filters.push([column, "is", value]); return query; },
      ilike: (column: string, value: string) => { filters.push([column, "ilike", value]); return query; },
      order: () => query,
      range: () => query,
      limit: (value: number) => { limitValue = value; return query; },
      update: (values: Row) => { updateValues = values; return query; },
      insert: (value: Row | Row[]) => {
        inserted = (Array.isArray(value) ? value : [value]).map(row => {
          const stored = { id: nextId(), ...row };
          rows.push(stored);
          return stored;
        });
        return query;
      },
      maybeSingle: async () => {
        if (updateValues) { const matched = flushUpdate(); return { data: matched[0] ?? null, error: null }; }
        return { data: filtered()[0] ?? null, error: null };
      },
      single: async () => ({ data: inserted[0] ?? filtered()[0] ?? null, error: null }),
      then: (resolve: (value: unknown) => unknown) => {
        if (updateValues) return Promise.resolve({ data: flushUpdate(), error: null }).then(resolve);
        if (inserted.length) return Promise.resolve({ data: inserted, error: null }).then(resolve);
        const data = limitValue === undefined ? filtered() : filtered().slice(0, limitValue);
        return Promise.resolve({ data, error: null }).then(resolve);
      },
    };
    return query;
  };
  const rpc = async (name: string, args: Row) => {
    calls.push({ name, args });
    if (name === "create_expense_person") {
      const name = String(args.p_name);
      const people = tables.expense_people ??= [];
      const existing = people.find(person => String(person.name).toLowerCase() === name.toLowerCase());
      const person = existing ?? { id: nextId(), name, workspace_id: WS };
      if (!existing) people.push(person);
      return { data: { id: person.id, name: person.name }, error: null };
    }
    if (name === "split_transaction") return { data: { setId: SET_ID, undone: false }, error: null };
    return { data: null, error: null };
  };
  const context = { supabase: { from, rpc }, workspace: { id: WS, locale: "en-IE", timezone: "Europe/Berlin" }, chatRequestId: DRAFT_REQUEST } as never;
  return { tables, calls, context };
}

const dinner = (overrides: Row = {}) => ({
  id: DINNER, workspace_id: WS, description: "Team dinner", posted_on: "2026-10-01", amount_minor: "-9000",
  currency_code: "EUR", status: "posted", kind: "ordinary", review_reasons: [], transfer_id: null,
  refund_of_id: null, category_id: FOOD, version: 3, ...overrides,
});
const peopleRows = [
  { id: ALI, workspace_id: WS, name: "Ali" },
  { id: SARA, workspace_id: WS, name: "Sara" },
];
const splitInput = { transactionId: DINNER, shares: [{ personName: "ali", amount: "30" }, { personId: SARA, amount: "30.00" }] };

beforeEach(() => vi.clearAllMocks());

it("reads native-currency balances per person and points pending paybacks to Needs attention without allocating them", async () => {
  const share = (n: number, personId: string, personName: string, transactionId: string, currency: string, open: string, postedOn = "2026-10-01") => ({
    id: `00000000-0000-4000-8000-0000000000${n}`, workspace_id: WS, person_id: personId, person_name: personName,
    transaction_id: transactionId, transaction_version: 1, description: "Team dinner", posted_on: postedOn,
    currency_code: currency, original_minor: "3000", open_minor: open,
  });
  const db = makeDb({
    expense_people: peopleRows,
    shared_expense_shares: [
      share(11, ALI, "Ali", DINNER, "EUR", "3000"),
      share(12, ALI, "Ali", DINNER, "EUR", "1200"),
      share(13, ALI, "Ali", DINNER, "USD", "5000"),
      share(14, SARA, "Sara", DINNER, "EUR", "3000"),
      share(15, SARA, "Sara", DINNER, "EUR", "0"),
    ],
    shared_payback_review_rows: [{
      workspace_id: WS, payment_id: PAYMENT, payment_version: 2, person_id: ALI, candidate_person_ids: [ALI],
      suggested_share_ids: ["00000000-0000-4000-8000-000000000011"], description: "Ali dinner payback", posted_on: "2026-10-03",
      currency_code: "EUR", amount_minor: "3000", remaining_minor: "3000", status: "pending",
    }],
    shared_payback_allocation_rows: [{
      id: "00000000-0000-4000-8000-000000000016", workspace_id: WS, payment_id: PAYMENT, payment_version: 1,
      share_id: "00000000-0000-4000-8000-000000000015", amount_minor: "2000", currency_code: "EUR",
      description: "Sara payback", posted_on: "2026-10-04",
    }],
  });
  const read = await readSharedExpenses((db.context as unknown as { supabase: Parameters<typeof readSharedExpenses>[0] }).supabase, WS, {}, "en-IE");
  expect(read.balances).toEqual(expect.arrayContaining([
    expect.objectContaining({ personName: "Ali", currencyCode: "EUR", openMinor: "4200", openFormatted: "€42.00", direction: "owes you" }),
    expect.objectContaining({ personName: "Ali", currencyCode: "USD", openMinor: "5000" }),
    expect.objectContaining({ personName: "Sara", currencyCode: "EUR", openMinor: "3000" }),
  ]));
  expect(read.balances).toHaveLength(3);
  expect(read.pendingPaybacks).toEqual([expect.objectContaining({
    paymentId: PAYMENT, status: "pending", amountFormatted: "€30.00",
    paymentLink: `/money/transactions?transaction=${PAYMENT}`,
    needsAttentionHref: "/ai/activity?filter=attention",
  })]);
  const full = read as { pendingPaybacks: { suggestedShares: { link: string; openMinor: string }[] }[]; shares: { id: string; status: string; openMinor: string }[] };
  const pending = defined(full.pendingPaybacks[0], "pending payback");
  expect(defined(pending.suggestedShares[0], "suggested share")).toMatchObject({ link: `/money/transactions?transaction=${DINNER}`, openMinor: "3000" });
  expect(full.shares.find(row => row.id.endsWith("11"))).toMatchObject({ status: "open", openMinor: "3000" });
  await expect(readSharedExpenses((db.context as unknown as { supabase: Parameters<typeof readSharedExpenses>[0] }).supabase, WS, { personName: "Nobody" }, "en-IE")).resolves.toMatchObject({ error: expect.stringContaining("Nobody") });
});

it("resolves exact people and amounts into a versioned split whose own share keeps the category", async () => {
  const db = makeDb({ transactions: [dinner()], expense_people: peopleRows, transaction_split_sets: [], categories: [{ id: FOOD, workspace_id: WS, name: "Food" }] });
  const draft = await resolveSharedSplitDraft(db.context, splitInput);
  expect(draft.allPeopleExisting).toBe(true);
  expect(draft.payload).toEqual({
    transactionId: DINNER, transactionVersion: 3, currencyCode: "EUR",
    children: [
      { amountMinor: "-3000", categoryId: FOOD, personId: null, personName: null, note: "" },
      { amountMinor: "-3000", categoryId: null, personId: ALI, personName: null, note: "" },
      { amountMinor: "-3000", categoryId: null, personId: SARA, personName: null, note: "" },
    ],
  });
  const renamed = await resolveSharedSplitDraft(db.context, { ...splitInput, ownCategory: "food" });
  expect(renamed.payload.children[0]?.categoryId).toBe(FOOD);
});

it("refuses duplicate people, amounts that leave no share, unknown categories, foreign and pending transactions", async () => {
  const db = makeDb({ transactions: [dinner()], expense_people: peopleRows, transaction_split_sets: [], categories: [] });
  await expect(resolveSharedSplitDraft(db.context, { transactionId: DINNER, shares: [{ personName: "Ali", amount: "10" }, { personName: "ALI", amount: "10" }] })).rejects.toThrow("once");
  await expect(resolveSharedSplitDraft(db.context, { transactionId: DINNER, shares: [{ personName: "Ali", amount: "90" }] })).rejects.toThrow("less than the purchase");
  await expect(resolveSharedSplitDraft(db.context, { ...splitInput, ownCategory: "Missing" })).rejects.toThrow("category");
  const foreign = makeDb({ transactions: [dinner({ workspace_id: OTHER_WS })], expense_people: peopleRows, transaction_split_sets: [] });
  await expect(resolveSharedSplitDraft(foreign.context, splitInput)).rejects.toThrow("not found");
  const pending = makeDb({ transactions: [dinner({ status: "pending" })], expense_people: peopleRows, transaction_split_sets: [] });
  await expect(resolveSharedSplitDraft(pending.context, splitInput)).rejects.toThrow("booked");
});

it("keeps a new person name unresolved in the draft until acceptance", async () => {
  const db = makeDb({ transactions: [dinner()], expense_people: peopleRows, transaction_split_sets: [] });
  const draft = await resolveSharedSplitDraft(db.context, { transactionId: DINNER, shares: [{ personName: "Nadia", amount: "45" }] });
  expect(draft.allPeopleExisting).toBe(false);
  expect(draft.payload.children[1]).toMatchObject({ personId: null, personName: "Nadia", amountMinor: "-4500" });
  expect(draft.payload.children[0]?.amountMinor).toBe("-4500");
});

it("creating a corrected draft dismisses the earlier open draft for that transaction", async () => {
  const db = makeDb({ transactions: [dinner()], expense_people: peopleRows, transaction_split_sets: [] });
  const draft = await resolveSharedSplitDraft(db.context, splitInput);
  const earlier = { id: PROPOSAL, workspace_id: WS, kind: "shared_split", status: "proposed", conflict_key: "shared_split:earlier", chat_request_id: DRAFT_REQUEST, payload: draft.payload, title: "old", detail: "", result: null };
  db.tables.agent_proposals = [earlier];
  const created = await createSharedSplitProposal(db.context, draft);
  expect(created.replaced).toBe(1);
  expect(db.tables.agent_proposals?.find(row => row.id === PROPOSAL)).toMatchObject({ status: "rejected", result: { replaced: true } });
  expect(db.tables.agent_proposals?.find(row => row.id === created.proposalId)).toMatchObject({ kind: "shared_split", chat_request_id: DRAFT_REQUEST });
});

it("applying sends exact children through split_transaction keyed by the proposal and queues payback review for its people", async () => {
  const db = makeDb({ transactions: [dinner()], expense_people: peopleRows, transaction_split_sets: [] });
  const draft = await resolveSharedSplitDraft(db.context, splitInput);
  const applied = await applySharedSplitProposal(db.context, PROPOSAL, draft.payload);
  expect(applied).toMatchObject({ href: `/money/transactions?transaction=${DINNER}`, undo: "Undo from the transaction", setId: SET_ID });
  expect(db.calls).toContainEqual({
    name: "split_transaction",
    args: {
      p_transaction_id: DINNER, p_expected_version: 3, p_request_id: PROPOSAL,
      p_children: [
        { amount_minor: "-3000", category_id: FOOD, note: "" },
        { amount_minor: "-3000", category_id: null, note: "", person_id: ALI },
        { amount_minor: "-3000", category_id: null, note: "", person_id: SARA },
      ],
    },
  });
  expect(refreshSharedPaybacksAfterOwnerChange).toHaveBeenCalledWith(WS, { personIds: [ALI, SARA] });
});

it("applying refuses a stale version before any write and creates a named person only at acceptance", async () => {
  const stale = makeDb({ transactions: [dinner({ version: 4 })], expense_people: peopleRows, transaction_split_sets: [] });
  const draft = await resolveSharedSplitDraft(makeDb({ transactions: [dinner()], expense_people: peopleRows, transaction_split_sets: [] }).context, splitInput);
  await expect(applySharedSplitProposal(stale.context, PROPOSAL, draft.payload)).rejects.toThrow("changed");
  expect(stale.calls.filter(call => call.name === "split_transaction")).toEqual([]);
  expect(refreshSharedPaybacksAfterOwnerChange).not.toHaveBeenCalled();

  const db = makeDb({ transactions: [dinner()], expense_people: peopleRows, transaction_split_sets: [] });
  const named = await resolveSharedSplitDraft(db.context, { transactionId: DINNER, shares: [{ personName: "Nadia", amount: "45" }] });
  const applied = await applySharedSplitProposal(db.context, PROPOSAL, named.payload);
  const createdId = db.calls.find(call => call.name === "create_expense_person")?.args;
  expect(createdId).toMatchObject({ p_name: "Nadia" });
  const split = db.calls.find(call => call.name === "split_transaction");
  expect(split?.args.p_children).toEqual(expect.arrayContaining([expect.objectContaining({ person_id: expect.any(String) })]));
  expect(applied.setId).toBe(SET_ID);
});

it("requires an explicit confirmation naming each person and amount, never a general yes", () => {
  const expected = { currencyCode: "EUR", people: [{ name: "Ali", amountMinor: "-3000" }, { name: "Sara", amountMinor: "-3000" }] };
  expect(explicitSharedSplitConfirmation("yes", expected)).toBe(false);
  expect(explicitSharedSplitConfirmation("yeah, go ahead", expected)).toBe(false);
  expect(explicitSharedSplitConfirmation("Yes, split it: Ali 30 and Sara 30", expected)).toBe(true);
  expect(explicitSharedSplitConfirmation("Confirm: Ali €30.00, Sara €30.00", expected)).toBe(true);
  expect(explicitSharedSplitConfirmation("Split with Ali and Sara, 30 each", expected)).toBe(true);
  expect(explicitSharedSplitConfirmation("What if I split with Ali and Sara, 30 each?", expected)).toBe(false);
  expect(explicitSharedSplitConfirmation("Confirm: Ali 20 and Sara 30", expected)).toBe(false);
  expect(explicitSharedSplitConfirmation("Yes, split it: Ali 30 and Sara 25", expected)).toBe(false);
  expect(explicitSharedSplitConfirmation("Cancel that, Ali 30 and Sara 30", expected)).toBe(false);
});

function confirmDb(payloadOverrides: Row = {}) {
  const payload = {
    transactionId: DINNER, transactionVersion: 3, currencyCode: "EUR",
    children: [
      { amountMinor: "-3000", categoryId: FOOD, personId: null, personName: null, note: "" },
      { amountMinor: "-3000", categoryId: null, personId: ALI, personName: null, note: "" },
      { amountMinor: "-3000", categoryId: null, personId: SARA, personName: null, note: "" },
    ],
  };
  const db = makeDb({
    transactions: [dinner()],
    expense_people: peopleRows,
    transaction_split_sets: [],
    chat_requests: [{ id: DRAFT_REQUEST, workspace_id: WS, conversation_id: VOICE_CONVERSATION, "context->>via": "call", status: "completed" }],
    agent_proposals: [{ id: PROPOSAL, workspace_id: WS, kind: "shared_split", status: "proposed", conflict_key: "shared_split:draft", chat_request_id: DRAFT_REQUEST, payload: { ...payload, ...payloadOverrides }, title: "Split", detail: "", result: null }],
  });
  const input = {
    proposalId: PROPOSAL, decision: "confirm" as const, transactionId: DINNER, transactionVersion: 3,
    ownAmountMinor: "-3000", shares: [{ personId: ALI, amountMinor: "-3000" }, { personId: SARA, amountMinor: "-3000" }],
  };
  return { db, input, meta: { message: "Yes, split it: Ali 30 and Sara 30", conversationId: VOICE_CONVERSATION, requestId: CONFIRM_REQUEST, answeredRequestIds: [DRAFT_REQUEST] } };
}

it("voice confirmation applies the exact read-back draft once and a replay writes nothing more", async () => {
  const { db, input, meta } = confirmDb();
  const applied = await confirmSharedSplit(db.context, input, meta);
  expect(applied).toMatchObject({ accepted: true, href: `/money/transactions?transaction=${DINNER}`, setId: SET_ID });
  expect(db.tables.agent_proposals?.[0]).toMatchObject({ status: "accepted" });
  expect(db.calls.filter(call => call.name === "split_transaction")).toHaveLength(1);
  const replayed = await confirmSharedSplit(db.context, input, meta);
  expect(replayed).toMatchObject({ accepted: true, alreadyApplied: true });
  expect(db.calls.filter(call => call.name === "split_transaction")).toHaveLength(1);
});

it("voice confirmation refuses a general yes, a stale version, a draft never read back, and a canceled draft request", async () => {
  const general = confirmDb();
  await expect(confirmSharedSplit(general.db.context, general.input, { ...general.meta, message: "yes" })).rejects.toThrow("exact split");
  expect(general.db.calls.filter(call => call.name === "split_transaction")).toEqual([]);
  expect(general.db.tables.agent_proposals?.[0]?.status).toBe("proposed");

  const stale = confirmDb();
  await expect(confirmSharedSplit(stale.db.context, { ...stale.input, transactionVersion: 2 }, stale.meta)).rejects.toThrow("stale");
  expect(stale.db.calls.filter(call => call.name === "split_transaction")).toEqual([]);

  const unread = confirmDb();
  await expect(confirmSharedSplit(unread.db.context, unread.input, { ...unread.meta, answeredRequestIds: [] })).rejects.toThrow("not read back");
  await expect(confirmSharedSplit(unread.db.context, unread.input, { ...unread.meta, requestId: DRAFT_REQUEST })).rejects.toThrow("later turn");
  await expect(confirmSharedSplit(unread.db.context, unread.input, { ...unread.meta, conversationId: OTHER_WS })).rejects.toThrow("no longer current");

  const canceled = confirmDb();
  canceled.db.tables.chat_requests = [{ id: DRAFT_REQUEST, workspace_id: WS, status: "canceled" }];
  await expect(confirmSharedSplit(canceled.db.context, canceled.input, canceled.meta)).rejects.toThrow("no longer current");
  expect(canceled.db.calls.filter(call => call.name === "split_transaction")).toEqual([]);
});

it("voice confirmation refuses a dismissed draft and cancels an open draft without splitting", async () => {
  const dismissed = confirmDb();
  const row = dismissed.db.tables.agent_proposals?.[0];
  if (row) row.status = "rejected";
  await expect(confirmSharedSplit(dismissed.db.context, dismissed.input, dismissed.meta)).rejects.toThrow("no longer current");
  expect(dismissed.db.calls.filter(call => call.name === "split_transaction")).toEqual([]);

  const { db, input, meta } = confirmDb();
  await expect(confirmSharedSplit(db.context, { proposalId: PROPOSAL, decision: "cancel" }, meta)).resolves.toMatchObject({ canceled: true });
  expect(db.tables.agent_proposals?.[0]?.status).toBe("rejected");
  expect(db.calls.filter(call => call.name === "split_transaction")).toEqual([]);
  void input;
});
