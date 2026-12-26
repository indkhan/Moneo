import { NoObjectGeneratedError, NoOutputGeneratedError, Output, generateText, stepCountIs } from "ai";
import { aiConfigured, modelForSettings } from "@/lib/ai/provider";
import { syncRecurringProposals } from "@/lib/ai/proposals";
import { checked, type Db } from "@/lib/database";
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
import { loadGuesses, type Guesses } from "./guesses";
import { loadJudgedLabels, loadOrganizeInput } from "./load";

type Workspace = { id: string; owner_id: string; display_currency: string; timezone: string; locale: string };
type Pass = { db: Db; runId: string; workspace: Workspace; settings: WorkspaceSettings; today: string };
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
    const [{ start }, { helper }] = await Promise.all([import("workflow/api"), import("@/workflows/helper")]);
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
