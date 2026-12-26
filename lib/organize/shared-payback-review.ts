import type { Db, ReadonlyDb } from "@/lib/database";
import {
  listPersonLines,
  listSharedExpensePeople,
  listSharedPaybackReviews,
  queueSharedPaybackReviews,
} from "@/lib/finance/shared-expenses";
import { rateBook, type RateBook } from "@/lib/finance/fx";
import { linesPaidBack } from "@/lib/finance/paybacks";
import { loadRates } from "@/lib/finance/balances";
import { isLoanLine, type ExpensePerson, type PersonLine, type SharedPaybackReview, type SharedPaybackSuggestion } from "@/lib/finance/paybacks";
import { loadRawContext, type RawContext } from "@/lib/bank/raw-context";
import { loadOwnAccounts, sourceIbans } from "@/lib/finance/own-transfers";
import { normalizeIban } from "@/lib/iban";
import { wealthAmount } from "@/lib/finance/wealth";
import { serviceDb } from "@/lib/service-db";
import { loadLoanPayoutIds } from "@/lib/finance/shared-expenses";
import { logError } from "@/lib/log";
import { looksLikePerson, normalizeName, normalizeText } from "./organizer";
import { containingText } from "@/lib/like-pattern";

type Payment = {
  id: string;
  version: number;
  description: string;
  amountMinor: bigint;
  currencyCode: string;
  postedOn: string;
  accountId: string;
  identityId: string | null;
  merchantId: string | null;
  originalRows: unknown[];
};

type IdentityRow = { id: string; kind: string; displayName: string; personId: string | null };

type OpenLines = { lines: PersonLine[]; incoming: boolean; outgoing: boolean };

type Result<T> = { data: T | null; error: { message: string } | null };

const PAYMENT_COLUMNS = "id, version, description, amount_minor::text, currency_code, posted_on, account_id, identity_id, merchant_id, kind, status, refund_of_id, transfer_id";
const PAGE = 200;
const MAX_PERSONS = 50;
const MAX_PERSON_PAYMENTS = 500;
const MAX_SUGGESTED_SHARES = 50;

const checked = <T,>(result: Result<T>): T => {
  if (result.error) throw new Error(result.error.message);
  return (result.data ?? []) as T;
};

const minor = (value: string): bigint | null => (/^-?\d+$/.test(value.trim()) ? BigInt(value.trim()) : null);

async function loadOpenLines(db: Db, workspaceId: string): Promise<OpenLines> {
  const lines = (await listPersonLines(db, workspaceId)).filter(line => minor(line.openMinor) !== 0n);
  return { lines, incoming: lines.some(line => !line.openMinor.startsWith("-")), outgoing: lines.some(line => line.openMinor.startsWith("-")) };
}

const directionFilter = (open: OpenLines) => [open.incoming && "amount_minor.gt.0", open.outgoing && "amount_minor.lt.0"].filter(Boolean).join(",");

const owedMinor = (line: PersonLine, payment: Payment) => BigInt(line.openMinor) * (payment.amountMinor < 0n ? -1n : 1n);
const canSettle = (line: PersonLine, payment: Payment) => owedMinor(line, payment) > 0n && (!isLoanLine(line) || line.valuedOn <= payment.postedOn);

export function deferredPaybackIds(reviews: SharedPaybackReview[]): Set<string> {
  return new Set(reviews
    .filter(review => review.status === "pending" || review.status === "needs_fix"
      || (review.status === "confirmed" && minor(review.remainingMinor) === 0n))
    .map(review => review.paymentId));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function counterpartyNames(originalRows: unknown[]): string[] {
  return originalRows.flatMap(row => isRecord(row)
    ? Object.entries(row).flatMap(([key, value]) => key.trim().toLowerCase() === "counterparty" && typeof value === "string" && value.trim() ? [value.trim()] : [])
    : []);
}

function originalTexts(originalRows: unknown[]): string[] {
  return originalRows.flatMap(row => isRecord(row) ? Object.values(row).filter((value): value is string => typeof value === "string") : []);
}

function hasNameParts(fullName: string, savedName: string): boolean {
  const parts = normalizeName(savedName).split(" ").filter(Boolean), full = fullName.split(" ");
  return parts.some(part => part.length >= 3) && parts.every(part => full.includes(part));
}

function toPayment(row: Record<string, unknown>, originalRows: unknown[]): Payment | null {
  const amount = typeof row.amount_minor === "string" ? minor(row.amount_minor) : null;
  if (typeof row.id !== "string" || typeof row.version !== "number" || typeof row.description !== "string"
    || amount === null || typeof row.currency_code !== "string" || typeof row.posted_on !== "string"
    || typeof row.account_id !== "string" || row.status !== "posted" || row.kind !== "ordinary"
    || row.refund_of_id !== null || row.transfer_id !== null || amount === 0n) return null;
  return {
    id: row.id,
    version: row.version,
    description: row.description,
    amountMinor: amount,
    currencyCode: row.currency_code,
    postedOn: row.posted_on,
    accountId: row.account_id,
    identityId: typeof row.identity_id === "string" ? row.identity_id : null,
    merchantId: typeof row.merchant_id === "string" ? row.merchant_id : null,
    originalRows,
  };
}

function paymentFromSourceRow(row: Record<string, unknown>): Payment | null {
  const links = Array.isArray(row.transaction_sources) ? row.transaction_sources : [row.transaction_sources];
  for (const link of links) {
    if (!isRecord(link) || !isRecord(link.transactions)) continue;
    const payment = toPayment(link.transactions, [row.original_row]);
    if (payment) return payment;
  }
  return null;
}

function paymentFromTransactionRow(row: Record<string, unknown>): Payment | null {
  const links = Array.isArray(row.transaction_sources) ? row.transaction_sources : [];
  const originalRows = links.flatMap(link => isRecord(link) && isRecord(link.source_transactions) ? [link.source_transactions.original_row] : []);
  return toPayment(row, originalRows);
}

async function* importPaymentChunks(db: Db, workspaceId: string, importId: string, open: OpenLines): AsyncGenerator<Payment[]> {
  for (let offset = 0; ; offset += PAGE) {
    const rows = checked(await db.from("source_transactions")
      .select(`original_row, transaction_sources!inner(transactions!inner(${PAYMENT_COLUMNS}))`)
      .eq("workspace_id", workspaceId)
      .eq("import_id", importId)
      .eq("transaction_sources.transactions.status", "posted")
      .eq("transaction_sources.transactions.kind", "ordinary")
      .or(directionFilter(open), { referencedTable: "transaction_sources.transactions" })
      .is("transaction_sources.transactions.refund_of_id", null)
      .is("transaction_sources.transactions.transfer_id", null)
      .order("id")
      .range(offset, offset + PAGE - 1))
      .map(row => row as unknown as Record<string, unknown>);
    const seen = new Set<string>();
    const payments = rows.flatMap(row => {
      const payment = paymentFromSourceRow(row);
      if (!payment || seen.has(payment.id)) return [];
      seen.add(payment.id);
      return [payment];
    });
    if (payments.length) yield payments;
    if (rows.length < PAGE) return;
  }
}

async function loadBookedPayments(db: Db, workspaceId: string, column: "id" | "identity_id" | "merchant_id", ids: string[], open: OpenLines): Promise<Payment[]> {
  if (!ids.length) return [];
  const rows = checked(await db.from("transactions")
    .select(`${PAYMENT_COLUMNS}, transaction_sources(source_transactions(original_row))`)
    .eq("workspace_id", workspaceId)
    .eq("status", "posted")
    .eq("kind", "ordinary")
    .or(directionFilter(open))
    .is("refund_of_id", null)
    .is("transfer_id", null)
    .in(column, ids)
    .order("posted_on")
    .order("id")
    .range(0, MAX_PERSON_PAYMENTS - 1))
    .map(row => row as unknown as Record<string, unknown>);
  return rows.flatMap(row => {
    const payment = paymentFromTransactionRow(row);
    return payment ? [payment] : [];
  });
}

async function loadPersonPayments(db: Db, workspaceId: string, personIds: string[], open: OpenLines): Promise<Payment[]> {
  const ids = [...new Set(personIds)].sort().slice(0, MAX_PERSONS);
  if (!ids.length) return [];
  const people: ExpensePerson[] = (await listSharedExpensePeople(db, workspaceId)).filter((person: ExpensePerson) => ids.includes(person.id));
  const names = [...new Set(people.map(person => normalizeName(person.name)).filter(Boolean))];
  const [linked, aliased, merchants] = await Promise.all([
    checked(await db.from("organize_identities").select("id").eq("workspace_id", workspaceId).in("person_id", ids).limit(MAX_PERSON_PAYMENTS)),
    checked(await db.from("organize_identity_aliases").select("identity_id, value").eq("workspace_id", workspaceId).eq("alias_type", "counterparty_name").order("created_at", { ascending: false }).limit(5000)),
    checked(await db.from("merchants").select("id, name").eq("workspace_id", workspaceId).order("name").limit(5000)),
  ]);
  const identityIds = [...new Set([
    ...(linked as { id: string }[]).map(row => row.id),
    ...(aliased as { identity_id: string; value: string }[]).filter(row => names.some(name => hasNameParts(row.value, name))).map(row => row.identity_id),
  ])].sort();
  const merchantIds = [...new Set((merchants as { id: string; name: string }[])
    .filter(merchant => names.some(name => hasNameParts(normalizeName(merchant.name), name))).map(merchant => merchant.id))].sort();
  const byDescription: Payment[] = [];
  for (const person of people.slice(0, MAX_PERSONS)) {
    if (!person.name.trim()) continue;
    const rows = checked(await db.from("transactions")
      .select(`${PAYMENT_COLUMNS}, transaction_sources(source_transactions(original_row))`)
      .eq("workspace_id", workspaceId)
      .eq("status", "posted")
      .eq("kind", "ordinary")
      .or(directionFilter(open))
      .is("refund_of_id", null)
      .is("transfer_id", null)
      .ilike("description", containingText(person.name))
      .order("posted_on")
      .order("id")
      .range(0, MAX_PERSON_PAYMENTS - 1))
      .map(row => row as unknown as Record<string, unknown>);
    for (const row of rows) {
      const payment = paymentFromTransactionRow(row);
      if (payment) byDescription.push(payment);
    }
  }
  const [byIdentity, byMerchant] = await Promise.all([
    loadBookedPayments(db, workspaceId, "identity_id", identityIds, open),
    loadBookedPayments(db, workspaceId, "merchant_id", merchantIds, open),
  ]);
  const merged = new Map<string, Payment>();
  for (const payment of [...byIdentity, ...byMerchant, ...byDescription]) {
    const existing = merged.get(payment.id);
    if (!existing || (existing.originalRows.length === 0 && payment.originalRows.length > 0)) merged.set(payment.id, payment);
  }
  return [...merged.values()].sort((a, b) => a.postedOn.localeCompare(b.postedOn) || a.id.localeCompare(b.id));
}

async function loadIdentities(db: Db, workspaceId: string, ids: string[]): Promise<Map<string, IdentityRow>> {
  const found = new Map<string, IdentityRow>();
  const unique = [...new Set(ids)].sort();
  for (let offset = 0; offset < unique.length; offset += PAGE) {
    const rows = checked(await db.from("organize_identities")
      .select("id, kind, display_name, person_id")
      .eq("workspace_id", workspaceId)
      .in("id", unique.slice(offset, offset + PAGE))) as { id: string; kind: string; display_name: string; person_id: string | null }[];
    for (const row of rows) found.set(row.id, { id: row.id, kind: row.kind, displayName: row.display_name, personId: row.person_id });
  }
  return found;
}

async function loadIdentityIdsByIban(db: Db, workspaceId: string, iban: string): Promise<Map<string, IdentityRow>> {
  const aliases = checked(await db.from("organize_identity_aliases")
    .select("identity_id")
    .eq("workspace_id", workspaceId)
    .eq("alias_type", "iban")
    .eq("value", iban)) as { identity_id: string }[];
  return loadIdentities(db, workspaceId, aliases.map(row => row.identity_id));
}

function instructedMinor(raw: RawContext | null): { currency: string; amount: bigint } | null {
  if (!raw?.instructed_currency || !raw.instructed_amount) return null;
  try {
    return { currency: raw.instructed_currency, amount: wealthAmount(raw.instructed_amount.replace(/^-/, ""), raw.instructed_currency) };
  } catch {
    return null;
  }
}

function suggestLines(payment: Payment, open: PersonLine[], raw: RawContext | null, book: RateBook): string[] {
  const texts = [payment.description, raw?.counterparty_name ?? "", ...originalTexts(payment.originalRows)].join(" ");
  const referenced = open.filter(line => texts.includes(line.id) || (!isLoanLine(line) && texts.includes(line.transactionId)));
  if (referenced.length) return referenced.slice(0, MAX_SUGGESTED_SHARES).map(line => line.id);
  const instructed = instructedMinor(raw);
  if (instructed && instructed.currency !== payment.currencyCode) {
    const converted = open.find(line => line.currencyCode === instructed.currency && owedMinor(line, payment) === instructed.amount);
    if (converted) return [converted.id];
  }
  return linesPaidBack(open, payment, book).slice(0, MAX_SUGGESTED_SHARES).map(line => line.id);
}

function rateBooks(db: Db, workspaceId: string, payments: Payment[]) {
  const days = payments.map(payment => payment.postedOn).sort(), from = days[0], to = days.at(-1);
  const books = new Map<string, RateBook>();
  return async (payment: Payment, lines: PersonLine[]): Promise<RateBook> => {
    if (!from || !to || lines.every(line => line.currencyCode === payment.currencyCode)) return rateBook([], payment.currencyCode);
    const known = books.get(payment.currencyCode);
    if (known) return known;
    const book = rateBook(await loadRates(db, workspaceId, payment.currencyCode, { from, to }), payment.currencyCode);
    books.set(payment.currencyCode, book);
    return book;
  };
}

function onlyEqualLine(payment: Payment, lines: PersonLine[]): PersonLine | null {
  const equal = lines.filter(line => line.currencyCode === payment.currencyCode && canSettle(line, payment) && line.postedOn <= payment.postedOn && owedMinor(line, payment) === payment.amountMinor);
  return equal.length === 1 ? equal[0] ?? null : null;
}

async function suggestionsForPayments(db: Db, workspaceId: string, payments: Payment[], open: OpenLines, askAboutUnknownSenders: boolean): Promise<SharedPaybackSuggestion[]> {
  if (!payments.length) return [];
  const [raw, own, identities, people, loanPayouts] = await Promise.all([
    loadRawContext(db, workspaceId, payments.map(payment => payment.id)),
    loadOwnAccounts(db, workspaceId),
    loadIdentities(db, workspaceId, payments.flatMap(payment => payment.identityId ? [payment.identityId] : [])),
    listSharedExpensePeople(db, workspaceId),
    loadLoanPayoutIds(db, workspaceId),
  ]);
  const merchantIds = [...new Set(payments.flatMap(payment => payment.merchantId ? [payment.merchantId] : []))].sort();
  const merchants = new Map<string, string>();
  if (merchantIds.length) {
    for (const row of checked(await db.from("merchants").select("id, name").eq("workspace_id", workspaceId).in("id", merchantIds)) as { id: string; name: string }[])
      merchants.set(row.id, row.name);
  }
  const ibanIdentities = new Map<string, Map<string, IdentityRow>>();
  const identitiesForIban = async (iban: string): Promise<Map<string, IdentityRow>> => {
    const cached = ibanIdentities.get(iban);
    if (cached) return cached;
    const loaded = await loadIdentityIdsByIban(db, workspaceId, iban);
    ibanIdentities.set(iban, loaded);
    return loaded;
  };
  const bookFor = rateBooks(db, workspaceId, payments);
  const ownIbans = new Set([...own.tracked.keys(), ...own.untracked.keys()]);
  const suggestions: SharedPaybackSuggestion[] = [];
  for (const payment of payments) {
    const context = raw.get(payment.id) ?? null;
    if (loanPayouts.has(payment.id) || context?.own_account || context?.payment_type === "exchange") continue;
    const identity = payment.identityId ? identities.get(payment.identityId) ?? null : null;
    if (identity && (identity.kind === "own_account" || identity.kind === "internal")) continue;
    const rawIban = context?.counterparty_iban ? normalizeIban(context.counterparty_iban) : null;
    const originalIbans = payment.originalRows.flatMap(sourceIbans);
    const allIbans = [...new Set([rawIban, ...originalIbans].filter((iban): iban is string => !!iban))].sort();
    if (allIbans.some(iban => own.untracked.has(iban) || (own.tracked.has(iban) && !own.tracked.get(iban)?.has(payment.accountId)))) continue;
    const senderIbans = allIbans.filter(iban => !ownIbans.has(iban));
    const senderNames = [context?.counterparty_name, ...counterpartyNames(payment.originalRows),
      payment.merchantId ? merchants.get(payment.merchantId) : null, identity?.displayName].filter((name): name is string => !!name);
    const explicitNames = new Set(senderNames.map(normalizeName).filter(Boolean));
    const trustedPersonIds = new Set<string>();
    for (const iban of senderIbans) {
      for (const linked of (await identitiesForIban(iban)).values()) {
        if (linked.personId) trustedPersonIds.add(linked.personId);
      }
    }
    const candidateIds = new Set(trustedPersonIds);
    if (!candidateIds.size) {
      if (identity?.personId) candidateIds.add(identity.personId);
      const exact = people.filter(person => explicitNames.has(normalizeName(person.name)));
      const named = exact.length ? exact : people.filter(person => [...explicitNames].some(name => hasNameParts(name, person.name)));
      for (const person of named) candidateIds.add(person.id);
      const explicitMatch = named.length > 0;
      if (!explicitMatch && !identity?.personId) {
        const description = ` ${normalizeText(payment.description)} `;
        for (const person of people) {
          const normalized = normalizeText(person.name);
          if (normalized.length >= 3 && description.includes(` ${normalized} `)) candidateIds.add(person.id);
        }
      }
    }
    const settleable = open.lines.filter(line => candidateIds.has(line.personId) && canSettle(line, payment));
    const openCandidates = [...new Set(settleable.map(line => line.personId))].sort();
    if (!openCandidates.length) {
      const equal = askAboutUnknownSenders && !candidateIds.size && senderNames.some(looksLikePerson) ? onlyEqualLine(payment, open.lines) : null;
      if (equal) suggestions.push({ paymentId: payment.id, paymentVersion: payment.version, personId: null, candidatePersonIds: [equal.personId], suggestedShareIds: [equal.id] });
      continue;
    }
    const [only] = openCandidates;
    if (openCandidates.length > 1 || !only) {
      suggestions.push({ paymentId: payment.id, paymentVersion: payment.version, personId: null, candidatePersonIds: openCandidates, suggestedShareIds: [] });
      continue;
    }
    suggestions.push({
      paymentId: payment.id,
      paymentVersion: payment.version,
      personId: trustedPersonIds.size === 1 && trustedPersonIds.has(only) ? only : null,
      candidatePersonIds: [only],
      suggestedShareIds: suggestLines(payment, settleable, context, await bookFor(payment, settleable)),
    });
  }
  return suggestions;
}

const question = ({ personId, candidatePersonIds, suggestedShareIds }: Pick<SharedPaybackSuggestion, "personId" | "candidatePersonIds" | "suggestedShareIds">) =>
  JSON.stringify([personId, candidatePersonIds, suggestedShareIds]);
const sameQuestion = (review: SharedPaybackReview, suggestion: SharedPaybackSuggestion) => question(review) === question(suggestion);

async function queueNewSuggestions(db: Db, workspaceId: string, suggestions: SharedPaybackSuggestion[]): Promise<void> {
  const fresh: SharedPaybackSuggestion[] = [];
  for (const suggestion of suggestions) {
    const existing = await listSharedPaybackReviews(db, workspaceId, { paymentId: suggestion.paymentId });
    const alreadyAsked = existing.some((review: SharedPaybackReview) => review.paymentVersion === suggestion.paymentVersion
      && (review.status !== "pending" || sameQuestion(review, suggestion)));
    if (alreadyAsked) continue;
    const staleAnswer = existing.some((review: SharedPaybackReview) => review.status === "confirmed" || review.status === "unrelated" || review.status === "needs_fix");
    if (staleAnswer) continue;
    fresh.push(suggestion);
  }
  if (fresh.length) await queueSharedPaybackReviews(db, workspaceId, fresh);
}

export async function refreshSharedPaybackReviews(
  db: Db,
  workspaceId: string,
  target: { importId: string } | { personIds: string[] } | { paymentId: string },
): Promise<void> {
  const open = await loadOpenLines(db, workspaceId);
  if (!open.lines.length) return;
  const seen = new Set<string>();
  const askAboutUnknownSenders = "importId" in target;
  const process = async (payments: Payment[]) => {
    const unseen = payments.filter(payment => !seen.has(payment.id));
    for (const payment of unseen) seen.add(payment.id);
    if (!unseen.length) return;
    await queueNewSuggestions(db, workspaceId, await suggestionsForPayments(db, workspaceId, unseen, open, askAboutUnknownSenders));
  };
  if ("importId" in target) {
    for await (const payments of importPaymentChunks(db, workspaceId, target.importId, open)) await process(payments);
    return;
  }
  if ("paymentId" in target) {
    await process(await loadBookedPayments(db, workspaceId, "id", [target.paymentId], open));
    return;
  }
  await process(await loadPersonPayments(db, workspaceId, target.personIds, open));
}

export async function refreshPaybacksForOpenPeople(db: Db, workspaceId: string): Promise<SharedPaybackReview[]> {
  const open = await loadOpenLines(db, workspaceId);
  const personIds = [...new Set(open.lines.map(line => line.personId))];
  for (let offset = 0; offset < personIds.length; offset += MAX_PERSONS) await refreshSharedPaybackReviews(db, workspaceId, { personIds: personIds.slice(offset, offset + MAX_PERSONS) });
  return (await listSharedPaybackReviews(db, workspaceId, { openOnly: true })).filter(review => review.status === "pending");
}

export async function refreshPaybacksAfterPersonChange(workspaceId: string, personId: string): Promise<void> {
  try { await refreshSharedPaybacksAfterOwnerChange(workspaceId, { personIds: [personId] }); }
  catch (cause) { logError("server", "payback_review_could_not_refresh", "Could not look for paybacks after a change to a person", cause, { workspaceId }); }
}

export async function refreshPaybacksAfterLoanChange(db: ReadonlyDb, workspaceId: string, loanId: string): Promise<void> {
  const { data, error } = await db.from("wealth_items").select("person_id").eq("workspace_id", workspaceId).eq("id", loanId).maybeSingle();
  if (error) throw new Error(error.message);
  if (data?.person_id) await refreshPaybacksAfterPersonChange(workspaceId, data.person_id);
}

export const refreshSharedPaybacksAfterOwnerChange = (workspaceId: string, target: { personIds: string[] } | { paymentId: string }) =>
  refreshSharedPaybackReviews(serviceDb(), workspaceId, target);
