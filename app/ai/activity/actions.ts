"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireWorkspace } from "@/lib/auth";
import { readableError } from "@/lib/readable-error";

export async function dismissAttentionItem(kind: "import" | "analysis" | "chat", id: string): Promise<{ error?: string }> {
  const input = z.object({ kind: z.enum(["import", "analysis", "chat"]), id: z.uuid() }).safeParse({ kind, id });
  if (!input.success) return { error: "Could not dismiss this item." };
  const { supabase } = await requireWorkspace();
  const { error } = await supabase.rpc("dismiss_attention_item", { p_kind: input.data.kind, p_id: input.data.id });
  if (error) return { error: readableError(error) };
  revalidatePath("/", "layout");
  return {};
}
