import { z } from "zod";
import type { Db, ReadonlyDb } from "@/lib/database";
import { createSharedExpensePerson, listSharedExpensePeople, listSharedExpenseShares, listSharedPaybackAllocations, listSharedPaybackReviews } from "@/lib/finance/shared-expenses";
import { formatInputAmount, formatMoney } from "@/lib/finance/format";
import { parseManualAmount, splitInput } from "@/lib/finance/transaction-input";
import { refreshSharedPaybacksAfterOwnerChange } from "@/lib/organize/shared-payback-review";
import { logError } from "@/lib/log";
import { absMinor } from "@/lib/finance/minor";
import { exactText } from "@/lib/like-pattern";
import type { WorkspaceContext } from "@/lib/auth";
import { decideProposals } from "./agent-apply";

export type SharedSplitContext = { supabase: Db; workspace: { id: string; locale?: string }; chatRequestId?: string };
const NEEDS_ATTENTION_HREF = "/inbox";
const transactionHref = (id: string) => `/money/transactions?transaction=${id}`;
const minorSigned = z.string().regex(/^-?(0|[1-9]\d{0,18})$/);
const version = z.number().int().min(0).max(2147483647);
export const sharedExpensesReadInput = z.object({
  personName: z.string().trim().min(1).max(100).optional(),
  transactionId: z.uuid().optional(),
}).strict();
export const sharedSplitInputSchema = z.object({
  transactionId: z.uuid(),
  shares: z.array(z.object({
    personId: z.uuid().optional(),
    personName: z.string().trim().min(1).max(100).optional(),
    amount: z.string().trim().regex(/^\d{1,15}(\.\d{1,4})?$/),
  }).strict().refine(share => Boolean(share.personId) !== Boolean(share.personName), "Give each person by id or by name")).min(1).max(19),
  ownCategory: z.string().trim().min(1).max(100).optional(),
}).strict();
export type SharedSplitInput = z.infer<typeof sharedSplitInputSchema>;
const sharedSplitChild = z.object({
  amountMinor: minorSigned,
  categoryId: z.uuid().nullable(),
  personId: z.uuid().nullable(),
  personName: z.string().trim().min(1).max(100).nullable(),
  note: z.string().max(500),
}).strict().refine(child => child.personId || child.personName
  ? child.categoryId === null && Boolean(child.personId) !== Boolean(child.personName)
  : child.personId === null && child.personName === null, "A person share has a person and no category; your share has neither");
const sharedSplitPayloadSchema = z.object({
  transactionId: z.uuid(),
  transactionVersion: version,
  currencyCode: z.string().regex(/^[A-Z]{3}$/),
  children: z.array(sharedSplitChild).min(2).max(20),
}).strict().refine(payload => !payload.children[0]?.personId && !payload.children[0]?.personName
  && payload.children.filter(child => child.personId || child.personName).length === payload.children.length - 1, "Your share comes first, then one share per person");
export type SharedSplitPayload = z.infer<typeof sharedSplitPayloadSchema>;
const transactionColumns = "id, description, posted_on, amount_minor::text, currency_code, status, kind, review_reasons, transfer_id, refund_of_id, category_id, version";
type TransactionRow = {
  id: string; description: string; posted_on: string; amount_minor: string; currency_code: string;
  status: string; kind: string; review_reasons: string[] | null; transfer_id: string | null;
  refund_of_id: string | null; category_id: string | null; version: number;
};
const normalizedName = (value: string) => value.trim().toLowerCase();
const spokenText = (value: string) => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
function splittableTransaction(row: TransactionRow) {
  if (row.status !== "posted" || row.kind !== "ordinary" || (row.review_reasons?.length ?? 0) > 0
    || row.transfer_id !== null || row.refund_of_id !== null || !row.amount_minor.startsWith("-") || row.amount_minor === "-0")
    throw new Error("Only a booked, reviewed ordinary payment out can be split with people");
  return row;
}
async function loadTransaction(supabase: SharedSplitContext["supabase"], workspaceId: string, transactionId: string): Promise<TransactionRow> {
  const { data, error } = await supabase.from("transactions").select(transactionColumns)
    .eq("workspace_id", workspaceId).eq("id", transactionId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Transaction not found");
  return splittableTransaction(data as TransactionRow);
}
async function assertNoActiveSplit(supabase: SharedSplitContext["supabase"], workspaceId: string, transactionId: string) {
  const { data, error } = await supabase.from("transaction_split_sets").select("id")
    .eq("workspace_id", workspaceId).eq("transaction_id", transactionId).is("undone_at", null).limit(1);
  if (error) throw new Error(error.message);
  if (data?.length) throw new Error("This transaction is already split; undo the existing split first");
}
export type ResolvedSharedSplit = {
  payload: SharedSplitPayload;
  transaction: { id: string; description: string; postedOn: string; amountMinor: string; currencyCode: string; version: number };
  people: { personId: string | null; personName: string; amountMinor: string }[];
  ownAmountMinor: string;
  allPeopleExisting: boolean;
};
export async function resolveSharedSplitDraft(context: SharedSplitContext, input: SharedSplitInput): Promise<ResolvedSharedSplit> {
  const parsed = sharedSplitInputSchema.parse(input);
  const { supabase, workspace } = context;
  const transaction = await loadTransaction(supabase, workspace.id, parsed.transactionId);
  await assertNoActiveSplit(supabase, workspace.id, transaction.id);
  const people = await listSharedExpensePeople(supabase, workspace.id);
  let ownCategoryId = transaction.category_id;
  if (parsed.ownCategory) {
    const needle = exactText(parsed.ownCategory);
    const { data, error } = await supabase.from("categories").select("id, name").eq("workspace_id", workspace.id).ilike("name", needle).limit(5);
    if (error) throw new Error(error.message);
    const matches = (data ?? []).filter(category => normalizedName(category.name) === normalizedName(parsed.ownCategory ?? ""));
    if (matches.length !== 1) throw new Error(`No existing category named "${parsed.ownCategory}"`);
    ownCategoryId = matches[0]?.id ?? null;
  }
  const parentAbs = -BigInt(transaction.amount_minor);
  const resolved: ResolvedSharedSplit["people"] = [];
  const seen = new Set<string>();
  let allPeopleExisting = true;
  let personTotal = 0n;
  for (const share of parsed.shares) {
    const amount = parseManualAmount(share.amount, transaction.currency_code);
    if (amount <= 0n) throw new Error("Each person's amount must be more than zero");
    let personId: string | null = null, personName = share.personName ?? "";
    if (share.personId) {
      const person = people.find(candidate => candidate.id === share.personId);
      if (!person) throw new Error("That person is not in your people");
      personId = person.id; personName = person.name;
    } else {
      const existing = people.find(candidate => normalizedName(candidate.name) === normalizedName(personName));
      if (existing) { personId = existing.id; personName = existing.name; }
      else allPeopleExisting = false;
    }
    const key = personId ?? normalizedName(personName);
    if (seen.has(key)) throw new Error("Add each person once");
    seen.add(key);
    personTotal += amount;
    resolved.push({ personId, personName, amountMinor: (-amount).toString() });
  }
  const ownAbs = parentAbs - personTotal;
  if (ownAbs <= 0n) throw new Error("The people's amounts must leave a share for you and add up to less than the purchase");
  const payload = sharedSplitPayloadSchema.parse({
    transactionId: transaction.id,
    transactionVersion: transaction.version,
    currencyCode: transaction.currency_code,
    children: [
      { amountMinor: (-ownAbs).toString(), categoryId: ownCategoryId, personId: null, personName: null, note: "" },
      ...resolved.map(person => ({ amountMinor: person.amountMinor, categoryId: null, personId: person.personId, personName: person.personId ? null : person.personName, note: "" })),
    ],
  });
  return {
    payload,
    transaction: {
      id: transaction.id, description: transaction.description, postedOn: transaction.posted_on,
      amountMinor: transaction.amount_minor, currencyCode: transaction.currency_code, version: transaction.version,
    },
    people: resolved,
    ownAmountMinor: (-ownAbs).toString(),
    allPeopleExisting,
  };
}
export function sharedSplitReadback(draft: ResolvedSharedSplit, locale?: string) {
  const { currencyCode } = draft.transaction;
  const money = (amountMinor: string) => formatMoney(amountMinor, currencyCode, locale);
  return {
    transactionId: draft.transaction.id,
    transactionVersion: draft.transaction.version,
    description: draft.transaction.description,
    postedOn: draft.transaction.postedOn,
    currencyCode,
    totalMinor: draft.transaction.amountMinor,
    totalFormatted: money(draft.transaction.amountMinor),
    ownAmountMinor: draft.ownAmountMinor,
    ownFormatted: money(draft.ownAmountMinor),
    shares: draft.people.map(person => ({
      personId: person.personId,
      personName: person.personName,
      amountMinor: person.amountMinor,
      amountFormatted: money(person.amountMinor),
    })),
    link: transactionHref(draft.transaction.id),
  };
}
async function loadProposalByConflictKey(supabase: SharedSplitContext["supabase"], workspaceId: string, conflictKey: string) {
  const { data, error } = await supabase.from("agent_proposals").select("id, payload")
    .eq("workspace_id", workspaceId).eq("conflict_key", conflictKey).maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}
function samePayload(left: unknown, right: SharedSplitPayload) {
  const parsed = sharedSplitPayloadSchema.safeParse(left);
  return parsed.success && JSON.stringify(parsed.data) === JSON.stringify(right);
}
export async function createSharedSplitProposal(context: SharedSplitContext, draft: ResolvedSharedSplit, conflictKey?: string) {
  const { supabase, workspace } = context;
  if (conflictKey) {
    const existing = await loadProposalByConflictKey(supabase, workspace.id, conflictKey);
    if (existing) {
      if (!samePayload(existing.payload, draft.payload)) throw new Error("This request was already used for a different split");
      return { proposalId: existing.id as string, title: "", replaced: 0 };
    }
  }
  const open = await supabase.from("agent_proposals").select("id, payload").eq("workspace_id", workspace.id)
    .eq("kind", "shared_split").in("status", ["proposed", "failed"]).limit(100);
  if (open.error) throw new Error(open.error.message);
  const stale = (open.data ?? []).flatMap(row => {
    const payload = sharedSplitPayloadSchema.safeParse(row.payload);
    return payload.success && payload.data.transactionId === draft.payload.transactionId ? [row.id as string] : [];
  });
  if (stale.length) {
    const dismissed = await supabase.from("agent_proposals")
      .update({ status: "rejected", decided_at: new Date().toISOString(), result: { replaced: true } })
      .eq("workspace_id", workspace.id).in("id", stale).in("status", ["proposed", "failed"]);
    if (dismissed.error) throw new Error(dismissed.error.message);
  }
  const readback = sharedSplitReadback(draft, workspace.locale);
  const title = `Split ${readback.totalFormatted} · ${draft.transaction.description}`.slice(0, 200);
  const detail = `Your share ${readback.ownFormatted}${draft.people.map(person => ` · ${person.personName} ${formatMoney(person.amountMinor, draft.transaction.currencyCode, workspace.locale)}`).join("")}`;
  const inserted = await supabase.from("agent_proposals").insert({
    workspace_id: workspace.id, agent: "chat", kind: "shared_split",
    ...(context.chatRequestId ? { chat_request_id: context.chatRequestId } : {}),
    conflict_key: conflictKey ?? `shared_split:${crypto.randomUUID()}`, title, detail,
    evidence: {
      facts: [
        { label: "Total", value: readback.totalFormatted },
        { label: "Your share", value: readback.ownFormatted },
        ...draft.people.map(person => ({ label: person.personName, value: formatMoney(person.amountMinor, draft.transaction.currencyCode, workspace.locale) })),
      ],
      transactions: [{ id: draft.transaction.id, date: draft.transaction.postedOn, description: draft.transaction.description, amountMinor: draft.transaction.amountMinor, currency: draft.transaction.currencyCode }],
      links: [{ label: "Transaction", href: readback.link }],
    },
    payload: draft.payload, confidence: 100,
  }).select("id").single();
  if (inserted.error) {
    if (inserted.error.code === "23505" && conflictKey) {
      const existing = await loadProposalByConflictKey(supabase, workspace.id, conflictKey);
      if (existing && samePayload(existing.payload, draft.payload)) return { proposalId: existing.id as string, title, replaced: stale.length };
    }
    throw new Error(inserted.error.message);
  }
  return { proposalId: inserted.data.id as string, title, replaced: stale.length };
}
export type SharedSplitProposalRow = {
  id: string; kind: string; status: string; result: unknown; chat_request_id: string | null; payload: unknown;
};
async function loadSharedSplitProposal(supabase: SharedSplitContext["supabase"], workspaceId: string, proposalId: string): Promise<SharedSplitProposalRow | null> {
  const { data, error } = await supabase.from("agent_proposals").select("id, kind, status, result, chat_request_id, payload")
    .eq("workspace_id", workspaceId).eq("id", proposalId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data || data.kind !== "shared_split") return null;
  return data as SharedSplitProposalRow;
}
export async function applySharedSplitProposal(context: { supabase: Db; workspace: { id: string } }, proposalId: string, payloadValue: unknown) {
  const payload = sharedSplitPayloadSchema.parse(payloadValue);
  const { supabase, workspace } = context;
  const transaction = await loadTransaction(supabase, workspace.id, payload.transactionId);
  if (transaction.version !== payload.transactionVersion) throw new Error("Transaction changed; refresh before splitting");
  if (transaction.currency_code !== payload.currencyCode || transaction.amount_minor.startsWith("-") === false) throw new Error("Transaction changed; refresh before splitting");
  await assertNoActiveSplit(supabase, workspace.id, transaction.id);
  const people = await listSharedExpensePeople(supabase, workspace.id);
  const personIds: string[] = [];
  const rows: { amount: string; categoryId: string | null; note: string; personId?: string }[] = [];
  for (const child of payload.children) {
    let personId: string | undefined;
    if (child.personId) {
      if (!people.some(person => person.id === child.personId)) throw new Error("That person is not in your people");
      personId = child.personId;
    } else if (child.personName) {
      const existing = people.find(person => normalizedName(person.name) === normalizedName(child.personName ?? ""));
      if (existing) personId = existing.id;
      else {
        const created = await createSharedExpensePerson(supabase, child.personName);
        personId = created.id;
        people.push(created);
      }
    }
    if (personId) personIds.push(personId);
    rows.push({
      amount: formatInputAmount(child.amountMinor, payload.currencyCode),
      categoryId: child.categoryId, note: child.note,
      ...(personId ? { personId } : {}),
    });
  }
  const children = splitInput(rows, payload.currencyCode, BigInt(transaction.amount_minor));
  const { data, error } = await supabase.rpc("split_transaction", {
    p_transaction_id: payload.transactionId, p_expected_version: payload.transactionVersion,
    p_children: children, p_request_id: proposalId,
  });
  if (error) throw new Error(error.message);
  const applied = z.object({ setId: z.string(), undone: z.boolean() }).parse(data);
  if (applied.undone) throw new Error("This split was undone; split the transaction again to apply it");
  let paybackRefreshFailed = false;
  if (personIds.length) {
    try { await refreshSharedPaybacksAfterOwnerChange(workspace.id, { personIds }); }
    catch (cause) {
      paybackRefreshFailed = true;
      logError("ai", "shared_split_payback_review_not_refreshed", "Shared payback reviews were not refreshed after a split", cause, { workspaceId: workspace.id });
    }
  }
  return {
    href: transactionHref(payload.transactionId), undo: "Undo from the transaction", setId: applied.setId,
    ...(paybackRefreshFailed ? { paybackReviewRefreshFailed: true } : {}),
  };
}
export function explicitSharedSplitConfirmation(message: string, expected: { currencyCode: string; people: { name: string; amountMinor: string }[] }): boolean {
  const spoken = spokenText(message);
  if (/\b(cancel|stop|dont|do not|never|not|no)\b/.test(spoken)) return false;
  if (!/^(?:(?:yes|yeah|yep|correct) )?(?:(?:please|go ahead and) )?(?:split|confirm|confirmed)\b/.test(spoken)) return false;
  const tokens = message.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9.,]+/g, " ").trim().split(/\s+/).filter(Boolean);
  const amountOf = (token: string): bigint | null => {
    const cleaned = token.replace(/[.,]$/, "");
    if (!/^\d+(?:[.,]\d+)?$/.test(cleaned)) return null;
    try { return parseManualAmount(cleaned.replace(",", "."), expected.currencyCode); } catch { return null; }
  };
  const people = expected.people.map(person => {
    const nameTokens = spokenText(person.name).split(/\s+/).filter(Boolean);
    const positions = tokens.flatMap((_, index) => nameTokens.length && nameTokens.every((word, offset) => tokens[index + offset]?.replace(/[.,]$/, "") === word) ? [index] : []);
    const amount = BigInt(person.amountMinor);
    return { position: positions.length === 1 ? positions[0] ?? -1 : -1, length: nameTokens.length, amount: absMinor(amount) };
  });
  if (!people.length || people.some(person => person.position < 0)) return false;
  people.sort((a, b) => a.position - b.position);
  const amounts = tokens.flatMap((token, index) => { const amount = amountOf(token); return amount === null ? [] : [{ amount, index }]; });
  const [distributive] = amounts;
  if (distributive && amounts.length === 1 && tokens[distributive.index + 1]?.replace(/[.,]$/, "") === "each")
    return people.every(person => person.amount === distributive.amount);
  return people.every((person, index) => {
    const start = person.position + person.length;
    const end = Math.min(people[index + 1]?.position ?? tokens.length, start + 6);
    const mentioned = amounts.filter(item => item.index >= start && item.index < end);
    return mentioned.length === 1 && mentioned[0]?.amount === person.amount;
  });
}
export async function readSharedExpenses(db: ReadonlyDb, workspaceId: string, inputValue: z.infer<typeof sharedExpensesReadInput>, locale?: string) {
  const input = sharedExpensesReadInput.parse(inputValue);
  const people = await listSharedExpensePeople(db, workspaceId);
  let person: { id: string; name: string } | undefined;
  if (input.personName) {
    const matches = people.filter(candidate => normalizedName(candidate.name) === normalizedName(input.personName ?? ""));
    if (matches.length !== 1) return { error: `No single person named "${input.personName}"`, people };
    person = matches[0];
  }
  const allShares = await listSharedExpenseShares(db, workspaceId);
  const shares = allShares.filter(share => (!person || share.personId === person.id) && (!input.transactionId || share.transactionId === input.transactionId));
  const shareById = new Map(allShares.map(share => [share.id, share]));
  const reviews = (await listSharedPaybackReviews(db, workspaceId, { openOnly: true })).filter(review =>
    (!person || review.personId === person.id || review.candidatePersonIds.includes(person.id))
    && (!input.transactionId || review.suggestedShareIds.some(shareId => shareById.get(shareId)?.transactionId === input.transactionId)));
  const allocations = shares.length ? await listSharedPaybackAllocations(db, workspaceId, { shareIds: shares.map(share => share.id) }) : [];
  const balancesByKey = new Map<string, { personId: string; personName: string; currencyCode: string; open: bigint }>();
  for (const share of shares) {
    const open = BigInt(share.openMinor);
    if (!open) continue;
    const key = `${share.personId}|${share.currencyCode}`;
    const balance = balancesByKey.get(key) ?? { personId: share.personId, personName: share.personName, currencyCode: share.currencyCode, open: 0n };
    balance.open += open;
    balancesByKey.set(key, balance);
  }
  const money = (amountMinor: string, currencyCode: string) => formatMoney(amountMinor, currencyCode, locale);
  const abs = (value: string) => absMinor(value).toString();
  return {
    people,
    balances: [...balancesByKey.values()]
      .sort((a, b) => a.personName.localeCompare(b.personName) || a.currencyCode.localeCompare(b.currencyCode))
      .map(balance => ({
        personId: balance.personId, personName: balance.personName, currencyCode: balance.currencyCode,
        openMinor: balance.open.toString(), openFormatted: money(balance.open.toString(), balance.currencyCode),
        direction: balance.open > 0n ? "owes you" : "you owe",
      })),
    shares: [...shares].sort((a, b) => b.postedOn.localeCompare(a.postedOn) || b.id.localeCompare(a.id)).slice(0, 100).map(share => ({
      ...share,
      originalFormatted: money(share.originalMinor, share.currencyCode),
      openFormatted: money(share.openMinor, share.currencyCode),
      status: BigInt(share.openMinor) > 0n ? "open" : BigInt(share.openMinor) < 0n ? "credit" : "settled",
      link: transactionHref(share.transactionId),
    })),
    sharesTruncated: shares.length > 100,
    pendingPaybacks: reviews.map(review => ({
      paymentId: review.paymentId,
      paymentVersion: review.paymentVersion,
      description: review.description,
      postedOn: review.postedOn,
      currencyCode: review.currencyCode,
      amountMinor: review.amountMinor,
      amountFormatted: money(abs(review.amountMinor), review.currencyCode),
      remainingMinor: review.remainingMinor,
      remainingFormatted: money(abs(review.remainingMinor), review.currencyCode),
      status: review.status,
      personId: review.personId,
      candidatePersonIds: review.candidatePersonIds,
      candidateNames: [...new Set([review.personId, ...review.candidatePersonIds].flatMap(id => { const name = id ? people.find(person => person.id === id)?.name : undefined; return name ? [name] : []; }))],
      suggestedShares: review.suggestedShareIds.flatMap(shareId => {
        const share = shareById.get(shareId);
        return share ? [{ shareId: share.id, description: share.description, postedOn: share.postedOn, currencyCode: share.currencyCode, openMinor: share.openMinor, openFormatted: money(share.openMinor, share.currencyCode), link: transactionHref(share.transactionId) }] : [];
      }),
      paymentLink: transactionHref(review.paymentId),
      needsAttentionHref: NEEDS_ATTENTION_HREF,
    })),
    paybackAllocations: allocations.map(allocation => ({
      ...allocation,
      amountFormatted: money(abs(allocation.amountMinor), allocation.currencyCode),
      paymentLink: transactionHref(allocation.paymentId),
      shareLink: shareById.get(allocation.shareId) ? transactionHref(shareById.get(allocation.shareId)?.transactionId ?? "") : null,
      needsAttentionHref: NEEDS_ATTENTION_HREF,
    })),
  };
}

type Context = WorkspaceContext;
const confirmMinorSigned = z.string().regex(/^-?(0|[1-9]\d{0,18})$/);
export const sharedSplitConfirmInputSchema = z.object({
  proposalId: z.uuid(),
  decision: z.enum(["confirm", "cancel"]).default("confirm"),
  transactionId: z.uuid().optional(),
  transactionVersion: z.number().int().min(0).max(2147483647).optional(),
  ownAmountMinor: confirmMinorSigned.optional(),
  shares: z.array(z.object({
    personId: z.uuid().nullable().optional(),
    personName: z.string().trim().min(1).max(100).optional(),
    amountMinor: confirmMinorSigned,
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
