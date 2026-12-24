import { z } from "zod";
import { aiConfigured } from "@/lib/ai/configured";
import type { WorkspaceContext } from "@/lib/auth";
import { syncRunning } from "@/lib/bank/sync-state";
import { checked, jsonObject } from "@/lib/database";
import { loadBalanceEvidence, resolveBalances, shownBalance } from "@/lib/finance/balances";
import { calendarDate } from "@/lib/finance/calendar";

const amount = z.object({ currency: z.string(), minor: z.string(), count: z.number() });
const countsSchema = z.object({
  accounts: z.record(z.string(), z.object({ payments: z.number(), since: z.string() })),
  moves: z.array(amount.extend({ one: z.string(), other: z.string() })), moved_elsewhere: z.number(), in_both: z.number(), back: z.array(amount), to_sort: z.number(), sorted: z.number(),
  month: z.string().nullable(), flow: z.array(z.object({ currency: z.string(), earned: z.string(), spent: z.string() })), regular: z.number(),
});

type Source = { name: string; accountIds: string[]; reading: boolean; failed: string | null; toCheck: number; connection: { id: string; bank: string; country: string; signedOut: boolean } | null; waiting: { name: string; state: "asks" | "failed" | "waiting" }[] };

async function fromBank({ supabase, workspace }: WorkspaceContext, id: string): Promise<Source | null> {
  const bank = checked(await supabase.from("bank_connections").select("id, aspsp_name, aspsp_country, status, valid_until, sync_started_at, last_synced_at, bank_connection_accounts(account_name, account_id, asks_account_id, last_error)").eq("workspace_id", workspace.id).eq("id", id).in("status", ["active", "expired", "error"]).maybeSingle());
  if (!bank) return null;
  const signedOut = bank.status === "expired" || (!!bank.valid_until && Date.parse(bank.valid_until) <= Date.now()), reading = bank.status === "active" && syncRunning(bank);
  return { name: bank.aspsp_name, accountIds: bank.bank_connection_accounts.flatMap(account => account.account_id ?? []), reading, failed: null, toCheck: 0,
    connection: { id: bank.id, bank: bank.aspsp_name, country: bank.aspsp_country, signedOut },
    waiting: bank.bank_connection_accounts.filter(account => account.last_error || !account.account_id).map(account => ({ name: account.account_name, state: account.last_error ? "failed" : account.asks_account_id ? "asks" : "waiting" })) };
}

async function fromFile({ supabase, workspace }: WorkspaceContext, id: string): Promise<Source | null> {
  const file = checked(await supabase.from("imports").select("filename, status, error, route_accounts, review_rows, classification_review_rows").eq("workspace_id", workspace.id).eq("id", id).neq("status", "undone").maybeSingle());
  if (!file) return null;
  return { name: file.filename.replace(/\.(csv|xlsx)$/i, ""), accountIds: [...new Set(Object.values(jsonObject.safeParse(file.route_accounts).data ?? {}).map(String))], reading: ["pending", "queued", "running"].includes(file.status),
    failed: file.status === "failed" ? file.error ?? "This file could not be read" : null, toCheck: file.review_rows + file.classification_review_rows, connection: null, waiting: [] };
}

export async function loadArrival(context: WorkspaceContext, from: "bank" | "file", id: string) {
  const { supabase, workspace } = context, source = await (from === "bank" ? fromBank(context, id) : fromFile(context, id));
  if (!source) return null;
  const now = new Date().toISOString();
  const [counted, evidence, run, key] = await Promise.all([supabase.rpc("arrival_counts", { p_accounts: source.accountIds, p_today: calendarDate(now, workspace.timezone) }), loadBalanceEvidence(supabase, workspace.id, now, "current"),
    supabase.from("agent_runs").select("id").eq("workspace_id", workspace.id).or("status.eq.running,and(status.eq.queued,trigger.neq.sync)").limit(1), aiConfigured()]);
  const counts = countsSchema.parse(checked(counted)), names = new Map(evidence.accounts.map(account => [account.id, account.name]));
  const accounts = resolveBalances(evidence.accounts.filter(account => source.accountIds.includes(account.id)), evidence.snapshots, evidence.ledger, evidence.asOf, workspace.timezone)
    .map(account => ({ id: account.id, name: account.name, currency: account.currency_code, balance: shownBalance(account.balance).amount, payments: counts.accounts[account.id]?.payments ?? 0, since: counts.accounts[account.id]?.since ?? null }));
  const working = source.reading ? "reading" as const : checked(run).length ? "sorting" as const : null;
  return { ...source, accounts, working, ai: key && context.workspace.settings.ai_data_scopes.includes("transactions"), counts: { ...counts, moves: counts.moves.map(move => ({ ...move, names: [names.get(move.one) ?? "", names.get(move.other) ?? ""] })) } };
}
