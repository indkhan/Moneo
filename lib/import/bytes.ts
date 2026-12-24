import Papa from "papaparse";
import { checkedIban } from "@/lib/iban";
import { readsAsHeader } from "./columns";
import { parseCsv } from "./csv";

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
