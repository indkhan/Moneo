"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Download, FolderOpen, Loader2, Mic, Square } from "lucide-react";
import { control, ghostButton, outlineButton } from "@/components/form-styles";
import { rowControl } from "./rows";
import { usePolling } from "@/lib/use-polling";
import { LOCAL_SPEECH_MODELS, localModel, modelBytes } from "@/lib/ai/speech/local-models";
import { startModelTrial, type VoiceRecording } from "@/lib/ai/voice-recorder";

type Status = { state: "missing" } | { state: "installed" } | { state: "downloading"; received: number; total: number } | { state: "failed"; error: string; received: number; total: number };
type Overview = { supported: boolean; desktop: boolean; folder: string; models: { id: string; status: Status }[]; custom?: { family: string; dtype: string } | null };
type Trial = { state: "idle" } | { state: "recording"; level: number } | { state: "working" } | { state: "heard"; text: string; seconds: number } | { state: "failed"; error: string };

const CUSTOM = "custom";
const megabytes = (bytes: number) => `${Math.round(bytes / 1e6)} MB`;

async function overview(folder?: string): Promise<Overview> {
  const response = await fetch(`/api/voice/models${folder ? `?folder=${encodeURIComponent(folder)}` : ""}`, { cache: "no-store" });
  if (!response.ok) throw new Error("Model details are unavailable. Reload the page to try again.");
  return response.json();
}

export function SpeechModels({ initial, hidden, onChange }: { initial: string | null; hidden: boolean; onChange: () => void }) {
  const [info, setInfo] = useState<Overview | null>(null);
  const [loadError, setLoadError] = useState("");
  const [selected, setSelected] = useState(initial && localModel(initial) ? initial : initial ? CUSTOM : "");
  const [customPath, setCustomPath] = useState(initial && !localModel(initial) ? initial : "");
  const [custom, setCustom] = useState<Overview["custom"]>(undefined);
  const [trial, setTrial] = useState<Trial>({ state: "idle" });
  const recording = useRef<VoiceRecording | null>(null);
  const value = selected === CUSTOM ? customPath.trim() : selected;

  const refresh = useCallback(() => overview().then(next => { setInfo(next); setLoadError(""); }, (cause: Error) => setLoadError(cause.message)), []);
  const opened = useRef(false);
  useEffect(() => {
    if (hidden || opened.current) return;
    opened.current = true;
    void refresh();
    if (customPath) overview(customPath).then(next => setCustom(next.custom ?? null), () => setCustom(null));
  }, [hidden, customPath, refresh]);
  const downloading = info?.models.some(model => model.status.state === "downloading");
  usePolling(refresh, 1000, !!downloading);
  useEffect(() => () => recording.current?.cancel(), []);

  const checkFolder = (folder: string) => {
    setCustom(undefined);
    if (folder.trim()) overview(folder.trim()).then(next => setCustom(next.custom ?? null), () => setCustom(null));
  };
  const choose = (next: string) => { setSelected(next); setTrial({ state: "idle" }); onChange(); };
  const download = async (id: string) => {
    await fetch("/api/voice/models", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model: id }) });
    await refresh();
  };
  const pickFolder = async () => {
    const response = await fetch("/api/voice/models/folder", { method: "POST" });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) return setLoadError(typeof body?.error === "string" ? body.error : "The folder picker could not open.");
    if (typeof body.folder === "string") { setCustomPath(body.folder); choose(CUSTOM); checkFolder(body.folder); }
  };
  const tryIt = async () => {
    if (trial.state === "recording") {
      const current = recording.current;
      recording.current = null;
      setTrial({ state: "working" });
      const started = performance.now();
      try {
        const text = await current!.stop();
        setTrial({ state: "heard", text, seconds: Math.round((performance.now() - started) / 100) / 10 });
      } catch (cause) { setTrial({ state: "failed", error: cause instanceof Error ? cause.message : "That did not work. Try again." }); }
      return;
    }
    try {
      setTrial({ state: "recording", level: 0 });
      recording.current = await startModelTrial(value, level => setTrial(current => current.state === "recording" ? { state: "recording", level } : current));
    } catch (cause) { setTrial({ state: "failed", error: cause instanceof Error ? cause.message : "Could not start the microphone." }); }
  };

  const status = (id: string) => info?.models.find(model => model.id === id)?.status ?? { state: "missing" as const };
  const ready = selected === CUSTOM ? Boolean(custom) : status(selected).state === "installed";

  return <div hidden={hidden} className="divide-y divide-border">
    <input type="hidden" name="speech_local_model" value={value} />
    {info && !info.supported && <p role="status" className="py-3 text-[13px] text-warning">This computer cannot run speech models yet, so OpenAI is used.</p>}
    <fieldset className="border-l border-border pl-4"><legend className="sr-only">Model</legend>
      {LOCAL_SPEECH_MODELS.map(model => {
        const current = status(model.id);
        return <div key={model.id} className="flex min-h-13 flex-wrap items-center gap-3 text-sm">
          <label className="flex min-w-0 flex-1 items-center gap-3"><input type="radio" className="size-4 accent-foreground" name="speech_local_model_choice" checked={selected === model.id} onChange={() => choose(model.id)} />
            <span className="min-w-0">{model.name}<span className="ml-2 text-[13px] text-muted-foreground">{megabytes(modelBytes(model))} · {model.languages} · {model.speed}</span></span></label>
          {current.state === "installed" ? <Check className="size-4 text-success" aria-label="Downloaded" />
            : current.state === "downloading" ? <span className="flex items-center gap-2 text-[13px] text-muted-foreground" role="status"><progress className="h-1.5 w-24 accent-foreground" max={current.total} value={current.received} aria-label={`${model.name} download`} />{Math.floor(current.received / current.total * 100)}%</span>
            : <span className="flex flex-wrap items-center gap-2">{current.state === "failed" && <span role="alert" className="text-[13px] text-danger">{current.error}</span>}
              <button type="button" className={ghostButton} disabled={!info?.supported} onClick={() => void download(model.id)}><Download className="size-4" aria-hidden="true" />{current.state === "failed" ? "Retry" : "Download"}</button></span>}
        </div>;
      })}
      <div className="flex min-h-13 flex-wrap items-center gap-3 text-sm">
        <label className="flex min-w-0 flex-1 items-center gap-3" title="A folder with a Whisper or Moonshine model in ONNX format"><input type="radio" className="size-4 accent-foreground" name="speech_local_model_choice" checked={selected === CUSTOM} onChange={() => choose(CUSTOM)} />
          <span className="min-w-0">Your own<span className="ml-2 break-all text-[13px] text-muted-foreground">{info?.desktop && customPath ? customPath : "Whisper or Moonshine, ONNX"}</span></span></label>
        {info?.desktop ? <button type="button" className={ghostButton} onClick={() => void pickFolder()}><FolderOpen className="size-4" aria-hidden="true" />Choose folder</button>
          : <input className={`${control} ${rowControl}`} aria-label="Model folder path" placeholder="/path/to/model" value={customPath} spellCheck={false} autoComplete="off" maxLength={1000}
            onChange={event => { setCustomPath(event.target.value); if (selected !== CUSTOM) setSelected(CUSTOM); onChange(); }} onBlur={event => checkFolder(event.target.value)} />}
        {selected === CUSTOM && customPath && custom !== undefined && <p className={`basis-full pb-2 text-[13px] ${custom ? "text-success" : "text-danger"}`} role="status">{custom ? `Found a ${custom.family === "moonshine" ? "Moonshine" : "Whisper"} model (${custom.dtype})` : "No Whisper or Moonshine model in this folder"}</p>}
      </div>
      {loadError && <p role="alert" className="pb-2 text-[13px] text-danger">{loadError}</p>}
    </fieldset>
    <div className="flex min-h-15 flex-wrap items-center justify-between gap-3 text-sm">
      <span className="min-w-0">{trial.state === "heard" ? <span role="status">{trial.text ? `“${trial.text}”` : "Heard nothing"}<span className="ml-2 text-muted-foreground">{trial.seconds} s</span></span> : trial.state === "failed" ? <span role="alert" className="text-danger">{trial.error}</span>
        : trial.state === "recording" ? <span className="flex items-center gap-2 text-muted-foreground" role="status">Say something<span className="h-1.5 w-16 overflow-hidden rounded-full bg-muted"><span className="block h-full bg-foreground" style={{ width: `${Math.round(trial.level * 100)}%` }} /></span></span> : <span title={info ? `Saved in ${info.folder}` : undefined}>Test it</span>}</span>
      <button type="button" className={outlineButton} disabled={!ready || !info?.supported || trial.state === "working"} onClick={() => void tryIt()}>
        {trial.state === "recording" ? <><Square className="size-4" aria-hidden="true" />Stop</> : trial.state === "working" ? <><Loader2 className="size-4 animate-spin" aria-hidden="true" />Listening…</> : <><Mic className="size-4" aria-hidden="true" />Try</>}</button>
    </div>
  </div>;
}
