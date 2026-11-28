import type { SupabaseClient } from "@supabase/supabase-js";
import { cellsLabel, type Cells } from "@/lib/home-cells";

const COPIED = "title, kind, preset, source, compiled, queries, params, model, legacy_size";
type Copied = { title: string; kind: string; preset: string | null; source: string; compiled: string; queries: unknown; params: unknown; model: string | null; legacy_size: string | null };
export type Resized = { saved: true; cardId: string; version: number; title: string; suggested: string } | { saved: false; errors: string[] };

export const resizedLabel = (cells: Cells) => `Resized to ${cellsLabel(cells)}`;
export const isResized = (prompt: string) => /^Resized to \d+×\d+$/.test(prompt);

export async function saveResizedVersion(supabase: SupabaseClient, { workspaceId, cardId, source, cells, requestId }: { workspaceId: string; cardId: string; source: number; cells: Cells; requestId: string | null }): Promise<Resized> {
  const [from, newest] = await Promise.all([
    supabase.from("artifact_card_versions").select(COPIED).eq("workspace_id", workspaceId).eq("card_id", cardId).eq("version", source).maybeSingle(),
    supabase.from("artifact_card_versions").select("version").eq("workspace_id", workspaceId).eq("card_id", cardId).order("version", { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (from.error || newest.error) throw from.error ?? newest.error;
  if (!from.data) return { saved: false, errors: [`Card ${cardId} has no version ${source}`] };
  const version = ((newest.data?.version as number | undefined) ?? 0) + 1;
  const row = from.data as Copied;
  const saved = await supabase.from("artifact_card_versions").insert({ ...row, workspace_id: workspaceId, card_id: cardId, version, prompt: resizedLabel(cells),
    request_id: requestId, suggested_w: cells.w, suggested_h: cells.h });
  if (saved.error) return { saved: false, errors: [saved.error.code === "23505" ? "Another change finished first; try again" : "Could not save the resized card"] };
  return { saved: true, cardId, version, title: row.title, suggested: cellsLabel(cells) };
}
