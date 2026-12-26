"use client";

import { useRef, useState } from "react";
import { chip, primaryButton } from "@/components/ui/page";
import { ModelPicker, VoiceInput } from "@/components/voice-input";
import { withSpoken } from "@/lib/utils";
import { SafeForm } from "@/components/app-shell";
import { createArtifactSafely, deleteArtifact } from "./actions";
import { Trash2 } from "lucide-react";

type Example = { title: string; prompt: string };
export function ArtifactPrompt({ defaultValue = "", placeholder, examples }: { defaultValue?: string; placeholder: string; examples: readonly Example[] }) {
  const input = useRef<HTMLTextAreaElement>(null);
  const [replaced, setReplaced] = useState("");
  const [model, setModel] = useState("");
  const lastExample = useRef("");
  function fill(prompt: string) {
    const field = input.current;
    if (!field) return;
    if (field.value.trim() && field.value !== lastExample.current) setReplaced(field.value);
    field.value = lastExample.current = prompt;
    field.focus();
  }
  function speak(text: string, submit: boolean) {
    const field = input.current;
    if (!field) return;
    field.value = withSpoken(field.value, text).slice(0, 4000);
    if (submit) field.form?.requestSubmit(); else field.focus();
  }
  return <>
    <SafeForm action={createArtifactSafely} className="relative grid rounded-2xl border border-input bg-card p-2 shadow-[0_8px_30px_-18px_rgb(0_0_0/0.35)] transition-colors focus-within:border-muted-foreground/50">
      <label htmlFor="artifact-prompt" className="sr-only">What to build</label>
      <textarea ref={input} id="artifact-prompt" name="prompt" required maxLength={4000} rows={2} defaultValue={defaultValue} placeholder={placeholder}
        onKeyDown={event => { if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) event.currentTarget.form?.requestSubmit(); }}
        className="block max-h-72 w-full resize-none bg-transparent px-3 py-2.5 text-[15px] [field-sizing:content] outline-none" />
      <div className="flex items-center gap-1.5 pl-1">
        <ModelPicker agent="artifacts" name="model" value={model} onChange={setModel} title="Model for this page" />
        <span className="ml-auto" /><VoiceInput onSend={text => speak(text, true)} onDone={text => speak(text, false)} />
        <button type="submit" className={`${primaryButton} rounded-full`}>Build</button>
      </div>
    </SafeForm>
    <div className="mt-3 flex flex-wrap gap-1.5">{replaced ? <button type="button" onClick={() => { if (input.current) { input.current.value = replaced; input.current.focus(); } setReplaced(""); }} className={chip(false)}>Bring back my text</button>
      : examples.map(example => <button key={example.title} type="button" onClick={() => fill(example.prompt)} className={`${chip(false)} font-normal text-muted-foreground hover:text-foreground`}>{example.title}</button>)}</div>
  </>;
}

export function DeleteArtifactButton({ id, title, className = "", label = "Delete page" }: { id: string; title: string; className?: string; label?: string }) {
  return <form action={deleteArtifact.bind(null, id)} className={className}
    onSubmit={event => { if (!window.confirm(`Delete “${title}”? It also leaves Today. This cannot be undone.`)) event.preventDefault(); }}>
    <button type="submit" aria-label={label ? undefined : `Delete ${title}`} className="inline-flex min-h-10 min-w-10 items-center justify-center gap-1 rounded-lg text-xs text-muted-foreground hover:text-danger lg:min-h-8 lg:min-w-8">
      <Trash2 className="size-3.5" aria-hidden="true" />{label}</button>
  </form>;
}
