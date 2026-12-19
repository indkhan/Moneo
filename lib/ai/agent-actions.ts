"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireWorkspace } from "@/lib/auth";
import { decideProposals } from "@/lib/ai/agent-apply";

export async function decideAgentProposals(ids: string[], decision: "accept" | "reject", accountId?: string, deferRefresh = false) {
  const input = z.object({ ids: z.array(z.uuid()).min(1).max(100), decision: z.enum(["accept", "reject"]), accountId: z.uuid().optional() }).parse({ ids, decision, accountId });
  const outcomes = await decideProposals(await requireWorkspace(), [...new Set(input.ids)], input.decision, { accountId: input.accountId });
  if (!deferRefresh) revalidatePath("/", "layout");
  return outcomes;
}

export async function undoAutoOrganization(proposalId: string) {
  const id = z.uuid().parse(proposalId);
  const { supabase, workspace } = await requireWorkspace();
  const { data, error } = await supabase.from("organizer_ops").select("id").eq("workspace_id", workspace.id).eq("proposal_id", id).is("undone_at", null).limit(500);
  if (error) throw new Error(error.message);
  if (!data.length) return { undone: 0, skipped: 0 };
  const result = await supabase.rpc("undo_ai_organization", { p_op_ids: data.map(row => row.id) });
  if (result.error) throw new Error(result.error.message);
  revalidatePath("/", "layout");
  return z.object({ undone: z.number().int(), skipped: z.number().int() }).parse(result.data);
}

export async function loadAgentProposals(ids: string[]) {
  const parsed = z.array(z.uuid()).min(1).max(100).parse(ids);
  const { supabase, workspace } = await requireWorkspace();
  const { data, error } = await supabase.from("agent_proposals").select("id, run_id, title, status").eq("workspace_id", workspace.id).in("id", parsed).not("run_id", "is", null);
  if (error) throw new Error(error.message);
  return (data ?? []) as { id: string; run_id: string; title: string; status: string }[];
}
