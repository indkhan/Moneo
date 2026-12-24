import { paymentType, sepaReferences } from "@/lib/bank/normalize";
import { compactIban, normalizeIban } from "@/lib/iban";
import type { ImportMapping, MappedRow } from "./csv";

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
