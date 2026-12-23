"use client";

import { Check, Copy } from "lucide-react";
import { useActionState, useState } from "react";
import { control, fieldLabel, ghostButton, outlineButton } from "@/components/form-styles";
import { SafeForm } from "@/components/safe-form";
import { segment, segmentedGroup } from "@/components/segmented";
import { Drawer } from "@/components/ui/drawer";
import { ACCESS_HINT, ACCESS_LABEL, ACCESS_LEVELS, TOKEN_LIFETIMES, type Access } from "@/lib/mcp/access";
import { changeAccess, createToken, revoke } from "./connection-actions";
import { Row } from "./rows";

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
    <Copyable label="address" value={url} />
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
