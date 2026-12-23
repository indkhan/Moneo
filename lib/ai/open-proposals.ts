import type { SupabaseClient } from "@supabase/supabase-js";
import { transactionCreateSchema } from "@/lib/ai/transaction-proposals";
import { cashWithdrawalSchema } from "@/lib/ai/cash-proposals";
import { TRADE_KINDS, type TradeReview } from "@/lib/scalable/orders";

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
