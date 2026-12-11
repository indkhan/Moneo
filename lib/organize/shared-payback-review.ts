import type { Db } from "@/lib/database";
import {
  listSharedExpensePeople,
  listSharedExpenseShares,
  listSharedPaybackReviews,
  queueSharedPaybackReviews,
} from "@/lib/finance/shared-expenses";
import type { ExpensePerson, SharedExpenseShare, SharedPaybackReview, SharedPaybackSuggestion } from "@/lib/finance/shared-expense-types";
import { loadRawContext, type RawContext } from "@/lib/bank/raw-context";
import { loadOwnAccounts, sourceIbans } from "@/lib/finance/own-transfers";
import { normalizeIban } from "@/lib/iban";
import { wealthAmount } from "@/lib/finance/wealth";
import { serviceDb } from "@/lib/service-db";
import { normalizeName, normalizeText } from "./identity";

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

function toPayment(row: Record<string, unknown>, originalRows: unknown[]): Payment | null {
  const amount = typeof row.amount_minor === "string" ? minor(row.amount_minor) : null;
  if (typeof row.id !== "string" || typeof row.version !== "number" || typeof row.description !== "string"
    || amount === null || typeof row.currency_code !== "string" || typeof row.posted_on !== "string"
    || typeof row.account_id !== "string" || row.status !== "posted" || row.kind !== "ordinary"
    || row.refund_of_id !== null || row.transfer_id !== null || amount <= 0n) return null;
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

async function* importPaymentChunks(db: Db, workspaceId: string, importId: string): AsyncGenerator<Payment[]> {
  for (let offset = 0; ; offset += PAGE) {
    const rows = checked(await db.from("source_transactions")
      .select(`original_row, transaction_sources!inner(transactions!inner(${PAYMENT_COLUMNS}))`)
      .eq("workspace_id", workspaceId)
      .eq("import_id", importId)
      .eq("transaction_sources.transactions.status", "posted")
      .eq("transaction_sources.transactions.kind", "ordinary")
      .gt("transaction_sources.transactions.amount_minor", 0)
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

async function loadBookedPayments(db: Db, workspaceId: string, column: "id" | "identity_id" | "merchant_id", ids: string[]): Promise<Payment[]> {
  if (!ids.length) return [];
  const rows = checked(await db.from("transactions")
    .select(`${PAYMENT_COLUMNS}, transaction_sources(source_transactions(original_row))`)
    .eq("workspace_id", workspaceId)
    .eq("status", "posted")
    .eq("kind", "ordinary")
    .gt("amount_minor", 0)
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

async function loadPersonPayments(db: Db, workspaceId: string, personIds: string[]): Promise<Payment[]> {
  const ids = [...new Set(personIds)].sort().slice(0, MAX_PERSONS);
  if (!ids.length) return [];
  const people: ExpensePerson[] = (await listSharedExpensePeople(db, workspaceId)).filter((person: ExpensePerson) => ids.includes(person.id));
  const names = [...new Set(people.map(person => normalizeName(person.name)).filter(Boolean))];
  const [linked, aliased, merchants] = await Promise.all([
    checked(await db.from("organize_identities").select("id").eq("workspace_id", workspaceId).in("person_id", ids).limit(MAX_PERSON_PAYMENTS)),
    names.length
      ? checked(await db.from("organize_identity_aliases").select("identity_id").eq("workspace_id", workspaceId).eq("alias_type", "counterparty_name").in("value", names).limit(MAX_PERSON_PAYMENTS))
      : Promise.resolve([] as { identity_id: string }[]),
    checked(await db.from("merchants").select("id, name").eq("workspace_id", workspaceId).order("name").limit(5000)),
  ]);
  const identityIds = [...new Set([
    ...(linked as { id: string }[]).map(row => row.id),
    ...(aliased as { identity_id: string }[]).map(row => row.identity_id),
  ])].sort();
  const merchantIds = [...new Set((merchants as { id: string; name: string }[])
    .filter(merchant => names.includes(normalizeName(merchant.name))).map(merchant => merchant.id))].sort();
  const byDescription: Payment[] = [];
  for (const person of people.slice(0, MAX_PERSONS)) {
    const needle = person.name.replace(/[%_\\]/g, "\\$&");
    if (!needle.trim()) continue;
    const rows = checked(await db.from("transactions")
      .select(`${PAYMENT_COLUMNS}, transaction_sources(source_transactions(original_row))`)
      .eq("workspace_id", workspaceId)
      .eq("status", "posted")
      .eq("kind", "ordinary")
      .gt("amount_minor", 0)
      .is("refund_of_id", null)
      .is("transfer_id", null)
      .ilike("description", `%${needle}%`)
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
    loadBookedPayments(db, workspaceId, "identity_id", identityIds),
    loadBookedPayments(db, workspaceId, "merchant_id", merchantIds),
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

function suggestShares(payment: Payment, shares: SharedExpenseShare[], raw: RawContext | null): string[] {
  const open = shares
    .filter(share => { const value = minor(share.openMinor); return value !== null && value > 0n; })
    .sort((a, b) => a.postedOn.localeCompare(b.postedOn) || a.id.localeCompare(b.id))
    .slice(0, MAX_SUGGESTED_SHARES);
  if (!open.length) return [];
  const texts = [payment.description, raw?.counterparty_name ?? "", ...originalTexts(payment.originalRows)].join(" ");
  const referenced = open.filter(share => texts.includes(share.id) || texts.includes(share.transactionId));
  if (referenced.length) return referenced.map(share => share.id);
  const instructed = instructedMinor(raw);
  if (instructed && instructed.currency !== payment.currencyCode) {
    const converted = open.filter(share => share.currencyCode === instructed.currency && minor(share.openMinor) === instructed.amount);
    if (converted.length) return [converted[0].id];
  }
  const sameCurrency = open.filter(share => share.currencyCode === payment.currencyCode);
  const exact = sameCurrency.filter(share => minor(share.openMinor) === payment.amountMinor);
  if (exact.length > 1) return [];
  const [exactMatch] = exact;
  if (exactMatch) return [exactMatch.id];
  const chosen: string[] = [];
  let remaining = payment.amountMinor;
  for (const share of sameCurrency) {
    if (remaining <= 0n) break;
    const openMinor = minor(share.openMinor);
    if (openMinor === null || openMinor <= 0n) continue;
    chosen.push(share.id);
    remaining -= openMinor;
  }
  return chosen;
}

async function suggestionsForPayments(db: Db, workspaceId: string, payments: Payment[]): Promise<SharedPaybackSuggestion[]> {
  if (!payments.length) return [];
  const [raw, own, identities, people] = await Promise.all([
    loadRawContext(db, workspaceId, payments.map(payment => payment.id)),
    loadOwnAccounts(db, workspaceId),
    loadIdentities(db, workspaceId, payments.flatMap(payment => payment.identityId ? [payment.identityId] : [])),
    listSharedExpensePeople(db, workspaceId),
  ]);
  const merchantIds = [...new Set(payments.flatMap(payment => payment.merchantId ? [payment.merchantId] : []))].sort();
  const merchants = new Map<string, string>();
  if (merchantIds.length) {
    for (const row of checked(await db.from("merchants").select("id, name").eq("workspace_id", workspaceId).in("id", merchantIds)) as { id: string; name: string }[])
      merchants.set(row.id, row.name);
  }
  const sharesByPerson = new Map<string, SharedExpenseShare[]>();
  const openShares = async (personId: string): Promise<SharedExpenseShare[]> => {
    const cached = sharesByPerson.get(personId);
    if (cached) return cached;
    const shares = (await listSharedExpenseShares(db, workspaceId, { personId }))
      .filter((share: SharedExpenseShare) => { const value = minor(share.openMinor); return value !== null && value > 0n; });
    sharesByPerson.set(personId, shares);
    return shares;
  };
  const ibanIdentities = new Map<string, Map<string, IdentityRow>>();
  const identitiesForIban = async (iban: string): Promise<Map<string, IdentityRow>> => {
    const cached = ibanIdentities.get(iban);
    if (cached) return cached;
    const loaded = await loadIdentityIdsByIban(db, workspaceId, iban);
    ibanIdentities.set(iban, loaded);
    return loaded;
  };
  const ownIbans = new Set([...own.tracked.keys(), ...own.untracked.keys()]);
  const suggestions: SharedPaybackSuggestion[] = [];
  for (const payment of payments) {
    const context = raw.get(payment.id) ?? null;
    if (context?.own_account || context?.payment_type === "exchange") continue;
    const identity = payment.identityId ? identities.get(payment.identityId) ?? null : null;
    if (identity && (identity.kind === "own_account" || identity.kind === "internal")) continue;
    const rawIban = context?.counterparty_iban ? normalizeIban(context.counterparty_iban) : null;
    const originalIbans = payment.originalRows.flatMap(sourceIbans);
    const allIbans = [...new Set([rawIban, ...originalIbans].filter((iban): iban is string => !!iban))].sort();
    if (allIbans.some(iban => own.untracked.has(iban) || (own.tracked.has(iban) && own.tracked.get(iban) !== payment.accountId))) continue;
    const senderIbans = allIbans.filter(iban => !ownIbans.has(iban));
    const explicitNames = new Set<string>();
    for (const name of [context?.counterparty_name ?? null, ...counterpartyNames(payment.originalRows),
      payment.merchantId ? merchants.get(payment.merchantId) ?? null : null, identity?.displayName ?? null]) {
      const normalized = name ? normalizeName(name) : "";
      if (normalized) explicitNames.add(normalized);
    }
    const trustedPersonIds = new Set<string>();
    for (const iban of senderIbans) {
      for (const linked of (await identitiesForIban(iban)).values()) {
        if (linked.personId) trustedPersonIds.add(linked.personId);
      }
    }
    const candidateIds = new Set(trustedPersonIds);
    if (!candidateIds.size) {
      if (identity?.personId) candidateIds.add(identity.personId);
      let explicitMatch = false;
      for (const person of people) {
        const normalized = normalizeName(person.name);
        if (normalized && explicitNames.has(normalized)) { candidateIds.add(person.id); explicitMatch = true; }
      }
      if (!explicitMatch && !identity?.personId) {
        const description = ` ${normalizeText(payment.description)} `;
        for (const person of people) {
          const normalized = normalizeText(person.name);
          if (normalized.length >= 3 && description.includes(` ${normalized} `)) candidateIds.add(person.id);
        }
      }
    }
    const openCandidates: string[] = [];
    for (const personId of [...candidateIds].sort()) {
      if ((await openShares(personId)).length) openCandidates.push(personId);
    }
    if (!openCandidates.length) continue;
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
      suggestedShareIds: suggestShares(payment, await openShares(only), context),
    });
  }
  return suggestions;
}

async function queueNewSuggestions(db: Db, workspaceId: string, suggestions: SharedPaybackSuggestion[]): Promise<void> {
  const fresh: SharedPaybackSuggestion[] = [];
  for (const suggestion of suggestions) {
    const existing = await listSharedPaybackReviews(db, workspaceId, { paymentId: suggestion.paymentId });
    const sameVersion = existing.some((review: SharedPaybackReview) => review.paymentVersion === suggestion.paymentVersion);
    if (sameVersion) continue;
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
  const seen = new Set<string>();
  const process = async (payments: Payment[]) => {
    const unseen = payments.filter(payment => !seen.has(payment.id));
    for (const payment of unseen) seen.add(payment.id);
    if (!unseen.length) return;
    await queueNewSuggestions(db, workspaceId, await suggestionsForPayments(db, workspaceId, unseen));
  };
  if ("importId" in target) {
    for await (const payments of importPaymentChunks(db, workspaceId, target.importId)) await process(payments);
    return;
  }
  if ("paymentId" in target) {
    await process(await loadBookedPayments(db, workspaceId, "id", [target.paymentId]));
    return;
  }
  await process(await loadPersonPayments(db, workspaceId, target.personIds));
}

export const refreshSharedPaybacksAfterOwnerChange = (workspaceId: string, target: { personIds: string[] } | { paymentId: string }) =>
  refreshSharedPaybackReviews(serviceDb(), workspaceId, target);
