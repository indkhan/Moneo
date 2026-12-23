import type { ReadonlyDb, WorkspaceRelation } from "@/lib/database";
import { netWorth } from "@/lib/finance/net-worth";
import { loadNetWorthEvidence, netWorthModel } from "./net-worth-source";
import type { AiDataScope } from "@/lib/workspace-settings";
import { loadBalanceEvidence } from "./balances";
import { calendarDate } from "./calendar";
import { buildReviewEvidence, buildPlanningReview, type ReviewTransaction } from "./review";
import { evaluatePlanForWorkspace } from "./model";
import { loadRates } from "./rates";
import { loadWealthItems, wealthEvidence } from "./wealth";
import { buildSourceCoverage, loadSourceCoverageMetadata } from "./source-coverage";
import { investigationSchema } from "./investigation";
import { runInvestigation } from "./investigation-reader";
import { toolSourceVersion } from "./tool-evidence";
import { loadSharedPeopleMovements, sharedPeopleTotals } from "./shared-expenses";

export type ReviewEvidenceInput = { timezone: string; scopes: readonly AiDataScope[]; now: Date };

export async function loadFinancialReviewEvidence(db: ReadonlyDb, workspace: { id: string; display_currency: string; timezone: string }, input: ReviewEvidenceInput, query?: unknown) {
  const balances = await loadBalanceEvidence(db, workspace.id, input.now.toISOString());
  const to = calendarDate(balances.asOf, input.timezone);
  const from = new Date(Date.parse(`${to}T00:00:00Z`) - 89 * 86400000).toISOString().slice(0, 10);
  const comparisonFrom = new Date(Date.parse(`${from}T00:00:00Z`) - 90 * 86400000).toISOString().slice(0, 10);
  async function rows<T>(table: WorkspaceRelation, columns: string, periodFrom?: string): Promise<T[]> {
    const result: T[] = [];
    for (let offset = 0; offset <= 10000; offset += 500) {
      let query = db.from(table).select(columns).eq("workspace_id", workspace.id);
      if (periodFrom) query = query.gte("posted_on", periodFrom).lte("posted_on", to);
      const page = await query.order("id").range(offset, offset + 499);
      if (page.error) throw page.error;
      if (offset === 10000 && page.data.length) throw new Error("Review evidence exceeds the current 10,000-row limit");
      result.push(...page.data as T[]);
      if (page.data.length < 500) break;
    }
    return result;
  }
  const budgets = input.scopes.includes("planning") ? await rows<Parameters<typeof buildPlanningReview>[0]["budgets"][number]>("spending_plans", "id, category_id, currency_code, limit_minor::text, enabled, rollover, rollover_from, version") : [];
  const historyStart = budgets.flatMap(budget => budget.enabled && budget.rollover && budget.rollover_from &&
    Date.parse(`${to.slice(0, 7)}-01T00:00:00Z`) - Date.parse(`${budget.rollover_from}T00:00:00Z`) <= 3660 * 86400000 ? [budget.rollover_from] : []).sort()[0];
  const transactions = await rows<ReviewTransaction & { tags: string[]; event_name: string | null; version: number; description: string }>("effective_transactions", "id, account_id, parent_transaction_id, amount_minor::text, currency_code, status, kind, review_reasons, posted_on, category_id, merchant_id, refund_of_id, person_id, tags, event_name, version, description", historyStart && historyStart < comparisonFrom ? historyStart : comparisonFrom);
  const [categories, merchants] = await Promise.all([rows<{ id: string; name: string }>("categories", "id, name"), rows<{ id: string; name: string }>("merchants", "id, name")]);
  const refunds = [...new Set(transactions.flatMap(row => row.refund_of_id ? [row.refund_of_id] : []))];
  const sharedRefunds = new Set<string>();
  for (let offset = 0; offset < refunds.length; offset += 100) {
    const shared = await db.from("transaction_splits").select("parent_transaction_id").eq("workspace_id", workspace.id).not("person_id", "is", null).in("parent_transaction_id", refunds.slice(offset, offset + 100));
    if (shared.error) throw shared.error;
    for (const item of shared.data ?? []) sharedRefunds.add(item.parent_transaction_id);
  }
  for (let offset = 0; offset < refunds.length; offset += 100) {
    const originals = await db.from("transactions").select("id, category_id").eq("workspace_id", workspace.id).in("id", refunds.slice(offset, offset + 100));
    if (originals.error) throw originals.error;
    for (const row of transactions) if (row.refund_of_id) row.refund_category_id = sharedRefunds.has(row.refund_of_id) && row.category_id ? row.category_id : originals.data?.find(original => original.id === row.refund_of_id)?.category_id ?? row.refund_category_id;
  }
  const current = transactions.filter(row => row.posted_on >= from);
  const sourceMetadata = await loadSourceCoverageMetadata(db, workspace.id, input.scopes.includes("imports"));
  const coverage = (scope: Parameters<typeof buildSourceCoverage>[0]) => buildSourceCoverage(scope, transactions, sourceMetadata?.imports, sourceMetadata?.sources);
  const sourceCoverage = coverage({ from, to });
  const base = { ...buildReviewEvidence(balances.accounts.filter(account => !account.archived_at), balances.snapshots, current, from, to, { ...balances, timeZone: input.timezone, sourceMetadata }), sourceCoverage };
  const peoplePromise = loadSharedPeopleMovements(db, workspace.id);
  const worth = netWorthModel(await loadNetWorthEvidence(db, { id: workspace.id, timezone: input.timezone }, { balances: Promise.resolve(balances), people: peoplePromise }));
  const defaultQuery = investigationSchema.parse({ version: 1, period: { from, to }, comparison: { from: comparisonFrom, to: new Date(Date.parse(`${from}T00:00:00Z`) - 86400000).toISOString().slice(0, 10) }, groupBy: ["category", "merchant"] });
  const queryInvestigation = await runInvestigation(query ?? defaultQuery, { supabase: db, workspace }, { canReadImports: input.scopes.includes("imports") });
  const investigation = { ...queryInvestigation, entities: { accounts: balances.accounts.map(a => ({ id: a.id, name: a.name })), categories, merchants } };
  const calculationEvidence = { balances: { accounts: balances.accounts, snapshots: balances.snapshots, ledger: balances.ledger }, transactions, categories, merchants, budgets, sourceMetadata };
  if (!input.scopes.includes("planning")) return { ...base, investigation, queryInvestigation, calculationEvidence, sourceVersion: toolSourceVersion(calculationEvidence), planning: { unavailable: "AI access to planning is disabled in Settings" } };
  const [goals, allocations, budgetHistory, assumptions, wealth, rates, plan] = await Promise.all([
    rows<Parameters<typeof buildPlanningReview>[0]["goals"][number]>("goals", "id, name, currency_code, target_minor::text, recorded_saved_minor::text, saved_as_of, planned_monthly_minor::text, contribution_starts_on, target_date, status, version"),
    rows<{ goal_id: string; account_id: string; amount_minor: string }>("goal_allocations", "id, goal_id, account_id, amount_minor::text, version"),
    rows<NonNullable<Parameters<typeof buildPlanningReview>[0]["budgetHistory"]>[number]>("spending_plan_limits", "id, plan_id, limit_minor::text, enabled, version, effective_month"),
    rows<{ id: string; name: string; account_id: string | null; amount_minor: string; currency_code: string; cadence: string; starts_on: string; schedule_anchor_on: string | null; source: string; ends_on: string | null; confirmed: boolean; enabled: boolean; removed_at: string | null; version: number }>("financial_assumptions", "id, name, account_id, amount_minor::text, currency_code, cadence, starts_on, schedule_anchor_on, source, ends_on, confirmed, enabled, removed_at, version"),
    loadWealthItems(db, workspace.id), loadRates(db, workspace.id, workspace.display_currency, { from: transactions.reduce((first, row) => row.posted_on < first ? row.posted_on : first, from), to }), evaluatePlanForWorkspace(db, { ...workspace, timezone: input.timezone }, 90, undefined,
      { canReadImports: input.scopes.includes("imports"), sourceMetadata: Promise.resolve(sourceMetadata), people: peoplePromise }),
  ]);
  const datedWealth = wealthEvidence(wealth, to);
  const budgetCoverage = Object.fromEntries(budgets.map(budget => [budget.id, coverage({ from: budget.rollover && budget.rollover_from ? budget.rollover_from : `${to.slice(0, 7)}-01`, to, currencyCode: budget.currency_code })]));
  const planning = { ...buildPlanningReview({ today: to, goals, allocations: allocations.map(item => ({ ...item, currency_code: balances.accounts.find(account => account.id === item.account_id)?.currency_code })), rates, budgets, budgetHistory, budgetCoverage, transactions, categories }),
    obligations: assumptions.filter(row => row.confirmed && row.enabled && !row.removed_at).map(row => ({ ...row, link: "/money/recurring" })),
    wealth: { included: datedWealth.included, excludedLinked: datedWealth.excludedLinked, missingInputs: datedWealth.missingInputs, outdated: datedWealth.outdated, sourceCoverage: datedWealth.sourceCoverage, manualRecords: datedWealth.manualRecords, people: sharedPeopleTotals(worth.people, to), link: "/money/wealth" },
    forecast: { evaluatedOn: to, horizonDays: 90, currency: workspace.display_currency, sourceVersion: plan.sourceVersion, sourceCoverage: plan.sourceCoverage, resultBasis: plan.resultBasis, available: plan.available, daily: plan.forecast, obligations: plan.input.events, link: "/plan" } };
  const fullCalculationEvidence = JSON.parse(JSON.stringify({ ...calculationEvidence, goals, allocations, budgetHistory, assumptions, wealth, planInput: plan.input, forecastSource: plan.calculationEvidence }, (_key, value) => typeof value === "bigint" ? value.toString() : value));
  const [lastDay] = worth.points([to > worth.today ? worth.today : to]);
  return { ...base, accountBalanceTotals: base.netWorth, netWorth: lastDay ? Object.fromEntries([...netWorth(lastDay)].map(([currency, amount]) => [currency, amount.toString()])) : {}, investigation, queryInvestigation,
    calculationEvidence: fullCalculationEvidence, sourceVersion: toolSourceVersion(fullCalculationEvidence),
    planning: JSON.parse(JSON.stringify(planning, (_key, value) => typeof value === "bigint" ? value.toString() : value)) as Record<string, unknown> };
}
