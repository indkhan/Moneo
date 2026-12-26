import { buildSourceCoverage } from "@/lib/finance/source-coverage";
import React from "react";
import { text } from "node:stream/consumers";
import { prerenderToNodeStream } from "react-dom/static";
import { beforeEach, expect, it, vi } from "vitest";
import PlanPage from "./page";
import { evaluatePlanForWorkspace } from "@/lib/finance/model";
import { accountLiquidity, availableToSpend, forecastDaily, type ForecastInput } from "@/lib/finance/calculations";
import { evaluateForecast } from "@/lib/finance/tools";
import { requireWorkspace } from "@/lib/auth";
import { STOCK_STATE } from "@/lib/customize/layout";

vi.mock("@/components/ui/drawer", async original => ({ ...await original<typeof import("@/components/ui/drawer")>(), CurrencySelect: () => null }));
vi.mock("@/components/app-shell", async original => ({ ...await original<typeof import("@/components/app-shell")>(), SafeForm: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@/lib/finance/model", () => ({ evaluatePlanForWorkspace: vi.fn() }));
vi.mock("next/link", () => ({ default: "a", useLinkStatus: () => ({ pending: false }) }));
vi.mock("@/lib/customize/store", () => ({ loadCustomization: async () => STOCK_STATE }));
vi.mock("./what-if", async original => ({ ...await original<typeof import("./what-if")>(), ScenarioHistory: () => null, ScenarioTabs: () => null, ScenarioChanges: () => null, ForecastPreferenceEditor: () => null }));
vi.mock("@/lib/auth", () => ({ requireWorkspace: async () => {
  const accounts = [{ id: "checking", name: "Checking", currency_code: "EUR" }, { id: "savings", name: "Savings", currency_code: "EUR" }];
  return { workspace: { id: "synthetic", display_currency: "EUR", timezone: "Europe/Berlin", locale: "en" }, settings: { timezone: "Europe/Berlin", ai_data_scopes: ["accounts", "transactions", "planning"] },
    supabase: { from: (table: string) => {
      const q = { select: () => q, eq: () => q, is: () => q, order: () => q, limit: () => q,
        then: (resolve: (result: unknown) => unknown) => resolve({ data: table === "accounts" ? accounts : table === "scenarios" ? [{ id: "00000000-0000-4000-8000-000000000001", name: "Test scenario" }] : [], error: null }) };
      return q;
    } },
  };
} }));
const input: ForecastInput = { startDate: "2026-10-07", horizonDays: 3, currencyCode: "EUR",
  accounts: [{ id: "checking", currencyCode: "EUR", balanceMinor: 10000n }, { id: "savings", currencyCode: "EUR", balanceMinor: 100000n }],
  events: [{ date: "2026-10-08", accountId: "checking", expectedMinor: -50000n, name: "Tomorrow bill", source: "confirmed" }],
};
const nobodyOwes = { currencyCode: "EUR", byCurrency: [], byPerson: [], netConvertedMinor: "0", missingCurrencies: [], countedInUsableCash: false };
function planOf(planInput: ForecastInput, peopleOwed: object = nobodyOwes) {
  const plan = { input: planInput, forecast: forecastDaily(planInput), available: availableToSpend(planInput), liquidity: accountLiquidity(planInput), peopleOwed, preferences: undefined, preferencesVersion: 0, asOf: "2026-10-07T10:00:00Z",
    sourceCoverage: buildSourceCoverage({ from: "2026-10-01", to: "2026-10-07" }, []), calculationEvidence: { balances: { accounts: [], snapshots: [], ledger: [] } } };
  vi.mocked(evaluatePlanForWorkspace).mockResolvedValue(plan as never);
}
beforeEach(() => planOf(input));
async function render(params: Record<string, string> = {}) {
  const { prelude } = await prerenderToNodeStream(await PlanPage({ searchParams: Promise.resolve({ horizon: "3", ...params }) }));
  return (await text(prelude)).replaceAll("<!-- -->", "");
}
const alerts = (html: string) => [...html.matchAll(/role="alert"[^>]*>(.*?)<\/p>/g)].map(match => match[1].replace(/<[^>]*>/g, ""));

it("shows one account's €400 shortfall while €600 stays free overall", async () => {
  const html = await render({ account: "checking" });
  expect(alerts(html)).toEqual(["Checking is short €400.00 from Oct 8."]);
  expect(html).toContain("€600.00");
  expect(html).toContain("Tomorrow bill");
  expect(await evaluateForecast({ accountId: "checking", horizonDays: 3 }, await requireWorkspace())).toMatchObject({
    availableToSpendMinor: "-40000", aggregateAvailableMinor: "60000", limitingDate: "2026-10-08",
  });
});

it.each([["2026-10-08", 0], ["2026-10-09", 1]])("a transfer tried on %s fixes the shortfall only when it arrives in time", async (fundingDate, shortfalls) => {
  const html = await render({ account: "checking", fundingFrom: "savings", fundingDate, funding: "400.00" });
  expect(alerts(html)).toHaveLength(shortfalls);
  expect(html).toContain("€600.00");
  expect(input.events).toHaveLength(1);
});

it("keeps the tried transfer and the forecast length when the owner changes something else", async () => {
  const html = await render({ account: "checking", fundingFrom: "savings", fundingDate: "2026-10-08", funding: "400.00" });
  const month = [...html.matchAll(/href="([^"]*)"/g)].map(match => match[1].replaceAll("&amp;", "&")).find(href => href.includes("horizon=30"));
  expect(Object.fromEntries(new URL(month ?? "", "https://synthetic.test").searchParams)).toEqual({ horizon: "30", account: "checking", fundingFrom: "savings", fundingDate: "2026-10-08", funding: "400.00" });
});

it("leaves an account without a usable balance out and links to it", async () => {
  planOf({ ...input, missingInputs: ["balance:checking:boundary evidence unavailable"] });
  const html = await render();
  expect(html).toContain('href="/money/accounts#account-checking"');
  expect(html).not.toContain("Short €400.00");
});

it("explains an account that is not in the forecast and a transfer that cannot be read", async () => {
  expect(alerts(await render({ account: "missing" }))).toEqual(["This account is not part of the forecast."]);
  const html = await render({ account: "savings", fundingFrom: "checking", fundingDate: "2026-10-09", funding: "bad" });
  expect(alerts(html)).toHaveLength(1);
  expect(html).toContain('value="bad"');
});

it("takes minimum balances, goal money and the workspace buffer off what is free", async () => {
  planOf({ ...input, workspaceBufferMinor: 10000n, accounts: [{ ...input.accounts[0], minimumMinor: 2000n }, { ...input.accounts[1], reservedMinor: 30000n }] });
  expect(alerts(await render({ account: "checking" }))).toContain("Checking is short €420.00 from Oct 8.");
  expect(await render({ account: "savings" })).toContain("€180.00");
});

it("shows money owed by people outside the cash that can be spent", async () => {
  planOf(input, { ...nobodyOwes, byCurrency: [{ currencyCode: "EUR", owedToYouMinor: "6000", youOweMinor: "1000", netMinor: "5000", convertedNetMinor: "5000" }] });
  const html = await render();
  expect(html).toContain("€600.00");
  expect(html).toMatch(/Not counted.*€60\.00.*€10\.00/);
});

it("compares a what-if with the real plan", async () => {
  expect(await render()).not.toContain("against your plan");
  const html = await render({ scenario: "00000000-0000-4000-8000-000000000001" });
  expect(html).toContain("€0.00 against your plan");
});
