"use client";
import { useState } from "react";
import type { WorkbookScope } from "@/lib/import/csv";
import { control, fieldLabel, ghostButton, outlineButton, primaryButton, quietLink } from "@/components/form-styles";
import { Section } from "@/components/ui/page";
export type WorkbookSheet = {sheetId: number; name: string; state: string; rowCount: number; columnCount: number; preview: {rowNumber: number; values: string[]}[]};
type Table = WorkbookScope["tables"][number];

export function workbookRangeError(table: Table, tables: Table[], rowCount: number) {
  if (!Number.isInteger(table.headerRow) || !Number.isInteger(table.endRow) || table.headerRow < 1) return "Enter whole row numbers, starting at 1.";
  if (table.endRow <= table.headerRow) return "The last row must come after the header row.";
  if (table.endRow > rowCount) return `This sheet ends at row ${rowCount}.`;
  if (tables.some(other => other !== table && other.sheetId === table.sheetId && other.headerRow <= table.endRow && table.headerRow <= other.endRow)) return "This table overlaps another one on this sheet, so its rows would import twice.";
  return null;
}

export function WorkbookScopeReview({inventory, initialScope, busy, onEdit, onPreview}: {inventory: WorkbookSheet[]; initialScope?: WorkbookScope; busy: boolean; onEdit: () => void; onPreview: (scope: WorkbookScope) => void}) {
  const [tables,setTables] = useState<WorkbookScope["tables"]>(initialScope?.tables ?? []);
  function edit(value: WorkbookScope["tables"]) {setTables(value);onEdit();}
  const rowCount = (table: Table) => inventory.find(sheet => sheet.sheetId === table.sheetId)?.rowCount ?? 0;
  const invalid = tables.some(table => workbookRangeError(table, tables, rowCount(table)));
  return <Section title="Sheets to import">
    {inventory.map(sheet => {
      const included = tables.some(table => table.sheetId === sheet.sheetId);
      return <article key={sheet.sheetId} className="border-t border-border py-3 text-sm">
        <label className="flex min-h-8 items-center gap-2.5"><input type="checkbox" aria-label={`Include ${sheet.name}`} disabled={busy || sheet.rowCount < 2} checked={included} onChange={event => edit(event.target.checked ? [...tables,{sheetId:sheet.sheetId,headerRow:1,endRow:sheet.rowCount}] : tables.filter(table => table.sheetId !== sheet.sheetId))} />
          <span className="font-medium">{sheet.name}</span><span className="text-muted-foreground">{sheet.rowCount < 2 ? "Empty" : `${sheet.rowCount} rows`}{sheet.state === "visible" ? "" : ` · ${sheet.state}`}</span></label>
        {tables.map((table,index) => {
          if (table.sheetId !== sheet.sheetId) return null;
          const rangeError = workbookRangeError(table, tables, sheet.rowCount);
          return <div key={index} className="mt-2 flex flex-wrap items-end gap-3 pl-6">
            <label className={fieldLabel}>Header row<input type="number" min={1} max={sheet.rowCount} aria-label={`Header row for ${sheet.name} table ${index + 1}`} value={table.headerRow} disabled={busy} className={`${control} w-24`} onChange={event => edit(tables.map((item,i) => i === index ? {...item,headerRow:Number(event.target.value)} : item))} /></label>
            <label className={fieldLabel}>Last row<input type="number" min={table.headerRow + 1} max={sheet.rowCount} aria-label={`Last row for ${sheet.name} table ${index + 1}`} value={table.endRow} disabled={busy} className={`${control} w-24`} onChange={event => edit(tables.map((item,i) => i === index ? {...item,endRow:Number(event.target.value)} : item))} /></label>
            <button type="button" className={ghostButton} disabled={busy} onClick={() => edit(tables.filter((_,i) => i !== index))}>Remove</button>
            {rangeError && <p role="alert" className="w-full text-danger">{rangeError}</p>}
          </div>;
        })}
        <div className="mt-2 flex flex-wrap items-start gap-x-4 gap-y-2 pl-6">
          {included && <button type="button" disabled={busy} className={quietLink} aria-label={`Add another table from ${sheet.name}`} onClick={() => edit([...tables,{sheetId:sheet.sheetId,headerRow:1,endRow:sheet.rowCount}])}>Add another table</button>}
          {sheet.preview.length > 0 && <details className="min-w-0 max-w-full"><summary className={`cursor-pointer ${quietLink}`} aria-label={`Preview ${sheet.name}`}>Look inside</summary><div className="mt-2 overflow-x-auto rounded-xl bg-muted/60 p-2"><table className="text-xs tabular-nums"><tbody>{sheet.preview.map(row => <tr key={row.rowNumber}><th className="px-2 py-1 text-right font-normal text-muted-foreground">{row.rowNumber}</th>{row.values.map((value,index) => <td className="whitespace-nowrap px-2 py-1" key={index}>{value}</td>)}</tr>)}</tbody></table></div></details>}
        </div>
      </article>;
    })}
    <button type="button" className={`${initialScope ? outlineButton : primaryButton} mt-2`} disabled={busy || !tables.length || invalid} onClick={() => onPreview({version:"xlsx-scope-v1",tables})}>Preview these rows</button>
  </Section>;
}
