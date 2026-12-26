"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireWorkspace } from "@/lib/auth";
import { buildSavedFilters, parseViewId, parseViewName, type SaveInput } from "./validate";

const FILTER_KEYS: (keyof SaveInput)[] = ["q", "from", "to", "account", "status", "kind", "direction", "category", "merchant", "tag", "event", "minAmount", "maxAmount", "sort"];
const version = z.coerce.number().int().min(1);

async function ownedFilters(supabase: Awaited<ReturnType<typeof requireWorkspace>>["supabase"], workspaceId: string, form: FormData) {
  const filters = buildSavedFilters(Object.fromEntries(FILTER_KEYS.map(key => [key, form.get(key) === null ? undefined : String(form.get(key)) || undefined])));
  for (const [table, id, label] of [["accounts", filters.accountId, "Account"], ["categories", filters.categoryId, "Category"], ["merchants", filters.merchantId, "Merchant"]] as const) {
    if (!id) continue;
    const { data, error } = await supabase.from(table).select("id").eq("workspace_id", workspaceId).eq("id", id).maybeSingle();
    if (error || !data) throw new Error(`${label} not found`);
  }
  return filters;
}

async function editView(form: FormData, id: string, patch: Record<string, unknown>, next = "/money/transactions") {
  const { supabase } = await requireWorkspace();
  const { error } = await supabase.rpc("edit_money_metadata", { p_entity_type: "transaction_view", p_id: id, p_expected_version: version.parse(form.get("version")), p_patch: patch, p_request_id: z.uuid().parse(form.get("requestId")) });
  if (error) throw new Error(error.message);
  revalidatePath("/money/transactions");
  redirect(next);
}

export async function saveTransactionView(form: FormData) {
  const { supabase, workspace } = await requireWorkspace();
  const name = parseViewName(form.get("name"));
  if (!name) throw new Error("Name must be 1–80 characters");
  const filters = await ownedFilters(supabase, workspace.id, form);
  const { data, error } = await supabase.from("transaction_views").insert({ workspace_id: workspace.id, name, filters }).select("id").single();
  if (error || !data) throw new Error(error?.message ?? "Could not save view");
  revalidatePath("/money/transactions");
  redirect(`/money/transactions?view=${data.id}`);
}

export async function updateTransactionViewFilters(form: FormData) {
  const { supabase, workspace } = await requireWorkspace();
  const filters = await ownedFilters(supabase, workspace.id, form), id = z.uuid().parse(form.get("viewId"));
  await editView(form, id, { filters }, `/money/transactions?view=${id}`);
}

export async function deleteTransactionView(form: FormData) {
  const viewId = parseViewId(form.get("viewId"));
  if (!viewId) throw new Error("Invalid view");
  await editView(form, viewId, { removed: true });
}

export async function renameTransactionView(form: FormData) {
  await editView(form, z.uuid().parse(form.get("viewId")), { name: z.string().trim().min(1).max(80).parse(form.get("name")) });
}
