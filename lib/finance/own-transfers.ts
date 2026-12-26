import { randomUUID } from "node:crypto";
import { checked, type Db, type ReadonlyDb } from "@/lib/database";
import { z } from "zod";
import { calendarDate } from "@/lib/finance/calendar";
import { formatMoney } from "@/lib/finance/format";
import { loadRawContext, type RawContext } from "@/lib/bank/normalize";
import { normalizeIban } from "@/lib/iban";
import { wealthAmount } from "./wealth";
import { closingMovedTo } from "./balances";
import type { BankLeg } from "./net-worth-source";
import { absMinor } from "./minor";
import { stableId } from "@/lib/import/propose";

const MATCH_DAYS = 3;
const CLOSING_MATCH_DAYS = 30;

export type TransferContext = { locale: string; timezone: string; now: Date };

export function sourceIbans(row: unknown) {
  if (!row || typeof row !== "object") return [];
  return Object.values(row).flatMap(value => typeof value === "string" ? [normalizeIban(value)].filter((iban): iban is string => Boolean(iban)) : []);
}

export type TransferCandidate = {
  id: string; version: number; accountId: string; postedOn: string; amountMinor: bigint; currencyCode: string;
  reviewReasons: string[]; ibans: string[]; text?: string; counterparty?: string; transferId?: string | null;
  closingTo?: string;
  raw?: RawContext;
  identityId?: string | null;
  marked?: boolean;
};

const CASH = /\b(bargeldauszahlung|bargeldeinzahlung|geldautomat|cash withdrawal|atm withdrawal|cash deposit)\b/i;
export const isCash = (text: string) => CASH.test(text);
const SCALABLE = /\bscalable capital\b/i, SCALABLE_LABEL = /\bscalable\b/i;
const REVOLUT_POCKET = /^(?:To|From) ([A-Z]{3})(?: MB:\S+)?$/, REVOLUT_EXCHANGE = /^Exchanged (?:to|from) ([A-Z]{3})$/;
const CURRENCIES = new Set(Intl.supportedValuesOf("currency"));
const revolutWording = (pattern: RegExp, text?: string) => { const code = pattern.exec(text?.trim() ?? "")?.[1]; return !!code && CURRENCIES.has(code); };
export type NamedAccount = "cash" | "scalable" | "pocket";
export type OwnAccounts = { tracked: Map<string, ReadonlySet<string>>; untracked: Map<string, string>;
  names?: Map<string, string>; ids?: Map<string, string>; refused?: { pairs: ReadonlySet<string>; marks: ReadonlySet<string> } };

const days = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86400000;

const elsewhere = (own: OwnAccounts, row: TransferCandidate) => row.ibans.filter(iban => !own.tracked.get(iban)?.has(row.accountId));
const pairKey = (outId: string, inId: string) => `${outId}:${inId}`;

function namedIdentifier(row: TransferCandidate, own: OwnAccounts) {
  const key = row.counterparty ? nameKey(row.counterparty) : "";
  return key && !elsewhere(own, row).length && nameKey(row.text ?? "").includes(key) ? own.names?.get(key) : undefined;
}

export function findOwnTransfers(rows: TransferCandidate[], own: OwnAccounts, options: { scalable?: boolean } = {}) {
  const counterparts = (row: TransferCandidate) => elsewhere(own, row);
  const points = (row: TransferCandidate, accountId: string) => row.closingTo === accountId || counterparts(row).some(iban => own.tracked.get(iban)?.has(accountId))
    || !!row.raw?.counterparty_ids.some(id => own.ids?.get(id.identification) === accountId);
  const matches = (out: TransferCandidate, into: TransferCandidate) => out.amountMinor < 0n && into.amountMinor === -out.amountMinor
    && out.currencyCode === into.currencyCode && out.accountId !== into.accountId && days(out.postedOn, into.postedOn) <= (out.closingTo || into.closingTo ? CLOSING_MATCH_DAYS : MATCH_DAYS);
  const used = new Set<string>();
  const pairs: { outId: string; inId: string }[] = [];
  const outs = rows.filter(row => row.amountMinor < 0n), ins = rows.filter(row => row.amountMinor > 0n);
  const take = (out: TransferCandidate, into: TransferCandidate) => { used.add(out.id); used.add(into.id); pairs.push({ outId: out.id, inId: into.id }); };

  for (const out of outs) {
    const [nearest] = ins.filter(into => !used.has(into.id) && matches(out, into) && (points(out, into.accountId) || points(into, out.accountId)) && !own.refused?.pairs.has(pairKey(out.id, into.id)))
      .sort((a, b) => days(out.postedOn, a.postedOn) - days(out.postedOn, b.postedOn) || b.postedOn.localeCompare(a.postedOn) || a.id.localeCompare(b.id));
    if (nearest) take(out, nearest);
  }
  const unmarked = rows.filter(row => !row.marked && !own.refused?.marks.has(row.id));
  const single = unmarked.flatMap((row): { transactionId: string; identifierId?: string; iban?: string }[] => {
    if (used.has(row.id)) return [];
    const identifierId = counterparts(row).map(iban => own.untracked.get(iban)).find(Boolean) ?? namedIdentifier(row, own);
    if (identifierId) return [{ transactionId: row.id, identifierId }];
    const iban = counterparts(row).find(item => own.tracked.has(item));
    return iban ? [{ transactionId: row.id, iban }] : [];
  });
  const marked = new Set(single.map(item => item.transactionId));
  const named = unmarked.flatMap((row): { transactionId: string; account: NamedAccount }[] => {
    if (used.has(row.id) || marked.has(row.id) || counterparts(row).some(iban => own.tracked.has(iban) || own.untracked.has(iban))) return [];
    if (CASH.test(row.text ?? "")) return [{ transactionId: row.id, account: "cash" }];
    if (revolutWording(REVOLUT_POCKET, row.text) && withoutOutsideParty(row)) return [{ transactionId: row.id, account: "pocket" }];
    if (options.scalable && SCALABLE.test(`${row.counterparty ?? ""} ${row.text ?? ""}`)) return [{ transactionId: row.id, account: "scalable" }];
    return [];
  });
  return { pairs, single, named };
}

const OUTSIDE = new Set(["card", "direct_debit", "cash", "fee_interest"]);
const EXCHANGE_DAYS = 1;
const noOutsideParty = (row: TransferCandidate) => !!row.raw && !OUTSIDE.has(row.raw.payment_type) && !row.raw.counterparty_name && (!row.raw.counterparty_iban || row.raw.own_account);
const withoutOutsideParty = (row: TransferCandidate) => !row.counterparty && (row.raw ? noOutsideParty(row) : row.ibans.length === 0);

function exchangeEvidence(row: TransferCandidate) {
  const raw = row.raw;
  if (revolutWording(REVOLUT_EXCHANGE, row.text) && withoutOutsideParty(row)) return true;
  if (!raw || OUTSIDE.has(raw.payment_type)) return false;
  return raw.payment_type === "exchange" || ((!!raw.exchange_rate || (!!raw.instructed_currency && raw.instructed_currency !== row.currencyCode)) && noOutsideParty(row));
}

const instructedMinor = (row: TransferCandidate) => {
  try { return row.raw?.instructed_amount && row.raw.instructed_currency ? wealthAmount(row.raw.instructed_amount.replace(/^-/, ""), row.raw.instructed_currency) : null; } catch { return null; }
};

export function findExchanges(rows: TransferCandidate[]) {
  const stated = (a: TransferCandidate, b: TransferCandidate) => a.raw?.instructed_currency !== b.currencyCode || instructedMinor(a) === null || instructedMinor(a) === absMinor(b.amountMinor);
  const fits = (leg: TransferCandidate, other: TransferCandidate) => other.id !== leg.id && other.accountId !== leg.accountId && other.currencyCode !== leg.currencyCode
    && other.amountMinor !== 0n && (other.amountMinor < 0n) !== (leg.amountMinor < 0n) && days(leg.postedOn, other.postedOn) <= EXCHANGE_DAYS
    && (exchangeEvidence(other) || noOutsideParty(other)) && stated(leg, other) && stated(other, leg);
  const used = new Set<string>();
  const pairs: { outId: string; inId: string }[] = [], single: string[] = [];
  for (const leg of rows.filter(exchangeEvidence).sort((a, b) => a.id.localeCompare(b.id))) {
    if (used.has(leg.id)) continue;
    const others = rows.filter(other => !used.has(other.id) && fits(leg, other));
    const [partner] = others;
    const back = others.length === 1 && partner ? rows.filter(item => !used.has(item.id) && fits(partner, item)) : [];
    used.add(leg.id);
    if (back.length === 1 && partner) {
      used.add(partner.id);
      pairs.push(leg.amountMinor < 0n ? { outId: leg.id, inId: partner.id } : { outId: partner.id, inId: leg.id });
    } else single.push(leg.id);
  }
  return { pairs, single };
}

export function uncertainPairs(rows: TransferCandidate[]) {
  const outsider = (row: TransferCandidate) => !!row.raw && (OUTSIDE.has(row.raw.payment_type) || row.raw.payment_type === "exchange" || !!row.raw.counterparty_iban || !!row.raw.creditor_id);
  const open = rows.filter(row => !outsider(row));
  const matches = (out: TransferCandidate, into: TransferCandidate) => out.amountMinor < 0n && into.amountMinor === -out.amountMinor && out.currencyCode === into.currencyCode
    && out.accountId !== into.accountId && days(out.postedOn, into.postedOn) <= MATCH_DAYS;
  return open.flatMap(out => {
    const ins = open.filter(into => matches(out, into));
    const [only] = ins;
    return ins.length === 1 && only && open.filter(other => matches(other, only)).length === 1 ? [{ outId: out.id, inId: only.id }] : [];
  });
}

const CASH_CARD_DAYS = 30;
export function cashWithdrawals<T extends Pick<TransferCandidate, "id" | "postedOn" | "amountMinor" | "text" | "transferId">>(rows: T[], today: string, answered = new Set<string>()) {
  return rows.filter(row => row.amountMinor < 0n && !row.transferId && CASH.test(row.text ?? "") && !answered.has(row.id) && days(row.postedOn, today) <= CASH_CARD_DAYS);
}

const nameKey = (name: string) => name.normalize("NFD").replace(/\p{M}/gu, "").replace(/\s+/g, " ").trim().toLowerCase();

export function ownNameSuggestions(rows: TransferCandidate[], seen: TransferCandidate[], own: OwnAccounts, answered = new Set<string>()) {
  const names = new Map<string, string>();
  for (const row of seen) {
    const name = (row.counterparty ?? row.raw?.counterparty_name ?? "").trim();
    if (name && elsewhere(own, row).some(iban => own.tracked.has(iban) || own.untracked.has(iban))) names.set(nameKey(name), name);
  }
  const found = rows.flatMap(row => {
    const name = names.get(nameKey(row.counterparty ?? row.raw?.counterparty_name ?? ""));
    if (!name) return [];
    const [iban] = elsewhere(own, row);
    return iban || nameKey(row.text ?? "").includes(nameKey(name)) ? [{ transactionId: row.id, name, iban }] : [];
  });
  return [...Map.groupBy(found, item => `${item.name}|${item.iban ?? ""}`).values()].flatMap(items => {
    const [first] = items;
    return !first || items.some(item => answered.has(item.transactionId)) ? [] : [{ name: first.name, iban: first.iban, transactionIds: items.map(item => item.transactionId) }];
  });
}

const PAGE = 1000, MAX_ROWS = 5000;

export async function loadOwnAccounts(db: ReadonlyDb, workspaceId: string): Promise<OwnAccounts> {
  const [identifiers, bank] = await Promise.all([
    db.from("own_account_identifiers").select("id, account_id, iban, name_key").eq("workspace_id", workspaceId),
    db.from("bank_connection_accounts").select("iban, account_id").eq("workspace_id", workspaceId).not("iban", "is", null),
  ]);
  for (const result of [identifiers, bank]) if (result.error) throw new Error(result.error.message);
  const tracked = new Map<string, Set<string>>(), untracked = new Map<string, string>(), names = new Map<string, string>();
  const track = (iban: string, accountId: string | null) => { const at = tracked.get(iban) ?? new Set(); if (accountId) at.add(accountId); tracked.set(iban, at); };
  for (const row of bank.data ?? []) { const iban = normalizeIban(row.iban ?? ""); if (iban) track(iban, row.account_id); }
  for (const row of identifiers.data ?? []) {
    if (row.name_key) names.set(row.name_key, row.id);
    else if (row.iban && (row.account_id || tracked.has(row.iban))) track(row.iban, row.account_id);
    else if (row.iban) untracked.set(row.iban, row.id);
  }
  return { tracked, untracked, names };
}

const counterpartyOf = (row: unknown) => {
  const value = row && typeof row === "object" ? (row as { counterparty?: unknown }).counterparty : undefined;
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
};

async function loadRows(db: ReadonlyDb, workspaceId: string, kind: "ordinary" | "transfer") {
  const rows: TransferCandidate[] = [];
  for (let from = 0; from < MAX_ROWS; from += PAGE) {
    let query = db.from("transactions")
      .select("id, version, account_id, posted_on, amount_minor::text, currency_code, review_reasons, description, transfer_id, identity_id, transaction_sources(source_transactions(original_row))")
      .eq("workspace_id", workspaceId).eq("status", "posted").eq("kind", kind);
    if (kind === "ordinary") query = query.is("transfer_id", null).is("refund_of_id", null);
    const { data, error } = await query.order("posted_on", { ascending: false }).order("id").range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    for (const row of data ?? []) {
      const reviewReasons = row.review_reasons ?? [];
      if (kind === "ordinary" && reviewReasons.some(reason => reason !== "source_transfer")) continue;
      const originals = (row.transaction_sources ?? []).map(source => source.source_transactions?.original_row);
      rows.push({ id: row.id, version: row.version, accountId: row.account_id, postedOn: row.posted_on, amountMinor: BigInt(row.amount_minor),
        currencyCode: row.currency_code, reviewReasons, ibans: [...new Set(originals.flatMap(sourceIbans))], marked: kind === "transfer", text: row.description, counterparty: originals.map(counterpartyOf).find(Boolean), transferId: row.transfer_id, identityId: row.identity_id });
    }
    if ((data ?? []).length < PAGE) break;
  }
  return rows;
}

export async function loadTransferLegs(db: ReadonlyDb, workspaceId: string): Promise<BankLeg[]> {
  const [rows, own, identifiers] = await Promise.all([loadRows(db, workspaceId, "transfer"), loadOwnAccounts(db, workspaceId),
    db.from("own_account_identifiers").select("iban, label").eq("workspace_id", workspaceId)]);
  if (identifiers.error) throw new Error(identifiers.error.message);
  const brokerIbans = new Set((identifiers.data ?? []).filter(row => row.iban && SCALABLE_LABEL.test(row.label)).map(row => row.iban as string));
  return rows.map(row => ({ id: row.id, accountId: row.accountId, amountMinor: row.amountMinor, currencyCode: row.currencyCode, postedOn: row.postedOn, transferId: row.transferId ?? null, text: row.text,
    provesBroker: row.ibans.some(iban => brokerIbans.has(iban)) || SCALABLE.test(`${row.counterparty ?? ""} ${row.text ?? ""}`),
    ownAccount: row.ibans.some(iban => own.tracked.has(iban) && !own.tracked.get(iban)?.has(row.accountId)) }));
}

async function loadRefused(db: Db, workspaceId: string) {
  const [links, marks, cleared] = await Promise.all([
    db.from("transaction_links").select("primary_transaction_id, counterpart_transaction_id").eq("workspace_id", workspaceId).eq("operation", "transfer").not("undone_at", "is", null).limit(20_000),
    db.from("correction_events").select("transaction_id").eq("workspace_id", workspaceId).eq("undone", true).eq("after->>operation", "own_account_transfer").limit(20_000),
    db.from("correction_events").select("transaction_id").eq("workspace_id", workspaceId).eq("undone", false).eq("before->>kind", "transfer").eq("after->>kind", "ordinary").limit(20_000)]);
  for (const result of [links, marks, cleared]) if (result.error) throw new Error(result.error.message);
  return { pairs: new Set((links.data ?? []).flatMap(row => [pairKey(row.primary_transaction_id, row.counterpart_transaction_id), pairKey(row.counterpart_transaction_id, row.primary_transaction_id)])),
    marks: new Set([...marks.data ?? [], ...cleared.data ?? []].map(row => row.transaction_id).concat((links.data ?? []).flatMap(row => [row.primary_transaction_id, row.counterpart_transaction_id]))) };
}

const pairSchema = z.object({ outId: z.uuid(), inId: z.uuid() }).strict();
const ownTransferPayloadSchema = z.union([z.object({ name: z.string().trim().min(1).max(120), transactionIds: z.array(z.uuid()).min(1) }).strict(), z.object({ pairs: z.array(pairSchema).min(1) }).strict()]);
const storedPayloadSchema = z.union([ownTransferPayloadSchema, z.object({ transactionId: z.uuid(), name: z.string() }).transform(({ transactionId, name }) => ({ name, transactionIds: [transactionId] })),
  z.object({ transactionId: z.uuid(), pairWith: z.uuid() }).transform(({ transactionId, pairWith }) => ({ pairs: [{ outId: transactionId, inId: pairWith }] }))]);
export const readOwnTransferPayload = (payload: unknown) => storedPayloadSchema.parse(payload);

const cardEvidence = z.object({ transactions: z.array(z.object({ id: z.string(), date: z.string(), description: z.string(), amountMinor: z.string(), currency: z.string() })) });
export const loadMoveCards = async (db: ReadonlyDb, workspaceId: string) => checked(await db.from("agent_proposals").select("id, title, evidence").eq("workspace_id", workspaceId).is("run_id", null).eq("kind", "own_transfer").in("status", ["proposed", "failed"]).order("created_at").limit(100))
  .map(card => ({ ...card, payments: cardEvidence.safeParse(card.evidence).data?.transactions ?? [] }));

export const loadMoveQuestionPayments = async (db: ReadonlyDb, workspaceId: string) => new Set((await loadMoveCards(db, workspaceId)).flatMap(card => card.payments.map(row => row.id)));

const EVIDENCE_ROWS = 50;
async function askOwnTransfers(db: Db, workspaceId: string, questions: { key: string; title: (total: string) => string; rows: TransferCandidate[]; payload: z.infer<typeof ownTransferPayloadSchema> }[], locale: string) {
  if (!questions.length) return 0;
  const { data, error } = await db.from("agent_proposals").insert(questions.map(({ key, title, rows, payload }) => {
    const totals = Map.groupBy(rows, row => row.currencyCode);
    const total = [...totals].map(([currency, group]) => formatMoney(group.reduce((sum, row) => sum + absMinor(row.amountMinor), 0n) / ("pairs" in payload ? 2n : 1n), currency, locale)).join(" + ");
    return { workspace_id: workspaceId, agent: "chat", kind: "own_transfer", conflict_key: `own_transfer:${key}`, confidence: 60, title: title(total).slice(0, 200), detail: "",
      evidence: { facts: [], transactions: rows.slice(0, EVIDENCE_ROWS).map(row => ({ id: row.id, date: row.postedOn, description: row.text ?? "", amountMinor: row.amountMinor.toString(), currency: row.currencyCode })), links: [] },
      payload: ownTransferPayloadSchema.parse(payload) };
  })).select("id");
  if (error && error.code !== "23505") throw new Error(error.message);
  return data?.length ?? 0;
}

async function askedBefore(db: Db, workspaceId: string) {
  const known = await db.from("agent_proposals").select("payload").eq("workspace_id", workspaceId).is("run_id", null).eq("kind", "own_transfer").limit(5000);
  if (known.error) throw new Error(known.error.message);
  const payments = new Set<string>(), pairs = new Set<string>();
  for (const row of known.data ?? []) {
    const payload = storedPayloadSchema.safeParse(row.payload).data;
    if (payload && "pairs" in payload) for (const pair of payload.pairs) pairs.add(pairKey(pair.outId, pair.inId));
    else for (const id of payload?.transactionIds ?? []) payments.add(id);
  }
  return { payments, pairs };
}

async function closeAnswered(db: Db, workspaceId: string, stillOpen: ReadonlySet<string>) {
  const open = await db.from("agent_proposals").select("id, payload").eq("workspace_id", workspaceId).is("run_id", null).eq("kind", "own_transfer").in("status", ["proposed", "failed"]).limit(5000);
  if (open.error) throw new Error(open.error.message);
  const done = (open.data ?? []).filter(row => {
    const payload = storedPayloadSchema.safeParse(row.payload).data;
    return payload && !("pairs" in payload ? payload.pairs.some(pair => stillOpen.has(pair.outId) && stillOpen.has(pair.inId)) : payload.transactionIds.some(id => stillOpen.has(id)));
  });
  if (!done.length) return;
  const closed = await db.from("agent_proposals").update({ status: "accepted", decided_at: new Date().toISOString(), result: { href: "/money/transactions?kind=transfer", undo: "Undo from the transaction" } }).in("id", done.map(row => row.id));
  if (closed.error) throw new Error(closed.error.message);
}

const many = (count: number) => count === 1 ? "" : `${count} payments, `;
async function proposeOwnTransfers(db: Db, workspaceId: string, rows: TransferCandidate[], seen: TransferCandidate[], own: OwnAccounts, unproven: { outId: string; inId: string }[], accountName: (id: string) => string, locale: string) {
  const asked = await askedBefore(db, workspaceId), byId = new Map([...seen, ...rows].map(row => [row.id, row]));
  const found = (ids: string[]) => ids.flatMap(id => byId.get(id) ?? []);
  const names = ownNameSuggestions(rows, seen, own, asked.payments).map(({ name, iban, transactionIds }) => ({ key: transactionIds[0] ?? name, rows: found(transactionIds), payload: { name, transactionIds },
    title: (total: string) => `${iban ? `Is ••${iban.slice(-4)} yours? ${name}, ` : `Is ${name} you? `}${many(transactionIds.length)}${total}` }));
  const pairs = unproven.filter(pair => !asked.pairs.has(pairKey(pair.outId, pair.inId)) && !own.refused?.pairs.has(pairKey(pair.outId, pair.inId)));
  const between = Map.groupBy(pairs, pair => found([pair.outId, pair.inId]).map(row => row.accountId).sort().join(":"));
  const moves = [...between.values()].flatMap(group => {
    const [first] = group, [out, into] = first ? found([first.outId, first.inId]) : [];
    return first && out && into ? [{ key: pairKey(first.outId, first.inId), rows: found(group.flatMap(pair => [pair.outId, pair.inId])), payload: { pairs: group },
      title: (total: string) => `Did you move this from ${accountName(out.accountId)} to ${accountName(into.accountId)}? ${many(group.length)}${total}` }] : [];
  });
  return askOwnTransfers(db, workspaceId, [...names, ...moves], locale);
}

async function proposeCashWithdrawals(db: Db, workspaceId: string, rows: TransferCandidate[], { locale, timezone, now }: TransferContext) {
  const known = await db.from("agent_proposals").select("conflict_key").eq("workspace_id", workspaceId).is("run_id", null).eq("kind", "cash_withdrawal").limit(5000);
  if (known.error) throw new Error(known.error.message);
  const answered = new Set((known.data ?? []).map(row => String(row.conflict_key).replace(/^cash_withdrawal:/, "")));
  const found = cashWithdrawals(rows, calendarDate(now, timezone), answered);
  if (!found.length) return 0;
  const cards = found.map(row => {
    const amount = -row.amountMinor, money = formatMoney(amount, row.currencyCode, locale);
    return { workspace_id: workspaceId, agent: "chat", kind: "cash_withdrawal", conflict_key: `cash_withdrawal:${row.id}`, confidence: 90,
      title: `${money} from a cash machine: add it to your Cash account?`.slice(0, 200),
      detail: "Until you add it, it counts as money that left. Once it's in Cash, your net worth stays the same; after spending, update the balance whenever you like.",
      evidence: { facts: [], transactions: [{ id: row.id, date: row.postedOn, description: row.text ?? "", amountMinor: row.amountMinor.toString(), currency: row.currencyCode }], links: [] },
      payload: { transactionId: row.id, amountMinor: amount.toString(), currencyCode: row.currencyCode, date: row.postedOn } };
  });
  const { data, error } = await db.from("agent_proposals").insert(cards).select("id");
  if (error && error.code !== "23505") throw new Error(error.message);
  return data?.length ?? 0;
}

export function withBankContext(rows: TransferCandidate[], raw: Map<string, RawContext>) {
  for (const row of rows) {
    row.raw = raw.get(row.id);
    const iban = normalizeIban(row.raw?.counterparty_iban ?? "");
    if (iban && !row.ibans.includes(iban)) row.ibans.push(iban);
  }
  return rows;
}

function ownAccountIds(rows: TransferCandidate[]) {
  const ids = new Map<string, string | null>();
  for (const row of rows) for (const { identification } of row.raw?.own_side_ids ?? []) {
    const seen = ids.get(identification);
    ids.set(identification, seen === undefined || seen === row.accountId ? row.accountId : null);
  }
  return new Map([...ids].filter((entry): entry is [string, string] => entry[1] !== null));
}

export async function linkOwnTransfers(db: Db, workspaceId: string, context: TransferContext) {
  const [own, rows, transfers, refused, scalable, stored] = await Promise.all([loadOwnAccounts(db, workspaceId), loadRows(db, workspaceId, "ordinary"), loadRows(db, workspaceId, "transfer"), loadRefused(db, workspaceId),
    db.from("scalable_connections").select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId).not("portfolio", "is", null), db.from("accounts").select("id, name, currency_code").eq("workspace_id", workspaceId)]);
  if (scalable.error) throw new Error(scalable.error.message);
  if (stored.error) throw new Error(stored.error.message);
  const accounts = stored.data, waiting = transfers.filter(row => !row.transferId);
  for (const row of rows) { const name = closingMovedTo(row.text); if (name) row.closingTo = accounts.find(account => account.name === name && account.currency_code === row.currencyCode)?.id; }
  withBankContext(rows, await loadRawContext(db, workspaceId, rows.map(row => row.id)));
  withBankContext(waiting, await loadRawContext(db, workspaceId, waiting.map(row => row.id)));
  own.ids = ownAccountIds([...rows, ...waiting]);
  own.refused = refused;
  const candidates = [...rows, ...waiting], byId = new Map(candidates.map(row => [row.id, row]));
  const { pairs, single, named } = findOwnTransfers(candidates, own, { scalable: (scalable.count ?? 0) > 0 });
  let linked = 0, marked = 0, skipped = 0;
  const count = (error: unknown) => { if (error) skipped++; else marked++; };
  const mark = async (item: (typeof single)[number]) => {
    const target = byId.get(item.transactionId);
    if (!target) { skipped++; return; }
    const { error } = item.identifierId
      ? await db.rpc("mark_own_account_transfer", { p_transaction_id: item.transactionId, p_expected_version: target.version, p_identifier_id: item.identifierId })
      : await db.rpc("mark_own_iban_transfer", { p_transaction_id: item.transactionId, p_expected_version: target.version, p_iban: item.iban ?? null });
    count(error);
  };
  for (const pair of pairs) {
    const legs = [byId.get(pair.outId), byId.get(pair.inId)].filter(leg => leg !== undefined), [out, into] = legs;
    if (!out || !into) { skipped++; continue; }
    const { error } = await db.rpc("link_transactions", { p_operation: "transfer", p_primary_id: out.id, p_expected_version: out.version,
      p_other_id: into.id, p_other_version: into.version, p_fx_rate_id: null, p_fees: [], p_request_id: randomUUID() });
    if (!error) { linked++; continue; }
    for (const leg of legs) {
      const iban = elsewhere(own, leg).find(item => own.tracked.has(item));
      if (iban && !leg.marked && !refused.marks.has(leg.id)) await mark({ transactionId: leg.id, iban }); else skipped++;
    }
  }
  for (const item of single) await mark(item);
  for (const item of named) {
    const target = byId.get(item.transactionId);
    if (!target) { skipped++; continue; }
    const { error } = await db.rpc("mark_own_named_transfer", { p_transaction_id: item.transactionId, p_expected_version: target.version, p_kind: item.account });
    count(error);
  }
  const handled = new Set([...pairs.flatMap(pair => [pair.outId, pair.inId]), ...single.map(item => item.transactionId), ...named.map(item => item.transactionId)]);
  const open = () => rows.filter(row => !handled.has(row.id) && !refused.marks.has(row.id));
  const exchanges = findExchanges(open());
  const exchangeLegs: [string, string | null][] = [...exchanges.pairs.flatMap((pair): [string, string][] => [[pair.outId, pair.inId], [pair.inId, pair.outId]]),
    ...exchanges.single.map((id): [string, null] => [id, null])];
  for (const [id, other] of exchangeLegs) {
    const leg = byId.get(id);
    if (!leg) { skipped++; continue; }
    const { error } = await db.rpc("mark_own_exchange", { p_transaction_id: id, p_expected_version: leg.version, p_counterpart_id: other });
    count(error);
    handled.add(id);
  }
  await closeAnswered(db, workspaceId, new Set(rows.filter(row => !handled.has(row.id)).map(row => row.id)));
  const unproven = uncertainPairs(open());
  for (const pair of unproven) { handled.add(pair.outId); handled.add(pair.inId); }
  const suggested = await proposeOwnTransfers(db, workspaceId, open(), candidates.concat(transfers.filter(row => row.transferId), rows), own, unproven, id => accounts.find(account => account.id === id)?.name ?? "another account", context.locale);
  const cashCards = await proposeCashWithdrawals(db, workspaceId, [...rows.filter(row => !handled.has(row.id) || named.some(item => item.transactionId === row.id && item.account === "cash")), ...transfers], context);
  return { linked, marked, skipped, suggested, cashCards };
}

export async function confirmOwnMoves(db: Db, workspaceId: string, pairs: z.infer<typeof pairSchema>[]) {
  const rows = await db.from("transactions").select("id, version, transfer_id").eq("workspace_id", workspaceId).in("id", pairs.flatMap(pair => [pair.outId, pair.inId]));
  if (rows.error) throw new Error(rows.error.message);
  const byId = new Map(rows.data.map(row => [row.id, row]));
  let linked = 0, problem: string | null = null;
  for (const { outId, inId } of pairs) {
    const out = byId.get(outId), into = byId.get(inId);
    if (!out || !into || out.transfer_id || into.transfer_id) continue;
    const { error } = await db.rpc("link_transactions", { p_operation: "transfer", p_primary_id: outId, p_expected_version: out.version, p_other_id: inId, p_other_version: into.version, p_fx_rate_id: null, p_fees: [], p_request_id: stableId(`own-move:${outId}:${inId}:${out.version}:${into.version}`) });
    if (error) problem = error.message; else linked++;
  }
  if (!linked && problem) throw new Error(problem);
  return linked;
}

export async function confirmOwnAccount(db: Db, workspaceId: string, transactionId: string, name: string, context: TransferContext) {
  const [own, rows] = await Promise.all([loadOwnAccounts(db, workspaceId), loadRows(db, workspaceId, "ordinary")]);
  const target = rows.find(row => row.id === transactionId);
  if (!target) throw new Error("This transaction was removed");
  const strangers = elsewhere(own, target).filter(iban => !own.tracked.has(iban) && !own.untracked.has(iban));
  const identity = strangers.length === 1 ? { iban: strangers[0] } : { name_key: nameKey(name) };
  const saved = await db.from("own_account_identifiers").insert({ workspace_id: workspaceId, account_id: null, label: name, confirmed: true, ...identity }).select("id").single();
  let identifierId: string;
  if (saved.error?.code === "23505") {
    const existing = await db.from("own_account_identifiers").select("id").eq("workspace_id", workspaceId).match(identity).single();
    if (existing.error) throw new Error(existing.error.message);
    identifierId = existing.data.id;
  } else if (saved.error) throw new Error(saved.error.message);
  else identifierId = saved.data.id;
  const marked = await db.rpc("mark_own_account_transfer", { p_transaction_id: transactionId, p_expected_version: target.version, p_identifier_id: identifierId });
  if (marked.error) throw new Error(marked.error.message);
  const linked = await linkOwnTransfers(db, workspaceId, context);
  return { ...linked, identifierId };
}
