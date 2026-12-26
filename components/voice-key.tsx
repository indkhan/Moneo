"use client";

import { useActionState, useEffect, useRef } from "react";
import { ArrowUpRight, X } from "lucide-react";
import { control, ghostButton, primaryButton } from "@/components/form-styles";
import { iconButton } from "@/components/ui/inspector";
import { saveAiKey, type AiKeyState } from "@/lib/ai/agent-actions";
import { refreshAiAccess } from "@/lib/ai/use-ai-access";
import { VOICE_NEEDS_OPENAI_KEY } from "@/lib/ai/voice-call-controller";

export function VoiceKey({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null), key = useRef<HTMLInputElement>(null);
  const [state, save, pending] = useActionState<AiKeyState, FormData>(async (previous, form) => {
    const result = await saveAiKey(previous, form);
    if (!result.saved) return result;
    try { await refreshAiAccess(); } catch { return { error: "The key is saved. Reload the page to start talking." }; }
    return result;
  }, {});
  useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal(); key.current?.focus(); }, []);
  useEffect(() => { if (state.saved) dialog.current?.close(); }, [state.saved]);
  return <dialog ref={dialog} aria-label="Add an OpenAI API key" onClose={onClose} onClick={event => { if (event.target === dialog.current) dialog.current?.close(); }}
    className="m-auto w-[calc(100%-2rem)] max-w-sm rounded-2xl border border-border bg-background p-0 text-foreground backdrop:bg-black/25">
    <form action={save} className="p-6">
      <div className="flex items-start justify-between gap-3"><h2 className="text-lg font-semibold tracking-[-0.02em]">Talk to Moneo</h2>
        <button type="button" aria-label="Close" onClick={() => dialog.current?.close()} className={`${iconButton} -mt-1 -mr-2`}><X className="size-4.5" aria-hidden="true" /></button></div>
      <p className="mt-1 text-sm text-muted-foreground">{VOICE_NEEDS_OPENAI_KEY}</p>
      <input type="hidden" name="name" value="openai_api_key" />
      <input ref={key} name="key" type="password" required aria-label="OpenAI API key" autoComplete="off" spellCheck={false} placeholder="sk-…" className={`${control} mt-5 w-full`} />
      {state.error && <p role="alert" className="mt-2 text-sm text-danger">{state.error}</p>}
      <div className="mt-4 flex items-center justify-between"><a href="https://platform.openai.com/api-keys" target="_blank" rel="noreferrer" className={`${ghostButton} -ml-3`}>Get a key<ArrowUpRight className="size-3.5" aria-hidden="true" /></a>
        <button disabled={pending} className={primaryButton}>{pending ? "Checking…" : "Save"}</button></div>
    </form>
  </dialog>;
}
