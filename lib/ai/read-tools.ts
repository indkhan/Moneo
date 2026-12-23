import { z } from "zod";
import type { ReadonlyWorkspace } from "@/lib/auth";
import type { AiDataScope } from "@/lib/settings";
import { categoryPreviewSchema, loadCategoryPreview } from "@/lib/finance/edit-preview";
import { cashflow, evaluateForecast, financeToolSchemas, forecastInput, getBalances, listAccounts, listGoals, listWealth, searchTransactions } from "@/lib/finance/tools";
import { netWorthInput, readNetWorth } from "@/lib/finance/net-worth-source";
import { investigationSchema } from "@/lib/finance/investigation";
import { evaluateInvestigationScenario, investigationDetail, investigationDetailSchema, investigationScenarioSchema, loadInvestigationEntities, runInvestigation } from "@/lib/finance/investigation-reader";
import { readSharedExpenses, sharedExpensesReadInput } from "@/lib/ai/shared-split";
import { listRecurring } from "@/lib/ai/recurring-proposals";
import { organizeReview, organizeReviewSchema } from "@/lib/ai/organize-proposals";
import { agentFindings } from "@/lib/ai/agent-findings";

export type ReadTool = {
  description: string; inputSchema: z.ZodObject; scopes: AiDataScope[]; scopesFor: (input: unknown) => AiDataScope[];
  alsoReads: AiDataScope[]; run: (input: unknown, latest: ReadonlyWorkspace) => Promise<unknown>;
};

function readTool<Schema extends z.ZodObject>({ scopesFor, alsoReads = [], run, ...definition }: {
  description: string; inputSchema: Schema; scopes: AiDataScope[]; scopesFor?: (input: z.output<Schema>) => AiDataScope[];
  alsoReads?: AiDataScope[]; run: (input: z.output<Schema>, latest: ReadonlyWorkspace) => Promise<unknown>;
}): ReadTool {
  return { ...definition, alsoReads, scopesFor: input => scopesFor?.(input as z.output<Schema>) ?? definition.scopes, run: (input, latest) => run(input as z.output<Schema>, latest) };
}

const noInput = z.object({}).strict();
const canReadImports = (latest: ReadonlyWorkspace) => latest.settings.ai_data_scopes.includes("imports");

export const READ_TOOLS: Record<string, ReadTool> = {
  finance_investigate: readTool({ description: "Answer the actual chosen finance question deterministically: exact current/comparison dates, include/exclude owned account/category/merchant names or IDs, tags/events, posted/pending and classification semantics, multiple groupings, ranking, and complete paginated support. Original currencies stay separate; base uses direct exact posting-date FX and canonical split rounding. Use returned interpretedFilters and live evidence link; never imply full statements or bounds. Read-only, no approval needed.",
    inputSchema: investigationSchema, scopes: ["accounts", "transactions"], alsoReads: ["imports"],
    run: (input, latest) => runInvestigation(input, latest, { canReadImports: canReadImports(latest), sourceVersions: false }) }),
  finance_entities: readTool({ description: "Optional: list owned account, category and merchant names with ids, tags and events. Other tools already accept names and label ids with names.",
    inputSchema: noInput, scopes: ["accounts", "transactions"],
    run: (_input, latest) => loadInvestigationEntities(latest) }),
  finance_detail: readTool({ description: "Read an owned canonical transaction with its effective split/fee components, or a recurring series with complete paginated source transactions. Classification warnings remain explicit.",
    inputSchema: investigationDetailSchema, scopes: ["accounts", "transactions"], scopesFor: input => input.kind === "recurring" ? ["accounts", "transactions", "planning"] : ["accounts", "transactions"], alsoReads: ["imports"],
    run: (input, latest) => investigationDetail(input, latest, { canReadImports: canReadImports(latest) }) }),
  finance_scenario: readTool({ description: "Compare the same investigation against at most 100 hypothetical effective-record amount/date/category overrides. Read-only; canonical ledger, sources, balances and recurrence remain unchanged. Use exact minor-unit strings and owned effective IDs.",
    inputSchema: investigationScenarioSchema, scopes: ["accounts", "transactions"], alsoReads: ["imports"],
    run: (input, latest) => evaluateInvestigationScenario(input, latest, { canReadImports: canReadImports(latest) }) }),
  agents_findings: readTool({ description: "Read what the agent team found in its recent runs: open proposals (categorizations, recurring bills, budgets, anomaly findings) with ids, plus each run's briefing and page link. Set includeDecided to also see accepted and dismissed ones.",
    inputSchema: z.object({ includeDecided: z.boolean().optional() }).strict(), scopes: ["transactions"],
    run: ({ includeDecided }, latest) => agentFindings(latest.supabase, latest.workspace.id, { includeDecided }) }),
  organize_review: readTool({ description: "Read what the organizer (the AI that labels categories and merchants) has done: decisions lists rows labelled by the AI, a rule, a confirmed payee or the bank's data with who decided, confidence, reason and the payee's identityId; memory lists what the owner told it each payee is. Read-only; the owner reviews and undoes on the AI organizer page (/money/organize).",
    inputSchema: organizeReviewSchema, scopes: ["transactions"],
    run: (input, latest) => organizeReview(latest, input) }),
  imports_status: readTool({ description: "Read recorded import workflow status and row counts. Completed means processing finished, not that all financial classifications or current balances are complete. Use this to answer whether imports are still running; do not infer status from balance freshness or filenames.",
    inputSchema: noInput, scopes: ["imports"],
    run: async (_input, latest) => {
      const { data, error } = await latest.supabase.from("imports")
        .select("id, filename, status, total_rows, new_rows, matched_rows, review_rows, classification_review_rows, rejected_rows, error")
        .eq("workspace_id", latest.workspace.id).order("created_at", { ascending: false }).limit(30);
      if (error) throw error;
      return { imports: data ?? [] };
    } }),
  shared_expenses: readTool({ description: "Read shared-expense people and what each person owes by currency from the underlying purchases, exact native amounts with links, plus pending payback questions. Currencies stay separate and are never combined. A pending payback allocates nothing: the share stays open and its question stays in Needs attention at the returned link, which is where the owner confirms it. Read-only.",
    inputSchema: sharedExpensesReadInput, scopes: ["transactions", "planning"],
    run: (input, latest) => readSharedExpenses(latest.supabase, latest.workspace.id, input, latest.workspace.locale) }),
  transactions_previewCategory: readTool({ description: "Read-only impact preview for exact selected transaction UUIDs and an existing category UUID. Returns a link where the user reviews current entries and explicitly confirms an audited bulk change. Never changes any transaction.",
    inputSchema: categoryPreviewSchema, scopes: ["transactions"],
    run: ({ transactionIds, categoryId }, latest) => loadCategoryPreview(latest.supabase, latest.workspace.id, transactionIds, categoryId) }),
  reviews_investigate: readTool({ description: "Investigate the selected query or an explicitly dated default review, with exact spending changes, account evidence, classification limitations and permitted planning evidence. Read-only.",
    inputSchema: z.object({ query: investigationSchema.optional() }).strict(), scopes: ["accounts", "transactions"], alsoReads: ["planning", "imports"],
    run: async ({ query }, latest) => {
      const { loadFinancialReviewEvidence } = await import("@/lib/finance/review-loader");
      return loadFinancialReviewEvidence(latest.supabase, latest.workspace, { timezone: latest.settings.timezone, scopes: latest.settings.ai_data_scopes, now: new Date() }, query);
    } }),
  accounts_list: readTool({ description: "List the user's accounts",
    inputSchema: noInput, scopes: ["accounts"],
    run: (_input, latest) => listAccounts(latest) }),
  accounts_getBalances: readTool({ description: "Get dated balances, provenance and source coverage",
    inputSchema: noInput, scopes: ["accounts"], alsoReads: ["imports"],
    run: (_input, latest) => getBalances(latest, canReadImports(latest)) }),
  analytics_cashflow: readTool({ description: "Exact accepted posted income/spending with source coverage. Choose view base for direct exact posting-date FX and per-canonical-posting half-away rounding, or original for separate currency subtotals. Omitted view preserves single-currency accounting. Conversion completeness does not prove statement completeness; partial totals are not bounds. Missing rates return incomplete evidence, never guessed money.",
    inputSchema: financeToolSchemas.periodInput, scopes: ["transactions"], alsoReads: ["imports"],
    run: (input, latest) => cashflow(input, latest, canReadImports(latest)) }),
  transactions_search: readTool({ description: "Find transactions, newest first within each kind of match. Filter by description text (rows containing it come first with match \"text\", then rows whose description is similar, such as a nickname or typo of the name, with match \"similar_name\": judge those yourself), posted date range (from/to), absolute amount range in minor units, and limit (default 20, max 50). Names are loose (nicknames, short forms, typos; messy bank text): a close name alone is not a match, the amount, currency and direction must fit too. An empty result usually means a bad search: try a shorter part of the name, or the amount with a date range, before saying it isn't there.",
    inputSchema: financeToolSchemas.searchInput, scopes: ["transactions"],
    run: (input, latest) => searchTransactions(input, latest) }),
  recurring_list: readTool({ description: "List confirmed recurring payments and income (id, name, amount, direction, cadence, next date, category) and detected suggestions not yet confirmed. Use before recurring_propose to change, remove or confirm one.",
    inputSchema: noInput, scopes: ["transactions", "planning"],
    run: (_input, latest) => listRecurring(latest) }),
  goals_list: readTool({ description: "List the user's goals",
    inputSchema: noInput, scopes: ["planning"],
    run: (_input, latest) => listGoals(latest) }),
  wealth_list: readTool({ description: "List what the Wealth page holds: money the user lent to people and owes to people (by person), plus other assets, holdings and debts, with totals per currency. Use for questions like \"how much have I lent and to whom\" or \"what do I owe\".",
    inputSchema: noInput, scopes: ["planning"],
    run: (_input, latest) => listWealth(latest) }),
  net_worth: readTool({ description: "The user's net worth, today or on any past date, from the same calculation as Home and Wealth: the total, its parts, this month's change split into money in and out, investments and newly added, what was left out, how fresh each input is, and transfers with one side so far. Pass `days` for a daily trend. Quote this total; never work out net worth from balances and wealth yourself.",
    inputSchema: netWorthInput, scopes: ["accounts", "planning"],
    run: (input, latest) => readNetWorth(latest, input) }),
  forecast_evaluate: readTool({ description: "Deterministic account headroom and dated funding shortfalls with source coverage. Choose accountId for available to spend; aggregate cash requires explicit funding. Cases are assumptions, not probabilities",
    inputSchema: forecastInput, scopes: ["accounts", "transactions", "planning"], alsoReads: ["imports"],
    run: (input, latest) => evaluateForecast(input, latest) }),
};

export const readToolsFor = (scopes: readonly AiDataScope[]) => Object.entries(READ_TOOLS).filter(([, definition]) => definition.scopes.every(scope => scopes.includes(scope)));
