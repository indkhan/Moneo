import { createHash } from "node:crypto";
import type { z } from "zod";
import type { WorkspaceContext } from "@/lib/auth";
import { hasDatabase } from "@/lib/env";
import type { pendingSettlementSchema } from "@/lib/finance/pending-holds";
import { readCsv } from "@/lib/import/bytes";
import { mapRows } from "@/lib/import/csv";
import { parseExcel } from "@/lib/import/excel";
import { importRowPayload } from "@/lib/import/row";
import { serviceDb } from "@/lib/service-db";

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
