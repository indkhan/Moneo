import { expect, it } from "vitest";
import { readCsv, statementIban } from "./propose";
import { friendlyAccountName, inspectRows, provenNumericConvention } from "./csv";
import { fileRawRows } from "./propose";
import { draftMapping, proposeKnownStatementMapping, routesOf } from "./propose";

const OWN = "DE89370400440532013000", THEIRS = "DE75512108001245126199";
const latin1 = (text: string) => Uint8Array.from(text, character => character === "€" ? 0x80 : character.charCodeAt(0));
const utf8 = (text: string) => new TextEncoder().encode(text);

function read(filename: string, bytes: Uint8Array) {
  const rows = readCsv(bytes), proposed = proposeKnownStatementMapping(rows, friendlyAccountName(filename), "EUR");
  if (!proposed) return null;
  const mapping = { ...proposed, numericConvention: provenNumericConvention(rows, proposed) }, { mapped, unresolvedRows } = inspectRows(rows, mapping);
  const facts = fileRawRows("w", "i", mapped, mapping, new Set());
  return { unresolved: unresolvedRows.map(row => row.message), ibans: routesOf(mapping, statementIban(filename, bytes)).map(route => route.iban),
    rows: mapped.map((row, index) => [row.postedOn, row.amountMinor, row.merchant, row.description, row.status, facts[index]?.payment_type, facts[index]?.counterparty_iban, facts[index]?.creditor_id]) };
}

it.each([
  ["Sparkasse", "20261201-3000-umsatz.CSV", latin1(`"Auftragskonto";"Buchungstag";"Valutadatum";"Buchungstext";"Verwendungszweck";"Glaeubiger ID";"Mandatsreferenz";"Kundenreferenz (End-to-End)";"Beguenstigter/Zahlungspflichtiger";"Kontonummer/IBAN";"BIC (SWIFT-Code)";"Betrag";"Waehrung";"Info"
"${OWN}";"02.12.26";"02.12.26";"FOLGELASTSCHRIFT";"Beitrag Dezember für Müller";"DE98ZZZ09999999999";"M-1";"";"Verein Süd";"${THEIRS}";"";"-1.012,50";"EUR";"Umsatz gebucht"
"${OWN}";"03.12.26";"";"GUTSCHR. UEBERWEISUNG";"";"";"";"";"Anna Berg";"${THEIRS}";"";"20,00";"EUR";"Umsatz vorgemerkt"`),
    [["2026-12-02", -101250n, "Verein Süd", "Beitrag Dezember für Müller", "posted", "direct_debit", THEIRS, "DE98ZZZ09999999999"], ["2026-12-03", 2000n, "Anna Berg", "Anna Berg", "pending", "transfer", THEIRS, null]]],
  ["DKB", "umsatzliste.csv", utf8(`\uFEFF"Girokonto";"${OWN}"
"Kontostand vom 04.12.2026:";"1.000,00 €"
""
"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"
"02.12.26";"02.12.26";"Gebucht";"ISSUER";"Markt am Eck";"Einkauf";"Ausgang";"${THEIRS}";"-12,5";"";"";""
"03.12.26";"03.12.26";"Gebucht";"Anna Berg";"Robin Beispiel";"Pizza";"Eingang";"${THEIRS}";"8";"";"";""`),
    [["2026-12-02", -1250n, "Markt am Eck", "Einkauf", "posted", "unknown", THEIRS, null], ["2026-12-03", 800n, "Anna Berg", "Pizza", "posted", "unknown", THEIRS, null]]],
  ["ING", "Umsatzanzeige.csv", latin1(`Umsatzanzeige;Datei erstellt am: 04.12.2026 10:00
;Letztes Update: aktuell

IBAN;DE89 3704 0044 0532 0130 00
Kontoname;Girokonto
Saldo;1.000,00;EUR

Buchung;Wertstellungsdatum;Auftraggeber/Empfänger;Buchungstext;Verwendungszweck;Saldo;Währung;Betrag;Währung
02.12.2026;02.12.2026;Bäcker Süß;Lastschrift;Brötchen;987,50;EUR;-12,50;EUR`),
    [["2026-12-02", -1250n, "Bäcker Süß", "Brötchen", "posted", "direct_debit", null, null]]],
  ["VR bank", "Umsaetze_DE89370400440532013000_2026.12.04.csv", utf8(`Bezeichnung Auftragskonto;IBAN Auftragskonto;BIC Auftragskonto;Buchungstag;Valutadatum;Name Zahlungsbeteiligter;IBAN Zahlungsbeteiligter;Buchungstext;Verwendungszweck;Betrag;Waehrung;Saldo nach Buchung;Glaeubiger ID;Mandatsreferenz
Giro;${OWN};X;02.12.2026;02.12.2026;Stadtwerke;${THEIRS};Basislastschrift;Strom;-64,00;EUR;100,00;DE98ZZZ09999999999;M-2`),
    [["2026-12-02", -6400n, "Stadtwerke", "Strom", "posted", "direct_debit", THEIRS, "DE98ZZZ09999999999"]]],
  ["N26", "n26.csv", utf8(`"Booking Date","Value Date","Partner Name","Partner Iban",Type,"Payment Reference","Account Name","Amount (EUR)","Original Amount","Original Currency","Exchange Rate"
2026-12-02,2026-12-02,Cafe Eins,,Presentment,,"Main Account",-3.40,3.40,EUR,1
2026-12-03,2026-12-03,Anna Berg,${THEIRS},"Credit Transfer",Pizza,"Main Account",8.00,,,`),
    [["2026-12-02", -340n, "Cafe Eins", "Cafe Eins", "posted", "unknown", null, null], ["2026-12-03", 800n, "Anna Berg", "Pizza", "posted", "transfer", THEIRS, null]]],
  ["Wise", "statement_EUR.csv", utf8(`"TransferWise ID",Date,Amount,Currency,Description,"Payment Reference","Running Balance","Payer Name","Payee Name",Merchant
CARD-1,02-12-2026,-3.40,EUR,"Card transaction of 3.40 EUR issued by Cafe Eins",,96.60,,,"Cafe Eins"
TRANSFER-2,13-12-2026,8.00,EUR,"Received money from Anna Berg",Pizza,104.60,"Anna Berg",,`),
    [["2026-12-02", -340n, "Cafe Eins", "Cafe Eins", "posted", "unknown", null, null], ["2026-12-13", 800n, "Anna Berg", "Pizza", "posted", "unknown", null, null]]],
  ["Money out and in", "Kontoumsaetze.csv", latin1(`Buchungstag;Empfänger;Verwendungszweck;IBAN;Soll;Haben;Währung
2.12.2026;Markt;Einkauf;${THEIRS};-12,50;;EUR
3.12.2026;Anna Berg;Pizza;${THEIRS};;8,00;EUR`),
    [["2026-12-02", -1250n, "Markt", "Einkauf", "posted", "unknown", THEIRS, null], ["2026-12-03", 800n, "Anna Berg", "Pizza", "posted", "unknown", THEIRS, null]]],
] as const)("reads a %s file without a form", (_bank, filename, bytes, expected) => {
  const file = read(filename, bytes);
  expect(file?.unresolved).toEqual([]);
  expect(file?.rows).toEqual(expected);
  if (!["N26", "Wise", "Money out and in"].includes(_bank)) expect(file?.ibans).toEqual([OWN]);
});

it("does not guess when a file leaves the day, the sign or the columns open", () => {
  expect(read("a.csv", utf8("Date,Description,Amount\n01/02/2026,Shop,-1.50"))).toBeNull();
  expect(read("a.csv", utf8("Date,Description,Amount\n2026-02-01,Shop,1.50\n2026-02-02,Cafe,2.50"))).toBeNull();
  expect(read("a.csv", utf8("When,What,How much\n2026-02-01,Shop,-1.50"))).toBeNull();
});

it("keeps a file as it is when nothing stands above its table", () => {
  expect(readCsv(utf8("sep=;\nDatum;Text;Betrag\n01.02.2026;Shop;-1,50"))).toEqual([{ Datum: "01.02.2026", Text: "Shop", Betrag: "-1,50" }]);
  expect(readCsv(utf8("When,What,How much\n2026-02-01,Shop,-1.50"))).toEqual([{ When: "2026-02-01", What: "Shop", "How much": "-1.50" }]);
});

it("gives each currency in a file its own account, and a single one its own currency", () => {
  const file = (...currencies: string[]) => readCsv(utf8(`Date,Description,Amount,Currency\n${currencies.map((currency, index) => `2026-12-${13 + index},Shop ${index},-${index + 1}.50,${currency}`).join("\n")}`));
  const both = draftMapping(file("EUR", "USD", "EUR"), "Trip", "EUR");
  expect(both.accountRoutes?.map(route => [route.accountName, route.currencyCode])).toEqual([["Trip EUR", "EUR"], ["Trip USD", "USD"]]);
  expect(inspectRows(file("EUR", "USD", "EUR"), both).mapped.map(row => [row.accountName, row.currencyCode])).toEqual([["Trip EUR", "EUR"], ["Trip USD", "USD"], ["Trip EUR", "EUR"]]);
  expect(draftMapping(file("USD", "USD"), "Trip", "EUR")).toMatchObject({ accountName: "Trip", currencyCode: "USD" });
  expect(draftMapping(file("USD", "USD"), "Trip", "EUR").accountRoutes).toBeUndefined();
});

it("starts an unclear file with the columns and the date order it can tell", () => {
  const rows = readCsv(utf8("Date,Description,Amount\n01/02/2026,Shop,1.50\n02/02/2026,Cafe,2.50"));
  expect(draftMapping(rows, "Bank", "USD")).toMatchObject({ dateColumn: "Date", descriptionColumn: "Description", amountColumn: "Amount", dateFormat: "mdy" });
  expect(draftMapping(rows, "Bank", "EUR").dateFormat).toBe("dmy");
});

it("says plainly what is wrong with a file it cannot read", () => {
  expect(() => readCsv(utf8(""))).toThrow("There are no transactions in this file");
  expect(readCsv(utf8("Date,Description,Amount\n"))).toEqual([]);
  expect(() => readCsv(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 13]))).toThrow("This is not a CSV file");
});
