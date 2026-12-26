"use client";

import { Ellipsis, RefreshCw, ArrowUpRight, Check, Copy, KeyRound, ChevronRight, Search } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { usePolling } from "@/lib/use-polling";
import { ghostButton, outlineButton, primaryButton, control, fieldLabel, quietLink, textarea } from "./form-styles";
import { ConfirmButton, Drawer } from "@/components/ui/drawer";
import { iconButton, listRow } from "@/components/ui/page";
import { displayFormat } from "@/lib/display-format";
import { cn, SCALABLE_RESULTS, syncProblems } from "@/lib/utils";

type SyncImport = { id: string; status: string; total_rows: number; new_rows: number; matched_rows: number; review_rows: number; rejected_rows: number };
type Connection = {
  id: string; aspsp_name: string; aspsp_country: string; status: "active" | "expired" | "error";
  valid_until: string | null; last_synced_at: string | null; sync_started_at: string | null; last_error: string | null;
  accounts: { provider_account_uid: string; account_name: string; account_id: string | null; asks_account_id: string | null; currency_code: string; last_booked_on: string | null }[];
  problem: string | null; next_sync_at: string | null;
  sync: { running: boolean; imports: SyncImport[] };
};
const day = 86_400_000;
const REQUEST_GRACE_MS = 60_000;
export function consentState(connection: Pick<Connection, "status" | "valid_until">, now = Date.now()): "expired" | "expiring" | null {
  if (connection.status === "expired" || (connection.valid_until && Date.parse(connection.valid_until) <= now)) return "expired";
  if (connection.valid_until && Date.parse(connection.valid_until) - now < 7 * day) return "expiring";
  return null;
}
export function canSync(connection: Pick<Connection, "status" | "valid_until">, running: boolean, now = Date.now()) {
  return connection.status === "active" && !running && consentState(connection, now) !== "expired";
}
type StepState = "done" | "active" | "pending";
const processedRows = (item: SyncImport) => item.new_rows + item.matched_rows + item.review_rows + item.rejected_rows;
export function syncSteps(connection: Pick<Connection, "aspsp_name" | "sync">) {
  const imports = connection.sync.imports;
  const total = imports.reduce((sum, item) => sum + item.total_rows, 0);
  const processed = imports.reduce((sum, item) => sum + Math.min(processedRows(item), item.total_rows), 0);
  const importing = imports.some(item => item.status === "queued" || item.status === "running");
  const fetched = imports.length > 0;
  const state = (done: boolean, active: boolean): StepState => done ? "done" : active ? "active" : "pending";
  return {
    total, processed, importing,
    steps: [
      { label: fetched ? `Fetched ${total} transactions from ${connection.aspsp_name}` : `Asking ${connection.aspsp_name} for transactions and balance`, state: state(fetched, !fetched) },
      { label: total ? `Importing ${processed} of ${total} rows` : "Import rows", state: state(fetched && !importing, importing) },
      { label: "Updating balance and finishing up", state: state(false, fetched && !importing) },
    ],
  };
}
const elapsed = (from: string | null, now: number) => {
  const seconds = from ? Math.max(0, Math.round((now - Date.parse(from)) / 1000)) : 0;
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};
export function SyncProgress({ connection, now }: { connection: Pick<Connection, "aspsp_name" | "sync" | "sync_started_at">; now: number }) {
  const { steps, total, processed } = syncSteps(connection), step = steps.find(item => item.state === "active");
  return <div role="status" aria-live="polite" className="py-2 text-[13px]">
    <p className="flex justify-between gap-3 text-muted-foreground"><span>{step?.label}</span><span>{elapsed(connection.sync_started_at, now)}</span></p>
    <progress className="mt-2 block h-1 w-full appearance-none overflow-hidden rounded-full bg-muted [&::-moz-progress-bar]:bg-foreground [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-foreground" aria-label="Rows imported" max={Math.max(total, 1)} value={processed} />
  </div>;
}
export function syncSummary(connection: Pick<Connection, "sync" | "sync_started_at" | "last_synced_at">) {
  const imports = connection.sync.imports;
  if (!connection.sync_started_at || !connection.last_synced_at || Date.parse(connection.last_synced_at) < Date.parse(connection.sync_started_at)) return null;
  if (!imports.length) return { text: "Last sync found no new transactions.", href: null };
  const sum = (key: "new_rows" | "matched_rows" | "review_rows" | "rejected_rows") => imports.reduce((total, item) => total + item[key], 0);
  const review = sum("review_rows");
  const rejected = sum("rejected_rows");
  const toReview = imports.filter(item => item.review_rows > 0);
  const target = toReview.length > 1 ? null : toReview[0] ?? imports[imports.length - 1];
  return {
    text: `Last sync: ${sum("new_rows")} new · ${sum("matched_rows")} already imported${review ? ` · ${review} need review` : ""}${rejected ? ` · ${rejected} rejected` : ""}.`,
    href: target ? `/import/${target.id}/review` : "/import#import-history",
  };
}
export type ConnectionsData = { configured: boolean; credentials: BankCredentials; redirectUrl: string; connections: Connection[] };
async function fetchConnections(): Promise<ConnectionsData> {
  const response = await fetch("/api/bank/connections", { cache: "no-store" });
  if (!response.ok) throw new Error("Connected banks are unavailable");
  return response.json();
}
function connectionStatus(connection: Pick<Connection, "status" | "valid_until">, now = Date.now()): { label: string; tone: "ok" | "warn" | "bad" } {
  const consent = consentState(connection, now);
  if (consent === "expired") return { label: "Signed out", tone: "bad" };
  if (connection.status === "error") return { label: "Error", tone: "bad" };
  if (consent === "expiring" && connection.valid_until) {
    const days = Math.max(0, Math.ceil((Date.parse(connection.valid_until) - now) / day));
    return { label: days === 0 ? "Sign in again today" : `Sign in again within ${days} ${days === 1 ? "day" : "days"}`, tone: "warn" };
  }
  return { label: "Active", tone: "ok" };
}
export function ConnectBank() {
  const [setup, setSetup] = useState<{ configured: boolean; redirectUrl: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    fetchConnections().then(loaded => { if (live) setSetup(loaded); }, () => { if (live) setError("Connected banks are unavailable."); });
    return () => { live = false; };
  }, []);
  if (error) return <p role="alert" className="text-sm text-danger">{error}</p>;
  if (!setup) return null;
  return setup.configured ? <BankPicker /> : <BankCredentialsForm redirectUrl={setup.redirectUrl} onSaved={() => setSetup({ ...setup, configured: true })} />;
}
function EnableBankingKey({ data, busy, onReplaced, onRemove }: { data: ConnectionsData; busy: boolean; onReplaced: () => void; onRemove: () => void }) {
  const [replacing, setReplacing] = useState(false);
  if (!data.credentials.source) return null;
  if (replacing) return <BankCredentialsForm redirectUrl={data.redirectUrl} onCancel={() => setReplacing(false)} onSaved={() => { setReplacing(false); onReplaced(); }} />;
  return <div className="text-sm"><p className="flex items-center justify-between gap-3"><span>Enable Banking key{data.credentials.hint ? ` ••${data.credentials.hint}` : ""}{data.credentials.source === "env" && <span className="text-muted-foreground"> from .env</span>}</span>
    <button type="button" disabled={busy} onClick={() => setReplacing(true)} className={ghostButton}>Replace</button></p>
    {data.credentials.source === "app" && <ConfirmButton label="Remove key" confirm="Remove key" note="Banks stop syncing until you add a key again." disabled={busy} onConfirm={onRemove} />}</div>;
}
export function ConnectedArea({ initial, feeds, scalable, notice = null, openedAt, locale, timeZone }: {
  initial: ConnectionsData; feeds: Record<string, ReactNode>; scalable: ReactNode; notice?: string | null; openedAt: string; locale: string; timeZone: string;
}) {
  const router = useRouter(), { ago, dateTime, date } = displayFormat(locale, timeZone);
  const [data, setData] = useState<ConnectionsData>(initial);
  const [message, setMessage] = useState(notice);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [requested, setRequested] = useState<Record<string, number>>({});

  const load = useCallback(() => fetchConnections().then(setData, () => setError("Your banks could not be loaded.")), []);
  const [now, setNow] = useState(() => Date.parse(openedAt));
  const running = (connection: Connection) => {
    const asked = requested[connection.id];
    return connection.sync.running || (asked !== undefined && now - asked < REQUEST_GRACE_MS && (!connection.last_synced_at || Date.parse(connection.last_synced_at) < asked));
  };
  const syncing = data.connections.some(running);
  usePolling(() => { setNow(Date.now()); return fetchConnections().then(setData, () => undefined); }, 2000, syncing);
  const wasSyncing = useRef(false);
  useEffect(() => { if (wasSyncing.current && !syncing) router.refresh(); wasSyncing.current = syncing; }, [syncing, router]);

  async function act(key: string, run: () => Promise<Response>, done?: string) {
    setBusy(key); setError(null); setMessage(null);
    try {
      const response = await run();
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? "Something went wrong");
      if (body.url) { window.location.assign(body.url); return true; }
      if (done) setMessage(done);
      await load();
      router.refresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Something went wrong");
      setBusy(null);
      return false;
    }
    setBusy(null);
    return true;
  }
  const reconnect = (connection: Connection) => act(`connect:${connection.id}`, () => fetch("/api/bank/connect", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ aspspName: connection.aspsp_name, country: connection.aspsp_country }) }));
  const sync = (connection: Connection, at: number) => {
    setNow(at); setRequested(current => ({ ...current, [connection.id]: at }));
    void act(`sync:${connection.id}`, () => fetch(`/api/bank/connections/${connection.id}/sync`, { method: "POST" }))
      .then(ok => { if (!ok) setRequested(current => { const next = { ...current }; delete next[connection.id]; return next; }); });
  };

  if (!data.connections.length && !message && !error && !scalable) return null;
  return <div id="connected" className="scroll-mt-6 space-y-10">
    {(message || error) && <p role={error ? "alert" : "status"} className={cn("text-sm", error && "text-danger")}>{error ?? message}</p>}
    {data.connections.map(connection => {
      const status = connectionStatus(connection, now), isRunning = running(connection), summary = isRunning ? null : syncSummary(connection);
      const synced = connection.last_synced_at ? `Synced ${ago(connection.last_synced_at, new Date(now).toISOString())}` : "Not synced yet";
      const accountsMissing = status.tone === "ok" && !connection.accounts.length;
      const signIn = <button type="button" disabled={!!busy || !data.configured} onClick={() => void reconnect(connection)} className={status.tone === "ok" && !accountsMissing ? outlineButton : primaryButton}>{busy === `connect:${connection.id}` ? "Opening your bank…" : "Sign in again"}</button>;
      return <section key={connection.id} id={`bank-${connection.id}`} aria-label={connection.aspsp_name} className="scroll-mt-6">
        <div className="mb-1 flex min-h-9 items-center gap-3"><h2 className="truncate text-[15px] font-semibold tracking-[-0.015em]">{connection.aspsp_name}</h2>
          <p className={cn("min-w-0 flex-1 truncate text-[13px]", status.tone === "ok" ? connection.problem ? "text-warning" : "text-muted-foreground" : status.tone === "warn" ? "text-warning" : "text-danger")}>{status.tone !== "ok" ? status.label : accountsMissing ? "No accounts" : connection.problem ? "Sync failed" : isRunning ? "Syncing…" : synced}</p>
          {(status.tone !== "ok" || accountsMissing) && signIn}
          <button type="button" aria-label={`Sync ${connection.aspsp_name} now`} title="Sync now" disabled={!!busy || !data.configured || accountsMissing || !canSync(connection, isRunning, now)} onClick={() => sync(connection, Date.now())} className={cn(iconButton, "disabled:opacity-40")}><RefreshCw className={cn("size-4", isRunning && "animate-spin")} aria-hidden="true" /></button>
          <Drawer title={connection.aspsp_name} trigger={<Ellipsis className="size-4.5" aria-hidden="true" />} triggerLabel={`${connection.aspsp_name} connection`} triggerClassName={`${iconButton} -mr-2`}>
            <dl className="divide-y divide-border text-sm">{[["Last sync", connection.last_synced_at ? dateTime(connection.last_synced_at) : "Never"], ...(connection.next_sync_at && status.tone !== "bad" ? [["Next sync", dateTime(connection.next_sync_at)]] : []), ...(connection.valid_until ? [["Signed in until", date(connection.valid_until)]] : []), ["Country", countryName(connection.aspsp_country, locale)]].map(([label, value]) =>
              <div key={label} className="flex justify-between gap-4 py-2.5"><dt className="text-muted-foreground">{label}</dt><dd>{value}</dd></div>)}</dl>
            {summary && <p className="mt-4 text-sm text-muted-foreground">{summary.text}{summary.href && <> <Link href={summary.href} className="text-foreground underline underline-offset-2">Rows</Link></>}</p>}
            <Link href={`/money/arrivals/bank/${connection.id}`} className={`${ghostButton} -ml-3 mt-2`}>What came in</Link>
            {connection.last_error && <p className="mt-4 break-words rounded-lg bg-muted px-3 py-2 text-[13px] text-muted-foreground">{connection.last_error}</p>}
            <div className="mt-6 grid justify-items-start gap-3">{signIn}<ConfirmButton label="Disconnect" confirm={`Disconnect ${connection.aspsp_name}`} note="Transactions stay." disabled={!!busy}
              onConfirm={() => void act(`delete:${connection.id}`, () => fetch(`/api/bank/connections/${connection.id}`, { method: "DELETE" }), `${connection.aspsp_name} disconnected.`)} /></div>
            {data.credentials.source && <div className="mt-8 border-t border-border pt-4"><EnableBankingKey data={data} busy={!!busy} onReplaced={() => { setMessage("Key saved."); void load(); }} onRemove={() => void act("credentials", () => fetch("/api/bank/credentials", { method: "DELETE" }), "Key removed.")} /></div>}
          </Drawer></div>
        {connection.problem && <p role="alert" className="pb-1 text-[13px] text-warning">{connection.problem}{accountsMissing && <> <OpenEnableBanking /></>}</p>}
        {isRunning && <SyncProgress connection={connection} now={now} />}
        {feeds[connection.id]}
      </section>;
    })}
    {scalable}
  </div>;
}

const ENABLE_BANKING_URL = "https://enablebanking.com/cp/";
const PRIVACY_URL = "https://indkhan.github.io/Moneo/privacy.html";
const TERMS_URL = "https://indkhan.github.io/Moneo/terms.html";
const SAVE_FAILED = "The key could not be saved.";
type BankCredentials = { source: "app" | "env" | null; hint: string | null };
export const appIdFromKeyFile = (fileName: string) => fileName.match(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i)?.[0].toLowerCase() ?? "";
export const OpenEnableBanking = () => <a href={ENABLE_BANKING_URL} target="_blank" rel="noreferrer" className="whitespace-nowrap underline underline-offset-2">Open Enable Banking</a>;
function Copyable({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false), Icon = copied ? Check : Copy;
  return <li><button type="button" title={value} aria-label={`Copy ${label}`} className="group -mx-2 flex min-h-11 w-[calc(100%+1rem)] items-center gap-3 rounded-lg px-2 text-left hover:bg-muted lg:min-h-9"
    onClick={() => void navigator.clipboard?.writeText(value).then(() => setCopied(true), () => setCopied(false))}>
    <span className="w-24 shrink-0 text-[13px] text-muted-foreground">{label}</span><span className="min-w-0 flex-1 truncate text-[13px]">{value.replace("https://", "")}</span>
    <Icon className={cn("size-3.5 shrink-0", copied ? "text-success" : "text-subtle group-hover:text-foreground")} aria-hidden="true" /></button></li>;
}
function Step({ number, title, children }: { number: number; title: string; children: ReactNode }) {
  return <li className="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-x-3"><span className="grid size-6 place-items-center rounded-full bg-muted text-xs font-medium" aria-hidden="true">{number}</span>
    <div className="space-y-3"><p className="pt-0.5 text-sm font-medium">{title}</p>{children}</div></li>;
}
function BankCredentialsForm({ redirectUrl, onSaved, onCancel }: { redirectUrl: string; onSaved: () => void; onCancel?: () => void }) {
  const [appId, setAppId] = useState(""), [privateKey, setPrivateKey] = useState("");
  const [byHand, setByHand] = useState(false), [over, setOver] = useState(false), [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(id: string, key: string) {
    setBusy(true); setError(null);
    try {
      const response = await fetch("/api/bank/credentials", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ appId: id, privateKey: key }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? SAVE_FAILED);
      setPrivateKey("");
      onSaved();
    } catch (failure) { setError(failure instanceof Error ? failure.message : SAVE_FAILED); setByHand(true); }
    finally { setBusy(false); }
  }
  async function take(file: File | undefined) {
    if (!file) return;
    const key = await file.text(), id = appIdFromKeyFile(file.name) || appId.trim();
    setPrivateKey(key); setAppId(id);
    if (id) await save(id, key); else setByHand(true);
  }

  return <form onSubmit={event => { event.preventDefault(); void save(appId, privateKey); }}>
    <ol className="space-y-7">
      <Step number={1} title="Open a free Enable Banking account"><a href={ENABLE_BANKING_URL} target="_blank" rel="noreferrer" className={outlineButton}>Enable Banking<ArrowUpRight className="size-3.5" aria-hidden="true" /></a></Step>
      <Step number={2} title="Add a Production application, then link your accounts to it"><ul><Copyable label="Redirect URL" value={redirectUrl} /><Copyable label="Privacy URL" value={PRIVACY_URL} /><Copyable label="Terms URL" value={TERMS_URL} /></ul></Step>
      <Step number={3} title="Drop in the key file it downloads">
        <label onDragOver={event => { event.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={event => { event.preventDefault(); setOver(false); void take(event.dataTransfer.files[0]); }}
          className={cn("relative flex min-h-24 cursor-pointer items-center justify-center gap-2.5 rounded-xl border border-dashed border-input text-sm font-medium hover:bg-muted has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand", over && "border-foreground bg-muted")}>
          <KeyRound className="size-4.5 text-muted-foreground" aria-hidden="true" />{busy ? "Checking…" : <span>Choose the <span className="font-code text-[13px]">.pem</span> file</span>}
          <input type="file" aria-label="Key file" accept=".pem,application/x-pem-file,text/plain" disabled={busy} className="absolute inset-0 cursor-pointer opacity-0" onChange={event => void take(event.target.files?.[0])} /></label>
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        {byHand ? <div className="grid grid-cols-1 gap-4">
          <label className={fieldLabel}>App ID<input value={appId} onChange={event => setAppId(event.target.value)} required autoComplete="off" spellCheck={false} className={control} /></label>
          <label className={fieldLabel}>Private key<textarea value={privateKey} onChange={event => setPrivateKey(event.target.value)} required rows={4} autoComplete="off" spellCheck={false} placeholder="-----BEGIN PRIVATE KEY-----" className={`${textarea} font-code text-xs`} /></label>
          <button className={`${primaryButton} justify-self-start`} disabled={busy || !appId.trim() || !privateKey.trim()}>{busy ? "Checking…" : "Save"}</button>
        </div> : <button type="button" className={quietLink} onClick={() => setByHand(true)}>Paste it instead</button>}
      </Step>
    </ol>
    {onCancel && <button type="button" className={`${ghostButton} mt-6 -ml-3`} disabled={busy} onClick={onCancel}>Cancel</button>}
  </form>;
}

type Bank = { name: string; country: string; logo: string | null };
const COUNTRIES = ["AT", "BE", "BG", "CY", "CZ", "DE", "DK", "EE", "ES", "FI", "FR", "GR", "HR", "HU", "IE", "IS", "IT", "LT", "LU", "LV", "MT", "NL", "NO", "PL", "PT", "RO", "SE", "SI", "SK"];
const OPEN_FAILED = "The bank login could not be opened.";
const countryName = (code: string, locale?: string) => { try { return new Intl.DisplayNames(locale, { type: "region" }).of(code) ?? code; } catch { return code; } };
async function startConnection(aspspName: string, country: string) {
  const response = await fetch("/api/bank/connect", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ aspspName, country }) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.url) throw new Error(body.error ?? OPEN_FAILED);
  window.location.assign(body.url);
}
function BankLogo({ bank }: { bank: Bank }) {
  const [broken, setBroken] = useState(false);
  return <span className="grid size-9 shrink-0 place-items-center overflow-hidden rounded-lg border border-border bg-white text-[13px] font-semibold text-black" aria-hidden="true">
    {/* eslint-disable-next-line @next/next/no-img-element -- bank logos come from Enable Banking's own address and need no optimizer */}
    {bank.logo && !broken ? <img src={bank.logo} alt="" loading="lazy" referrerPolicy="no-referrer" className="size-full object-contain p-1" onError={() => setBroken(true)} /> : bank.name.charAt(0)}</span>;
}
function BankPicker() {
  const [country, setCountry] = useState(() => {
    const region = typeof navigator === "undefined" ? undefined : navigator.language.split("-")[1]?.toUpperCase();
    return region && COUNTRIES.includes(region) ? region : "DE";
  });
  const [banks, setBanks] = useState<Bank[] | null>(null), [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null), [opening, setOpening] = useState<string | null>(null), [asked, setAsked] = useState(0);
  useEffect(() => {
    let live = true;
    fetch(`/api/bank/aspsps?country=${country}`).then(async response => {
      const body = await response.json().catch(() => ({}));
      if (!live) return;
      if (!response.ok) { setError(body.error ?? "Banks could not be loaded."); return; }
      setBanks(body.banks);
    }, () => { if (live) setError("Banks could not be loaded. Check your connection."); });
    return () => { live = false; };
  }, [country, asked]);
  const wanted = search.trim().toLowerCase(), startsWith = (bank: Bank) => bank.name.toLowerCase().startsWith(wanted);
  const shown = (banks ?? []).filter(bank => bank.name.toLowerCase().includes(wanted)).sort((a, b) => Number(startsWith(b)) - Number(startsWith(a)));
  const open = (name: string) => {
    setOpening(name); setError(null);
    startConnection(name, country).catch(failure => { setOpening(null); setError(failure instanceof Error ? failure.message : OPEN_FAILED); });
  };
  return <div>
    <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
      <label className="relative"><span className="sr-only">Search banks</span><Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-subtle" aria-hidden="true" />
        <input type="search" autoFocus value={search} onChange={event => setSearch(event.target.value)} placeholder="Your bank" className={`${control} w-full pl-9`} /></label>
      <select aria-label="Country" value={country} onChange={event => { setCountry(event.target.value); setBanks(null); setError(null); }} className={`${control} max-w-36`}>
        {COUNTRIES.map(code => [code, countryName(code)]).sort((a, b) => a[1].localeCompare(b[1])).map(([code, name]) => <option key={code} value={code}>{name}</option>)}</select>
    </div>
    {error && <p role="alert" className="mt-4 text-sm text-danger">{error}</p>}
    {error && !banks && <button type="button" className={`${outlineButton} mt-3`} onClick={() => { setError(null); setAsked(asked + 1); }}>Try again</button>}
    {!banks && !error && <ul aria-label="Loading banks" className="mt-3">{[0, 1, 2, 3, 4].map(item => <li key={item} className="flex min-h-13 items-center gap-3"><span className="size-9 animate-pulse rounded-lg bg-muted" /><span className="h-3.5 w-36 animate-pulse rounded bg-muted" /></li>)}</ul>}
    {banks && <ul aria-label="Banks" className="mt-3">{shown.map(bank => <li key={bank.name}><button type="button" disabled={!!opening} onClick={() => open(bank.name)} className={`${listRow} w-[calc(100%+1.25rem)] text-left disabled:opacity-60`}>
      <BankLogo key={bank.logo} bank={bank} /><span className="min-w-0 flex-1 truncate font-medium">{bank.name}</span>{opening === bank.name ? <span role="status" className="text-xs text-muted-foreground">Opening…</span> : <ChevronRight className="size-4 text-subtle" aria-hidden="true" />}</button></li>)}
      {!shown.length && <li className="py-3 text-sm text-muted-foreground">{banks.length ? `No “${search.trim()}” in ${countryName(country)}.` : `No banks in ${countryName(country)} yet.`} You can import a file instead.</li>}</ul>}
  </div>;
}

type ScalableConnectionRow = { id: string; status: "active" | "expired" | "error"; last_synced_at: string | null; last_error: string | null; created_at: string };
type Data = { configured: boolean; connection: ScalableConnectionRow | null; at: string };
async function fetchStatus(): Promise<Data> {
  const response = await fetch("/api/scalable/connections", { cache: "no-store" });
  if (!response.ok) throw new Error("Scalable status is unavailable");
  return { ...await response.json(), at: new Date().toISOString() };
}
async function openScalableLogin() {
  const response = await fetch("/api/scalable/connect", { method: "POST" });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.url) throw new Error(body.error ?? "The Scalable login could not be opened");
  window.location.assign(body.url);
}
export function ConnectScalable() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return <ol className="space-y-7">
    <Step number={1} title="Turn on Agentic Investing in Scalable">
      <p className="text-[13px] text-muted-foreground">Profile → Security → Agentic Investing. Read-only is enough.</p>
      <a href="https://scalable.capital/" target="_blank" rel="noreferrer" className={outlineButton}>Scalable<ArrowUpRight className="size-3.5" aria-hidden="true" /></a></Step>
    <Step number={2} title="Sign in">
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      <button type="button" className={primaryButton} disabled={busy} onClick={() => { setBusy(true); setError(null); openScalableLogin().catch(failure => { setBusy(false); setError(failure instanceof Error ? failure.message : "The Scalable login could not be opened"); }); }}>
        {busy ? "Opening Scalable…" : "Sign in to Scalable"}</button></Step>
  </ol>;
}
const nextSync = (lastSynced: string | null) => lastSynced && new Date(lastSynced).toDateString() === new Date().toDateString() ? "Tomorrow" : "Within the hour";
export function ScalableCard({ children, setting, locale, timeZone }: { children: ReactNode; setting: ReactNode; locale: string; timeZone: string }) {
  const router = useRouter(), { ago, dateTime } = displayFormat(locale, timeZone);
  const [data, setData] = useState<Data | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => fetchStatus().then(setData, () => setError("Scalable could not be loaded.")), []);
  useEffect(() => {
    let live = true;
    fetchStatus().then(loaded => {
      if (!live) return;
      setData(loaded);
      const result = new URLSearchParams(window.location.search).get("scalable");
      if (result && SCALABLE_RESULTS[result] && !(result === "connected" && loaded.connection?.last_error)) setMessage(SCALABLE_RESULTS[result]);
    }, () => { if (live) setError("Scalable could not be loaded."); });
    return () => { live = false; };
  }, []);

  async function act(run: () => Promise<Response>, done?: string) {
    setBusy(true); setError(null); setMessage(null);
    try {
      const response = await run();
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? "Something went wrong");
      if (done) setMessage(done);
      await load();
      router.refresh();
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Something went wrong"); }
    setBusy(false);
  }
  const connection = data?.connection, ok = connection?.status === "active";
  const problem = connection ? syncProblems([{ name: "Scalable", status: connection.status, last_error: connection.last_error, neverSynced: !connection.last_synced_at }])[0] : undefined;
  const signIn = <button type="button" disabled={busy || !data?.configured} className={ok ? outlineButton : primaryButton}
    onClick={() => { setBusy(true); setError(null); openScalableLogin().catch(failure => { setBusy(false); setError(failure instanceof Error ? failure.message : "Scalable could not be opened"); }); }}>Sign in again</button>;

  return <section id="scalable" aria-label="Scalable Capital" className="scroll-mt-6">
    <div className="mb-1 flex min-h-9 items-center gap-3"><h2 className="truncate text-[15px] font-semibold tracking-[-0.015em]">Scalable Capital</h2>
      <p role={error ? "alert" : "status"} className={cn("min-w-0 flex-1 truncate text-[13px]", error ? "text-danger" : problem ? "text-warning" : "text-muted-foreground")}>
        {error ?? message ?? (connection && data ? busy ? "Syncing…" : connection.status === "error" ? "Not connected" : !ok ? "Signed out" : problem ? "Sync failed" : connection.last_synced_at ? `Synced ${ago(connection.last_synced_at, data.at)}` : "Not synced yet" : "")}</p>
      {connection && data && <>{!ok && signIn}
        <button type="button" aria-label="Sync Scalable now" title="Sync now" disabled={busy || !data.configured || !ok} onClick={() => void act(() => fetch(`/api/scalable/connections/${connection.id}/sync`, { method: "POST" }))} className={cn(iconButton, "disabled:opacity-40")}><RefreshCw className={cn("size-4", busy && "animate-spin")} aria-hidden="true" /></button>
        <Drawer title="Scalable Capital" trigger={<Ellipsis className="size-4.5" aria-hidden="true" />} triggerLabel="Scalable connection" triggerClassName={`${iconButton} -mr-2`}>
          <dl className="divide-y divide-border text-sm">{[["Last sync", connection.last_synced_at ? dateTime(connection.last_synced_at) : "Never"], ...(ok ? [["Next sync", nextSync(connection.last_synced_at)]] : [])].map(([label, value]) => <div key={label} className="flex justify-between gap-4 py-2.5"><dt className="text-muted-foreground">{label}</dt><dd>{value}</dd></div>)}</dl>
          {connection.last_error && <p className="mt-4 break-words rounded-lg bg-muted px-3 py-2 text-[13px] text-muted-foreground">{connection.last_error}</p>}
          <div className="mt-5">{setting}</div>
          <div className="mt-6 grid justify-items-start gap-3">{signIn}<ConfirmButton label="Disconnect" confirm="Disconnect Scalable" note="Synced data stays." disabled={busy} onConfirm={() => void act(() => fetch(`/api/scalable/connections/${connection.id}`, { method: "DELETE" }), "Disconnected.")} /></div>
        </Drawer></>}</div>
    {problem && <p role="alert" className="pb-1 text-[13px] text-warning">{problem}</p>}
    {children}
  </section>;
}
