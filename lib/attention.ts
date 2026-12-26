import { cache } from "react";
import { STANDALONE_KINDS, loadHomeReview, WAITING_CARDS } from "@/lib/ai/open-proposals";
import { type Db, checked, jsonObject, type ReadonlyDb } from "./database";
import { z } from "zod";
import { aiConfigured } from "@/lib/ai/provider";
import type { WorkspaceContext } from "./auth";
import { syncRunning } from "@/lib/bank/accounts";
import { loadBalanceEvidence, resolveBalances, shownBalance, loadBalanceAccounts, requestNow } from "@/lib/finance/balances";
import { calendarDate } from "@/lib/finance/calendar";
import { listSharedPaybackReviews } from "@/lib/finance/shared-expenses";
import { formatMoney } from "@/lib/finance/format";
import { logError } from "./log";

export type AttentionItem = { key: string; kind: "import" | "chat"; id: string; at: string; title: string; detail: string; href: string; action: string; dismissible: boolean };
const UNRESOLVED = "and(status.eq.failed,attention_dismissed_at.is.null)";
const UNFINISHED_IMPORTS = `${UNRESOLVED},and(status.eq.completed,review_rows.gt.0),and(status.eq.completed,classification_review_rows.gt.0)`;
const LIMIT = 100;
const short = (value: string | null, max = 160) => !value ? "" : value.length > max ? `${value.slice(0, max)}…` : value;
type ChatRow = { id: string; conversation_id: string; created_at: string; updated_at: string };
async function loadChats(db: Db, workspaceId: string): Promise<AttentionItem[]> {
  const [held, failed] = await Promise.all([
    db.from("agent_proposals").select("id, title, chat_request_id").eq("workspace_id", workspaceId).in("status", ["proposed", "failed"]).not("chat_request_id", "is", null).not("kind", "in", `(${STANDALONE_KINDS.join(",")})`).order("created_at", { ascending: false }).limit(1000),
    db.from("chat_requests").select("id, conversation_id, created_at, updated_at").eq("workspace_id", workspaceId).eq("status", "failed").is("attention_dismissed_at", null).order("created_at", { ascending: false }).limit(LIMIT),
  ]);
  if (held.error) throw held.error;
  if (failed.error) throw failed.error;
  const titles = new Map<string, string[]>();
  for (const row of held.data) if (row.chat_request_id) titles.set(row.chat_request_id, [...(titles.get(row.chat_request_id) ?? []), row.title]);
  const waitingIds = [...titles.keys()].slice(0, LIMIT), conversations = [...new Set(failed.data.map(row => row.conversation_id))];
  const [waiting, recovered] = await Promise.all([
    waitingIds.length ? db.from("chat_requests").select("id, conversation_id, created_at, updated_at").eq("workspace_id", workspaceId).in("id", waitingIds) : null,
    conversations.length ? db.from("chat_requests").select("conversation_id, created_at, regenerates").eq("workspace_id", workspaceId).eq("status", "completed").in("conversation_id", conversations).order("created_at", { ascending: false }).limit(200) : null,
  ]);
  if (waiting?.error) throw waiting.error;
  if (recovered?.error) throw recovered.error;
  const answered = recovered?.data ?? [];
  const resolved = (row: ChatRow) => answered.some(item => item.regenerates === row.id || (item.conversation_id === row.conversation_id && item.created_at > row.created_at));
  const base = (row: ChatRow) => ({ key: `chat:${row.id}`, kind: "chat" as const, id: row.id, at: row.updated_at, href: `/ai?conversation=${row.conversation_id}` });
  return [
    ...(waiting?.data ?? []).map(row => {
      const cards = titles.get(row.id) ?? [], title = short(cards.find(Boolean) ?? "", 120);
      return { ...base(row), title: title || "Waiting in chat", detail: cards.length > 1 ? `${cards.length} cards in chat` : "In chat", action: "Review", dismissible: false };
    }),
    ...failed.data.filter(row => !titles.has(row.id) && !resolved(row)).map(row => ({ ...base(row), title: "Chat reply failed", detail: "", action: "Open", dismissible: true })),
  ];
}
export const loadAttention = cache(async (db: Db, workspaceId: string): Promise<AttentionItem[]> => {
  const [imports, chats] = await Promise.all([
    db.from("imports").select("id, filename, status, review_rows, classification_review_rows, error, created_at").eq("workspace_id", workspaceId).neq("status", "undone").or(UNFINISHED_IMPORTS).order("created_at", { ascending: false }).limit(LIMIT),
    loadChats(db, workspaceId),
  ]);
  if (imports.error) throw imports.error;
  return [
    ...imports.data.map(row => {
      const failed = row.status === "failed", rows = row.review_rows + row.classification_review_rows;
      return { key: `import:${row.id}`, kind: "import" as const, id: row.id, at: row.created_at, title: row.filename, detail: failed ? short(row.error) || "Import failed" : `${rows} ${rows === 1 ? "row" : "rows"} to check`,
        href: failed ? "/import" : `/import/${row.id}/review`, action: failed ? "Retry" : "Check", dismissible: failed };
    }),
    ...chats,
  ].sort((a, b) => b.at.localeCompare(a.at));
});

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

export const loadOpenPaybacks = cache((db: Db, workspaceId: string) => listSharedPaybackReviews(db, workspaceId, { openOnly: true }));
export const loadInboxCount = cache(async (db: Db, workspaceId: string) => {
  const counting = { count: "exact", head: true } as const;
  const [review, cards, paybacks, attention, unsure, asking] = await Promise.all([
    loadHomeReview(db, workspaceId),
    db.from("agent_proposals").select("id", counting).eq("workspace_id", workspaceId).is("run_id", null).or(WAITING_CARDS).in("status", ["proposed", "failed"]),
    loadOpenPaybacks(db, workspaceId),
    loadAttention(db, workspaceId),
    db.from("transactions").select("id, identity_id").eq("workspace_id", workspaceId).eq("status", "posted").eq("kind", "ordinary").eq("meaning", "unsure").limit(1000),
    db.from("bank_connection_accounts").select("provider_account_uid, bank_connections!inner(status)", counting).eq("workspace_id", workspaceId).is("account_id", null).not("asks_account_id", "is", null).neq("bank_connections.status", "revoked"),
  ]);
  return Number(review.uncategorized > 0) + review.findings.length + new Set((unsure.data ?? []).map(row => row.identity_id ?? row.id)).size + (asking.count ?? 0) + (cards.count ?? 0) + paybacks.length + attention.length;
});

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
      loadBalanceEvidence(supabase, workspace.id, requestNow(), "current"),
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
