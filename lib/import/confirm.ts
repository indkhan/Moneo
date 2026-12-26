import { createHash } from "node:crypto";
import type { WorkspaceContext } from "@/lib/auth";
import { jsonObject, type Json } from "@/lib/database";
import { readCsv, statementIban, importRowPayload } from "./propose";
import { validateImportConfirmation, workbookScopeSchema, mapRows } from "./csv";
import { serviceDb } from "@/lib/service-db";
import type { z } from "zod";
import { hasDatabase } from "@/lib/env";
import type { pendingSettlementSchema } from "@/lib/finance/balances";
import { parseExcel } from "./excel";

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

export async function controlImport({ supabase, workspace }: Pick<WorkspaceContext, "supabase"> & { workspace: { id: string } }, importId: string, action: "cancel" | "resume", requestId: string) {
  const result = await supabase.rpc("control_import", { p_import_id: importId, p_action: action, p_request_id: requestId });
  if (result.error) return { error: result.error.message, code: result.error.code === "P0002" ? 404 : 400 };
  if (action === "resume" && result.data.started) {
    try {
      const [{ start }, { importFile }] = await Promise.all([import("workflow/api"), import("@/workflows/import-file")]);
      await start(importFile, [importId, workspace.id, result.data.totalRows, result.data.runVersion]);
    } catch (error) {
      const failed = await serviceDb().rpc("finish_import_run", { p_import_id: importId, p_workspace_id: workspace.id, p_run_version: result.data.runVersion, p_error: String(error) });
      if (failed.error) return { error: "Could not persist import launch failure", code: 500 };
      return { error: "Could not resume import", code: 503, importStatus: failed.data };
    }
  }
  return result.data;
}

export type RowDecision = { sourceId: string; action: "accept" | "reject"; expectedRouteId?: string | null; accountId?: string; expectedAccountVersion?: number; settlement?: z.infer<typeof pendingSettlementSchema> };
export type ReviewRow = { id: string; row_number: number; status: string; normalized_row: unknown };
export async function decideImportRow({ supabase, workspace }: WorkspaceContext, importId: string, source: ReviewRow, { sourceId, action, expectedRouteId, accountId, expectedAccountVersion, settlement }: RowDecision) {
  if (action === "accept" && source.status === "review" && !source.normalized_row) {
    const { data: imported, error: importError } = await supabase.from("imports")
      .select("mapping, route_accounts, storage_path, file_hash").eq("id", importId).eq("workspace_id", workspace.id).single();
    if (importError) throw importError;
    if (!hasDatabase()) throw new Error("Import service is not configured");
    if (!imported.storage_path.startsWith(`${workspace.id}/`)) throw new Error("Import file is outside the workspace");
    const service = serviceDb();
    const file = await service.storage.from("imports").download(imported.storage_path);
    if (file.error) throw file.error;
    if (!file.data || file.data.size > 10_000_000) throw new Error("Stored import file unavailable");
    const bytes = await file.data.arrayBuffer();
    if (createHash("sha256").update(new Uint8Array(bytes)).digest("hex") !== imported.file_hash) throw new Error("Stored import file differs from the reviewed original");
    const rows = imported.storage_path.endsWith(".csv") ? readCsv(new Uint8Array(bytes)) : await parseExcel(bytes);
    const mapped = mapRows(rows, imported.mapping).find(row => row.rowNumber === source.row_number);
    if (!mapped) throw new Error("Excluded source observation cannot be accepted");
    const prepared = await service.rpc("prepare_import_review", { p_source_id: sourceId, p_workspace_id: workspace.id,
      p_mapping: imported.mapping, p_routes: imported.route_accounts, p_row: { ...importRowPayload(workspace.id, importId, mapped), sourceId } });
    if (prepared.error) throw prepared.error;
  }
  const target = { p_source_id: sourceId, p_expected_route_id: expectedRouteId ?? null, p_account_id: accountId ?? null, p_expected_account_version: expectedAccountVersion ?? null };
  return settlement ? supabase.rpc("settle_import_review", { ...target, p_pending_id: settlement.pendingId, p_pending_version: settlement.pendingVersion, p_expected_released_minor: settlement.expectedReleasedMinor,
    p_released_minor: settlement.releasedMinor, p_note: settlement.note, p_request_id: settlement.requestId }) : supabase.rpc("resolve_normalized_import_review", { ...target, p_action: action });
}

export async function undoImport({ supabase, workspace }: WorkspaceContext, importId: string, expected: { transactions: number; balances: number }) {
  const { data, error } = await supabase.rpc("undo_import", { p_import_id: importId, p_expected_transactions: expected.transactions, p_expected_balances: expected.balances });
  if (error) throw new Error(error.message);
  if (!hasDatabase()) return data;
  const imported = await supabase.from("imports").select("route_accounts").eq("id", importId).eq("workspace_id", workspace.id).maybeSingle();
  const accountIds = Object.values(jsonObject.safeParse(imported.data?.route_accounts).data ?? {}).map(String);
  if (accountIds.length) await serviceDb().from("bank_connection_accounts").update({ last_booked_on: null }).eq("workspace_id", workspace.id).in("account_id", accountIds);
  return data;
}
