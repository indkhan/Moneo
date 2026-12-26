import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { accountLiquidity, availableToSpend, forecastDaily, serializeAccountLiquidity } from "./calculations";
import type { FinanceContext } from "./finance-context";
import { evaluateForecast } from "./tools";
const fixture = vi.hoisted(() => ({ spendingAccountId: "checking" as string | null, input: {
  workspaceBufferMinor: 0n, startDate: "2026-10-07", horizonDays: 30, currencyCode: "EUR",
  accounts: [{ id: "checking", currencyCode: "EUR", balanceMinor: 10000n }, { id: "savings", currencyCode: "EUR", balanceMinor: 100000n }],
  events: [{ date: "2026-10-08", accountId: "checking", expectedMinor: -50000n, name: "Bill" }],
} }));
vi.mock("./model", async () => {
  const c = await import("./calculations");
  const plan = async () => ({ input: fixture.input, forecast: c.forecastDaily(fixture.input), available: c.availableToSpend(fixture.input), liquidity: c.accountLiquidity(fixture.input), preferences: { spending_account_id: fixture.spendingAccountId } });
  return { evaluatePlanForWorkspace: plan };
});
const context = { workspace: { id: "w", display_currency: "EUR", timezone: "Europe/Berlin" }, settings: { timezone: "Europe/Berlin", ai_data_scopes: [] }, supabase: {} } as unknown as FinanceContext;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-07T12:00:00Z"));
});
afterEach(() => vi.useRealTimers());
it("AI exposes the shared account, protection and limiting date without pooling", async () => {
  const expected = serializeAccountLiquidity(accountLiquidity(fixture.input));
  const ai = await evaluateForecast({ horizonDays: 30, accountId: "checking" }, context);
  expect(ai).toMatchObject({ liquidity: expected, aggregateAvailableMinor: "60000", availableToSpendMinor: "-40000", accountId: "checking", limitingDate: "2026-10-08" });
  expect(ai).toMatchObject({ period: { from: "2026-10-07", to: "2026-11-05" }, calculationEvidence: { input: { accounts: [expect.objectContaining({ id: "checking", balanceMinor: "10000" }), expect.objectContaining({ id: "savings", balanceMinor: "100000" })] } } });
  expect(await evaluateForecast({ horizonDays: 30 }, context)).toMatchObject({ availableToSpendMinor: null, aggregateAvailableMinor: "60000" });
  await expect(evaluateForecast({ accountId: "unknown" }, context)).rejects.toThrow("Unknown account");
  expect(availableToSpend(fixture.input)).toMatchObject({ amountMinor: 60000n });
  expect(forecastDaily(fixture.input).status).toBe("available");
});
it("AI evaluates explicit dated paired funding without changing the real plan", async () => {
  const funding = { date: "2026-10-08", currencyCode: "EUR", fromAccountId: "savings", toAccountId: "checking", amountMinor: "40000" };
  expect(await evaluateForecast({ accountId: "checking", funding: [funding] }, context)).toMatchObject({ availableToSpendMinor: "0", aggregateAvailableMinor: "60000" });
  expect(await evaluateForecast({ accountId: "checking", funding: [{ ...funding, date: "2026-10-09" }] }, context)).toMatchObject({ availableToSpendMinor: "-40000", limitingDate: "2026-10-08" });
  await expect(evaluateForecast({ funding: [{ ...funding, currencyCode: "USD" }] }, context)).rejects.toThrow("Funding currency");
  expect(fixture.input.events).toHaveLength(1);
});
it("AI caps chosen-account spending by workspace protection", async () => {
  fixture.input.workspaceBufferMinor = 10000n;
  try {
    const expected = serializeAccountLiquidity(accountLiquidity(fixture.input));
    expect(await evaluateForecast({ accountId: "savings" }, context)).toMatchObject({ availableToSpendMinor: "50000", limitingDate: "2026-10-08", liquidity: expected });
  } finally { fixture.input.workspaceBufferMinor = 0n; }
});
