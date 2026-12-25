"use client";

import { ArrowUpRight, Check, Copy, KeyRound } from "lucide-react";
import { useState, type ReactNode } from "react";
import { control, fieldLabel, ghostButton, outlineButton, primaryButton, quietLink, textarea } from "@/components/form-styles";
import { cn } from "@/lib/utils";

const ENABLE_BANKING_URL = "https://enablebanking.com/cp/";
const PRIVACY_URL = "https://indkhan.github.io/Moneo/privacy.html";
const TERMS_URL = "https://indkhan.github.io/Moneo/terms.html";
const SAVE_FAILED = "The key could not be saved.";
export type BankCredentials = { source: "app" | "env" | null; hint: string | null };

export const appIdFromKeyFile = (fileName: string) => fileName.match(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i)?.[0].toLowerCase() ?? "";

export const OpenEnableBanking = () => <a href={ENABLE_BANKING_URL} target="_blank" rel="noreferrer" className="whitespace-nowrap underline underline-offset-2">Open Enable Banking</a>;

function Copyable({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false), Icon = copied ? Check : Copy;
  return <li><button type="button" title={value} aria-label={`Copy ${label}`} className="group -mx-2 flex min-h-11 w-[calc(100%+1rem)] items-center gap-3 rounded-lg px-2 text-left hover:bg-muted lg:min-h-9"
    onClick={() => void navigator.clipboard?.writeText(value).then(() => setCopied(true), () => setCopied(false))}>
    <span className="w-24 shrink-0 text-[13px] text-muted-foreground">{label}</span><span className="min-w-0 flex-1 truncate text-[13px]">{value.replace("https://", "")}</span>
    <Icon className={cn("size-3.5 shrink-0", copied ? "text-success" : "text-subtle group-hover:text-foreground")} aria-hidden="true" /></button></li>;
}

export function Step({ number, title, children }: { number: number; title: string; children: ReactNode }) {
  return <li className="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-x-3"><span className="grid size-6 place-items-center rounded-full bg-muted text-xs font-medium" aria-hidden="true">{number}</span>
    <div className="space-y-3"><p className="pt-0.5 text-sm font-medium">{title}</p>{children}</div></li>;
}

export function BankCredentialsForm({ redirectUrl, onSaved, onCancel }: { redirectUrl: string; onSaved: () => void; onCancel?: () => void }) {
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
