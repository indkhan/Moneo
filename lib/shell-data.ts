import { cache } from "react";
import { z } from "zod";
import type { WorkspaceContext } from "@/lib/auth";
import type { ReadonlyDb } from "@/lib/database";
import { loadBalanceAccounts, loadBalanceEvidence, resolveBalances } from "@/lib/finance/balances";
import { formatMoney } from "@/lib/finance/format";
import { loadInboxCount } from "@/lib/inbox-count";
import { logError } from "@/lib/log";

export type ShellData = { accounts: { id: string; name: string }[]; counts: Partial<Record<string, number>> } | null;
export type ShellBalances = { accounts: { id: string; name: string; amount: string | null }[]; investments: string | null } | null;

const storedTotal = z.object({ totalMinor: z.string(), currency: z.string() });

export const loadLatestScalablePortfolio = cache(async (db: ReadonlyDb, workspaceId: string) => {
  const { data, error } = await db.from("scalable_connections").select("portfolio").eq("workspace_id", workspaceId)
    .in("status", ["active", "expired", "error"]).not("portfolio", "is", null).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  return data?.portfolio ?? null;
});

const missing = (part: string, error: unknown) => {
  logError("server", "sidebar_failed", `The sidebar opened without its ${part}`, error);
  return null;
};

export async function loadShellData({ supabase, workspace }: WorkspaceContext): Promise<ShellData> {
  try {
    const [accounts, jobs, inbox] = await Promise.all([
      loadBalanceAccounts(supabase, workspace.id),
      supabase.from("background_jobs").select("id", { count: "exact", head: true }).eq("workspace_id", workspace.id).in("status", ["queued", "running"]),
      loadInboxCount(supabase, workspace.id),
    ]);
    const active = accounts.filter(account => !account.archived_at).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 200)
      .map(({ id, name }) => ({ id, name }));
    return { accounts: active, counts: { "/ai/activity": jobs.count ?? 0, "/inbox": inbox } };
  } catch (error) { return missing("counts", error); }
}

export async function loadShellBalances({ supabase, workspace }: WorkspaceContext): Promise<ShellBalances> {
  try {
    const [evidence, portfolio] = await Promise.all([
      loadBalanceEvidence(supabase, workspace.id, new Date().toISOString(), "current"),
      loadLatestScalablePortfolio(supabase, workspace.id),
    ]);
    const accounts = resolveBalances(evidence.accounts, evidence.snapshots, evidence.ledger, evidence.asOf, workspace.timezone)
      .filter(account => !account.archived_at)
      .map(account => ({ id: account.id, name: account.name, minor: account.balance.amount_minor, currency: account.currency_code }))
      .sort((a, b) => a.name.localeCompare(b.name));
    const total = storedTotal.safeParse(portfolio).data;
    return {
      accounts: accounts.map(({ id, name, minor, currency }) => ({ id, name, amount: minor === null ? null : formatMoney(minor, currency, workspace.locale) })),
      investments: total ? formatMoney(total.totalMinor, total.currency, workspace.locale) : null,
    };
  } catch (error) { return missing("balances", error); }
}
