import { z } from "zod";
import type { requireWorkspace } from "@/lib/auth";
import { decideProposals } from "@/lib/ai/agent-apply";
import { explicitSharedSplitConfirmation, loadSharedSplitProposal, sharedSplitPayloadSchema } from "@/lib/ai/shared-split";
import { listSharedExpensePeople } from "@/lib/finance/shared-expenses";

type Context = Awaited<ReturnType<typeof requireWorkspace>>;

const minorSigned = z.string().regex(/^-?(0|[1-9]\d{0,18})$/);

export const sharedSplitConfirmInputSchema = z.object({
  proposalId: z.uuid(),
  decision: z.enum(["confirm", "cancel"]).default("confirm"),
  transactionId: z.uuid().optional(),
  transactionVersion: z.number().int().min(0).max(2147483647).optional(),
  ownAmountMinor: minorSigned.optional(),
  shares: z.array(z.object({
    personId: z.uuid().nullable().optional(),
    personName: z.string().trim().min(1).max(100).optional(),
    amountMinor: minorSigned,
  }).strict()).min(1).max(19).optional(),
}).strict().superRefine((input, context) => {
  if (input.decision !== "confirm") return;
  if (!input.transactionId || input.transactionVersion === undefined || !input.ownAmountMinor || !input.shares?.length)
    context.addIssue({ code: "custom", message: "Confirming a split needs its transaction, version, your amount and each person's amount" });
});

export type SharedSplitConfirmInput = z.infer<typeof sharedSplitConfirmInputSchema>;

const appliedResult = z.object({
  href: z.string().optional(), undo: z.string().optional(), setId: z.string().optional(),
  paybackReviewRefreshFailed: z.boolean().optional(),
}).passthrough().nullable().catch(null);

async function loadResult(context: Context, proposalId: string) {
  const row = await loadSharedSplitProposal(context.supabase, context.workspace.id, proposalId);
  return row ? { row, result: appliedResult.parse(row.result) } : null;
}

export async function decideSharedSplitProposal(context: Context, proposalId: string) {
  const [outcome] = await decideProposals(context, [proposalId], "accept");
  if (outcome?.status === "accepted") {
    const loaded = await loadResult(context, proposalId);
    return { proposalId, accepted: true as const, ...(loaded?.result ?? {}) };
  }
  if (outcome?.status === "unchanged") {
    const loaded = await loadResult(context, proposalId);
    if (loaded?.row.status === "accepted") return { proposalId, accepted: true as const, alreadyApplied: true as const, ...(loaded.result ?? {}) };
    throw new Error("This split draft is no longer current; ask for the current amounts again");
  }
  throw new Error(outcome?.error ?? "This split draft could not be applied");
}

export async function confirmSharedSplit(context: Context, inputValue: SharedSplitConfirmInput, meta: { message: string; conversationId: string; requestId: string; answeredRequestIds: string[] }) {
  const input = sharedSplitConfirmInputSchema.parse(inputValue);
  const { supabase, workspace } = context;
  const row = await loadSharedSplitProposal(supabase, workspace.id, input.proposalId);
  if (!row) throw new Error("Split draft not found");
  const payload = sharedSplitPayloadSchema.parse(row.payload);
  if (!row.chat_request_id || !meta.answeredRequestIds.includes(row.chat_request_id))
    throw new Error("This split was not read back in this call, so it cannot be confirmed here");
  if (row.chat_request_id === meta.requestId) throw new Error("Read the draft back and wait for confirmation in a later turn");
  const draftRequest = await supabase.from("chat_requests").select("status").eq("workspace_id", workspace.id)
    .eq("conversation_id", meta.conversationId).eq("context->>via", "call").eq("id", row.chat_request_id).maybeSingle();
  if (draftRequest.error) throw new Error(draftRequest.error.message);
  if (draftRequest.data?.status !== "completed")
    throw new Error("This split draft is no longer current; ask for the current amounts again");
  if (input.decision === "cancel") {
    if (row.status === "accepted") throw new Error("This split was already applied; undo it from the transaction");
    if (row.status !== "proposed" && row.status !== "failed") return { proposalId: row.id, canceled: true as const, alreadyCanceled: true as const };
    const [outcome] = await decideProposals(context, [row.id], "reject");
    if (outcome?.status === "rejected" || outcome?.status === "unchanged") return { proposalId: row.id, canceled: true as const };
    throw new Error(outcome?.error ?? "This split draft could not be canceled");
  }
  if (row.status !== "proposed" && row.status !== "failed" && row.status !== "accepted")
    throw new Error("This split draft is no longer current; ask for the current amounts again");
  const expectedPeople = payload.children.slice(1);
  if (input.transactionId !== payload.transactionId) throw new Error("This confirmation is for a different transaction");
  if (input.transactionVersion !== payload.transactionVersion) throw new Error("This split is stale; ask for the current amounts again");
  if (!input.ownAmountMinor || BigInt(input.ownAmountMinor) !== BigInt(payload.children[0]?.amountMinor ?? "0"))
    throw new Error("Your amount does not match the amount read back");
  if (!input.shares || input.shares.length !== expectedPeople.length)
    throw new Error("Each person's amount must match the amount read back");
  const people = await listSharedExpensePeople(supabase, workspace.id);
  const nameFor = (child: (typeof expectedPeople)[number]) => child.personName
    ?? people.find(person => person.id === child.personId)?.name ?? "";
  for (const [index, expected] of expectedPeople.entries()) {
    const given = input.shares[index];
    if (!given || BigInt(given.amountMinor) !== BigInt(expected.amountMinor)) throw new Error("Each person's amount must match the amount read back");
    if (expected.personId && given.personId !== expected.personId) throw new Error("Each person must match the person read back");
    if (expected.personName && (given.personId || given.personName?.trim().toLowerCase() !== expected.personName.trim().toLowerCase()))
      throw new Error("Each person must match the person read back");
  }
  const explicit = explicitSharedSplitConfirmation(meta.message, {
    currencyCode: payload.currencyCode,
    people: expectedPeople.map(child => ({ name: nameFor(child), amountMinor: child.amountMinor })),
  });
  if (!explicit) throw new Error("Say the exact split back to confirm it, with each name and amount; a general yes is not enough");
  if (row.status === "accepted") {
    const loaded = await loadResult(context, row.id);
    return { proposalId: row.id, accepted: true as const, alreadyApplied: true as const, ...(loaded?.result ?? {}) };
  }
  return decideSharedSplitProposal(context, row.id);
}
