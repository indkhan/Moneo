"use server";

import { safely, type SafeState } from "@/lib/safe-action";
import { redirect } from "next/navigation";
import { requireWorkspace } from "@/lib/auth";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { bulkInput, directedAmount, splitInput, versionedRows } from "@/lib/finance/transaction-input";
import type { ExpensePerson } from "@/lib/finance/shared-expense-types";
import { createSharedExpensePerson, listSharedExpensePeople, listSharedExpenseShares } from "@/lib/finance/shared-expenses";
import { stableId } from "@/lib/import/row";
import { buildPeopleSplit, recentCompany } from "../shared-expenses/share-view";
import { refreshSharedPaybacksAfterOwnerChange } from "@/lib/organize/shared-payback-review";
import { logError } from "@/lib/log";
import { similarRows } from "./similar";
import { categoryByName } from "@/lib/category-by-name";
import { undoAnswer } from "@/lib/organize/owner";
import { readableError } from "@/lib/readable-error";

const uuidPattern = /^[0-9a-f-]{36}$/i;

function linkInput(form: FormData) {
  const id = String(form.get("id") ?? "");
  const version = Number(form.get("version"));
  if (!uuidPattern.test(id) || !Number.isSafeInteger(version)) throw new Error("Invalid correction");
  return { id, version };
}
function returnPath(form: FormData) {
  const query = String(form.get("query") ?? "");
  const params = new URLSearchParams(query);
  params.delete("transaction");
  return `/money/transactions?${params}`;
}

const quickEdit = z.object({
  id: z.uuid(), version: z.coerce.number().int().min(0).max(2147483647), requestId: z.uuid(),
  category: z.string().trim().max(100), originalCategory: z.string().trim().max(100),
  note: z.string().max(2000), originalNote: z.string().max(2000),
  merchant: z.union([z.uuid(), z.literal("")]), originalMerchant: z.union([z.uuid(), z.literal("")]),
});

export async function quickEditTransaction(form: FormData) {
  const { supabase } = await requireWorkspace();
  const input = quickEdit.parse(Object.fromEntries(["id", "version", "requestId", "category", "originalCategory", "note", "originalNote", "merchant", "originalMerchant"]
    .map(key => [key, String(form.get(key) ?? "")])));
  let version = input.version;
  if (input.category !== input.originalCategory || input.note !== input.originalNote) {
    const { data, error } = await supabase.rpc("correct_transaction", {
      p_transaction_id: input.id, p_expected_version: version, p_category_name: input.category, p_note: input.note,
    });
    if (error) throw new Error(error.message);
    version = z.number().int().parse((data as { version: number }).version);
  }
  if (input.merchant !== input.originalMerchant) {
    const { error } = await supabase.rpc("bulk_edit_transactions", {
      p_rows: [{ id: input.id, version }], p_patch: { merchant_id: input.merchant || null }, p_request_id: input.requestId,
    });
    if (error) throw new Error(error.message);
  }
  revalidatePath("/", "layout");
  redirect(`${returnPath(form)}&transaction=${input.id}`);
}

const categoryChange = z.object({
  id: z.uuid(), version: z.number().int().min(0).max(2147483647), category: z.string().trim().max(100), note: z.string().max(2000),
});

export async function setTransactionCategory(change: z.input<typeof categoryChange>): Promise<{ version: number } | { error: string }> {
  const { supabase } = await requireWorkspace();
  const input = categoryChange.parse(change);
  const { data, error } = await supabase.rpc("correct_transaction", {
    p_transaction_id: input.id, p_expected_version: input.version, p_category_name: input.category, p_note: input.note,
  });
  if (error) return { error: error.message };
  revalidatePath("/", "layout");
  return z.object({ version: z.number().int() }).parse(data);
}

export async function undoCorrection(form: FormData) {
  const { supabase, workspace } = await requireWorkspace();
  const eventId = String(form.get("eventId") ?? "");
  const transactionId = String(form.get("transactionId") ?? "");
  const version = Number(form.get("version"));
  if (!/^[0-9a-f-]{36}$/i.test(eventId) || !/^[0-9a-f-]{36}$/i.test(transactionId) || !Number.isSafeInteger(version)) throw new Error("Invalid correction");
  const { data: event, error: lookupError } = await supabase.from("correction_events").select("after")
    .eq("workspace_id", workspace.id).eq("id", eventId).maybeSingle();
  if (lookupError || !event) throw new Error("Correction not found");
  const operation = (event.after as { operation?: string }).operation;
  const batchId = (event.after as { batch_id?: string }).batch_id;
  if (operation === 'metadata' && batchId) {
    const {data: review,error: reviewError} = await supabase.from('organization_reviews').select('id')
      .eq('workspace_id',workspace.id).eq('batch_id',z.uuid().parse(batchId)).maybeSingle();
    if (reviewError) throw new Error(reviewError.message);
    if (review) redirect('/money/organization?review='+review.id);
  }
  const procedure = operation === "metadata" ? "undo_transaction_metadata" : operation === "classification_review" ? "undo_transaction_classification" : "undo_transaction_correction";
  const { error } = operation === "verified_link"
    ? await supabase.rpc("undo_transaction_link", { p_link_id:z.uuid().parse((event.after as { link_id?:string }).link_id), p_rows:versionedRows.max(2).parse(JSON.parse(z.string().max(500).parse(form.get("rows")))) })
    : operation === "own_account_transfer"
    ? await undoOwnAccountTransfer(supabase, workspace.id, eventId, version, (event.after as { identifier_id?: string | null }).identifier_id)
    : operation === "split"
    ? await supabase.rpc("undo_transaction_splits", { p_set_id: z.uuid().parse((event.after as { split_set_id?: string }).split_set_id), p_expected_version: version })
    : await supabase.rpc(procedure, { p_event_id: eventId, p_expected_version: version });
  if (error) throw new Error(error.message);
  revalidatePath("/", "layout");
  redirect(`${returnPath(form)}&transaction=${transactionId}`);
}

const version = z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(0).max(2147483647));

async function verifiedLink(form: FormData) {
  const { supabase } = await requireWorkspace();
  z.literal("true").parse(form.get("confirmed"));
  const fees = z.array(z.object({ transaction_id: z.uuid(), fee_minor: z.string().regex(/^\d{1,19}$/).refine(value => BigInt(value)>0n && BigInt(value)<=9223372036854775807n), treatment:z.enum(["included","additional"]), category_id:z.uuid().nullable(), note:z.string().trim().min(1).max(500) }).strict()).max(2).parse(JSON.parse(z.string().max(4000).parse(form.get("fees"))));
  const { error } = await supabase.rpc("link_transactions", { p_operation:z.enum(["transfer","refund"]).parse(form.get("operation")),
    p_primary_id:z.uuid().parse(form.get("id")), p_expected_version:version.parse(form.get("version")), p_other_id:z.uuid().parse(form.get("otherId")),
    p_other_version:version.parse(form.get("otherVersion")), p_fx_rate_id:form.get("fxRateId")?z.uuid().parse(form.get("fxRateId")):null,
    p_fees:fees, p_request_id:z.uuid().parse(form.get("requestId")) });
  if(error) throw new Error(error.message);
  revalidatePath("/", "layout"); redirect(`${returnPath(form)}&transaction=${z.uuid().parse(form.get("id"))}`);
}

async function undoVerifiedLink(form: FormData) {
  const { supabase } = await requireWorkspace();
  const { error } = await supabase.rpc("undo_transaction_link", { p_link_id:z.uuid().parse(form.get("linkId")), p_rows:versionedRows.max(2).parse(JSON.parse(z.string().max(500).parse(form.get("rows")))) });
  if(error) throw new Error(error.message);
  revalidatePath("/", "layout"); redirect(`${returnPath(form)}&transaction=${z.uuid().parse(form.get("id"))}`);
}

async function createManualTransaction(form: FormData) {
  const { supabase, workspace } = await requireWorkspace();
  const accountId = z.uuid().parse(form.get("accountId"));
  const { data: account, error: accountError } = await supabase.from("accounts").select("currency_code")
    .eq("workspace_id", workspace.id).eq("id", accountId).maybeSingle();
  if (accountError || !account) throw new Error("Account not found");
  const amount = directedAmount(z.string().parse(form.get("amount")), z.enum(["out", "in"]).parse(form.get("direction")), account.currency_code);
  if (!amount) throw new Error("Enter an amount above zero");
  const { data, error } = await supabase.rpc("create_manual_transaction", {
    p_account_id: accountId, p_posted_on: z.iso.date().parse(form.get("postedOn")),
    p_description: z.string().trim().min(1).max(500).parse(form.get("description")), p_amount_minor: amount.toString(),
    p_status: z.enum(["posted", "pending"]).parse(form.get("status")),
    p_category_id: form.get("categoryId") ? z.uuid().parse(form.get("categoryId")) : null,
    p_note: z.string().max(2000).parse(form.get("note") ?? ""), p_request_id: z.uuid().parse(form.get("requestId")),
  });
  if (error) throw new Error(error.message);
  let refreshFailed = false;
  if (data.id) {
    try {
      await refreshSharedPaybacksAfterOwnerChange(workspace.id, { paymentId: data.id });
    } catch (error) {
      refreshFailed = true;
      logError("server", "payback_review_could_not_refresh", "Could not refresh payback review after saving a transaction", error, { workspaceId: workspace.id });
    }
  }
  revalidatePath("/", "layout");
  redirect(data.id ? `/money/transactions?transaction=${z.uuid().parse(data.id)}${refreshFailed ? "&paybackRefresh=failed" : ""}` : "/money/transactions");
}

async function undoManualTransaction(form: FormData) {
  const { supabase } = await requireWorkspace();
  const { error } = await supabase.rpc("undo_manual_transaction", {
    p_entry_id: z.uuid().parse(form.get("entryId")), p_entry_version: version.parse(form.get("entryVersion")), p_expected_version: version.parse(form.get("version")),
  });
  if (error) throw new Error(error.message);
  revalidatePath("/", "layout");
  redirect(`/money/transactions?undone=${z.uuid().parse(form.get("entryId"))}`);
}

async function restoreManualTransaction(form: FormData) {
  const { supabase } = await requireWorkspace();
  const { data, error } = await supabase.rpc("restore_manual_transaction", {
    p_entry_id: z.uuid().parse(form.get("entryId")), p_entry_version: version.parse(form.get("entryVersion")),
  });
  if (error) throw new Error(error.message);
  revalidatePath("/", "layout");
  redirect(`/money/transactions?transaction=${z.uuid().parse(data)}`);
}

async function applyCategoryToSimilar(form: FormData) {
  const { supabase, workspace } = await requireWorkspace();
  const id = z.uuid().parse(form.get("id"));
  const { data: row, error } = await supabase.from("transactions").select("id, description, category_id").eq("workspace_id", workspace.id).eq("id", id).single();
  if (error) throw new Error(error.message);
  const { key, rows } = await similarRows(supabase, workspace.id, row);
  for (let start = 0; start < rows.length; start += 50) {
    const first = start === 0;
    const created = await supabase.rpc("create_organization_review", { p_rows: rows.slice(start, start + 50).map(other => ({ id: other.id, version: other.version })),
      p_patch: { category_id: row.category_id }, p_merchant_name: null, p_rule_key: first ? key : null, p_evidence: [], p_request_id: crypto.randomUUID() });
    if (created.error) throw new Error(created.error.message);
    const applied = await supabase.rpc("apply_organization_review", { p_review_id: created.data.id, p_save_rule: first });
    if (applied.error) throw new Error(applied.error.message);
  }
  revalidatePath("/", "layout");
  redirect(`${returnPath(form)}&transaction=${id}`);
}

async function saveBulkEdit(form: FormData) {
  const { supabase, workspace } = await requireWorkspace();
  let value = form.get("value");
  const newCategory = z.string().trim().max(100).parse(form.get("newCategory") ?? "");
  if (form.get("mode") === "category" && newCategory && form.get("confirmed") === "true") {
    value = (await categoryByName(supabase, workspace.id, newCategory)).id;
  }
  const input = bulkInput({ rows: JSON.parse(z.string().max(10000).parse(form.get("rows"))),
    requestId: form.get("requestId"), confirmed: form.get("confirmed"), mode: form.get("mode"), value });
  const { error } = await supabase.rpc("bulk_edit_transactions", { p_rows: input.rows, p_patch: input.patch, p_request_id: input.requestId });
  if (error) throw new Error(error.message);
  revalidatePath("/", "layout");
}

export async function bulkEditTransactions(form: FormData) {
  await saveBulkEdit(form);
  redirect(returnPath(form));
}

export async function undoBulkEdit(requestId: string): Promise<{ error?: string }> {
  try {
    const { supabase, workspace } = await requireWorkspace();
    const batch = await supabase.from("transaction_batches").select("id").eq("workspace_id", workspace.id).eq("request_id", z.uuid().parse(requestId)).single();
    if (batch.error) throw new Error(batch.error.message);
    await undoAnswer(supabase, workspace.id, batch.data.id);
    revalidatePath("/", "layout");
    return {};
  } catch (cause) { return { error: readableError(cause) }; }
}

async function undoTransactionBatch(form: FormData) {
  const { supabase } = await requireWorkspace();
  const rows = versionedRows.parse(JSON.parse(z.string().max(10000).parse(form.get("rows"))));
  const { error } = await supabase.rpc("undo_transaction_batch", { p_batch_id: z.uuid().parse(form.get("batchId")), p_rows: rows });
  if (error) throw new Error(error.message);
  revalidatePath("/", "layout");
  redirect(returnPath(form));
}

async function markRefund(form: FormData) {
  const { supabase } = await requireWorkspace();
  const { id, version } = linkInput(form);
  const rawOriginal = String(form.get("originalId") ?? "");
  const originalId = rawOriginal === "" ? null : rawOriginal;
  if (originalId !== null && (!uuidPattern.test(originalId) || originalId === id)) throw new Error("Select a valid original transaction");
  const { error } = await supabase.rpc("mark_transaction_refund", {
    p_transaction_id: id,
    p_expected_version: version,
    p_original_id: originalId,
  });
  if (error) throw new Error(error.message);
  revalidatePath("/", "layout");
  redirect(`${returnPath(form)}&transaction=${id}`);
}

async function undoOwnAccountTransfer(supabase: Awaited<ReturnType<typeof requireWorkspace>>["supabase"], workspaceId: string, eventId: string, version: number, identifierId?: string | null) {
  const confirmed = identifierId ? await supabase.from("own_account_identifiers").select("id").eq("workspace_id", workspaceId).eq("id", identifierId).eq("confirmed", true).maybeSingle() : undefined;
  if (confirmed?.error) return { error: confirmed.error };
  return confirmed?.data ? supabase.rpc("undo_own_account_confirmation", { p_identifier_id: confirmed.data.id }) : supabase.rpc("undo_own_account_transfer", { p_event_id: eventId, p_expected_version: version });
}

async function markOwnAccountTransfer(form: FormData) {
  const { supabase } = await requireWorkspace();
  const { id, version } = linkInput(form);
  const { error } = await supabase.rpc("mark_own_account_transfer", { p_transaction_id: id, p_expected_version: version, p_identifier_id: z.uuid().parse(form.get("identifierId")) });
  if (error) throw new Error(error.message);
  revalidatePath("/", "layout");
  redirect(`${returnPath(form)}&transaction=${id}`);
}

async function clearLink(form: FormData) {
  const { supabase, workspace } = await requireWorkspace();
  const { id, version } = linkInput(form);
  const receipt=await supabase.from("transaction_links").select("id").eq("workspace_id",workspace.id).is("undone_at",null)
    .or(`primary_transaction_id.eq.${id},and(operation.eq.transfer,counterpart_transaction_id.eq.${id})`).maybeSingle();
  if(receipt.error) throw new Error(receipt.error.message);
  if(receipt.data) {
    const {error}=await supabase.rpc("undo_transaction_link",{p_link_id:receipt.data.id,p_rows:versionedRows.max(2).parse(JSON.parse(z.string().max(500).parse(form.get("rows"))))});
    if(error) throw new Error(error.message);
    revalidatePath("/", "layout"); redirect(`${returnPath(form)}&transaction=${id}`);
  }
  const { error } = await supabase.rpc("clear_transaction_link", {
    p_transaction_id: id,
    p_expected_version: version,
  });
  if (error) throw new Error(error.message);
  revalidatePath("/", "layout");
  redirect(`${returnPath(form)}&transaction=${id}`);
}

const splitRow = z.object({
  amount: z.string().trim().max(30), categoryId: z.uuid().nullable(), note: z.string().trim().max(500),
  personId: z.uuid().nullable().optional(), personName: z.string().trim().min(1).max(100).optional(),
}).strict();

type Company = { personId?: string | null; personName?: string };

function savedCompany(rows: Company[], people: ExpensePerson[]) {
  const seen = new Set<string>();
  return rows.map(row => {
    const saved = row.personId ? people.find(person => person.id === row.personId) : people.find(person => person.name.toLowerCase() === row.personName?.toLowerCase());
    if (row.personId && !saved) throw new Error("That person isn't in your contacts. Pick a saved contact or enter a new name");
    const name = saved?.name ?? row.personName ?? "";
    if (seen.has(name.toLowerCase())) throw new Error("Name each person once");
    seen.add(name.toLowerCase());
    return { id: saved?.id, name };
  });
}

async function lookForPaybacks(workspaceId: string, personIds: string[]): Promise<boolean> {
  try { await refreshSharedPaybacksAfterOwnerChange(workspaceId, { personIds }); return true; }
  catch (error) {
    logError("server", "payback_review_could_not_refresh", "Could not refresh payback review after saving a split", error, { workspaceId });
    return false;
  }
}

export async function splitTransaction(form: FormData) {
  const { supabase, workspace } = await requireWorkspace();
  const id = z.uuid().parse(form.get("id"));
  if (form.get("confirmed") !== "true") throw new Error("Preview the allocations before confirming");
  const expectedVersion = version.parse(form.get("version"));
  const requestId = z.uuid().parse(form.get("requestId"));
  const { data: parent, error: lookupError } = await supabase.from("transactions").select("amount_minor::text, currency_code")
    .eq("workspace_id", workspace.id).eq("id", id).maybeSingle();
  if (lookupError || !parent) throw new Error("Transaction not found");
  const rawRows = z.array(splitRow).min(1).max(20).parse(JSON.parse(z.string().max(30000).parse(form.get("children"))));
  const parentMinor = BigInt(parent.amount_minor), withPeople = rawRows.filter(row => row.personId || row.personName);
  if (rawRows.length < 2 && !withPeople.length) throw new Error("Add a second part");
  if (withPeople.length && parentMinor >= 0n) throw new Error("People splits are for money out, like a shared purchase");
  if (withPeople.some(row => row.categoryId)) throw new Error("A person's share has no category. Your share carries the category");
  const contacts = withPeople.length ? savedCompany(withPeople, await listSharedExpensePeople(supabase, workspace.id)) : [];
  splitInput(rawRows.map(({ amount, categoryId, note }) => ({ amount, categoryId, note })), parent.currency_code, parentMinor);
  const personIds = await Promise.all(contacts.map(async contact => contact.id ?? (await createSharedExpensePerson(supabase, contact.name)).id));
  const allocations = splitInput(rawRows.map(row => ({ amount: row.amount, categoryId: row.categoryId, note: row.note, personId: personIds[withPeople.indexOf(row)] ?? null })), parent.currency_code, parentMinor);
  const { error } = await supabase.rpc("split_transaction", { p_transaction_id: id, p_expected_version: expectedVersion,
    p_children: allocations, p_request_id: requestId });
  if (error) throw new Error(error.message);
  const refreshFailed = personIds.length > 0 && !await lookForPaybacks(workspace.id, personIds);
  revalidatePath("/", "layout");
  redirect(`${returnPath(form)}&transaction=${id}${refreshFailed ? "&paybackRefresh=failed" : ""}`);
}

async function undoTransactionSplits(form: FormData) {
  const { supabase } = await requireWorkspace();
  const { error } = await supabase.rpc("undo_transaction_splits", { p_set_id: z.uuid().parse(form.get("setId")), p_expected_version: version.parse(form.get("version")) });
  if (error) throw new Error(error.message);
  revalidatePath("/", "layout");
  redirect(`${returnPath(form)}&transaction=${z.uuid().parse(form.get("id"))}`);
}

export async function getCompany() {
  const { supabase, workspace } = await requireWorkspace();
  const [shares, people] = await Promise.all([listSharedExpenseShares(supabase, workspace.id), listSharedExpensePeople(supabase, workspace.id)]);
  return recentCompany(shares, people);
}

const together = z.object({
  rows: z.array(z.object({ id: z.uuid(), version: z.number().int().min(0).max(2147483647) }).strict()).min(1).max(100),
  people: z.array(z.object({ personId: z.uuid().nullable(), personName: z.string().trim().min(1).max(100) }).strict()).min(1).max(19),
  withMe: z.boolean(), requestId: z.uuid(),
}).strict();

async function splitPayments(form: FormData) {
  const { supabase, workspace } = await requireWorkspace();
  const input = together.parse({ rows: JSON.parse(z.string().max(20000).parse(form.get("rows"))), people: JSON.parse(z.string().max(20000).parse(form.get("people"))), withMe: form.get("withMe") === "true", requestId: form.get("requestId") });
  const { data, error } = await supabase.from("transactions").select("id, description, amount_minor::text, currency_code, category_id").eq("workspace_id", workspace.id).in("id", input.rows.map(row => row.id));
  if (error) throw new Error(error.message);
  const payments = new Map(data.map(row => [row.id, row]));
  const contacts = savedCompany(input.people.map(person => person.personId ? { personId: person.personId } : person), await listSharedExpensePeople(supabase, workspace.id));
  const participants = await Promise.all(contacts.map(async contact => ({ name: contact.name, personId: contact.id ?? (await createSharedExpensePerson(supabase, contact.name)).id })));
  const people = participants.map(person => ({ id: person.personId, name: person.name })), refused: string[] = [];
  for (const row of input.rows) {
    const payment = payments.get(row.id);
    if (!payment) throw new Error("Transaction not found");
    try {
      const amountMinor = BigInt(payment.amount_minor);
      if (amountMinor >= 0n) throw new Error("only money out can be split");
      const { children } = buildPeopleSplit({ totalAbsMinor: -amountMinor, currency: payment.currency_code, withMe: input.withMe, meCategoryId: payment.category_id, participants, people });
      const split = await supabase.rpc("split_transaction", { p_transaction_id: row.id, p_expected_version: row.version, p_children: splitInput(children, payment.currency_code, amountMinor), p_request_id: stableId(`${input.requestId}:${row.id}`) });
      if (split.error) throw new Error(split.error.message);
    } catch (cause) { refused.push(`${payment.description}: ${cause instanceof Error ? cause.message : "not split"}`); }
  }
  if (refused.length < input.rows.length) await lookForPaybacks(workspace.id, participants.map(person => person.personId));
  revalidatePath("/", "layout");
  if (refused.length) throw new Error(`${input.rows.length - refused.length} of ${input.rows.length} split. ${refused.slice(0, 3).join(". ")}`);
}

export async function quickEditTransactionSafely(_state: SafeState, form: FormData) { return safely(form, quickEditTransaction); }
export async function undoCorrectionSafely(_state: SafeState, form: FormData) { return safely(form, undoCorrection); }
export async function verifiedLinkSafely(_state: SafeState, form: FormData) { return safely(form, verifiedLink); }
export async function undoVerifiedLinkSafely(_state: SafeState, form: FormData) { return safely(form, undoVerifiedLink); }
export async function splitPaymentsSafely(_state: SafeState, form: FormData) { return safely(form, splitPayments); }
export async function undoManualTransactionSafely(_state: SafeState, form: FormData) { return safely(form, undoManualTransaction); }
export async function restoreManualTransactionSafely(_state: SafeState, form: FormData) { return safely(form, restoreManualTransaction); }
export async function applyCategoryToSimilarSafely(_state: SafeState, form: FormData) { return safely(form, applyCategoryToSimilar); }
export async function undoTransactionBatchSafely(_state: SafeState, form: FormData) { return safely(form, undoTransactionBatch); }
export async function markRefundSafely(_state: SafeState, form: FormData) { return safely(form, markRefund); }
export async function markOwnAccountTransferSafely(_state: SafeState, form: FormData) { return safely(form, markOwnAccountTransfer); }
export async function clearLinkSafely(_state: SafeState, form: FormData) { return safely(form, clearLink); }
export async function splitTransactionSafely(_state: SafeState, form: FormData) { return safely(form, splitTransaction); }
export async function undoTransactionSplitsSafely(_state: SafeState, form: FormData) { return safely(form, undoTransactionSplits); }
export async function createManualTransactionSafely(_state: SafeState, form: FormData) { return safely(form, createManualTransaction); }
export async function bulkEditInPlaceSafely(_state: SafeState, form: FormData) { return safely(form, saveBulkEdit); }
export async function bulkEditTransactionsSafely(_state: SafeState, form: FormData) { return safely(form, bulkEditTransactions); }
