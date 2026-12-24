"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireWorkspace } from "@/lib/auth";
import { decideProposals } from "@/lib/ai/agent-apply";
import { readableError } from "@/lib/readable-error";

export async function decideAgentProposals(ids: string[], decision: "accept" | "reject", accountId?: string, deferRefresh = false) {
  const input = z.object({ ids: z.array(z.uuid()).min(1).max(100), decision: z.enum(["accept", "reject"]), accountId: z.uuid().optional() }).parse({ ids, decision, accountId });
  const outcomes = await decideProposals(await requireWorkspace(), [...new Set(input.ids)], input.decision, { accountId: input.accountId });
  if (!deferRefresh) revalidatePath("/", "layout");
  return outcomes;
}

export async function reopenProposal(id: string): Promise<{ error?: string }> {
  const { supabase } = await requireWorkspace(), { error } = await supabase.rpc("reopen_proposal", { p_proposal_id: z.uuid().parse(id) });
  if (error) return { error: readableError(error) };
  revalidatePath("/", "layout");
  return {};
}

export async function loadAgentProposals(ids: string[]) {
  const parsed = z.array(z.uuid()).min(1).max(100).parse(ids);
  const { supabase, workspace } = await requireWorkspace();
  const { data, error } = await supabase.from("agent_proposals").select("id, title, status").eq("workspace_id", workspace.id).in("id", parsed);
  if (error) throw new Error(error.message);
  return (data ?? []) as { id: string; title: string; status: string }[];
}
