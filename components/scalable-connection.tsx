"use client";

import { Ellipsis, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { outlineButton, primaryButton } from "@/components/form-styles";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { Drawer } from "@/components/ui/drawer";
import { iconButton } from "@/components/ui/inspector";
import { displayFormat } from "@/lib/display-format";
import { syncProblems } from "@/lib/sync-problems";
import { cn } from "@/lib/utils";

type Connection = { id: string; status: "active" | "expired" | "error"; last_synced_at: string | null; last_error: string | null; created_at: string };
type Data = { configured: boolean; connection: Connection | null; at: string };

const RESULTS: Record<string, string> = {
  connected: "Connected.",
  error: "Scalable didn’t connect. Try again.",
  invalid: "That sign-in expired. Try again.",
};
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
  return <div className="space-y-3 text-sm">
    <p>In Scalable on the web, turn on <b className="font-medium">Profile → Security → Agentic Investing</b>. Read-only is enough.</p>
    {error && <p role="alert" className="text-danger">{error}</p>}
    <button type="button" className={primaryButton} disabled={busy} onClick={() => { setBusy(true); setError(null); openScalableLogin().catch(failure => { setBusy(false); setError(failure instanceof Error ? failure.message : "The Scalable login could not be opened"); }); }}>
      {busy ? "Opening Scalable…" : "Sign in to Scalable"}</button>
  </div>;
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
      if (result && RESULTS[result]) setMessage(RESULTS[result]);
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
  const problem = connection ? syncProblems([{ name: "Scalable", status: connection.status, last_error: connection.last_error }])[0] : undefined;
  const signIn = <button type="button" disabled={busy || !data?.configured} className={ok ? outlineButton : primaryButton}
    onClick={() => { setBusy(true); setError(null); openScalableLogin().catch(failure => { setBusy(false); setError(failure instanceof Error ? failure.message : "Scalable could not be opened"); }); }}>Sign in again</button>;

  return <section id="scalable" aria-label="Scalable Capital" className="scroll-mt-6">
    <div className="mb-1 flex min-h-9 items-center gap-3"><h2 className="truncate text-[15px] font-semibold tracking-[-0.015em]">Scalable Capital</h2>
      <p role={error ? "alert" : "status"} className={cn("min-w-0 flex-1 truncate text-[13px]", error ? "text-danger" : problem ? "text-warning" : "text-muted-foreground")}>
        {error ?? message ?? (connection && data ? busy ? "Syncing…" : !ok ? "Signed out" : problem ? "Sync failed" : connection.last_synced_at ? `Synced ${ago(connection.last_synced_at, data.at)}` : "Not synced yet" : "")}</p>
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
