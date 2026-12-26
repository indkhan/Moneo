import type { WorkspaceContext } from "@/lib/auth";
import { serviceDb } from "@/lib/service-db";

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
