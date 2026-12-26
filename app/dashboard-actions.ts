"use server";

import { refresh, revalidatePath } from "next/cache";
import { z } from "zod";
import { requireWorkspace } from "@/lib/auth";
import { cardIdFromKey, cellsSchema, dashboardLayoutSchema, homeCustomSchema, homeLayout, widgetCellsSchema, type Cells } from "@/lib/finance/expenditure";
import type { HomeCustom } from "@/lib/home-pack";
import { safely, type SafeState } from "@/lib/safe-action";
import { logError } from "@/lib/log";

type Workspace = Awaited<ReturnType<typeof requireWorkspace>>;
type Saved = { version: number } | { error: string };
const versionSchema = z.number().int().min(0).max(2147483646);
const CHANGED = "Today changed in another tab";
type Written = { items: string[]; cells: Record<string, Cells>; custom: HomeCustom };
async function writeLayout({ supabase, workspace }: Workspace, version: number, { items, cells, custom }: Written) {
  const kept = Object.fromEntries(Object.entries(custom).filter(([key]) => items.includes(key) || cardIdFromKey(key)));
  const result = version === 0
    ? await supabase.from("dashboard_layouts").insert({ workspace_id: workspace.id, items, cells, custom: kept }).select("version").single()
    : await supabase.from("dashboard_layouts").update({ items, cells, custom: kept, version: version + 1, updated_at: new Date().toISOString() }).eq("workspace_id", workspace.id).eq("version", version).select("version").maybeSingle();
  if (result.error?.code === "23505") return null;
  if (result.error) throw new Error("Dashboard could not be saved; try again");
  return result.data ? result.data.version : null;
}
export async function saveHomeLayout(version: number, items: string[], cells: Record<string, unknown>, custom: Record<string, unknown>, added = false): Promise<Saved> {
  const context = await requireWorkspace();
  const saved = await writeLayout(context, versionSchema.parse(version), { items: dashboardLayoutSchema.parse(items), cells: widgetCellsSchema.parse(cells), custom: homeCustomSchema.parse(custom) });
  if (saved === null) return { error: CHANGED };
  if (z.boolean().parse(added)) refresh();
  return { version: saved };
}
async function loadLayout({ supabase, workspace }: Workspace) {
  const layout = await supabase.from("dashboard_layouts").select("items, cells, custom, version").eq("workspace_id", workspace.id).maybeSingle();
  if (layout.error) throw new Error("Dashboard could not be loaded; try again");
  const saved = homeLayout(layout.data);
  if (!saved) throw new Error("Dashboard preferences are invalid; try again");
  return saved;
}
export async function setWidgetCells(version: number | null, key: string, cells: Cells): Promise<Saved> {
  const expected = versionSchema.nullable().parse(version);
  const [widget] = dashboardLayoutSchema.parse([key]);
  const next = cellsSchema.parse(cells);
  const context = await requireWorkspace();
  const saved = await loadLayout(context);
  if (expected !== null && saved.version !== expected) return { error: CHANGED };
  let written = saved.version;
  if (widget && saved.items.includes(widget)) {
    const result = await writeLayout(context, saved.version, { ...saved, cells: { ...saved.cells, [widget]: next } });
    if (result === null) return { error: CHANGED };
    written = result;
  }
  return { version: written };
}
async function cardArtifact({ supabase, workspace }: Workspace, cardId: string) {
  const { data, error } = await supabase.from("artifact_cards").select("artifact_id").eq("workspace_id", workspace.id).eq("id", cardId).maybeSingle();
  if (error || !data) throw new Error("That card is not available");
  return data.artifact_id;
}
const homeError = (error: { code: string; message: string }, fallback: string) => new Error(["PT409", "P0002"].includes(error.code) ? error.message : fallback);
async function publishCard(id: string, version: number, shown: number | null) {
  const cardId = z.uuid().parse(id);
  const target = z.number().int().min(1).parse(version);
  const previous = z.number().int().min(1).nullable().parse(shown);
  const context = await requireWorkspace();
  const { supabase, workspace } = context;
  const artifactId = await cardArtifact(context, cardId);
  const created = await supabase.from("dashboard_layouts").upsert({ workspace_id: workspace.id, items: [] }, { onConflict: "workspace_id", ignoreDuplicates: true });
  if (created.error) throw new Error("Card could not be published; try again");
  const { error } = await supabase.rpc("publish_home_card", { p_card_id: cardId, p_target_version: target, ...previous !== null && { p_expected_published: previous } });
  if (error) throw homeError(error, "Card could not be published; try again");
  revalidatePath("/");
  revalidatePath(`/ai/library/${artifactId}`);
}
async function unpublishCard(id: string) {
  const cardId = z.uuid().parse(id);
  const context = await requireWorkspace();
  const artifactId = await cardArtifact(context, cardId);
  const { error } = await context.supabase.rpc("unpublish_home_card", { p_card_id: cardId });
  if (error) throw homeError(error, "Card could not be removed from Today; try again");
  revalidatePath("/");
  revalidatePath(`/ai/library/${artifactId}`);
}
export async function publishCardSafely(_state: SafeState, form: FormData) {
  return safely(form, data => { const shown = String(data.get("shown") ?? ""); return publishCard(String(data.get("id")), Number(data.get("version")), shown ? Number(shown) : null); });
}
export async function unpublishCardSafely(_state: SafeState, form: FormData) {
  return safely(form, data => unpublishCard(String(data.get("id"))));
}

export async function skipAiSetup(): Promise<{ error?: string }> {
  const { supabase, workspace } = await requireWorkspace();
  const { error } = await supabase.from("workspace_settings").update({ ai_setup_skipped_at: new Date().toISOString() }).eq("workspace_id", workspace.id);
  if (error) {
    logError("server", "skipaisetup_failed", "skipAiSetup failed", { code: error.code });
    return { error: "Could not save. Try again." };
  }
  revalidatePath("/");
  return {};
}
