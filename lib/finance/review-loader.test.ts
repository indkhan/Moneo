import { expect, it, vi } from "vitest";
import { loadFinancialReviewEvidence } from "./review-loader";
import { DEFAULT_SETTINGS, type AiDataScope } from "@/lib/workspace-settings";
import type { SupabaseClient } from "@supabase/supabase-js";
import { compareReviewEvidence } from "./review-freshness";
import { defined } from "@/lib/testing";

vi.mock("./balances", async original => ({ ...await original<typeof import("./balances")>(), loadBalanceEvidence: async () => ({ accounts: [], snapshots: [], ledger: [], asOf: "2026-10-02T12:00:00Z" }) }));
vi.mock("./model", () => ({ evaluatePlanForWorkspace: vi.fn(async () => ({ available: { status: "unavailable", missingInputs: ["balance"] }, forecast: [], input: { events: [] } })) }));

const input = (scopes: readonly AiDataScope[] = DEFAULT_SETTINGS.ai_data_scopes) => ({ timezone: "Europe/Berlin", scopes, now: new Date("2026-10-02T12:00:00Z") });

it.each(["goal_allocations", "financial_assumptions"])("retains %s revisions independently of available forecast evidence", async table => {
  let version = 1;
  const from = (name: string) => {
    let columns = "";
    const query = { select: (selected: string) => { columns = selected; return query; }, eq: () => query, not: () => query, limit: () => query, is: () => query, gte: () => query, lte: () => query, order: () => query,
      range: async () => ({ data: name === table ? [Object.fromEntries(Object.entries({ id: "record", goal_id: "goal", account_id: "cash", name: "Disabled assumption", amount_minor: "100", currency_code: "EUR", cadence: "once", starts_on: "2026-10-02", ends_on: null, confirmed: false, enabled: false, removed_at: null, version }).filter(([key]) => columns.split(",").map(column => column.trim().split("::")[0]).includes(key)))] : [], error: null }) };
    return query;
  };
  const db = { from, rpc: async () => ({ data: [], error: null }) } as unknown as SupabaseClient;
  const workspace = { id: "workspace", display_currency: "EUR", timezone: "Europe/Berlin" };
  const settings = input(["accounts", "transactions", "planning"]);
  const first = await loadFinancialReviewEvidence(db, workspace, settings);
  const saved = Object.fromEntries(Object.entries(first).filter(([key]) => key !== "calculationEvidence"));
  version = 2;
  const current = await loadFinancialReviewEvidence(db, workspace, settings);
  expect(first.planning).toEqual(current.planning);
  expect(compareReviewEvidence(saved, current).status).toBe("stale");
});

it("omits all planning reads when its scope is disabled and gathers exact comparison sources", async () => {
  const reads: string[] = [];
  const from = (table: string) => {
    reads.push(table);
    const query = { select: () => query, eq: () => query, not: () => query, limit: () => query, gte: () => query, lte: () => query, order: () => query, in: () => query,
      range: async () => ({ data: table === "effective_transactions" ? [{ id: "t", parent_transaction_id: "t", account_id: "a", amount_minor: "-9007199254740993", currency_code: "EUR", posted_on: "2026-10-01", status: "posted", kind: "ordinary", category_id: null, merchant_id: null, review_reasons: [] }] : [], error: null }) };
    return query;
  };
  const evidence = await loadFinancialReviewEvidence({ from, rpc: async () => ({ data: [], error: null }) } as unknown as SupabaseClient, { id: "workspace", display_currency: "EUR", timezone: "Europe/Berlin" }, input(["accounts", "transactions"]));
  expect(reads).not.toContain("imports"); expect(reads).not.toContain("source_transactions"); expect(reads).not.toContain("spending_plans");
  expect(defined(evidence.cashflow.EUR).spendingMinor).toBe("9007199254740993");
  expect(evidence).toMatchObject({ sourceCoverage: { unresolvedSourceRows: null, scope: { from: "2026-07-05", to: "2026-10-02" } } });
  expect(evidence.planning).toEqual({ unavailable: "AI access to planning is disabled in Settings" });
  expect(defined(evidence.investigation.records.items[0]).link).toBe("/money/transactions?transaction=t");
  expect(defined(evidence.investigation.groups[0]).currentMinor).toBe("9007199254740993");
  expect(evidence).toMatchObject({ calculationEvidence: { transactions: [expect.objectContaining({ id: "t", amount_minor: "-9007199254740993" })], balances: { snapshots: [], ledger: [] } } });
});
it("loads older rollover evidence without extending the current cashflow summary", async () => {
  const lowerBounds: string[] = [];
  const tables: Record<string, unknown[]> = {
    spending_plans: [{ id: "b", category_id: "c", currency_code: "EUR", limit_minor: "1000", enabled: true, rollover: true, rollover_from: "2026-01-01" }],
    spending_plan_limits: [{ plan_id: "b", effective_month: "2026-01-01", limit_minor: "1000", enabled: true, version: 1 }],
    effective_transactions: [{ id: "old", amount_minor: "-200", currency_code: "EUR", posted_on: "2026-01-01", status: "posted", kind: "ordinary", category_id: "c", merchant_id: null, review_reasons: [] }],
  };
  const from = (table: string) => {
    const query = { select: () => query, eq: () => query, not: () => query, limit: () => query, is: () => query, gte: (_key: string, value: string) => { lowerBounds.push(value); return query; }, lte: () => query, order: () => query,
      range: async () => ({ data: tables[table] ?? [], error: null }) }; return query;
  };
  const evidence = await loadFinancialReviewEvidence({ from, rpc: async () => ({ data: [], error: null }) } as unknown as SupabaseClient, { id: "workspace", display_currency: "EUR", timezone: "Europe/Berlin" }, input());
  expect(lowerBounds).toEqual(["2026-01-01", "2026-04-06"]);
  expect(evidence.cashflow).toEqual({});
  expect((evidence.planning as { budgets: unknown[] }).budgets[0]).toMatchObject({ carriedMinor: "8800", remainingMinor: "9800", spentMinor: "0" });
});

it("includes the confirmed calendar anchor and source basis in planning evidence", async () => {
  let assumptionColumns = "";
  const from = (table: string) => {
    const query = {select: (columns: string) => {if (table === "financial_assumptions") assumptionColumns=columns; return query;},eq: () => query, not: () => query, limit: () => query,is: () => query,gte: () => query,lte: () => query,order: () => query,
      range: async () => ({data: [],error: null})}; return query;
  };
  await loadFinancialReviewEvidence({ from, rpc: async () => ({ data: [], error: null }) } as unknown as SupabaseClient,{id: "workspace",display_currency: "EUR",timezone: "Europe/Berlin"},input());
  expect(assumptionColumns).toContain("schedule_anchor_on");
  expect(assumptionColumns).toContain("source");
});

it("retains account/version provenance alongside the confirmed calendar anchor in loaded obligations", async () => {
  const record = {id: "assumption", name: "Monthly", account_id: "cash", amount_minor: "-10000", currency_code: "EUR", cadence: "monthly", starts_on: "2026-03-31", schedule_anchor_on: "2026-01-31", source: "user", ends_on: null, confirmed: true, enabled: true, removed_at: null, version: 7};
  const from = (table: string) => {
    let columns = "";
    const query = {select: (value: string) => {columns=value; return query;},eq: () => query, not: () => query, limit: () => query,is: () => query,gte: () => query,lte: () => query,order: () => query,
      range: async () => ({data: table === "financial_assumptions" ? [Object.fromEntries(columns.split(",").map(column => {const key=column.trim().split("::")[0]; return [key,record[key as keyof typeof record]];}))] : [],error: null})}; return query;
  };
  const evidence=await loadFinancialReviewEvidence({ from, rpc: async () => ({ data: [], error: null }) } as unknown as SupabaseClient,{id: "workspace",display_currency: "EUR",timezone: "Europe/Berlin"},input(["accounts","transactions","planning"]));
  expect((evidence.planning as {obligations: unknown[]}).obligations).toMatchObject([{account_id: "cash",version: 7,schedule_anchor_on: "2026-01-31",source: "user"}]);
});
