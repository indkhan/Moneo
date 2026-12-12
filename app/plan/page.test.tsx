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

vi.mock("@/components/currency-select", () => ({ CurrencySelect: () => null }));
vi.mock("@/components/safe-form", () => ({ SafeForm: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@/lib/finance/model", () => ({ evaluatePlanForWorkspace: vi.fn() }));
vi.mock("next/link", () => ({ default: "a" }));
vi.mock("./history", () => ({ PlanningHistory: () => null }));
vi.mock("./goal-plan", () => ({ GoalPlanEditor: () => null, GoalPlanHistory: () => null, ReservationHistory: () => null }));
vi.mock("./preferences", () => ({ ForecastPreferenceEditor: () => null }));
vi.mock("./scenarios", () => ({ ScenarioEditor: () => null, ScenarioHistory: () => null }));
vi.mock("./model-sources", () => ({ ModelSources: () => null }));
let storedAssumptions: Record<string,unknown>[] = [];
vi.mock("@/lib/auth", () => ({ requireWorkspace: async () => {
  const accounts = [{ id: "checking", name: "Checking", currency_code: "EUR" }, { id: "savings", name: "Savings", currency_code: "EUR" }];
  return { workspace: { id: "synthetic", display_currency: "EUR", timezone: "Europe/Berlin", locale: "en" }, settings: { timezone: "Europe/Berlin", ai_data_scopes: ["accounts", "transactions", "planning"] },
    supabase: { from: (table: string) => {
      const q = { select: () => q, eq: () => q, is: () => q, order: () => q, limit: () => q,
        then: (resolve: (result: unknown) => unknown) => resolve({ data: table === "financial_assumptions" ? storedAssumptions : table === "accounts" ? accounts : table === "scenarios" ? [{ id: "00000000-0000-4000-8000-000000000001", name: "Test scenario" }] : [], error: null }) };
      return q;
    } },
  };
} }));
const input: ForecastInput = { startDate: "2026-10-07", horizonDays: 3, currencyCode: "EUR",
  accounts: [{ id: "checking", currencyCode: "EUR", balanceMinor: 10000n }, { id: "savings", currencyCode: "EUR", balanceMinor: 100000n }],
  events: [{ date: "2026-10-08", accountId: "checking", expectedMinor: -50000n, name: "Tomorrow bill", source: "confirmed" }],
};
beforeEach(() => {
  storedAssumptions=[];
  vi.mocked(evaluatePlanForWorkspace).mockImplementation(async () => ({ sourceCoverage: buildSourceCoverage({ from: "2026-10-01", to: "2026-10-07" }, []), input, forecast: forecastDaily(input), available: availableToSpend(input), liquidity: accountLiquidity(input), preferences: { spending_account_id: null }, preferencesVersion: 0 }) as Awaited<ReturnType<typeof evaluatePlanForWorkspace>>);
});
async function render(params: Record<string, string> = {}) {
  const { prelude } = await prerenderToNodeStream(await PlanPage({ searchParams: Promise.resolve(params) }));
  return (await text(prelude)).replaceAll("<!-- -->", "");
}
it("renders checking's dated €400 shortfall and bill even while aggregate cash is €600", async () => {
  const html = await render({ account: "checking", horizon: "3" });
  expect(html).toContain("Checking funding shortfall: €400.00");
  expect(html).toContain("€600.00");
  expect(html).toContain("Chosen-account headroom"); expect(html).toContain("-€400.00");
  expect(html).toContain("2026-10-08"); expect(html).toContain("Tomorrow bill");
  expect(await evaluateForecast({ accountId: "checking", horizonDays: 3 }, await requireWorkspace())).toMatchObject({
    availableToSpendMinor: "-40000", aggregateAvailableMinor: "60000", limitingDate: "2026-10-08",
  });
});
it.each([["2026-10-08", false], ["2026-10-09", true]])("renders only timely explicit paired funding as resolved: %s", async (date, shortfall) => {
  const html = await render({ account: "checking", horizon: "3", fundingFrom: "savings", fundingDate: date, funding: "400.00" });
  expect(html.includes("Checking funding shortfall: €400.00")).toBe(shortfall);
  expect(html).toContain("€600.00"); expect(html).toContain(`value="${date}"`);
  expect(html).toContain('value="400.00"');
  const scenarioLink = [...html.matchAll(/href="([^"]*)"/g)].map(match => match[1].replaceAll("&amp;", "&")).find(href => href.includes("scenario=00000000"))!;
  const query = new URL(scenarioLink, "https://synthetic.test").searchParams;
  expect(query.get("account")).toBe("checking"); expect(query.get("horizon")).toBe("3");
  expect(query.get("fundingDate")).toBe(date); expect(query.get("funding")).toBe("400.00");
  expect(input.events).toHaveLength(1);
});
it("does not turn incomplete balance evidence into an available forecast", async () => {
  const unknown = { ...input, missingInputs: ["balance:checking:boundary evidence unavailable"] };
  vi.mocked(evaluatePlanForWorkspace).mockResolvedValue({ sourceCoverage: buildSourceCoverage({ from: "2026-10-01", to: "2026-10-07" }, []), input: unknown, forecast: forecastDaily(unknown), available: availableToSpend(unknown), liquidity: accountLiquidity(unknown), preferences: {}, preferencesVersion: 0 } as Awaited<ReturnType<typeof evaluatePlanForWorkspace>>);
  const html = await render({ account: "checking" });
  expect(html).toContain("From 1 of 2 accounts");
  expect(html).toContain('href="/money/accounts#account-checking"');
  expect(html).toContain('role="alert"'); expect(html).not.toContain("Chosen-account headroom");
});
it("does not select pooled spending or discard unknown account and invalid funding input", async () => {
  expect(await render()).not.toContain("Chosen-account headroom");
  const html = await render({ account: "missing", fundingFrom: "savings", fundingDate: "2026-10-09", funding: "bad" });
  expect(html.match(/role="alert"/g)).toHaveLength(3); expect(html).toContain('value="bad"');
  expect(html).not.toContain("Chosen-account headroom");
});
it("renders account-specific protections and keeps horizon/scenario/account/funding controls", async () => {
  const protectedInput = { ...input, accounts: [{ ...input.accounts[0], minimumMinor: 2000n }, { ...input.accounts[1], reservedMinor: 30000n }] };
  vi.mocked(evaluatePlanForWorkspace).mockResolvedValue({ sourceCoverage: buildSourceCoverage({ from: "2026-10-01", to: "2026-10-07" }, []), input: protectedInput, forecast: forecastDaily(protectedInput), available: availableToSpend(protectedInput), liquidity: accountLiquidity(protectedInput), preferences: {}, preferencesVersion: 0 } as Awaited<ReturnType<typeof evaluatePlanForWorkspace>>);
  const html = await render({ account: "checking", horizon: "3", scenario: "00000000-0000-4000-8000-000000000001" });
  expect(html).toContain("Checking funding shortfall: €420.00");
  expect(html).toContain("Minimum balance: €20.00"); expect(html).toContain("Goal reservations: €300.00");
  expect(html).toContain('name="scenario"'); expect(html).toContain('name="account"'); expect(html).toContain('value="3"');
});

it("chosen-account spending respects a separately owned workspace buffer", async () => {
  input.workspaceBufferMinor = 10000n;
  try {
    vi.mocked(evaluatePlanForWorkspace).mockResolvedValue({ sourceCoverage: buildSourceCoverage({ from: "2026-10-01", to: "2026-10-07" }, []), input, forecast: forecastDaily(input), available: availableToSpend(input), liquidity: accountLiquidity(input), preferences: { spending_account_id: null }, preferencesVersion: 0 } as Awaited<ReturnType<typeof evaluatePlanForWorkspace>>);
    const html = await render({ account: "savings", horizon: "3" });
    expect(html).toContain("Workspace buffer: €100.00");
    expect(html).toContain("€500.00");
    expect(html).toContain("Checking funding shortfall: €400.00");
  } finally { input.workspaceBufferMinor = 0n; }
});

it("shows the retained calendar anchor after an enabled toggle makes a schedule intentional", async () => {
  storedAssumptions=[{id:"schedule",account_id:"checking",name:"Quarterly schedule",amount_minor:"-9007199254740993",currency_code:"EUR",cadence:"quarterly",starts_on:"2026-04-30",schedule_anchor_on:"2025-10-31",ends_on:null,source:"user",confidence:null,confirmed:true,enabled:true,version:3}];
  const html=await render();
  expect(html).toContain("2025-10-31");
  expect(html).toContain('value="2026-04-30"');
});

it("shows money owed by people separately from usable cash", async () => {
  vi.mocked(evaluatePlanForWorkspace).mockImplementation(async () => ({ sourceCoverage: buildSourceCoverage({ from: "2026-10-01", to: "2026-10-07" }, []), input, forecast: forecastDaily(input), available: availableToSpend(input), liquidity: accountLiquidity(input), preferences: { spending_account_id: null }, preferencesVersion: 0,
    peopleOwed: { currencyCode: "EUR", byCurrency: [{ currencyCode: "EUR", owedToYouMinor: "6000", youOweMinor: "1000", netMinor: "5000", convertedNetMinor: "5000" }], byPerson: [], netConvertedMinor: "5000", missingCurrencies: [], countedInUsableCash: false } }) as unknown as Awaited<ReturnType<typeof evaluatePlanForWorkspace>>);
  const html = await render({ horizon: "3" });
  expect(html).toContain("Owed by people");
  expect(html).toContain("€60.00 owed to you");
  expect(html).toContain("€50.00 net in EUR");
  expect(html).toContain("not counted in the forecast or available funds");
});

it("lists upcoming obligations under the forecast chart and compares a scenario with the real plan", async () => {
  const html = await render({ horizon: "3" });
  expect(html).toContain("Tomorrow bill"); expect(html).not.toContain("change in spare cash");
  const withScenario = await render({ horizon: "3", scenario: "00000000-0000-4000-8000-000000000001" });
  expect(withScenario).toContain("Compared with the real plan: €0.00 change in spare cash over 3 days.");
});

