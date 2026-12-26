import type { SupabaseClient } from "@supabase/supabase-js";
import { transactionCreateSchema, cashWithdrawalSchema } from "./proposals";
import { TRADE_KINDS, type TradeReview } from "@/lib/scalable/orders";
import { cache } from "react";
import { needsCategory } from "@/lib/finance/transaction-input";
import type { Db } from "@/lib/database";
import { loadLoanPayoutIds } from "@/lib/finance/shared-expenses";

export const STANDALONE_KINDS = ["iou_create", "transaction_create", "balance_set", "recurring_edit", "own_transfer", "cash_withdrawal", "organize_answer", "shared_split", "mcp_action", "budget"];
export const WAITING_CARDS = `kind.in.(${STANDALONE_KINDS.join(",")}),and(agent.eq.mcp,kind.in.(${TRADE_KINDS.join(",")}))`;
export function answerCardIds(content: string | null | undefined): string[] {
  return [...(content ?? "").matchAll(/```moneo-proposals?\n([\s\S]*?)```/g)].flatMap(match => match[1].match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi) ?? []);
}
export type CardTransaction = { id: string; date: string; description: string; amountMinor: string; currency: string };
export type OpenProposal = { id: string; kind: string; title: string; detail: string; status: string; conflict_key?: string; accounts?: { id: string; name: string }[]; selected?: string | null; createsCash?: boolean;
  transactions?: CardTransaction[]; trade?: TradeReview };
export const cardTransactions = (evidence: unknown): CardTransaction[] => {
  const rows = (evidence as { transactions?: unknown } | null)?.transactions;
  return Array.isArray(rows) ? rows.filter((row): row is CardTransaction => typeof row?.id === "string" && typeof row?.amountMinor === "string").slice(0, 8) : [];
};
type AccountRow = { id: string; name: string; type: string; currency_code: string };
export async function openStandaloneProposals(supabase: SupabaseClient, workspaceId: string): Promise<OpenProposal[]> {
  const { data, error } = await supabase.from("agent_proposals").select("id, kind, title, detail, status, conflict_key, payload, evidence").eq("workspace_id", workspaceId).is("run_id", null)
    .or(WAITING_CARDS).in("status", ["proposed", "failed"]).order("created_at").limit(100);
  if (error) throw new Error(error.message);
  const rows = data ?? [];
  const needsAccounts = rows.some(row => row.kind === "cash_withdrawal" || row.kind === "transaction_create");
  let accounts: AccountRow[] = [];
  if (needsAccounts) {
    const accountRows = await supabase.from("accounts").select("id, name, type, currency_code").eq("workspace_id", workspaceId).is("archived_at", null).order("created_at").limit(200);
    if (accountRows.error) throw new Error(accountRows.error.message);
    accounts = (accountRows.data ?? []) as AccountRow[];
  }
  return rows.map(({ payload, evidence, ...row }) => {
    const transactions = cardTransactions(evidence), proposal: OpenProposal = transactions.length ? { ...row, transactions } : row;
    if (TRADE_KINDS.includes(proposal.kind)) return { ...proposal, trade: (evidence as { trade: TradeReview }).trade };
    if (proposal.kind === "cash_withdrawal") {
      const parsed = cashWithdrawalSchema.safeParse(payload);
      if (!parsed.success) return proposal;
      const cash = accounts.filter(account => account.currency_code === parsed.data.currencyCode && account.type === "cash");
      return { ...proposal, accounts: cash.map(({ id, name }) => ({ id, name })), selected: cash.length === 1 ? cash[0].id : null, createsCash: cash.length === 0 };
    }
    if (proposal.kind === "transaction_create") {
      const parsed = transactionCreateSchema.safeParse(payload);
      if (!parsed.success) return proposal;
      const matching = accounts.filter(account => account.currency_code === parsed.data.currencyCode);
      const cash = parsed.data.paidInCash ? matching.find(account => account.type === "cash") : undefined;
      return { ...proposal, accounts: matching.map(({ id, name }) => ({ id, name })), selected: parsed.data.accountId ?? cash?.id ?? null, createsCash: !!parsed.data.paidInCash && !cash };
    }
    return proposal;
  });
}

export type HomeFinding = { ids: string[]; title: string; detail: string; href: string | null; transactions: CardTransaction[] };
export type HomeReview = { uncategorized: number; findings: HomeFinding[] };
type FindingRow = { id: string; conflict_key: string; title: string; detail: string; evidence: { links?: { href: string }[]; transactions?: { id: string }[] } | null };
function readSkippedAt(value: unknown) {
  return typeof value === "string" && !Number.isNaN(Date.parse(value)) ? value : null;
}
export const loadHomeReview = cache(async (supabase: Db, workspaceId: string): Promise<HomeReview> => {
  const [loans, skipped, findings] = await Promise.all([
    loadLoanPayoutIds(supabase, workspaceId),
    supabase.from("workspace_settings").select("uncategorized_skipped_at").eq("workspace_id", workspaceId).maybeSingle(),
    supabase.from("agent_proposals").select("id, conflict_key, title, detail, evidence").eq("workspace_id", workspaceId).eq("kind", "finding").eq("status", "proposed")
      .not("run_id", "is", null).order("created_at", { ascending: false }).limit(300),
  ]);
  const uncategorizedSince = (since: string | null) => {
    let count = needsCategory(supabase.from("transactions").select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId).eq("status", "posted"));
    if (since) count = count.gt("created_at", since);
    if (loans.size) count = count.not("id", "in", `(${[...loans].join(",")})`);
    return count;
  };
  const skippedAt = skipped.error ? null : readSkippedAt(skipped.data?.uncategorized_skipped_at);
  const [uncategorized, arrived] = await Promise.all([
    uncategorizedSince(null),
    skippedAt ? uncategorizedSince(skippedAt) : null,
  ]);
  if (uncategorized.error) throw new Error(uncategorized.error.message);
  if (arrived?.error) throw new Error(arrived.error.message);
  if (findings.error) throw new Error(findings.error.message);
  const byKey = new Map<string, HomeFinding>();
  for (const row of (findings.data ?? []) as FindingRow[]) {
    if (row.evidence?.transactions?.length && row.evidence.transactions.every(item => loans.has(item.id))) continue;
    const known = byKey.get(row.conflict_key);
    if (known) { known.ids.push(row.id); continue; }
    const transaction = row.evidence?.transactions?.[0]?.id;
    byKey.set(row.conflict_key, { ids: [row.id], title: row.title, detail: row.detail, transactions: cardTransactions(row.evidence),
      href: transaction ? `/money/transactions?transaction=${transaction}` : row.evidence?.links?.[0]?.href ?? null });
  }
  const hidden = arrived !== null && !arrived.count;
  return { uncategorized: hidden ? 0 : uncategorized.count ?? 0, findings: [...byKey.values()] };
});

const shownAsUnavailable = () => null;
export const loadWaitingCards = cache((db: SupabaseClient, workspaceId: string) => openStandaloneProposals(db, workspaceId).catch(shownAsUnavailable));
export const loadReview = cache((db: SupabaseClient, workspaceId: string): Promise<HomeReview | null> => loadHomeReview(db, workspaceId).catch(shownAsUnavailable));
