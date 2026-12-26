import { type ChatAttachment, isSpoken, type ChatNode, ancestors, ATTACHMENT_TYPES, attachmentId, type AttachmentType } from "./chat-tree";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { awaitedLater } from "@/lib/awaited-later";
import { callStubs, loadCalls, selectPageCalls, type CallCard } from "./voice-call";
import { containingText } from "@/lib/like-pattern";
import type { ReadonlyDb } from "@/lib/database";
import { recurringCadences } from "@/lib/finance/cadences";
import { formatMoney } from "@/lib/finance/format";
import { loadWealthItems, wealthOverview } from "@/lib/finance/wealth";
import { listSharedExpenseShares } from "@/lib/finance/shared-expenses";
import type { AiDataScope } from "@/lib/settings";

const cursorSchema = z.object({ created_at: z.iso.datetime({ offset: true }), id: z.uuid() });
export type HistoryMessage = { id: string; role: string; content: string; created_at: string; plan?: string[]; tools?: SavedToolStep[]; model?: string; attachments?: ChatAttachment[]; spoken?: boolean; call?: CallCard; answer_of?: string | null; request?: string | null; steer?: boolean; requests?: string[] };
type SavedToolStep = { name: string; state: "done"; input?: unknown; output?: string };
export type HistoryThread = { id: string; title: string; created_at: string; model?: string | null };
const THREAD_PAGE = 30;
const MESSAGE_PAGE = 30;
const OUTPUT_PREVIEW = 2000;
const preview = (output?: string) => output && output.length > OUTPUT_PREVIEW ? `${output.slice(0, OUTPUT_PREVIEW)}\n… (truncated)` : output;
const RUN_WINDOW_MS = 6 * 60_000;
export const conversationTitleSchema = z.string().trim().min(1).max(120);
function before(value?: string) {
  if (!value) return null;
  try { return cursorSchema.parse(JSON.parse(value)); } catch { throw new Error("Invalid history cursor"); }
}
function cursor(row: { id: string; created_at: string }) { return JSON.stringify({ id: row.id, created_at: row.created_at }); }
const MATCHED_CONVERSATIONS = 100;
export async function loadThreads(supabase: SupabaseClient, workspace: string, threadsBefore?: string, query?: string) {
  const tc = before(threadsBefore);
  const q = query?.trim().slice(0, 100);
  const live = () => supabase.from("conversations").select("id,title,created_at", q ? { count: "exact" } : undefined).eq("workspace_id", workspace).is("deleted_at", null).is("artifact_id", null);
  const page = (filter: (base: ReturnType<typeof live>) => ReturnType<typeof live>) => {
    let tq = filter(live()).order("created_at", { ascending: false }).order("id", { ascending: false });
    if (tc) tq = tq.or(`created_at.lt.${tc.created_at},and(created_at.eq.${tc.created_at},id.lt.${tc.id})`);
    return tq.limit(THREAD_PAGE + 1);
  };
  if (q) {
    const pattern = containingText(q);
    const [titles, hits] = await Promise.all([
      page(base => base.ilike("title", pattern)),
      supabase.from("messages").select("conversation_id").eq("workspace_id", workspace).ilike("content", pattern).order("created_at", { ascending: false }).limit(200),
    ]);
    if (titles.error || hits.error) throw new Error("Could not search conversations. Try again.");
    const ids = [...new Set((hits.data ?? []).map(row => row.conversation_id as string))].slice(0, MATCHED_CONVERSATIONS);
    const extra = ids.length ? await page(base => base.in("id", ids).not("title", "ilike", pattern)) : { data: [], error: null, count: 0 };
    if (extra.error) throw new Error("Could not search conversations. Try again.");
    const merged = [...(titles.data ?? []), ...(extra.data ?? [])]
      .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id)) as HistoryThread[];
    const threads = merged.slice(0, THREAD_PAGE);
    return { threads, threadsCursor: merged.length > THREAD_PAGE ? cursor(threads[threads.length - 1]) : null, total: (titles.count ?? 0) + (extra.count ?? 0) };
  }
  const { data, error } = await page(base => base);
  if (error) throw new Error("Could not load conversations. Try again.");
  const threads = (data ?? []).slice(0, THREAD_PAGE) as HistoryThread[];
  return { threads, threadsCursor: (data?.length ?? 0) > THREAD_PAGE ? cursor(threads[threads.length - 1]) : null };
}
export async function loadConversation(supabase: SupabaseClient, workspace: string, id: string, messagesBefore?: string) {
  const mc = before(messagesBefore);
  if (!z.uuid().safeParse(id).success) throw new Error("Conversation unavailable");
  let mq = supabase.from("messages").select("id,role,content,created_at,request_id,reply_to,answer_of,chat_request_id,attachments,context").eq("workspace_id", workspace).eq("conversation_id", id).order("created_at", { ascending: false }).order("id", { ascending: false });
  if (mc) mq = mq.or(`created_at.lt.${mc.created_at},and(created_at.eq.${mc.created_at},id.lt.${mc.id})`);
  const [conversation, page, run, stubs, requests] = await Promise.all([
    supabase.from("conversations").select("id,title,created_at,model").eq("workspace_id", workspace).eq("id", id).is("deleted_at", null).maybeSingle(),
    mq.limit(MESSAGE_PAGE + 1),
    mc ? null : supabase.from("chat_requests").select("id,created_at").eq("workspace_id", workspace).eq("conversation_id", id).eq("status", "running")
      .order("created_at", { ascending: false }).limit(1).maybeSingle(),
    callStubs(supabase, workspace, id),
    mc ? null : chatSkeleton(supabase, workspace, id),
  ]);
  if (conversation.error) throw new Error("Could not load conversation. Try again.");
  if (!conversation.data) throw new Error("Conversation unavailable. It may be missing or belong to another workspace.");
  if (page.error) throw new Error("Could not load messages. Try again.");
  const rows = (page.data ?? []).slice(0, MESSAGE_PAGE) as (HistoryMessage & { request_id?: string | null; reply_to?: string | null; chat_request_id?: string | null; context?: unknown })[];
  const messagesCursor = (page.data?.length ?? 0) > MESSAGE_PAGE ? cursor(rows[rows.length - 1]) : null;
  const callPage = { requestIds: rows.flatMap(row => row.request_id ?? row.reply_to ?? []), from: messagesCursor ? rows[rows.length - 1].created_at : undefined, to: mc?.created_at };
  const selectedCalls = selectPageCalls(stubs, callPage);
  const visible = rows.filter(row => !selectedCalls.hidden.has((row.request_id ?? row.reply_to) as string));
  const [calls, activity] = await Promise.all([
    loadCalls(supabase, workspace, id, stubs, callPage, selectedCalls),
    savedActivity(supabase, workspace, visible.flatMap(row => row.role === "assistant" && row.reply_to ? [row.reply_to] : [])),
  ]);
  const messages: HistoryMessage[] = [...visible.map(({ reply_to, context, chat_request_id, request_id, ...message }) => ({ ...message, request: chat_request_id ?? null, ...(message.role === "user" && !request_id && { steer: true }), ...(isSpoken(context) && { spoken: true }), ...(reply_to ? activity.get(reply_to) : undefined) })), ...calls.items]
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  const latest = run?.data as { id: string; created_at: string } | null | undefined;
  const running = latest && Date.parse(latest.created_at) > Date.now() - RUN_WINDOW_MS ? latest.id : null;
  return { selected: conversation.data as HistoryThread, messages: messages.reverse(), messagesCursor, running, ...(requests && { requests }) };
}
const savedCall = z.object({ name: z.string(), input: z.unknown().optional(), output: z.string().optional() });
const planSteps = z.object({ steps: z.array(z.string()) });
const savedUsage = z.object({ model_id: z.string().min(1).max(200) });
async function savedActivity(supabase: SupabaseClient, workspace: string, requestIds: string[]) {
  const activity = new Map<string, { plan?: string[]; tools?: SavedToolStep[]; model?: string }>();
  if (!requestIds.length) return activity;
  const { data, error } = await supabase.from("chat_requests").select("id,tool_calls,usage").eq("workspace_id", workspace).in("id", requestIds);
  if (error) return activity;
  for (const row of (data ?? []) as { id: string; tool_calls: unknown; usage: unknown }[]) {
    const model = savedUsage.safeParse(row.usage).data?.model_id;
    const parsed = z.array(savedCall).safeParse(row.tool_calls);
    const calls = parsed.success ? parsed.data : [];
    const plan = calls.flatMap(call => call.name === "plan_investigation" ? [planSteps.safeParse(call.input)] : []).find(found => found.success)?.data?.steps;
    const tools = calls.filter(call => call.name !== "plan_investigation").map(call => ({ name: call.name, state: "done" as const, input: call.input, output: preview(call.output) }));
    activity.set(row.id, { ...(plan ? { plan } : {}), ...(tools.length ? { tools } : {}), ...(model ? { model } : {}) });
  }
  return activity;
}
export async function loadConversationHistory(supabase: SupabaseClient, workspace: string, requested?: string, threadsBefore?: string, messagesBefore?: string) {
  before(messagesBefore);
  if (requested && requested !== "new" && !z.uuid().safeParse(requested).success) throw new Error("Conversation unavailable");
  const explicit = requested && requested !== "new" ? awaitedLater(loadConversation(supabase, workspace, requested, messagesBefore)) : null;
  const { threads, threadsCursor } = await loadThreads(supabase, workspace, threadsBefore);
  const conversation = await explicit;
  return { threads, threadsCursor, selected: conversation?.selected ?? null, messages: conversation?.messages ?? [], messagesCursor: conversation?.messagesCursor ?? null, running: conversation?.running ?? null, requests: conversation?.requests ?? ([] as ChatNode[]) };
}

const SKELETON_LIMIT = 2000;
const REPLAYED_TURNS = 9;
export type BranchMessage = { role: string; content: string; context: unknown; attachments: unknown; request_id: string | null };
export async function chatSkeleton(supabase: SupabaseClient, workspace: string, conversation: string): Promise<ChatNode[]> {
  const { data, error } = await supabase.from("chat_requests").select("id,parent_id,regenerates,created_at").eq("workspace_id", workspace).eq("conversation_id", conversation)
    .order("created_at", { ascending: false }).limit(SKELETON_LIMIT);
  if (error) throw error;
  return (data ?? []).map(row => ({ id: row.id as string, parent: row.parent_id as string | null, regenerates: row.regenerates as string | null, created_at: row.created_at as string }));
}
export async function branchHistory(supabase: SupabaseClient, workspace: string, conversation: string, nodes: ChatNode[], leaf: string | null): Promise<BranchMessage[]> {
  const path = ancestors(nodes, leaf).slice(-REPLAYED_TURNS);
  if (!path.length) return [];
  const ids = [...new Set(path.flatMap(node => [node.id, node.regenerates ?? node.id]))];
  const { data, error } = await supabase.from("messages").select("role,content,context,attachments,request_id,reply_to,chat_request_id")
    .eq("workspace_id", workspace).eq("conversation_id", conversation).in("chat_request_id", ids).order("created_at");
  if (error) throw error;
  const rows = data ?? [];
  return path.flatMap(node => {
    const question = rows.filter(row => row.role === "user" && row.request_id === (node.regenerates ?? node.id));
    const steers = rows.filter(row => row.role === "user" && !row.request_id && row.chat_request_id === node.id);
    const answer = rows.filter(row => row.role === "assistant" && row.reply_to === node.id);
    return [...question, ...steers, ...answer].map(({ role, content, context, attachments, request_id }) => ({ role, content, context, attachments, request_id }));
  });
}

const extensions = Object.values(ATTACHMENT_TYPES).join("|");
export const attachmentSchema = z.object({
  path: z.string().regex(new RegExp(`^[0-9a-f-]{36}\\/[0-9a-f-]{36}\\.(?:${extensions})$`)),
  name: z.string().trim().min(1).max(200),
  type: z.enum(Object.keys(ATTACHMENT_TYPES) as [AttachmentType, ...AttachmentType[]]),
}).strict() satisfies z.ZodType<ChatAttachment>;
export const attachmentNote = (attachments: unknown) => {
  const parsed = z.array(attachmentSchema).safeParse(attachments);
  return parsed.success && parsed.data.length ? `\n[Attached earlier: ${parsed.data.map(item => `${item.name} (id ${attachmentId(item.path)})`).join(", ")}]` : "";
};

export type FollowUp = { label: string; prompt?: string; href?: string };
export const planInput = z.object({
  steps: z.array(z.string().trim().min(3).max(120)).min(1).max(6),
  followUps: z.array(z.string().trim().min(3).max(120)).max(3).optional(),
}).strict();
const ANALYSIS = ["finance_investigate", "analytics_cashflow", "finance_scenario"];
export function chatFollowUps(message: string, toolsUsed: string[], modelPrompts: string[] = []): FollowUp[] {
  const items: FollowUp[] = modelPrompts.map(prompt => ({ label: prompt, prompt }));
  const analysed = toolsUsed.some(name => ANALYSIS.includes(name));
  if (analysed && !/merchant/i.test(message)) items.push({ label: "Break this down by merchant", prompt: `${message.slice(0, 200)} Break it down by merchant.` });
  if (analysed && !/last year|previous year/i.test(message)) items.push({ label: "Compare with the same period last year", prompt: `${message.slice(0, 200)} Compare with the same period last year.` });
  if (/\b(subscriptions?|recurring|bills?)\b/i.test(message)) items.push({ label: "Review recurring payments", href: "/money/recurring" });
  return [...new Map(items.map(item => [item.label.toLowerCase(), item])).values()].slice(0, 4);
}

type Context = { supabase: ReadonlyDb; workspace: { id: string; locale: string }; settings: { ai_data_scopes: AiDataScope[] } };
export async function ownerBrief({ supabase, workspace, settings }: Context) {
  const allowed = (scope: AiDataScope) => settings.ai_data_scopes.includes(scope);
  const money = (minor: string, currency: string) => formatMoney(minor, currency, workspace.locale);
  const name = (value: string) => JSON.stringify(value.replace(/\s+/g, " ").trim().slice(0, 80));
  const scopes: AiDataScope[] = [];
  const [accounts, people, recurring] = await Promise.all([
    allowed("accounts") ? supabase.from("accounts").select("name, type, currency_code").eq("workspace_id", workspace.id)
      .is("archived_at", null).order("name").limit(50).then(({ data, error }) => {
        if (error) throw error;
        scopes.push("accounts");
        return (data ?? []).map(row => `${name(row.name)} (${row.type}, ${row.currency_code})`);
      }) : null,
    allowed("planning") ? Promise.all([loadWealthItems(supabase, workspace.id), allowed("transactions") ? listSharedExpenseShares(supabase, workspace.id) : []]).then(([items, shares]) => {
      scopes.push("planning", ...(allowed("transactions") ? ["transactions" as const] : []));
      return wealthOverview(items, shares.map(share => ({ ...share, netMinor: share.openMinor }))).people.slice(0, 50)
        .map(person => `${name(person.person)}: ${person.direction === "they_owe_you" ? "owes you" : "you owe"} ${person.amountFormatted}`);
    }) : null,
    allowed("planning") && allowed("transactions") ? supabase.from("financial_assumptions").select("name, amount_minor::text, currency_code, cadence")
      .eq("workspace_id", workspace.id).eq("confirmed", true).eq("enabled", true).is("removed_at", null).in("cadence", recurringCadences)
      .order("name").limit(30).then(({ data, error }) => {
        if (error) throw error;
        scopes.push("planning", "transactions");
        return ((data ?? []) as { name: string; amount_minor: string; currency_code: string; cadence: string }[])
          .map(row => `${name(row.name)}: ${money(row.amount_minor.replace("-", ""), row.currency_code)} ${row.amount_minor.startsWith("-") ? "out" : "in"}, ${row.cadence}`);
      }) : null,
  ]);
  const section = (title: string, lines: string[] | null) => lines === null ? [] : [`${title}: ${lines.length ? lines.join("; ") : "none"}`];
  const text = [...section("Accounts", accounts), ...section("People who owe or are owed", people), ...section("Recurring payments", recurring)].join("\n");
  return { text, scopes: [...new Set(scopes)] };
}

const INTERNAL_KEYS = new Set(["calculationEvidence", "evidenceReceipts", "workspace_id", "workspaceId"]);
const AUDIT_KEYS = new Set(["sourceVersions", "evidenceId", "queryId", "sourceRevision", "retainedRecords"]);
const REPORTING_AUDIT_KEYS = new Set(["postings", "exclusions"]);
const LIMIT = 2000;
export function toolOutputPreview(output: unknown): string {
  const shown = JSON.stringify(output, (key, value) => INTERNAL_KEYS.has(key) ? undefined : value, 2) ?? "";
  return shown.length > LIMIT ? `${shown.slice(0, LIMIT)}\n… (truncated)` : shown;
}
export type EntityNames = Partial<Record<"account" | "category" | "merchant", Map<string, string>>>;
const CURRENCY = /^[A-Z]{3}$/;
const INTEGER = /^-?\d{1,19}$/;
const ID_KEY = /^(account|category|merchant)(?:_id|Id)?$/;
function money(value: unknown, currency: unknown, locale?: string): string | null {
  if (typeof currency !== "string" || !CURRENCY.test(currency)) return null;
  if (typeof value === "string" ? !INTEGER.test(value) : !Number.isSafeInteger(value)) return null;
  try { return formatMoney(value as string | number, currency, locale); } catch { return null; }
}
export function readableToolOutput(output: unknown, names: EntityNames = {}, locale?: string): unknown {
  function walk(value: unknown, inherited?: string, parent?: string): unknown {
    if (Array.isArray(value)) return value.map(item => walk(item, inherited));
    if (!value || typeof value !== "object") return value;
    const row = value as Record<string, unknown>;
    const currency = [row.currency_code, row.currencyCode, row.currency, inherited].find(item => typeof item === "string" && CURRENCY.test(item)) as string | undefined;
    const result: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(row)) {
      if (INTERNAL_KEYS.has(key) || AUDIT_KEYS.has(key) || (parent === "reporting" && REPORTING_AUDIT_KEYS.has(key))) continue;
      result[key] = walk(child, CURRENCY.test(key) ? key : currency, key);
      const minor = /^(.*?)(_minor|Minor)$/.exec(key);
      if (minor) {
        const formatted = child && typeof child === "object" && !Array.isArray(child)
          ? Object.fromEntries(Object.entries(child).flatMap(([code, amount]) => { const shown = money(amount, code, locale); return shown ? [[code, shown]] : []; }))
          : money(child, currency, locale);
        if (formatted && (typeof formatted === "string" || Object.keys(formatted).length)) result[`${minor[1]}${minor[2] === "Minor" ? "Formatted" : "_formatted"}`] = formatted;
      } else if ((key === "netWorth" || key === "accountBalanceTotals") && child && typeof child === "object") {
        result[`${key}Formatted`] = Object.fromEntries(Object.entries(child).flatMap(([code, amount]) => { const shown = money(amount, code, locale); return shown ? [[code, shown]] : []; }));
      }
      const id = ID_KEY.exec(key);
      if (id && typeof child === "string") {
        const name = names[id[1] as keyof EntityNames]?.get(child);
        if (name) result[key.includes("_") ? `${id[1]}_name` : `${id[1]}Name`] = name;
      }
    }
    return result;
  }
  return walk(output);
}

export function parseCategoryCommand(message: string): { transactionId: string; category: string } | null {
  const match = /^set category of transaction ([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}) to "([^"\n]{1,100})"\.?$/i.exec(message.trim());
  if (!match || !match[2].trim()) return null;
  return { transactionId: match[1].toLowerCase(), category: match[2].trim() };
}

export const APP_GUIDE = `Moneo is a personal-finance workspace. Pages (link with these paths):
- Today (/): cash so far and ahead on one line (or net worth, or what is free to spend), what waits, this month's spending, coming bills, latest payments, goals and pinned cards.
- Inbox (/inbox): everything that needs the owner: paybacks to confirm, problems, suggestions to accept or dismiss, findings, payments without a category. After every bank sync and import Moneo sorts new payments, links transfers between the owner's accounts, reads whether money that came in was earned or money back, and asks here only what it cannot tell; everything it did can be undone.
- Activity (/money/transactions): every transaction. Open one to edit its category, merchant, note or tags, split it, share it with people, link a transfer or refund, or undo a change. Add records cash or other manual entries. Tabs: Rules (/money/organization) keeps the rules for new payments; AI labels (/money/organize) lists what the AI decided, with undo, and what it was told each payee is; Compare (/money/investigations) puts two periods side by side; Import (/import) takes CSV, Excel or PDF statements, which are matched and deduplicated before they count.
- Spending (/plan/spending): the month's money in and out, pace, categories with limits, merchants.
- Plan: Forecast (/plan) with what-if changes and scenarios, Bills (/money/recurring) with recurring bills, subscriptions and income, Goals (/plan/goals). In chat, say "add Netflix 12.99 monthly", "my salary is now 3300" or "remove the gym" to get a card.
- Wealth (/money/wealth): investments, things owned, debts, what people owe, and anything in the numbers that doesn't add up. A cash machine withdrawal raises a card to add it to the Cash account; until accepted it counts as money that left. Scalable values before the first sync are calculated from its trades and past prices, not recorded. Tabs: Accounts (/money/accounts), People (/money/people) for who owes whom, with split payments, loans, asking for the money and cash paid back, and Currency (/plan/currency) for the display currency and own exchange rates.
- Accounts (/money/accounts): balances, and connections to banks (EU banks through Enable Banking) and Scalable Capital with status, Sync, Reconnect and Disconnect. Connect links a bank (the first time it asks for an Enable Banking App ID and key); accounts can also be added by hand, renamed, archived and given a dated balance (chat can propose one). Archiving an account that holds money asks whether it moved, was taken as cash, or is gone; it stays in past days until then. Balances roll forward with later transactions; an account without a balance is left out of net worth.
- Ask (/ai): this chat; the panel on other pages is the same chat. Library (/ai/library): interactive pages, calculators and dashboards built on request, each in its own chat; any can become a card on Today: the AI suggests its size, the owner can resize it in the preview, on Today or by asking ("make it 8×4"), then Add to Today. Log (/ai/activity): imports, chats, paybacks and what connected agents did, with undo.
- Customize (in the sidebar, or ask here): the whole app can be changed. Colors, fonts, spacing and ready-made looks; the sidebar; which sections each page shows, where and how big; cards on any page; pages of your own. Changes show at once and can be undone; History names and restores versions. If anything looks wrong, /safe shows the standard app.
- Settings (/settings), which saves each change on its own: General (appearance, currency, format, time zone); AI (sign in with ChatGPT, Claude or Antigravity, or an OpenAI or OpenRouter API key; voice calls and dictation need the OpenAI key; models and what AI may read); Voice; Insights (which show, how relevant); Agents (connect the owner's own agents such as Claude Code or Codex over MCP, to read, suggest or change); Phone (private access through the owner's own Tailscale account: turn it on, then scan the code; new ChatGPT, Claude, bank and Scalable logins still start on the computer); Data (reset, and Diagnostics at /settings/diagnostics: health, AI usage, logs). Setup problems show as a warning; the owner never edits .env.
In chat you can: ask about your money, including questions that need a custom look across your records (chat runs read-only queries for those); say what you spent or received ("I spent €10 on lunch") or attach a receipt photo or PDF to get a card that adds it to Activity; attach PDFs, Word, PowerPoint, Excel or CSV files (up to 25 MB, read on your computer) and ask about them, with answers linking to the page, slide, paragraph or cell they used; say you lent or borrowed money to add it to Wealth; split a booked purchase with people, or ask who owes what and why (a payback is only confirmed in the Inbox, never in chat or voice); ask about your Scalable Capital portfolio, trades and any stock or ETF, and ask to buy, sell or cancel an order (with full access in Scalable) to get a card with Scalable's preview that you tap to send; ask what stood out and accept or dismiss it; ask for charts or an interactive page. Nothing changes until you press the card's button, and every change can be undone.
Keyboard: Ctrl/⌘+K opens the command palette, ? shows shortcuts, G then a letter jumps to a page.`;
