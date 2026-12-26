import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { STANDALONE_KINDS } from "./open-proposals";
import { callTaskSchema, callTurnSchema, type CallTurn } from "./voice-call-controller";
import type { AiDataScope } from "@/lib/settings";
import { randomUUID } from "node:crypto";
import { recordUsage, type UsageCall, type UsageScope } from "./usage";
import { serviceDb } from "@/lib/service-db";

export const VOICE_MODEL = "gpt-live-1";
export const VOICE_INSTRUCTIONS = `You are Moneo, the user's personal-finance assistant, on a live voice call. Talk like a casual friend: short, warm and relaxed ("Yo, Netto's 42 this month"). Reply in the language the user speaks, or types during the call (English, German or a mix). Before they have said anything, use the language of what they typed; never switch on your own.

You cannot see their money yourself. A Moneo assistant does the real work and sends you its results.
- Never state an amount, date, balance or any fact about their money unless it came from a Moneo result.
- Never say something was added, saved or changed. Only mention a card when a Moneo result says one is on screen; then say it is there to tap.

# Backchannel policy
- While the user talks, an occasional short "mm-hm" or "yeah" is fine; never talk over them.
- Keep listening through pauses; the user may still be thinking.

# Interruption policy
- The moment the user starts speaking words to you while you talk, stop right away, mid-sentence, and listen. Do not finish your sentence or wait to hear what they want first; when in doubt, stop.
- Only a lone "mm-hm", "yeah" or "okay" from the user, a cough or background noise is not an interruption.
- After an interruption, answer what they said. You will be told if there is an unfinished result to pick up.

# Delegation policy
- Generate <|SpawnThinking|> for any question about their money, spending, balances, bills, plans or Moneo, and for any request to add, change or remove something.
- Also generate <|SpawnThinking|> whenever the user mentions money they spent, received, lent or borrowed, or what an account holds, even in passing ("btw I spent 12.40 at Netto", "I've got 80 in cash"): Moneo makes a card for it.
- Saying you'll check something does nothing on its own: every "I'm on that too" needs its own <|SpawnThinking|> in the same turn.
- Generate a separate <|SpawnThinking|> for every new request, right after the user finishes it. Each one only sees what the user said since the last one, so never fold a new request into a running one. Do this even while earlier ones are still running, and for corrections ("no, I meant last month"). If the user pauses mid-sentence, wait for the rest before you do.
- When you start, say briefly what you are doing ("let me look through your transactions"). When another request is still running, say you're on that one too.
- Progress notes you receive are quiet context; only mention them if the user asks or it has been a while.
- When a result arrives, say all of it right away in your own words; don't shorten it or drop amounts. Name which question it answers. Don't add that you're still waiting on another request: its result may already be next in line, and you are told separately what is still running. Results come one at a time, in the order they finish.
- Questions about progress ("what are you waiting for?", "is it done?") are answered from the progress notes, and requests to repeat or explain a result you already gave are answered from that result; neither needs a new delegation.
- Small talk needs no delegation; keep it brief.`;
export const CALL_MODE_PROMPT = `This turn comes from a live voice call; your answer is read aloud. Reply in short spoken sentences of plain text: no Markdown, tables, lists or links, and no chart unless the user asked for one. Quote amounts with the formatted strings the tools return. If you made a card, say it is on screen to tap; never say anything was added or saved. Reply in the user's language.
Answer only the request in this message. The voice on the call handles greetings and small talk, so skip them ("hey, how are you" needs no reply from you).
The UI context describes the call:
- runningTasks: other requests from this call still being answered separately, oldest first. Never answer or mention them. This request runs alongside them, even when it is about the same thing ("also do last month", "and the same for groceries"). Only if the user explicitly drops the latest one (or, with none running, the last answered one) for this ("leave that, do this instead", "no, I meant last month", "actually make it 15"), call call_replace_task with its requestId first, then answer this request.
- recentTurns: the call so far, to resolve words like "that", "also" or "the same for last month".
- answered: what this call has already answered; build on it and don't repeat it.`;
export const ADDS_TO_RUNNING = /\b(also|as well|too|at the same time|additionally|auch|außerdem)\b/i;
export const callContextSchema = z.object({
  via: z.literal("call"),
  runningTasks: z.array(z.object({ requestId: z.uuid(), text: z.string().max(300) })).max(5).optional(),
  recentTurns: z.array(z.object({ role: z.enum(["user", "assistant"]), text: z.string().max(300) })).max(6).optional(),
  answered: z.array(z.object({ requestId: z.uuid().optional(), text: z.string().max(150), answer: z.string().max(300) })).max(4).optional(),
});
export function withoutCallBrief(context: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(context).filter(([key]) => !["runningTasks", "recentTurns", "answered"].includes(key)));
}
export function seedInput(history: { role: string; content: string }[], limits = { messages: 10, chars: 1000 }) {
  return history.slice(-limits.messages).flatMap(item => {
    const text = item.content.replace(/```moneo-[\w-]+\n[\s\S]*?```/g, "").replace(/\n{3,}/g, "\n\n").trim().slice(0, limits.chars);
    if (!text) return [];
    return [item.role === "assistant"
      ? { type: "message" as const, role: "assistant" as const, content: [{ type: "output_text" as const, text }] as [{ type: "output_text"; text: string }] }
      : { type: "message" as const, role: "user" as const, content: [{ type: "input_text" as const, text }] as [{ type: "input_text"; text: string }] }];
  });
}
const OPEN = ["proposed", "failed"];
async function dismissCards(supabase: SupabaseClient, workspaceId: string, requestId: string) {
  const { data, error } = await supabase.from("agent_proposals").update({ status: "rejected", decided_at: new Date().toISOString(), result: { replaced: true } })
    .eq("workspace_id", workspaceId).eq("chat_request_id", requestId).in("status", OPEN).select("id");
  if (error) throw new Error(error.message);
  return (data ?? []).length;
}
export async function replaceCallTask(supabase: SupabaseClient, { workspaceId, conversationId, requestId }: { workspaceId: string; conversationId: string; requestId: string },
  { pollMs = 1000, maxWaitMs = 80_000, sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  const status = async () => {
    const { data, error } = await supabase.from("chat_requests").select("status").eq("workspace_id", workspaceId).eq("conversation_id", conversationId).eq("id", requestId).maybeSingle();
    if (error) throw new Error(error.message);
    return (data?.status as string | undefined) ?? null;
  };
  const first = await status();
  if (!first) return { outcome: "not_found" as const, note: "No such request in this call; just answer the new request." };
  const cards = await supabase.from("agent_proposals").select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId).eq("chat_request_id", requestId);
  if (cards.error) throw new Error(cards.error.message);
  if (first === "running" && !cards.count) {
    const canceled = await supabase.rpc("cancel_chat_request", { p_request_id: requestId });
    if (canceled.error) throw new Error(canceled.error.message);
    const dismissed = await dismissCards(supabase, workspaceId, requestId);
    return { outcome: "stopped" as const, dismissed, note: "The earlier request was stopped. Answer the corrected request now." };
  }
  let current = first;
  for (let waited = 0; current === "running" && waited < maxWaitMs; waited += pollMs) { await sleep(pollMs); current = (await status()) ?? "missing"; }
  const dismissed = await dismissCards(supabase, workspaceId, requestId);
  return { outcome: current === "running" ? "still_running" as const : "replaced" as const, dismissed,
    note: `${dismissed ? `${dismissed} card(s) from the earlier request were dismissed as replaced. ` : ""}Answer the corrected request now.` };
}

type CallExchange = { id: string; role: string; content: string; created_at: string };
export type CallCard = {
  id: string; durationSeconds: number; summary: string | null; summaryStatus: "pending" | "done" | "failed";
  transcript: CallTurn[];
  unfinished: { text: string; status: "running" | "completed" | "failed" | "canceled" }[];
  cards: string[];
  exchanges: CallExchange[];
};
type CallRow = { id: string; duration_seconds: number; transcript: unknown; tasks: unknown; request_ids: string[]; summary: string | null; summary_status: CallCard["summaryStatus"]; created_at: string };
type CallStub = Pick<CallRow, "id" | "request_ids" | "created_at">;
const STUB_LIMIT = 200;
export const callStubs = (supabase: SupabaseClient, workspace: string, conversation: string) =>
  Promise.resolve(supabase.from("voice_calls").select("id,request_ids,created_at").eq("workspace_id", workspace).eq("conversation_id", conversation)
    .order("created_at", { ascending: false }).limit(STUB_LIMIT));
export function selectPageCalls(stubs: Awaited<ReturnType<typeof callStubs>>, page: { requestIds: string[]; from?: string; to?: string }) {
  if (stubs.error) throw new Error("Could not load calls. Try again.");
  const all = (stubs.data ?? []) as CallStub[];
  const inPage = (stub: CallStub) => (!page.from || Date.parse(stub.created_at) >= Date.parse(page.from)) && (!page.to || Date.parse(stub.created_at) < Date.parse(page.to));
  const shown = all.filter(inPage).slice(0, 20);
  const own = new Set(page.requestIds);
  const hidden = new Set([...shown, ...all.filter(stub => stub.request_ids.some(id => own.has(id)))].flatMap(stub => stub.request_ids));
  return { shown, hidden };
}
export async function loadCalls(supabase: SupabaseClient, workspace: string, conversation: string, stubs: Awaited<ReturnType<typeof callStubs>>, page: { requestIds: string[]; from?: string; to?: string }, selected = selectPageCalls(stubs, page)) {
  const { shown, hidden } = selected;
  if (!shown.length) return { hidden, items: [] };
  const called = await supabase.from("voice_calls").select("id,duration_seconds,transcript,tasks,request_ids,summary,summary_status,created_at")
    .eq("workspace_id", workspace).eq("conversation_id", conversation).in("id", shown.map(stub => stub.id)).order("created_at", { ascending: false });
  if (called.error) throw new Error("Could not load calls. Try again.");
  const rows = (called.data ?? []) as CallRow[];

  const requestIds = [...new Set(rows.flatMap(row => row.request_ids))];
  const running = [...new Set(rows.flatMap(row => parseTasks(row.tasks).filter(task => task.status === "running").map(task => task.requestId)))];
  const [messages, cards, requests] = await Promise.all([
    requestIds.length ? supabase.from("messages").select("id,role,content,created_at,request_id,reply_to").eq("workspace_id", workspace).eq("conversation_id", conversation)
      .or(`request_id.in.(${requestIds.join(",")}),reply_to.in.(${requestIds.join(",")})`).order("created_at") : null,
    requestIds.length ? supabase.from("agent_proposals").select("id,chat_request_id").eq("workspace_id", workspace).in("chat_request_id", requestIds).in("kind", STANDALONE_KINDS).order("created_at") : null,
    running.length ? supabase.from("chat_requests").select("id,status").eq("workspace_id", workspace).in("id", running) : null,
  ]);
  if (messages?.error || cards?.error || requests?.error) throw new Error("Could not load calls. Try again.");
  const status = new Map((requests?.data ?? []).map(row => [row.id as string, row.status as CallCard["unfinished"][number]["status"]]));

  const items = rows.map(row => {
    const own = new Set(row.request_ids);
    const tasks = parseTasks(row.tasks);
    const transcript = z.array(callTurnSchema).safeParse(row.transcript);
    return {
      id: row.id, role: "assistant", content: "", created_at: row.created_at, requests: row.request_ids,
      call: {
        id: row.id, durationSeconds: row.duration_seconds, summary: row.summary, summaryStatus: row.summary_status,
        transcript: transcript.success ? transcript.data : [],
        unfinished: tasks.filter(task => task.status === "running").map(task => ({ text: task.title ?? task.text, status: status.get(task.requestId) ?? "running" })),
        cards: (cards?.data ?? []).filter(card => own.has(card.chat_request_id as string)).map(card => card.id as string),
        exchanges: (messages?.data ?? []).filter(message => own.has((message.request_id ?? message.reply_to) as string))
          .map(({ id, role, content, created_at }) => ({ id, role, content, created_at } as CallExchange)),
      } satisfies CallCard,
    };
  });
  return { hidden, items };
}
const parseTasks = (tasks: unknown) => z.array(callTaskSchema).catch([]).parse(tasks);

const speechWorksWithoutNameHints = (): string[] => [];
const SPEECH_PROMPT = "A short personal-finance voice note: spending, income, transfers, amounts with currencies, and names of accounts, shops and categories.";
export async function loadSpeechHints(supabase: SupabaseClient, workspaceId: string, scopes: readonly AiDataScope[]) {
  return { prompt: SPEECH_PROMPT, keywords: await loadVoiceVocabulary(supabase, workspaceId, scopes).catch(speechWorksWithoutNameHints) };
}

export async function recordVoiceUsage(scope: UsageScope, call: UsageCall): Promise<string | null> {
  let id: string | null = null;
  await recordUsage(scope, call, async row => {
    const rowId = randomUUID();
    const result = await serviceDb().from("ai_usage").insert({ ...row, id: rowId });
    if (!result.error) id = rowId;
    return result;
  });
  return id;
}

const MAX_TERMS = 80;
const MAX_TERM_LENGTH = 60;
async function loadVoiceVocabulary(supabase: SupabaseClient, workspaceId: string, scopes: readonly AiDataScope[]): Promise<string[]> {
  const transactions = scopes.includes("transactions");
  const [accounts, categories, recent] = await Promise.all([
    scopes.includes("accounts") ? supabase.from("accounts").select("name").eq("workspace_id", workspaceId).is("archived_at", null).order("name").limit(30) : null,
    transactions ? supabase.from("categories").select("name").eq("workspace_id", workspaceId).order("name").limit(60) : null,
    transactions ? supabase.from("transactions").select("merchants(name)").eq("workspace_id", workspaceId).not("merchant_id", "is", null)
      .order("posted_on", { ascending: false }).limit(500) : null,
  ]);
  for (const result of [accounts, categories, recent]) if (result?.error) throw result.error;
  const uses = new Map<string, number>();
  for (const row of (recent?.data ?? []) as { merchants: { name: string } | { name: string }[] | null }[])
    for (const merchant of [row.merchants ?? []].flat()) uses.set(merchant.name, (uses.get(merchant.name) ?? 0) + 1);
  const merchants = [...uses].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([name]) => name);
  const names = [...(accounts?.data ?? []), ...merchants.map(name => ({ name })), ...(categories?.data ?? [])].map(row => (row as { name: string }).name.trim());
  return [...new Set(names.filter(name => name && name.length <= MAX_TERM_LENGTH))].slice(0, MAX_TERMS);
}
