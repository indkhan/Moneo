import { checkedIban, maskAccountNumber } from "@/lib/iban";
import { columnFor } from "./columns";
import { distinctRouteNames, mappingSchema, parseTransactionStatus, proposeAccountRoutes, type AccountRoute, type ImportMapping, type SourceRow } from "./csv";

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
