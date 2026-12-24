import { z } from "zod";
import { loadPendingResolutions, releasedPendingMinor } from "@/lib/finance/pending-holds";
import { splitInput } from "@/lib/finance/transaction-input";
import { applySharedSplitProposal, resolveSharedSplitDraft } from "@/lib/ai/shared-split";
import { listSharedExpenseShares } from "@/lib/finance/shared-expenses";
import { refreshSharedPaybacksAfterOwnerChange } from "@/lib/organize/shared-payback-review";
import { MEANING_LABELS } from "@/lib/organize/meaning-labels";
import { undoAnswer } from "@/lib/organize/owner";
import { logError } from "@/lib/log";
import { listTool, writeTool, type McpArea, type McpContext, type UndoStep } from "../registry";
import { accountOf, amount, byName, categoryOf, changed, checked, day, direction, done, found, given, id, insertedOnce, listInput, merchantOf, money, page, positive, recordedAs, signed, transactionLink, transactionOf, undoEvent, version, versionsOf } from "../support";
import { containingText } from "@/lib/like-pattern";

const ROW = "id, posted_on, description, amount_minor::text, currency_code, status, kind, account_id, category_id, merchant_id, tags, event_name, note, transfer_id, refund_of_id, review_reasons, meaning, version";
const target = { transaction_id: id, version };
const picked = z.array(z.object({ id, version }).strict()).min(1).max(50).refine(rows => new Set(rows.map(row => row.id)).size === rows.length, "Name each transaction once");
const tags = z.array(z.string().trim().toLowerCase().min(1).max(40)).max(20);
const label = z.string().trim().max(120);
const labels = {
  category: label.optional().describe("An existing category's name or id; empty clears it"),
  merchant: label.optional().describe("A merchant's name or id, created when new; empty clears it"),
  tags: tags.optional().describe("Replaces all tags"),
  event: label.optional().describe("The trip or occasion it belongs to; empty clears it"),
};
type Labels = { category?: string; merchant?: string; tags?: string[]; event?: string };

async function relabel(context: McpContext, rows: { id: string; version: number }[], input: Labels) {
  const fields = changed({ category: input.category, merchant: input.merchant, tags: input.tags, event: input.event });
  const category = fields.category ? await categoryOf(context, fields.category) : null;
  const known = fields.merchant ? await merchantOf(context, fields.merchant).catch(merchantIsNew) : null;
  const newMerchant = fields.merchant && !known ? fields.merchant : null;
  if (newMerchant && (fields.tags || fields.event !== undefined)) throw new Error("Set a new merchant on its own first, then the tags or event");
  const patch = { ...(fields.category !== undefined ? { category_id: category?.id ?? null } : {}), ...(fields.merchant !== undefined && !newMerchant ? { merchant_id: known?.id ?? null } : {}),
    ...(fields.tags ? { tags: [...new Set(fields.tags)].sort() } : {}), ...(fields.event !== undefined ? { event_name: fields.event || null } : {}) };
  const words = [category && `category ${category.name}`, fields.category === "" && "no category", fields.merchant ? `merchant ${known?.name ?? newMerchant}` : fields.merchant === "" && "no merchant",
    fields.tags && `tags ${fields.tags.join(", ") || "none"}`, fields.event ? `event ${fields.event}` : fields.event === "" && "no event"].filter(Boolean).join(", ");
  const ids = rows.map(row => row.id);
  const run = async (requestId: string) => {
    if (newMerchant) {
      const review = checked(await context.supabase.rpc("create_organization_review", { p_rows: rows, p_patch: patch, p_merchant_name: newMerchant, p_rule_key: null, p_evidence: [], p_request_id: requestId }));
      done(await context.supabase.rpc("apply_organization_review", { p_review_id: review.id, p_save_rule: false }));
      const { batch_id: batch } = checked(await context.supabase.from("organization_reviews").select("batch_id").eq("workspace_id", context.workspace.id).eq("id", review.id).single());
      const undo: UndoStep[] = batch ? [{ rpc: "undo_transaction_batch", args: { p_batch_id: batch, p_rows: await versionsOf(context, ids) } }] : [];
      return { data: { changed: ids.length }, ...(undo.length ? { undo } : {}) };
    }
    done(await context.supabase.rpc("bulk_edit_transactions", { p_rows: rows, p_patch: patch, p_request_id: requestId }));
    const batch = await recordedAs(context, "transaction_batches", requestId), now = await versionsOf(context, ids);
    return { data: { changed: ids.length, transactions: now }, undo: [{ rpc: "undo_transaction_batch" as const, args: { p_batch_id: batch, p_rows: now } }] };
  };
  return { words, run };
}

function merchantIsNew(cause: unknown) {
  if (cause instanceof Error && cause.message.startsWith("There is no merchant")) return null;
  throw cause;
}

async function latestCorrection(context: McpContext, transactionId: string) {
  const latest = await context.supabase.from("correction_events").select("id, after").eq("workspace_id", context.workspace.id).eq("transaction_id", transactionId).eq("undone", false)
    .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle();
  done(latest);
  if (!latest.data) throw new Error("This transaction has no change left to undo");
  return latest.data;
}

async function refreshPaybacks(context: McpContext, change: { paymentId: string } | { personIds: string[] }) {
  try { await refreshSharedPaybacksAfterOwnerChange(context.workspace.id, change); }
  catch (cause) { logError("server", "payback_review_could_not_refresh", "Could not refresh payback review after a change over MCP", cause, { workspaceId: context.workspace.id }); }
}

export const transactions: McpArea = {
  transactions_list: listTool({ description: "Transactions, newest first, page by page, with the version each edit needs. Filters combine. To find one from a loose name or an amount, use transactions_search",
    input: listInput.extend({ from: day.optional(), to: day.optional(), account: byName.optional(), category: byName.optional(), merchant: byName.optional(), uncategorized: z.boolean().optional(), text: z.string().trim().min(2).max(100).optional(),
      status: z.enum(["posted", "pending"]).optional(), kind: z.enum(["ordinary", "transfer", "refund"]).optional() }), scopes: ["transactions"],
    run: async (input, context) => {
      const [account, category, merchant] = await Promise.all([input.account ? accountOf(context, input.account) : null, input.category ? categoryOf(context, input.category) : null, input.merchant ? merchantOf(context, input.merchant) : null]);
      const { rows, nextCursor } = await page(input, (from, to) => {
        let query = context.supabase.from("transactions").select(ROW).eq("workspace_id", context.workspace.id).neq("status", "voided");
        if (input.from) query = query.gte("posted_on", input.from);
        if (input.to) query = query.lte("posted_on", input.to);
        if (account) query = query.eq("account_id", account.id);
        if (category) query = query.eq("category_id", category.id);
        if (merchant) query = query.eq("merchant_id", merchant.id);
        if (input.uncategorized) query = query.is("category_id", null);
        if (input.text) query = query.ilike("description", containingText(input.text));
        if (input.status) query = query.eq("status", input.status);
        if (input.kind) query = query.eq("kind", input.kind);
        return query.order("posted_on", { ascending: false }).order("id", { ascending: false }).range(from, to);
      });
      return { transactions: rows, nextCursor };
    } }),
  transactions_history: listTool({ description: "Every recorded change to one transaction, newest first", input: z.object({ transaction_id: id }).strict(), scopes: ["transactions"],
    run: async ({ transaction_id }, { supabase, workspace }) => ({ changes: checked(await supabase.from("correction_events").select("id, created_at, origin, before, after, undone").eq("workspace_id", workspace.id).eq("transaction_id", transaction_id).order("created_at", { ascending: false }).limit(50)) }) }),
  transactions_create: writeTool({ description: "Add a transaction by hand", input: z.object({ account: byName, date: day, description: z.string().trim().min(1).max(500), amount, direction, category: byName.optional(), note: z.string().max(2000).default(""), status: z.enum(["posted", "pending"]).default("posted") }).strict(), scopes: ["accounts", "transactions"],
    plan: async (input, context) => {
      const account = await accountOf(context, input.account), category = input.category ? await categoryOf(context, input.category) : null, value = signed(input.amount, account.currency_code, input.direction);
      return { title: `Add ${input.description} ${money(context, value, account.currency_code)}`, detail: [input.date, account.name, category?.name].filter(Boolean).join(" · "),
        run: async requestId => {
          const created = checked(await context.supabase.rpc("create_manual_transaction", { p_account_id: account.id, p_posted_on: input.date, p_description: input.description, p_amount_minor: value.toString(),
            p_status: input.status, p_category_id: category?.id ?? null, p_note: input.note, p_request_id: requestId }));
          const entry = z.object({ id, entryId: id }).parse(created);
          await refreshPaybacks(context, { paymentId: entry.id });
          const { version: entryVersion } = checked(await context.supabase.from("manual_transaction_entries").select("version").eq("workspace_id", context.workspace.id).eq("id", entry.entryId).single());
          const [row] = await versionsOf(context, [entry.id]);
          return { data: { transaction_id: entry.id, version: row?.version ?? 0 }, href: transactionLink(entry.id), undo: [{ rpc: "undo_manual_transaction", args: { p_entry_id: entry.entryId, p_entry_version: entryVersion, p_expected_version: row?.version ?? 0 } }] };
        } };
    } }),
  transactions_edit: writeTool({ description: "Set the category, merchant, tags or event of one transaction, or the same ones on up to 50", input: z.object({ transactions: picked, ...labels }).strict(), scopes: ["transactions"],
    plan: async (input, context) => {
      const [first, ...others] = input.transactions, { words, run } = await relabel(context, input.transactions, input);
      if (!first || others.length) return { title: `${input.transactions.length} transactions: ${words}`, href: "/money/transactions", run };
      const row = await transactionOf(context, first.id);
      return { title: `${row.description}: ${words}`, detail: `${row.posted_on} · ${money(context, row.amount_minor, row.currency_code)}`, href: transactionLink(row.id), run };
    } }),
  transactions_set_note: writeTool({ description: "Write or clear the note on a transaction", input: z.object({ ...target, note: z.string().max(2000) }).strict(), scopes: ["transactions"],
    plan: async (input, context) => {
      const row = await transactionOf(context, input.transaction_id), category = row.category_id ? await categoryOf(context, row.category_id) : null;
      return { title: `${input.note ? "Note" : "Clear the note"} on ${row.description}`, detail: input.note.slice(0, 200), href: transactionLink(row.id),
        run: async () => {
          const after = checked(await context.supabase.rpc("correct_transaction", { p_transaction_id: row.id, p_expected_version: input.version, p_category_name: category?.name ?? "", p_note: input.note }));
          const event = await latestCorrection(context, row.id), next = z.object({ version: z.number() }).parse(after).version;
          return { data: { transaction_id: row.id, version: next }, undo: [{ rpc: "undo_transaction_correction", args: { p_event_id: event.id, p_expected_version: next } }] };
        } };
    } }),
  transactions_split: writeTool({ description: "Split a transaction between categories. The parts must add up to the whole amount", scopes: ["transactions"],
    input: z.object({ ...target, parts: z.array(z.object({ amount, category: byName.optional(), note: z.string().trim().max(500).default("") }).strict()).min(2).max(20) }).strict(),
    plan: async (input, context) => {
      const row = await transactionOf(context, input.transaction_id), out = row.amount_minor.startsWith("-");
      const parts = await Promise.all(input.parts.map(async part => { positive(part.amount, row.currency_code); return { amount: `${out ? "-" : ""}${part.amount}`, categoryId: part.category ? (await categoryOf(context, part.category)).id : null, note: part.note }; }));
      const children = splitInput(parts, row.currency_code, BigInt(row.amount_minor));
      return { title: `Split ${row.description} in ${children.length}`, detail: children.map(child => money(context, child.amount_minor, row.currency_code)).join(" · "), href: transactionLink(row.id),
        run: async requestId => {
          done(await context.supabase.rpc("split_transaction", { p_transaction_id: row.id, p_expected_version: input.version, p_children: children, p_request_id: requestId }));
          const [now] = await versionsOf(context, [row.id]), set = await recordedAs(context, "transaction_split_sets", requestId);
          return { data: { transaction_id: row.id, version: now?.version }, undo: [{ rpc: "undo_transaction_splits", args: { p_set_id: set, p_expected_version: now?.version } }] };
        } };
    } }),
  transactions_split_with_people: writeTool({ description: "Split a payment with people, who then owe their share. The rest stays the owner's", scopes: ["transactions", "planning"],
    input: z.object({ ...target, shares: z.array(z.object({ person: byName.describe("A person's name, created when new"), amount }).strict()).min(1).max(19), own_category: byName.optional() }).strict(),
    plan: async (input, context) => {
      const own = input.own_category ? (await categoryOf(context, input.own_category)).name : undefined;
      const draft = await resolveSharedSplitDraft(context, { transactionId: input.transaction_id, shares: input.shares.map(share => ({ personName: share.person, amount: share.amount })), ownCategory: own });
      return { title: `Split ${draft.transaction.description} with ${draft.people.map(person => person.personName).join(", ")}`, href: transactionLink(input.transaction_id),
        detail: draft.people.map(person => `${person.personName} ${money(context, person.amountMinor.replace("-", ""), draft.transaction.currencyCode)}`).join(" · "),
        run: async requestId => {
          const applied = await applySharedSplitProposal(context, requestId, { ...draft.payload, transactionVersion: input.version });
          const [now] = await versionsOf(context, [input.transaction_id]);
          const shares = await listSharedExpenseShares(context.supabase, context.workspace.id, { transactionId: input.transaction_id });
          return { data: { transaction_id: input.transaction_id, version: now?.version, people: shares.map(share => ({ person_id: share.personId, name: share.personName, open_minor: share.openMinor, currency_code: share.currencyCode })) },
            undo: [{ rpc: "undo_transaction_splits", args: { p_set_id: applied.setId, p_expected_version: now?.version } }] };
        } };
    } }),
  transactions_link: writeTool({ description: "Link two transactions: transfer (first the money out, then the money in) or refund (first the refund, then the original payment)", scopes: ["transactions"],
    input: z.object({ kind: z.enum(["transfer", "refund"]), ...target, other_transaction_id: id, other_version: version }).strict(),
    plan: async (input, context) => {
      const [first, second] = await Promise.all([transactionOf(context, input.transaction_id), transactionOf(context, input.other_transaction_id)]);
      return { title: input.kind === "transfer" ? `Link ${first.description} and ${second.description} as a transfer` : `Mark ${first.description} as a refund of ${second.description}`,
        detail: `${money(context, first.amount_minor, first.currency_code)} · ${money(context, second.amount_minor, second.currency_code)}`, href: transactionLink(first.id),
        run: async requestId => {
          done(await context.supabase.rpc("link_transactions", { p_operation: input.kind, p_primary_id: first.id, p_expected_version: input.version, p_other_id: second.id, p_other_version: input.other_version, p_fx_rate_id: null, p_fees: [], p_request_id: requestId }));
          const link = await recordedAs(context, "transaction_links", requestId), now = await versionsOf(context, input.kind === "transfer" ? [first.id, second.id] : [first.id]);
          return { data: { transactions: now }, undo: [{ rpc: "undo_transaction_link", args: { p_link_id: link, p_rows: now } }] };
        } };
    } }),
  transactions_unlink: writeTool({ description: "Remove the transfer or refund link from a transaction", input: z.object(target).strict(), scopes: ["transactions"],
    plan: async (input, context) => {
      const row = await transactionOf(context, input.transaction_id);
      if (!row.transfer_id && !row.refund_of_id) throw new Error("This transaction has no transfer or refund link");
      return { title: `Unlink ${row.description}`, detail: row.posted_on, href: transactionLink(row.id),
        run: async () => {
          const link = await context.supabase.from("transaction_links").select("id, primary_transaction_id, counterpart_transaction_id, operation").eq("workspace_id", context.workspace.id).is("undone_at", null)
            .or(`primary_transaction_id.eq.${row.id},and(operation.eq.transfer,counterpart_transaction_id.eq.${row.id})`).maybeSingle();
          done(link);
          if (!link.data) { done(await context.supabase.rpc("clear_transaction_link", { p_transaction_id: row.id, p_expected_version: input.version })); return {}; }
          if (row.version !== input.version) throw new Error("Transaction changed; read it again first");
          const ids = link.data.operation === "transfer" ? [link.data.primary_transaction_id, link.data.counterpart_transaction_id] : [link.data.primary_transaction_id];
          done(await context.supabase.rpc("undo_transaction_link", { p_link_id: link.data.id, p_rows: await versionsOf(context, ids) }));
          return {};
        } };
    } }),
  transactions_counts_as: writeTool({ description: "Say what one payment counts as: earned, back (returned money, taken off spending) or neither (left out of both). Money out is spent or neither. For every payment of a payee, answer its question with inbox_answer", scopes: ["transactions"],
    input: z.object({ ...target, counts_as: z.enum(["earned", "back", "neither", "spent"]) }).strict(),
    plan: async (input, context) => {
      const row = await transactionOf(context, input.transaction_id);
      return { title: `${row.description}: ${MEANING_LABELS[input.counts_as]}`, detail: row.posted_on, href: transactionLink(row.id),
        run: async () => {
          const { version: next } = checked(await context.supabase.rpc("set_payment_meaning", { p_transaction_id: row.id, p_expected_version: input.version, p_meaning: input.counts_as }));
          const event = await latestCorrection(context, row.id);
          return { data: { transaction_id: row.id, version: next }, undo: [{ rpc: "undo_transaction_correction", args: { p_event_id: event.id, p_expected_version: next } }] };
        } };
    } }),
  transactions_settle_kind: writeTool({ description: "Settle an unclear transaction (review_reasons is not empty) as ordinary, refund or transfer", scopes: ["transactions"],
    input: z.object({ ...target, kind: z.enum(["ordinary", "refund", "transfer"]), fee_included: z.boolean().default(false).describe("The booked amount already includes the fee") }).strict(),
    plan: async (input, context) => {
      const row = await transactionOf(context, input.transaction_id);
      return { title: `Treat ${row.description} as ${input.kind === "ordinary" ? "an ordinary payment" : `a ${input.kind}`}`, detail: row.posted_on, href: transactionLink(row.id),
        run: async () => {
          const settled = z.object({ eventId: id, version: z.number() }).parse(checked(await context.supabase.rpc("resolve_transaction_classification", { p_transaction_id: row.id, p_expected_version: input.version, p_kind: input.kind, p_fee_included: input.fee_included })));
          return { data: { transaction_id: row.id, version: settled.version }, undo: [{ rpc: "undo_transaction_classification", args: { p_event_id: settled.eventId, p_expected_version: settled.version } }] };
        } };
    } }),
  transactions_release_pending: writeTool({ description: "Say what became of a pending payment that never cleared by itself: booked as another transaction (settled_by), or canceled. It then stops counting as money on hold", scopes: ["accounts", "transactions"],
    input: z.object({ ...target, settled_by: z.object({ transaction_id: id, version }).strict().optional().describe("The booked payment it became; leave out when it was canceled"), amount: amount.optional().describe("The part to release; everything still on hold by default"), note: z.string().trim().min(1).max(500) }).strict(),
    plan: async (input, context) => {
      const row = await transactionOf(context, input.transaction_id), booked = input.settled_by ? await transactionOf(context, input.settled_by.transaction_id) : null;
      const released = releasedPendingMinor(await loadPendingResolutions(context.supabase, context.workspace.id, row.id)), open = -BigInt(row.amount_minor) - released;
      if (row.status !== "pending" || open <= 0n) throw new Error("Nothing is on hold for this transaction");
      const value = input.amount ? positive(input.amount, row.currency_code) : open;
      return { title: `Release ${money(context, value, row.currency_code)} on hold for ${row.description}`, detail: booked ? `Booked as ${booked.description} on ${booked.posted_on}` : "Canceled", href: transactionLink(row.id),
        run: async requestId => {
          const resolved = z.object({ resolutionId: id }).parse(checked(await context.supabase.rpc("resolve_pending_hold", { p_pending_id: row.id, p_expected_version: input.version, p_expected_released_minor: released.toString(),
            p_posted_id: booked?.id ?? null, p_posted_version: input.settled_by?.version ?? null, p_released_minor: value.toString(), p_note: input.note, p_request_id: requestId })));
          return { data: { transaction_id: row.id, released_minor: value.toString(), currency_code: row.currency_code }, undo: [{ rpc: "undo_pending_hold_resolution", args: { p_resolution_id: resolved.resolutionId } }] };
        } };
    } }),
  transactions_undo_last: writeTool({ description: "Undo the latest change to a transaction, whoever made it. For your own changes use history_undo", input: z.object(target).strict(), scopes: ["transactions"], destructive: true,
    plan: async (input, context) => {
      const row = await transactionOf(context, input.transaction_id);
      return { title: `Undo the last change to ${row.description}`, detail: row.posted_on, href: transactionLink(row.id),
        run: async () => {
          const event = await latestCorrection(context, row.id);
          const after = z.object({ operation: z.string().nullish(), link_id: id.nullish(), split_set_id: id.nullish(), batch_id: id.nullish() }).parse(event.after), args = { p_event_id: event.id, p_expected_version: input.version };
          if (after.operation === "verified_link" || after.operation === "own_account_transfer") throw new Error("Use transactions_unlink for a transfer or refund link");
          if (after.batch_id) await undoAnswer(context.supabase, context.workspace.id, after.batch_id);
          else if (after.operation === "split" && after.split_set_id) done(await context.supabase.rpc("undo_transaction_splits", { p_set_id: after.split_set_id, p_expected_version: input.version }));
          else if (after.operation === "classification_review") done(await context.supabase.rpc("undo_transaction_classification", args));
          else if (after.operation === "metadata") done(await context.supabase.rpc("undo_transaction_metadata", args));
          else done(await context.supabase.rpc("undo_transaction_correction", args));
          return {};
        } };
    } }),
};

const VIEW = "transaction_view" as const;
const viewFilters = z.object({ text: z.string().trim().min(1).max(200), from: day, to: day, account: byName, category: byName.describe("Name or id, or none for uncategorized"), merchant: byName.describe("Name or id, or none for unknown"), status: z.enum(["posted", "pending"]), kind: z.enum(["ordinary", "transfer", "refund"]),
  direction: z.enum(["income", "outflow"]), tag: z.string().trim().toLowerCase().min(1).max(40), event: z.string().trim().min(1).max(120), min_minor: z.string().regex(/^\d{1,18}$/), max_minor: z.string().regex(/^\d{1,18}$/) }).partial().strict();

async function storedFilters(context: McpContext, { text, account, category, merchant, event, min_minor, max_minor, ...same }: z.infer<typeof viewFilters>) {
  const [accountId, categoryId, merchantId] = await Promise.all([account && accountOf(context, account), category && category !== "none" && categoryOf(context, category), merchant && merchant !== "none" && merchantOf(context, merchant)].map(async item => (await item || undefined)?.id));
  return given({ ...same, q: text, accountId, categoryId, uncategorized: category === "none" || undefined, merchantId, merchantUnknown: merchant === "none" || undefined, eventName: event, minAmountMinor: min_minor, maxAmountMinor: max_minor });
}

export const views: McpArea = {
  views_list: listTool({ description: "The owner's saved transaction filters", input: listInput, scopes: ["transactions"],
    run: async (input, { supabase, workspace }) => {
      const { rows, nextCursor } = await page(input, (from, to) => supabase.from("transaction_views").select("id, name, filters, version").eq("workspace_id", workspace.id).is("removed_at", null).order("name").order("id").range(from, to));
      return { views: rows, nextCursor };
    } }),
  views_save: writeTool({ description: "Save a transaction filter under a name, or rename, change or remove a saved one", scopes: ["transactions"],
    input: z.object({ view_id: id.optional().describe("Leave out to save a new one"), version: version.optional().describe("Needed with view_id"), name: z.string().trim().min(1).max(80).optional(), filters: viewFilters.optional().describe("Replaces all filters"), removed: z.boolean().optional() }).strict(),
    plan: async (input, context) => {
      const { supabase, workspace } = context, filters = input.filters && await storedFilters(context, input.filters), viewLink = (viewId: string) => `/money/transactions?view=${viewId}`;
      if (!input.view_id) {
        const { name } = input;
        if (!name || !filters || input.removed !== undefined) throw new Error("A new view needs a name and filters");
        return { title: `Save the view ${name}`,
          run: async requestId => {
            insertedOnce(await supabase.from("transaction_views").insert({ id: requestId, workspace_id: workspace.id, name, filters }));
            return { data: { view_id: requestId, version: 1 }, href: viewLink(requestId), undo: [{ tool: "views_save", input: { view_id: requestId, version: 1, removed: true } }] };
          } };
      }
      const viewId = input.view_id, patch = changed({ name: input.name, filters, removed: input.removed });
      const view = found(await supabase.from("transaction_views").select("name, version").eq("workspace_id", workspace.id).eq("id", viewId).maybeSingle(), "View");
      return { title: `${patch.removed ? "Remove" : "Change"} the view ${view.name}`, href: patch.removed ? "/money/transactions" : viewLink(viewId),
        run: async requestId => {
          done(await supabase.rpc("edit_money_metadata", { p_entity_type: VIEW, p_id: viewId, p_expected_version: input.version ?? view.version, p_patch: patch, p_request_id: requestId }));
          return { data: { view_id: viewId }, undo: [await undoEvent(context, "undo_money_metadata", "money_metadata_events", requestId, "transaction_views", viewId)] };
        } };
    } }),
};
