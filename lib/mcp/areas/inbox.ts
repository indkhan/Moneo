import { z } from "zod";
import { decideProposals } from "@/lib/ai/agent-apply";
import { agentFindings } from "@/lib/ai/agent-findings";
import { openStandaloneProposals } from "@/lib/ai/open-proposals";
import { loadAttention } from "@/lib/attention";
import { listSharedPaybackReviews } from "@/lib/finance/shared-expenses";
import { TRADE_KINDS } from "@/lib/scalable/orders";
import { listTool, writeTool, type McpArea } from "../registry";
import { undoActivity } from "../run";
import { done, found, id, listInput, noInput, page } from "../support";

export const inbox: McpArea = {
  inbox_list: listTool({ description: "What waits for the owner: suggested changes, the AI team's findings, paybacks to confirm and failed or unfinished work. Only the owner confirms paybacks and trades, in Moneo", input: noInput, scopes: ["accounts", "transactions", "planning"],
    run: async (_input, { supabase, workspace }) => {
      const [cards, { findings }, paybacks, attention] = await Promise.all([openStandaloneProposals(supabase, workspace.id), agentFindings(supabase, workspace.id), listSharedPaybackReviews(supabase, workspace.id, { openOnly: true }), loadAttention(supabase, workspace.id)]);
      return { suggestions: cards.map(({ id, kind, title, detail, status }) => ({ id, kind, title, detail, status })), findings, paybacks, attention: attention.map(({ id, title, detail, href, dismissible }) => ({ ...(dismissible ? { id } : {}), title, detail, link: href })), link: "/inbox" };
    } }),
  inbox_decide: writeTool({ description: "Accept or dismiss a suggestion or finding from inbox_list, or dismiss a failed item that has an id", input: z.object({ id, decision: z.enum(["accept", "dismiss"]) }).strict(), scopes: ["accounts", "transactions", "planning"], needs: "write",
    plan: async (input, context) => {
      const notice = (await loadAttention(context.supabase, context.workspace.id)).find(item => item.id === input.id && item.dismissible);
      if (notice) {
        if (input.decision === "accept") throw new Error("This can only be dismissed");
        return { title: `Dismiss: ${notice.title}`, href: "/inbox", run: async () => { done(await context.supabase.rpc("dismiss_attention_item", { p_kind: notice.kind, p_id: notice.id })); return {}; } };
      }
      const card = found(await context.supabase.from("agent_proposals").select("title, kind, status").eq("workspace_id", context.workspace.id).eq("id", input.id).maybeSingle(), "Suggestion");
      if (TRADE_KINDS.includes(card.kind)) throw new Error("Only the owner can decide a trade, in Moneo");
      if (card.status !== "proposed" && card.status !== "failed") throw new Error("This was already decided");
      return { title: `${input.decision === "accept" ? "Accept" : "Dismiss"}: ${card.title}`, href: "/inbox",
        run: async () => {
          const [outcome] = await decideProposals(context, [input.id], input.decision === "accept" ? "accept" : "reject");
          if (!outcome || outcome.error || outcome.status === "unchanged") throw new Error(outcome?.error ?? "This was already decided");
          return { data: { status: outcome.status } };
        } };
    } }),
};

export const history: McpArea = {
  history_list: listTool({ description: "Changes made by connected agents, newest first, and whether each can be undone", input: listInput, scopes: [],
    run: async (input, { supabase, workspace }) => {
      const { rows, nextCursor } = await page(input, (from, to) => supabase.from("mcp_activity").select("id, tool, summary, status, href, undo, created_at, connection:mcp_connections(name)").eq("workspace_id", workspace.id).order("created_at", { ascending: false }).order("id").range(from, to));
      return { changes: rows.map(({ undo, connection, href, ...row }) => ({ ...row, link: href, connection: connection.name, can_undo: row.status === "done" && undo !== null })), nextCursor };
    } }),
  history_undo: writeTool({ description: "Undo a change from history_list. Refused when the record changed since", input: z.object({ activity_id: id }).strict(), scopes: [], destructive: true,
    plan: async ({ activity_id }, context) => {
      const entry = found(await context.supabase.from("mcp_activity").select("summary, status, undo, href").eq("workspace_id", context.workspace.id).eq("id", activity_id).maybeSingle(), "Change");
      if (entry.status !== "done" || !entry.undo) throw new Error(entry.status === "undone" ? "This change was already undone" : "This change cannot be undone");
      return { title: `Undo: ${entry.summary}`, href: entry.href ?? undefined, run: async () => { await undoActivity(context, activity_id); return {}; } };
    } }),
};
