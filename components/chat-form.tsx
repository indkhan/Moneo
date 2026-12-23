"use client";

import { useEffect, useRef, useState } from "react";
import { ChartNoAxesColumn, LayoutDashboard, Paintbrush, PencilLine, ScanSearch, Telescope } from "lucide-react";
import { selectConversation } from "@/lib/ai/selected-conversation";
import { useChatRequest, type ChatAnswer, type ChatStreamEvent } from "@/lib/ai/use-chat-request";
import { useChatQueue } from "@/lib/ai/use-chat-queue";
import { useChatAttachments } from "@/lib/ai/use-chat-attachments";
import { ATTACHMENT_ONLY_MESSAGE, type ChatAttachment } from "@/lib/ai/chat-attachments";
import { ChatComposer, withSpoken } from "@/components/chat-composer";
import { VOICE_CONTEXT } from "@/lib/ai/voice-context";
import { ChatQueue } from "@/components/chat-queue";
import { DRAFT_EVENT } from "@/components/chat-messages";
import { RESEND_EVENT, type Resend } from "@/components/message-actions";
import { ModelPicker } from "@/components/model-picker";

const draftIsNotKeptWhenStorageIsBlocked = () => undefined;
const suggestions = [
  { icon: ScanSearch, prompt: "What changed in my spending last month?" },
  { icon: Telescope, prompt: "Can I afford a €600 trip next month?" },
  { icon: PencilLine, prompt: "Put my last payment in Groceries" },
  { icon: ChartNoAxesColumn, prompt: "Chart my spending by category this year" },
  { icon: Paintbrush, prompt: "Make Moneo warmer, with a serif font" },
  { icon: LayoutDashboard, prompt: "Put upcoming bills at the top of Today" },
];

export type ChatFormEvents = {
  onStart?: (conversationId: string, question: string, attachments: ChatAttachment[], spoken: boolean, after?: string | null) => void;
  onEvent?: (conversationId: string, event: ChatStreamEvent) => void;
  onDone?: (conversationId: string, question: string, result: (ChatAnswer & { requestId: string }) | null, attachments: ChatAttachment[]) => void;
};

function ModelSelect({ conversationId, agent, saved, persisted, value, onChange }: { conversationId: string; agent: "chat" | "artifacts"; saved: boolean; persisted: boolean; value: string; onChange: (model: string) => void }) {
  const [problem, setProblem] = useState("");
  async function choose(next: string) {
    onChange(next); setProblem("");
    if (!persisted) return;
    const response = await fetch(`/api/conversations/${conversationId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model: next || null }) }).catch(() => null);
    if (!response?.ok) setProblem("Could not save the model for this chat. Try again.");
  }
  return <ModelPicker agent={agent} value={value} onChange={next => void choose(next)} problem={problem} title={saved ? "Model for this chat" : "Model for this chat; the default comes from Settings"} />;
}

export function ChatForm({ conversationId, selectionKey, empty = false, tools, placeholder = "Ask anything", autoSend, parent, model, persisted = false, agent = "chat", onStart, onEvent, onDone }: { conversationId: string; selectionKey: string; isNewConversation?: boolean; empty?: boolean; tools?: React.ReactNode; placeholder?: string; autoSend?: string; parent?: string | null; model?: string | null; persisted?: boolean; agent?: "chat" | "artifacts" } & ChatFormEvents) {
  const [message, setMessage] = useState("");
  const [chosen, setChosen] = useState(model ?? "");
  const draftKey = `moneo-chat-draft:${conversationId}`;
  const draftLoaded = useRef(false);
  useEffect(() => {
    try {
      if (draftLoaded.current) { if (message) sessionStorage.setItem(draftKey, message); else sessionStorage.removeItem(draftKey); return; }
      draftLoaded.current = true;
      const saved = sessionStorage.getItem(draftKey);
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (saved) setMessage(current => current || saved);
    } catch { draftIsNotKeptWhenStorageIsBlocked(); }
  }, [message, draftKey]);
  const chat = useChatRequest();
  const files = useChatAttachments();
  const { send, cancel, busy, error, status } = chat;
  useEffect(() => {
    const draft = (event: Event) => { const detail = (event as CustomEvent<{ prompt?: string; compact: boolean }>).detail; if (!detail.compact && detail.prompt) { setMessage(detail.prompt); document.getElementById("question")?.focus(); } };
    window.addEventListener(DRAFT_EVENT, draft);
    return () => window.removeEventListener(DRAFT_EVENT, draft);
  }, []);

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!message.trim() && !files.ready.length) return;
    if (busy) { if (files.items.length) return; enqueue(message); setMessage(""); return; }
    void sendMessage(message, false, files.ready);
  }

  function sendSpoken(text: string) {
    const typed = withSpoken(message, text);
    if (files.uploading || files.items.some(item => item.error) || (busy && files.items.length)) { setMessage(typed); document.getElementById("question")?.focus(); return; }
    if (busy) { enqueue(typed); setMessage(""); return; }
    void sendMessage(typed, false, files.ready, true);
  }

  async function sendMessage(typed: string, queued = false, attachments: ChatAttachment[] = [], spoken = false, branch?: Resend) {
    if (busy) return;
    const message = typed.trim() || ATTACHMENT_ONLY_MESSAGE;
    const requestModel = branch?.model ?? chosen;
    onStart?.(conversationId, message, attachments, spoken, branch?.after);
    if (!queued) { setMessage(""); files.clear(); }
    const result = await send({ conversationId, message, ...(branch?.regenerates && { regenerates: branch.regenerates }), ...(branch?.edits && { edits: branch.edits }),
      ...(!branch && !queued && parent && { parent }), ...(requestModel && { model: requestModel }),
      ...(spoken && { context: VOICE_CONTEXT }), ...(attachments.length && { attachments }) }, streamed => onEvent?.(conversationId, withSteers(streamed)));
    if (result) {
      selectConversation(selectionKey, conversationId);
    } else if (!queued) { setMessage(current => current || typed); files.restore(attachments); }
    onDone?.(conversationId, message, result, attachments);
  }

  function startQueued(next: string) {
    if (busy) return false;
    void sendMessage(next, true);
    return true;
  }
  const { queue, enqueue, remove, steer, withSteers, canSteer } = useChatQueue(chat, conversationId, startQueued);

  const autoSent = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!autoSend) { autoSent.current = undefined; return; }
    if (autoSent.current === autoSend) return;
    autoSent.current = autoSend;
    void sendMessage(autoSend);
  });
  useEffect(() => {
    const resend = (event: Event) => { const detail = (event as CustomEvent<Resend>).detail; void sendMessage(detail.message, true, detail.attachments, detail.spoken, detail); };
    window.addEventListener(RESEND_EVENT, resend);
    return () => window.removeEventListener(RESEND_EVENT, resend);
  });

  const composer = <><ChatQueue items={queue} canSteer={canSteer} onSteer={item => void steer(item)} onRemove={remove} /><ChatComposer id="question" label="Ask about your finances" value={message} onChange={setMessage} onSubmit={submit} onStop={() => void cancel()} busy={busy} placeholder={placeholder} busyText="" attachments={files} voice={{ onSend: sendSpoken }}
    tools={<>{tools}<ModelSelect conversationId={conversationId} agent={agent} saved={!!model} persisted={persisted} value={chosen} onChange={setChosen} /></>} /></>;
  const notices = <>{error && <p role="alert" className="mt-2 px-3 text-sm text-danger">{error}</p>}
    {status === "canceled" && <p role="status" className="mt-2 px-3 text-sm text-muted-foreground">Stopped</p>}</>;

  if (empty) return <div className="flex flex-1 flex-col justify-center pb-[12vh] max-lg:pb-0 max-lg:pt-6">
    <h2 className="text-balance px-1 text-3xl font-semibold tracking-[-0.035em] max-lg:mt-auto max-lg:text-2xl">Ask about your money</h2>
    <div className="sticky bottom-0 z-10 mt-5 bg-background max-lg:order-last max-lg:mt-6 max-lg:pb-[calc(0.5rem+env(safe-area-inset-bottom))] max-lg:pt-2">{composer}{notices}</div>
    <ul className="mt-4 grid gap-x-3 max-lg:mb-auto sm:grid-cols-2">{suggestions.map(({ icon: Icon, prompt }) => <li key={prompt}><button type="button" onClick={() => { setMessage(prompt); document.getElementById("question")?.focus(); }} className="flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13.5px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground lg:min-h-9"><Icon className="size-4 shrink-0" aria-hidden="true" />{prompt}</button></li>)}</ul>
  </div>;

  return <div className="sticky bottom-0 mt-auto bg-gradient-to-t from-background from-70% to-transparent pb-5 pt-6 max-lg:pb-[calc(0.5rem+env(safe-area-inset-bottom))]">{composer}{notices}</div>;
}
