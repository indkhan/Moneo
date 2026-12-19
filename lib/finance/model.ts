import type { ReadonlyDb } from "@/lib/database";
import { accountLiquidity, availableToSpend, forecastDaily, type ForecastEvent, type ForecastInput } from "./calculations";
import { convertFx } from "./fx";
import { loadBalanceEvidence, resolveBalances } from "./balances";
import { calendarDate } from "./calendar";
import { buildDebtForecast, loadWealthItems } from "./wealth";
import { defaultForecastPreferences, forecastCases, forecastPreferencesSchema } from "./preferences";
import { recurringDateTolerance } from "./recurring";
import { reconcileOccurrence, settlementPosting, type OccurrenceSettlement } from "./recurring-occurrences";
import { buildSourceCoverage, loadSourceCoverageMetadata } from "./source-coverage";
import { evidenceFingerprint } from "./evidence-receipts";
import { loadSharedPeopleMovements, sharedPeopleTotals } from "./shared-expenses";

type Scheduled = { account_id: string | null; amount_minor: string; currency_code: string; cadence: string; starts_on: string; ends_on: string | null; enabled?: boolean; source?: string; schedule_anchor_on?: string | null };

type ScheduledEvent = ForecastEvent & { conservativeMinor: bigint; optimisticMinor: bigint };

export function expandSchedule(item: Scheduled, start: string, days: number, uncertaintyBps = 1000): ScheduledEvent[] {
  if (item.enabled === false || !item.account_id) return [];
  const anchor = item.schedule_anchor_on ?? item.starts_on;
  const first = new Date(`${anchor}T00:00:00Z`);
  const horizon = new Date(`${start}T00:00:00Z`);
  const end = new Date(horizon.getTime() + days * 86400000);
  const events: ScheduledEvent[] = [];
  const elapsedDays = Math.max(0, Math.floor((horizon.getTime() - first.getTime()) / 86400000));
  let firstIndex = 0;
  if (item.cadence === "daily") firstIndex = elapsedDays;
  else if (item.cadence === "weekly" || item.cadence === "biweekly") firstIndex = Math.floor(elapsedDays / (item.cadence === "weekly" ? 7 : 14));
  else if (item.cadence === "monthly" || item.cadence === "quarterly") firstIndex = Math.max(0, Math.floor(((horizon.getUTCFullYear() - first.getUTCFullYear()) * 12 + horizon.getUTCMonth() - first.getUTCMonth()) / (item.cadence === "monthly" ? 1 : 3)) - 1);
  else if (item.cadence === "yearly") firstIndex = Math.max(0, horizon.getUTCFullYear() - first.getUTCFullYear() - 1);
  const startMonth = first.getUTCMonth();
  const startDate = first.getUTCDate();
  for (let n = firstIndex; n < firstIndex + days + 2; n++) {
    const date = new Date(first);
    if (item.cadence === "once" && n > 0) break;
    if (item.cadence === "daily") date.setUTCDate(first.getUTCDate() + n);
    else if (item.cadence === "weekly" || item.cadence === "biweekly") date.setUTCDate(first.getUTCDate() + (item.cadence === "weekly" ? 7 : 14) * n);
    else if (item.cadence === "monthly" || item.cadence === "quarterly") {
      date.setUTCDate(1);
      date.setUTCMonth(first.getUTCMonth() + (item.cadence === "monthly" ? 1 : 3) * n);
      const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
      date.setUTCDate(Math.min(startDate, lastDay));
    } else if (item.cadence === "yearly") {
      const targetYear = first.getUTCFullYear() + n;
      const lastDay = new Date(Date.UTC(targetYear, startMonth + 1, 0)).getUTCDate();
      date.setUTCFullYear(targetYear);
      date.setUTCMonth(startMonth);
      date.setUTCDate(Math.min(startDate, lastDay));
    } else if (item.cadence !== "once") throw new Error(`Unknown cadence: ${item.cadence}`);
    if (date >= end || (item.ends_on && date.toISOString().slice(0, 10) > item.ends_on)) break;
    if (date < horizon || date.toISOString().slice(0, 10) < item.starts_on) continue;
    const amount = BigInt(item.amount_minor);
    events.push({ date: date.toISOString().slice(0, 10), accountId: item.account_id,
      ...forecastCases(amount, uncertaintyBps) });
  }
  return events;
}

export async function evaluatePlanForWorkspace(supabase: ReadonlyDb, workspace: { id: string; display_currency: string; timezone: string }, horizonDays = 30, scenarioId?: string,
  evidence?: { balanceEvidence?: ReturnType<typeof loadBalanceEvidence>; wealth?: ReturnType<typeof loadWealthItems>; canReadImports?: boolean; sourceMetadata?: ReturnType<typeof loadSourceCoverageMetadata>; people?: PromiseLike<Awaited<ReturnType<typeof loadSharedPeopleMovements>>> }) {
  if (!Number.isInteger(horizonDays) || horizonDays < 1 || horizonDays > 365) throw new Error("Invalid forecast horizon");
  async function allRows<T>(query: { range(from: number, to: number): PromiseLike<{ data: T[] | null; error: unknown }> }) {
    const rows: T[] = [];
    for (let offset = 0; ; offset += 500) {
      const page = await query.range(offset, offset + 499);
      if (page.error) throw page.error;
      rows.push(...(page.data ?? []));
      if (!page.data || page.data.length < 500) return rows;
    }
  }
  const sourceMetadataPromise = evidence?.sourceMetadata ?? loadSourceCoverageMetadata(supabase, workspace.id, evidence?.canReadImports ?? true);
  const [balanceEvidence, wealth, preferencesResult,
    allocations, assumptions, rates, recurringSeries, settlements, sourceMetadata, people] = await Promise.all([
      evidence?.balanceEvidence ?? loadBalanceEvidence(supabase, workspace.id, new Date().toISOString()),
      evidence?.wealth ?? loadWealthItems(supabase, workspace.id),
      supabase.from("forecast_preferences").select("currency_code, safety_buffer_minor::text, daily_spending_minor::text, uncertainty_bps, spending_account_id, spending_starts_on, version").eq("workspace_id", workspace.id).maybeSingle(),
      allRows(supabase.from("goal_allocations").select("id, goal_id, account_id, amount_minor::text, version").eq("workspace_id", workspace.id).order("id")),
      allRows(supabase.from("financial_assumptions").select("id, name, source, account_id, amount_minor::text, currency_code, cadence, starts_on, schedule_anchor_on, recurring_evidence_eligible, ends_on, enabled, confirmed, version")
        .eq("workspace_id", workspace.id).eq("enabled", true).eq("confirmed", true).is("removed_at", null).order("id")),
      allRows(supabase.from("fx_rates").select("id, from_currency, to_currency, rate_text, rate_date, source, created_at")
        .eq("workspace_id", workspace.id).eq("to_currency", workspace.display_currency).order("id")),
      allRows(supabase.from("recurring_series").select("id, assumption_id, recurring_series_transactions(transaction_id)")
        .eq("workspace_id", workspace.id).in("status", ["confirmed", "dismissed"]).eq("evidence_invalidated", false).order("id")),
      allRows<OccurrenceSettlement>(supabase.from("recurring_occurrence_settlements")
        .select("id, assumption_id, scheduled_on, transaction_id, completes_occurrence, receipt, undone_at, version")
        .eq("workspace_id", workspace.id).order("id")),
      sourceMetadataPromise,
      evidence?.people ?? loadSharedPeopleMovements(supabase, workspace.id),
    ]);
  if (preferencesResult.error) throw preferencesResult.error;
  const preferences = preferencesResult.data ? forecastPreferencesSchema.parse(preferencesResult.data) : defaultForecastPreferences(workspace.display_currency);
  const preferencesVersion = preferencesResult.data?.version ?? 0;
  const conversions: { input: Parameters<typeof convertFx>[0]; requestedDate: string; selectedRate: unknown; result: ReturnType<typeof convertFx> }[] = [];
  const convert = (amount: bigint, from: string, date: string) => {
    const rate = (rates ?? []).filter(row => row.from_currency === from && row.rate_date <= date)
      .sort((a, b) => b.rate_date.localeCompare(a.rate_date))[0];
    const input = { amountMinor: amount, from, to: workspace.display_currency,
      rate: rate?.rate_text, source: rate?.source ?? "forecast", date: rate?.rate_date ?? date };
    const result = convertFx(input);
    conversions.push({ input, requestedDate: date, selectedRate: rate ?? null, result });
    return result.status === "available" ? result.converted.amountMinor : null;
  };
  const reserved = new Map<string, bigint>();
  for (const allocation of allocations ?? []) reserved.set(allocation.account_id, (reserved.get(allocation.account_id) ?? 0n) + BigInt(allocation.amount_minor));
  const spendable = resolveBalances(balanceEvidence.accounts, balanceEvidence.snapshots, balanceEvidence.ledger, balanceEvidence.asOf, workspace.timezone, sourceMetadata)
    .filter(account => !account.archived_at && ["checking", "savings", "cash", "wallet"].includes(account.type ?? ""));
  const startDate = calendarDate(balanceEvidence.asOf, workspace.timezone);
  const accountIds = new Set(spendable.map(account => account.id));
  const missingInputs = (assumptions ?? []).flatMap(item =>
    !item.account_id || !accountIds.has(item.account_id) ? [`assumption account`] :
      []);
  const debts = buildDebtForecast(wealth, balanceEvidence.accounts, balanceEvidence.ledger, assumptions ?? [], startDate, horizonDays);
  missingInputs.push(...debts.missingInputs);
  const events: ForecastEvent[] = (assumptions ?? []).filter(item => item.account_id && accountIds.has(item.account_id) && !debts.excludedAssumptionIds.includes(item.id)).flatMap(item => {
    const planned = expandSchedule(item, startDate, horizonDays, preferences.uncertainty_bps);
    for (const date of new Set(settlements.filter(link => link.assumption_id === item.id && link.scheduled_on < startDate).map(link => link.scheduled_on))) {
      const past = expandSchedule(item, date, 1, preferences.uncertainty_bps);
      if (past[0]?.date === date) planned.push(past[0]);
    }
    return planned.flatMap(event => {
      const explicit = settlements.filter(link => link.assumption_id === item.id && link.scheduled_on === event.date);
      if (!explicit.some(link => !link.undone_at) && (item.source === "recurring_confirmed" || item.recurring_evidence_eligible === true) && recurringSeries.some(series =>
        series.assumption_id === item.id && series.recurring_series_transactions.some((link: { transaction_id: string }) =>
          balanceEvidence.ledger.some(row => row.id === link.transaction_id && row.account_id === item.account_id &&
            row.currency_code === item.currency_code && row.status === "posted" && row.kind === "ordinary" && !row.review_reasons?.length && row.posted_on <= startDate &&
            Math.abs(Date.parse(`${row.posted_on}T00:00:00Z`) - Date.parse(`${event.date}T00:00:00Z`)) <= recurringDateTolerance(item.cadence) * 86400000 &&
            (!row.posted_at || Date.parse(row.posted_at) <= Date.parse(balanceEvidence.asOf)))))) return [];
      for (const link of explicit) if (!link.undone_at && !settlementPosting(item, link, balanceEvidence.ledger))
        missingInputs.push(`occurrence:${item.name}:${event.date}:${link.id}:evidence changed; undo or review the association`);
      if (explicit.length) return reconcileOccurrence(item, event.date, explicit, balanceEvidence.ledger, balanceEvidence.asOf, startDate, workspace.timezone).flatMap(movement => {
        const horizonEnd = new Date(`${startDate}T00:00:00Z`).getTime() + horizonDays * 86400000;
        if (Date.parse(`${movement.date}T00:00:00Z`) >= horizonEnd) return [];
        const cases = forecastCases(movement.amountMinor, movement.observed ? 0 : preferences.uncertainty_bps);
        const expectedMinor = convert(cases.expectedMinor, item.currency_code, movement.date);
        const conservativeMinor = convert(cases.conservativeMinor, item.currency_code, movement.date);
        const optimisticMinor = convert(cases.optimisticMinor, item.currency_code, movement.date);
        if (expectedMinor === null || conservativeMinor === null || optimisticMinor === null) { missingInputs.push(`fx:assumption:${item.account_id}`); return []; }
        return [{ ...event, date: movement.date, expectedMinor, conservativeMinor, optimisticMinor, source: "confirmed" as const, name: item.name }];
      });
      const cv = (amount: bigint) => convert(amount, item.currency_code, event.date);
      const expectedMinor = cv(event.expectedMinor), conservativeMinor = cv(event.conservativeMinor), optimisticMinor = cv(event.optimisticMinor);
      if (expectedMinor === null || conservativeMinor === null || optimisticMinor === null) { missingInputs.push(`fx:assumption:${item.account_id}`); return []; }
      return [{ ...event, expectedMinor, conservativeMinor, optimisticMinor, source: "confirmed" as const, name: item.name }];
    });
  });
  for (const repayment of debts.events) {
    const amount = convert(repayment.amountMinor, repayment.currencyCode, repayment.date);
    if (amount === null) { missingInputs.push(`fx:debt:${repayment.accountId}`); continue; }
    if (events.some(event => event.accountId === repayment.accountId && event.date === repayment.date && event.expectedMinor === amount)) {
      missingInputs.push(`debt:${repayment.accountId}:matching obligation needs association`); continue;
    }
    events.push({ date: repayment.date, accountId: repayment.accountId, expectedMinor: amount, conservativeMinor: amount, optimisticMinor: amount, source: "debt", name: "Debt repayment" });
  }
  if (BigInt(preferences.daily_spending_minor) > 0n) {
    if (!preferences.spending_account_id || !preferences.spending_starts_on || !accountIds.has(preferences.spending_account_id)) missingInputs.push("estimated spending account");
    else for (const event of expandSchedule({ account_id: preferences.spending_account_id, currency_code: preferences.currency_code, amount_minor: (-BigInt(preferences.daily_spending_minor)).toString(), cadence: "daily", starts_on: preferences.spending_starts_on, ends_on: null }, startDate, horizonDays, preferences.uncertainty_bps)) {
      const expectedMinor = convert(event.expectedMinor, preferences.currency_code, event.date);
      const conservativeMinor = convert(event.conservativeMinor, preferences.currency_code, event.date);
      const optimisticMinor = convert(event.optimisticMinor, preferences.currency_code, event.date);
      if (expectedMinor === null || conservativeMinor === null || optimisticMinor === null) missingInputs.push("fx:estimated spending");
      else events.push({ ...event, expectedMinor, conservativeMinor, optimisticMinor, source: "estimated", name: "Additional variable spending" });
    }
  }
  const safetyBufferMinor = BigInt(preferences.safety_buffer_minor) === 0n ? 0n : convert(BigInt(preferences.safety_buffer_minor), preferences.currency_code, startDate);
  if (safetyBufferMinor === null) missingInputs.push("fx:safety buffer");
  let scenarioEvents: ForecastEvent[] = [];
  let scenarioEvidence: unknown = null;
  if (scenarioId) {
    const { data: scenario } = await supabase.from("scenarios").select("id, version").eq("workspace_id", workspace.id).eq("id", scenarioId).is("removed_at", null).maybeSingle();
    if (!scenario) throw new Error("Scenario not found");
    const overrides = await allRows(supabase.from("scenario_overrides")
      .select("id, name, account_id, amount_delta_minor::text, currency_code, cadence, starts_on, ends_on, version")
      .eq("workspace_id", workspace.id).eq("scenario_id", scenarioId).is("removed_at", null).order("id"));
    scenarioEvidence = { scenario, overrides };
    missingInputs.push(...(overrides ?? []).flatMap(item => !item.account_id || !accountIds.has(item.account_id) ? ["scenario account"] : []));
    scenarioEvents = (overrides ?? []).flatMap(item => item.account_id && accountIds.has(item.account_id)
      ? expandSchedule({ ...item, amount_minor: item.amount_delta_minor }, startDate, horizonDays, preferences.uncertainty_bps).flatMap(event => {
        const cv = (amount: bigint) => convert(amount, item.currency_code, event.date);
        const expectedMinor = cv(event.expectedMinor), conservativeMinor = cv(event.conservativeMinor), optimisticMinor = cv(event.optimisticMinor);
        if (expectedMinor === null || conservativeMinor === null || optimisticMinor === null) { missingInputs.push(`fx:scenario:${item.id}`); return []; }
        return [{ ...event, expectedMinor, conservativeMinor, optimisticMinor, source: "scenario" as const, name: item.name }];
      }) : []);
  }
  const input: ForecastInput = {
    startDate, horizonDays, currencyCode: workspace.display_currency,
    workspaceBufferMinor: safetyBufferMinor ?? 0n,
    accounts: spendable.map(account => {
      const snapshot = account.balance;
      const balanceMinor = snapshot.amount_minor !== null ? convert(BigInt(snapshot.amount_minor), snapshot.currency_code, startDate) : null;
      const reservedMinor = convert(reserved.get(account.id) ?? 0n, account.currency_code, startDate);
      if (snapshot.amount_minor === null) missingInputs.push(`balance:${account.id}:${snapshot.status}`);
      else if (balanceMinor === null) missingInputs.push(`fx:balance:${account.id}`);
      if (reservedMinor === null) missingInputs.push(`fx:allocation:${account.id}`);
      let pendingHoldMinor = 0n;
      for (const row of balanceEvidence.ledger) {
        if (row.account_id !== account.id || row.status !== "pending" || row.posted_on > startDate || BigInt(row.amount_minor) >= 0n) continue;
        const outstanding = -BigInt(row.amount_minor) - BigInt(row.pending_released_minor ?? "0");
        if (outstanding < 0n) throw new Error("Pending releases exceed the recorded hold");
        const hold = convert(outstanding, row.currency_code, startDate);
        if (hold === null) missingInputs.push(`fx:pending:${account.id}`);
        else pendingHoldMinor += hold;
      }
      return { id: account.id, currencyCode: workspace.display_currency, balanceMinor,
        pendingHoldMinor,
        reservedMinor: reservedMinor ?? 0n };
    }),
    events, scenarioEvents, missingInputs,
  };
  const peopleByPerson = sharedPeopleTotals(people, startDate).map(total => {
    const convertedMinor = convert(BigInt(total.netMinor), total.currencyCode, startDate);
    return { personId: total.personId, currencyCode: total.currencyCode, netMinor: total.netMinor, convertedMinor: convertedMinor?.toString() ?? null };
  });
  const peopleCurrencies = [...new Set(peopleByPerson.map(total => total.currencyCode))].sort().map(currencyCode => {
    const rows = peopleByPerson.filter(total => total.currencyCode === currencyCode);
    const owedToYouMinor = rows.reduce((sum, total) => sum + (BigInt(total.netMinor) > 0n ? BigInt(total.netMinor) : 0n), 0n);
    const youOweMinor = rows.reduce((sum, total) => sum + (BigInt(total.netMinor) < 0n ? -BigInt(total.netMinor) : 0n), 0n);
    const convertedNetMinor = rows.every(total => total.convertedMinor !== null) ? rows.reduce((sum, total) => sum + BigInt(total.convertedMinor ?? "0"), 0n) : null;
    return { currencyCode, owedToYouMinor: owedToYouMinor.toString(), youOweMinor: youOweMinor.toString(), netMinor: (owedToYouMinor - youOweMinor).toString(), convertedNetMinor: convertedNetMinor?.toString() ?? null };
  });
  const peopleOwed = {
    currencyCode: workspace.display_currency,
    byCurrency: peopleCurrencies,
    byPerson: peopleByPerson,
    netConvertedMinor: peopleCurrencies.length && peopleCurrencies.every(row => row.convertedNetMinor !== null)
      ? peopleCurrencies.reduce((sum, row) => sum + BigInt(row.convertedNetMinor ?? "0"), 0n).toString() : null,
    missingCurrencies: peopleCurrencies.filter(row => row.convertedNetMinor === null).map(row => row.currencyCode),
    countedInUsableCash: false as const,
  };
  const forecast = forecastDaily(input);
  const available = availableToSpend(input);
  const boundary = spendable.some(account => !account.balance.as_of) ? undefined : spendable.flatMap(account => account.balance.as_of ? [calendarDate(account.balance.as_of, workspace.timezone)] : []).sort()[0];
  const coverageEnd = new Date(Date.parse(`${startDate}T00:00:00Z`) + horizonDays * 86400000).toISOString().slice(0, 10);
  const sourceCoverage = buildSourceCoverage({ from: boundary ?? "0001-01-01", to: coverageEnd, accountIds: [...accountIds], ledgerBasis: "balance_activity" },
    balanceEvidence.ledger.filter(row => accountIds.has(row.account_id)).map(row => ({ ...row, kind: row.kind ?? "ordinary" })), sourceMetadata?.imports, sourceMetadata?.sources);
  const calculationEvidence = { workspace: { displayCurrency: workspace.display_currency, timezone: workspace.timezone }, startDate,
    balances: { accounts: balanceEvidence.accounts, snapshots: balanceEvidence.snapshots, ledger: balanceEvidence.ledger },
    wealth, debts, preferences, preferencesVersion, allocations, assumptions, rates, recurringSeries, settlements, sourceMetadata, scenario: scenarioEvidence, conversions, people };
  return { forecast, available, liquidity: accountLiquidity(input), input, preferences, preferencesVersion, sourceCoverage, asOf: balanceEvidence.asOf, peopleOwed,
    calculationEvidence, sourceVersion: evidenceFingerprint(calculationEvidence),
    accountLabels: spendable.map(account => ({ id: account.id, name: account.name })),
    resultBasis: "accepted balance evidence and confirmed assumptions; source completeness unknown" };
}
