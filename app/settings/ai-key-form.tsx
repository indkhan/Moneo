"use client";

import { useActionState } from "react";
import { ArrowUpRight } from "lucide-react";
import { control, ghostButton, primaryButton } from "@/components/form-styles";
import { saveAiKey, type AiKeyState } from "@/lib/ai/agent-actions";
import type { AiKeyName } from "@/lib/ai/provider";
import type { ServiceKeyStatus } from "@/lib/service-keys";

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
