"use client";

import { useEffect, useRef, useActionState } from "react";
import { useNow } from "@/lib/use-polling";
import { ArrowUp, Check, Mic, X, ArrowUpRight } from "lucide-react";
import { useAiAccess, refreshAiAccess } from "@/lib/ai/use-ai-access";
import { useVoiceInput } from "@/lib/ai/use-voice-input";
import { control, ghostButton, primaryButton } from "./form-styles";
import { iconButton } from "@/components/ui/page";
import { saveAiKey, type AiKeyState } from "@/lib/ai/agent-actions";
import { VOICE_NEEDS_OPENAI_KEY } from "@/lib/ai/chat-tree";

const clock = (ms: number) => { const seconds = Math.floor(ms / 1000); return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`; };
export function VoiceInput({ onSend, onDone, disabled = false, compact = false }: {
  onSend: (text: string) => void; onDone: (text: string) => void; disabled?: boolean; compact?: boolean;
}) {
  const voice = useVoiceInput((action, text) => action === "send" ? onSend(text) : onDone(text));
  const { status, start } = voice;
  const mic = useRef<HTMLButtonElement>(null);
  const done = useRef<HTMLButtonElement>(null);
  const words = useRef<HTMLParagraphElement>(null);
  const wasActive = useRef(false);
  const now = useNow(1000, status === "recording");
  const access = useAiAccess();
  useEffect(() => {
    if (status === "recording") done.current?.focus();
    if (status === "idle" && wasActive.current && (!document.activeElement || document.activeElement === document.body)) mic.current?.focus();
    wasActive.current = status !== "idle";
  }, [status]);
  useEffect(() => { words.current?.scrollTo({ top: words.current.scrollHeight }); }, [voice.text]);

  const active = status !== "idle";
  const icon = compact ? "size-8" : "size-9";
  const action = "inline-flex size-9 items-center justify-center rounded-xl text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:opacity-40";
  const label = status === "starting" ? "Starting the microphone…" : status === "finishing" ? "Finishing…" : "Listening…";
  if (!access?.voice) return null;
  return <>
    <button ref={mic} type="button" onClick={() => void start()} onContextMenu={event => event.preventDefault()} disabled={disabled || active}
      aria-label="Talk: record a voice message" title="Talk" className={`flex shrink-0 touch-manipulation items-center justify-center rounded-lg text-muted-foreground transition-colors select-none hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand disabled:opacity-40 ${icon}`}>
      <Mic className="size-4" aria-hidden="true" /></button>
    {voice.error && !active && <p role="alert" className="absolute bottom-full left-0 mb-2 flex max-w-full items-center gap-2 rounded-lg border border-danger/30 bg-danger-soft py-1 pr-1 pl-3 text-xs text-danger shadow-sm">
      {voice.error}<button type="button" onClick={voice.cancel} aria-label="Dismiss" className="grid size-7 place-items-center rounded-md hover:bg-danger/10"><X className="size-3.5" aria-hidden="true" /></button></p>}
    {active && <div role="group" aria-label="Voice message" onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); voice.cancel(); } }}
      className="absolute inset-0 z-10 flex min-h-28 flex-col gap-2 rounded-2xl border border-foreground bg-card p-2.5">
      <p ref={words} aria-live="polite" className={`min-h-0 flex-1 overflow-y-auto px-1 whitespace-pre-wrap ${compact ? "text-sm" : "text-[15px]"} ${voice.text ? "" : "text-muted-foreground"}`}>{voice.text || label}</p>
      <div className="flex items-center gap-2">
        <VoiceBars level={voice.level} live={status === "recording"} />
        <span className="text-xs text-muted-foreground tabular-nums"><span className="sr-only">Recording </span>{status === "recording" && clock(Math.max(0, now - voice.startedAt))}</span>
        <span className="ml-auto" />
        <button type="button" onClick={() => { voice.cancel(); mic.current?.focus(); }} aria-label="Cancel and discard recording" title="Cancel" className={`${action} text-muted-foreground hover:bg-muted hover:text-foreground`}><X className="size-4" aria-hidden="true" /></button>
        <button ref={done} type="button" onClick={() => void voice.done()} disabled={status !== "recording"} aria-label="Done: put the words in the box to edit" title="Edit before sending" className={`${action} border border-input hover:bg-muted`}><Check className="size-4" aria-hidden="true" /></button>
        <button type="button" onClick={() => void voice.send()} disabled={status !== "recording"} aria-label="Send now" title="Send" className={`${action} bg-primary text-primary-foreground hover:opacity-90`}><ArrowUp className="size-4" aria-hidden="true" /></button>
      </div>
    </div>}
  </>;
}

export function ModelPicker({ agent, value, onChange, problem = "", name, title }: { agent: "chat" | "artifacts"; value: string; onChange: (model: string) => void; problem?: string; name?: string; title: string }) {
  const access = useAiAccess();
  if (!access?.models.length && !value) return null;
  const fallback = agent === "artifacts" ? access?.artifactModel : access?.chatModel;
  const options = [...new Set([...access?.models ?? [], ...value ? [value] : []])];
  return <label className="flex min-w-0 items-center" title={problem || title}>
    <span className="sr-only">{agent === "artifacts" ? "Model for this page" : "Model for this chat"}</span>
    <select name={name} value={value} onChange={event => onChange(event.target.value)} aria-invalid={!!problem || undefined}
      className={`h-8 max-w-40 min-w-0 truncate rounded-lg bg-transparent px-1.5 text-xs hover:bg-muted hover:text-foreground focus-visible:bg-muted focus-visible:text-foreground focus:outline-none sm:max-w-56 ${problem ? "text-danger" : "text-muted-foreground"}`}>
      <option value="">{fallback ? `Default · ${fallback}` : "Default model"}</option>
      {options.map(option => <option key={option} value={option}>{option}</option>)}
    </select>
    {problem && <span role="alert" className="sr-only">{problem}</span>}
  </label>;
}

const SHAPE = [0.35, 0.6, 0.85, 1, 0.85, 0.6, 0.35];
function VoiceBars({ level, live }: { level: number; live: boolean }) {
  return <span aria-hidden="true" className="flex h-6 items-center gap-[3px] pl-1.5">{SHAPE.map((scale, index) =>
    <span key={index} className={`w-[3px] rounded-full transition-[height] duration-100 ${live ? "bg-foreground" : "bg-subtle"}`} style={{ height: `${4 + Math.round(level * scale * 18)}px` }} />)}</span>;
}

export function VoiceKey({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null), key = useRef<HTMLInputElement>(null);
  const [state, save, pending] = useActionState<AiKeyState, FormData>(async (previous, form) => {
    const result = await saveAiKey(previous, form);
    if (!result.saved) return result;
    try { await refreshAiAccess(); } catch { return { error: "The key is saved. Reload the page to start talking." }; }
    return result;
  }, {});
  useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal(); key.current?.focus(); }, []);
  useEffect(() => { if (state.saved) dialog.current?.close(); }, [state.saved]);
  return <dialog ref={dialog} aria-label="Add an OpenAI API key" onClose={onClose} onClick={event => { if (event.target === dialog.current) dialog.current?.close(); }}
    className="m-auto w-[calc(100%-2rem)] max-w-sm rounded-2xl border border-border bg-background p-0 text-foreground backdrop:bg-black/25">
    <form action={save} className="p-6">
      <div className="flex items-start justify-between gap-3"><h2 className="text-lg font-semibold tracking-[-0.02em]">Talk to Moneo</h2>
        <button type="button" aria-label="Close" onClick={() => dialog.current?.close()} className={`${iconButton} -mt-1 -mr-2`}><X className="size-4.5" aria-hidden="true" /></button></div>
      <p className="mt-1 text-sm text-muted-foreground">{VOICE_NEEDS_OPENAI_KEY}</p>
      <input type="hidden" name="name" value="openai_api_key" />
      <input ref={key} name="key" type="password" required aria-label="OpenAI API key" autoComplete="off" spellCheck={false} placeholder="sk-…" className={`${control} mt-5 w-full`} />
      {state.error && <p role="alert" className="mt-2 text-sm text-danger">{state.error}</p>}
      <div className="mt-4 flex items-center justify-between"><a href="https://platform.openai.com/api-keys" target="_blank" rel="noreferrer" className={`${ghostButton} -ml-3`}>Get a key<ArrowUpRight className="size-3.5" aria-hidden="true" /></a>
        <button disabled={pending} className={primaryButton}>{pending ? "Checking…" : "Save"}</button></div>
    </form>
  </dialog>;
}

export const withSpoken = (typed: string, spoken: string) => [typed.trim(), spoken].filter(Boolean).join(" ");
