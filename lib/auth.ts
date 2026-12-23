import { cache } from "react";
import { isAuthRetryableFetchError, type User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase-server";
import { readSettings } from "@/lib/settings";
import { sessionClaims } from "@/lib/session-claims";
import type { Db, ReadonlyDb } from "@/lib/database";
import { ownerDb } from "@/lib/service-db";
import { logWarn } from "@/lib/log";

const CONFIRMED_MS = 60_000;
const confirmed = new Map<string, { user: User; until: number }>();

async function confirmUser(supabase: Awaited<ReturnType<typeof createClient>>, userId: string, sessionId: string | undefined) {
  const key = sessionId ? `${userId}:${sessionId}` : null;
  const known = key ? confirmed.get(key) : undefined;
  if (known && known.until > Date.now()) return known.user;
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user || user.id !== userId) {
    logWarn("server", "workspace_access_user_confirmation_failed", "[workspace-access] user-confirmation-failed", { status: error?.status ?? null });
    if (key) confirmed.delete(key);
    if (error && (isAuthRetryableFetchError(error) || (error.status ?? 0) >= 500)) throw new Error("Workspace unavailable");
    throw new Error("Unauthorized");
  }
  if (key) {
    if (confirmed.size >= 1000) confirmed.delete(confirmed.keys().next().value!);
    confirmed.set(key, { user, until: Date.now() + CONFIRMED_MS });
  }
  return user;
}

async function loadWorkspace(supabase: Db, userId: string) {
  const { data, error } = await supabase.from("workspaces").select("id, owner_id, display_currency, workspace_settings(*)").eq("owner_id", userId).maybeSingle();
  if (error || !data) {
    logWarn("server", "workspace_access_workspace_unavailable", "[workspace-access] workspace-unavailable", { queryFailed: !!error, workspaceMissing: !data });
    throw new Error("Workspace unavailable");
  }
  const { workspace_settings: stored, ...workspace } = data as typeof data & { workspace_settings: unknown };
  const settings = readSettings(stored);
  if (!stored) {
    const saved = await supabase.from("workspace_settings").upsert({ workspace_id: workspace.id, timezone: settings.timezone }, { onConflict: "workspace_id", ignoreDuplicates: true });
    if (saved.error) logWarn("server", "workspace_access_settings_not_saved", "[workspace-access] settings-not-saved", saved.error.code);
  }
  return { supabase, settings, workspace: { ...workspace, timezone: settings.timezone, locale: settings.locale, settings } };
}

export const workspaceOf = (ownerId: string) => loadWorkspace(ownerDb(ownerId), ownerId);

export const requireWorkspace = cache(async () => {
  const supabase = await createClient();
  const { claims, error: claimsError } = await sessionClaims(supabase.auth);
  const userId = claims?.sub;
  if (!userId) {
    logWarn("server", "workspace_access_claims_unavailable", "[workspace-access] claims-unavailable", { status: claimsError?.status ?? null });
    throw new Error("Unauthorized");
  }
  const [user, loaded] = await Promise.all([confirmUser(supabase, userId, claims.session_id), loadWorkspace(supabase, userId)]);
  return { ...loaded, user };
});

export type WorkspaceContext = Awaited<ReturnType<typeof loadWorkspace>>;

export type ReadonlyWorkspace = Omit<WorkspaceContext, "supabase"> & { supabase: ReadonlyDb };
