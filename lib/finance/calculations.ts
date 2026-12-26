import { checkedDayTime, dayTime } from "./calendar";
import { z } from "zod";
import { minorDigits } from "./fx";
import { absMinor } from "./minor";

export type Balance = { amountMinor: bigint | null; currencyCode: string };
export function netWorth(balances: Balance[], currencyCode: string): bigint | null {
  let total = 0n;
  for (const balance of balances) {
    if (balance.amountMinor === null || balance.currencyCode !== currencyCode) return null;
    total += balance.amountMinor;
  }
  return total;
}
export type CashflowTransaction = {
  amountMinor: bigint;
  currencyCode: string;
  status: "posted" | "pending";
  kind: "ordinary" | "transfer" | "refund";
  reviewReasons?: string[];
};
export function summarizeCashflow(transactions: CashflowTransaction[], currencyCode: string) {
  let incomeMinor = 0n;
  let spendingMinor = 0n;
  let excludedReviewRows = 0;
  for (const transaction of transactions) {
    if (transaction.status !== "posted") continue;
    if (transaction.reviewReasons?.length) { excludedReviewRows++; continue; }
    if (transaction.kind === "transfer") continue;
    if (transaction.currencyCode !== currencyCode) return null;
    if (transaction.kind === "refund") spendingMinor -= transaction.amountMinor;
    else if (transaction.amountMinor > 0n) incomeMinor += transaction.amountMinor;
    else spendingMinor -= transaction.amountMinor;
  }
  return { incomeMinor, spendingMinor, netMinor: incomeMinor - spendingMinor,
    ...(excludedReviewRows ? { excludedReviewRows, partial: true as const } : {}) };
}
type ForecastAccount = {
  id: string;
  currencyCode: string;
  balanceMinor: bigint | null;
  availableMinor?: bigint | null;
  pendingHoldMinor?: bigint;
  reservedMinor?: bigint;
  safetyBufferMinor?: bigint;
  minimumMinor?: bigint;
};
export type ForecastEvent = {
  date: string;
  accountId: string;
  expectedMinor: bigint;
  conservativeMinor?: bigint;
  optimisticMinor?: bigint;
  source?: "confirmed" | "estimated" | "debt" | "scenario";
  name?: string;
};
export type ForecastInput = {
  workspaceBufferMinor?: bigint;
  startDate: string;
  horizonDays: number;
  currencyCode: string;
  accounts: ForecastAccount[];
  events: ForecastEvent[];
  scenarioEvents?: ForecastEvent[];
  missingInputs?: string[];
};
type ForecastDay = {
  date: string;
  expectedMinor: bigint;
  conservativeMinor: bigint;
  optimisticMinor: bigint;
  conservativeByAccount: Record<string, bigint>;
};
type ForecastOpening = { date: string; conservativeMinor: bigint; conservativeByAccount: Record<string, bigint> };
type ForecastResult =
  | { status: "unavailable"; missingInputs: string[] }
  | { status: "available"; opening: ForecastOpening; days: ForecastDay[] };
export function openingBalance(account: ForecastAccount): bigint {
  if (account.availableMinor != null) return account.availableMinor;
  if (account.balanceMinor === null) throw new Error(`Missing balance: ${account.id}`);
  return account.balanceMinor - (account.pendingHoldMinor ?? 0n);
}
export function forecastDaily(input: ForecastInput): ForecastResult {
  const start = checkedDayTime(input.startDate);
  if (!Number.isSafeInteger(input.horizonDays) || input.horizonDays < 1 || input.horizonDays > 3660) throw new Error("Invalid forecast horizon");
  const ids = new Set(input.accounts.map(account => account.id));
  if (ids.size !== input.accounts.length) throw new Error("Duplicate account ID");
  const events = [...input.events, ...(input.scenarioEvents ?? [])];
  for (const event of events) {
    checkedDayTime(event.date);
    if (!ids.has(event.accountId)) throw new Error(`Unknown account: ${event.accountId}`);
  }
  const missingInputs = [...(input.missingInputs ?? [])];
  if (!input.accounts.length) missingInputs.push("accounts");
  for (const account of input.accounts) {
    if (account.currencyCode !== input.currencyCode) missingInputs.push(`fx:${account.id}`);
    if (account.availableMinor == null && account.balanceMinor === null) missingInputs.push(`balance:${account.id}`);
    if (account.availableMinor === null) missingInputs.push(`available-balance:${account.id}`);
  }
  if (missingInputs.length) return { status: "unavailable", missingInputs };

  const balances = new Map<string, { expected: bigint; conservative: bigint; optimistic: bigint }>(input.accounts.map(account => {
    const initial = openingBalance(account);
    return [account.id, { expected: initial, conservative: initial, optimistic: initial }];
  }));
  const conservativeByAccount = Object.fromEntries([...balances].map(([id, balance]) => [id, balance.conservative]));
  for (const event of input.scenarioEvents ?? []) if (event.date === input.startDate) conservativeByAccount[event.accountId] = (conservativeByAccount[event.accountId] ?? 0n) + (event.conservativeMinor ?? event.expectedMinor);
  const opening: ForecastOpening = { date: input.startDate, conservativeMinor: Object.values(conservativeByAccount).reduce((sum, amount) => sum + amount, 0n), conservativeByAccount };
  const days: ForecastDay[] = [];
  for (let offset = 0; offset < input.horizonDays; offset++) {
    const date = new Date(start + offset * 86400000).toISOString().slice(0, 10);
    for (const event of events) {
      if (event.date !== date) continue;
      const balance = balances.get(event.accountId);
      if (!balance) throw new Error(`Unknown account: ${event.accountId}`);
      balance.expected += event.expectedMinor;
      balance.conservative += event.conservativeMinor ?? event.expectedMinor;
      balance.optimistic += event.optimisticMinor ?? event.expectedMinor;
    }
    const conservativeByAccount = Object.fromEntries([...balances].map(([id, balance]) => [id, balance.conservative]));
    days.push({
      date,
      expectedMinor: [...balances.values()].reduce((sum, balance) => sum + balance.expected, 0n),
      conservativeMinor: [...balances.values()].reduce((sum, balance) => sum + balance.conservative, 0n),
      optimisticMinor: [...balances.values()].reduce((sum, balance) => sum + balance.optimistic, 0n),
      conservativeByAccount,
    });
  }
  return { status: "available", opening, days };
}
export function availableToSpend(input: ForecastInput):
  | { status: "unavailable"; missingInputs: string[] }
  | { status: "available"; amountMinor: bigint; limitingDate: string } {
  const forecast = forecastDaily(input);
  if (forecast.status === "unavailable") return forecast;
  const protectedMinor = (input.workspaceBufferMinor ?? 0n) + input.accounts.reduce((sum, account) => sum + (account.reservedMinor ?? 0n) + (account.safetyBufferMinor ?? 0n) + (account.minimumMinor ?? 0n), 0n);
  const limitingDay = forecast.days.reduce<Pick<ForecastDay, "date" | "conservativeMinor">>((lowest, day) => day.conservativeMinor < lowest.conservativeMinor ? day : lowest, forecast.opening);
  return { status: "available", amountMinor: limitingDay.conservativeMinor - protectedMinor, limitingDate: limitingDay.date };
}
const ACCOUNT_INPUT = /^(?:balance|available-balance|fx:balance|fx:allocation|fx:pending|fx:assumption|fx:debt|debt|fx):([^:]+)/;
export const missingInputAccount = (key: string) => ACCOUNT_INPUT.exec(key)?.[1] ?? null;
export function usableForecastInput(input: ForecastInput) {
  const known = new Set(input.accounts.map(account => account.id));
  const named = (key: string) => { const id = ACCOUNT_INPUT.exec(key)?.[1]; return id && known.has(id) ? id : null; };
  const excluded = new Set(input.accounts.filter(account => account.availableMinor == null && account.balanceMinor === null).map(account => account.id));
  for (const key of input.missingInputs ?? []) { const id = named(key); if (id) excluded.add(id); }
  if (!excluded.size || excluded.size === input.accounts.length) return { input, excluded: [] as string[] };
  return { excluded: [...excluded], input: { ...input,
    accounts: input.accounts.filter(account => !excluded.has(account.id)),
    events: input.events.filter(event => !excluded.has(event.accountId)),
    scenarioEvents: input.scenarioEvents?.filter(event => !excluded.has(event.accountId)),
    missingInputs: (input.missingInputs ?? []).filter(key => !named(key)) } };
}
export function accountLiquidity(input: ForecastInput) {
  const forecast = forecastDaily(input);
  if (forecast.status === "unavailable") return forecast;
  const aggregate = availableToSpend(input);
  if (aggregate.status === "unavailable") return aggregate;
  const accounts = input.accounts.map(account => {
    const protectedMinor = (account.reservedMinor ?? 0n) + (account.safetyBufferMinor ?? 0n) + (account.minimumMinor ?? 0n);
    const conservative = (day: Pick<ForecastDay, "conservativeByAccount">) => day.conservativeByAccount[account.id] ?? 0n;
    const limitingDay = forecast.days.reduce<Pick<ForecastDay, "date" | "conservativeByAccount">>((lowest, day) =>
      conservative(day) < conservative(lowest) ? day : lowest, forecast.opening);
    const amountMinor = conservative(limitingDay) - protectedMinor;
    const firstShortfallDate = [forecast.opening, ...forecast.days].find(day => conservative(day) < protectedMinor)?.date ?? null;
    return { accountId: account.id, amountMinor, protectedMinor, limitingDate: limitingDay.date,
      spendableMinor: amountMinor < aggregate.amountMinor ? amountMinor : aggregate.amountMinor,
      spendingLimitingDate: amountMinor <= aggregate.amountMinor ? limitingDay.date : aggregate.limitingDate,
      shortfallMinor: amountMinor < 0n ? -amountMinor : 0n, firstShortfallDate,
      supportingEvents: limitingDay === forecast.opening ? [] : [...input.events, ...(input.scenarioEvents ?? [])].filter(event =>
        event.accountId === account.id && event.date >= input.startDate && event.date <= limitingDay.date),
    };
  });
  const workspaceBufferMinor = input.workspaceBufferMinor ?? 0n;
  const beforeBuffer = aggregate.amountMinor + workspaceBufferMinor;
  const coveredBuffer = beforeBuffer > 0n ? beforeBuffer : 0n;
  const workspaceBufferPressureMinor = coveredBuffer < workspaceBufferMinor ? workspaceBufferMinor - coveredBuffer : 0n;
  return { status: "available" as const, currencyCode: input.currencyCode, aggregate, accounts, workspaceBufferMinor, workspaceBufferPressureMinor,
    hasShortfall: aggregate.amountMinor < 0n || accounts.some(account => account.shortfallMinor > 0n) };
}
export function internalFundingEvents(input: { date: string; fromAccountId: string; toAccountId: string; amountMinor: bigint }): ForecastEvent[] {
  checkedDayTime(input.date);
  if (!input.fromAccountId || !input.toAccountId || input.fromAccountId === input.toAccountId || input.amountMinor <= 0n)
    throw new Error("Invalid internal funding");
  return [
    { date: input.date, accountId: input.fromAccountId, expectedMinor: -input.amountMinor, source: "scenario", name: "Internal funding out" },
    { date: input.date, accountId: input.toAccountId, expectedMinor: input.amountMinor, source: "scenario", name: "Internal funding in" },
  ];
}
export function withInternalFunding(input: ForecastInput, funding: { date: string; currencyCode: string; fromAccountId: string; toAccountId: string; amountMinor: bigint }[]): ForecastInput {
  const end = checkedDayTime(input.startDate) + input.horizonDays * 86400000;
  const events = funding.flatMap(item => {
    if (item.currencyCode !== input.currencyCode) throw new Error("Funding currency must match forecast currency; convert explicitly first");
    if (checkedDayTime(item.date) < checkedDayTime(input.startDate) || checkedDayTime(item.date) >= end) throw new Error("Funding date outside forecast horizon");
    if (!input.accounts.some(account => account.id === item.fromAccountId) || !input.accounts.some(account => account.id === item.toAccountId)) throw new Error("Unknown funding account");
    return internalFundingEvents(item);
  });
  return { ...input, scenarioEvents: [...(input.scenarioEvents ?? []), ...events] };
}
export function serializeAccountLiquidity(result: ReturnType<typeof accountLiquidity>) {
  if (result.status === "unavailable") return result;
  return { ...result, workspaceBufferMinor: result.workspaceBufferMinor.toString(), workspaceBufferPressureMinor: result.workspaceBufferPressureMinor.toString(), aggregate: { ...result.aggregate, amountMinor: result.aggregate.amountMinor.toString() },
    accounts: result.accounts.map(account => ({ ...account, amountMinor: account.amountMinor.toString(),
      spendableMinor: account.spendableMinor.toString(), protectedMinor: account.protectedMinor.toString(), shortfallMinor: account.shortfallMinor.toString(),
      supportingEvents: account.supportingEvents.map(event => ({ ...event, expectedMinor: event.expectedMinor.toString(),
        conservativeMinor: (event.conservativeMinor ?? event.expectedMinor).toString(),
        optimisticMinor: (event.optimisticMinor ?? event.expectedMinor).toString() })),
    })),
  };
}

export function goalContributionProjection(goal: { targetMinor: bigint; savedMinor: bigint | null; monthlyMinor: bigint; startsOn: string | null }, today: string) {
  if (goal.savedMinor === null) return { remainingMinor: null, completionDate: null, contributions: null };
  const remainingMinor = goal.targetMinor > goal.savedMinor ? goal.targetMinor - goal.savedMinor : 0n;
  if (remainingMinor === 0n) return { remainingMinor, completionDate: today, contributions: 0n };
  if (goal.monthlyMinor <= 0n || !goal.startsOn) return { remainingMinor, completionDate: null, contributions: null };
  const start = new Date(dayTime(goal.startsOn)), current = new Date(dayTime(today));
  if (![start, current].every(date => Number.isFinite(date.getTime()))) throw new Error("Invalid contribution date");
  const monthDate = (offset: number) => {
    const date = new Date(start); date.setUTCDate(1); date.setUTCMonth(start.getUTCMonth() + offset);
    date.setUTCDate(Math.min(start.getUTCDate(), new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate()));
    return date.toISOString().slice(0, 10);
  };
  let first = Math.max(0, (current.getUTCFullYear() - start.getUTCFullYear()) * 12 + current.getUTCMonth() - start.getUTCMonth());
  if (monthDate(first) < today) first++;
  const contributions = (remainingMinor + goal.monthlyMinor - 1n) / goal.monthlyMinor;
  const completionDate = contributions <= 2400n ? monthDate(first + Number(contributions) - 1) : null;
  return { remainingMinor, completionDate, contributions };
}
export function goalProgress(goal: { target_minor: string; recorded_saved_minor: string | null }, reservedMinor: bigint | null) {
  const target = BigInt(goal.target_minor), saved = goal.recorded_saved_minor !== null ? BigInt(goal.recorded_saved_minor) : reservedMinor;
  return { savedMinor: saved, share: saved === null || saved <= 0n || target <= 0n ? 0 : saved >= target ? 100 : Number(saved * 100n / target) };
}

export const forecastPreferencesSchema = z.object({
  currency_code: z.string().refine(value => { try { minorDigits(value); return true; } catch { return false; } }, "Unsupported currency"),
  safety_buffer_minor: z.string().regex(/^\d{1,19}$/).refine(value => BigInt(value) <= 9223372036854775807n),
  daily_spending_minor: z.string().regex(/^\d{1,19}$/).refine(value => BigInt(value) <= 9223372036854775807n),
  uncertainty_bps: z.number().int().min(0).max(10000),
  spending_account_id: z.uuid().nullable(),
  spending_starts_on: z.iso.date().nullable(),
}).refine(value => value.daily_spending_minor === "0" || (value.spending_account_id !== null && value.spending_starts_on !== null), "Estimated spending needs an account and start date");
export type ForecastPreferences = z.infer<typeof forecastPreferencesSchema>;
export function defaultForecastPreferences(currency: string): ForecastPreferences {
  return { currency_code: currency, safety_buffer_minor: "0", daily_spending_minor: "0", uncertainty_bps: 1000, spending_account_id: null, spending_starts_on: null };
}
export function forecastCases(amount: bigint, uncertaintyBps = 1000) {
  if (!Number.isInteger(uncertaintyBps) || uncertaintyBps < 0 || uncertaintyBps > 10000) throw new Error("Invalid uncertainty assumption");
  const magnitude = absMinor(amount);
  const adjustment = (magnitude * BigInt(uncertaintyBps) + 9999n) / 10000n;
  return { expectedMinor: amount, conservativeMinor: amount - adjustment, optimisticMinor: amount + adjustment };
}

export const forecastInput = z.object({
  horizonDays: z.number().int().min(1).max(365).default(30), scenarioId: z.uuid().optional(),
  accountId: z.string().min(1).max(100).optional(),
  funding: z.array(z.object({ date: z.iso.date(), currencyCode: z.string().regex(/^[A-Z]{3}$/),
    fromAccountId: z.string().min(1).max(100), toAccountId: z.string().min(1).max(100),
    amountMinor: z.string().regex(/^[1-9]\d{0,18}$/).refine(value => /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n),
  })).max(100).optional(),
});
