import { cache } from "react";
import { readSettings } from "@/lib/settings";
import { currentUserId } from "@/lib/service-db";
import type { Db, ReadonlyDb } from "@/lib/database";
import { ownerDb } from "@/lib/service-db";
import { logWarn } from "@/lib/log";

async function loadWorkspace(supabase: Db, userId: string) {
  const { data, error } = await supabase.from("workspaces").select("id, owner_id, display_currency, workspace_settings(*)").eq("owner_id", userId).maybeSingle();
  if (error || !data) {
    logWarn("server", "workspace_access_workspace_unavailable", "[workspace-access] workspace-unavailable", { queryFailed: !!error, workspaceMissing: !data });
    throw new Error("Workspace unavailable");
  }
  const { workspace_settings: stored, ...workspace } = data as typeof data & { workspace_settings: unknown };
  const settings = readSettings(stored);
  const aiSkipped = Boolean(stored && typeof stored === "object" && "ai_setup_skipped_at" in stored && (stored as { ai_setup_skipped_at?: unknown }).ai_setup_skipped_at);
  if (!stored) {
    const saved = await supabase.from("workspace_settings").upsert({ workspace_id: workspace.id, timezone: settings.timezone }, { onConflict: "workspace_id", ignoreDuplicates: true });
    if (saved.error) logWarn("server", "workspace_access_settings_not_saved", "[workspace-access] settings-not-saved", saved.error.code);
  }
  return { supabase, settings, aiSkipped, workspace: { ...workspace, timezone: settings.timezone, locale: settings.locale, settings } };
}

export const workspaceOf = (ownerId: string) => loadWorkspace(ownerDb(ownerId), ownerId);

export const requireWorkspace = cache(async () => {
  const userId = await currentUserId();
  if (!userId) {
    logWarn("server", "workspace_access_owner_unknown", "[workspace-access] owner-unknown");
    throw new Error("Unauthorized");
  }
  return { ...await loadWorkspace(ownerDb(userId), userId), user: { id: userId } };
});

export type WorkspaceContext = Awaited<ReturnType<typeof loadWorkspace>>;

export type ReadonlyWorkspace = Omit<WorkspaceContext, "supabase"> & { supabase: ReadonlyDb };
