import type { Db } from "@/lib/database";
import { exactText } from "@/lib/like-pattern";

export async function categoryByName(supabase: Db, workspaceId: string, name: string): Promise<{ id: string; name: string }> {
  const existing = await supabase.from("categories").select("id, name").eq("workspace_id", workspaceId).ilike("name", exactText(name)).limit(1).maybeSingle();
  if (existing.error) throw new Error(existing.error.message);
  if (existing.data) return existing.data;
  const created = await supabase.from("categories").upsert({ workspace_id: workspaceId, name }, { onConflict: "workspace_id,name" }).select("id, name").single();
  if (created.error) throw new Error(created.error.message);
  return created.data;
}
