import { z } from "zod";
import { decideProposals } from "@/lib/ai/agent-apply";
import { loadFindings } from "@/lib/ai/findings";
import { openStandaloneProposals } from "@/lib/ai/open-proposals";
import { loadAttention } from "@/lib/attention";
import { listSharedPaybackReviews } from "@/lib/finance/shared-expenses";
import { MEANING_LABELS } from "@/lib/organize/meaning-labels";
import { answerMeaning, meaningQuestions } from "@/lib/questions";
import { TRADE_KINDS } from "@/lib/scalable/orders";
import { listTool, writeTool, type McpArea } from "@/lib/mcp/run";
import { undoActivity } from "../run";
import { done, found, id, listInput, noInput, page } from "@/lib/mcp/run";

export const inbox: McpArea = {
  inbox_list: listTool({ description: "What waits for the owner: suggested changes, questions about incoming money, what Moneo noticed, paybacks to confirm and failed or unfinished work. Only the owner confirms paybacks and trades, in Moneo", input: noInput, scopes: ["accounts", "transactions", "planning"],
    run: async (_input, { supabase, workspace }) => {
      const [cards, questions, { findings }, paybacks, attention] = await Promise.all([openStandaloneProposals(supabase, workspace.id), meaningQuestions({ supabase, workspace }), loadFindings(supabase, workspace.id), listSharedPaybackReviews(supabase, workspace.id, { openOnly: true }), loadAttention(supabase, workspace.id)]);
      return { suggestions: cards.map(({ id, kind, title, detail, status }) => ({ id, kind, title, detail, status })), questions: questions.map(({ key, title, detail, options, payments }) => ({ key, title, detail, answers: options.map(option => option.value), payments })), findings, paybacks, attention: attention.map(({ id, title, detail, href, dismissible }) => ({ ...(dismissible ? { id } : {}), title, detail, link: href })), link: "/inbox" };
    } }),
  inbox_answer: writeTool({ description: "Answer a question from inbox_list. The answer covers all its payments and later ones from the same payee", input: z.object({ key: z.string().startsWith("meaning:").max(100), answer: z.enum(["earned", "back", "neither"]) }).strict(), scopes: ["transactions"], needs: "write",
    plan: async (input, context) => {
      const question = (await meaningQuestions(context)).find(item => item.key === input.key);
      if (!question) throw new Error("This question was already answered");
      return { title: `${question.title}: ${MEANING_LABELS[input.answer]}`, detail: question.detail, href: "/inbox",
        run: async () => {
          const { undo, applied } = await answerMeaning(context, input.key, input.answer);
          return { data: { payments: applied }, undo: [undo.kind === "payee" ? { rpc: "undo_payee_answer", args: { p_answer: undo.answer } }
            : { rpc: "undo_transaction_correction", args: { p_event_id: undo.event, p_expected_version: undo.version } }] };
        } };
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
