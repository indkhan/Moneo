"use client";

import { useEffect, useRef, useState } from "react";
import { useNow } from "@/lib/use-now";
import { AlertCircle, ArrowUp, Ban, CheckCircle2, Keyboard, Loader2, Mic, MicOff, PhoneOff, X } from "lucide-react";
import { IouCard } from "@/components/iou-card";
import { iconButton } from "@/components/ui/inspector";
import { useVoiceCall } from "@/lib/ai/use-voice-call";
import type { ChatAnswer } from "@/lib/ai/use-chat-request";

type CallState = "connecting" | "listening" | "muted" | "thinking" | "speaking" | "idle";
const BAR_SHAPE = [0.5, 0.8, 1, 0.8, 0.5];
const FRAMES_BETWEEN_BARS = 4;

function CallDisc({ levels, state, small }: { levels: () => { mic: number; moneo: number }; state: CallState; small: boolean }) {
  const disc = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0, moneoSmooth = 0, loudest = 0;
    const heard: number[] = [];
    const tick = () => {
      const { mic, moneo } = levels();
      loudest += (Math.max(mic, moneo) - loudest) * 0.35;
      moneoSmooth += (moneo - moneoSmooth) * 0.15;
      heard.unshift(loudest);
      heard.length = Math.min(heard.length, FRAMES_BETWEEN_BARS * 2 + 1);
      disc.current?.style.setProperty("--moneo", moneoSmooth.toFixed(3));
      BAR_SHAPE.forEach((_, index) => disc.current?.style.setProperty(`--bar-${index}`, (heard[Math.abs(index - 2) * FRAMES_BETWEEN_BARS] ?? 0).toFixed(3)));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [levels]);
  const waiting = state === "connecting" || state === "thinking", quiet = state === "muted" || state === "idle";
  return <div ref={disc} aria-hidden="true" className={`relative grid shrink-0 place-items-center transition-[width,height] duration-300 ${small ? "size-28" : "size-52"}`}>
    <span className="absolute inset-[14%] rounded-full bg-lime" style={{ transform: `scale(calc(${quiet || state === "connecting" ? 0.9 : 1.05} + var(--moneo, 0) * 0.42))` }} />
    <span className={`relative flex size-[72%] items-center justify-center rounded-full transition-colors duration-300 ${small ? "gap-1" : "gap-2"} ${quiet ? "bg-muted text-subtle" : "bg-foreground text-background"}`}>
      {BAR_SHAPE.map((shape, index) => <span key={index} className={`rounded-full bg-current ${small ? "w-1" : "w-2"} ${waiting ? "motion-safe:animate-voice-wave" : ""}`}
        style={waiting ? { height: small ? 6 : 12, animationDelay: `${index * 0.12}s` } : { height: `calc(${small ? 4 : 8}px + ${quiet ? 0 : 1} * var(--bar-${index}, 0) * ${shape * (small ? 34 : 68)}px)` }} />)}
    </span>
  </div>;
}

export function VoiceCall({ conversationId, onAnswer, onEnded, onClose }: { conversationId: string; onAnswer: (question: string, answer: ChatAnswer) => void; onEnded: () => void; onClose: () => void }) {
  return <VoiceCallView call={useVoiceCall(conversationId, onAnswer, onEnded)} onClose={onClose} />;
}

function CallClock() {
  const [startedAt] = useState(() => Date.now());
  const now = useNow(1000);
  const seconds = Math.max(0, Math.floor((now - startedAt) / 1000));
  const hours = Math.floor(seconds / 3600), minutes = Math.floor(seconds / 60) % 60;
  return `${hours ? `${hours}:${String(minutes).padStart(2, "0")}` : minutes}:${String(seconds % 60).padStart(2, "0")}`;
}

export function VoiceCallView({ call, onClose }: { call: ReturnType<typeof useVoiceCall>; onClose: () => void }) {
  const [text, setText] = useState("");
  const [typing, setTyping] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => { body.current?.scrollTo({ top: body.current.scrollHeight }); }, [call.tasks]);
  const live = call.status === "live";
  const open = live || call.status === "connecting";
  const state: CallState = call.status === "connecting" ? "connecting" : !live ? "idle" : call.talking ? "speaking" : call.thinking ? "thinking" : call.muted ? "muted" : "listening";
  const label = { connecting: "Connecting", listening: "Listening", muted: "You’re muted", thinking: "Working on it", speaking: "Moneo is talking", idle: call.status === "ended" ? "Call ended" : "Call dropped" }[state];
  const busy = call.tasks.length > 0 || call.cards.length > 0;
  const round = "grid size-16 shrink-0 place-items-center rounded-full transition-[background-color,transform] active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:opacity-40 lg:size-12";
  const toggle = (on: boolean) => `${round} ${on ? "bg-foreground text-background" : "bg-muted hover:bg-input"}`;
  const icon = "size-6 lg:size-5";

  return <section role="dialog" aria-modal="true" aria-label="Voice call with Moneo" className="fixed inset-0 z-50 flex flex-col bg-background pt-[env(safe-area-inset-top)] lg:static lg:z-auto lg:min-h-0 lg:flex-1">
    <div ref={body} className="mx-auto flex min-h-0 w-full max-w-[640px] flex-1 flex-col overflow-y-auto px-5 sm:px-8">
      <div className={`flex flex-col items-center ${busy ? "pt-8" : "my-auto py-10"}`}>
        <CallDisc levels={call.levels} state={state} small={busy} />
        <p role="status" className={`mt-5 font-display font-semibold tracking-[-0.03em] ${busy ? "text-xl" : "text-[28px] leading-9"}`}>{label}</p>
        <p className="mt-1 h-6 text-sm text-muted-foreground tabular-nums">{live && <CallClock />}</p>
      </div>
      {call.error && <p role="alert" className="mx-auto flex max-w-md items-start gap-2 pb-6 text-sm text-danger"><AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />{call.error}</p>}
      {call.tasks.length > 0 && <ul className="mt-4 divide-y divide-border" aria-label="Tasks">
        {call.tasks.slice(-6).map(task => <li key={task.requestId} className="flex min-h-14 items-center gap-3 py-1.5 text-sm">
          <TaskIcon status={task.status} />
          <span className="min-w-0 flex-1"><span className="block truncate font-medium">{task.title ?? (task.status === "running" ? <><span aria-hidden="true" className="my-1 block h-3 w-40 max-w-full rounded bg-muted motion-safe:animate-pulse" /><span className="sr-only">{task.text}</span></> : task.text)}</span><span className={`block text-xs first-letter:uppercase ${task.status === "failed" ? "text-danger" : "text-muted-foreground"}`}>{task.step}</span></span>
          {(task.status === "running" || call.unsaid.has(task.requestId)) && <button type="button" onClick={() => void call.cancel(task.requestId)} aria-label={`Stop “${task.title ?? task.text}”`} className={iconButton}><X className="size-4" aria-hidden="true" /></button>}
        </li>)}
      </ul>}
      {call.cards.length > 0 && <div aria-label="Cards to review" role="region" className="mt-5">
        {call.cards.map(id => <IouCard key={id} id={id} />)}
      </div>}
      <div className="h-4 shrink-0" />
    </div>
    <footer className="mx-auto flex w-full max-w-[640px] flex-wrap items-center justify-center gap-x-8 gap-y-5 px-5 pt-3 pb-[calc(1.75rem+env(safe-area-inset-bottom))] sm:px-8 lg:flex-nowrap lg:gap-3 lg:pb-8">
      <button type="button" onClick={call.toggleMute} aria-pressed={call.muted} aria-label={call.muted ? "Unmute" : "Mute"} title={call.muted ? "Unmute" : "Mute"} disabled={!live} className={toggle(call.muted)}>{call.muted ? <MicOff className={icon} aria-hidden="true" /> : <Mic className={icon} aria-hidden="true" />}</button>
      {live && <form onSubmit={event => { event.preventDefault(); call.typed(text); setText(""); }} className={`relative max-lg:order-first max-lg:basis-full lg:flex-1 ${typing ? "" : "max-lg:hidden"}`}>
        <input id="call-text" aria-label="Type to Moneo" autoFocus={typing} value={text} onChange={event => setText(event.target.value)} maxLength={4000} placeholder="Or type" autoComplete="off"
          className="h-12 w-full rounded-full border border-input bg-card pr-13 pl-5 text-[15px] transition-colors focus:border-foreground focus:outline-none" />
        <button aria-label="Send" disabled={!text.trim()} className="absolute top-1.5 right-1.5 grid size-9 place-items-center rounded-full bg-primary text-primary-foreground hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:hidden"><ArrowUp className="size-4.5" aria-hidden="true" /></button>
      </form>}
      <button type="button" onClick={() => setTyping(open => !open)} aria-pressed={typing} aria-label="Type a message" disabled={!live} className={`${toggle(typing)} lg:hidden`}><Keyboard className={icon} aria-hidden="true" /></button>
      <button type="button" onClick={onClose} aria-label={open ? "End call" : "Close"} title={open ? "End call" : "Close"} className={`${round} ${open ? "bg-danger text-background hover:bg-danger/90" : "bg-foreground text-background"}`}>{open ? <PhoneOff className={icon} aria-hidden="true" /> : <X className={icon} aria-hidden="true" />}</button>
    </footer>
  </section>;
}

function TaskIcon({ status }: { status: string }) {
  const icon = "size-4 shrink-0";
  if (status === "running") return <Loader2 className={`${icon} text-muted-foreground motion-safe:animate-spin`} aria-label="Running" />;
  if (status === "done") return <CheckCircle2 className={`${icon} text-success`} aria-label="Done" />;
  if (status === "failed") return <AlertCircle className={`${icon} text-danger`} aria-label="Failed" />;
  return <Ban className={`${icon} text-subtle`} aria-label="Stopped" />;
}
