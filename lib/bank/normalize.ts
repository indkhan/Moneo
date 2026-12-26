import { compactIban } from "@/lib/iban";
import type { BankTransaction, BankBalance } from "./enable-banking";
import { daysBetween, calendarDate, calendarDayBoundary } from "@/lib/finance/calendar";
import Papa from "papaparse";
import { parseAmountMinor, parseCsv, validateImportConfirmation, type ImportMapping } from "@/lib/import/csv";
import { BOOKED_BALANCE_TYPES } from "@/lib/finance/net-worth-source";
import { wealthAmount } from "@/lib/finance/wealth";
import type { Db } from "@/lib/database";

export type PaymentType = "card" | "transfer" | "direct_debit" | "cash" | "fee_interest" | "top_up" | "exchange" | "unknown";
export type NormalizedBankTransaction = {
  payment_type: PaymentType;
  bank_code: string | null;
  bank_sub_code: string | null;
  mcc: string | null;
  counterparty_name: string | null;
  counterparty_iban: string | null;
  counterparty_bic: string | null;
  counterparty_ids: Identification[];
  own_side_ids: Identification[];
  creditor_id: string | null;
  mandate_ref: string | null;
  instructed_amount: string | null;
  instructed_currency: string | null;
  exchange_rate: string | null;
  own_account: boolean;
};
type Identification = { identification: string; scheme_name?: string };
const ISO_SUBFAMILY: Record<string, PaymentType> = {
  CWDL: "cash", CDPT: "cash",
  POSD: "card", POSC: "card",
  STDO: "transfer", ESCT: "transfer", DMCT: "transfer", XBCT: "transfer", BOOK: "transfer",
  PMDD: "direct_debit", ESDD: "direct_debit", UPDD: "direct_debit",
  INTR: "fee_interest", CHRG: "fee_interest", FEES: "fee_interest", COMM: "fee_interest",
};
const ISO_FAMILY: Record<string, PaymentType> = {
  CCRD: "card", MCRD: "card",
  ICDT: "transfer", RCDT: "transfer", ICCT: "transfer", RCCT: "transfer",
  IDDT: "direct_debit", RDDT: "direct_debit",
  CNTR: "cash",
  MCOP: "fee_interest",
};
const ISO_DOMAIN: Record<string, PaymentType> = { FORX: "exchange" };
const HEURISTICS: [PaymentType, RegExp][] = [
  ["exchange", /(?:^|_)(?:EXCHANGE|FX|FOREX)(?:_|$)/],
  ["top_up", /(?:^|_)(?:TOPUP|TOP_UP)(?:_|$)/],
  ["fee_interest", /(?:^|_)(?:FEE|FEES|CHARGE|CHARGES|INTEREST)(?:_|$)/],
  ["direct_debit", /(?:^|_)(?:DIRECT_DEBIT|DD|LASTSCHRIFT)(?:_|$)/],
  ["cash", /(?:^|_)(?:ATM|CASH|CWDL)(?:_|$)/],
  ["transfer", /(?:^|_)(?:TRANSFER|TRF)(?:_|$)/],
  ["card", /(?:^|_)CARD(?:_|$)/],
];
const words = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_|_$/g, "");
export function paymentType(code: string | null, subCode: string | null, description: string | null = null): PaymentType {
  const iso = [code, subCode].flatMap(value => (value ?? "").toUpperCase().split(/[^A-Z0-9]+/)).filter(token => /^[A-Z]{4}$/.test(token));
  for (const table of [ISO_SUBFAMILY, ISO_FAMILY, ISO_DOMAIN]) {
    for (const token of iso) if (table[token]) return table[token];
  }
  const text = words([code, subCode, description].filter(Boolean).join(" "));
  return HEURISTICS.find(([, pattern]) => pattern.test(text))?.[0] ?? "unknown";
}
const SEPA_ID = "[A-Z]{2}\\d{2}[A-Z0-9]{3}[A-Z0-9]{1,28}";
const CREDITOR_LABELLED = new RegExp(`(?:gl(?:ä|ae|a)ubiger[-\\s]?(?:id|identifikation(?:snummer)?)|creditor[-\\s]?id(?:entifier)?|\\bCI|\\bCRED)\\s*[:=+]?\\s*(${SEPA_ID})(?![A-Z0-9])`, "i");
const CREDITOR_BARE = /\b([A-Z]{2}\d{2}ZZZ[A-Z0-9]{1,28})(?![A-Z0-9])/;
const MANDATE = /(?:mandats?[-\s]?(?:ref(?:erenz)?)?|mref|mandate(?:\s+(?:ref(?:erence)?|id))?)\s*[:=+.]?\s*(?=[A-Za-z0-9\-_./?:()]*\d)([A-Za-z0-9\-_./?:()]{3,35})/i;
export function sepaReferences(remittance: string) {
  const text = remittance.replace(/\s+/g, " ");
  const creditor = CREDITOR_LABELLED.exec(text)?.[1] ?? CREDITOR_BARE.exec(text)?.[1] ?? null;
  const mandate = MANDATE.exec(text)?.[1]?.replace(/[.,;:]+$/, "") ?? null;
  return { creditor_id: creditor?.toUpperCase() ?? null, mandate_ref: mandate };
}
const clean = (value: unknown, length: number): string | null => {
  if (typeof value !== "string") return null;
  const text = Array.from(value.replace(/\u0000/g, "").replace(/\s+/g, " ").trim()).slice(0, length).join("");
  return text || null;
};
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const normalizedIban = (value: unknown) => clean(typeof value === "string" ? compactIban(value) : null, 34);
const decimal = (value: unknown) => (typeof value === "string" || typeof value === "number") && /^-?\d+(?:\.\d+)?$/.test(String(value)) ? String(value) : null;
function identifications(value: unknown): Identification[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 10).flatMap(item => {
    const identification = clean(isRecord(item) ? item.identification : null, 100);
    if (!identification) return [];
    const scheme = clean(isRecord(item) ? item.scheme_name : null, 50);
    return [scheme ? { identification, scheme_name: scheme } : { identification }];
  });
}
export function normalizeBankTransaction(tx: BankTransaction, ownIbans: ReadonlySet<string> = new Set()): NormalizedBankTransaction {
  const record = tx as Record<string, unknown>;
  const debit = tx.credit_debit_indicator === "DBIT";
  const [side, own] = debit ? (["creditor", "debtor"] as const) : (["debtor", "creditor"] as const);
  const party = record[side], account = record[`${side}_account`], agent = record[`${side}_agent`];
  const code = isRecord(record.bank_transaction_code) ? record.bank_transaction_code : {};
  const bankCode = clean(code.code, 200), subCode = clean(code.sub_code, 200);
  const rate = isRecord(record.exchange_rate) ? record.exchange_rate : {};
  const instructed = isRecord(rate.instructed_amount) ? rate.instructed_amount : isRecord(record.instructed_amount) ? record.instructed_amount : {};
  const instructedAmount = decimal(instructed.amount), instructedCurrency = clean(instructed.currency, 3);
  const hasInstructed = !!instructedAmount && !!instructedCurrency && /^[A-Z]{3}$/.test(instructedCurrency);
  const remittance = (tx.remittance_information ?? []).join(" ");
  const counterpartyIban = normalizedIban(isRecord(account) ? account.iban : null);
  return {
    payment_type: paymentType(bankCode, subCode, clean(code.description, 200)),
    bank_code: bankCode, bank_sub_code: subCode,
    mcc: clean(record.merchant_category_code, 10),
    counterparty_name: clean(isRecord(party) ? party.name : null, 500),
    counterparty_iban: counterpartyIban,
    counterparty_bic: clean(isRecord(agent) ? agent.bic_fi ?? agent.bic : null, 11),
    counterparty_ids: identifications(record[`${side}_account_additional_identification`]),
    own_side_ids: identifications(record[`${own}_account_additional_identification`]),
    ...sepaReferences(remittance),
    instructed_amount: hasInstructed ? instructedAmount : null, instructed_currency: hasInstructed ? instructedCurrency : null,
    exchange_rate: decimal(rate.exchange_rate),
    own_account: !!counterpartyIban && ownIbans.has(counterpartyIban),
  };
}
const RAW_BYTES = 16_000;
const KEEP = ["entry_reference", "transaction_id", "transaction_amount", "credit_debit_indicator", "status", "booking_date", "value_date", "transaction_date",
  "creditor", "debtor", "creditor_account", "debtor_account", "creditor_agent", "debtor_agent", "bank_transaction_code", "merchant_category_code", "exchange_rate"];
export function boundedRaw(tx: BankTransaction): Record<string, unknown> {
  const strip = (_key: string, value: unknown) => typeof value === "string" ? value.replace(/\u0000/g, "") : value;
  const json = JSON.stringify(tx, strip);
  if (Buffer.byteLength(json) <= RAW_BYTES) return JSON.parse(json);
  const reduced = JSON.stringify({ truncated: true, ...Object.fromEntries(KEEP.filter(key => key in tx).map(key => [key, (tx as Record<string, unknown>)[key]])),
    remittance_information: (tx.remittance_information ?? []).slice(0, 4).map(line => line.slice(0, 200)) }, strip);
  return Buffer.byteLength(reduced) <= RAW_BYTES ? JSON.parse(reduced) : { truncated: true };
}
export function bankRawRows(workspaceId: string, importId: string, transactions: BankTransaction[], ownIbans: ReadonlySet<string>) {
  return transactions.map((tx, index) => ({
    import_id: importId, row_number: index + 2, workspace_id: workspaceId,
    bank_id: clean(tx.entry_reference ?? tx.transaction_id, 500),
    raw: boundedRaw(tx), ...normalizeBankTransaction(tx, ownIbans),
  }));
}

export type BankPayment = { id: string; date: string; amountMinor: bigint; description: string };
export type KnownPayment = { postedOn: string; amountMinor: bigint; description: string; bankIds: string[]; storedIds: string[]; from: string; to: string };
type Emitted = Pick<BankPayment, "id" | "date" | "description">;
const SAME_ID_DAYS = 10;
const SAME_PAYMENT_DAYS = 3;
const OVERLAP = { payments: 5, amounts: 3, share: 0.6 };
const alignWords = (text: string) => new Set(text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().match(/[\p{L}\p{N}]{3,}/gu));
function likeness(a: string, b: string) {
  const left = alignWords(a), right = alignWords(b);
  return left.size && right.size ? [...left].filter(word => right.has(word)).length / Math.min(left.size, right.size) : 0;
}
function pairUp<A extends { amountMinor: bigint }, B extends { amountMinor: bigint }>(left: A[], right: B[], distance: (a: A, b: B) => number | null) {
  const byAmount = Map.groupBy(right, item => item.amountMinor);
  const options = left.flatMap(a => (byAmount.get(a.amountMinor) ?? []).flatMap(b => { const far = distance(a, b); return far === null ? [] : [{ a, b, far }]; })).sort((one, two) => one.far - two.far);
  const pairs = new Map<A, B>(), taken = new Set<B>();
  for (const { a, b } of options) if (!pairs.has(a) && !taken.has(b)) { pairs.set(a, b); taken.add(b); }
  return { pairs, taken };
}
export function alignPayments(payments: BankPayment[], known: KnownPayment[], asked: { from?: string; to?: string } = {}): Emitted[] {
  const dates = payments.map(payment => payment.date).sort(), first = asked.from ?? dates[0] ?? "", last = asked.to ?? dates.at(-1) ?? "";
  const byId = pairUp(payments.filter(payment => payment.id), known, (payment, row) => {
    const apart = daysBetween(payment.date, row.postedOn);
    return row.bankIds.includes(payment.id) && apart <= SAME_ID_DAYS ? apart : null;
  });
  const sent = new Set(payments.map(payment => payment.id).filter(Boolean));
  const open = known.filter(row => !byId.taken.has(row) && !row.bankIds.some(id => sent.has(id)));
  const byContent = pairUp(payments.filter(payment => !byId.pairs.has(payment)), open, (payment, row) => {
    const apart = daysBetween(payment.date, row.postedOn);
    if (apart > SAME_PAYMENT_DAYS) return null;
    const alike = likeness(payment.description, row.description);
    const bothCover = payment.date >= row.from && payment.date <= row.to && row.postedOn >= first && row.postedOn <= last;
    return apart === 0 || alike === 1 || bothCover ? apart + (1 - alike) / 2 : null;
  });
  const idCount = Map.groupBy(payments.filter(payment => payment.id), payment => payment.id);
  const stored = new Set(known.flatMap(row => row.storedIds));
  const emitted = payments.map((payment): Emitted => {
    const row = byId.pairs.get(payment) ?? byContent.pairs.get(payment);
    const unchanged = row && row.storedIds.includes(payment.id) && row.postedOn === payment.date && row.description === payment.description;
    if (row && !unchanged) return { id: "", date: row.postedOn, description: row.description };
    const reused = !row && stored.has(payment.id) || (idCount.get(payment.id)?.length ?? 0) > 1;
    return { id: reused ? "" : payment.id, date: payment.date, description: payment.description };
  });
  const content = (row: { date: string; description: string }, amountMinor: bigint) => JSON.stringify([row.date, amountMinor.toString(), row.description]);
  const already = new Set(known.map(row => content({ date: row.postedOn, description: row.description }, row.amountMinor)));
  const keys = emitted.map((row, index) => content(row, payments[index]?.amountMinor ?? 0n));
  const counted = new Set(keys.filter((key, index) => {
    const payment = payments[index];
    return !emitted[index]?.id || already.has(key) && payment && !byId.pairs.has(payment);
  }));
  return emitted.map((row, index) => counted.has(keys[index] ?? "") ? { ...row, id: "" } : row);
}
export function alreadyKnown(payments: BankPayment[], known: KnownPayment[]) {
  const content = (date: string, amountMinor: bigint, description: string) => JSON.stringify([date, amountMinor.toString(), description]);
  const left = new Map<string, number>();
  for (const row of known) { const key = content(row.postedOn, row.amountMinor, row.description); left.set(key, (left.get(key) ?? 0) + 1); }
  return alignPayments(payments, known).filter((row, index) => {
    const key = content(row.date, payments[index]?.amountMinor ?? 0n, row.description), open = left.get(key) ?? 0;
    left.set(key, open - 1);
    return open > 0;
  }).length;
}
export function samePayments(payments: BankPayment[], known: Pick<KnownPayment, "postedOn" | "amountMinor">[]) {
  const range = (dates: string[]) => { const sorted = dates.sort(); return [sorted[0] ?? "", sorted.at(-1) ?? ""] as const; };
  const [bankFrom, bankTo] = range(payments.map(payment => payment.date)), [knownFrom, knownTo] = range(known.map(row => row.postedOn));
  const ours = payments.filter(payment => payment.date >= knownFrom && payment.date <= knownTo), theirs = known.filter(row => row.postedOn >= bankFrom && row.postedOn <= bankTo);
  const { pairs } = pairUp(ours, theirs, (payment, row) => { const apart = daysBetween(payment.date, row.postedOn); return apart <= SAME_PAYMENT_DAYS ? apart : null; });
  const amounts = new Set([...pairs.keys()].map(payment => payment.amountMinor));
  const enough = pairs.size >= OVERLAP.payments && amounts.size >= OVERLAP.amounts && pairs.size >= OVERLAP.share * Math.max(ours.length, theirs.length);
  return enough ? pairs.size : 0;
}

const headers = ["id", "date", "description", "amount", "currency", "balance", "counterparty", "counterparty_iban", "moneo_id"] as const;
const clip = (value: string, length: number) => Array.from(value.replace(/\s+/g, " ").trim()).slice(0, length).join("");
function bankStatementRow(tx: BankTransaction) {
  const debit = tx.credit_debit_indicator === "DBIT";
  const magnitude = tx.transaction_amount.amount.replace(/^-/, "");
  const amount = tx.credit_debit_indicator ? `${debit ? "-" : ""}${magnitude}` : tx.transaction_amount.amount;
  const counterparty = clip((debit ? tx.creditor?.name : tx.debtor?.name) ?? "", 200);
  const description = clip((tx.remittance_information ?? []).join(" "), 500) || counterparty || "Bank transaction";
  const balance = tx.balance_after_transaction?.currency === tx.transaction_amount.currency ? tx.balance_after_transaction.amount : "";
  return {
    id: clip(tx.entry_reference ?? tx.transaction_id ?? "", 500),
    date: tx.booking_date ?? tx.value_date ?? tx.transaction_date ?? "",
    description, amount, currency: tx.transaction_amount.currency, balance, counterparty,
    counterparty_iban: compactIban((debit ? tx.creditor_account?.iban : tx.debtor_account?.iban) ?? ""),
  } satisfies Record<Exclude<(typeof headers)[number], "moneo_id">, string>;
}
export function bankPayments(transactions: BankTransaction[]) {
  const seen = new Set<string>();
  return transactions.flatMap(tx => {
    if (tx.status !== "BOOK") return [];
    const row = bankStatementRow(tx);
    if (!row.date) throw new Error("Booked bank transaction has no date");
    const same = JSON.stringify([row.id, row.date, row.amount, row.description]);
    if (row.id && seen.has(same)) return [];
    seen.add(same);
    const payment: BankPayment = { id: row.id, date: row.date, amountMinor: parseAmountMinor(row.amount, row.currency, "decimal-dot"), description: row.description };
    return [{ tx, row, payment }];
  });
}
export function bankStatement(transactions: BankTransaction[], account: { accountId: string; accountName: string; currencyCode: string; calendarTimezone?: string }, known: KnownPayment[] = [], asked: { from?: string; to?: string } = {}) {
  const booked = bankPayments(transactions), aligned = alignPayments(booked.map(entry => entry.payment), known, asked);
  const lastBookedOn = booked.map(entry => entry.row.date).sort().at(-1);
  const entries = booked.map(({ tx, row }, index) => ({ tx, row: { ...row, ...aligned[index], moneo_id: account.accountId } })).sort((a, b) => a.row.date.localeCompare(b.row.date) || a.row.id.localeCompare(b.row.id)
    || a.row.amount.localeCompare(b.row.amount) || a.row.description.localeCompare(b.row.description));
  const rows = entries.map(entry => entry.row);
  if (!lastBookedOn) return null;
  const csv = Papa.unparse({ fields: [...headers], data: rows.map(row => headers.map(header => row[header])) }, { newline: "\n" });
  const mapping: ImportMapping = {
    accountName: account.accountName, currencyCode: account.currencyCode,
    dateColumn: "date", descriptionColumn: "description", amountColumn: "amount", currencyColumn: "currency",
    balanceColumn: "balance", merchantColumn: "counterparty", externalIdColumn: "id", completeWindow: true,
    dateFormat: "iso", amountSign: "signed", numericConvention: "decimal-dot",
    ...(account.calendarTimezone ? { calendarTimezone: account.calendarTimezone } : {}),
  };
  const parsed = parseCsv(csv);
  return { csv, rowCount: parsed.length, sources: entries.map(entry => entry.tx), lastBookedOn, mapping: validateImportConfirmation(parsed, mapping) };
}
export function preferredBalance(balances: BankBalance[], currencyCode: string) {
  const order = ["CLBD", "ITBD", "XPCD", "CLAV", "ITAV"];
  const usable = balances.filter(balance => balance.balance_amount.currency === currencyCode && order.includes(balance.balance_type));
  return usable.sort((a, b) => order.indexOf(a.balance_type) - order.indexOf(b.balance_type))[0];
}
export function bankObservation(balances: BankBalance[], currencyCode: string, fetchedAt: Date, timeZone: string) {
  const balance = preferredBalance(balances, currencyCode);
  if (!balance) return null;
  const referenceDate = balance.reference_date;
  const closesEarlierDay = BOOKED_BALANCE_TYPES.has(balance.balance_type) && referenceDate && referenceDate < calendarDate(fetchedAt, timeZone);
  return { amountMinor: wealthAmount(balance.balance_amount.amount, currencyCode).toString(), balanceType: balance.balance_type,
    asOf: closesEarlierDay ? calendarDayBoundary(referenceDate, timeZone) : fetchedAt.toISOString() };
}

export type RawContext = NormalizedBankTransaction & { bank_id: string | null };
const RAW_COLUMNS = "row_number, bank_id, payment_type, bank_code, bank_sub_code, mcc, counterparty_name, counterparty_iban, counterparty_bic, counterparty_ids, own_side_ids, creditor_id, mandate_ref, instructed_amount, instructed_currency, exchange_rate, own_account";
const CHUNK = 200;
const chunks = <T,>(items: T[]) => Array.from({ length: Math.ceil(items.length / CHUNK) }, (_, index) => items.slice(index * CHUNK, (index + 1) * CHUNK));
export async function loadRawContext(db: Db, workspaceId: string, transactionIds: string[]): Promise<Map<string, RawContext>> {
  const wanted = new Map<string, { import_id: string; row_number: number }[]>();
  for (const ids of chunks([...new Set(transactionIds)])) {
    const links = await db.from("transaction_sources").select("transaction_id, source_transactions!inner(import_id, row_number, workspace_id)")
      .in("transaction_id", ids).eq("source_transactions.workspace_id", workspaceId);
    if (links.error) throw new Error(links.error.message);
    for (const link of links.data) {
      const sources = Array.isArray(link.source_transactions) ? link.source_transactions : [link.source_transactions];
      wanted.set(link.transaction_id, [...wanted.get(link.transaction_id) ?? [], ...sources.map(({ import_id, row_number }) => ({ import_id, row_number }))]);
    }
  }
  const byImport = new Map<string, Set<number>>();
  for (const sources of wanted.values()) for (const { import_id, row_number } of sources) byImport.set(import_id, (byImport.get(import_id) ?? new Set()).add(row_number));
  const found = new Map<string, RawContext>();
  for (const [importId, rows] of byImport) {
    for (const numbers of chunks([...rows])) {
      const loaded = await db.from("bank_transaction_raw").select(RAW_COLUMNS).eq("workspace_id", workspaceId).eq("import_id", importId).in("row_number", numbers).overrideTypes<(RawContext & { row_number: number })[], { merge: false }>();
      if (loaded.error) throw new Error(loaded.error.message);
      for (const row of loaded.data) found.set(`${importId}:${row.row_number}`, row);
    }
  }
  const context = new Map<string, RawContext>();
  for (const [transactionId, sources] of wanted) {
    const hits = sources.flatMap(source => found.get(`${source.import_id}:${source.row_number}`) ?? []), hit = hits.find(row => row.bank_id) ?? hits[0];
    if (hit) context.set(transactionId, hit);
  }
  return context;
}
