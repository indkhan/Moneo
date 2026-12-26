import { z } from "zod";
import { listTool, cardTool, type McpArea, type McpContext } from "@/lib/mcp/run";
import { noInput } from "@/lib/mcp/run";
import type { ScalableMcp } from "@/lib/scalable/client";
import { activeScalableConnection, investmentsPortfolio, investmentsSecurity, investmentsTransactions, investmentsWatchlist, securityInput, transactionsInput } from "@/lib/scalable/server";
import { orderInputSchema, proposeScalableCancel, proposeScalableOrder } from "@/lib/scalable/orders";
import { withScalable } from "@/lib/scalable/server";

async function connected({ workspace }: McpContext) {
  const connection = await activeScalableConnection(workspace.id);
  if (!connection) throw new Error("Scalable Capital is not connected in Moneo");
  return { id: connection.id, run: <T>(work: (mcp: ScalableMcp) => Promise<T>) => withScalable(connection.id, workspace.id, work) };
}

export const investments: McpArea = {
  investments_portfolio: listTool({ description: "Live Scalable Capital portfolio: positions, cash and gains per period", input: noInput, scopes: ["accounts"], outside: true, run: async (_input, context) => (await connected(context)).run(mcp => investmentsPortfolio(mcp)) }),
  investments_transactions: listTool({ description: "Scalable buys, sells, deposits, withdrawals and dividends, newest first, open orders included", input: transactionsInput, scopes: ["accounts"], outside: true, run: async (input, context) => (await connected(context)).run(mcp => investmentsTransactions(mcp, input)) }),
  investments_security: listTool({ description: "Any security on Scalable: search, live quote, price chart or news summary", input: securityInput, scopes: ["accounts"], outside: true, run: async (input, context) => (await connected(context)).run(mcp => investmentsSecurity(mcp, input)) }),
  investments_watchlist: listTool({ description: "The Scalable watchlist with live prices", input: noInput, scopes: ["accounts"], outside: true, run: async (_input, context) => (await connected(context)).run(mcp => investmentsWatchlist(mcp)) }),
  investments_prepare_order: cardTool({ description: "Prepare a buy or sell order. This never places it: a card with Scalable's preview waits in Moneo's Inbox for the owner to confirm before it expires", input: orderInputSchema, scopes: ["accounts"], outside: true,
    propose: async (input, context) => {
      const { id, run } = await connected(context), shown = await proposeScalableOrder({ ...context, agent: "mcp" }, id, run, input);
      return shown.shown ? { proposalId: shown.proposalId, title: shown.title } : { message: shown.message };
    } }),
  investments_prepare_cancel: cardTool({ description: "Prepare cancelling an open order (its id from investments_transactions). This never cancels it: the owner confirms the card in Moneo's Inbox", input: z.object({ order_id: z.string().trim().min(1).max(200) }).strict(), scopes: ["accounts"], outside: true,
    propose: async (input, context) => {
      const { id, run } = await connected(context), shown = await proposeScalableCancel({ ...context, agent: "mcp" }, id, run, input.order_id);
      return shown.shown ? { proposalId: shown.proposalId, title: shown.title } : { message: shown.message };
    } }),
};
