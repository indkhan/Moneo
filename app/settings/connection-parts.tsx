"use client";

import { Check, Copy } from "lucide-react";
import { useActionState, useState } from "react";
import { control, fieldLabel, ghostButton, outlineButton, primaryButton } from "@/components/form-styles";
import { SafeForm } from "@/components/safe-form";
import { Drawer } from "@/components/ui/drawer";
import { ACCESS_HINT, ACCESS_LABEL, ACCESS_LEVELS, TOKEN_LIFETIMES, type Access } from "@/lib/mcp/access";
import { changeAccess, createToken, revoke } from "./connection-actions";

export function Copyable({ label, value }: { label: string; value: string }) {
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
];

export function SetupSnippets({ url, token }: { url: string; token?: string }) {
  const [chosen, setChosen] = useState("Claude Code");
  const setup = SETUPS.find(item => item.label === chosen);
  return <div className="grid min-w-0 gap-2">
    <div role="group" aria-label="Setup for" className="flex gap-1">{SETUPS.map(item => <button key={item.label} type="button" aria-pressed={item.label === chosen} onClick={() => setChosen(item.label)}
      className={`min-h-8 rounded-md px-2.5 text-[13px] ${item.label === chosen ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground"}`}>{item.label}</button>)}</div>
    {setup && <Copyable key={setup.label} label={`${setup.label} setup`} value={setup.text(url, token)} />}
  </div>;
}

function TokenForm({ url }: { url: string }) {
  const [state, submit, pending] = useActionState(createToken, {});
  if (state.token) return <div className="grid gap-4">
    <p className="text-sm">Copy it now. Moneo never shows it again.</p>
    <Copyable label="Token" value={state.token} />
    <SetupSnippets url={url} token={state.token} />
  </div>;
  return <form action={submit} className="grid gap-4">
    <label className={fieldLabel}>Name<input name="name" required maxLength={80} autoComplete="off" className={control} /></label>
    <label className={fieldLabel}>Access<select name="access" defaultValue="suggest" className={control}>{ACCESS_LEVELS.map(access => <option key={access} value={access}>{ACCESS_LABEL[access]} · {ACCESS_HINT[access]}</option>)}</select></label>
    <label className={fieldLabel}>Expires<select name="lifetime" defaultValue="90" className={control}>{Object.entries(TOKEN_LIFETIMES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
    {state.error && <p role="alert" className="text-sm text-danger">{state.error}</p>}
    <button disabled={pending} className={primaryButton}>Create token</button>
  </form>;
}

export function NewToken({ url }: { url: string }) {
  const [round, setRound] = useState(0);
  return <div onClickCapture={event => { if ((event.target as HTMLElement).closest("[aria-haspopup=dialog]")) setRound(count => count + 1); }}>
    <Drawer trigger="New token" triggerClassName={outlineButton} title="New token"><TokenForm key={round} url={url} /></Drawer>
  </div>;
}

export function ConnectionRow({ id, name, access, used }: { id: string; name: string; access: Access; used: string }) {
  return <li className="flex flex-wrap items-center gap-3 py-3">
    <div className="min-w-40 flex-1"><p className="break-words text-sm font-medium">{name}</p><p className="text-xs text-muted-foreground">{used}</p></div>
    <SafeForm action={changeAccess}>
      <input type="hidden" name="id" value={id} />
      <select key={access} name="access" aria-label={`Access for ${name}`} defaultValue={access} onChange={event => event.currentTarget.form?.requestSubmit()} className={control}>{ACCESS_LEVELS.map(level => <option key={level} value={level}>{ACCESS_LABEL[level]}</option>)}</select>
    </SafeForm>
    <SafeForm action={revoke}>
      <input type="hidden" name="id" value={id} />
      <button aria-label={`Revoke ${name}`} className={ghostButton} onClick={event => { if (!window.confirm(`Revoke ${name}? It stops working at once.`)) event.preventDefault(); }}>Revoke</button>
    </SafeForm>
  </li>;
}
