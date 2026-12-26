import { aiConfigured } from "@/lib/ai/configured";
import type { Db } from "@/lib/database";
import { logError } from "@/lib/log";
import { serviceDb } from "@/lib/service-db";

export const PASS_DEBOUNCE_MS = 3 * 60_000;
type Trigger = "import" | "sync" | "backlog";

export async function startPass(db: Db, workspaceId: string, trigger: Trigger) {
  const arrived = trigger !== "backlog";
  for (let attempt = 0; attempt < 3; attempt++) {
    const active = await db.from("agent_runs").select("id, status").eq("workspace_id", workspaceId).in("status", ["queued", "running"]).limit(1).maybeSingle();
    if (active.error) throw new Error(active.error.message);
    if (active.data?.status === "queued") { if (trigger === "import") await dispatch(db, active.data.id, workspaceId); return active.data.id; }
    if (active.data && !arrived) return active.data.id;
    if (active.data) {
      const marked = await db.from("agent_runs").update({ rerun_trigger: trigger }).eq("id", active.data.id).eq("status", "running").select("id").maybeSingle();
      if (marked.error) throw new Error(marked.error.message);
      if (marked.data) return active.data.id;
      continue;
    }
    const inserted = await db.from("agent_runs").insert({ workspace_id: workspaceId, trigger }).select("id").single();
    if (inserted.error?.code === "23505") continue;
    if (inserted.error) throw new Error(inserted.error.message);
    await dispatch(db, inserted.data.id, workspaceId, trigger === "sync" ? new Date(Date.now() + PASS_DEBOUNCE_MS).toISOString() : undefined);
    return inserted.data.id;
  }
  throw new Error("Sorting could not start; the hourly check tries again");
}

export async function startPassAfter(db: Db, workspaceId: string, importIds: string[], trigger: Trigger) {
  const landed = await db.from("imports").select("id").eq("workspace_id", workspaceId).in("id", importIds).in("status", ["running", "completed"]).gt("new_rows", 0).limit(1);
  if (landed.error) throw new Error(landed.error.message);
  return landed.data.length ? startPass(db, workspaceId, trigger) : null;
}

async function dispatch(db: Db, runId: string, workspaceId: string, notBefore?: string) {
  try {
    const [{ start }, { helper }] = await Promise.all([import("workflow/api"), import("@/workflows/helper")]);
    await start(helper, notBefore ? [runId, workspaceId, notBefore] : [runId, workspaceId]);
  } catch (error) {
    await db.from("agent_runs").update({ status: "failed", error: String(error).slice(0, 2000), finished_at: new Date().toISOString() }).eq("id", runId).eq("workspace_id", workspaceId);
    throw error;
  }
}

export type Backlog = { unsorted: number; recentRuns: string[]; unsortedSinceLatestRun: boolean; aiArrived: boolean; retryAt: string | null; now: number };

export function backlogDue({ unsorted, recentRuns, unsortedSinceLatestRun, aiArrived, retryAt, now }: Backlog) {
  const [latest] = recentRuns;
  if (!unsorted || recentRuns.some(status => status === "queued" || status === "running")) return false;
  if (!latest) return true;
  if (retryAt) return Date.parse(retryAt) <= now;
  if (unsortedSinceLatestRun || aiArrived) return true;
  return latest === "failed" && !(recentRuns.length >= 3 && recentRuns.slice(0, 3).every(status => status === "failed"));
}

export async function startBacklogPass(db: Db, workspaceId: string, now = Date.now()) {
  const unsorted = () => db.from("transactions").select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId).eq("status", "posted").or("merchant_id.is.null,category_id.is.null");
  const [runs, backlog] = await Promise.all([db.from("agent_runs").select("status, created_at, organize_after, model_status").eq("workspace_id", workspaceId).order("created_at", { ascending: false }).limit(3), unsorted()]);
  if (runs.error) throw new Error(runs.error.message);
  if (backlog.error) throw new Error(backlog.error.message);
  const [latest] = runs.data, since = latest && backlog.count ? await unsorted().gt("created_at", latest.created_at) : null;
  if (since?.error) throw new Error(since.error.message);
  const aiArrived = !!latest && ["disabled", "unavailable"].includes(latest.model_status) && await aiConfigured();
  const due = backlogDue({ unsorted: backlog.count ?? 0, recentRuns: runs.data.map(run => run.status), unsortedSinceLatestRun: (since?.count ?? 0) > 0, aiArrived, retryAt: latest?.organize_after ?? null, now });
  return due ? startPass(db, workspaceId, "backlog") : null;
}

export async function sortWithNewAi(workspaceId: string) {
  try { await startBacklogPass(serviceDb(), workspaceId); } catch (error) { logError("ai", "sorting_did_not_start", "Sorting did not start after AI was turned on", error); }
}
