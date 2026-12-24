import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { evaluateForecast } from "./tools";
import { toolResultReceipt, toolSourceVersion } from "./tool-evidence";
import { evidenceFreshness } from "./evidence-receipts";
import { loadFinancialReviewEvidence } from "./review-loader";
import { compareReviewEvidence, reviewFreshness } from "./review-freshness";
import type { Db } from "@/lib/database";
import { aiScopeGuard, settingsSchema, type AiDataScope } from "@/lib/workspace-settings";
import { defined } from "@/lib/testing";

const fixture = vi.hoisted(() => ({ rate: "1", snapshotVersion: 1, revision: 1, revisionTable: "", reads: [] as string[] }));
const requireWorkspace = async () => ({
  workspace: { id: "00000000-0000-4000-8000-000000000001", display_currency: "EUR", timezone: "UTC" },
  settings: settingsSchema.parse({ ai_data_scopes: ["accounts", "transactions", "planning"] }),
  supabase: { rpc: async () => ({ data: [{ id: "rate", from_currency: "USD", to_currency: "EUR", rate_text: fixture.rate, rate_date: "2026-10-01", source: "manual" }], error: null }), from: (table: string) => {
    fixture.reads.push(table);
    const data = table === "accounts" ? [{ id: "cash", name: "Cash", type: "checking", currency_code: "USD", archived_at: null, version: fixture.revisionTable === table ? fixture.revision : 1 }] :
      table === "balance_snapshots" ? [{ id: "snapshot", account_id: "cash", amount_minor: "1", currency_code: "USD", as_of: "2026-10-01T08:00:00Z", provenance: "manual", version: fixture.snapshotVersion }] :
      table === fixture.revisionTable && table === "goals" ? [{ id: "goal", name: "Goal", currency_code: "EUR", target_minor: "1000", recorded_saved_minor: "100", saved_as_of: "2026-10-01", planned_monthly_minor: "0", contribution_starts_on: null, target_date: null, status: "active", version: fixture.revision }] :
      table === fixture.revisionTable && table === "spending_plans" ? [{ id: "budget", category_id: "food", currency_code: "EUR", limit_minor: "1000", enabled: true, version: fixture.revision }] : [];
    let columns = "";
    const query = { select: (selected: string) => { columns = selected; return query; }, eq: () => query, not: () => query, limit: () => query, is: () => query, order: () => query, gte: () => query, lte: () => query, in: () => query,
      range: async (from: number, to: number) => ({ data: data.slice(from, to + 1).map(row => Object.fromEntries(Object.entries(row).filter(([key]) => key !== "version" || /\bversion\b/.test(columns)))), error: null }),
      maybeSingle: async () => ({ data: null, error: null }),
      single: async () => ({ data: { permissions: ["forecast"], active_version_id: "v" }, error: null }) };
    return query;
  } } as unknown as Db,
});
beforeEach(() => { fixture.rate = "1"; fixture.snapshotVersion = 1; fixture.revision = 1; fixture.revisionTable = ""; fixture.reads = []; vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-01T12:00:00Z")); });
afterEach(() => vi.useRealTimers());
const receiptContext = { workspaceId: "00000000-0000-4000-8000-000000000001", fetchedAt: "2026-10-01T12:00:00Z", timezone: "UTC" };

const reviewEvidence = (supabase: Parameters<typeof loadFinancialReviewEvidence>[0], workspace: Parameters<typeof loadFinancialReviewEvidence>[1], settings: { timezone: string; ai_data_scopes: readonly AiDataScope[] }) =>
  loadFinancialReviewEvidence(supabase, workspace, { timezone: settings.timezone, scopes: settings.ai_data_scopes, now: new Date() });

it("retains original forecast evidence and marks rounding-invisible rate and snapshot revisions stale", async () => {
  const context = await requireWorkspace();
  const first = await evaluateForecast({ horizonDays: 2 }, context);
  const receipt = toolResultReceipt("forecast_evaluate", { horizonDays: 2 }, first, receiptContext, ["accounts", "transactions", "planning"]);
  fixture.rate = "1.01";
  const changed = await evaluateForecast({ horizonDays: 2 }, context);
  expect(changed.expectedMinor).toBe(first.expectedMinor);
  expect(evidenceFreshness(receipt, toolSourceVersion(changed), receipt.calculationVersion).status).toBe("stale");
  expect(defined(receipt.sources[0]).record).toMatchObject({ calculationEvidence: { source: {
    balances: { snapshots: [{ currency_code: "USD", amount_minor: "1", version: 1 }] },
    conversions: expect.arrayContaining([expect.objectContaining({ input: expect.objectContaining({ from: "USD", to: "EUR", amountMinor: "1", rate: expect.objectContaining({ ids: ["rate"], numerator: "1" }) }), result: expect.objectContaining({ rate: { numerator: "1", denominator: "1" } }) })]),
  } } });
  fixture.rate = "1"; fixture.snapshotVersion = 2;
  expect(evidenceFreshness(receipt, toolSourceVersion(await evaluateForecast({ horizonDays: 2 }, context)), receipt.calculationVersion).status).toBe("stale");
  expect(fixture.reads).not.toContain("imports"); expect(fixture.reads).not.toContain("source_transactions");
});

it("propagates forecast source changes through real review receipts and review freshness", async () => {
  const { supabase, workspace, settings } = await requireWorkspace();
  const saved = await reviewEvidence(supabase, workspace, settings);
  fixture.rate = "1.01";
  const current = await reviewEvidence(supabase, workspace, settings);
  expect(compareReviewEvidence(saved, current).status).toBe("stale");
  expect(toolSourceVersion(saved)).not.toBe(toolSourceVersion(current));
});

it.each([false, true])("keeps source-only balance revisions stale in saved summaries with planning=%s", async planning => {
  const { supabase, workspace } = await requireWorkspace();
  const settings = settingsSchema.parse({ ai_data_scopes: ["accounts", "transactions", ...(planning ? ["planning"] : [])] });
  const first = await reviewEvidence(supabase, workspace, settings);
  const saved = Object.fromEntries(Object.entries(first).filter(([key]) => key !== "calculationEvidence"));
  vi.setSystemTime(new Date("2026-10-01T13:00:00Z"));
  const later = await reviewEvidence(supabase, workspace, settings);
  expect(compareReviewEvidence(saved, later).status).toBe("current");
  fixture.snapshotVersion = 2;
  const current = await reviewEvidence(supabase, workspace, settings);
  expect(defined(current.accounts[0]).balanceMinor).toBe(defined(first.accounts[0]).balanceMinor);
  expect(toolSourceVersion(current)).not.toBe(toolSourceVersion(first));
  expect(compareReviewEvidence(saved, current).status).toBe("stale");
  expect((await reviewFreshness(supabase, workspace, saved, settings, aiScopeGuard(settings), new Date())).status).toBe("stale");
  expect(saved.accounts).toEqual(first.accounts);
  expect(fixture.reads).not.toContain("imports");
  expect(fixture.reads).not.toContain("source_transactions");
  if (!planning) expect(fixture.reads).not.toContain("goals");
});

it("detects rounding-invisible forecast changes after stripping calculation evidence from saved summaries", async () => {
  const { supabase, workspace, settings } = await requireWorkspace();
  const first = await reviewEvidence(supabase, workspace, settings);
  const saved = Object.fromEntries(Object.entries(first).filter(([key]) => key !== "calculationEvidence"));
  fixture.rate = "1.01";
  const current = await reviewEvidence(supabase, workspace, settings);
  expect(current.accounts).toEqual(first.accounts);
  expect(compareReviewEvidence(saved, current).status).toBe("stale");
});

it.each([["accounts", false], ["accounts", true], ["goals", true], ["spending_plans", true]] as const)("retains %s source revisions with planning=%s even when displayed amounts are unchanged", async (table, planning) => {
  fixture.revisionTable = table;
  const { supabase, workspace } = await requireWorkspace();
  const settings = settingsSchema.parse({ ai_data_scopes: ["accounts", "transactions", ...(planning ? ["planning"] : [])] });
  const first = await reviewEvidence(supabase, workspace, settings);
  const saved = Object.fromEntries(Object.entries(first).filter(([key]) => key !== "calculationEvidence"));
  fixture.revision = 2;
  const current = await reviewEvidence(supabase, workspace, settings);
  expect(current.accounts).toEqual(first.accounts);
  expect(current.netWorth).toEqual(first.netWorth);
  expect(compareReviewEvidence(saved, current).status).toBe("stale");
});
