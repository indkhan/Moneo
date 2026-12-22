import { cache } from "react";
import { z } from "zod";
import { requireWorkspace } from "@/lib/auth";
import { loadBalanceEvidence, resolveBalances } from "@/lib/finance/balances";
import { formatMoney } from "@/lib/finance/format";
import { loadInboxCount } from "@/lib/inbox-count";

export type ShellData = { accounts: { id: string; name: string }[]; counts: Partial<Record<string, number>> } | null;
export type ShellBalances = { accounts: { id: string; name: string; amount: string | null }[]; investments: string | null } | null;

const storedTotal = z.object({ totalMinor: z.string(), currency: z.string() });

export const currentBalanceEvidence = cache(async () => {
  const { supabase, workspace } = await requireWorkspace();
  return loadBalanceEvidence(supabase, workspace.id, new Date().toISOString());
});

export async function loadShellData(): Promise<ShellData> {
  try {
    const { supabase, workspace } = await requireWorkspace();
    const [accounts, jobs, inbox] = await Promise.all([
      supabase.from("accounts").select("id, name").eq("workspace_id", workspace.id).is("archived_at", null).order("name").limit(200),
      supabase.from("background_jobs").select("id", { count: "exact", head: true }).eq("workspace_id", workspace.id).in("status", ["queued", "running"]),
      loadInboxCount(supabase, workspace.id),
    ]);
    return { accounts: accounts.data ?? [], counts: { "/ai/activity": jobs.count ?? 0, "/inbox": inbox } };
  } catch { return null; }
}

export async function loadShellBalances(): Promise<ShellBalances> {
  try {
    const { supabase, workspace } = await requireWorkspace();
    const [evidence, connection] = await Promise.all([
      currentBalanceEvidence(),
      supabase.from("scalable_connections").select("portfolio").eq("workspace_id", workspace.id).in("status", ["active", "expired", "error"]).not("portfolio", "is", null).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    ]);
    const accounts = resolveBalances(evidence.accounts, evidence.snapshots, evidence.ledger, evidence.asOf, workspace.timezone)
      .filter(account => !account.archived_at)
      .map(account => ({ id: account.id, name: account.name, minor: account.balance.amount_minor, currency: account.currency_code }))
      .sort((a, b) => a.name.localeCompare(b.name));
    const total = storedTotal.safeParse(connection.data?.portfolio).data;
    return {
      accounts: accounts.map(({ id, name, minor, currency }) => ({ id, name, amount: minor === null ? null : formatMoney(minor, currency, workspace.locale) })),
      investments: total ? formatMoney(total.totalMinor, total.currency, workspace.locale) : null,
    };
  } catch { return null; }
}
