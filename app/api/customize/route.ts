import { requireWorkspace } from "@/lib/auth";
import { cardSection } from "@/lib/customize/document";
import { latestSummary, listVersions, readStored } from "@/lib/customize/store";

export async function GET(request: Request) {
  let context: Awaited<ReturnType<typeof requireWorkspace>>;
  try { context = await requireWorkspace(); } catch { return Response.json({ error: "Unauthorized" }, { status: 401 }); }
  const { supabase, workspace } = context, state = await readStored(supabase);
  if (!new URL(request.url).searchParams.has("edit")) return Response.json({ state, summary: await latestSummary(supabase) }, { headers: { "Cache-Control": "no-store" } });
  const [versions, cards, categories] = await Promise.all([listVersions(supabase),
    supabase.from("artifact_cards").select("id, title, artifacts!inner(deleted_at)").eq("workspace_id", workspace.id).is("deleted_at", null).is("artifacts.deleted_at", null).order("updated_at", { ascending: false }).limit(100),
    supabase.from("categories").select("name").eq("workspace_id", workspace.id).order("name").limit(100)]);
  if (cards.error) throw cards.error;
  if (categories.error) throw categories.error;
  return Response.json({ state, versions, cards: cards.data.map(card => ({ section: cardSection(card.id), title: card.title })), categories: categories.data.map(row => row.name) }, { headers: { "Cache-Control": "no-store" } });
}
