import { useEffect, useState } from "react";

type VoiceUsage = { kind: "tokens"; id: string; input: number; output: number; cached: number }
  | { kind: "audio"; id: string; seconds: number };
function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" ? value as Record<string, unknown> : undefined;
}
function count(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}
function reportUsageFailure(error: unknown) {
  console.warn("Voice usage could not be saved", error);
}
export function voiceUsageReporter(id: unknown) {
  const seen = new Set<string>();
  let input = 0, output = 0, cached = 0, audioSeconds = 0;
  const send = (body: VoiceUsage) => {
    void fetch("/api/voice/usage", {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), keepalive: true,
    }).then(response => {
      if (!response.ok) reportUsageFailure(response.status);
    }, reportUsageFailure);
  };
  return (value: unknown) => {
    if (typeof id !== "string") return;
    const event = record(value);
    const response = event?.type === "response.done" ? record(event.response) : undefined;
    const usage = record(response?.usage ?? event?.usage);
    if (!usage) return;
    const seconds = usage.seconds;
    const validSeconds = typeof seconds === "number" && Number.isFinite(seconds) && seconds >= 0;
    if (event?.type === "session.usage.updated" || event?.type === "session.closed") {
      if (validSeconds && seconds >= audioSeconds) {
        audioSeconds = seconds;
        send({ kind: "audio", id, seconds: audioSeconds });
      }
      return;
    }
    const key = event?.type === "conversation.item.input_audio_transcription.completed" ? event.item_id : response?.id;
    if (typeof key !== "string" || !key || seen.has(key)) return;
    if (usage.type === "duration" && validSeconds) {
      seen.add(key);
      audioSeconds += seconds;
      send({ kind: "audio", id, seconds: audioSeconds });
      return;
    }
    const nextInput = count(usage.input_tokens), nextOutput = count(usage.output_tokens);
    if (nextInput === null || nextOutput === null) return;
    seen.add(key);
    input += nextInput;
    output += nextOutput;
    cached += count(record(usage.input_token_details)?.cached_tokens) ?? 0;
    send({ kind: "tokens", id, input, output, cached });
  };
}

const VOICE_MAX_SECONDS = 120;
type VoiceStatus = "idle" | "starting" | "recording" | "finishing";
export type VoiceAction = "send" | "done";
export type VoiceState = { status: VoiceStatus; text: string; level: number; error: string; startedAt: number };
const IDLE_VOICE: VoiceState = { status: "idle", text: "", level: 0, error: "", startedAt: 0 };
export function createVoiceInput({ record, onFinish, onChange, maxSeconds = VOICE_MAX_SECONDS, now = Date.now }: {
  record: (handlers: VoiceHandlers) => Promise<VoiceRecording>; onFinish: (action: VoiceAction, text: string) => void;
  onChange: (state: VoiceState) => void; maxSeconds?: number; now?: () => number;
}) {
  let state = IDLE_VOICE, recording: VoiceRecording | null = null, run = 0, limit: ReturnType<typeof setTimeout> | undefined, finished = onFinish;
  const set = (patch: Partial<VoiceState>) => { state = { ...state, ...patch }; onChange(state); };
  const reset = (patch: Partial<VoiceState> = {}) => { run++; clearTimeout(limit); recording = null; set({ ...IDLE_VOICE, ...patch }); };

  async function start() {
    if (state.status !== "idle") return;
    const current = ++run;
    set({ ...IDLE_VOICE, status: "starting" });
    const live = <T>(handler: (value: T) => void) => (value: T) => { if (current === run) handler(value); };
    try {
      const next = await record({ onText: live<string>(text => set({ text })), onLevel: live<number>(level => set({ level })), onError: live(fail) });
      if (current !== run) return next.cancel();
      recording = next;
      set({ status: "recording", startedAt: now() });
      limit = setTimeout(() => void finish("done"), maxSeconds * 1000);
    } catch (error) { if (current === run) fail(error); }
  }

  async function finish(action: VoiceAction) {
    if (state.status !== "recording" || !recording) return;
    const current = run, active = recording;
    clearTimeout(limit);
    set({ status: "finishing", level: 0 });
    let heard: string;
    try { heard = (await active.stop()).trim() || state.text.trim(); } catch (error) { if (current === run) fail(error); return; }
    if (current !== run) return;
    reset(heard ? {} : { error: "Didn't catch that. Try again." });
    if (heard) finished(action, heard);
  }

  function cancel() {
    recording?.cancel();
    if (state.status !== "idle" || state.error) reset();
  }

  function fail(error: unknown) {
    const heard = state.text.trim();
    recording?.cancel();
    reset({ error: error instanceof Error ? error.message : "Voice input failed. Try again." });
    if (heard) finished("done", heard);
  }

  return { start, send: () => finish("send"), done: () => finish("done"), cancel, get state() { return state; },
    setOnFinish: (handler: typeof onFinish) => { finished = handler; } };
}
export function useVoiceInput(onFinish: (action: VoiceAction, text: string) => void, record = startVoiceRecording) {
  const [state, setState] = useState(IDLE_VOICE);
  const [voice] = useState(() => createVoiceInput({ record, onFinish, onChange: setState }));
  useEffect(() => voice.setOnFinish(onFinish));
  useEffect(() => () => voice.cancel(), [voice]);
  return { ...state, start: voice.start, send: voice.send, done: voice.done, cancel: voice.cancel };
}

export type VoiceRecording = { stop: () => Promise<string>; cancel: () => void };
export type VoiceHandlers = { onText: (text: string) => void; onLevel: (level: number) => void; onError: (error: Error) => void };
type Microphone = { audio: AudioContext; stream: MediaStream; release: () => void };
type Session = { token: string; url: string; usageId: unknown };
const RATE = 24000;
const notRunningIsReportedBelow = () => undefined;
type RealtimeEvent = { type: string; item_id?: string; delta?: string; transcript?: string; error?: { message?: string }; usage?: unknown };
const str = (value: unknown) => typeof value === "string" ? value : undefined;
function realtimeEvent(data: unknown): RealtimeEvent | null {
  try {
    const event = JSON.parse(String(data));
    if (typeof event?.type !== "string") return null;
    return { type: event.type, item_id: str(event.item_id), delta: str(event.delta), transcript: str(event.transcript), usage: event.usage, error: { message: str(event.error?.message) } };
  } catch { return null; }
}
function pcm16(samples: Float32Array, sampleRate: number) {
  const length = Math.round(samples.length * RATE / sampleRate);
  const pcm = new Int16Array(length);
  for (let index = 0; index < length; index++) {
    const position = index * sampleRate / RATE, before = Math.floor(position);
    const value = samples[before] + ((samples[Math.min(before + 1, samples.length - 1)] ?? 0) - samples[before]) * (position - before);
    pcm[index] = Math.max(-1, Math.min(1, value)) * 0x7fff;
  }
  return pcm;
}
export function pcm16Base64(samples: Float32Array, sampleRate: number) {
  const bytes = new Uint8Array(pcm16(samples, sampleRate).buffer);
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
}
export function level(samples: Float32Array) {
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return Math.min(1, Math.sqrt(sum / (samples.length || 1)) * 4);
}
function micError(cause: unknown) {
  const name = cause instanceof DOMException ? cause.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") return new Error("Microphone access is blocked. Allow it in your browser settings to talk to Moneo.");
  if (name === "NotFoundError" || name === "OverconstrainedError") return new Error("No microphone found.");
  if (name === "NotReadableError") return new Error("The microphone is in use by another app.");
  return new Error("Could not start the microphone.");
}
async function openMicrophone(): Promise<Microphone> {
  const audio = new AudioContext();
  const microphone = navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
  const resumed = audio.resume().catch(notRunningIsReportedBelow);
  let stream: MediaStream;
  try { stream = await microphone; } catch (cause) { void audio.close(); throw micError(cause); }
  const release = () => { stream.getTracks().forEach(track => track.stop()); if (audio.state !== "closed") void audio.close(); };
  try {
    await Promise.race([resumed, new Promise(resolve => setTimeout(resolve, 1000))]);
    if (audio.state !== "running") throw new Error("Tap the mic to start recording.");
  } catch (cause) { release(); throw cause; }
  return { audio, stream, release };
}
export async function startVoiceRecording(handlers: VoiceHandlers): Promise<VoiceRecording> {
  if (typeof window === "undefined" || !navigator.mediaDevices?.getUserMedia || !window.AudioContext || !window.WebSocket)
    throw new Error("Voice input isn't supported in this browser.");
  const microphone = await openMicrophone();
  let session: Session;
  try { session = await openSession(); } catch (cause) { microphone.release(); throw cause; }
  return transcribe(microphone, Promise.resolve(new WebSocket(session.url, ["realtime", `openai-insecure-api-key.${session.token}`])), handlers, voiceUsageReporter(session.usageId));
}
async function openSession(): Promise<Session> {
  const response = await fetch("/api/voice/session", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !str(body?.token) || !str(body?.url)) throw new Error(typeof body?.error === "string" ? body.error : "Voice input is unavailable. Try again.");
  return { token: body.token, url: body.url, usageId: body.usageId };
}
function transcribe({ audio, stream, release }: Microphone, connecting: Promise<WebSocket>, { onText, onLevel, onError }: VoiceHandlers, reportUsage: (event: unknown) => void): VoiceRecording {
  const items = new Map<string, string>();
  const text = () => [...items.values()].join(" ").replace(/\s+/g, " ").trim();
  const waiting: string[] = [];
  let socket: WebSocket | null = null, sent = 0, ended = false, settle: ((text: string) => void) | null = null;
  const append = (chunk: string) => {
    const message = JSON.stringify({ type: "input_audio_buffer.append", audio: chunk });
    if (socket?.readyState === WebSocket.OPEN) { socket.send(message); sent++; } else waiting.push(message);
  };
  const flush = () => { const queued = waiting.splice(0); queued.forEach(message => socket?.send(message)); sent += queued.length; };
  const commit = () => { flush(); socket?.send(JSON.stringify({ type: "input_audio_buffer.commit" })); };
  connecting.then(opened => {
    if (ended && !settle) { opened.close(); return; }
    socket = opened;
    listen(opened);
  }, cause => { if (settle) settle(text()); else fail(cause instanceof Error ? cause : new Error("Voice input is unavailable. Try again.")); });

  const listen = (socket: WebSocket) => {
    socket.onopen = () => settle ? commit() : flush();
    socket.onmessage = event => {
      const parsed = realtimeEvent(event.data);
      if (!parsed) return;
      const { type, item_id: id = "", delta, transcript, error } = parsed;
      if (type === "conversation.item.input_audio_transcription.delta") { items.set(id, (items.get(id) ?? "") + (delta ?? "")); onText(text()); }
      else if (type === "conversation.item.input_audio_transcription.completed") { reportUsage(parsed); items.set(id, transcript ?? items.get(id) ?? ""); onText(text()); settle?.(text()); }
      else if (type === "error") { if (settle) settle(text()); else fail(new Error(error?.message ?? "Voice transcription failed.")); }
    };
    socket.onerror = () => { if (settle) settle(text()); else fail(new Error("Lost the connection to voice transcription.")); };
    socket.onclose = () => { if (settle) settle(text()); else fail(new Error("Lost the connection to voice transcription.")); };
  };

  const source = audio.createMediaStreamSource(stream);
  const processor = audio.createScriptProcessor(4096, 1, 1);
  const mute = audio.createGain();
  mute.gain.value = 0;
  processor.onaudioprocess = event => {
    if (ended) return;
    const samples = event.inputBuffer.getChannelData(0);
    onLevel(level(samples));
    append(pcm16Base64(samples, audio.sampleRate));
  };
  source.connect(processor); processor.connect(mute); mute.connect(audio.destination);

  function end() {
    ended = true;
    processor.onaudioprocess = null;
    if (socket) {
      socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
      if (socket.readyState === WebSocket.CONNECTING || socket.readyState === WebSocket.OPEN) socket.close();
    }
    release();
  }
  function fail(error: Error) { if (ended) return; end(); onError(error); }
  return {
    cancel: () => { if (!ended) end(); },
    stop: () => new Promise<string>(resolve => {
      if (ended) return resolve(text());
      ended = true;
      stream.getTracks().forEach(track => track.stop());
      let done = false;
      settle = heard => { if (done) return; done = true; clearTimeout(timer); end(); resolve(heard); };
      const timer = setTimeout(() => settle?.(text()), 5000);
      if (socket?.readyState === WebSocket.OPEN && (sent || waiting.length)) commit();
      else if (socket ? socket.readyState !== WebSocket.CONNECTING : !waiting.length) settle(text());
    }),
  };
}
