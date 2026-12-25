import { cache } from "react";
import { z } from "zod";
import { checkedIban } from "@/lib/iban";
import { allPages } from "@/lib/all-pages";
import type { Db, ReadonlyDb } from "@/lib/database";
import type { ExpensePerson, LoanRepayment, PersonLine, PersonLoan, SharedExpenseShare, SharedPaybackAllocation, SharedPaybackDecision, SharedPaybackReview, SharedPaybackSuggestion, SharedPeopleMovement } from "./shared-expense-types";
import { absMinor } from "./minor";

const personResult = z.object({ id: z.uuid(), name: z.string() }).strict();
const minorText = z.string().regex(/^-?(0|[1-9][0-9]*)$/);
const positiveMinor = z.string().regex(/^[0-9]{1,19}$/).refine(value => BigInt(value) > 0n && BigInt(value) <= 9223372036854775807n, "Amount must be positive");

const decisionInput = z.object({
  paymentId: z.uuid(),
  paymentVersion: z.number().int().min(0).max(2147483647),
  requestId: z.uuid(),
}).and(z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("confirm"),
    shares: z.array(z.object({ shareId: z.uuid(), transactionVersion: z.number().int().min(0).max(2147483647), amountMinor: positiveMinor, shareMinor: positiveMinor.optional() }).strict()).max(50)
      .refine(rows => new Set(rows.map(row => row.shareId)).size === rows.length, "Add each share once"),
    loans: z.array(z.object({ itemId: z.uuid(), amountMinor: positiveMinor }).strict()).max(50).default([])
      .refine(rows => new Set(rows.map(row => row.itemId)).size === rows.length, "Add each loan once"),
    payerPersonId: z.uuid().optional(),
    rememberSenderAs: z.uuid().optional(),
  }).strict().refine(decision => decision.shares.length + decision.loans.length > 0, "Pick what this pays back"),
  z.object({ kind: z.literal("unrelated") }).strict(),
]));

const suggestionInput = z.object({
  paymentId: z.uuid(),
  paymentVersion: z.number().int().min(0).max(2147483647),
  personId: z.uuid().nullable(),
  candidatePersonIds: z.array(z.uuid()).max(50),
  suggestedShareIds: z.array(z.uuid()).max(50),
}).strict();

async function rows<T>(query: PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function listSharedExpensePeople(db: ReadonlyDb, workspaceId: string): Promise<ExpensePerson[]> {
  const data = await rows(db.from("expense_people").select("id, name").eq("workspace_id", workspaceId).order("name").limit(5000));
  return data.map(row => ({ id: row.id, name: row.name }));
}

export async function listExpensePersonAccounts(db: ReadonlyDb, workspaceId: string): Promise<Record<string, string>> {
  const identities = await rows(db.from("organize_identities").select("id, person_id").eq("workspace_id", workspaceId).not("person_id", "is", null).limit(5000));
  if (!identities.length) return {};
  const aliases = await rows(db.from("organize_identity_aliases").select("identity_id, value").eq("workspace_id", workspaceId).eq("alias_type", "iban")
    .in("identity_id", identities.map(identity => identity.id)).order("created_at").limit(5000));
  const personByIdentity = new Map(identities.map(identity => [identity.id, identity.person_id]));
  return Object.fromEntries(aliases.flatMap(alias => {
    const personId = personByIdentity.get(alias.identity_id);
    return personId ? [[personId, `••${alias.value.slice(-4)}`]] : [];
  }));
}

export async function expensePersonIban(db: ReadonlyDb, workspaceId: string, personId: string): Promise<string | null> {
  const identities = await rows(db.from("organize_identities").select("id").eq("workspace_id", workspaceId).eq("person_id", personId).limit(100));
  if (!identities.length) return null;
  const aliases = await rows(db.from("organize_identity_aliases").select("value").eq("workspace_id", workspaceId).eq("alias_type", "iban").in("identity_id", identities.map(identity => identity.id)).order("created_at", { ascending: false }).limit(1));
  return aliases[0]?.value ?? null;
}

export async function setExpensePersonAccount(db: Db, personId: string, iban: string | null): Promise<void> {
  const value = iban === null ? null : checkedIban(iban);
  if (iban !== null && !value) throw new Error("Check the IBAN");
  const { error } = await db.rpc("set_expense_person_account", { p_person: z.uuid().parse(personId), p_iban: value as string });
  if (error) throw new Error(error.message);
}

export async function listSharedExpenseShares(db: ReadonlyDb, workspaceId: string, filter?: { personId?: string; transactionId?: string }): Promise<SharedExpenseShare[]> {
  let query = db.from("shared_expense_shares")
    .select("id, person_id, person_name, transaction_id, transaction_version, description, posted_on, currency_code, original_minor::text, open_minor::text")
    .eq("workspace_id", workspaceId);
  if (filter?.personId) query = query.eq("person_id", z.uuid().parse(filter.personId));
  if (filter?.transactionId) query = query.eq("transaction_id", z.uuid().parse(filter.transactionId));
  const data = await rows(query.order("posted_on").order("id").limit(5000));
  return data.flatMap(row => row.person_id ? [{
    id: row.id,
    personId: row.person_id,
    personName: row.person_name,
    transactionId: row.transaction_id,
    transactionVersion: row.transaction_version,
    description: row.description,
    postedOn: row.posted_on,
    currencyCode: row.currency_code,
    originalMinor: minorText.parse(row.original_minor),
    openMinor: minorText.parse(row.open_minor),
  }] : []);
}

const loanRepayments = (db: ReadonlyDb, workspaceId: string) => db.from("iou_repayments")
  .select("id, item_id, transaction_id, applied_minor::text, currency_code, transaction_posted_on, wealth_event_id, transactions(version, description), wealth_items!inner(version), wealth_events!inner(settled:after->>removed_at)")
  .eq("workspace_id", workspaceId).is("undone_at", null);

export async function sharedWith(db: ReadonlyDb, workspaceId: string, transactionIds: string[]): Promise<Record<string, string[]>> {
  if (!transactionIds.length) return {};
  const names: Record<string, string[]> = {};
  for (const row of await rows(db.from("shared_expense_shares").select("transaction_id, person_name").eq("workspace_id", workspaceId).in("transaction_id", transactionIds).order("person_name").limit(5000)))
    if (row.transaction_id && row.person_name && !names[row.transaction_id]?.includes(row.person_name)) (names[row.transaction_id] ??= []).push(row.person_name);
  return names;
}

export async function listLoanRepayments(db: ReadonlyDb, workspaceId: string, filter?: { paymentId?: string }): Promise<LoanRepayment[]> {
  let query = loanRepayments(db, workspaceId);
  if (filter?.paymentId) query = query.eq("transaction_id", z.uuid().parse(filter.paymentId));
  const data = await rows(query.order("transaction_posted_on").order("id").limit(5000));
  return data.flatMap(row => row.transaction_id && row.transactions ? [{
    id: row.id,
    paymentId: row.transaction_id,
    paymentVersion: row.transactions.version,
    shareId: row.item_id,
    amountMinor: minorText.parse(row.applied_minor),
    currencyCode: row.currency_code,
    settledMinor: row.applied_minor,
    settledCurrency: row.currency_code,
    description: row.transactions.description,
    postedOn: row.transaction_posted_on,
    wealthEventId: row.wealth_event_id,
    loanVersion: row.wealth_items.version,
  }] : []);
}

async function listPersonLoans(db: ReadonlyDb, workspaceId: string, filter?: { personIds?: string[]; openOnly?: boolean }): Promise<PersonLoan[]> {
  let query = db.from("wealth_items")
    .select("id, version, person_id, amount_minor::text, currency_code, as_of, removed_at, expense_people!inner(name)")
    .eq("workspace_id", workspaceId).not("person_id", "is", null).is("linked_account_id", null);
  if (filter?.personIds) query = query.in("person_id", filter.personIds);
  if (filter?.openOnly) query = query.is("removed_at", null);
  const items = await rows(query.order("as_of").order("id").limit(5000));
  if (!items.length) return [];
  const [repaid, starts] = await Promise.all([
    rows(loanRepayments(db, workspaceId).limit(5000)),
    rows(db.from("wealth_events").select("item_id, started:after->>as_of").eq("workspace_id", workspaceId).is("before", null).in("item_id", items.map(item => item.id)).limit(5000)),
  ]);
  const paidBack = new Map<string, { minor: bigint; settled: boolean }>();
  for (const row of repaid) {
    const so = paidBack.get(row.item_id) ?? { minor: 0n, settled: false };
    paidBack.set(row.item_id, { minor: so.minor + BigInt(row.applied_minor), settled: so.settled || row.wealth_events.settled !== null });
  }
  const startedOn = new Map(starts.map(row => [row.item_id, row.started]));
  return items.flatMap(item => {
    const paid = paidBack.get(item.id);
    if (!item.person_id || (item.removed_at && !paid?.settled)) return [];
    const open = item.removed_at ? 0n : BigInt(minorText.parse(item.amount_minor));
    return [{
      id: item.id,
      personId: item.person_id,
      personName: item.expense_people.name,
      description: "Loan",
      postedOn: startedOn.get(item.id) ?? item.as_of,
      currencyCode: item.currency_code,
      originalMinor: (absMinor(open) + (paid?.minor ?? 0n)).toString(),
      openMinor: open.toString(),
      loanVersion: item.version,
      valuedOn: item.as_of,
    }];
  });
}

export async function listPersonLines(db: ReadonlyDb, workspaceId: string): Promise<PersonLine[]> {
  return (await Promise.all([listSharedExpenseShares(db, workspaceId), listPersonLoans(db, workspaceId)])).flat();
}

export async function listSharedPaybackReviews(db: ReadonlyDb, workspaceId: string, filter?: { paymentId?: string; openOnly?: boolean }): Promise<SharedPaybackReview[]> {
  let query = db.from("shared_payback_review_rows")
    .select("payment_id, payment_version, person_id, candidate_person_ids, suggested_share_ids, description, posted_on, currency_code, amount_minor::text, remaining_minor::text, status")
    .eq("workspace_id", workspaceId);
  if (filter?.paymentId) query = query.eq("payment_id", z.uuid().parse(filter.paymentId));
  if (filter?.openOnly) query = query.in("status", ["pending", "needs_fix"]);
  const data = await rows(query.order("posted_on").order("payment_id").limit(5000));
  return data.map(row => ({
    paymentId: row.payment_id,
    paymentVersion: row.payment_version,
    personId: row.person_id,
    candidatePersonIds: row.candidate_person_ids,
    suggestedShareIds: row.suggested_share_ids,
    description: row.description,
    postedOn: row.posted_on,
    currencyCode: row.currency_code,
    amountMinor: minorText.parse(row.amount_minor),
    remainingMinor: minorText.parse(row.remaining_minor),
    status: z.enum(["pending", "confirmed", "unrelated", "needs_fix"]).parse(row.status),
  }));
}

export async function listSharedPaybackAllocations(db: ReadonlyDb, workspaceId: string, filter?: { paymentId?: string; shareIds?: string[] }): Promise<SharedPaybackAllocation[]> {
  let query = db.from("shared_payback_allocation_rows")
    .select("id, payment_id, payment_version, share_id, amount_minor::text, currency_code, share_minor::text, share_currency, description, posted_on")
    .eq("workspace_id", workspaceId);
  if (filter?.paymentId) query = query.eq("payment_id", z.uuid().parse(filter.paymentId));
  if (filter?.shareIds?.length) query = query.in("share_id", filter.shareIds.map(id => z.uuid().parse(id)));
  const data = await rows(query.order("posted_on").order("id").limit(5000));
  return data.map(row => ({
    id: row.id,
    paymentId: row.payment_id,
    paymentVersion: row.payment_version,
    shareId: row.share_id,
    amountMinor: minorText.parse(row.amount_minor),
    currencyCode: row.currency_code,
    settledMinor: minorText.parse(row.share_minor ?? row.amount_minor),
    settledCurrency: row.share_currency ?? row.currency_code,
    description: row.description,
    postedOn: row.posted_on,
  }));
}

export async function createSharedExpensePerson(db: Db, name: string): Promise<ExpensePerson> {
  const clean = z.string().trim().min(1).max(100).parse(name);
  const { data, error } = await db.rpc("create_expense_person", { p_name: clean });
  if (error) throw new Error(error.message);
  return personResult.parse(data);
}

export async function decideSharedPayback(db: Db, input: SharedPaybackDecision): Promise<void> {
  const parsed = decisionInput.parse(input);
  const decision = parsed.kind === "confirm"
    ? {
        kind: "confirm" as const,
        shares: parsed.shares,
        ...(parsed.loans.length ? { loans: parsed.loans } : {}),
        ...(parsed.payerPersonId ? { payerPersonId: parsed.payerPersonId } : {}),
        ...(parsed.rememberSenderAs ? { rememberSenderAs: parsed.rememberSenderAs } : {}),
      }
    : { kind: "unrelated" as const };
  const { error } = await db.rpc("decide_shared_payback", {
    p_payment_id: parsed.paymentId,
    p_expected_version: parsed.paymentVersion,
    p_request_id: parsed.requestId,
    p_decision: decision,
  });
  if (error) throw new Error(error.message);
}

export async function undoSharedPayback(db: Db, allocationId: string, paymentVersion: number, requestId: string): Promise<void> {
  const { error } = await db.rpc("undo_shared_payback", {
    p_allocation_id: z.uuid().parse(allocationId),
    p_expected_version: z.number().int().min(0).max(2147483647).parse(paymentVersion),
    p_request_id: z.uuid().parse(requestId),
  });
  if (error) throw new Error(error.message);
}

export type SharedEffectivePersonRow = {
  id: string;
  parent_transaction_id: string;
  person_id: string | null;
  amount_minor: string;
  currency_code: string;
  posted_on: string;
  refund_of_id: string | null;
};

type SettledShare = Pick<SharedPaybackAllocation, "id" | "shareId" | "settledMinor" | "settledCurrency">;

export function sharedPeopleMovementsFromRows(rows: SharedEffectivePersonRow[], allocations: SettledShare[]): SharedPeopleMovement[] {
  const byId = new Map(allocations.map(allocation => [allocation.id, allocation]));
  const movements: SharedPeopleMovement[] = [];
  for (const row of rows) {
    if (!row.person_id) continue;
    const personId = z.uuid().parse(row.person_id);
    minorText.parse(row.amount_minor);
    z.iso.date().parse(row.posted_on);
    const amount = BigInt(row.amount_minor);
    const allocation = byId.get(row.id);
    if (allocation) {
      movements.push({ personId, currencyCode: allocation.settledCurrency, postedOn: row.posted_on, deltaMinor: (-BigInt(allocation.settledMinor)).toString(), source: "payback", sourceTransactionId: row.parent_transaction_id, shareId: allocation.shareId });
    } else if (row.refund_of_id) {
      movements.push({ personId, currencyCode: row.currency_code, postedOn: row.posted_on, deltaMinor: (-absMinor(amount)).toString(), source: "refund", sourceTransactionId: row.parent_transaction_id, shareId: null });
    } else {
      movements.push({ personId, currencyCode: row.currency_code, postedOn: row.posted_on, deltaMinor: (-amount).toString(), source: "purchase", sourceTransactionId: row.parent_transaction_id, shareId: row.id });
    }
  }
  return movements.sort((a, b) => a.postedOn.localeCompare(b.postedOn) || a.sourceTransactionId.localeCompare(b.sourceTransactionId) || a.personId.localeCompare(b.personId));
}

export const loadSharedPeopleMovements = cache(async (db: ReadonlyDb, workspaceId: string): Promise<SharedPeopleMovement[]> => {
  const workspace = workspaceId;
  const [rows, allocations] = await Promise.all([
    allPages<SharedEffectivePersonRow>((start, end, count) => db.from("effective_transactions")
      .select("id, parent_transaction_id, person_id, amount_minor::text, currency_code, posted_on, refund_of_id", count ? { count } : undefined)
      .eq("workspace_id", workspace).eq("status", "posted").eq("kind", "transfer").not("person_id", "is", null).order("id").range(start, end)),
    allPages<{ id: string; share_id: string; share_minor: string; share_currency: string }>((start, end, count) => db.from("shared_payback_allocation_rows")
      .select("id, share_id, share_minor::text, share_currency", count ? { count } : undefined)
      .eq("workspace_id", workspace).order("id").range(start, end)),
  ]);
  return sharedPeopleMovementsFromRows(rows, allocations.map(row => ({ id: row.id, shareId: row.share_id, settledMinor: row.share_minor, settledCurrency: row.share_currency })));
});

export function sharedPeopleTotals(movements: SharedPeopleMovement[], asOf: string) {
  z.iso.date().parse(asOf);
  const totals = new Map<string, { personId: string; currencyCode: string; netMinor: bigint }>();
  for (const movement of movements) {
    if (movement.postedOn > asOf) continue;
    const key = `${movement.personId}:${movement.currencyCode}`;
    const total = totals.get(key) ?? { personId: movement.personId, currencyCode: movement.currencyCode, netMinor: 0n };
    total.netMinor += BigInt(movement.deltaMinor);
    totals.set(key, total);
  }
  return [...totals.values()].filter(total => total.netMinor !== 0n)
    .sort((a, b) => a.personId.localeCompare(b.personId) || a.currencyCode.localeCompare(b.currencyCode))
    .map(total => ({ personId: total.personId, currencyCode: total.currencyCode, netMinor: total.netMinor.toString() }));
}

export async function queueSharedPaybackReviews(db: Db, workspaceId: string, suggestions: SharedPaybackSuggestion[]): Promise<void> {
  const parsedWorkspace = z.uuid().parse(workspaceId);
  const parsed = z.array(suggestionInput).max(500).parse(suggestions)
    .map(row => ({
      paymentId: row.paymentId,
      paymentVersion: row.paymentVersion,
      personId: row.personId,
      candidatePersonIds: [...new Set(row.candidatePersonIds)],
      suggestedShareIds: [...new Set(row.suggestedShareIds)],
    }));
  if (!parsed.length) return;
  const { error } = await db.rpc("queue_shared_payback_reviews", { p_workspace: parsedWorkspace, p_suggestions: parsed });
  if (error) throw new Error(error.message);
}
