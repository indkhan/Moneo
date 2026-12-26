"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireWorkspace } from "@/lib/auth";
import { decideProposals } from "./agent-apply";
import { readableError } from "@/lib/readable-error";
import { STANDALONE_KINDS, cardTransactions, type CardTransaction } from "./open-proposals";
import { transactionAccountOptions, cashAccountOptions } from "./proposals";
import { TRADE_KINDS, type TradeReview } from "@/lib/scalable/orders";
import { checkAiKey, isAiKeyName } from "./provider";
import { sortWithNewAi } from "@/lib/organize/pass";
import { removeServiceKeys, saveServiceKeys } from "@/lib/service-keys";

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

const proposalResult = z.object({ error: z.string().optional(), href: z.string().optional(), createdAccount: z.boolean().optional(), unknown: z.boolean().optional(), reference: z.string().nullable().optional(), snapshotId: z.uuid().nullable().optional() }).nullable().catch(null);
export type ChatProposal = { id: string; kind: string; title: string; detail: string; status: string; result: { error?: string; href?: string; createdAccount?: boolean; unknown?: boolean; reference?: string | null; snapshotId?: string | null } | null;
  accounts?: { id: string; name: string }[]; selected?: string | null; createsCash?: boolean; conflict_key?: string; transactions?: CardTransaction[]; trade?: TradeReview };
export async function loadIouProposal(id: string): Promise<ChatProposal | null> {
  const parsed = z.uuid().parse(id);
  const { supabase, workspace } = await requireWorkspace();
  const { data } = await supabase.from("agent_proposals").select("id, kind, title, detail, status, result, payload, conflict_key, evidence").eq("workspace_id", workspace.id).eq("id", parsed)
    .in("kind", [...STANDALONE_KINDS, ...TRADE_KINDS]).maybeSingle();
  if (!data) return null;
  const { payload, evidence, result, ...rest } = data;
  const row = { ...rest, result: proposalResult.parse(result) };
  if (TRADE_KINDS.includes(row.kind)) return { ...row, trade: (evidence as { trade: TradeReview }).trade };
  const proposal = { ...row, transactions: cardTransactions(evidence) };
  const open = proposal.status === "proposed" || proposal.status === "failed";
  if (proposal.kind === "cash_withdrawal" && open) return { ...proposal, ...await cashAccountOptions(supabase, workspace.id, payload) };
  return proposal.kind === "transaction_create" && open ? { ...proposal, ...await transactionAccountOptions(supabase, workspace.id, payload) } : proposal;
}

export type AiKeyState = { error?: string; saved?: boolean };
const keySchema = z.string().trim().min(8, "Paste the whole key").max(500, "That key is too long").regex(/^\S+$/, "A key has no spaces");
export async function saveAiKey(_: AiKeyState, form: FormData): Promise<AiKeyState> {
  const { workspace } = await requireWorkspace();
  const name = form.get("name");
  if (!isAiKeyName(name)) return { error: "Unknown key" };
  if (form.get("operation") === "remove") {
    try { await removeServiceKeys([name]); } catch (error) { return { error: error instanceof Error ? error.message : "The key could not be removed" }; }
    revalidatePath("/", "layout");
    return {};
  }
  const key = keySchema.safeParse(form.get("key"));
  if (!key.success) return { error: key.error.issues[0].message };
  const problem = await checkAiKey(name, key.data);
  if (problem) return { error: problem };
  try { await saveServiceKeys({ [name]: key.data }); } catch (error) { return { error: error instanceof Error ? error.message : "The key could not be saved" }; }
  await sortWithNewAi(workspace.id);
  revalidatePath("/", "layout");
  return { saved: true };
}
