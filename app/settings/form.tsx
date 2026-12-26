"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore, useActionState, createContext, startTransition, use, useCallback } from "react";
import { ChevronDown, Loader2, Play, Square, ArrowUpRight, Check, Copy } from "lucide-react";
import { CurrencySelect, Drawer } from "@/components/ui/drawer";
import { displayFormat } from "@/lib/display-format";
import { AI_AGENT_KEYS, AI_AGENTS, AI_DATA_SCOPES, deviceTimeZone, VOICES, INSIGHT_TYPES, serialSave } from "@/lib/utils";
import type { WorkspaceSettings } from "@/lib/settings";
import { chip, chipInput, control, outlineButton, ghostButton, primaryButton, fieldLabel, segment, segmentedGroup, amountControl } from "@/components/form-styles";
import { iconButton } from "@/components/ui/page";
import { Group, Row, rowControl, Switch } from "./rows";
import type { AiSource } from "@/lib/ai/chatgpt";
import { connectedDefault, modelOptions, type ModelConnections } from "@/lib/ai/chat-tree";
import { VoiceKey } from "@/components/voice-input";
import { saveAiKey, type AiKeyState } from "@/lib/ai/agent-actions";
import type { AiKeyName } from "@/lib/ai/provider";
import type { ServiceKeyStatus } from "@/lib/service-keys";
import { useDelay } from "@/lib/use-polling";
import { saveSettings, type SaveSettingsState, changeAccess, createToken, revoke, turnOff, turnOn, type PhoneAccessState, resetAllData } from "./actions";
import { SafeForm } from "@/components/app-shell";
import { ACCESS_HINT, ACCESS_LABEL, ACCESS_LEVELS, TOKEN_LIFETIMES, type Access } from "@/lib/mcp/access";
import { saveInsightPreferences, restoreInsights } from "@/app/insights/actions";
import type { InsightPreferences } from "@/lib/finance/insights";
import { formatInputAmount } from "@/lib/finance/format";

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
  const audio = useRef<HTMLAudioElement | null>(null);
  const stop = () => { audio.current?.pause(); audio.current = null; setState("idle"); };
  useEffect(() => () => audio.current?.pause(), []);
  async function play() {
    if (state === "playing") return stop();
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
  return <Row label="Speaks as" htmlFor={selectId} control={<>
    <button type="button" onClick={() => void play()} disabled={state === "loading"} aria-label={state === "playing" ? "Stop sample" : "Play sample"} title={state === "playing" ? "Stop" : "Listen"} className={iconButton}>
      {state === "loading" ? <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden="true" /> : state === "playing" ? <Square className="size-4" aria-hidden="true" /> : <Play className="size-4" aria-hidden="true" />}</button>
    <select id={selectId} name="voice" className={select} value={voice} onChange={event => { stop(); setVoice(event.target.value as typeof voice); onChange(); }}>{VOICES.map(name => <option key={name} value={name}>{name.charAt(0).toUpperCase() + name.slice(1)}</option>)}</select></>}>
    {state === "failed" && <p role="alert" className="text-[13px] text-danger">The sample could not play.</p>}
  </Row>;
}
const neverChanges = () => () => {};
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
      placeholder={connectedDefault("chat", connections, aiSource)} options={modelOptions(connections)} />} />
    <details open={AI_AGENT_KEYS.some(agent => Boolean(settings.ai_models[agent])) || undefined} className="group"><summary className="flex min-h-15 cursor-pointer list-none items-center justify-between text-sm [&::-webkit-details-marker]:hidden">Model per task<ChevronDown className="size-4 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden="true" /></summary>
      <div className="mb-2 border-l border-border pl-4">{AI_AGENT_KEYS.map(agent => <Row key={agent} className="py-1" label={AI_AGENTS[agent].label} htmlFor={`model:${agent}`} control={<ModelPicker onChange={() => changed()} invalid={invalid(`model:${agent}`)} name={`model:${agent}`} initial={settings.ai_models[agent] ?? ""} placeholder="Same" options={modelOptions(connections)} />} />)}</div>
    </details>
    {AI_DATA_SCOPES.map(scope => <Row key={scope} label={`AI reads ${scope}`} detail={scopeDetails[scope]} htmlFor={`scope:${scope}`} control={<Switch id={`scope:${scope}`} name="ai_data_scopes" value={scope} checked={scopes.includes(scope)} onChange={on => setScopes(current => on ? [...current, scope] : current.filter(item => item !== scope))} />} />)}
    <SaveError status={status} />
  </Group></form>;
}
export function VoiceSettings({ settings, ready }: { settings: WorkspaceSettings; ready: boolean }) {
  const { form, changed, status } = useSettingsSection("voice");
  const [adding, setAdding] = useState(false);
  return <form {...form}><Group id="voice" title="Voice" status={<SaveStatus status={status} />}>
    {ready ? <VoicePicker value={settings.voice} onChange={() => changed()} />
      : <Row label="Off" detail="Needs an OpenAI API key" control={<><input type="hidden" name="voice" value={settings.voice} /><button type="button" className={outlineButton} onClick={() => setAdding(true)}>Add key</button></>} />}
    <SaveError status={status} />
  </Group>{adding && <VoiceKey onClose={() => setAdding(false)} />}</form>;
}
export function InsightSwitches({ settings, children }: { settings: WorkspaceSettings; children: React.ReactNode }) {
  const { form, status } = useSettingsSection("insights");
  const [muted, setMuted] = useState<string[]>(settings.muted_insight_types);
  return <Group id="insights" title="Insights" status={<SaveStatus status={status} />}>
    <form {...form} className="divide-y divide-border">
      {muted.map(type => <input key={type} type="hidden" name="muted_insight_types" value={type} />)}
      <fieldset className="flex flex-wrap gap-1.5 py-3.5"><legend className="sr-only">Watch for</legend>{INSIGHT_TYPES.map(type => { const name = insightLabels[type] ?? type.replaceAll("_", " "), on = !muted.includes(type);
        return <label key={type} className={chip(on)}><input type="checkbox" className={chipInput} aria-label={`Show ${name}`} checked={on} onChange={event => { const next = event.target.checked; setMuted(current => next ? current.filter(item => item !== type) : [...current, type]); }} />{name.charAt(0).toUpperCase() + name.slice(1)}</label>; })}</fieldset>
    </form>
    {children}
    <SaveError status={status} />
  </Group>;
}

export function AiKeyForm({ name, label, placeholder, status, link }: { name: AiKeyName; label: string; placeholder: string; status: ServiceKeyStatus; link: string }) {
  const [state, action, pending] = useActionState<AiKeyState, FormData>(saveAiKey, {});
  return <form action={action} className="mt-2 mb-2 flex flex-wrap items-center gap-2">
    <input type="hidden" name="name" value={name} />
    <input name="key" type="password" aria-label={status.source ? `Replace ${label}` : label} autoComplete="off" spellCheck={false} placeholder={placeholder} className={`${control} min-w-40 flex-1`} />
    <button disabled={pending} name="operation" value="save" className={primaryButton}>{pending ? "Checking…" : "Save"}</button>
    {status.source === "app" && <button disabled={pending} name="operation" value="remove" formNoValidate className={ghostButton}
      onClick={event => { if (!window.confirm(`Remove the saved ${label}?`)) event.preventDefault(); }}>Remove</button>}
    <a href={link} target="_blank" rel="noreferrer" className={ghostButton}>Get a key<ArrowUpRight className="size-3.5" aria-hidden="true" /></a>
    {state.error && <p role="alert" className="basis-full text-sm text-danger">{state.error}</p>}
    {state.saved && <p role="status" className="basis-full text-sm text-success">Key works and is saved</p>}
  </form>;
}

type Status = { section: string; state: "saving" | "saved" | "failed"; error?: string; field?: string };
type Autosave = { register: (form: HTMLFormElement | null) => void; changed: (section: string, delayMs: number) => void; flush: () => void; status: Status | null; invalid: (name: string) => object };
const TYPING_DELAY_MS = 700;
const AutosaveContext = createContext<Autosave | null>(null);
const typed = (target: EventTarget) => target instanceof HTMLInputElement && ["text", "time", "number", "search", ""].includes(target.type);
function collect(forms: Set<HTMLFormElement>) {
  const data = new FormData();
  for (const form of forms) for (const [key, value] of new FormData(form)) data.append(key, value);
  return data;
}
function focusField(forms: Set<HTMLFormElement>, name: string) {
  for (const form of forms) {
    const named = form.elements.namedItem(name);
    const field = named instanceof HTMLInputElement && named.type === "hidden" ? named.nextElementSibling : named;
    if (!(field instanceof HTMLElement)) continue;
    field.closest("details")?.setAttribute("open", "");
    field.focus();
    return;
  }
}
export function SettingsAutosave({ children }: { children: React.ReactNode }) {
  const forms = useRef(new Set<HTMLFormElement>());
  const [status, setStatus] = useState<Status | null>(null);
  const [after, cancel] = useDelay();
  const pending = useRef<{ data: FormData; section: string } | null>(null);
  const snapshot = useRef({ data: new FormData(), section: "" });
  const saver = useRef<(() => Promise<void>) | null>(null);
  const request = useCallback(() => (saver.current ??= serialSave(() => snapshot.current, async ({ data, section }) => {
    const result: SaveSettingsState = await saveSettings({}, data).catch(() => ({ error: "Preferences could not be saved. Check that Moneo is running, then try again." }));
    if (pending.current || snapshot.current.data !== data) return;
    startTransition(() => setStatus(result.error ? { section, state: "failed", error: result.error, field: result.field } : { section, state: "saved" }));
  }))(), []);
  useEffect(() => { if (status?.field) focusField(forms.current, status.field); }, [status]);
  const register = useCallback((form: HTMLFormElement | null) => { if (form) forms.current.add(form); }, []);
  const flush = useCallback(() => {
    if (!pending.current) return;
    snapshot.current = pending.current;
    pending.current = null;
    cancel();
    void request();
  }, [cancel, request]);
  useEffect(() => flush, [flush]);
  const changed = useCallback((name: string, delayMs: number) => {
    setStatus({ section: name, state: "saving" });
    pending.current = { data: collect(forms.current), section: name };
    after(() => {
      pending.current = { data: collect(forms.current), section: name };
      flush();
    }, delayMs);
  }, [after, flush]);
  const invalid = useCallback((name: string) => status?.state === "failed" && status.field === name ? { "aria-invalid": true, "aria-describedby": "settings-error" } : {}, [status]);
  return <AutosaveContext value={{ register, changed, flush, status, invalid }}>{children}</AutosaveContext>;
}
function useSettingsSection(section: string) {
  const autosave = use(AutosaveContext);
  if (!autosave) throw new Error("useSettingsSection needs SettingsAutosave");
  const { register, changed, flush, invalid, status } = autosave;
  return {
    form: { ref: register, onChange: (event: React.FormEvent<HTMLFormElement>) => changed(section, typed(event.target) ? TYPING_DELAY_MS : 0), onBlur: (event: React.FocusEvent<HTMLFormElement>) => { if (typed(event.target)) flush(); }, onSubmit: (event: React.FormEvent) => event.preventDefault() },
    changed: (delayMs = 0) => changed(section, delayMs),
    invalid,
    status: status?.section === section ? status : null,
  };
}
function SaveStatus({ status }: { status: Status | null }) {
  if (!status) return null;
  if (status.state === "saving") return <span className="inline-flex items-center gap-1 text-xs font-normal text-muted-foreground"><Loader2 className="size-3 motion-safe:animate-spin" aria-hidden="true" />Saving…</span>;
  if (status.state === "saved") return <span role="status" className="inline-flex items-center gap-1 text-xs font-normal text-success"><Check className="size-3" aria-hidden="true" />Saved</span>;
  return <span className="text-xs font-normal text-danger">Not saved</span>;
}
function SaveError({ status }: { status: Status | null }) {
  return status?.state === "failed" ? <p id="settings-error" role="alert" className="py-3 text-sm text-danger">{status.error}</p> : null;
}

function Copyable({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return <div className="flex min-w-0 items-start gap-2 rounded-lg bg-muted/60 py-1.5 pl-3 pr-1.5">
    <pre aria-label={label} tabIndex={0} className="min-w-0 flex-1 overflow-x-auto py-1.5 font-mono text-xs">{value}</pre>
    <button type="button" aria-label={`Copy ${label}`} title={copied ? "Copied" : "Copy"} className="grid size-8 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
      onClick={async () => { try { await navigator.clipboard.writeText(value); setCopied(true); } catch { setCopied(false); } }}>
      {copied ? <Check className="size-4" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}</button>
    <span role="status" className="sr-only">{copied ? "Copied" : ""}</span>
  </div>;
}
const SETUPS: { label: string; text: (url: string, token?: string) => string }[] = [
  { label: "Claude Code", text: (url, token) => `claude mcp add --transport http moneo ${url}${token ? ` --header "Authorization: Bearer ${token}"` : ""}` },
  { label: "Codex", text: (url, token) => token ? `[mcp_servers.moneo]\nurl = "${url}"\nhttp_headers = { Authorization = "Bearer ${token}" }` : `codex mcp add moneo --url ${url}` },
  { label: "JSON", text: (url, token) => JSON.stringify({ mcpServers: { moneo: { type: "http", url, ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}) } } }, null, 2) },
  { label: "Address", text: url => url },
];
function SetupSnippets({ url, token }: { url: string; token?: string }) {
  const [chosen, setChosen] = useState("Claude Code");
  const setup = SETUPS.find(item => item.label === chosen);
  return <div className="grid min-w-0 gap-2">
    <div role="group" aria-label="Setup for" className={`${segmentedGroup} justify-self-start`}>{SETUPS.map(item => <button key={item.label} type="button" aria-pressed={item.label === chosen} onClick={() => setChosen(item.label)}
      className={segment(item.label === chosen)}>{item.label}</button>)}</div>
    {setup && <Copyable key={setup.label} label={`${setup.label} setup`} value={setup.text(url, token)} />}
  </div>;
}
function TokenForm({ onCreated }: { onCreated: (token: string) => void }) {
  const [state, submit, pending] = useActionState(async (...given: Parameters<typeof createToken>) => {
    const next = await createToken(...given);
    if (next.token) onCreated(next.token);
    return next;
  }, {});
  return <form action={submit} className="grid grid-cols-2 gap-x-3 gap-y-4">
    <label className={`${fieldLabel} col-span-2`}>Name<input name="name" required maxLength={80} autoComplete="off" className={control} /></label>
    <label className={fieldLabel}>Access<select name="access" defaultValue="suggest" className={control}>{ACCESS_LEVELS.map(access => <option key={access} value={access}>{ACCESS_LABEL[access]}</option>)}</select></label>
    <label className={fieldLabel}>Expires<select name="lifetime" defaultValue="90" className={control}>{Object.entries(TOKEN_LIFETIMES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
    {state.error && <p role="alert" className="col-span-2 text-sm text-danger">{state.error}</p>}
    <button disabled={pending} className={`${outlineButton} justify-self-start`}>Create token</button>
  </form>;
}
function ConnectSteps({ url }: { url: string }) {
  const [token, setToken] = useState<string>();
  return <div className="grid grid-cols-1 gap-8">
    <SetupSnippets url={url} token={token} />
    {token ? <div className="grid grid-cols-1 gap-2"><p className="text-sm">Copy your token now. It is not shown again.</p><Copyable label="token" value={token} /></div>
      : <details><summary className="cursor-pointer text-sm text-muted-foreground hover:text-foreground">Your agent can’t open a browser?</summary><div className="mt-4"><TokenForm onCreated={setToken} /></div></details>}
  </div>;
}
export function ConnectAgent({ url }: { url: string }) {
  return <Drawer trigger="Connect" triggerClassName={outlineButton} title="Connect an agent" wide><ConnectSteps url={url} /></Drawer>;
}
export function ConnectionRow({ id, name, access, used }: { id: string; name: string; access: Access; used: string }) {
  const [asking, setAsking] = useState(false);
  return <Row label={name} detail={used} control={<>
    <SafeForm action={changeAccess}>
      <input type="hidden" name="id" value={id} />
      <select key={access} name="access" aria-label={`Access for ${name}`} title={ACCESS_HINT[access]} defaultValue={access} onChange={event => event.currentTarget.form?.requestSubmit()} className={control}>{ACCESS_LEVELS.map(level => <option key={level} value={level}>{ACCESS_LABEL[level]}</option>)}</select>
    </SafeForm>
    <SafeForm action={revoke} className="flex items-center gap-1">
      <input type="hidden" name="id" value={id} />
      {asking ? <><button autoFocus className={`${outlineButton} border-danger/40 text-danger`}>Disconnect {name}</button><button type="button" className={ghostButton} onClick={() => setAsking(false)}>Keep</button></>
        : <button type="button" aria-label={`Disconnect ${name}`} className={ghostButton} onClick={() => setAsking(true)}>Disconnect</button>}
    </SafeForm>
  </>} />;
}

type InsightsStatus = Parameters<typeof SaveStatus>[0]["status"];
export function InsightsForm({ preferences, dismissedCount, locale }: { preferences: InsightPreferences; dismissedCount: number; locale?: string }) {
  const form = useRef<HTMLFormElement>(null);
  const [status, setStatus] = useState<InsightsStatus>(null);
  const [after] = useDelay();
  const saver = useRef<(() => Promise<void>) | null>(null);
  const request = () => (saver.current ??= serialSave(() => form.current ? new FormData(form.current) : null, async data => {
    if (!data) return;
    const result = await saveInsightPreferences({}, data).catch(() => ({ error: "Could not save insight preferences", saved: false }));
    startTransition(() => setStatus(result.error ? { section: "relevance", state: "failed", error: result.error } : { section: "relevance", state: "saved" }));
  }))();
  const changed = (delayMs: number) => { setStatus({ section: "relevance", state: "saving" }); after(() => void request(), delayMs); };
  return <>
    <form ref={form} onSubmit={event => event.preventDefault()} onChange={event => changed(event.target instanceof HTMLInputElement && event.target.type !== "checkbox" ? 700 : 0)} className="divide-y divide-border">
      <Row label="Important only" htmlFor="importantOnly" control={<Switch id="importantOnly" name="importantOnly" defaultChecked={preferences.important_only} />} />
      <Row label="Spending is up by at least" htmlFor="minimumChange" detail="And 20%" control={<><input id="minimumChange" name="minimumChange" defaultValue={formatInputAmount(preferences.minimum_change_minor, preferences.currency_code)} className={`${amountControl} w-24`} required />
        <CurrencySelect name="currency" label="Currency of that amount" defaultValue={preferences.currency_code} locale={locale} className="w-34" onChange={() => changed(0)} /></>} />
      <Row label="Days ahead for payments" htmlFor="upcomingDays" control={<input id="upcomingDays" type="number" name="upcomingDays" min={1} max={30} defaultValue={preferences.upcoming_days} className={`${amountControl} w-20`} required />} />
      <Row label="Show at most" htmlFor="maxItems" control={<input id="maxItems" type="number" name="maxItems" min={1} max={20} defaultValue={preferences.max_items} className={`${amountControl} w-20`} required />} />
    </form>
    {status && <div className="py-2"><SaveStatus status={status} />{status.state === "failed" && <p role="alert" className="text-sm text-danger">{status.error}</p>}</div>}
    {dismissedCount > 0 && <Row label={`${dismissedCount} dismissed`} control={<form action={restoreInsights}><button className={outlineButton}>Bring back</button></form>} />}
  </>;
}

const external = "underline underline-offset-2 hover:text-foreground";
function nextStep(state: PhoneAccessState) {
  if (state.state === "not_installed") return <>Install <a className={external} href="https://tailscale.com/download" target="_blank" rel="noreferrer">Tailscale</a> and sign in. It is free.</>;
  if (state.state === "disconnected") return "Open Tailscale and connect.";
  if (state.state === "signed_out") return state.link ? <a className={external} href={state.link} target="_blank" rel="noreferrer">Sign in to Tailscale</a> : "Open Tailscale and sign in.";
  if (state.state === "needs_approval" && state.link) return <a className={external} href={state.link} target="_blank" rel="noreferrer">Allow secure addresses in Tailscale</a>;
  if (state.state === "busy") return <span role="alert" className="text-warning">Another app uses this Tailscale address. Clear it with <code className="rounded bg-muted px-1">tailscale serve --https=443 off</code></span>;
  return "Private, over Tailscale";
}
export function PhoneAccessCard({ initial, desktop }: { initial: PhoneAccessState; desktop: boolean }) {
  const [state, change, pending] = useActionState<PhoneAccessState>(async previous => {
    try { return await (previous.state === "on" ? turnOff(previous) : turnOn(previous)); }
    catch { return { ...previous, error: "The connection was lost. If you turned this off from your phone, turn it on again from the computer." }; }
  }, initial);
  const on = state.state === "on";
  return <Group id="phone" title="Phone">
    <Row label="Phone and tablet" detail={on ? "On for every device on your Tailscale network" : nextStep(state)} control={<form action={change}><button disabled={pending} className={outlineButton} onClick={event => {
      if (on && !window.confirm("Turn off phone and tablet access?")) event.preventDefault();
    }}>{pending ? "Checking…" : on ? "Turn off" : state.state === "off" ? "Turn on" : "Check again"}</button></form>}>
      {state.state === "on" && <div className="my-4 flex flex-col gap-5 sm:flex-row sm:items-center">
        {/* eslint-disable-next-line @next/next/no-img-element -- generated on the server for this address */}
        <img alt={`Scan code for ${state.url}`} src={`data:image/svg+xml;utf8,${encodeURIComponent(state.qr)}`} className="size-36 shrink-0 rounded-lg border border-border bg-white p-2" />
        <ol className="list-decimal space-y-1.5 pl-5 text-sm marker:text-muted-foreground">
          <li>Sign in to <a className={external} href="https://tailscale.com/download" target="_blank" rel="noreferrer">Tailscale</a> on your phone</li>
          <li>Scan, or open <a className={`break-all ${external}`} href={state.url}>{state.url}</a></li>
          <li>Add to Home Screen</li>
          <li>Keep this computer awake{desktop ? "" : <> with <code className="rounded bg-muted px-1">npm start</code> running</>}</li>
        </ol>
      </div>}
      {state.error && <p role="alert" className="mt-1 text-sm text-danger">{state.error}</p>}
    </Row>
  </Group>;
}

export function ResetData() {
  const [state, action, pending] = useActionState(resetAllData, {});
  const [typed, setTyped] = useState("");
  return <Row label="Start over" control={<Drawer trigger="Reset…" triggerLabel="Reset all data" triggerClassName={`${outlineButton} text-danger`} title="Reset all data">
    <p className="text-sm text-muted-foreground">Deletes every account, transaction, plan, chat and setting. This cannot be undone.</p>
    <form action={action} className="mt-5 grid gap-4">
      <label className={fieldLabel}>Type RESET to confirm<input name="confirmation" value={typed} onChange={event => setTyped(event.target.value)} autoComplete="off" spellCheck={false} className={control} /></label>
      <button disabled={typed !== "RESET" || pending} className="min-h-10 justify-self-start rounded-lg bg-danger px-4 text-sm font-medium text-background disabled:opacity-40">{pending ? "Resetting…" : "Reset all data"}</button>
      {state.error && <p role="alert" className="text-sm text-danger">{state.error}</p>}
    </form>
  </Drawer>} />;
}
