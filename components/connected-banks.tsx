"use client";

import { Ellipsis, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { usePolling } from "@/lib/use-polling";
import { BankCredentialsForm, type BankCredentials } from "@/components/bank-credentials";
import { BankPicker, countryName } from "@/components/bank-picker";
import { ghostButton, outlineButton, primaryButton } from "@/components/form-styles";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { Drawer } from "@/components/ui/drawer";
import { iconButton } from "@/components/ui/inspector";
import { displayFormat } from "@/lib/display-format";
import { cn } from "@/lib/utils";

type SyncImport = { id: string; status: string; total_rows: number; new_rows: number; matched_rows: number; review_rows: number; rejected_rows: number };
type Connection = {
  id: string; aspsp_name: string; aspsp_country: string; status: "active" | "expired" | "error";
  valid_until: string | null; last_synced_at: string | null; sync_started_at: string | null; last_error: string | null;
  accounts: { provider_account_uid: string; account_name: string; account_id: string | null; asks_account_id: string | null; currency_code: string; last_booked_on: string | null }[];
  problem: string | null; next_sync_at: string | null;
  sync: { running: boolean; imports: SyncImport[] };
};
const RESULTS: Record<string, string> = {
  connected: "Bank connected.",
  error: "The bank didn’t connect. Try again.",
  invalid: "That sign-in expired. Try again.",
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

export function ConnectedArea({ initial, feeds, scalable, result, openedAt, locale, timeZone }: {
  initial: ConnectionsData; feeds: Record<string, ReactNode>; scalable: ReactNode; result?: string; openedAt: string; locale: string; timeZone: string;
}) {
  const router = useRouter(), { ago, dateTime, date } = displayFormat(locale, timeZone);
  const [data, setData] = useState<ConnectionsData>(initial);
  const [message, setMessage] = useState<string | null>(result ? RESULTS[result] ?? null : null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [requested, setRequested] = useState<Record<string, number>>({});

  const load = useCallback(() => fetchConnections().then(setData, () => setError("Your banks could not be loaded.")), []);
  useEffect(() => {
    if (result !== "connected") return;
    let live = true;
    fetchConnections().then(loaded => {
      const newest = loaded.connections[0];
      if (!live) return;
      setData(loaded);
      if (newest) setRequested({ [newest.id]: Date.now() });
    }, () => { if (live) setError("Your banks could not be loaded."); });
    return () => { live = false; };
  }, [result]);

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
      const signIn = <button type="button" disabled={!!busy || !data.configured} onClick={() => void reconnect(connection)} className={status.tone === "ok" ? outlineButton : primaryButton}>{busy === `connect:${connection.id}` ? "Opening your bank…" : "Sign in again"}</button>;
      return <section key={connection.id} id={`bank-${connection.id}`} aria-label={connection.aspsp_name} className="scroll-mt-6">
        <div className="mb-1 flex min-h-9 items-center gap-3"><h2 className="truncate text-[15px] font-semibold tracking-[-0.015em]">{connection.aspsp_name}</h2>
          <p className={cn("min-w-0 flex-1 truncate text-[13px]", status.tone === "ok" ? connection.problem ? "text-warning" : "text-muted-foreground" : status.tone === "warn" ? "text-warning" : "text-danger")}>{status.tone !== "ok" ? status.label : connection.problem ? "Sync failed" : isRunning ? "Syncing…" : synced}</p>
          {status.tone !== "ok" && signIn}
          <button type="button" aria-label={`Sync ${connection.aspsp_name} now`} title="Sync now" disabled={!!busy || !data.configured || !canSync(connection, isRunning, now)} onClick={() => sync(connection, Date.now())} className={cn(iconButton, "disabled:opacity-40")}><RefreshCw className={cn("size-4", isRunning && "animate-spin")} aria-hidden="true" /></button>
          <Drawer title={connection.aspsp_name} trigger={<Ellipsis className="size-4.5" aria-hidden="true" />} triggerLabel={`${connection.aspsp_name} connection`} triggerClassName={`${iconButton} -mr-2`}>
            <dl className="divide-y divide-border text-sm">{[["Last sync", connection.last_synced_at ? dateTime(connection.last_synced_at) : "Never"], ...(connection.next_sync_at && status.tone !== "bad" ? [["Next sync", dateTime(connection.next_sync_at)]] : []), ...(connection.valid_until ? [["Signed in until", date(connection.valid_until)]] : []), ["Country", countryName(connection.aspsp_country, locale)]].map(([label, value]) =>
              <div key={label} className="flex justify-between gap-4 py-2.5"><dt className="text-muted-foreground">{label}</dt><dd>{value}</dd></div>)}</dl>
            {summary && <p className="mt-4 text-sm text-muted-foreground">{summary.text}{summary.href && <> <Link href={summary.href} className="text-foreground underline underline-offset-2">Rows</Link></>}</p>}
            {connection.last_error && <p className="mt-4 break-words rounded-lg bg-muted px-3 py-2 text-[13px] text-muted-foreground">{connection.last_error}</p>}
            <div className="mt-6 grid justify-items-start gap-3">{signIn}<ConfirmButton label="Disconnect" confirm={`Disconnect ${connection.aspsp_name}`} note="Transactions stay." disabled={!!busy}
              onConfirm={() => void act(`delete:${connection.id}`, () => fetch(`/api/bank/connections/${connection.id}`, { method: "DELETE" }), `${connection.aspsp_name} disconnected.`)} /></div>
            {data.credentials.source && <div className="mt-8 border-t border-border pt-4"><EnableBankingKey data={data} busy={!!busy} onReplaced={() => { setMessage("Key saved."); void load(); }} onRemove={() => void act("credentials", () => fetch("/api/bank/credentials", { method: "DELETE" }), "Key removed.")} /></div>}
          </Drawer></div>
        {connection.problem && <p role="alert" className="pb-1 text-[13px] text-warning">{connection.problem}</p>}
        {isRunning && <SyncProgress connection={connection} now={now} />}
        {feeds[connection.id]}
      </section>;
    })}
    {scalable}
  </div>;
}
