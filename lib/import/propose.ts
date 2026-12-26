import { checkedIban, maskAccountNumber, compactIban, normalizeIban } from "@/lib/iban";
import { distinctRouteNames, mappingSchema, parseTransactionStatus, proposeAccountRoutes, type AccountRoute, type ImportMapping, type SourceRow, type MappedRow, parseCsv, inspectRows, normalizeCategoryName, resolveMerchantName, ZONE_OF_IMPORTS_SAVED_WITHOUT_ONE } from "./csv";
import { z } from "zod";
import Papa from "papaparse";
import { alignPayments, alreadyKnown, type BankPayment, paymentType, sepaReferences } from "@/lib/bank/normalize";
import { accountWithIban, accountWithSamePayments, knownPayments, loadRegister, ownIbans } from "@/lib/bank/accounts";
import { type Db, jsonObject, type Json, allPages } from "@/lib/database";
import { createHash } from "node:crypto";
import { calendarDayBoundary } from "@/lib/finance/calendar";

type Columns = Omit<ImportMapping, "accountName" | "currencyCode">;
const FORMATS: { format: string; headers: string[]; mapping: Columns; routeName: (route: Omit<AccountRoute, "accountName">) => string }[] = [
  { format: "Revolut", headers: ["Type", "Product", "Started Date", "Completed Date", "Description", "Amount", "Fee", "Currency", "State", "Balance"],
    mapping: { amountColumn: "Amount", currencyColumn: "Currency", amountSign: "signed", dateColumn: "Completed Date", descriptionColumn: "Description", dateFormat: "iso",
      productColumn: "Product", statusColumn: "State", balanceColumn: "Balance", paymentTextColumn: "Type", feeColumn: "Fee" },
    routeName: route => ["Revolut", route.productValue].filter(Boolean).join(" ") },
  { format: "IBAN bank export", headers: ["Booking date", "Value date", "Transaction type", "Booking text", "Amount", "Currency", "Account IBAN", "Category", "Sender", "Recipient", "Transfer purpose"],
    mapping: { amountColumn: "Amount", currencyColumn: "Currency", amountSign: "signed", dateColumn: "Booking date", descriptionColumn: "Booking text", dateFormat: "dmy",
      categoryColumn: "Category", paymentTextColumn: "Transaction type", merchantColumn: "Recipient", payerColumn: "Sender", accountColumn: "Account IBAN" },
    routeName: route => route.accountValue ? `Account ${maskAccountNumber(route.accountValue)}` : "Bank account" },
];
const formatOf = (rows: SourceRow[]) => { const headers = new Set(Object.keys(rows[0] ?? {})); return FORMATS.find(known => known.headers.every(column => headers.has(column))); };
export const detectStatementFormat = (rows: SourceRow[]) => formatOf(rows)?.format;
const ISO = /^\d{4}-\d{1,2}-\d{1,2}(?:[ T].*)?$/, SPOKEN = /^(\d{1,2})([./-])(\d{1,2})\2(?:\d{4}|\d{2})$/;
function dateFormat(values: string[]): ImportMapping["dateFormat"] | null {
  if (values.length && values.every(value => ISO.test(value))) return "iso";
  const parts = values.map(value => SPOKEN.exec(value));
  if (!parts.length || parts.some(part => !part)) return null;
  const late = (index: number) => parts.some(part => Number(part?.[index]) > 12);
  if (parts.every(part => part?.[2] === ".") || (late(1) && !late(3))) return late(3) ? null : "dmy";
  return late(3) && !late(1) ? "mdy" : null;
}
const MOSTLY = 0.8, SAME_ACCOUNT_ROWS = 5;
function readColumns(rows: SourceRow[], currencyCode: string): { columns: Columns; currencyCode: string } | null {
  const headers = Object.keys(rows[0] ?? {}).filter(header => !header.startsWith("__moneo_csv_"));
  const values = (header: string | undefined) => header ? rows.map(row => row[header]?.trim() ?? "").filter(Boolean) : [];
  const filled = headers.filter(header => values(header).length), at = (role: Parameters<typeof columnFor>[0]) => columnFor(role, filled)?.header;
  const date = at("date"), amount = columnFor("amount", filled), debit = columnFor("debit", filled), credit = columnFor("credit", filled), balance = at("balance");
  const format = dateFormat(values(date)), merchant = at("merchant"), payer = at("payer"), text = at("paymentText"), described = at("description") ?? merchant ?? payer;
  if (!date || !format || !described || (!amount && !(debit && credit))) return null;
  const negative = (list: string[]) => list.filter(value => /^\(|^-|-$/.test(value)).length;
  const other = at("counterpartyIban"), alwaysTheSame = rows.length >= SAME_ACCOUNT_ROWS && values(other).length === rows.length && new Set(values(other)).size === 1;
  const account = at("account") ?? (alwaysTheSame ? other : undefined), iban = other === account ? undefined : other;
  const amounts = values(amount?.header), outs = values(debit?.header), out = negative(amounts);
  if (amount && !balance && !iban && !account && (!out || out < amounts.length * (1 - MOSTLY))) return null;
  if (!amount && outs.length && ![0, outs.length].includes(negative(outs))) return null;
  const currency = at("currency"), status = at("status"), known = (value: string) => { try { return !!parseTransactionStatus(value); } catch { return false; } };
  return { currencyCode: (amount ?? debit)?.currency ?? currencyCode, columns: {
    dateColumn: date, dateFormat: format, descriptionColumn: described, amountSign: "signed",
    ...(amount ? { amountColumn: amount.header } : { debitColumn: debit?.header, creditColumn: credit?.header, ...(outs.length && negative(outs) ? { debitsNegative: true as const } : {}) }),
    currencyColumn: values(currency).length === rows.length && values(currency).every(value => /^[a-z]{3}$/i.test(value)) ? currency : undefined,
    balanceColumn: balance, merchantColumn: merchant, payerColumn: payer, counterpartyIbanColumn: iban, paymentTextColumn: text, categoryColumn: at("category"),
    externalIdColumn: at("externalId"), statusColumn: values(status).every(known) || /^stat/i.test(status ?? "") ? status : undefined, accountColumn: account, creditorIdColumn: at("creditorId"), mandateColumn: at("mandate"),
  } };
}
export function proposeKnownStatementMapping(rows: SourceRow[], accountName: string, currencyCode: string): ImportMapping | undefined {
  const known = formatOf(rows);
  if (known) {
    const proposed = proposeAccountRoutes(rows, { ...known.mapping, accountName: known.routeName({ currencyCode }) || accountName, currencyCode });
    return proposed.accountRoutes ? { ...proposed, accountRoutes: distinctRouteNames(proposed.accountRoutes.map(route => ({ ...route, accountName: known.routeName(route) }))) } : proposed;
  }
  const read = readColumns(rows, currencyCode);
  const proposed = read && mappingSchema.safeParse({ ...read.columns, currencyCode: read.currencyCode, accountName });
  return proposed?.success ? proposeAccountRoutes(rows, proposed.data) : undefined;
}
export function draftMapping(rows: SourceRow[], accountName: string, currencyCode: string): ImportMapping {
  const filled = Object.keys(rows[0] ?? {}).filter(header => !header.startsWith("__moneo_csv_") && rows.some(row => row[header]?.trim()));
  const at = (role: Parameters<typeof columnFor>[0]) => columnFor(role, filled)?.header, dateColumn = at("date") ?? "", amountColumn = at("amount");
  const dates = rows.map(row => row[dateColumn]?.trim() ?? "").filter(Boolean), currencyColumn = at("currency");
  const draft: ImportMapping = { accountName, currencyCode, dateColumn, descriptionColumn: at("description") ?? at("merchant") ?? "", currencyColumn, amountSign: "signed",
    dateFormat: dateFormat(dates) ?? (!dates.length || dates.some(date => ISO.test(date)) ? "iso" : currencyCode === "USD" ? "mdy" : "dmy"), ...(amountColumn ? { amountColumn } : { debitColumn: at("debit"), creditColumn: at("credit") }) };
  const complete = mappingSchema.safeParse(draft);
  return complete.success ? proposeAccountRoutes(rows, complete.data) : draft;
}
export const routesOf = (mapping: ImportMapping, statementIban: string | null) => (mapping.accountRoutes ?? [{ ...mapping, accountValue: "" }])
  .map(({ accountName, currencyCode, accountValue }) => ({ accountName, currencyCode, iban: checkedIban(accountValue ?? "") ?? (mapping.accountColumn ? null : statementIban) }));

type Excluded = { rowNumber: number; sourceRow: Record<string, unknown>; reason: string };
const IMPORT_BATCH_ROWS = 250;
const IMPORT_STAGE_BYTES = 64_000_000;
export const candidateRowsSchema = z.array(z.object({ rowNumber: z.number().int().min(2), hasExternalId: z.boolean(), status: z.enum(["posted", "pending"]), occurrence: z.object({ index: z.number().int().positive(), total: z.number().int().positive() }).optional(), candidates: z.array(z.object({ id: z.string().max(36), stableExternalMatch: z.boolean(), status: z.enum(["posted", "pending"]), version: z.number().int().nonnegative() })).max(1000) })).max(IMPORT_BATCH_ROWS);
type CandidateRow = z.input<typeof candidateRowsSchema>[number];
export function stageImportRows(workspaceId: string, importId: string, mapped: MappedRow[], excluded: Excluded[], accounts: Map<string, string>, total: number) {
  if (!Number.isInteger(total) || total < 0 || total > 10_000 || mapped.length + excluded.length !== total) throw new Error("Normalized import coverage differs from reviewed rows");
  const rows = [...mapped.map(row => {
    const accountId = accounts.get(JSON.stringify([row.accountName, row.currencyCode]));
    if (!accountId) throw new Error("Normalized import route is unavailable");
    return { accountId, excluded: false, row: importRowPayload(workspaceId, importId, row) as Record<string, unknown> };
  }), ...excluded.map(row => ({ accountId: null, excluded: true, row: { sourceId: stableId(`${importId}:row:${row.rowNumber}`), rowNumber: row.rowNumber, originalRow: row.sourceRow, reason: row.reason } as Record<string, unknown> }))].sort((a, b) => Number(a.row.rowNumber) - Number(b.row.rowNumber));
  if (rows.some((row, index) => row.row.rowNumber !== index + 2)) throw new Error("Normalized import coverage differs from reviewed rows");
  if (Buffer.byteLength(JSON.stringify(rows), "utf8") > IMPORT_STAGE_BYTES) throw new Error("Normalized import exceeds the 64 MB staging limit");
  return rows;
}
export function batchDecisions(rows: CandidateRow[]) {
  return candidateRowsSchema.parse(rows).map(row => {
    if (row.occurrence) {
      const decision = decideOccurrence(row.status, row.occurrence, row.candidates);
      return { rowNumber: row.rowNumber, ...decision, ...(decision.action === "review" ? {} : { occurrenceIndex: row.occurrence.index }),
        ...(decision.action === "matched" ? { expectedTransactionVersion: row.candidates.find(candidate => candidate.id === decision.transactionId)!.version } : {}) };
    }
    const decision = decideImportMatch(row.hasExternalId ? "stable" : undefined, row.candidates.map(candidate => ({ ...candidate, externalId: candidate.stableExternalMatch ? "stable" : undefined })), row.status);
    return { rowNumber: row.rowNumber, ...decision, ...(decision.action === "matched" ? { expectedTransactionVersion: row.candidates.find(candidate => candidate.id === decision.transactionId)!.version } : {}) };
  });
}

function decoded(bytes: Uint8Array) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes.includes(0)) throw new Error("This is not a CSV file. Export it from your bank again as CSV or Excel");
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return new TextDecoder("windows-1252").decode(bytes); }
}
const SEARCHED_LINES = 40;
function tableStart(text: string) {
  const lines = text.split(/\r?\n/), searched = lines.slice(0, SEARCHED_LINES);
  const found = [";", ",", "\t", "|"].flatMap(delimiter => {
    const index = searched.findIndex(line => readsAsHeader(Papa.parse<string[]>(line, { delimiter }).data[0] ?? []));
    return index < 0 ? [] : [{ index, width: (searched[index] ?? "").split(delimiter).length }];
  }).sort((a, b) => b.width - a.width)[0];
  return found?.index ? { above: lines.slice(0, found.index), table: lines.slice(found.index).join("\n") } : { above: [], table: text };
}
const IBAN = /(?<![A-Z0-9])[A-Z]{2}\d{2}[A-Z0-9 ]{11,40}/;
const ibanIn = (texts: string[]) => texts.flatMap(text => checkedIban(IBAN.exec(text)?.[0] ?? "") ?? [])[0] ?? null;
export function readCsv(bytes: Uint8Array) { return parseCsv(tableStart(decoded(bytes)).table); }
export function statementIban(filename: string, bytes: Uint8Array) {
  return ibanIn([...tableStart(decoded(bytes)).above.flatMap(line => line.split(/[;,\t"|:]/)), ...filename.replace(/\.csv$/i, "").split(/[_\-. ]+/)]);
}

type Role = "date" | "amount" | "debit" | "credit" | "currency" | "balance" | "merchant" | "payer" | "counterpartyIban" | "description" | "paymentText" | "category" | "externalId" | "status" | "account" | "creditorId" | "mandate";
const NAMES: Record<Role, string[]> = {
  date: ["buchungstag", "buchungsdatum", "booking date", "buchung", "completed date", "posting date", "posted date", "post date", "transaction date", "date", "datum", "valutadatum", "wertstellung"],
  amount: ["betrag", "amount", "umsatz", "transaction amount", "value"],
  debit: ["soll", "debit", "money out", "paid out", "withdrawal", "withdrawals", "belastung", "ausgang", "debit amount"],
  credit: ["haben", "credit", "money in", "paid in", "deposit", "deposits", "gutschrift", "eingang", "credit amount"],
  currency: ["waehrung", "currency", "currency code", "whrg"],
  balance: ["saldo nach buchung", "saldo", "running balance", "balance", "kontostand"],
  merchant: ["beguenstigter zahlungspflichtiger", "auftraggeber empfaenger", "auftraggeber beguenstigter", "name zahlungsbeteiligter", "zahlungsempfaenger in", "zahlungsempfaenger", "empfaenger", "partner name", "payee name", "payee", "recipient", "merchant", "counterparty name", "counterparty", "name"],
  payer: ["zahlungspflichtige r", "zahlungspflichtiger", "auftraggeber", "payer name", "sender"],
  counterpartyIban: ["kontonummer iban", "iban zahlungsbeteiligter", "partner iban", "counterparty iban", "iban beguenstigter auftraggeber", "payee account number", "gegenkonto", "iban", "account number"],
  description: ["verwendungszweck", "transfer purpose", "payment reference", "description", "beschreibung", "reference", "details", "memo", "narrative", "booking text", "buchungstext"],
  paymentText: ["buchungstext", "umsatztyp", "vorgang", "booking text", "transaction type", "type"],
  category: ["category", "kategorie"],
  externalId: ["transferwise id", "transaction id", "umsatz id"],
  status: ["status", "state", "info"],
  account: ["auftragskonto", "iban auftragskonto", "account iban", "account", "eigenes konto", "account name"],
  creditorId: ["glaeubiger id", "creditor id"],
  mandate: ["mandatsreferenz", "mandate reference"],
};
const CODE = /^(.+?)(?: in)? (eur|usd|gbp|chf|sek|nok|dkk|pln|czk|huf|ron|jpy|cad|aud)$/;
const plain = (header: string) => header.toLowerCase().replaceAll("€", " eur ").replaceAll("$", " usd ").replaceAll("£", " gbp ").replaceAll("ä", "ae").replaceAll("ö", "oe").replaceAll("ü", "ue").replaceAll("ß", "ss")
  .normalize("NFD").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const MONEY = new Set<Role>(["amount", "debit", "credit", "balance"]);
function columnFor(role: Role, headers: string[]) {
  const matches = headers.flatMap(header => {
    const name = plain(header), coded = MONEY.has(role) ? CODE.exec(name) : null, exact = NAMES[role].indexOf(name), rank = exact >= 0 ? exact : NAMES[role].indexOf(coded?.[1] ?? "");
    return rank < 0 ? [] : [{ header, rank, currency: exact >= 0 ? undefined : coded?.[2]?.toUpperCase() }];
  });
  return matches.sort((a, b) => a.rank - b.rank)[0] ?? null;
}
function readsAsHeader(cells: string[]) {
  const headers = cells.map(cell => cell.trim()).filter(Boolean), has = (role: Role) => !!columnFor(role, headers);
  return headers.length >= 3 && has("date") && (has("amount") || (has("debit") && has("credit"))) && headers.every(header => header.length < 80 && /\p{L}/u.test(header));
}

export type FileAccount = { accountName: string; currencyCode: string; rows: number; already: number; known: boolean };
const routeKey = (row: { accountName: string; currencyCode: string }) => JSON.stringify([row.accountName, row.currencyCode]);
const payment = (row: MappedRow): BankPayment => ({ id: row.externalId ?? "", date: row.postedOn, amountMinor: row.amountMinor, description: row.description });
const posted = (rows: MappedRow[]) => rows.filter(row => row.status === "posted");
const firstDay = (rows: MappedRow[]) => rows.map(row => row.postedOn).sort()[0] ?? "";
export async function fileAccounts(db: Db, workspaceId: string, rows: SourceRow[], mapping: ImportMapping, iban: string | null, choose: boolean) {
  const register = await loadRegister(db, workspaceId), open = register.accounts.filter(account => !account.archived_at);
  const single = (name: string, currency: string) => { const named = open.filter(account => account.name === name && account.currency_code === currency); return named.length === 1 ? named[0] : undefined; };
  const groups = Map.groupBy(posted(inspectRows(rows, mapping).mapped), routeKey), renamed = new Map<string, string>(), accounts: FileAccount[] = [], taken = new Set<string>();
  for (const route of routesOf(mapping, iban)) {
    const group = groups.get(routeKey(route)) ?? [], payments = group.map(payment);
    const free = open.filter(account => account.currency_code === route.currencyCode && !taken.has(account.id)).map(account => account.id);
    const accountId = (choose ? accountWithIban(register, route.iban, route.currencyCode) : null) ?? (single(route.accountName, route.currencyCode) ?? (choose ? single(mapping.accountName, route.currencyCode) : undefined))?.id ?? (choose ? await accountWithSamePayments(db, workspaceId, free, payments) : null);
    const account = open.find(item => item.id === accountId), target = account && single(account.name, account.currency_code);
    if (target) { taken.add(target.id); renamed.set(routeKey(route), target.name); }
    accounts.push({ accountName: target?.name ?? route.accountName, currencyCode: route.currencyCode, rows: group.length, known: !!target,
      already: target && group.length ? alreadyKnown(payments, await knownPayments(db, workspaceId, target.id, firstDay(group))) : 0 });
  }
  const name = (route: { accountName: string; currencyCode: string }) => renamed.get(routeKey(route)) ?? route.accountName;
  return { accounts, choices: open.map(account => ({ name: account.name, currencyCode: account.currency_code })),
    mapping: { ...mapping, accountName: name(mapping), ...(mapping.accountRoutes ? { accountRoutes: mapping.accountRoutes.map(route => ({ ...route, accountName: name(route) })) } : {}) } };
}
export async function continueAccounts(db: Db, workspaceId: string, rows: MappedRow[], accountIds: ReadonlyMap<string, string>) {
  const continued = new Map<MappedRow, MappedRow>();
  for (const [route, group] of Map.groupBy(posted(rows), routeKey)) {
    const accountId = accountIds.get(route), known = accountId ? await knownPayments(db, workspaceId, accountId, firstDay(group)) : [];
    if (!known.length) continue;
    alignPayments(group.map(payment), known).forEach((aligned, index) => {
      const row = group[index];
      if (row) continued.set(row, { ...row, postedOn: aligned.date, description: aligned.description, externalId: aligned.id || undefined });
    });
  }
  return rows.map(row => continued.get(row) ?? row);
}
export async function saveFileFacts(db: Db, workspaceId: string, importId: string, rows: MappedRow[], mapping: ImportMapping, accountIds: ReadonlyMap<string, string>, iban: string | null) {
  const register = await loadRegister(db, workspaceId), own = ownIbans(register);
  for (const route of routesOf(mapping, iban)) {
    const accountId = accountIds.get(routeKey(route));
    if (!route.iban || !accountId) continue;
    own.add(route.iban);
    if (register.banks.some(row => row.iban === route.iban)) continue;
    const saved = register.declared.some(row => row.iban === route.iban)
      ? await db.from("own_account_identifiers").update({ account_id: accountId }).eq("workspace_id", workspaceId).eq("iban", route.iban).is("account_id", null)
      : await db.from("own_account_identifiers").upsert({ workspace_id: workspaceId, iban: route.iban, account_id: accountId, label: route.accountName, confirmed: true }, { onConflict: "workspace_id,iban", ignoreDuplicates: true });
    if (saved.error) throw new Error(saved.error.message);
  }
  const facts = fileRawRows(workspaceId, importId, rows, mapping, own);
  for (let offset = 0; offset < facts.length; offset += 500) {
    const saved = await db.from("bank_transaction_raw").upsert(facts.slice(offset, offset + 500), { onConflict: "import_id,row_number", ignoreDuplicates: true });
    if (saved.error) throw new Error(saved.error.message);
  }
}

const GERMAN: [ReturnType<typeof paymentType>, RegExp][] = [
  ["direct_debit", /lastschrift/i], ["cash", /bargeld|geldautomat|auszahlung/i], ["card", /karte|girocard|debitcard/i],
  ["fee_interest", /entgelt|gebühr|zins|abschluss/i], ["transfer", /überweisung|ueberweisung|gutschrift|dauerauftrag|gehalt|lohn/i],
];
const SAID = /^(?:transfer|payment|überweisung|zahlung) (?:to|from|an|von) (.{2,})$/i;
export function fileRawRows(workspaceId: string, importId: string, rows: MappedRow[], mapping: ImportMapping, own: ReadonlySet<string>) {
  return rows.map(row => {
    const cell = (column: string | undefined, length: number) => Array.from((column ? row.sourceRow[column] ?? "" : "").replace(/\s+/g, " ").trim()).slice(0, length).join("") || null;
    const text = cell(mapping.paymentTextColumn, 200), said = sepaReferences(row.description), iban = normalizeIban(cell(mapping.counterpartyIbanColumn, 60) ?? "");
    return { import_id: importId, row_number: row.rowNumber, workspace_id: workspaceId, raw: {},
      payment_type: GERMAN.find(([, pattern]) => pattern.test(text ?? ""))?.[0] ?? paymentType(null, null, text),
      counterparty_name: row.merchant?.slice(0, 500) ?? SAID.exec(row.description)?.[1] ?? null, counterparty_iban: iban,
      creditor_id: compactIban(cell(mapping.creditorIdColumn, 40) ?? said.creditor_id ?? "") || null, mandate_ref: cell(mapping.mandateColumn, 35) ?? said.mandate_ref,
      own_account: !!iban && own.has(iban) };
  });
}

export function decideOccurrence(rowStatus: "posted" | "pending", occurrence: { index: number; total: number }, candidates: { id: string; status?: string }[]):
  | { action: "new" | "review" }
  | { action: "matched"; transactionId: string } {
  const ids = [...new Set(candidates.map(candidate => candidate.id))].sort();
  if (candidates.some(candidate => (candidate.status ?? "posted") !== rowStatus) || occurrence.total < ids.length) return { action: "review" };
  return occurrence.index <= ids.length ? { action: "matched", transactionId: ids[occurrence.index - 1] } : { action: "new" };
}
export function decideImportMatch(
  externalId: string | undefined,
  candidates: { id: string; externalId?: string; status?: string }[],
  rowStatus?: "posted" | "pending",
):
  | { action: "new" | "review" }
  | { action: "matched"; transactionId: string } {
  const normalizedRow = rowStatus ?? "posted";
  const stableMatches = externalId
    ? candidates.filter(candidate => candidate.externalId === externalId && (candidate.status ?? "posted") === normalizedRow)
    : [];
  if (stableMatches.length === 1) return { action: "matched", transactionId: stableMatches[0].id };
  if (!candidates.length) return { action: "new" };
  return { action: "review" };
}

export type StagedRow = { sourceId: string; importId: string; status: string; accountId: string; postedOn: string; amountMinor: string; description: string; currencyCode: string; rowStatus: string; externalId: string | null };
type LedgerRow = { id: string; account_id: string; posted_on: string; amount_minor: string; description: string; currency_code: string; status: string };
const fingerprint = (row: Pick<StagedRow, "accountId" | "postedOn" | "amountMinor" | "description" | "currencyCode">) =>
  JSON.stringify([row.accountId, row.postedOn, row.amountMinor, row.description, row.currencyCode]);
export function waitingRepeats(rows: StagedRow[], ledger: LedgerRow[]) {
  const canonical = new Map<string, number>();
  for (const row of ledger) if (row.status === "posted") {
    const key = fingerprint({ accountId: row.account_id, postedOn: row.posted_on, amountMinor: BigInt(row.amount_minor).toString(), description: row.description, currencyCode: row.currency_code });
    canonical.set(key, (canonical.get(key) ?? 0) + 1);
  }
  const stated = new Map<string, number>();
  for (const row of rows) { const key = `${row.importId}:${fingerprint(row)}`; stated.set(key, (stated.get(key) ?? 0) + 1); }
  return rows.filter(row => row.status === "review" && row.rowStatus === "posted" && !row.externalId
    && (canonical.get(fingerprint(row)) ?? 0) >= stated.get(`${row.importId}:${fingerprint(row)}`)!).map(row => ({ sourceId: row.sourceId, importId: row.importId }));
}
type RepeatSourceRow = { id: string; import_id: string; status: string; external_id: string | null; normalized_row: { accountId?: string; row?: { postedOn: string; amountMinor: string; description: string; currencyCode: string; status: string } } | null };
export const isBankWindow = (imported: { origin: string; mapping: Json }) => {
  const mapping = jsonObject.safeParse(imported.mapping).data;
  return mapping?.completeWindow === true || (imported.origin === "bank" && mapping?.externalIdColumn === "id");
};
export async function findWaitingRepeats(db: Db, workspaceId: string) {
  const waiting = await db.from("source_transactions").select("import_id").eq("workspace_id", workspaceId).eq("status", "review").limit(5000);
  if (waiting.error) throw new Error(waiting.error.message);
  const importIds = [...new Set((waiting.data ?? []).map(row => row.import_id as string))];
  if (!importIds.length) return [];
  const imports = await db.from("imports").select("id, origin, mapping, status").eq("workspace_id", workspaceId).in("id", importIds);
  if (imports.error) throw new Error(imports.error.message);
  const windows = (imports.data ?? []).filter(row => row.status === "completed" && isBankWindow(row)).map(row => row.id as string);
  if (!windows.length) return [];
  const sources = await allPages<RepeatSourceRow>((from, to) => db.from("source_transactions").select("id, import_id, status, external_id, normalized_row").eq("workspace_id", workspaceId).in("import_id", windows).order("id").range(from, to) as never);
  const rows = sources.flatMap((row): StagedRow[] => row.normalized_row?.row && row.normalized_row.accountId ? [{ sourceId: row.id, importId: row.import_id, status: row.status, accountId: row.normalized_row.accountId,
    postedOn: row.normalized_row.row.postedOn, amountMinor: BigInt(row.normalized_row.row.amountMinor).toString(), description: row.normalized_row.row.description, currencyCode: row.normalized_row.row.currencyCode, rowStatus: row.normalized_row.row.status, externalId: row.external_id }] : []);
  const days = [...new Set(rows.filter(row => row.status === "review").map(row => row.postedOn))];
  if (!days.length) return [];
  const ledger = await allPages<LedgerRow>((from, to) => db.from("transactions").select("id, account_id, posted_on, amount_minor::text, description, currency_code, status").eq("workspace_id", workspaceId).in("posted_on", days).order("id").range(from, to) as never);
  return waitingRepeats(rows, ledger);
}

const READABLE = /^(Undo later|Undo dependent|This transaction has other source evidence|Balance evidence changed|A refund must|Clear the |Link the internal transfer|Verify the booked amount|Release exceeds|Undo pending|Review recurring|Unarchive the account|Stored import file|Excluded source observation|Review row not found|Import transaction not found|Review history not found|Unauthorized)/;
const STALE = /changed|already (resolved|reviewed)|differs from retry|not completed|snapshot required|only the latest/i;
const ACCOUNT = /destination unavailable|account unavailable/i;
export function reviewErrorMessage(message: string) {
  if (READABLE.test(message)) return message;
  if (ACCOUNT.test(message)) return "That account is no longer available. Refresh the page and choose an active account in the same currency.";
  if (STALE.test(message)) return "This changed since the page loaded. Refresh the page, check it again, and retry.";
  return "This decision could not be saved, and nothing changed. Refresh the page and try again.";
}

export function stableId(value: string): string {
  const hex = createHash("sha256").update(value).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
export function importRowPayload(workspaceId: string, importId: string, row: MappedRow) {
  const sourceId = stableId(`${importId}:row:${row.rowNumber}`);
  const feeEvidence = row.feeEvidence ? { ...row.feeEvidence, ...(row.feeMinor !== undefined ? { feeMinor: row.feeMinor.toString() } : {}), ...(row.feeEvidence.deltaMinor !== undefined ? { deltaMinor: row.feeEvidence.deltaMinor.toString() } : {}) } : null;
  const merchantName = resolveMerchantName(row.merchant, row.description);
  const categoryName = normalizeCategoryName(row.category);
  return { sourceId, accountName: row.accountName, balanceId: stableId(`${importId}:balance:${row.rowNumber}`), rowNumber: row.rowNumber, calendarTimezone: row.calendarTimezone ?? null, sourceType: row.sourceType ?? null, feeMinor: row.feeMinor?.toString() ?? null, originalRow: row.sourceRow,
    externalId: row.externalId ?? null, reviewReasons: row.reviewReasons, feeEvidence,
    postedOn: row.postedOn, postedAt: row.postedAt ?? null, description: row.description, amountMinor: row.amountMinor.toString(), currencyCode: row.currencyCode,
    status: row.status, kind: row.kind, merchantName, merchantNormalizedName: merchantName?.toLowerCase() ?? null, merchantId: merchantName ? stableId(`${workspaceId}:merchant:${merchantName.toLowerCase()}`) : null,
    categoryName, categoryId: categoryName ? stableId(`${workspaceId}:category:${categoryName}`) : null,
    balanceMinor: row.balanceMinor?.toString() ?? null, balanceAsOf: row.balanceMinor !== undefined ? row.postedAt ?? calendarDayBoundary(row.postedOn, row.calendarTimezone ?? ZONE_OF_IMPORTS_SAVED_WITHOUT_ONE) : null };
}
