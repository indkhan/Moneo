"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireWorkspace } from "@/lib/auth";
import { loadOrganizationSuggestions } from "@/lib/import/organization-loader";
import { groupUncategorized, type UncategorizedRow } from "@/lib/import/uncategorized-groups";

const groupsStayUnsuggestedWhenHistoryIsUnavailable = () => null;
const failedGroupKeepsPriorVersions = () => undefined;
import { undoAnswer } from "@/lib/organize/owner";
import { readableError } from "@/lib/readable-error";
import { loadGuesses } from "@/lib/organize/guesses";
import { loadLoanPayoutIds } from "@/lib/finance/shared-expenses";
import { needsCategory } from "@/lib/finance/transaction-input";
import { loadMoveQuestionPayments } from "@/lib/finance/own-transfers";
import { logError } from "@/lib/log";
import { categoryByName } from "@/lib/category-by-name";

const PAGE = 1000;
const SUGGESTION_BATCH = 50;

export async function loadUncategorizedGroups() {
  const { supabase, workspace } = await requireWorkspace();
  const [rows, categories, guesses, loans, asked] = await Promise.all([
    loadAllUncategorized(supabase, workspace.id),
    supabase.from("categories").select("id, name").eq("workspace_id", workspace.id).order("name").limit(500),
    loadGuesses(supabase, workspace.id),
    loadLoanPayoutIds(supabase, workspace.id),
    loadMoveQuestionPayments(supabase, workspace.id),
  ]);
  if (categories.error) throw new Error(categories.error.message);
  const picked = new Map(Object.entries(guesses).flatMap(([id, guess]) => guess.category ? [[id, guess.category] as const] : []));
  const spending = rows.filter(row => !loans.has(row.id) && !asked.has(row.id));
  const groups = groupUncategorized(spending, picked);
  const open = groups.filter(group => !group.suggested);
  for (let offset = 0; offset < open.length; offset += SUGGESTION_BATCH) {
    const batch = open.slice(offset, offset + SUGGESTION_BATCH);
    const history = await loadOrganizationSuggestions(supabase, workspace.id, batch.map(group => group.rows[0])).catch(groupsStayUnsuggestedWhenHistoryIsUnavailable);
    for (const proposal of history?.proposals ?? []) {
      const group = batch.find(item => item.rows[0].id === proposal.transactionId);
      if (group && proposal.categoryId) group.suggested = proposal.categoryId;
    }
  }
  return { groups, total: spending.length, categories: (categories.data ?? []) as { id: string; name: string }[] };
}

async function loadAllUncategorized(supabase: Awaited<ReturnType<typeof requireWorkspace>>["supabase"], workspaceId: string) {
  const rows: UncategorizedRow[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const page = await needsCategory(supabase.from("transactions").select("id, version, description, posted_on, amount_minor::text, currency_code, merchants(name)").eq("workspace_id", workspaceId).eq("status", "posted"))
      .order("posted_on", { ascending: false }).order("id", { ascending: false }).range(offset, offset + PAGE - 1);
    if (page.error) throw new Error(page.error.message);
    rows.push(...page.data);
    if (page.data.length < PAGE) return rows;
  }
}

export async function skippedUncategorized(): Promise<string | null> {
  const { supabase, workspace } = await requireWorkspace(), { data, error } = await supabase.from("workspace_settings").select("uncategorized_skipped_at").eq("workspace_id", workspace.id).maybeSingle();
  if (error) throw new Error(error.message);
  return data?.uncategorized_skipped_at ?? null;
}

export async function skipUncategorized(at: string | null = new Date().toISOString()): Promise<string | undefined> {
  const { supabase, workspace } = await requireWorkspace();
  const { error } = await supabase.from("workspace_settings").update({ uncategorized_skipped_at: z.iso.datetime({ offset: true }).nullable().parse(at) }).eq("workspace_id", workspace.id);
  if (error) {
    logError("ai", "skipuncategorized_failed", "skipUncategorized failed", { code: error.code });
    return "Could not save. Try again.";
  }
  return undefined;
}

export async function refreshAfterReview() {
  await requireWorkspace();
  revalidatePath("/", "layout");
}

const groupInput = z.object({ rows: z.array(z.object({ id: z.uuid(), version: z.number().int().min(0) }).strict()).min(1).max(1000), categoryId: z.uuid().optional(),
  newCategory: z.string().trim().min(1).max(100).optional(), key: z.string().max(1000) }).refine(group => !!group.categoryId !== !!group.newCategory);

export async function categorizeGroups(inputs: z.input<typeof groupInput>[], remember = false): Promise<{
  applied: Record<string, number>; batches: Record<string, string[]>; rows: Record<string, { id: string; version: number }[]>; categories: { id: string; name: string }[]; error?: string;
}> {
  const groups = z.array(groupInput).min(1).max(30).safeParse(inputs);
  if (!groups.success) return { applied: {}, batches: {}, rows: {}, categories: [], error: "These transactions could not be categorized. Reload and try again." };
  const context = await requireWorkspace();
  const applied: Record<string, number> = {};
  const batches: Record<string, string[]> = {};
  const rows: Record<string, { id: string; version: number }[]> = {};
  const categories: { id: string; name: string }[] = [];
  let error: string | undefined;
  let activeGroup: z.infer<typeof groupInput> | undefined;
  try {
    const created = new Map<string, { id: string; name: string }>();
    for (const group of groups.data) {
      activeGroup = group;
      let categoryId = group.categoryId;
      if (!categoryId) {
        const key = group.newCategory!.toLocaleLowerCase("en");
        const existing = created.get(key) ?? await categoryByName(context.supabase, context.workspace.id, group.newCategory!);
        if (!created.has(key)) { created.set(key, existing); categories.push(existing); }
        categoryId = existing.id;
      }
      await categorize(context, { ...group, categoryId }, remember === true, batches[group.key] ??= []);
      applied[group.key] = group.rows.length;
      rows[group.key] = await currentVersions(context, group.rows);
      activeGroup = undefined;
    }
  } catch (cause) {
    if (activeGroup) {
      const refreshed = await currentVersions(context, activeGroup.rows).catch(failedGroupKeepsPriorVersions);
      if (refreshed?.length) rows[activeGroup.key] = refreshed;
    }
    logError("ai", "categorizegroups_failed", "categorizeGroups failed", cause);
    error = cause instanceof z.ZodError || !(cause instanceof Error) ? "Could not categorize these transactions. Reload and try again." : cause.message;
  }
  return { applied, batches, rows, categories, error };
}

async function currentVersions({ supabase, workspace }: Awaited<ReturnType<typeof requireWorkspace>>, rows: { id: string }[]) {
  const versions: { id: string; version: number }[] = [];
  for (let offset = 0; offset < rows.length; offset += 200) {
    const { data, error } = await supabase.from("transactions").select("id, version").eq("workspace_id", workspace.id).in("id", rows.slice(offset, offset + 200).map(row => row.id));
    if (error) throw new Error(error.message);
    versions.push(...data);
  }
  return versions;
}

const applied = z.object({ batchId: z.uuid() });
async function categorize({ supabase, workspace }: Awaited<ReturnType<typeof requireWorkspace>>, { rows, categoryId, key }: { rows: { id: string; version: number }[]; categoryId: string; key: string }, remember: boolean, batches: string[]) {
  for (let offset = 0; offset < rows.length; offset += 50) {
    const batch = rows.slice(offset, offset + 50);
    const current = await loadOrganizationSuggestions(supabase, workspace.id, batch);
    const evidence = [...new Map(current.proposals.flatMap(item => item.evidence).map(row => [row.id, row])).values()];
    const rule = remember && offset === 0 && key.length >= 3 && current.proposals.every(item => item.descriptionKey === key) ? key : null;
    const created = await supabase.rpc("create_organization_review", { p_rows: batch, p_patch: { category_id: categoryId }, p_merchant_name: null, p_rule_key: rule, p_evidence: evidence, p_request_id: crypto.randomUUID() });
    if (created.error) throw new Error(created.error.message);
    const done = await supabase.rpc("apply_organization_review", { p_review_id: created.data.id, p_save_rule: rule !== null });
    if (done.error) throw new Error(done.error.message);
    batches.push(applied.parse(done.data).batchId);
  }
}

export async function undoCategorized(input: string[]): Promise<string | undefined> {
  const { supabase, workspace } = await requireWorkspace();
  try { for (const batch of z.array(z.uuid()).min(1).max(100).parse(input).reverse()) await undoAnswer(supabase, workspace.id, batch); }
  catch (cause) { return readableError(cause); }
  return undefined;
}
