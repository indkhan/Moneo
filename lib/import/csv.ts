import Papa from "papaparse";
import ExcelJS from "exceljs";
import { z } from "zod";
import { minorDigits } from "@/lib/finance/fx";
import { calendarDate, reviewedLocalTimestamp } from "@/lib/finance/calendar";
import { absMinor } from "@/lib/finance/minor";
import { maskAccountNumber } from "@/lib/iban";
import { properName } from "@/lib/database";

const timezoneSchema = z.string().max(100).refine(v => { try { new Intl.DateTimeFormat("en", { timeZone: v }); return true; } catch { return false; } }, "Invalid timestamp timezone");
export type SourceRow = Record<string, string>;
const NAIVE_TIMESTAMP = /[ T]\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?$/, csvIssueColumn = "__moneo_csv_issue", csvExtraColumn = "__moneo_csv_extra_cells";
const optCol = z.string().min(1).optional(), currencyCode = z.string().regex(/^[A-Z]{3}$/);

function assertStorageCompatible(value: unknown): void {
  if (typeof value === "string") {
    if (value.includes("\0")) throw new Error("Source or reviewed mapping contains NUL characters that PostgreSQL cannot preserve");
    for (const ch of value) { const cp = ch.codePointAt(0)!; if (cp >= 0xd800 && cp <= 0xdfff) throw new Error("Source or reviewed mapping contains an unpaired Unicode surrogate; use valid Unicode text before continuing"); }
  } else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) { assertStorageCompatible(k); assertStorageCompatible(v); }
}

export const workbookScopeSchema = z.object({
  version: z.literal("xlsx-scope-v1"),
  tables: z.array(z.object({ sheetId: z.number().int().positive(), headerRow: z.number().int().positive(), endRow: z.number().int().positive() }).strict()
    .refine(t => t.endRow > t.headerRow, "A table needs data rows after its header")).min(1).max(100),
}).strict();
export type WorkbookScope = z.infer<typeof workbookScopeSchema>;

export const mappingSchema = z.object({
  accountName: z.string().trim().min(1).refine(v => Array.from(v).length <= 100, "Account name exceeds 100 characters"),
  currencyCode, dateColumn: z.string().min(1), descriptionColumn: z.string().min(1),
  amountColumn: optCol, debitColumn: optCol, creditColumn: optCol, currencyColumn: optCol, balanceColumn: optCol,
  merchantColumn: optCol, payerColumn: optCol, counterpartyIbanColumn: optCol, creditorIdColumn: optCol, mandateColumn: optCol,
  paymentTextColumn: optCol, categoryColumn: optCol, externalIdColumn: optCol, completeWindow: z.literal(true).optional(),
  statusColumn: optCol, typeColumn: optCol, feeColumn: optCol, accountColumn: optCol, productColumn: optCol,
  timestampTimezone: timezoneSchema.optional(), timestampTimezoneConfirmed: z.boolean().optional(), calendarTimezone: timezoneSchema.optional(),
  accountRoutes: z.array(z.object({ accountValue: z.string().optional(), productValue: z.string().optional(), currencyCode, accountName: z.string().trim().min(1).max(100) }).strict()).max(1000).optional(),
  dateFormat: z.enum(["iso", "dmy", "mdy"]), amountSign: z.enum(["signed", "outflow-positive"]), debitsNegative: z.literal(true).optional(),
  numericConvention: z.enum(["decimal-dot", "decimal-comma"]).optional(), parserVersion: z.literal("numeric-convention-v2").optional(),
  rowContractVersion: z.literal("normalized-row-v1").optional(), workbookScope: workbookScopeSchema.optional(),
  rowDecisions: z.array(z.discriminatedUnion("action", [
    z.object({ rowNumber: z.number().int().min(2), action: z.literal("correct"), values: z.record(z.string(), z.string().max(100_000)).refine(v => Object.keys(v).length > 0, "Correction needs source values") }).strict(),
    z.object({ rowNumber: z.number().int().min(2), action: z.literal("exclude"), reason: z.string().trim().min(1).max(500) }).strict(),
  ])).max(100_000).optional(),
}).strict().refine(m => m.amountColumn ? !m.debitColumn && !m.creditColumn : Boolean(m.debitColumn && m.creditColumn), "Choose either one amount column or both debit and credit columns");

export type ImportMapping = z.infer<typeof mappingSchema>;
export type AccountRoute = NonNullable<ImportMapping["accountRoutes"]>[number];
export const maskAccountNumbers = (text: string) => text.replace(/(?<![A-Z0-9])[A-Z]{2}\d{2}(?: \d{4}){3,}(?: \d{1,4})?(?!\d)|(?<![A-Z0-9])[A-Z]{2}\d{2}[A-Z0-9]{10,30}|(?<!\d)\d{9,}(?!\d)/gi, maskAccountNumber);
const FILE_WORDS = /^(?:account|statement|statements|export|transactions?|umsatz|ums(?:ae|ä)tze|umsatzliste|umsatzanzeige|kontoums(?:ae|ä)tze|kontoauszug|auszug|csv|camt|v\d|\d+)$/i;
export function friendlyAccountName(filename: string): string {
  const name = maskAccountNumbers(filename.replace(/\.(csv|xlsx)$/i, "")).split(/[\s_\-.()]+/).filter(w => w && !FILE_WORDS.test(w)).join(" ");
  return !name ? "Account" : name.startsWith("••") ? `Account ${name}` : Array.from(name).slice(0, 100).join("");
}
export function distinctRouteNames(routes: AccountRoute[]): AccountRoute[] {
  const counts = new Map<string, number>();
  for (const r of routes) counts.set(r.accountName, (counts.get(r.accountName) ?? 0) + 1);
  return routes.map(r => counts.get(r.accountName)! > 1 ? { ...r, accountName: `${r.accountName} ${r.currencyCode}` } : r);
}
export function provenNumericConvention(rows: SourceRow[], mapping: ImportMapping): ImportMapping["numericConvention"] {
  const columns = [mapping.amountColumn, mapping.debitColumn, mapping.creditColumn, mapping.balanceColumn, mapping.feeColumn].filter((c): c is string => !!c);
  const cells = rows.flatMap(row => {
    const currency = ((mapping.currencyColumn ? row[mapping.currencyColumn] : mapping.currencyCode) ?? "").trim().toUpperCase();
    return columns.flatMap(col => row[col]?.trim() ? [{ value: row[col], currency: /^[A-Z]{3}$/.test(currency) ? currency : "EUR" }] : []);
  });
  const readsAll = (conv: NonNullable<ImportMapping["numericConvention"]>) => cells.every(c => { try { parseAmountMinor(c.value, c.currency, conv); return true; } catch { return false; } });
  const valid = cells.length ? (["decimal-dot", "decimal-comma"] as const).filter(readsAll) : [];
  return valid.length === 1 ? valid[0] : undefined;
}
export function validateImportConfirmation(rows: SourceRow[], input: unknown): ImportMapping {
  const mapping = validateMapping(input, rows);
  if (!mapping.numericConvention) throw new Error("Review and select the source numeric convention before importing");
  const naive = reviewedSourceRows(rows, mapping).some(row => row && NAIVE_TIMESTAMP.test(row[mapping.dateColumn]?.trim() ?? ""));
  if (naive && (!mapping.timestampTimezone || !mapping.timestampTimezoneConfirmed)) throw new Error("Review and confirm the source timestamp timezone before importing");
  mapRows(rows, mapping);
  return { ...mapping, parserVersion: "numeric-convention-v2", rowContractVersion: "normalized-row-v1" };
}
export const ZONE_OF_IMPORTS_SAVED_WITHOUT_ONE = "Europe/Berlin", NO_TRANSACTIONS = "There are no transactions in this file";
export function proposeStatementTimezones(rows: SourceRow[], mapping: ImportMapping, workspaceTimezone: string): ImportMapping {
  const naive = rows.some(row => NAIVE_TIMESTAMP.test(row[mapping.dateColumn]?.trim() ?? ""));
  return { ...mapping, calendarTimezone: workspaceTimezone, ...(naive ? { timestampTimezone: mapping.timestampTimezone ?? workspaceTimezone, timestampTimezoneConfirmed: mapping.timestampTimezoneConfirmed ?? false } : {}) };
}

export function parseCsv(text: string): SourceRow[] {
  assertStorageCompatible(text);
  const result = Papa.parse<SourceRow>(text.replace(/^\uFEFF/, ""), { header: true, skipEmptyLines: "greedy" });
  const repeated = Object.entries(result.meta.renamedHeaders ?? {});
  if (new Set(result.meta.fields).size !== result.meta.fields?.length || repeated.some(([copy, orig]) => result.data.some(row => row[copy] !== row[orig]))) throw new Error("Duplicate CSV headers");
  const headers = (result.meta.fields ?? []).filter(h => !repeated.some(([copy]) => copy === h));
  if (headers.some(h => h.startsWith("__moneo_csv_") || h === "__parsed_extra")) throw new Error("Reserved CSV evidence header");
  const fatal = result.errors.find(e => e.type !== "FieldMismatch" || !["TooFewFields", "TooManyFields"].includes(e.code) || !Number.isInteger(e.row) || e.row! < 0 || e.row! >= result.data.length);
  if (fatal?.type === "Delimiter") throw new Error(NO_TRANSACTIONS);
  if (fatal) throw new Error(`CSV parse error: ${fatal.message}`);
  const issues = new Map(result.errors.map(e => [e.row!, e.code]));
  return result.data.map((row, index) => {
    const extra = (row as unknown as { __parsed_extra?: string[] }).__parsed_extra;
    return { ...Object.fromEntries(headers.map(h => [h, row[h] ?? ""])),
      ...(issues.has(index) ? { [csvIssueColumn]: issues.get(index)!, __moneo_csv_field_count: String(headers.filter(h => Object.hasOwn(row, h)).length + (extra?.length ?? 0)) } : {}),
      ...(extra?.length ? { [csvExtraColumn]: JSON.stringify(extra) } : {}) };
  });
}

function cellText(cell: ExcelJS.Cell, preserveTime = false): string {
  const raw = cell.value, value = raw && typeof raw === "object" && "result" in raw ? raw.result : raw;
  if (value == null) return "";
  if (value instanceof Date) {
    const iso = value.toISOString(), format = (cell.numFmt ?? "").replace(/"[^"]*"|\\.|\[[^\]]*\]/g, "");
    const hasTime = /h|s|AM\/PM/i.test(format) || value.getUTCHours() !== 0 || value.getUTCMinutes() !== 0 || value.getUTCSeconds() !== 0 || value.getUTCMilliseconds() !== 0;
    return preserveTime && hasTime ? iso.replace(/Z$/, "").replace(/\.000$/, "") : iso.slice(0, 10);
  }
  if (typeof value === "object" && "result" in value) return String(value.result ?? "");
  return typeof value === "object" ? cell.text : String(value);
}

function workbookRows(workbook: ExcelJS.Workbook, input?: WorkbookScope, legacy = false): SourceRow[] {
  if (!workbook.worksheets.length) throw new Error("Workbook has no sheets");
  if (!input && !legacy && workbook.worksheets.length !== 1) throw new Error("Select the included worksheets and table scope before importing");
  const scope = input ? workbookScopeSchema.parse(input) : { version: "xlsx-scope-v1", tables: [{ sheetId: workbook.worksheets[0].id, headerRow: 1, endRow: workbook.worksheets[0].rowCount }] };
  const selected = scope.tables.map(table => {
    const sheet = workbook.getWorksheet(table.sheetId);
    if (!sheet || table.endRow > sheet.rowCount || !sheet.rowCount) throw new Error("Selected worksheet table is unavailable or empty");
    return { ...table, sheet, sheetIndex: workbook.worksheets.indexOf(sheet) };
  }).sort((a, b) => a.sheetIndex - b.sheetIndex || a.headerRow - b.headerRow);
  const rows: SourceRow[] = [];
  let previous: typeof selected[number] | undefined, sharedHeaders: string[] | undefined;
  for (const table of selected) {
    if (previous?.sheet.id === table.sheet.id && table.headerRow <= previous.endRow) throw new Error("Selected workbook tables overlap");
    previous = table;
    const header = table.sheet.getRow(table.headerRow);
    const headers = Array.from({ length: legacy ? table.sheet.columnCount : header.cellCount }, (_, i) => cellText(header.getCell(i + 1)).trim());
    if (!headers.length || headers.some(v => !v || (!legacy && v.startsWith("__moneo_csv_"))) || new Set(headers).size !== headers.length) throw new Error("Missing, duplicate or reserved XLSX headers");
    if (sharedHeaders && JSON.stringify(headers) !== JSON.stringify(sharedHeaders)) throw new Error("Select tables with matching headers; inspect differently structured tables separately");
    sharedHeaders = headers;
    for (let rowNumber = table.headerRow + 1; rowNumber <= table.endRow; rowNumber++) {
      const row = table.sheet.getRow(rowNumber);
      if (!row.hasValues) continue;
      const values: SourceRow = Object.fromEntries(headers.map((name, i) => [name, cellText(row.getCell(i + 1), !!input)]));
      if (input && row.cellCount > headers.length) {
        const extra = Array.from({ length: row.cellCount - headers.length }, (_, i) => { const c = row.getCell(headers.length + i + 1); return { columnNumber: headers.length + i + 1, type: c.type, value: c.value, numberFormat: c.numFmt }; });
        if (extra.some(c => c.value !== null && c.value !== "")) { values[csvIssueColumn] = "TooManyFields"; values[csvExtraColumn] = JSON.stringify(extra); }
      }
      if (input) values.__moneo_csv_xlsx_source = JSON.stringify({ version: "xlsx-scope-v1", sheetId: table.sheet.id, sheetName: table.sheet.name, sheetState: table.sheet.state, headerRow: table.headerRow, rowNumber,
        cells: Object.fromEntries(headers.map((name, i) => { const c = row.getCell(i + 1); return [name, { type: c.type, value: c.value, numberFormat: c.numFmt }]; })) });
      rows.push(values);
    }
  }
  assertStorageCompatible(rows);
  return rows;
}

async function loadWorkbook(file: ArrayBuffer) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(file).catch(() => { throw new Error("This is not an Excel file. Export it from your bank again as CSV or Excel"); });
  return workbook;
}
export async function inspectExcel(file: ArrayBuffer, scope?: WorkbookScope) {
  const workbook = await loadWorkbook(file);
  const inventory = workbook.worksheets.map(sheet => ({ sheetId: sheet.id, name: sheet.name, state: sheet.state, rowCount: sheet.rowCount, columnCount: sheet.columnCount,
    preview: [...new Set([...Array.from({ length: Math.min(sheet.rowCount, 20) }, (_, i) => i + 1), ...Array.from({ length: Math.min(sheet.rowCount, 5) }, (_, i) => sheet.rowCount - i).reverse()])]
      .map(rowNumber => ({ rowNumber, values: Array.from({ length: Math.min(sheet.columnCount, 50) }, (_, c) => cellText(sheet.getRow(rowNumber).getCell(c + 1), true)) })) }));
  return { inventory, rows: scope ? workbookRows(workbook, scope) : null };
}
export const parseLegacyExcel = async (file: ArrayBuffer) => workbookRows(await loadWorkbook(file), undefined, true);
export const parseExcel = async (file: ArrayBuffer, scope?: WorkbookScope) => workbookRows(await loadWorkbook(file), scope);

export function validateMapping(input: unknown, rows: SourceRow[]): ImportMapping {
  const mapping = mappingSchema.parse(input);
  assertStorageCompatible(rows); assertStorageCompatible(mapping);
  if (!rows.length) throw new Error(NO_TRANSACTIONS);
  const headers = Object.keys(rows[0]).filter(h => !h.startsWith("__moneo_csv_")), decisions = new Set<number>();
  for (const decision of mapping.rowDecisions ?? []) {
    if (decision.rowNumber > rows.length + 1 || decisions.has(decision.rowNumber)) throw new Error("Invalid or duplicate source row decision");
    decisions.add(decision.rowNumber);
    if (decision.action === "correct" && Object.keys(decision.values).some(k => !Object.hasOwn(rows[decision.rowNumber - 2], k))) throw new Error("Correction contains an unknown source column");
  }
  for (const [k, v] of Object.entries(mapping)) if (k.endsWith("Column") && typeof v === "string" && !headers.includes(v)) throw new Error(`Unknown column: ${v}`);
  for (const [name, col] of [["product", mapping.productColumn], ["account", mapping.accountColumn]]) {
    const detected = headers.find(h => h.trim().toLowerCase() === name);
    if (detected && !col) throw new Error(`Review account routing: map ${detected}`);
  }
  const detectedStatus = headers.find(h => /^(status|state)$/i.test(h.trim()));
  if (detectedStatus && !mapping.statusColumn) throw new Error(`Review source status: map ${detectedStatus}`);
  return mapping;
}
export function validateAiMapping(input: unknown, rows: SourceRow[], workspaceCurrency: string): ImportMapping {
  const mapping = { ...mappingSchema.parse(input), numericConvention: undefined, parserVersion: undefined, rowContractVersion: undefined, rowDecisions: undefined };
  return validateMapping(proposeAccountRoutes(rows, mapping.currencyColumn ? mapping : { ...mapping, currencyCode: workspaceCurrency }), rows);
}
export function proposeAccountRoutes(rows: SourceRow[], input: unknown): ImportMapping {
  const mapping = mappingSchema.parse(input), headers = Object.keys(rows[0] ?? {});
  const accountColumn = mapping.accountColumn ?? headers.find(h => h.trim().toLowerCase() === "account");
  const productColumn = mapping.productColumn ?? headers.find(h => h.trim().toLowerCase() === "product");
  const statusColumn = mapping.statusColumn ?? headers.find(h => /^(status|state)$/i.test(h.trim()));
  if (mapping.accountRoutes) return { ...mapping, accountColumn, productColumn, statusColumn };
  if (!accountColumn && !productColumn) {
    const col = mapping.currencyColumn, currencies = col ? [...new Set(rows.map(r => (r[col] ?? "").trim().toUpperCase()).filter(v => /^[A-Z]{3}$/.test(v)))] : [];
    return { ...mapping, statusColumn, currencyCode: currencies.length && !currencies.includes(mapping.currencyCode) ? currencies[0] ?? mapping.currencyCode : mapping.currencyCode,
      ...(currencies.length > 1 ? { accountRoutes: distinctRouteNames(currencies.map(c => ({ currencyCode: c, accountName: Array.from(mapping.accountName).slice(0, 96).join("") }))) } : {}) };
  }
  const routes = new Map<string, AccountRoute>();
  for (const row of rows) {
    const accountValue = accountColumn ? row[accountColumn]?.trim() : undefined, productValue = productColumn ? row[productColumn]?.trim() : undefined;
    const cc = (mapping.currencyColumn ? row[mapping.currencyColumn] : mapping.currencyCode)?.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(cc ?? "")) continue;
    routes.set(JSON.stringify([accountValue, productValue, cc]), { accountValue, productValue, currencyCode: cc,
      accountName: Array.from([mapping.accountName.replace(/ ••\S+$/, ""), accountValue && maskAccountNumber(accountValue), productValue].filter(Boolean).join(" ")).slice(0, 96).join("") });
  }
  return mappingSchema.parse({ ...mapping, accountColumn, productColumn, statusColumn, accountRoutes: distinctRouteNames([...routes.values()]) });
}

function databaseMinor(amount: bigint): bigint {
  if (amount > 9223372036854775807n || amount < -9223372036854775808n) throw new Error("Amount exceeds database range");
  return amount;
}
export function parseAmountMinor(input: string, currency = "EUR", convention?: ImportMapping["numericConvention"]): bigint {
  const digits = minorDigits(currency);
  let value = input.trim().replace(/\s/g, "").replace(/[€$£]/g, "");
  if (!/^(?:\(\d[\d.,]*\)|[-+]?\d[\d.,]*|\d[\d.,]*-)$/.test(value)) throw new Error(`Invalid amount: ${input}`);
  const negative = /^\(.*\)$/.test(value) || value.startsWith("-") || value.endsWith("-");
  value = value.replace(/[()\-+]/g, "");
  const comma = value.lastIndexOf(","), dot = value.lastIndexOf(".");
  if (!convention && (comma < 0 || dot < 0) && /^\d{1,3}([.,]\d{3})+$/.test(value)) throw new Error("Review the source numeric convention: separator could represent decimals or grouping");
  const decimal = convention ? (convention === "decimal-dot" ? "." : ",") : comma > dot ? "," : ".", grouping = decimal === "." ? "," : ".";
  const parts = value.split(decimal), wholePattern = grouping === "," ? /^(\d{1,3}(,\d{3})+|\d+)$/ : /^(\d{1,3}(\.\d{3})+|\d+)$/;
  if (parts.length > 2 || !wholePattern.test(parts[0]) || (parts[1] !== undefined && (!/^\d+$/.test(parts[1]) || parts[1].length > digits))) throw new Error(`Invalid amount: ${input}`);
  const minor = BigInt(parts[0].replace(/[.,]/g, "")) * 10n ** BigInt(digits) + BigInt((parts[1] ?? "").padEnd(digits, "0").slice(0, digits) || "0");
  return databaseMinor(negative ? -minor : minor);
}
function parseDate(input: string, format: ImportMapping["dateFormat"]): string {
  const value = input.trim();
  const match = format === "iso" ? /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-]\d{2}:[0-5]\d)?)?$/.exec(value) : /^(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})$/.exec(value);
  if (!match) throw new Error(`Invalid date: ${input}`);
  const [year, month, day] = format === "iso" ? [Number(match[1]), Number(match[2]), Number(match[3])] : [Number(match[3]) + (match[3].length === 2 ? 2000 : 0), Number(match[format === "dmy" ? 2 : 1]), Number(match[format === "dmy" ? 1 : 2])];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) throw new Error(`Invalid date: ${input}`);
  return date.toISOString().slice(0, 10);
}
function parseTimestamp(value: string, timeZone?: string): string | undefined {
  const match = /^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(Z|[+-]\d{2}:\d{2})?$/.exec(value.trim());
  if (!match) return undefined;
  if (match[7]) { const instant = new Date(value.trim().replace(" ", "T")); if (!Number.isFinite(instant.getTime())) throw new Error("Invalid timestamp offset"); return instant.toISOString(); }
  return timeZone ? reviewedLocalTimestamp(value, timeZone) : undefined;
}

export type MappedRow = {
  accountName: string; rowNumber: number; postedOn: string; postedAt?: string; calendarTimezone?: string; description: string;
  amountMinor: bigint; currencyCode: string; status: "posted" | "pending"; kind: "ordinary" | "refund"; reviewReasons: string[];
  sourceType?: string; feeMinor?: bigint; feeEvidence?: { treatment: "included" | "additional" | "unknown"; deltaMinor?: bigint; previousRowNumber?: number };
  sourceRow: SourceRow; merchant?: string; category?: string; externalId?: string; balanceMinor?: bigint;
};
export function parseTransactionStatus(input: string | undefined): "posted" | "pending" {
  const value = input?.trim().toLowerCase() ?? "";
  if (!value || ["posted", "completed", "booked", "gebucht", "umsatz gebucht"].includes(value)) return "posted";
  if (["pending", "vorgemerkt", "umsatz vorgemerkt"].includes(value)) return "pending";
  throw new Error(`Invalid status: ${input}`);
}
const MERCHANT_CANONICALS: Record<string, string> = { amazon: "Amazon", amzn: "Amazon", spotify: "Spotify", netflix: "Netflix", uber: "Uber", ikea: "IKEA" };
const canonicalizeFragment = (lower: string) => Object.entries(MERCHANT_CANONICALS).find(([k]) => new RegExp(`\\b${k}\\b`).test(lower))?.[1] ?? null;
export function resolveMerchantName(explicit: string | undefined, description: string): string | null {
  const cleaned = explicit?.trim().replace(/\s+/g, " ");
  if (cleaned) {
    const display = properName(Array.from(cleaned).slice(0, 100).join("")), lower = display.toLowerCase();
    return MERCHANT_CANONICALS[lower] ?? canonicalizeFragment(lower) ?? display;
  }
  return canonicalizeFragment(description.toLowerCase());
}
export const normalizeCategoryName = (input: string | undefined) => { const t = input?.trim(); return t && Array.from(t).length <= 100 ? t : null; };
export function mapRows(rows: SourceRow[], input: unknown): MappedRow[] {
  const result = inspectRows(rows, input);
  if (result.unresolvedRows.length) throw new Error(result.unresolvedRows[0].message);
  return result.mapped;
}
export function mapImportReviewRow(sourceRow: SourceRow, rowNumber: number, input: unknown): MappedRow {
  if (!Number.isInteger(rowNumber) || rowNumber < 2) throw new Error("Invalid original source row index");
  const mapping = mappingSchema.parse(input), decision = mapping.rowDecisions?.find(i => i.rowNumber === rowNumber);
  if (decision?.action === "exclude") throw new Error("Excluded source observation cannot be accepted");
  return { ...mapRows([sourceRow], { ...mapping, rowDecisions: decision ? [{ ...decision, rowNumber: 2 }] : undefined })[0], rowNumber };
}
function reviewedSourceRows(rows: SourceRow[], mapping: ImportMapping): (SourceRow | null)[] {
  const decisions = new Map((mapping.rowDecisions ?? []).map(d => [d.rowNumber, d]));
  return rows.map((row, i) => { const d = decisions.get(i + 2); return d?.action === "exclude" ? null : d?.action === "correct" ? { ...row, ...d.values } : row; });
}

export function inspectRows(rows: SourceRow[], input: unknown) {
  const mapping = validateMapping(input, rows), decisions = new Map((mapping.rowDecisions ?? []).map(d => [d.rowNumber, d]));
  const excludedRows: { rowNumber: number; sourceRow: SourceRow; reason: string }[] = [];
  const unresolvedRows: { rowNumber: number; sourceRow: SourceRow; reason: "invalid_row"; message: string }[] = [];
  const mapped: MappedRow[] = reviewedSourceRows(rows, mapping).flatMap((sourceRow, index): MappedRow[] => {
    const rowNumber = index + 2, decision = decisions.get(rowNumber);
    if (!sourceRow) { if (decision?.action === "exclude") excludedRows.push({ rowNumber, sourceRow: rows[index], reason: decision.reason }); return []; }
    try {
      const header = (name: string) => Object.keys(sourceRow).find(k => k.trim().toLowerCase() === name);
      const typeColumn = mapping.paymentTextColumn ?? mapping.typeColumn ?? header("type"), feeColumn = mapping.feeColumn ?? header("fee");
      const evidence = mapping.workbookScope && rows[index].__moneo_csv_xlsx_source ? JSON.parse(rows[index].__moneo_csv_xlsx_source) as { cells: Record<string, { value: unknown }> } : undefined;
      const numericCell = (col: string) => {
        if (decision?.action === "correct" && Object.hasOwn(decision.values, col)) return undefined;
        const orig = evidence?.cells[col]?.value, val = orig && typeof orig === "object" && "result" in orig ? orig.result : orig;
        return typeof val === "number" ? val : undefined;
      };
      if (rows[index][csvIssueColumn]) {
        if (decision?.action !== "correct") throw new Error(`Source field mismatch (${rows[index][csvIssueColumn]}): explicitly review mapped cells or exclude this observation`);
        const cols = Object.entries(mapping).filter(([k, v]) => k.endsWith("Column") && typeof v === "string").map(([, v]) => v as string);
        for (const name of ["type", "fee"]) { const c = Object.keys(rows[index]).find(k => k.trim().toLowerCase() === name); if (c) cols.push(c); }
        if (cols.some(c => !Object.hasOwn(decision.values, c))) throw new Error("Source field mismatch: review all mapped cells before accepting the corrected interpretation");
      }
      if (evidence) for (const col of [mapping.amountColumn, mapping.debitColumn, mapping.creditColumn, mapping.balanceColumn, feeColumn].filter((n): n is string => Boolean(n))) {
        const val = numericCell(col);
        if (val !== undefined && (!Number.isFinite(val) || Math.abs(val) > Number.MAX_SAFE_INTEGER || String(val).split(/e/i)[0].replace(/[-.]/g, "").replace(/^0+/, "").length > 15))
          throw new Error(`Unsafe XLSX numeric precision in ${col}: review an exact source string or explicitly correct/exclude the observation`);
      }
      const cell = (col: string | undefined) => (col ? sourceRow[col]?.trim() : undefined) || undefined;
      const description = cell(mapping.descriptionColumn) ?? cell(mapping.merchantColumn) ?? cell(mapping.payerColumn) ?? cell(mapping.paymentTextColumn);
      if (!description) throw new Error("Missing description");
      if (Array.from(description).length > 500) throw new Error("Description exceeds 500 characters");
      if (new TextEncoder().encode(JSON.stringify({ originalRow: rows[index], externalId: mapping.externalIdColumn ? sourceRow[mapping.externalIdColumn] : null })).byteLength + 2 * Object.keys(rows[index]).length > 10_000_000)
        throw new Error("Source evidence exceeds the import record limit; review an explicit exclusion");
      const cc = (mapping.currencyColumn ? sourceRow[mapping.currencyColumn] : mapping.currencyCode).trim().toUpperCase();
      if (!/^[A-Z]{3}$/.test(cc)) throw new Error("Invalid currency");
      const accountValue = mapping.accountColumn ? sourceRow[mapping.accountColumn]?.trim() : undefined, productValue = mapping.productColumn ? sourceRow[mapping.productColumn]?.trim() : undefined;
      const routes = mapping.accountRoutes?.filter(r => r.currencyCode === cc && r.accountValue === accountValue && r.productValue === productValue);
      if ((mapping.accountColumn || mapping.productColumn || mapping.accountRoutes) && routes?.length !== 1) throw new Error("Review account routing: each account/product/currency requires exactly one route");
      const accountName = routes?.[0]?.accountName ?? mapping.accountName;
      const money = (col: string) => parseAmountMinor(sourceRow[col] ?? "", cc, numericCell(col) === undefined ? mapping.numericConvention : "decimal-dot");
      let amountMinor: bigint;
      if (mapping.amountColumn) { amountMinor = money(mapping.amountColumn); if (mapping.amountSign === "outflow-positive") amountMinor = -amountMinor; }
      else {
        const debit = sourceRow[mapping.debitColumn!] ?? "", credit = sourceRow[mapping.creditColumn!] ?? "";
        if (Boolean(debit.trim()) === Boolean(credit.trim())) throw new Error("Expected exactly one debit or credit value");
        amountMinor = credit.trim() ? money(mapping.creditColumn!) : (mapping.debitsNegative ? 1n : -1n) * money(mapping.debitColumn!);
        if ((credit.trim() && amountMinor < 0n) || (debit.trim() && amountMinor > 0n)) throw new Error("Debit and credit values must be positive");
        if (amountMinor === 0n) throw new Error("Zero debit or credit");
      }
      databaseMinor(amountMinor);
      const sourceType = typeColumn ? sourceRow[typeColumn]?.trim() : undefined, type = sourceType?.toLowerCase(), reviewReasons: string[] = [];
      let kind: MappedRow["kind"] = "ordinary";
      if (type === "card refund") { if (amountMinor > 0n) kind = "refund"; else reviewReasons.push("refund_sign"); }
      else if (!mapping.paymentTextColumn) {
        if (type === "transfer" || type === "transfer (realtime)") reviewReasons.push("source_transfer");
        else if (type === "exchange") reviewReasons.push("source_exchange");
        else if (type && type !== "card payment" && !(type === "debit" && amountMinor < 0n)) reviewReasons.push("source_type");
      }
      let feeMinor: bigint | undefined;
      if (feeColumn && sourceRow[feeColumn]?.trim()) {
        try { feeMinor = money(feeColumn); } catch (e) { if (e instanceof Error && e.message.includes("numeric convention")) throw e; reviewReasons.push("fee_semantics"); }
      }
      if (feeMinor !== undefined && feeMinor !== 0n) reviewReasons.push("fee_semantics");
      const counterparty = (amountMinor > 0n ? cell(mapping.payerColumn) : undefined) ?? cell(mapping.merchantColumn);
      const sourceDate = sourceRow[mapping.dateColumn] ?? "", postedDate = parseDate(sourceDate, mapping.dateFormat);
      const postedAt = mapping.dateFormat === "iso" ? parseTimestamp(sourceDate, mapping.timestampTimezone) : undefined;
      return [{
        rowNumber, accountName, postedOn: postedAt ? calendarDate(postedAt, mapping.calendarTimezone ?? ZONE_OF_IMPORTS_SAVED_WITHOUT_ONE) : postedDate,
        ...(postedAt ? { postedAt } : {}), ...(mapping.calendarTimezone ? { calendarTimezone: mapping.calendarTimezone } : {}),
        description, amountMinor, currencyCode: cc, status: mapping.statusColumn ? parseTransactionStatus(sourceRow[mapping.statusColumn]) : "posted", kind, reviewReasons,
        ...(sourceType ? { sourceType } : {}), ...(feeMinor !== undefined ? { feeMinor } : {}), sourceRow: rows[index],
        ...(counterparty ? { merchant: counterparty } : {}), ...(cell(mapping.categoryColumn) ? { category: cell(mapping.categoryColumn) } : {}),
        ...(cell(mapping.externalIdColumn) ? { externalId: cell(mapping.externalIdColumn) } : {}),
        ...(mapping.balanceColumn && sourceRow[mapping.balanceColumn]?.trim() ? { balanceMinor: money(mapping.balanceColumn) } : {}),
      }];
    } catch (error) {
      unresolvedRows.push({ rowNumber, sourceRow: rows[index], reason: "invalid_row", message: `Row ${rowNumber}: ${error instanceof Error ? error.message : String(error)}` });
      return [];
    }
  });
  const groups = new Map<string, MappedRow[]>();
  for (const row of mapped) {
    const key = JSON.stringify([row.accountName, row.currencyCode]);
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(row);
    if (row.feeMinor !== undefined && row.feeMinor !== 0n) row.feeEvidence = { treatment: "unknown" };
  }
  if (!unresolvedRows.length && !excludedRows.length) for (const group of groups.values()) {
    if (group.some(row => !row.postedAt)) continue;
    group.sort((a, b) => a.postedAt!.localeCompare(b.postedAt!));
    for (let i = 1; i < group.length; i++) {
      const row = group[i], prev = group[i - 1], next = group[i + 1];
      if (!row.feeEvidence || row.status !== "posted" || prev.status !== "posted" || row.balanceMinor === undefined || prev.balanceMinor === undefined || row.postedAt === prev.postedAt || row.postedAt === next?.postedAt) continue;
      const deltaMinor = row.balanceMinor - prev.balanceMinor, fee = absMinor(row.feeMinor!);
      row.feeEvidence = { treatment: deltaMinor === row.amountMinor ? "included" : deltaMinor === row.amountMinor - fee ? "additional" : "unknown", deltaMinor, previousRowNumber: prev.rowNumber };
    }
  }
  return { mapped, unresolvedRows, excludedRows, correctedRows: mapped.filter(r => decisions.get(r.rowNumber)?.action === "correct").length };
}

export function previewImport(rows: SourceRow[], input: unknown) {
  const mapping = validateMapping(input, rows), { mapped, unresolvedRows, excludedRows, correctedRows } = inspectRows(rows, mapping);
  const dates = mapped.map(r => r.postedOn).sort();
  return {
    accountName: mapping.accountName, currencyCode: mapping.currencyCode,
    accounts: Array.from(mapped.reduce((g, r) => { const k = JSON.stringify([r.accountName, r.currencyCode]), item = g.get(k) ?? { accountName: r.accountName, currencyCode: r.currencyCode, rows: 0 }; item.rows++; return g.set(k, item); }, new Map<string, { accountName: string; currencyCode: string; rows: number }>()).values()),
    totalRows: rows.length, acceptedRows: mapped.length, unresolvedRows, excludedRows, correctedRows,
    pendingRows: mapped.filter(r => r.status === "pending").length, postedRows: mapped.filter(r => r.status === "posted").length,
    classificationReviewRows: mapped.filter(r => r.reviewReasons.length > 0).length,
    timestampReviewRequired: reviewedSourceRows(rows, mapping).some(row => row && NAIVE_TIMESTAMP.test(row[mapping.dateColumn]?.trim() ?? "")),
    dateRange: { from: dates[0], to: dates.at(-1) }, examples: mapped.slice(0, 5),
  };
}
