"use server";

import { refresh, revalidatePath } from "next/cache";
import { z } from "zod";
import { requireWorkspace } from "@/lib/auth";
import { cardIdFromKey, cardWidgetKey, cellsLetter, cellsSchema, dashboardLayoutSchema, defaultHomeItems, homeLayout, LEGACY_CARD_ROWS, letterCells, widgetCellsSchema, type Cells } from "@/lib/finance/dashboard";
import { safely, type SafeState } from "@/lib/safe-action";

type Workspace = Awaited<ReturnType<typeof requireWorkspace>>;
type Saved = { version: number } | { error: string };
const versionSchema = z.number().int().min(0).max(2147483646);
const CHANGED = "Home changed in another tab";

async function writeLayout({ supabase, workspace }: Workspace, version: number, items: string[], cells: Record<string, Cells>) {
  const result = version === 0
    ? await supabase.from("dashboard_layouts").insert({ workspace_id: workspace.id, items, cells, sizes: {} }).select("version").single()
    : await supabase.from("dashboard_layouts").update({ items, cells, sizes: {}, version: version + 1, updated_at: new Date().toISOString() }).eq("workspace_id", workspace.id).eq("version", version).select("version").maybeSingle();
  if (result.error?.code === "23505") return null;
  if (result.error) throw new Error("Dashboard could not be saved; try again");
  return result.data ? result.data.version : null;
}

export async function saveHomeLayout(version: number, items: string[], cells: Record<string, unknown>, added = false): Promise<Saved> {
  const context = await requireWorkspace();
  const saved = await writeLayout(context, versionSchema.parse(version), dashboardLayoutSchema.parse(items), widgetCellsSchema.parse(cells));
  if (saved === null) return { error: CHANGED };
  if (z.boolean().parse(added)) refresh();
  return { version: saved };
}

async function loadLayout({ supabase, workspace }: Workspace) {
  const layout = await supabase.from("dashboard_layouts").select("items, cells, sizes, version").eq("workspace_id", workspace.id).maybeSingle();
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
    const result = await writeLayout(context, saved.version, saved.items, { ...saved.cells, [widget]: next });
    if (result === null) return { error: CHANGED };
    written = result;
  }
  const cardId = widget ? cardIdFromKey(widget) : null;
  if (cardId) {
    const { supabase, workspace } = context;
    const mirrored = await supabase.from("artifact_cards").update({ size: cellsLetter(next), updated_at: new Date().toISOString() }).eq("workspace_id", workspace.id).eq("id", cardId).select("artifact_id").maybeSingle();
    if (mirrored.error || !mirrored.data) throw new Error("Card size could not be saved; try again");
  }
  return { version: written };
}

async function cardArtifact({ supabase, workspace }: Workspace, cardId: string) {
  const { data, error } = await supabase.from("artifact_cards").select("artifact_id").eq("workspace_id", workspace.id).eq("id", cardId).maybeSingle();
  if (error || !data) throw new Error("That card is not available");
  return data.artifact_id;
}

const homeError = (error: { code: string; message: string }, fallback: string) => new Error(["PT409", "P0002"].includes(error.code) ? error.message : fallback);

export async function publishCard(id: string, version: number, shown: number | null) {
  const cardId = z.uuid().parse(id);
  const target = z.number().int().min(1).parse(version);
  const previous = z.number().int().min(1).nullable().parse(shown);
  const context = await requireWorkspace();
  const { supabase, workspace } = context;
  const artifactId = await cardArtifact(context, cardId);
  const created = await supabase.from("dashboard_layouts").upsert({ workspace_id: workspace.id, items: defaultHomeItems() }, { onConflict: "workspace_id", ignoreDuplicates: true });
  if (created.error) throw new Error("Card could not be published; try again");
  const { error } = await supabase.rpc("publish_home_card", { p_card_id: cardId, p_target_version: target, ...previous !== null && { p_expected_published: previous } });
  if (error) throw homeError(error, "Card could not be published; try again");
  revalidatePath("/");
  revalidatePath(`/ai/artifacts/${artifactId}`);
}

export async function unpublishCard(id: string) {
  const cardId = z.uuid().parse(id);
  const context = await requireWorkspace();
  const artifactId = await cardArtifact(context, cardId);
  const { error } = await context.supabase.rpc("unpublish_home_card", { p_card_id: cardId });
  if (error) throw homeError(error, "Card could not be removed from Home; try again");
  revalidatePath("/");
  revalidatePath(`/ai/artifacts/${artifactId}`);
}

async function setCardWidth(id: string, letter: string) {
  const cardId = z.uuid().parse(id);
  const width = letterCells(z.string().parse(letter))?.w;
  if (!width) throw new Error("Pick a card size");
  const key = cardWidgetKey(cardId);
  const saved = await loadLayout(await requireWorkspace());
  const result = await setWidgetCells(null, key, { w: width, h: saved.cells[key]?.h ?? LEGACY_CARD_ROWS });
  if ("error" in result) throw new Error(`${result.error}; reload`);
  revalidatePath("/");
  revalidatePath(`/ai/artifacts/${await cardArtifact(await requireWorkspace(), cardId)}`);
}

export async function publishCardSafely(_state: SafeState, form: FormData) {
  return safely(form, data => { const shown = String(data.get("shown") ?? ""); return publishCard(String(data.get("id")), Number(data.get("version")), shown ? Number(shown) : null); });
}

export async function unpublishCardSafely(_state: SafeState, form: FormData) {
  return safely(form, data => unpublishCard(String(data.get("id"))));
}

export async function setWidgetCellsSafely(_state: SafeState, form: FormData) {
  return safely(form, data => setCardWidth(String(data.get("id")), String(data.get("size"))));
}
