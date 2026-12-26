import ExcelJS from "exceljs";
import { assertStorageCompatible, csvIssueColumn, csvExtraColumn, workbookScopeSchema, type WorkbookScope, type SourceRow } from "./csv";

function cellText(cell: ExcelJS.Cell, preserveTime = false): string {
  const raw = cell.value;
  const value = raw && typeof raw === "object" && "result" in raw ? raw.result : raw;
  if (value == null) return "";
  if (value instanceof Date) {
    const iso = value.toISOString();
    const format = (cell.numFmt ?? "").replace(/"[^"]*"|\\.|\[[^\]]*\]/g, "");
    const hasTime = /h|s|AM\/PM/i.test(format) || value.getUTCHours() !== 0 || value.getUTCMinutes() !== 0 || value.getUTCSeconds() !== 0 || value.getUTCMilliseconds() !== 0;
    return preserveTime && hasTime ? iso.replace(/Z$/, "").replace(/\.000$/, "") : iso.slice(0, 10);
  }
  if (typeof value === "object" && "result" in value) return String(value.result ?? "");
  if (typeof value === "object") return cell.text;
  return String(value);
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
  let previous: typeof selected[number] | undefined;
  let sharedHeaders: string[] | undefined;
  for (const table of selected) {
    if (previous?.sheet.id === table.sheet.id && table.headerRow <= previous.endRow) throw new Error("Selected workbook tables overlap");
    previous = table;
    const header = table.sheet.getRow(table.headerRow);
    const headers = Array.from({length: legacy ? table.sheet.columnCount : header.cellCount}, (_, index) => cellText(header.getCell(index + 1)).trim());
    if (!headers.length || headers.some(value => !value || (!legacy && value.startsWith("__moneo_csv_"))) || new Set(headers).size !== headers.length) throw new Error("Missing, duplicate or reserved XLSX headers");
    if (sharedHeaders && JSON.stringify(headers) !== JSON.stringify(sharedHeaders)) throw new Error("Select tables with matching headers; inspect differently structured tables separately");
    sharedHeaders = headers;
    for (let rowNumber = table.headerRow + 1; rowNumber <= table.endRow; rowNumber++) {
      const row = table.sheet.getRow(rowNumber);
      if (!row.hasValues) continue;
      const values: SourceRow = Object.fromEntries(headers.map((name, index) => {
        return [name, cellText(row.getCell(index + 1), !!input)];
      }));
      if (input && row.cellCount > headers.length) {
        const extra = Array.from({length: row.cellCount - headers.length}, (_, index) => {
          const cell = row.getCell(headers.length + index + 1);
          return {columnNumber: headers.length + index + 1, type: cell.type, value: cell.value, numberFormat: cell.numFmt};
        });
        if (extra.some(cell => cell.value !== null && cell.value !== "")) {
          values[csvIssueColumn] = "TooManyFields";
          values[csvExtraColumn] = JSON.stringify(extra);
        }
      }
      if (input) values.__moneo_csv_xlsx_source = JSON.stringify({ version: "xlsx-scope-v1", sheetId: table.sheet.id, sheetName: table.sheet.name, sheetState: table.sheet.state, headerRow: table.headerRow, rowNumber,
        cells: Object.fromEntries(headers.map((name, index) => { const cell = row.getCell(index + 1); return [name, { type: cell.type, value: cell.value, numberFormat: cell.numFmt }]; })) });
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
    preview: [...new Set([...Array.from({length: Math.min(sheet.rowCount, 20)}, (_, index) => index + 1), ...Array.from({length: Math.min(sheet.rowCount, 5)}, (_, index) => sheet.rowCount - index).reverse()])]
      .map(rowNumber => ({rowNumber, values: Array.from({length: Math.min(sheet.columnCount, 50)}, (_, column) => cellText(sheet.getRow(rowNumber).getCell(column + 1), true)) })) }));
  return { inventory, rows: scope ? workbookRows(workbook, scope) : null };
}

export async function parseLegacyExcel(file: ArrayBuffer): Promise<SourceRow[]> {
  return workbookRows(await loadWorkbook(file), undefined, true);
}

export async function parseExcel(file: ArrayBuffer, scope?: WorkbookScope): Promise<SourceRow[]> {
  return workbookRows(await loadWorkbook(file), scope);
}
