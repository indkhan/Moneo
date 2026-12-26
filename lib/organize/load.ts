import { z } from "zod";
import type { Db, ReadonlyDb } from "@/lib/database";
import { loadRawContext } from "@/lib/bank/raw-context";
import { loadLoanPayoutIds, listSharedPaybackReviews } from "@/lib/finance/shared-expenses";
import { MAX_ORGANIZATION_RULES, organizationRuleSchema } from "@/lib/import/organization";
import { judgeLabel, type AiLabel, type LabelledRow, payeeHabits, type HistoryRow, type Identity, type Memory, type OrganizeInput, type OrganizeRow, identityCandidate } from "./organizer";
import { deferredPaybackIds } from "./shared-payback-review";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadOwnAccounts } from "@/lib/finance/own-transfers";

type Result<T> = { data: T | null; error: { message: string } | null };
const checked = <T,>(result: Result<T>): T => { if (result.error) throw new Error(result.error.message); return result.data as T; };
async function pages<T>(page: (offset: number) => PromiseLike<Result<T[]>>) {
  const all: T[] = [];
  for (let offset = 0; ; offset += 1000) { const rows = checked(await page(offset)); all.push(...rows); if (rows.length < 1000) return all; }
}
const chunks = <T,>(items: T[], size = 200) => Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));
const NOT_AI = "organized_by.is.null,organized_by.neq.ai";
const COLUMNS = "id, version, description, amount_minor::text, currency_code, posted_on, account_id, identity_id, category_id, merchant_id, kind, review_reasons, organized_by, refund_of_id";
type Row = { id: string; version: number; description: string; amount_minor: string; currency_code: string; posted_on: string; account_id: string; identity_id: string | null;
  category_id: string | null; merchant_id: string | null; kind: string; review_reasons: string[] | null; organized_by: string | null; refund_of_id: string | null };
const toHistory = (row: Row): HistoryRow => ({ id: row.id, version: row.version, description: row.description, amountMinor: BigInt(row.amount_minor), currency: row.currency_code,
  date: row.posted_on, identityId: row.identity_id, categoryId: row.category_id, merchantId: row.merchant_id, kind: row.kind, reviewReasons: row.review_reasons ?? [] });
type Correction = { transaction_id: string; before: unknown; after: unknown };
const labelled = z.object({ category_id: z.string().nullable().optional(), merchant_id: z.string().nullable().optional() });
const relabelled = ({ before, after }: Correction) => {
  const was = labelled.safeParse(before).data ?? {}, now = labelled.safeParse(after).data ?? {};
  return (["category_id", "merchant_id"] as const).some(field => was[field] !== undefined && now[field] !== undefined && was[field] !== now[field]);
};
export async function loadOrganizeInput(db: Db, workspaceId: string): Promise<OrganizeInput> {
  const [targets, recent, corrections, rules, memory, categories, merchants, accounts, suppressedOps, questions, loans] = await Promise.all([
    pages<Row>(offset => db.from("transactions").select(COLUMNS).eq("workspace_id", workspaceId).eq("status", "posted").is("organized_by", null)
      .or("merchant_id.is.null,category_id.is.null").order("posted_on", { ascending: false }).order("id").range(offset, offset + 999)),
    db.from("transactions").select(COLUMNS).eq("workspace_id", workspaceId).eq("status", "posted").or(NOT_AI).not("category_id", "is", null)
      .order("posted_on", { ascending: false }).order("id", { ascending: false }).limit(2000),
    pages<Correction>(offset => db.from("correction_events").select("transaction_id, before, after").eq("workspace_id", workspaceId).eq("undone", false).eq("origin", "owner").order("id").range(offset, offset + 999)),
    db.from("organization_rules").select("id,version,description_key,merchant_id,category_id,approved_by,enabled").eq("workspace_id", workspaceId).order("description_key").limit(MAX_ORGANIZATION_RULES),
    db.from("organize_memory").select("identity_id, category_id, merchant_id, purpose, suppressed").eq("workspace_id", workspaceId).eq("source", "owner").limit(5000),
    db.from("categories").select("id, name").eq("workspace_id", workspaceId).order("name").limit(500),
    db.from("merchants").select("id, name").eq("workspace_id", workspaceId).order("name").limit(5000),
    db.from("accounts").select("id, name").eq("workspace_id", workspaceId).limit(500),
    db.from("organizer_ops").select("identity_key, category_id").eq("workspace_id", workspaceId).eq("suppressed", true).not("category_id", "is", null).limit(5000),
    db.from("organize_questions").select("transaction_ids").eq("workspace_id", workspaceId).in("status", ["open", "dismissed"]).limit(5000),
    loadLoanPayoutIds(db, workspaceId),
  ]);
  const corrected = new Set(corrections.filter(relabelled).map(row => row.transaction_id));
  const asked = new Set((checked(questions) as { transaction_ids: string[] }[]).flatMap(row => row.transaction_ids));
  const paybackDeferred = targets.some(row => row.kind === "ordinary" && BigInt(row.amount_minor) > 0n)
    ? deferredPaybackIds(await listSharedPaybackReviews(db, workspaceId))
    : new Set<string>();
  const eligible = targets.filter(row => row.kind !== "transfer" && !(row.review_reasons ?? []).length && !corrected.has(row.id) && !loans.has(row.id) && !asked.has(row.id) && !paybackDeferred.has(row.id));

  const identityIds = [...new Set(eligible.map(row => row.identity_id).filter((id): id is string => !!id))];
  const identities = new Map<string, Identity>(), labelledRows: Row[] = [];
  for (const ids of chunks(identityIds)) {
    const [found, labelled] = await Promise.all([
      db.from("organize_identities").select("id, kind, display_name, merchant_id").eq("workspace_id", workspaceId).in("id", ids),
      pages<Row>(offset => db.from("transactions").select(COLUMNS).eq("workspace_id", workspaceId).eq("status", "posted").in("identity_id", ids)
        .not("category_id", "is", null).order("posted_on", { ascending: false }).order("id").range(offset, offset + 999)),
    ]);
    for (const row of checked(found) as { id: string; kind: Identity["kind"]; display_name: string; merchant_id: string | null }[])
      identities.set(row.id, { id: row.id, kind: row.kind, displayName: row.display_name, merchantId: row.merchant_id });
    labelledRows.push(...labelled);
  }
  const habits = payeeHabits(labelledRows.map(row => ({ identityId: row.identity_id, categoryId: row.category_id, merchantId: row.merchant_id, byOwner: row.organized_by !== "ai" })), identities);
  const ownHistory = labelledRows.filter(row => row.organized_by !== "ai");
  const history = [...new Map([...checked(recent) as Row[], ...ownHistory].map(row => [row.id, toHistory(row)])).values()]
    .sort((a, b) => b.date.localeCompare(a.date));

  const purchases = new Map<string, string | null>();
  for (const ids of chunks(eligible.flatMap(row => row.refund_of_id ?? [])))
    for (const row of checked(await db.from("transactions").select("id, category_id").eq("workspace_id", workspaceId).in("id", ids))) purchases.set(row.id, row.category_id);

  const raw = await loadRawContext(db, workspaceId, eligible.map(row => row.id));
  const rows: OrganizeRow[] = eligible.map(row => ({ id: row.id, version: row.version, description: row.description, amountMinor: BigInt(row.amount_minor), currency: row.currency_code,
    date: row.posted_on, accountId: row.account_id, identityId: row.identity_id, categoryId: row.category_id, merchantId: row.merchant_id, raw: raw.get(row.id) ?? null, purchaseCategoryId: row.refund_of_id ? purchases.get(row.refund_of_id) ?? null : null }));
  const memories = checked(memory) as { identity_id: string; category_id: string | null; merchant_id: string | null; purpose: string | null; suppressed: string[] }[];
  const suppressed = new Map<string, Set<string>>();
  const suppress = (key: string, categoryId: string) => suppressed.set(key, (suppressed.get(key) ?? new Set()).add(categoryId));
  for (const op of checked(suppressedOps) as { identity_key: string; category_id: string }[]) suppress(op.identity_key, op.category_id);
  for (const item of memories) for (const categoryId of item.suppressed ?? []) suppress(item.identity_id, String(categoryId));
  return {
    rows, history, identities, habits,
    rules: (checked(rules) as { id: string; version: number; description_key: string; merchant_id: string | null; category_id: string | null; approved_by: string; enabled: boolean }[])
      .map(rule => organizationRuleSchema.parse({ id: rule.id, version: rule.version, descriptionKey: rule.description_key, merchantId: rule.merchant_id, categoryId: rule.category_id, approvedBy: rule.approved_by, enabled: rule.enabled })),
    memory: new Map(memories.map(item => [item.identity_id, { identityId: item.identity_id, categoryId: item.category_id, merchantId: item.merchant_id, purpose: item.purpose } satisfies Memory])),
    categories: new Map((checked(categories) as { id: string; name: string }[]).map(row => [row.id, row.name])),
    merchants: new Map((checked(merchants) as { id: string; name: string }[]).map(row => [row.id, row.name])),
    accounts: new Map((checked(accounts) as { id: string; name: string }[]).map(row => [row.id, row.name])),
    suppressed,
    paybackDeferred,
  };
}
export async function loadJudgedLabels(db: Db, workspaceId: string, now = new Date()) {
  const ops = checked(await db.from("organizer_ops").select("id, created_at, undone_at, category_id, merchant_id, transactions(category_id, merchant_id, organized_by, organize_op_id)")
    .eq("workspace_id", workspaceId).eq("after->>organized_by", "ai").order("created_at", { ascending: false }).limit(1000));
  return ops.map(op => {
    const label: AiLabel = { id: op.id, createdAt: op.created_at, undoneAt: op.undone_at, categoryId: op.category_id, merchantId: op.merchant_id };
    const row: LabelledRow | null = op.transactions && { categoryId: op.transactions.category_id, merchantId: op.transactions.merchant_id, organizedBy: op.transactions.organized_by, organizeOpId: op.transactions.organize_op_id };
    return judgeLabel(label, row, now);
  }).filter((verdict): verdict is boolean => verdict !== null);
}

const rpc = async <T,>(db: SupabaseClient, name: string, args: Record<string, unknown>, schema: z.ZodType<T>): Promise<T> => {
  const { data, error } = await db.rpc(name, args);
  if (error) throw new Error(error.message);
  return schema.parse(data);
};
const confirmed = z.object({ memoryId: z.uuid(), batchId: z.uuid().nullable(), applied: z.number().int() });
const nothing = z.unknown();
export const setMemory = (db: SupabaseClient, input: { identityId: string; categoryId: string | null; merchantId: string | null; purpose?: string | null; applyToExisting: boolean }) =>
  rpc(db, "confirm_organize_memory", { p_identity: input.identityId, p_category: input.categoryId, p_merchant: input.merchantId, p_apply_to_existing: input.applyToExisting, p_purpose: input.purpose ?? null }, confirmed);
export const removeMemory = (db: SupabaseClient, memoryId: string) => rpc(db, "remove_organize_memory", { p_memory: memoryId }, nothing);
const undoResult = z.object({ undone: z.number().int(), skipped: z.number().int() });
export const undoLabels = (db: SupabaseClient, opIds: string[]) => rpc(db, "undo_ai_organization", { p_op_ids: opIds }, undoResult);
export const confirmLabels = (db: SupabaseClient, transactionIds: string[]) => rpc(db, "confirm_ai_organization", { p_transaction_ids: transactionIds }, z.number().int());
export async function undoAnswer(db: SupabaseClient, workspaceId: string, batchId: string) {
  const batch = await db.from("transaction_batches").select("selection").eq("workspace_id", workspaceId).eq("id", batchId).maybeSingle();
  if (batch.error || !batch.data) throw new Error("This answer was not found");
  const ids = z.array(z.object({ id: z.uuid() })).parse(batch.data.selection).map(row => row.id);
  const current = await db.from("transactions").select("id, version").eq("workspace_id", workspaceId).in("id", ids);
  if (current.error) throw new Error(current.error.message);
  if ((current.data ?? []).length !== ids.length) throw new Error("Some of these rows no longer exist, so the answer cannot be undone as a whole");
  const { error } = await db.rpc("undo_transaction_batch", { p_batch_id: batchId, p_rows: current.data });
  if (error) throw new Error(error.message);
}

const resolution = z.object({ resolved: z.number(), created: z.number() });
const PAGE = 500, MAX_ROWS = 10_000;
export async function resolveNewIdentities(db: Db, workspaceId: string) {
  const own = await loadOwnAccounts(db, workspaceId);
  const ownIbans = new Set([...own.tracked.keys(), ...own.untracked.keys()]);
  let after = "00000000-0000-0000-0000-000000000000", resolved = 0, created = 0;
  for (let scanned = 0; scanned < MAX_ROWS; scanned += PAGE) {
    const { data, error } = await db.from("transactions").select("id, description").eq("workspace_id", workspaceId).is("identity_id", null)
      .gt("id", after).order("id").limit(PAGE);
    if (error) throw new Error(error.message);
    const rows = data ?? [];
    if (!rows.length) break;
    after = rows[rows.length - 1].id;
    const raw = await loadRawContext(db, workspaceId, rows.map(row => row.id));
    const items = rows.flatMap(row => {
      const candidate = identityCandidate(row.description, raw.get(row.id), ownIbans);
      return candidate ? [{ transaction_id: row.id, kind: candidate.kind, display_name: candidate.displayName, aliases: candidate.aliases }] : [];
    });
    if (items.length) {
      const result = await db.rpc("resolve_organize_identities", { p_workspace: workspaceId, p_items: items });
      if (result.error) throw new Error(result.error.message);
      const outcome = resolution.parse(result.data);
      resolved += outcome.resolved; created += outcome.created;
    }
    if (rows.length < PAGE) break;
  }
  return { resolved, created };
}

const ok = <T,>(result: { data: T | null; error: { message: string } | null }): T => { if (result.error) throw new Error(result.error.message); return result.data as T; };
const SURFACE_COLUMNS = "id, description, amount_minor::text, currency_code, posted_on, category_id, merchant_id, identity_id, organized_by, ai_confidence, ai_reason, organize_op_id";
export const SOURCES = ["ai", "rule", "memory", "system"] as const;
export type Source = (typeof SOURCES)[number];
export const SOURCE_LABEL: Record<Source, string> = { ai: "AI", rule: "Your rule", memory: "Your confirmed payee", system: "Bank data" };
export const PAGE_SIZE = 50;
type SurfaceRow = { id: string; description: string; amount_minor: string; currency_code: string; posted_on: string; category_id: string | null; merchant_id: string | null;
  identity_id: string | null; organized_by: string | null; ai_confidence: string | null; ai_reason: string | null; organize_op_id: string | null };
export async function loadNames(db: ReadonlyDb, workspaceId: string) {
  const [categories, merchants] = await Promise.all([
    db.from("categories").select("id, name").eq("workspace_id", workspaceId).order("name").limit(501),
    db.from("merchants").select("id, name").eq("workspace_id", workspaceId).order("name").limit(501),
  ]);
  const categoryList = ok(categories) as { id: string; name: string }[], merchantList = ok(merchants) as { id: string; name: string }[];
  return { categoryList, merchantList, categories: new Map(categoryList.map(row => [row.id, row.name])), merchants: new Map(merchantList.map(row => [row.id, row.name])) };
}
export type Answered = { id: string; question: string; identityName: string | null; batchId: string; applied: number };
export async function loadRecentAnswers(db: Db, workspaceId: string, limit = 5): Promise<Answered[]> {
  const rows = ok(await db.from("organize_questions").select("id, question, identity_id, answer").eq("workspace_id", workspaceId).eq("status", "answered")
    .not("answer->>batchId", "is", null).order("answered_at", { ascending: false }).limit(limit)) as { id: string; question: string; identity_id: string | null; answer: { batchId: string; applied?: number } }[];
  if (!rows.length) return [];
  const identityIds = rows.map(row => row.identity_id).filter((id): id is string => !!id);
  const [batches, identities] = await Promise.all([
    db.from("transaction_batches").select("id, undone").eq("workspace_id", workspaceId).in("id", rows.map(row => row.answer.batchId)),
    identityIds.length ? db.from("organize_identities").select("id, display_name").eq("workspace_id", workspaceId).in("id", identityIds) : Promise.resolve({ data: [], error: null }),
  ]);
  const undone = new Map((ok(batches) as { id: string; undone: boolean }[]).map(row => [row.id, row.undone]));
  const names = new Map((ok(identities) as { id: string; display_name: string }[]).map(row => [row.id, row.display_name]));
  return rows.filter(row => undone.get(row.answer.batchId) === false)
    .map(row => ({ id: row.id, question: row.question, identityName: row.identity_id ? names.get(row.identity_id) ?? null : null, batchId: row.answer.batchId, applied: row.answer.applied ?? 0 }));
}
export type Decision = SurfaceRow & { source: Source; opCreatedAt: string | null };
export type RunGroup = { key: string; createdAt: string; opIds: string[] };
export async function loadDecisions(db: ReadonlyDb, workspaceId: string, options: { source?: Source; page?: number; pageSize?: number } = {}) {
  const pageSize = options.pageSize ?? PAGE_SIZE, offset = (options.page ?? 0) * pageSize;
  const { data, error, count } = await db.from("transactions").select(SURFACE_COLUMNS, { count: "exact" }).eq("workspace_id", workspaceId).in("organized_by", options.source ? [options.source] : [...SOURCES])
    .order("posted_on", { ascending: false }).order("id", { ascending: false }).range(offset, offset + pageSize - 1);
  if (error) throw new Error(error.message);
  const rows = data ?? [];
  const opIds = rows.map(row => row.organize_op_id).filter((id): id is string => !!id);
  const ops = opIds.length ? ok(await db.from("organizer_ops").select("id, created_at").eq("workspace_id", workspaceId).in("id", opIds)) as { id: string; created_at: string }[] : [];
  const created = new Map(ops.map(op => [op.id, op.created_at]));
  const decisions = rows.map((row): Decision => ({ ...row, source: row.organized_by as Source, opCreatedAt: row.organize_op_id ? created.get(row.organize_op_id) ?? null : null }));
  return { decisions, total: count ?? decisions.length };
}
export async function loadRunGroups(db: Db, workspaceId: string, limit = 5): Promise<RunGroup[]> {
  const ops = ok(await db.from("organizer_ops").select("id, run_id, proposal_id, created_at").eq("workspace_id", workspaceId).is("undone_at", null)
    .order("created_at", { ascending: false }).limit(1000)) as { id: string; run_id: string | null; proposal_id: string | null; created_at: string }[];
  const groups = new Map<string, RunGroup>();
  for (const op of ops) {
    const key = op.proposal_id ?? op.run_id;
    if (!key) continue;
    const group = groups.get(key) ?? { key, createdAt: op.created_at, opIds: [] };
    group.opIds.push(op.id);
    groups.set(key, group);
  }
  return [...groups.values()].slice(0, limit);
}
export type MemoryEntry = { id: string; identityId: string; identityName: string; categoryId: string | null; merchantId: string | null; purpose: string | null; incoming: string | null; source: string; covered: number; examples: string[] };
export async function loadMemory(db: ReadonlyDb, workspaceId: string): Promise<MemoryEntry[]> {
  const memory = ok(await db.from("organize_memory").select("id, identity_id, category_id, merchant_id, purpose, incoming, source, organize_identities(display_name)").eq("workspace_id", workspaceId)
    .order("updated_at", { ascending: false }).limit(500));
  if (!memory.length) return [];
  const covered = new Map<string, { count: number; examples: string[] }>();
  const ids = memory.map(item => item.identity_id);
  for (let offset = 0; offset < ids.length; offset += 100) {
    const rows = ok(await db.from("transactions").select("identity_id, description").eq("workspace_id", workspaceId).in("identity_id", ids.slice(offset, offset + 100))
      .order("posted_on", { ascending: false }).limit(2000)) as { identity_id: string; description: string }[];
    for (const row of rows) {
      const entry = covered.get(row.identity_id) ?? { count: 0, examples: [] };
      entry.count++;
      if (entry.examples.length < 3 && !entry.examples.includes(row.description)) entry.examples.push(row.description);
      covered.set(row.identity_id, entry);
    }
  }
  return memory.map(item => ({ id: item.id, identityId: item.identity_id, identityName: item.organize_identities?.display_name ?? "Unknown payee", categoryId: item.category_id, merchantId: item.merchant_id,
    purpose: item.purpose, incoming: item.incoming, source: item.source, covered: covered.get(item.identity_id)?.count ?? 0, examples: covered.get(item.identity_id)?.examples ?? [] }));
}
export async function loadAiCreated(db: Db, workspaceId: string) {
  const [categories, merchants] = await Promise.all([
    db.from("categories").select("id, name, owner_touched").eq("workspace_id", workspaceId).eq("created_by", "ai").order("name").limit(200),
    db.from("merchants").select("id, name, owner_touched").eq("workspace_id", workspaceId).eq("created_by", "ai").order("name").limit(200),
  ]);
  return { categories: ok(categories) as { id: string; name: string; owner_touched: boolean }[], merchants: ok(merchants) as { id: string; name: string; owner_touched: boolean }[] };
}
