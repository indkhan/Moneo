import { allPages } from "@/lib/all-pages";
import { z } from "zod";
import { accountLiquidity, availableToSpend, forecastDaily, withInternalFunding, serializeAccountLiquidity, summarizeCashflow, forecastInput } from "./calculations";
import { evaluatePlanForWorkspace } from "./model";
import { loadBalanceEvidence, resolveBalances, loadRates } from "./balances";
import { buildSourceCoverage, loadSourceCoverageMetadata } from "./source-coverage";
import { expenditurePosting, reportExpenditure } from "./expenditure";
import { loadWealthItems, wealthOverview } from "./wealth";
import { calendarDate } from "./calendar";
import { listSharedExpensePeople, loadSharedPeopleMovements, sharedPeopleTotals } from "./shared-expenses";
import { containingText } from "@/lib/like-pattern";
import type { ReadonlyDb } from "@/lib/database";
import type { WorkspaceSettings } from "@/lib/workspace-settings";

export {forecastInput} from "./calculations";
const periodInput = z.object({ from: z.iso.date(), to: z.iso.date(), currencyCode: z.string().regex(/^[A-Z]{3}$/), view: z.enum(["original", "base"]).optional(), accountIds: z.array(z.uuid()).max(100).optional() });
const minorAmount = z.string().regex(/^\d{1,18}$/);
const searchInput = z.object({
  query: z.string().trim().min(1).max(100).optional(),
  from: z.iso.date().optional(), to: z.iso.date().optional(),
  minAmountMinor: minorAmount.optional(), maxAmountMinor: minorAmount.optional(),
  limit: z.number().int().min(1).max(50).default(20),
}).strict();
export async function listAccounts(context: FinanceContext) {
  const { supabase, workspace } = context;
  const { data, error } = await supabase.from("accounts").select("id, name, type, currency_code, version")
    .eq("workspace_id", workspace.id).order("name");
  if (error) throw error;
  return data;
}
export async function getBalances(context: FinanceContext, canReadImports = true, retainSupport = false) {
  const { supabase, workspace } = context;
  const [evidence, sourceMetadata] = await Promise.all([loadBalanceEvidence(supabase, workspace.id, new Date().toISOString()), loadSourceCoverageMetadata(supabase, workspace.id, canReadImports)]);
  return resolveBalances(evidence.accounts.filter(account => !account.archived_at), evidence.snapshots, evidence.ledger, evidence.asOf, workspace.timezone, sourceMetadata).map(account => retainSupport ? { ...account,
    calculationEvidence: { snapshots: evidence.snapshots.filter(snapshot => snapshot.account_id === account.id), ledger: evidence.ledger.filter(row => row.account_id === account.id) } } : account);
}
export async function cashflow(input: unknown, context: FinanceContext, canReadImports = true) {
  const { from, to, currencyCode, view, accountIds } = periodInput.parse(input);
  if (from > to) throw new Error("From date is after to date");
  const { supabase, workspace } = context;
  function loadRows() {
    return allPages<{ id: string; parent_transaction_id: string; account_id: string; posted_on: string; version: number; amount_minor: string; currency_code: string; status: string; kind: string; review_reasons: string[]; person_id: string | null }>((start, end, count) => {
      const query = supabase.from("effective_transactions")
        .select("id, parent_transaction_id, account_id, posted_on:counts_on, version, amount_minor::text, currency_code, status, kind, review_reasons, person_id", count ? { count } : undefined)
        .eq("workspace_id", workspace.id).gte("counts_on", from).lte("counts_on", to);
      return (accountIds ? query.in("account_id", accountIds) : query).order("id").range(start, end);
    });
  }
  const [rows, sourceMetadata, rates] = await Promise.all([loadRows(), loadSourceCoverageMetadata(supabase, workspace.id, canReadImports),
    view === "base" ? loadRates(supabase, workspace.id, currencyCode, { from, to }) : []]);
  const sourceCoverage = buildSourceCoverage({ from, to, ...(view ? {} : { currencyCode }), ...(accountIds ? { accountIds } : {}) }, rows, sourceMetadata?.imports, sourceMetadata?.sources);
  if (view) {
    const reporting = reportExpenditure(rows.map(expenditurePosting), rates, { from, to, currencyCode, view, accountIds });
    return { from, to, currencyCode, sourceCoverage, reporting, calculationEvidence: { rows, rates }, conversionCoverage: reporting.conversionCoverage, resultBasis: reporting.resultBasis,
      ...(reporting.totals ?? { unavailable: reporting.limitation ?? "Reporting evidence unavailable" }),
      evidence: { transactionCount: rows.length, includedTransactionCount: reporting.includedTransactionCount, excludedPendingAndTransfers: true,
        excludedReviewRows: reporting.conversionCoverage.excludedClassificationCount, partial: reporting.status === "incomplete", limitation: reporting.limitation } };
  }
  const total = summarizeCashflow(rows.map(row => ({
    amountMinor: BigInt(row.amount_minor), currencyCode: row.currency_code,
    status: row.status as "posted" | "pending", kind: row.kind as "ordinary" | "transfer" | "refund",
    reviewReasons: row.review_reasons,
  })), currencyCode);
  return total ? {
    from, to, currencyCode, sourceCoverage, calculationEvidence: { rows }, incomeMinor: total.incomeMinor.toString(),
    spendingMinor: total.spendingMinor.toString(), netMinor: total.netMinor.toString(),
    evidence: { transactionCount: rows.length, excludedPendingAndTransfers: true,
      includedTransactionCount: rows.filter(row => row.status === "posted" && row.kind !== "transfer" && !row.review_reasons?.length).length,
      excludedReviewRows: total.excludedReviewRows ?? 0, partial: total.partial ?? false,
      ...(total.partial ? { limitation: "Some rows await classification review and are excluded." } : {}) },
  } : { unavailable: "Some transactions require currency conversion", from, to, currencyCode, sourceCoverage, calculationEvidence: { rows } };
}
export async function searchTransactions(input: unknown, context: FinanceContext) {
  const { query, from, to, minAmountMinor, maxAmountMinor, limit } = searchInput.parse(input);
  const { supabase, workspace } = context;
  const filtered = () => {
    let request = supabase.from("transactions")
      .select("id, account_id, category_id, merchant_id, posted_on, description, amount_minor::text, currency_code, status, kind, review_reasons, version")
      .eq("workspace_id", workspace.id);
    if (from) request = request.gte("posted_on", from);
    if (to) request = request.lte("posted_on", to);
    if (minAmountMinor || maxAmountMinor) {
      const low = minAmountMinor ?? "0", high = maxAmountMinor ?? "999999999999999999";
      request = request.or(`and(amount_minor.gte.${low},amount_minor.lte.${high}),and(amount_minor.gte.-${high},amount_minor.lte.-${low})`);
    }
    return request.order("posted_on", { ascending: false });
  };
  const [exact, similar] = await Promise.all([
    (query ? filtered().ilike("description", containingText(query)) : filtered()).limit(limit),
    query ? supabase.rpc("similar_transaction_ids", { p_workspace_id: workspace.id, p_query: query, ...(from && { p_from: from }), ...(to && { p_to: to }),
      ...(minAmountMinor && { p_min_minor: minAmountMinor }), ...(maxAmountMinor && { p_max_minor: maxAmountMinor }), p_limit: limit }) : null,
  ]);
  if (exact.error) throw exact.error;
  if (similar?.error) throw similar.error;
  const exactIds = new Set((exact.data ?? []).map(row => row.id));
  const similarIds = ((similar?.data ?? []) as { id: string }[]).map(row => row.id).filter(id => !exactIds.has(id));
  const room = limit - exactIds.size;
  const close = room > 0 && similarIds.length ? await filtered().in("id", similarIds).limit(room) : null;
  if (close?.error) throw close.error;
  const data = [...(exact.data ?? []).map(row => ({ ...row, match: "text" as const })), ...(close?.data ?? []).map(row => ({ ...row, match: "similar_name" as const }))];
  const parents = data;
  type EffectiveSearchRow = { id: string; parent_transaction_id: string; amount_minor: string; currency_code: string; status: string; kind: string; review_reasons: string[]; person_id: string | null; refund_of_id: string | null };
  const effective: EffectiveSearchRow[] = [];
  if (parents.length) for (let offset = 0; ; offset += 500) {
    const page = await supabase.from("effective_transactions")
      .select("id, parent_transaction_id, account_id, posted_on, amount_minor::text, currency_code, status, kind, review_reasons, category_id, merchant_id, version, person_id, refund_of_id")
      .eq("workspace_id", workspace.id).in("parent_transaction_id", parents.map(row => row.id)).order("id").range(offset, offset + 499);
    if (page.error) throw page.error;
    if (effective.length + (page.data?.length ?? 0) > 100_000) throw new Error("Search allocation evidence exceeds the current limit");
    effective.push(...(page.data ?? []) as EffectiveSearchRow[]);
    if (!page.data || page.data.length < 500) break;
  }
  return parents.map(row => {
    const components = effective.filter(component => component.parent_transaction_id === row.id);
    const personal = components.filter(component => !component.person_id);
    const unresolved = Boolean(row.review_reasons?.length || components.some(component => component.review_reasons?.length));
    const confirmedSpending = !unresolved && (personal.length
      ? personal.some(component => component.status === "posted" && component.kind === "ordinary" && BigInt(component.amount_minor) < 0n)
      : row.status === "posted" && row.kind === "ordinary" && BigInt(row.amount_minor) < 0n);
    const financialKind = unresolved ? null : components.length && components.every(component => component.kind === "transfer") ? "transfer" : components.find(component => component.id === row.id)?.kind ?? row.kind;
    return { ...row, review_reasons: row.review_reasons ?? [], classificationStatus: unresolved ? "unresolved" : "resolved",
      financialKind, confirmedSpending,
      amountBasis: "canonical_parent", effectiveRows: components,
      allocationSemantics: "Parent amount; effectiveRows are its split components (do not add both).",
      link: `/money/transactions?transaction=${row.id}` };
  });
}
export async function listWealth(context: FinanceContext) {
  const { supabase, workspace } = context;
  const [items, movements, people] = await Promise.all([
    loadWealthItems(supabase, workspace.id),
    loadSharedPeopleMovements(supabase, workspace.id),
    listSharedExpensePeople(supabase, workspace.id),
  ]);
  const names = new Map(people.map(person => [person.id, person.name]));
  const totals = sharedPeopleTotals(movements, calendarDate(new Date(), workspace.timezone))
    .map(total => ({ ...total, personName: names.get(total.personId) ?? "Unknown person" }));
  return wealthOverview(items, totals);
}
export async function listGoals(context: FinanceContext) {
  const { supabase, workspace } = context;
  const { data, error } = await supabase.from("goals")
    .select("id, name, target_minor::text, currency_code, target_date, status, version")
    .eq("workspace_id", workspace.id).order("created_at", { ascending: false });
  if (error) throw error;
  return data;
}
export async function evaluateForecast(input: unknown, context: FinanceContext) {
  const args = forecastInput.parse(input);
  const plan = await evaluatePlanForWorkspace(context.supabase, context.workspace, args.horizonDays, args.scenarioId, { canReadImports: context.settings.ai_data_scopes.includes("imports") });
  const assumptions = withInternalFunding(plan.input, (args.funding ?? []).map(funding => ({ ...funding, amountMinor: BigInt(funding.amountMinor) })));
  const forecast = forecastDaily(assumptions), available = availableToSpend(assumptions);
  const calculationEvidence = JSON.parse(JSON.stringify({ source: plan.calculationEvidence, input: assumptions, forecast, available }, (_key, value) => typeof value === "bigint" ? value.toString() : value));
  if (forecast.status === "unavailable" || available.status === "unavailable")
    return { status: "unavailable", sourceCoverage: plan.sourceCoverage, calculationEvidence, peopleOwed: plan.peopleOwed, missingInputs: [...new Set([
      ...(forecast.status === "unavailable" ? forecast.missingInputs : []),
      ...(available.status === "unavailable" ? available.missingInputs : []),
    ])] };
  const last = forecast.days.at(-1);
  if (!last) throw new Error("The forecast has no days");
  const liquidity = accountLiquidity(assumptions);
  if (liquidity.status === "unavailable") return { ...liquidity, sourceCoverage: plan.sourceCoverage, calculationEvidence };
  const account = args.accountId ? liquidity.accounts.find(account => account.accountId === args.accountId) : undefined;
  if (args.accountId && !account) throw new Error("Unknown account");
  return { status: "available", sourceCoverage: plan.sourceCoverage, resultBasis: plan.resultBasis, currencyCode: assumptions.currencyCode, horizonDays: args.horizonDays, peopleOwed: plan.peopleOwed,
    period: { from: assumptions.startDate, to: last.date },
    calculationEvidence: { ...calculationEvidence, liquidity: serializeAccountLiquidity(liquidity) },
    expectedMinor: last.expectedMinor.toString(), conservativeMinor: last.conservativeMinor.toString(),
    optimisticMinor: last.optimisticMinor.toString(), availableToSpendMinor: account?.spendableMinor.toString() ?? null,
    accountId: account?.accountId ?? null, limitingDate: account?.spendingLimitingDate ?? null,
    aggregateAvailableMinor: available.amountMinor.toString(), aggregateLimitingDate: available.limitingDate,
    aggregateRequiresExplicitFunding: true, liquidity: serializeAccountLiquidity(liquidity), casesAreAssumptionsNotProbabilities: true };
}
export const financeToolSchemas = { periodInput, searchInput };

export type FinanceContext = {
  supabase: ReadonlyDb;
  workspace: { id: string; display_currency: string; timezone: string };
  settings: Pick<WorkspaceSettings, "timezone" | "ai_data_scopes">;
};
