"use server";

import { safely, type SafeState } from "@/lib/safe-action";
import { redirect } from "next/navigation";
import { requireWorkspace } from "@/lib/auth";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { bulkInput, directedAmount, splitInput, versionedRows } from "@/lib/finance/transaction-input";
import { createSharedExpensePerson, listSharedExpensePeople, setExpensePersonAccount } from "@/lib/finance/shared-expenses";
import { checkedIban } from "@/lib/iban";
import { refreshSharedPaybacksAfterOwnerChange } from "@/lib/organize/shared-payback-review";
import { logError } from "@/lib/log";
import { similarRows } from "./similar";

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

export async function verifiedLink(form: FormData) {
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

export async function undoVerifiedLink(form: FormData) {
  const { supabase } = await requireWorkspace();
  const { error } = await supabase.rpc("undo_transaction_link", { p_link_id:z.uuid().parse(form.get("linkId")), p_rows:versionedRows.max(2).parse(JSON.parse(z.string().max(500).parse(form.get("rows")))) });
  if(error) throw new Error(error.message);
  revalidatePath("/", "layout"); redirect(`${returnPath(form)}&transaction=${z.uuid().parse(form.get("id"))}`);
}

export async function createManualTransaction(form: FormData) {
  const { supabase, workspace } = await requireWorkspace();
  const accountId = z.uuid().parse(form.get("accountId"));
  const { data: account, error: accountError } = await supabase.from("accounts").select("currency_code")
    .eq("workspace_id", workspace.id).eq("id", accountId).maybeSingle();
  if (accountError || !account) throw new Error("Account not found");
  const amount = directedAmount(z.string().parse(form.get("amount")), z.enum(["out", "in"]).parse(form.get("direction")), account.currency_code);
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

export async function undoManualTransaction(form: FormData) {
  const { supabase } = await requireWorkspace();
  const { error } = await supabase.rpc("undo_manual_transaction", {
    p_entry_id: z.uuid().parse(form.get("entryId")), p_entry_version: version.parse(form.get("entryVersion")), p_expected_version: version.parse(form.get("version")),
  });
  if (error) throw new Error(error.message);
  revalidatePath("/", "layout");
  redirect(`/money/transactions?undone=${z.uuid().parse(form.get("entryId"))}`);
}

export async function restoreManualTransaction(form: FormData) {
  const { supabase } = await requireWorkspace();
  const { data, error } = await supabase.rpc("restore_manual_transaction", {
    p_entry_id: z.uuid().parse(form.get("entryId")), p_entry_version: version.parse(form.get("entryVersion")),
  });
  if (error) throw new Error(error.message);
  revalidatePath("/", "layout");
  redirect(`/money/transactions?transaction=${z.uuid().parse(data)}`);
}

export async function applyCategoryToSimilar(form: FormData) {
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

export async function bulkEditTransactions(form: FormData) {
  const { supabase, workspace } = await requireWorkspace();
  let value = form.get("value");
  const newCategory = z.string().trim().max(100).parse(form.get("newCategory") ?? "");
  if (form.get("mode") === "category" && newCategory && form.get("confirmed") === "true") {
    const { data, error } = await supabase.from("categories").upsert({ workspace_id: workspace.id, name: newCategory }, { onConflict: "workspace_id,name" }).select("id").single();
    if (error) throw new Error(error.message);
    value = data.id;
  }
  const input = bulkInput({ rows: JSON.parse(z.string().max(10000).parse(form.get("rows"))),
    requestId: form.get("requestId"), confirmed: form.get("confirmed"), mode: form.get("mode"), value });
  const { error } = await supabase.rpc("bulk_edit_transactions", { p_rows: input.rows, p_patch: input.patch, p_request_id: input.requestId });
  if (error) throw new Error(error.message);
  revalidatePath("/", "layout");
  redirect(returnPath(form));
}

export async function undoTransactionBatch(form: FormData) {
  const { supabase } = await requireWorkspace();
  const rows = versionedRows.parse(JSON.parse(z.string().max(10000).parse(form.get("rows"))));
  const { error } = await supabase.rpc("undo_transaction_batch", { p_batch_id: z.uuid().parse(form.get("batchId")), p_rows: rows });
  if (error) throw new Error(error.message);
  revalidatePath("/", "layout");
  redirect(returnPath(form));
}

export async function markRefund(form: FormData) {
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

export async function markOwnAccountTransfer(form: FormData) {
  const { supabase } = await requireWorkspace();
  const { id, version } = linkInput(form);
  const { error } = await supabase.rpc("mark_own_account_transfer", { p_transaction_id: id, p_expected_version: version, p_identifier_id: z.uuid().parse(form.get("identifierId")) });
  if (error) throw new Error(error.message);
  revalidatePath("/", "layout");
  redirect(`${returnPath(form)}&transaction=${id}`);
}

export async function clearLink(form: FormData) {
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
  personId: z.uuid().nullable().optional(), personName: z.string().trim().min(1).max(100).optional(), iban: z.string().trim().max(42).optional(),
}).strict();

export async function splitTransaction(form: FormData) {
  const { supabase, workspace } = await requireWorkspace();
  const id = z.uuid().parse(form.get("id"));
  if (form.get("confirmed") !== "true") throw new Error("Preview the allocations before confirming");
  const expectedVersion = version.parse(form.get("version"));
  const requestId = z.uuid().parse(form.get("requestId"));
  const { data: parent, error: lookupError } = await supabase.from("transactions").select("amount_minor::text, currency_code")
    .eq("workspace_id", workspace.id).eq("id", id).maybeSingle();
  if (lookupError || !parent) throw new Error("Transaction not found");
  const rawRows = z.array(splitRow).min(2).max(20).parse(JSON.parse(z.string().max(30000).parse(form.get("children"))));
  const parentMinor = BigInt(parent.amount_minor);
  const children = splitInput(rawRows.map(({ amount, categoryId, note }) => ({ amount, categoryId, note })), parent.currency_code, parentMinor);
  const people = rawRows.some(row => row.personId || row.personName) ? await listSharedExpensePeople(supabase, workspace.id) : [];
  const seen = new Set<string>();
  const contacts = rawRows.map(row => {
    if (!row.personId && !row.personName) return null;
    if (parentMinor >= 0n) throw new Error("People splits are for money out, like a shared purchase");
    if (row.categoryId) throw new Error("A person's share has no category. Your share carries the category");
    const saved = row.personId ? people.find(person => person.id === row.personId)
      : people.find(person => person.name.toLowerCase() === row.personName?.toLowerCase());
    if (row.personId && !saved) throw new Error("That person isn't in your contacts. Pick a saved contact or enter a new name");
    const name = saved?.name ?? row.personName ?? "";
    const key = name.toLowerCase();
    if (seen.has(key)) throw new Error("Name each person once");
    seen.add(key);
    if (row.iban && !checkedIban(row.iban)) throw new Error(`Check the IBAN for ${name}`);
    return { id: saved?.id, name, iban: row.iban };
  });
  const allocations: ((typeof children)[number] & { person_id?: string })[] = [];
  for (const [index, child] of children.entries()) {
    const contact = contacts[index];
    if (!contact) { allocations.push(child); continue; }
    const personId = contact.id ?? (await createSharedExpensePerson(supabase, contact.name)).id;
    if (contact.iban) await setExpensePersonAccount(supabase, personId, contact.iban);
    allocations.push({ ...child, person_id: personId });
  }
  const personIds = allocations.flatMap(child => child.person_id ? [child.person_id] : []);
  const { error } = await supabase.rpc("split_transaction", { p_transaction_id: id, p_expected_version: expectedVersion,
    p_children: allocations, p_request_id: requestId });
  if (error) throw new Error(error.message);
  let refreshFailed = false;
  if (personIds.length) {
    try { await refreshSharedPaybacksAfterOwnerChange(workspace.id, { personIds }); }
    catch (error) {
      refreshFailed = true;
      logError("server", "payback_review_could_not_refresh", "Could not refresh payback review after saving a split", error, { workspaceId: workspace.id });
    }
  }
  revalidatePath("/", "layout");
  redirect(`${returnPath(form)}&transaction=${id}${refreshFailed ? "&paybackRefresh=failed" : ""}`);
}

export async function undoTransactionSplits(form: FormData) {
  const { supabase } = await requireWorkspace();
  const { error } = await supabase.rpc("undo_transaction_splits", { p_set_id: z.uuid().parse(form.get("setId")), p_expected_version: version.parse(form.get("version")) });
  if (error) throw new Error(error.message);
  revalidatePath("/", "layout");
  redirect(`${returnPath(form)}&transaction=${z.uuid().parse(form.get("id"))}`);
}

export async function quickEditTransactionSafely(_state: SafeState, form: FormData) { return safely(form, quickEditTransaction); }
export async function undoCorrectionSafely(_state: SafeState, form: FormData) { return safely(form, undoCorrection); }
export async function verifiedLinkSafely(_state: SafeState, form: FormData) { return safely(form, verifiedLink); }
export async function undoVerifiedLinkSafely(_state: SafeState, form: FormData) { return safely(form, undoVerifiedLink); }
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
export async function bulkEditTransactionsSafely(_state: SafeState, form: FormData) { return safely(form, bulkEditTransactions); }
