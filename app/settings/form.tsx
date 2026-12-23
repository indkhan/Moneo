"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { ChevronDown, Loader2, Play, Square } from "lucide-react";
import { CurrencySelect } from "@/components/currency-select";
import { displayFormat } from "@/lib/display-format";
import { AI_AGENT_KEYS, AI_AGENTS, AI_DATA_SCOPES, deviceTimeZone, SPEECH_ENGINES, VOICES } from "@/lib/workspace-settings-options";
import type { WorkspaceSettings } from "@/lib/settings";
import { INSIGHT_TYPES } from "@/lib/insight-types";
import { SPEECH_ENGINE_LABELS } from "@/lib/ai/speech/engine";
import { chip, chipInput, control } from "@/components/form-styles";
import { iconButton } from "@/components/ui/inspector";
import { Group, Row, rowControl, Switch } from "./rows";
import { SaveError, SaveStatus, useSettingsSection } from "./autosave";
import { SpeechModels } from "./speech-models";
import { SpeechOpenRouter } from "./speech-openrouter";
import type { AiSource } from "@/lib/ai/chatgpt";
import { useAiAccess } from "@/lib/ai/use-ai-access";
import { connectedDefault, modelOptions, type ModelConnections } from "@/lib/ai/model-options";
import { VoiceKeyToast } from "@/components/voice-key-toast";

const select = `${control} ${rowControl}`;
const scopeDetails = { accounts: "Names and balances", transactions: "Payments, categories and trades", planning: "Goals, limits and forecasts", imports: "Column names and up to eight rows" };

const LOCALES = [["en-GB", "English (United Kingdom)"], ["en-US", "English (United States)"], ["en-IE", "English (Ireland)"], ["de-DE", "German (Germany)"], ["de-AT", "German (Austria)"], ["de-CH", "German (Switzerland)"],
  ["fr-FR", "French (France)"], ["es-ES", "Spanish (Spain)"], ["it-IT", "Italian (Italy)"], ["nl-NL", "Dutch (Netherlands)"], ["pt-PT", "Portuguese (Portugal)"], ["pl-PL", "Polish (Poland)"], ["sv-SE", "Swedish (Sweden)"], ["tr-TR", "Turkish (Turkey)"], ["ur-PK", "Urdu (Pakistan)"]];
const insightLabels: Partial<Record<(typeof INSIGHT_TYPES)[number], string>> = { asset_debt: "asset changes", upcoming_obligations: "upcoming payments", budget_pressure: "limits", data_quality: "missing data" };

function ModelPicker({ name, initial, placeholder, options, invalid, onChange }: { name: string; initial: string; placeholder: string; options: string[]; invalid: object; onChange: () => void }) {
  const [value, setValue] = useState(initial);
  const id = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const shown = options.includes(value) ? options : options.filter(model => model.toLowerCase().includes(value.toLowerCase().trim()));
  const choose = (model: string) => { setValue(model); onChange(); setOpen(false); setActive(-1); };
  return <div className={`relative ${rowControl}`} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
    <div className="relative">
      <input id={name} role="combobox" aria-expanded={open} aria-controls={id} aria-autocomplete="list"
        aria-activedescendant={open && active >= 0 ? `${id}-${active}` : undefined}
        className={`${control} w-full pr-9`} {...invalid} name={name} value={value} placeholder={placeholder}
        maxLength={200} autoComplete="off" spellCheck={false}
        onFocus={() => setOpen(true)}
        onChange={event => { setValue(event.target.value); setOpen(true); setActive(-1); }}
        onKeyDown={event => {
          if (event.key === "Escape") { event.preventDefault(); setOpen(false); }
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault(); setOpen(true);
            setActive(index => Math.max(0, Math.min(shown.length - 1, index + (event.key === "ArrowDown" ? 1 : -1))));
          }
          if (event.key === "Enter" && open && shown[active]) { event.preventDefault(); choose(shown[active]); }
        }} />
      <button type="button" aria-label={`Show suggestions for ${name}`} aria-expanded={open} aria-controls={id}
        className="absolute inset-y-0 right-0 flex w-9 items-center justify-center rounded-r-lg text-muted-foreground hover:text-foreground"
        onClick={() => { setOpen(!open); setActive(-1); }}><ChevronDown className="size-4" aria-hidden="true" /></button>
    </div>
    {open && <ul id={id} role="listbox" aria-label="Model suggestions" className="absolute z-20 mt-1 max-h-56 w-full overflow-auto rounded-lg border border-border bg-card p-1 text-sm shadow-lg">
      {shown.map((model, index) => <li key={model} id={`${id}-${index}`} role="option" aria-selected={active === index}
        className={`cursor-pointer break-all rounded-md px-3 py-2 hover:bg-muted ${active === index ? "bg-muted" : ""}`}
        onMouseDown={event => { event.preventDefault(); choose(model); }}>{model}</li>)}
      {!shown.length && <li className="px-3 py-2 text-muted-foreground">Uses what you typed</li>}
    </ul>}
  </div>;
}

function VoicePicker({ value, onChange }: { value: WorkspaceSettings["voice"]; onChange: () => void }) {
  const selectId = useId();
  const [voice, setVoice] = useState(value);
  const [state, setState] = useState<"idle" | "loading" | "playing" | "failed">("idle");
  const [needsKey, setNeedsKey] = useState(false);
  const audio = useRef<HTMLAudioElement | null>(null);
  const access = useAiAccess();
  const stop = () => { audio.current?.pause(); audio.current = null; setState("idle"); };
  useEffect(() => () => audio.current?.pause(), []);
  async function play() {
    if (state === "playing") return stop();
    if (access?.voice === false) return setNeedsKey(true);
    audio.current?.pause();
    setState("loading");
    try {
      const clip = new Audio(`/api/voice/sample?${new URLSearchParams({ voice })}`);
      audio.current = clip;
      clip.onended = () => setState("idle");
      await clip.play();
      setState("playing");
    } catch { setState("failed"); }
  }
  return <Row label="Call voice" htmlFor={selectId} control={<>
    <button type="button" onClick={() => void play()} disabled={state === "loading"} aria-label={state === "playing" ? "Stop sample" : "Play sample"} title={state === "playing" ? "Stop" : "Listen"} className={iconButton}>
      {state === "loading" ? <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden="true" /> : state === "playing" ? <Square className="size-4" aria-hidden="true" /> : <Play className="size-4" aria-hidden="true" />}</button>
    <select id={selectId} name="voice" className={select} value={voice} onChange={event => { stop(); setVoice(event.target.value as typeof voice); onChange(); }}>{VOICES.map(name => <option key={name} value={name}>{name.charAt(0).toUpperCase() + name.slice(1)}</option>)}</select></>}>
    {needsKey && <VoiceKeyToast onDismiss={() => setNeedsKey(false)} />}
    {state === "failed" && <p role="alert" className="text-[13px] text-danger">The sample could not play.</p>}
  </Row>;
}

const neverChanges = () => () => {};
const engineDetails: Record<(typeof SPEECH_ENGINES)[number], string> = { openai: "Sent to OpenAI", local: "Never leaves this computer", openrouter: "Sent to OpenRouter" };

export function GeneralSettings({ settings, currency, timeZones, updateChecks }: { updateChecks: boolean; settings: WorkspaceSettings; currency: string; timeZones: string[] }) {
  const { form, changed, invalid, status } = useSettingsSection("general");
  const [zone, setZone] = useState(settings.timezone);
  const deviceZone = useSyncExternalStore(neverChanges, deviceTimeZone, () => null);
  const [locale, setLocale] = useState(settings.locale);
  const [shownCurrency, setShownCurrency] = useState(currency);
  const zones = timeZones.includes(settings.timezone) ? timeZones : [settings.timezone, ...timeZones];
  const locales = LOCALES.some(([code]) => code === settings.locale) ? LOCALES : [[settings.locale, settings.locale], ...LOCALES];
  const example = displayFormat(locale);
  return <form {...form}><Group id="general" title="General" status={<SaveStatus status={status} />}>
    <Row label="Appearance" htmlFor="theme" control={<select id="theme" className={select} name="theme" defaultValue={settings.theme}><option value="system">Match device</option><option value="light">Light</option><option value="dark">Dark</option></select>} />
    <Row label="Currency" control={<CurrencySelect name="display_currency" label="Display currency" defaultValue={currency} locale={settings.locale} className={rowControl} onChange={code => { setShownCurrency(code); changed(); }} />} />
    <Row label="Format" htmlFor="locale" detail={`${example.date("2026-01-31")} · ${example.money(123456, shownCurrency)}`} control={<select id="locale" className={select} name="locale" defaultValue={settings.locale} onChange={event => setLocale(event.target.value)} {...invalid("locale")}>{locales.map(([code, name]) => <option key={code} value={code}>{name}</option>)}</select>} />
    <Row label="Time zone" htmlFor="timezone" detail={deviceZone && deviceZone !== zone && zones.includes(deviceZone) && <button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={() => { setZone(deviceZone); changed(); }}>Use {deviceZone.replaceAll("_", " ")}</button>}
      control={<select id="timezone" className={select} name="timezone" value={zone} onChange={event => setZone(event.target.value)} {...invalid("timezone")}>{zones.map(name => <option key={name} value={name}>{name.replaceAll("_", " ")}</option>)}</select>} />
    <Row label="Check for updates" htmlFor="update_checks" control={<><Switch id="update_checks" name="update_checks" value="1" defaultChecked={updateChecks} /><input type="hidden" name="update_checks" value="0" /></>} />
    <SaveError status={status} />
  </Group></form>;
}

export function AiModelSettings({ settings, aiSource, connections }: { settings: WorkspaceSettings; aiSource: AiSource; connections: ModelConnections }) {
  const { form, changed, invalid, status } = useSettingsSection("ai");
  const [scopes, setScopes] = useState<string[]>(settings.ai_data_scopes);
  return <form {...form}><Group id="ai" title="Models and access" status={<SaveStatus status={status} />}>
    <Row label="Model" htmlFor="model:default" control={<ModelPicker onChange={() => changed()} invalid={invalid("model:default")} name="model:default" initial={settings.ai_models.default ?? ""}
      placeholder={connectedDefault("chat", connections, aiSource === "claude")} options={modelOptions(connections)} />} />
    <details open={AI_AGENT_KEYS.some(agent => Boolean(settings.ai_models[agent])) || undefined} className="group"><summary className="flex min-h-15 cursor-pointer list-none items-center justify-between text-sm [&::-webkit-details-marker]:hidden">Model per task<ChevronDown className="size-4 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden="true" /></summary>
      <div className="mb-2 border-l border-border pl-4">{AI_AGENT_KEYS.map(agent => <Row key={agent} className="py-1" label={AI_AGENTS[agent].label} htmlFor={`model:${agent}`} control={<ModelPicker onChange={() => changed()} invalid={invalid(`model:${agent}`)} name={`model:${agent}`} initial={settings.ai_models[agent] ?? ""} placeholder="Same" options={modelOptions(connections)} />} />)}</div>
    </details>
    {AI_DATA_SCOPES.map(scope => <Row key={scope} label={`AI reads ${scope}`} detail={scopeDetails[scope]} htmlFor={`scope:${scope}`} control={<Switch id={`scope:${scope}`} name="ai_data_scopes" value={scope} checked={scopes.includes(scope)} onChange={on => setScopes(current => on ? [...current, scope] : current.filter(item => item !== scope))} />} />)}
    <SaveError status={status} />
  </Group></form>;
}

export function VoiceSettings({ settings, connections }: { settings: WorkspaceSettings; connections: ModelConnections }) {
  const { form, changed, status } = useSettingsSection("voice");
  const [speechEngine, setSpeechEngine] = useState(settings.speech_engine);
  return <form {...form}><Group id="voice" title="Voice" status={<SaveStatus status={status} />}>
    <VoicePicker value={settings.voice} onChange={() => changed()} />
    <Row label="Dictation" htmlFor="speech_engine" detail={engineDetails[speechEngine]} control={<select id="speech_engine" name="speech_engine" className={select} value={speechEngine} onChange={event => setSpeechEngine(event.target.value as typeof speechEngine)}>{SPEECH_ENGINES.map(engine => {
      const locked = engine === "openrouter" && !connections.openrouter && engine !== settings.speech_engine;
      return <option key={engine} value={engine} disabled={locked}>{SPEECH_ENGINE_LABELS[engine]}{locked ? " (needs a key)" : ""}</option>;
    })}</select>} />
    <SpeechOpenRouter initial={settings.speech_openrouter_model} hidden={speechEngine !== "openrouter"} onChange={() => changed()} />
    <SpeechModels initial={settings.speech_local_model} hidden={speechEngine !== "local"} onChange={() => changed()} />
    <SaveError status={status} />
  </Group></form>;
}

export function InsightSwitches({ settings, children }: { settings: WorkspaceSettings; children: React.ReactNode }) {
  const { form, invalid, status } = useSettingsSection("insights");
  const [muted, setMuted] = useState<string[]>(settings.muted_insight_types);
  return <Group id="insights" title="Insights" status={<SaveStatus status={status} />}>
    <form {...form} className="divide-y divide-border">
      {muted.map(type => <input key={type} type="hidden" name="muted_insight_types" value={type} />)}
      <fieldset className="flex flex-wrap gap-1.5 py-3.5"><legend className="sr-only">Watch for</legend>{INSIGHT_TYPES.map(type => { const name = insightLabels[type] ?? type.replaceAll("_", " "), on = !muted.includes(type);
        return <label key={type} className={chip(on)}><input type="checkbox" className={chipInput} aria-label={`Show ${name}`} checked={on} onChange={event => { const next = event.target.checked; setMuted(current => next ? current.filter(item => item !== type) : [...current, type]); }} />{name.charAt(0).toUpperCase() + name.slice(1)}</label>; })}</fieldset>
      <Row label="Summary" htmlFor="summary_cadence" control={<><input className={`${control} w-28`} type="time" name="summary_time" aria-label="Summary time" defaultValue={settings.summary_time} required {...invalid("summary_time")} />
        <select id="summary_cadence" className={`${control} w-30`} name="summary_cadence" defaultValue={settings.summary_cadence}><option value="none">Off</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option></select></>} />
    </form>
    {children}
    <SaveError status={status} />
  </Group>;
}
