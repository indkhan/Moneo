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

export function columnFor(role: Role, headers: string[]) {
  const matches = headers.flatMap(header => {
    const name = plain(header), coded = MONEY.has(role) ? CODE.exec(name) : null, exact = NAMES[role].indexOf(name), rank = exact >= 0 ? exact : NAMES[role].indexOf(coded?.[1] ?? "");
    return rank < 0 ? [] : [{ header, rank, currency: exact >= 0 ? undefined : coded?.[2]?.toUpperCase() }];
  });
  return matches.sort((a, b) => a.rank - b.rank)[0] ?? null;
}

export function readsAsHeader(cells: string[]) {
  const headers = cells.map(cell => cell.trim()).filter(Boolean), has = (role: Role) => !!columnFor(role, headers);
  return headers.length >= 3 && has("date") && (has("amount") || (has("debit") && has("credit"))) && headers.every(header => header.length < 80 && /\p{L}/u.test(header));
}
