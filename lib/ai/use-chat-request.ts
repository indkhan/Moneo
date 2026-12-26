"use client";

import { useRef, useState, useCallback, useMemo, useEffect } from "react";
import type { FollowUp } from "./conversation-history";
import { type ChatAttachment, picksTo, visiblePath, type ChatNode, type ChatPicks, MAX_ATTACHMENTS, MAX_ATTACHMENT_BYTES, MAX_ATTACHMENT_LABEL } from "./chat-tree";
import { CUSTOMIZE_TOOL, CUSTOMIZED_EVENT } from "@/lib/customize/layout";

export type ChatAnswer = { answer: string; conversationId: string; toolsUsed?: string[]; followUps?: FollowUp[]; model?: string; requestId?: string; regenerates?: string; parent?: string | null };
export type ChatStreamEvent =
  | { type: "started" }
  | { type: "tool"; id?: string; name: string; state: "running" | "done" | "failed"; input?: unknown; output?: string }
  | { type: "plan"; steps: string[] }
  | { type: "steered"; steers: { id: string; content: string }[] }
  | { type: "delta"; text: string }
  | { type: "title"; title: string }
  | ({ type: "answer" } & ChatAnswer)
  | { type: "result"; status: number; body: unknown };
export async function readResponse(response: Response, onEvent: (event: ChatStreamEvent) => void): Promise<{ ok: boolean; status: number; body: { error?: string } & Partial<ChatAnswer> }> {
  if (!response.headers.get("content-type")?.includes("application/x-ndjson") || !response.body) return { ok: response.ok, status: response.status, body: await response.json() };
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    buffer += value ?? "";
    const lines = buffer.split("\n");
    buffer = done ? "" : lines.pop()!;
    for (const line of lines.filter(Boolean)) {
      const event = JSON.parse(line) as ChatStreamEvent;
      if (event.type === "result") return { ok: event.status < 400, status: event.status, body: event.body as { error?: string } };
      onEvent(event);
      if (event.type === "tool" && event.name === CUSTOMIZE_TOOL && event.state === "done") window.dispatchEvent(new Event(CUSTOMIZED_EVENT));
    }
    if (done) throw new Error("The answer stream ended early; reload to see whether it was saved");
  }
}
export function useChatRequest() {
  const active = useRef<{ requestId: string; controller: AbortController } | null>(null);
  const [status, setStatus] = useState<"idle" | "running" | "completed" | "failed" | "canceled">("idle");
  const [error, setError] = useState("");
  const [conversationId, setConversationId] = useState<string | null>(null);

  async function send(payload: { conversationId: string; message: string; regenerates?: string; parent?: string; edits?: string; model?: string; context?: Record<string, unknown>; attachments?: ChatAttachment[] }, onEvent?: (event: ChatStreamEvent) => void, onProblem?: (problem: string) => void) {
    if (active.current) return null;
    const run = { requestId: crypto.randomUUID(), controller: new AbortController() };
    active.current = run;
    setConversationId(payload.conversationId);
    setStatus("running");
    setError("");
    try {
      const response = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/x-ndjson, application/json" },
        signal: run.controller.signal, body: JSON.stringify({ ...payload, requestId: run.requestId }) });
      const result = await readResponse(response, event => { if (active.current === run) onEvent?.(event); });
      if (active.current !== run) return null;
      if (!result.ok) throw new Error(result.body.error ?? "Could not answer");
      setStatus("completed");
      return { ...result.body, requestId: run.requestId, ...(payload.regenerates && { regenerates: payload.regenerates }) } as ChatAnswer & { requestId: string };
    } catch (cause) {
      if (active.current === run) { const problem = cause instanceof Error ? cause.message : "Could not answer"; setStatus("failed"); setError(problem); onProblem?.(problem); }
      return null;
    } finally { if (active.current === run) active.current = null; }
  }

  async function cancel() {
    const run = active.current;
    if (!run) return;
    try {
      let response: Response | undefined;
      for (let attempt = 0; attempt < 10; attempt++) {
        response = await fetch("/api/chat", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ requestId: run.requestId }) });
        if (response.status !== 404) break;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      const result = await response!.json();
      if (!response!.ok) throw new Error(result.error ?? "Could not cancel; try again");
      if (result.status === "canceled" && active.current === run) {
        active.current = null;
        run.controller.abort();
        setStatus("canceled");
      }
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not cancel; try again"); }
  }

  const requestId = () => active.current?.requestId ?? null;
  return { send, cancel, requestId, status, error, busy: status === "running", conversationId };
}

export function useChatPath(requests: ChatNode[], shownEnd: string | null = null) {
  const [picks, setPicks] = useState<ChatPicks>(() => picksTo(requests, shownEnd));
  const path = useMemo(() => visiblePath(requests, picks), [requests, picks]);
  const pick = useCallback((key: string, id: string) => setPicks(current => ({ ...current, [key]: id })), []);
  return { path, end: path.at(-1)?.answer ?? null, pick };
}

export type QueuedMessage = { id: string; conversationId: string; message: string; steering?: boolean };
export function requeueAfterRun(queue: QueuedMessage[], failed: QueuedMessage | null): QueuedMessage[] {
  const untaken = queue.filter(item => item.steering).map(item => ({ ...item, steering: false }));
  const back = [...failed ? [failed] : [], ...untaken];
  return [...back, ...queue.filter(item => !item.steering)];
}
export function nextQueued(queue: QueuedMessage[], conversationId: string) {
  return queue.find(item => item.conversationId === conversationId && !item.steering) ?? null;
}
export function useChatQueue(chat: ReturnType<typeof useChatRequest>, conversationId: string, start: (message: string) => boolean) {
  const [queue, setQueue] = useState<QueuedMessage[]>([]);
  const consumed = useRef(new Set<string>());
  const sending = useRef<QueuedMessage | null>(null);
  const running = useRef(false);

  useEffect(() => {
    if (chat.busy) { running.current = true; return; }
    if (running.current) {
      running.current = false;
      const failed = chat.status === "failed" ? sending.current : null;
      sending.current = null;
      if (failed || queue.some(item => item.steering)) { setQueue(current => requeueAfterRun(current, failed)); return; }
    }
    if (chat.status !== "completed") return;
    const next = nextQueued(queue, conversationId);
    if (!next || !start(next.message)) return;
    sending.current = next;
    setQueue(current => current.filter(item => item.id !== next.id));
  }, [chat.busy, chat.status, queue, conversationId, start]);

  function enqueue(message: string) { setQueue(current => [...current, { id: crypto.randomUUID(), conversationId, message: message.trim() }]); }
  function remove(id: string) { setQueue(current => current.filter(item => item.id !== id)); }

  async function steer(item: QueuedMessage) {
    const requestId = chat.requestId();
    if (!requestId || item.steering || chat.conversationId !== item.conversationId) return;
    setQueue(current => current.map(entry => entry.id === item.id ? { ...entry, steering: true } : entry));
    let accepted = false;
    try {
      const response = await fetch("/api/chat/steer", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ steerId: item.id, requestId, message: item.message }) });
      accepted = response.ok && (await response.json().catch(() => ({}))).accepted === true;
    } catch { accepted = false; }
    if (!accepted && !consumed.current.has(item.id)) setQueue(current => current.map(entry => entry.id === item.id ? { ...entry, steering: false } : entry));
  }

  function withSteers(event: ChatStreamEvent): ChatStreamEvent {
    if (event.type !== "steered") return event;
    const ids = new Set(event.steers.map(steer => steer.id));
    for (const id of ids) consumed.current.add(id);
    setQueue(current => current.filter(item => !ids.has(item.id)));
    return event;
  }

  return { queue: queue.filter(item => item.conversationId === conversationId), enqueue, remove, steer, withSteers, canSteer: chat.busy && chat.conversationId === conversationId };
}

type Item = { id: string; name: string; preview?: string; file?: ChatAttachment; error?: string };
async function shrink(file: File): Promise<Blob> {
  if (!file.type.startsWith("image/") || file.type === "image/gif") return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("Could not read photo")), "image/jpeg", 0.85));
  } catch { return file; }
}
export function useChatAttachments() {
  const [items, setItems] = useState<Item[]>([]);
  const update = (id: string, patch: Partial<Item>) => setItems(current => current.map(item => item.id === id ? { ...item, ...patch } : item));

  function add(files: FileList | File[]) {
    const picked = [...files].slice(0, Math.max(0, MAX_ATTACHMENTS - items.length));
    for (const file of picked) {
      const id = crypto.randomUUID();
      setItems(current => [...current, { id, name: file.name, preview: file.type.startsWith("image/") ? URL.createObjectURL(file) : undefined }]);
      void (async () => {
        try {
          const blob = await shrink(file);
          if (blob.size > MAX_ATTACHMENT_BYTES) throw new Error(`Files must be under ${MAX_ATTACHMENT_LABEL}`);
          const form = new FormData();
          form.set("file", blob, blob === file ? file.name : file.name.replace(/\.\w+$/, "") + ".jpg");
          const response = await fetch("/api/chat/attachments", { method: "POST", body: form });
          const body = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(body.error ?? "Upload failed");
          update(id, { file: { ...body, name: file.name.slice(0, 200) || body.name } });
        } catch (cause) { update(id, { error: cause instanceof Error ? cause.message : "Upload failed" }); }
      })();
    }
  }
  function remove(id: string) {
    setItems(current => { const item = current.find(entry => entry.id === id); if (item?.preview) URL.revokeObjectURL(item.preview); return current.filter(entry => entry.id !== id); });
  }
  const ready = items.flatMap(item => item.file ? [item.file] : []);
  function clear() { for (const item of items) if (item.preview) URL.revokeObjectURL(item.preview); setItems([]); }
  function restore(files: ChatAttachment[]) { setItems(current => current.length ? current : files.map(file => ({ id: crypto.randomUUID(), name: file.name, file }))); }
  return { items, add, remove, clear, restore, ready, uploading: items.some(item => !item.file && !item.error), full: items.length >= MAX_ATTACHMENTS };
}
export type ChatAttachments = ReturnType<typeof useChatAttachments>;

export const SELECTION_IDLE_SECONDS = 30 * 60;
export function selectConversation(key: string, id: string, notify = true) {
  document.cookie = `${key}=${encodeURIComponent(id)}; Path=/; Max-Age=${SELECTION_IDLE_SECONDS}; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
  if (notify) window.dispatchEvent(new Event("moneo-conversation-change"));
}
export function ConversationSelection({ selectionKey, id }: { selectionKey: string; id: string }) {
  useEffect(() => { selectConversation(selectionKey, id); }, [selectionKey, id]);
  return null;
}
