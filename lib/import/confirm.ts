import { createHash } from "node:crypto";
import type { WorkspaceContext } from "@/lib/auth";
import { jsonObject, type Json } from "@/lib/database";
import { readCsv, statementIban } from "@/lib/import/bytes";
import { validateImportConfirmation, workbookScopeSchema } from "@/lib/import/csv";
import { serviceDb } from "@/lib/service-db";

export class ImportScopeConflict extends Error {
  constructor(message: string, readonly importId: string) { super(message); }
}

const suppliedScope = (mapping: unknown) => jsonObject.safeParse(mapping).data?.workbookScope;

export function readStatement(filename: string, bytes: Buffer, scope: unknown) {
  const extension = filename.toLowerCase().split(".").pop();
  if (extension !== "csv" && extension !== "xlsx") throw new Error("Only CSV and XLSX are supported");
  if (extension === "xlsx" && !scope) throw new Error("Review and confirm the workbook scope before importing");
  if (extension === "csv" && scope) throw new Error("Workbook scope is only valid for XLSX files");
  const workbookScope = extension === "xlsx" ? workbookScopeSchema.parse(scope) : undefined;
  const read = async () => workbookScope ? (await import("@/lib/import/excel")).parseExcel(new Uint8Array(bytes).buffer, workbookScope) : readCsv(bytes);
  return { extension, workbookScope, read, iban: extension === "csv" ? statementIban(filename, bytes) : null } as const;
}

export async function confirmImport({ supabase, workspace }: WorkspaceContext, filename: string, bytes: Buffer, suppliedMapping: unknown): Promise<{ importId: string; status: string }> {
  const { extension, workbookScope, read } = readStatement(filename, bytes, suppliedScope(suppliedMapping));
  const rows = await read(), mapping = { ...validateImportConfirmation(rows, suppliedMapping), completeWindow: true as const };
  const hash = createHash("sha256").update(bytes).digest("hex");
  const existing = await supabase.from("imports").select("id, status, mapping").eq("workspace_id", workspace.id).eq("file_hash", hash).neq("status", "undone").maybeSingle();
  if (existing.error) throw existing.error;
  const scopeIdentity = (value: unknown) => JSON.stringify(workbookScopeSchema.parse(value).tables.sort((a, b) => a.sheetId - b.sheetId || a.headerRow - b.headerRow));
  const differs = (previous: { mapping: Json }) => {
    const previousScope = suppliedScope(previous.mapping);
    return workbookScope && (!previousScope || scopeIdentity(previousScope) !== scopeIdentity(workbookScope));
  };
  if (existing.data && differs(existing.data)) throw new ImportScopeConflict("This file already has a different reviewed workbook scope. Review or undo that import before changing its scope.", existing.data.id);
  if (existing.data) return { importId: existing.data.id, status: existing.data.status };

  const storagePath = `${workspace.id}/${hash}.${extension}`;
  const upload = await supabase.storage.from("imports").upload(storagePath, bytes, { contentType: extension === "csv" ? "text/csv" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", upsert: false });
  if (upload.error && !/already exists|duplicate/i.test(upload.error.message)) throw upload.error;
  const inserted = await supabase.from("imports").insert({ workspace_id: workspace.id, filename, storage_path: storagePath, file_hash: hash, status: "queued", mapping, total_rows: rows.length }).select("id").single();
  if (inserted.error) {
    if (inserted.error.code !== "23505") throw inserted.error;
    const duplicate = await supabase.from("imports").select("id, status, mapping").eq("workspace_id", workspace.id).eq("file_hash", hash).neq("status", "undone").single();
    if (duplicate.error) throw duplicate.error;
    if (differs(duplicate.data)) throw new ImportScopeConflict("This file was concurrently imported with a different reviewed workbook scope.", duplicate.data.id);
    return { importId: duplicate.data.id, status: duplicate.data.status };
  }
  const importId = inserted.data.id;
  try {
    const [{ start }, { importFile }] = await Promise.all([import("workflow/api"), import("@/workflows/import-file")]);
    await start(importFile, [importId, workspace.id, rows.length, 1]);
  } catch (error) {
    const failed = await serviceDb().rpc("finish_import_run", { p_import_id: importId, p_workspace_id: workspace.id, p_run_version: 1, p_error: String(error) });
    if (failed.error) throw failed.error;
    throw error;
  }
  return { importId, status: "queued" };
}
