import { NoObjectGeneratedError, NoOutputGeneratedError, Output, generateText, stepCountIs } from "ai";
import { aiConfigured, modelForSettings } from "@/lib/ai/provider";
import { syncRecurringProposals } from "@/lib/ai/proposals";
import { checked, type Db, type ReadonlyDb } from "@/lib/database";
import { calendarDate, daysBefore } from "@/lib/finance/calendar";
import { type Finding, limitIdeas, oddCharges } from "@/lib/finance/insights";
import { formatMoney } from "@/lib/finance/format";
import { loadLoanPayoutIds } from "@/lib/finance/shared-expenses";
import { loadLedger } from "@/lib/finance/transaction-input";
import { evaluatePlanForWorkspace } from "@/lib/finance/model";
import { confirmOwnMoves, readOwnTransferPayload } from "@/lib/finance/own-transfers";
import { logInfo, logError } from "@/lib/log";
import { ownerDb, serviceDb } from "@/lib/service-db";
import { loadWorkspaceSettings, requireAiScope, type WorkspaceSettings } from "@/lib/settings";
import { StopWork, retryLeftoversAt, aiConfidence, calibration, connectPayments, organize, type Ask, type Decided, type OrganizeInput } from "./organizer";
import { judgeMoves, judgeReceived, type Line, type Received } from "./meaning";
import { loadJudgedLabels, loadOrganizeInput } from "./load";
import { start } from "workflow/api";

type Workspace = { id: string; owner_id: string; display_currency: string; timezone: string; locale: string };
type Pass = { db: Db; runId: string; workspace: Workspace; settings: WorkspaceSettings; today: string };
type Guess = { category?: string | null; meaning?: string | null };
export type Guesses = Record<string, Guess>;
const MOST_CALLS = 200, MOST_NEW_CATEGORIES = 8, LABELS_AT_ONCE = 200;
const withoutAModel = () => null;
async function open(runId: string, workspaceId: string): Promise<Pass | null> {
  const db = serviceDb();
  const run = checked(await db.from("agent_runs").select("status").eq("id", runId).eq("workspace_id", workspaceId).single());
  if (run.status !== "running") return null;
  const [row, settings] = await Promise.all([db.from("workspaces").select("id, owner_id, display_currency").eq("id", workspaceId).single(), loadWorkspaceSettings(db, workspaceId)]);
  return { db, runId, workspace: { ...checked(row), timezone: settings.timezone, locale: settings.locale }, settings, today: calendarDate(new Date(), settings.timezone) };
}
const update = async ({ db, runId, workspace }: Pass, values: Record<string, unknown>) => { checked(await db.from("agent_runs").update({ ...values, updated_at: new Date().toISOString() }).eq("id", runId).eq("workspace_id", workspace.id)); };
export async function beginPass(runId: string, workspaceId: string, workflowRunId: string) {
  const db = serviceDb();
  const claimed = checked(await db.from("agent_runs").update({ status: "running", workflow_run_id: workflowRunId, updated_at: new Date().toISOString() }).eq("id", runId).eq("workspace_id", workspaceId).eq("status", "queued").select("id").maybeSingle());
  const mine = claimed ?? checked(await db.from("agent_runs").select("id").eq("id", runId).eq("workspace_id", workspaceId).eq("status", "running").eq("workflow_run_id", workflowRunId).maybeSingle());
  const pass = mine && await open(runId, workspaceId);
  if (!pass) return false;
  await update(pass, { model_status: await modelStatus(pass) });
  return true;
}
async function modelStatus({ settings, workspace, runId }: Pass) {
  if (!await aiConfigured()) return "disabled";
  try { requireAiScope(settings, "transactions"); } catch { return "disabled"; }
  return modelForSettings(settings, "agents", { workspaceId: workspace.id, agentRunId: runId }).then(() => "available", () => "unavailable");
}
async function loadAsk(pass: Pass): Promise<{ ask: Ask | null; allow: (calls: number) => Promise<void> }> {
  const { db, runId, workspace, settings } = pass;
  const [run, before] = await Promise.all([db.from("agent_runs").select("model_status, organize_after").eq("id", runId).single(),
    db.from("agent_runs").select("organize_after").eq("workspace_id", workspace.id).neq("id", runId).order("created_at", { ascending: false }).limit(1).maybeSingle()]);
  const { model_status, organize_after } = checked(run), limitedUntil = organize_after ?? checked(before)?.organize_after ?? null;
  const paused = limitedUntil && Date.parse(limitedUntil) > Date.now() ? limitedUntil : null;
  if (paused && !organize_after) await update(pass, { organize_after: paused });
  const model = model_status === "available" && !paused ? await modelForSettings(settings, "agents", { workspaceId: workspace.id, agentRunId: runId }).catch(withoutAModel) : null;
  const allow = async (calls: number) => {
    const current = checked(await db.from("agent_runs").select("model_calls, model_budget").eq("id", runId).single());
    await update(pass, { model_budget: Math.min(MOST_CALLS, Math.max(current.model_budget, current.model_calls + calls)) });
  };
  if (!model) return { ask: null, allow };
  return { allow, ask: async ({ system, prompt, tools, schema }) => {
    if (!checked(await db.rpc("reserve_agent_model_call", { p_run_id: runId, p_workspace_id: workspace.id }))) throw new StopWork("No more AI calls in this pass");
    try {
      const result = await generateText({ model, system, prompt, ...(tools ? { tools } : {}), stopWhen: stepCountIs(6), output: Output.object({ schema }), maxRetries: 0, maxOutputTokens: 16_000, abortSignal: AbortSignal.timeout(180_000) });
      return result.output;
    } catch (error) {
      if (NoObjectGeneratedError.isInstance(error)) { try { return JSON.parse(error.text ?? ""); } catch { return null; } }
      if (NoOutputGeneratedError.isInstance(error)) return null;
      throw error;
    }
  } };
}
async function nameNewCategories({ db, workspace }: Pass, categories: Map<string, string>, items: Decided[]) {
  const byName = new Map([...categories].map(([id, name]) => [name.toLocaleLowerCase("en"), id]));
  const wanted = [...new Set(items.flatMap(({ decision }) => decision.categoryId ? [] : decision.newCategory ?? []))].filter(name => !byName.has(name.toLocaleLowerCase("en"))).slice(0, MOST_NEW_CATEGORIES);
  if (wanted.length) {
    checked(await db.from("categories").upsert(wanted.map(name => ({ workspace_id: workspace.id, name, created_by: "ai" })), { onConflict: "workspace_id,name", ignoreDuplicates: true }));
    for (const row of checked(await db.from("categories").select("id, name").eq("workspace_id", workspace.id).in("name", wanted))) { categories.set(row.id, row.name); byName.set(row.name.toLocaleLowerCase("en"), row.id); }
  }
  return (name: string | null) => name ? byName.get(name.toLocaleLowerCase("en")) ?? null : null;
}
async function applyLabels(pass: Pass, input: OrganizeInput, decided: Decided[]) {
  const named = await nameNewCategories(pass, input.categories, decided);
  const items = decided.flatMap(({ key, rows, decision }) => {
    const categoryId = decision.categoryId ?? named(decision.newCategory);
    if (!categoryId && !decision.merchantId && !decision.merchantName) return [];
    return rows.map(row => ({ transaction_id: row.id, expected_version: row.version, category_id: categoryId, merchant_id: decision.merchantId, merchant_name: decision.merchantId ? null : decision.merchantName,
      confidence: aiConfidence(decision.confidence), reason: decision.reason.slice(0, 500), identity_key: key.slice(0, 1000), source: decision.source }));
  });
  for (let offset = 0; offset < items.length; offset += LABELS_AT_ONCE)
    checked(await pass.db.rpc("apply_ai_organization", { p_workspace: pass.workspace.id, p_run: pass.runId, p_items: items.slice(offset, offset + LABELS_AT_ONCE) }));
}
export async function loadGuesses(db: Db, workspaceId: string): Promise<Guesses> {
  const runs = checked(await db.from("agent_runs").select("guesses").eq("workspace_id", workspaceId).order("created_at", { ascending: false }).limit(2)) as { guesses: Guesses }[];
  return { ...runs[1]?.guesses, ...runs[0]?.guesses };
}
const keep = async (pass: Pass, guesses: Guesses) => {
  const { db, runId } = pass, stored = checked(await db.from("agent_runs").select("guesses").eq("id", runId).single()).guesses as Guesses;
  const merged = { ...stored };
  for (const [id, guess] of Object.entries(guesses)) merged[id] = { ...merged[id], ...guess };
  await update(pass, { guesses: merged });
};
export async function sortKnown(runId: string, workspaceId: string) {
  const pass = await open(runId, workspaceId);
  if (!pass) return;
  const input = await loadOrganizeInput(pass.db, workspaceId);
  await applyLabels(pass, input, (await organize(input, null)).decided);
}
export async function sortRest(runId: string, workspaceId: string) {
  const pass = await open(runId, workspaceId);
  if (!pass) return;
  const { db } = pass, [{ ask, allow }, input, earlier, judged] = await Promise.all([loadAsk(pass), loadOrganizeInput(db, workspaceId), loadGuesses(db, workspaceId), loadJudgedLabels(db, workspaceId)]);
  const carried = Object.fromEntries(input.rows.flatMap(row => earlier[row.id]?.category === undefined ? [] : [[row.id, { category: earlier[row.id]?.category }]]));
  await keep(pass, carried);
  const { mediumAllowed } = calibration(judged), fresh = { ...input, rows: input.rows.filter(row => !(row.id in carried)) };
  const sure = ({ decision }: Decided) => decision.source !== "ai" || aiConfidence(decision.confidence) === "high" || (aiConfidence(decision.confidence) === "medium" && mediumAllowed);
  const result = await organize(fresh, ask, { onPlan: batches => allow(batches * 2 + 1), onAnswers: decided => applyLabels(pass, input, decided.filter(sure)) });
  await applyLabels(pass, input, result.decided.filter(item => item.decision.source !== "ai"));
  await keep(pass, Object.fromEntries([...result.decided.filter(item => !sure(item)).flatMap(({ rows, decision }) => rows.map(row => [row.id, { category: decision.categoryId }])), ...result.unsure.map(row => [row.id, { category: null }])]));
  if (ask && result.left.length) await update(pass, { organize_after: new Date(retryLeftoversAt(result.stopped, Date.now())).toISOString() });
  const [failure] = result.failed;
  if (failure) throw failure.error;
}
type Incoming = { id: string; posted_on: string; amount_minor: string; currency_code: string; description: string; identity_id: string | null; categories: { name: string } | null; organize_identities: { kind: string; display_name: string } | null };
const INCOMING = "id, posted_on, amount_minor::text, currency_code, description, identity_id, categories(name), organize_identities(kind, display_name)";
const toLine = (row: Pick<Incoming, "id" | "posted_on" | "amount_minor" | "currency_code" | "description">): Line => ({ id: row.id, date: row.posted_on, amountMinor: BigInt(row.amount_minor), currency: row.currency_code, description: row.description });
async function loadReceived({ db, workspace }: Pass, known: Guesses): Promise<Received[]> {
  const rows = checked(await db.from("transactions").select(INCOMING).eq("workspace_id", workspace.id).eq("status", "posted").eq("meaning", "unsure").order("posted_on", { ascending: false }).limit(1000).overrideTypes<Incoming[], { merge: false }>())
    .filter(row => known[row.id]?.meaning === undefined);
  const payees = [...new Set(rows.flatMap(row => row.identity_id ?? []))], paid: Incoming[] = [];
  for (let offset = 0; offset < payees.length; offset += 100)
    paid.push(...checked(await db.from("transactions").select(INCOMING).eq("workspace_id", workspace.id).eq("status", "posted").lt("amount_minor", 0).in("identity_id", payees.slice(offset, offset + 100)).order("posted_on", { ascending: false }).limit(1000).overrideTypes<Incoming[], { merge: false }>()));
  const paidTo = Map.groupBy(paid, row => row.identity_id);
  return [...Map.groupBy(rows, row => row.identity_id ?? row.id)].map(([key, [first, ...more]]) => ({ key, kind: first?.organize_identities?.kind ?? "unknown", name: first?.organize_identities?.display_name ?? null, category: first?.categories?.name ?? null,
    payments: (first ? [first, ...more] : []).map(toLine), paidBefore: (paidTo.get(key) ?? []).map(toLine) }));
}
async function readReceived(pass: Pass, ask: Ask) {
  const { db, workspace } = pass, known = await loadGuesses(db, workspace.id), received = await loadReceived(pass, known);
  if (!received.length) return;
  const { readings, guesses } = await judgeReceived(received, ask);
  for (let offset = 0; offset < readings.length; offset += 1000)
    checked(await db.rpc("derive_payment_meanings", { p_workspace_id: workspace.id, p_items: readings.slice(offset, offset + 1000).map(reading => ({ ...reading, by: "ai" })) }));
  await keep(pass, Object.fromEntries([...guesses].map(([id, meaning]) => [id, { meaning }])));
}
const READ = "Read by AI";
async function readMoves({ db, workspace }: Pass, ask: Ask) {
  const cards = checked(await db.from("agent_proposals").select("id, payload, notes").eq("workspace_id", workspace.id).is("run_id", null).eq("kind", "own_transfer").eq("status", "proposed").order("created_at").limit(100))
    .filter(card => !card.notes.includes(READ)).flatMap(card => { const payload = readOwnTransferPayload(card.payload); return "pairs" in payload ? [{ id: card.id, pairs: payload.pairs }] : []; });
  if (!cards.length) return;
  const ids = cards.flatMap(card => card.pairs.slice(0, 10).flatMap(pair => [pair.outId, pair.inId])), rows = new Map<string, { line: Line; account: string }>();
  for (let offset = 0; offset < ids.length; offset += 200)
    for (const row of checked(await db.from("transactions").select("id, posted_on, amount_minor::text, currency_code, description, accounts(name)").eq("workspace_id", workspace.id).in("id", ids.slice(offset, offset + 200)).overrideTypes<(Parameters<typeof toLine>[0] & { accounts: { name: string } })[], { merge: false }>()))
      rows.set(row.id, { line: toLine(row), account: row.accounts.name });
  const moves = cards.flatMap(card => {
    const pairs = card.pairs.flatMap(({ outId, inId }) => { const out = rows.get(outId), into = rows.get(inId); return out && into ? [{ out, into }] : []; }), [first] = pairs;
    return first ? [{ id: card.id, from: first.out.account, to: first.into.account, pairs: pairs.map(pair => ({ out: pair.out.line, into: pair.into.line })) }] : [];
  });
  const { decided, asked } = await judgeMoves(moves, ask), answer = new Map(decided.map(item => [item.id, item.same]));
  for (const id of asked) {
    const same = answer.get(id), pairs = cards.find(card => card.id === id)?.pairs ?? [];
    const linked = same ? await confirmOwnMoves(db, workspace.id, pairs) : 0;
    checked(await db.from("agent_proposals").update({ notes: [READ], ...(same === undefined ? {} : { status: same ? "accepted" : "rejected", result: { auto: true, linked }, decided_at: new Date().toISOString() }) }).eq("id", id).eq("status", "proposed"));
  }
}
export async function readRest(runId: string, workspaceId: string) {
  const pass = await open(runId, workspaceId);
  if (!pass) return;
  await connectPayments(pass.db, workspaceId);
  const { ask, allow } = await loadAsk(pass);
  if (!ask) return;
  await allow(40);
  await readReceived(pass, ask);
  await readMoves(pass, ask);
}
async function shortfall({ db, workspace }: Pass): Promise<Finding[]> {
  const { available } = await evaluatePlanForWorkspace(db, workspace, 30);
  if (available?.status !== "available" || available.amountMinor >= 0n) return [];
  const missing = formatMoney(-available.amountMinor, workspace.display_currency, workspace.locale);
  return [{ kind: "finding", conflictKey: `forecast:shortfall:${available.limitingDate.slice(0, 7)}`, title: `${missing} short on ${available.limitingDate}`, detail: "", confidence: 80, payload: { severity: "high", transactionIds: [] },
    evidence: { facts: [{ label: "Missing", value: missing }], transactions: [], links: [{ label: "Plan", href: "/plan" }] } }];
}
export async function lookAround(runId: string, workspaceId: string) {
  const pass = await open(runId, workspaceId);
  if (!pass) return;
  const { db, workspace, today } = pass;
  const [now, last] = await Promise.all([db.rpc("agent_data_fingerprint", { p_workspace_id: workspaceId }),
    db.from("agent_runs").select("data_fingerprint").eq("workspace_id", workspaceId).eq("status", "completed").not("data_fingerprint", "is", null).order("created_at", { ascending: false }).limit(1).maybeSingle()]);
  const fingerprint = checked(now) as string;
  if (checked(last)?.data_fingerprint === fingerprint) return;
  await syncRecurringProposals({ supabase: ownerDb(workspace.owner_id), workspace });
  const [rows, loans, plans] = await Promise.all([loadLedger(db, workspaceId, daysBefore(today, 400)), loadLoanPayoutIds(db, workspaceId), db.from("spending_plans").select("category_id, currency_code").eq("workspace_id", workspaceId)]);
  const findings = [...oddCharges(rows.filter(row => !loans.has(row.id)), today, workspace.locale), ...await shortfall(pass)], limits = checked(plans);
  const ideas = limits.length ? limitIdeas(await loadLedger(db, workspaceId, daysBefore(today, 130), "effective_transactions"), new Map(checked(await db.from("categories").select("id, name").eq("workspace_id", workspaceId).limit(500)).map(row => [row.id, row.name])),
    limits.map(plan => ({ categoryId: plan.category_id, currencyCode: plan.currency_code })), today, workspace.locale) : [];
  const keys = [...findings, ...ideas].map(item => item.conflictKey), seen = new Set<string>();
  for (let offset = 0; offset < keys.length; offset += 200)
    for (const row of checked(await db.from("agent_proposals").select("conflict_key").eq("workspace_id", workspaceId).in("conflict_key", keys.slice(offset, offset + 200)))) seen.add(row.conflict_key);
  const fresh = [...findings, ...ideas].filter(item => !seen.has(item.conflictKey));
  if (fresh.length) checked(await db.from("agent_proposals").insert(fresh.map(item => ({ workspace_id: workspaceId, run_id: item.kind === "finding" ? runId : null, agent: "helper", kind: item.kind, conflict_key: item.conflictKey,
    title: item.title.slice(0, 200), detail: item.detail, evidence: item.evidence, payload: item.payload, confidence: item.confidence }))));
  await update(pass, { data_fingerprint: fingerprint });
}
export async function moreArrived(runId: string, workspaceId: string) {
  return !!checked(await serviceDb().from("agent_runs").update({ rerun_trigger: null, updated_at: new Date().toISOString() }).eq("id", runId).eq("workspace_id", workspaceId).eq("status", "running").eq("rerun_trigger", "import").select("id").maybeSingle());
}
export async function finishPass(runId: string, workspaceId: string, problems: string[]) {
  const db = serviceDb(), now = new Date().toISOString();
  logInfo("jobs", "pass.finish", problems.length ? "Sorting finished with a problem" : "Sorting finished", problems.length ? { problems } : undefined, { workspaceId, agentRunId: runId });
  const closed = checked(await db.from("agent_runs").update({ status: problems.length ? "failed" : "completed", error: problems.join("; ").slice(0, 2000) || null, finished_at: now, updated_at: now })
    .eq("id", runId).eq("workspace_id", workspaceId).in("status", ["queued", "running"]).select("rerun_trigger").maybeSingle()) as { rerun_trigger: "import" | "sync" | null } | null;
  return closed?.rerun_trigger ?? null;
}
export async function banksSyncing(workspaceId: string) {
  const held = await serviceDb().from("bank_connections").select("id").eq("workspace_id", workspaceId).eq("status", "active").gt("sync_lease_until", new Date().toISOString()).limit(1);
  return !held.error && held.data.length > 0;
}

export const PASS_DEBOUNCE_MS = 3 * 60_000;
type Trigger = "import" | "sync" | "backlog";
export async function startPass(db: Db, workspaceId: string, trigger: Trigger) {
  const arrived = trigger !== "backlog";
  for (let attempt = 0; attempt < 3; attempt++) {
    const active = await db.from("agent_runs").select("id, status").eq("workspace_id", workspaceId).in("status", ["queued", "running"]).limit(1).maybeSingle();
    if (active.error) throw new Error(active.error.message);
    if (active.data?.status === "queued") { if (trigger === "import") await dispatch(db, active.data.id, workspaceId); return active.data.id; }
    if (active.data && !arrived) return active.data.id;
    if (active.data) {
      const marked = await db.from("agent_runs").update({ rerun_trigger: trigger }).eq("id", active.data.id).eq("status", "running").select("id").maybeSingle();
      if (marked.error) throw new Error(marked.error.message);
      if (marked.data) return active.data.id;
      continue;
    }
    const inserted = await db.from("agent_runs").insert({ workspace_id: workspaceId, trigger }).select("id").single();
    if (inserted.error?.code === "23505") continue;
    if (inserted.error) throw new Error(inserted.error.message);
    await dispatch(db, inserted.data.id, workspaceId, trigger === "sync" ? new Date(Date.now() + PASS_DEBOUNCE_MS).toISOString() : undefined);
    return inserted.data.id;
  }
  throw new Error("Sorting could not start; the hourly check tries again");
}
export async function startPassAfter(db: Db, workspaceId: string, importIds: string[], trigger: Trigger) {
  const landed = await db.from("imports").select("id").eq("workspace_id", workspaceId).in("id", importIds).in("status", ["running", "completed"]).gt("new_rows", 0).limit(1);
  if (landed.error) throw new Error(landed.error.message);
  return landed.data.length ? startPass(db, workspaceId, trigger) : null;
}
async function dispatch(db: Db, runId: string, workspaceId: string, notBefore?: string) {
  try {
    const { helper } = await import("@/workflows/helper");
    await start(helper, notBefore ? [runId, workspaceId, notBefore] : [runId, workspaceId]);
  } catch (error) {
    await db.from("agent_runs").update({ status: "failed", error: String(error).slice(0, 2000), finished_at: new Date().toISOString() }).eq("id", runId).eq("workspace_id", workspaceId);
    throw error;
  }
}
export type Backlog = { unsorted: number; recentRuns: string[]; unsortedSinceLatestRun: boolean; aiArrived: boolean; retryAt: string | null; now: number };
export function backlogDue({ unsorted, recentRuns, unsortedSinceLatestRun, aiArrived, retryAt, now }: Backlog) {
  const [latest] = recentRuns;
  if (!unsorted || recentRuns.some(status => status === "queued" || status === "running")) return false;
  if (!latest) return true;
  if (retryAt) return Date.parse(retryAt) <= now;
  if (unsortedSinceLatestRun || aiArrived) return true;
  return latest === "failed" && !(recentRuns.length >= 3 && recentRuns.slice(0, 3).every(status => status === "failed"));
}
export async function startBacklogPass(db: Db, workspaceId: string, now = Date.now()) {
  const unsorted = () => db.from("transactions").select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId).eq("status", "posted").or("merchant_id.is.null,category_id.is.null");
  const [runs, backlog] = await Promise.all([db.from("agent_runs").select("status, created_at, organize_after, model_status").eq("workspace_id", workspaceId).order("created_at", { ascending: false }).limit(3), unsorted()]);
  if (runs.error) throw new Error(runs.error.message);
  if (backlog.error) throw new Error(backlog.error.message);
  const [latest] = runs.data, since = latest && backlog.count ? await unsorted().gt("created_at", latest.created_at) : null;
  if (since?.error) throw new Error(since.error.message);
  const aiArrived = !!latest && ["disabled", "unavailable"].includes(latest.model_status) && await aiConfigured();
  const due = backlogDue({ unsorted: backlog.count ?? 0, recentRuns: runs.data.map(run => run.status), unsortedSinceLatestRun: (since?.count ?? 0) > 0, aiArrived, retryAt: latest?.organize_after ?? null, now });
  return due ? startPass(db, workspaceId, "backlog") : null;
}
export async function sortWithNewAi(workspaceId: string) {
  try { await startBacklogPass(serviceDb(), workspaceId); } catch (error) { logError("ai", "sorting_did_not_start", "Sorting did not start after AI was turned on", error); }
}

const ok = <T,>(result: { data: T | null; error: { message: string } | null }): T => { if (result.error) throw new Error(result.error.message); return result.data as T; };
const COLUMNS = "id, description, amount_minor::text, currency_code, posted_on, category_id, merchant_id, identity_id, organized_by, ai_confidence, ai_reason, organize_op_id";
export const SOURCES = ["ai", "rule", "memory", "system"] as const;
export type Source = (typeof SOURCES)[number];
export const SOURCE_LABEL: Record<Source, string> = { ai: "AI", rule: "Your rule", memory: "Your confirmed payee", system: "Bank data" };
export const PAGE_SIZE = 50;
type Row = { id: string; description: string; amount_minor: string; currency_code: string; posted_on: string; category_id: string | null; merchant_id: string | null;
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
export type Decision = Row & { source: Source; opCreatedAt: string | null };
export type RunGroup = { key: string; createdAt: string; opIds: string[] };
export async function loadDecisions(db: ReadonlyDb, workspaceId: string, options: { source?: Source; page?: number; pageSize?: number } = {}) {
  const pageSize = options.pageSize ?? PAGE_SIZE, offset = (options.page ?? 0) * pageSize;
  const { data, error, count } = await db.from("transactions").select(COLUMNS, { count: "exact" }).eq("workspace_id", workspaceId).in("organized_by", options.source ? [options.source] : [...SOURCES])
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
