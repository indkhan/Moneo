"use client";

import { X, Check, Plus, ArrowUpRight } from "lucide-react";
import { useActionState, useEffect, useEffectEvent, useRef, useState, type ReactNode, useId, useLayoutEffect, type CSSProperties } from "react";
import { SAVED_EVENT } from "@/components/app-shell";
import { iconButton, CategoryTile, ghostButton, outlineButton, primaryButton, control } from "./page";
import { cn, VOICE_NEEDS_OPENAI_KEY } from "@/lib/utils";
import { supportedCurrencies } from "@/lib/finance/fx";
import { saveAiKey, type AiKeyState } from "@/lib/ai/agent-actions";
import { refreshAiAccess } from "@/lib/ai/use-ai-access";

export function Drawer({ trigger, triggerLabel, triggerClassName, title, hash, initiallyOpen = false, wide = false, onSaved, onOpen, children }: {
  trigger: ReactNode; triggerLabel?: string; triggerClassName: string; title: string; hash?: string | string[]; initiallyOpen?: boolean; wide?: boolean; onSaved?: () => void; onOpen?: () => void; children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(initiallyOpen), hashes = [hash ?? []].flat().join(" ");
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);
  useEffect(() => {
    if (!hashes) return;
    const follow = () => { if (location.hash && hashes.split(" ").includes(location.hash.slice(1))) setOpen(true); };
    follow();
    const moves = (window as { navigation?: EventTarget }).navigation;
    moves?.addEventListener("currententrychange", follow);
    window.addEventListener("hashchange", follow);
    return () => { moves?.removeEventListener("currententrychange", follow); window.removeEventListener("hashchange", follow); };
  }, [hashes]);
  const afterSave = useEffectEvent(() => { setOpen(false); onSaved?.(); });
  useEffect(() => {
    const element = dialog.current, saved = () => afterSave();
    element?.addEventListener(SAVED_EVENT, saved);
    return () => element?.removeEventListener(SAVED_EVENT, saved);
  }, []);
  const closed = () => {
    setOpen(false);
    const url = new URL(location.href);
    if (url.hash && hashes.split(" ").includes(url.hash.slice(1))) url.hash = "";
    url.searchParams.delete("add");
    if (url.href !== location.href) history.replaceState(history.state, "", url);
  };
  return <>
    <button type="button" aria-haspopup="dialog" aria-label={triggerLabel} title={triggerLabel} onClick={() => { setOpen(true); onOpen?.(); }} className={triggerClassName}>{trigger}</button>
    <dialog ref={dialog} aria-label={title} onClose={closed} onClick={event => { if (event.target === dialog.current) dialog.current?.close(); }}
      className={`${wide ? "sm:max-w-xl" : "sm:max-w-md"} m-0 ml-auto h-dvh max-h-none w-full max-w-none overflow-y-auto bg-background p-0 text-foreground backdrop:bg-black/25 lg:mb-2 lg:mr-2 lg:mt-(--sheet-top) lg:h-[calc(100dvh-0.5rem-var(--sheet-top))] lg:rounded-2xl lg:border lg:border-border motion-safe:open:animate-[drawer-in_0.22s_cubic-bezier(0.16,1,0.3,1)]`}>
      <div className="sticky top-0 z-10 flex items-center justify-between gap-3 bg-background px-6 pb-3 pt-[max(1.25rem,var(--top-inset))]"><h2 className="text-lg font-semibold tracking-[-0.02em]">{title}</h2>
        <button type="button" aria-label="Close" onClick={() => dialog.current?.close()} className={`${iconButton} -mr-2`}><X className="size-4.5" aria-hidden="true" /></button></div>
      <div className="px-6 pb-8 pt-1">{open && children}</div>
    </dialog>
  </>;
}

const PANEL = { width: 256, height: 336, gap: 6 };
export function CategoryPicker({ value, options, onPick, label, allowCreate = true, disabled, className, children }: {
  value: string | null; options: CategoryOption[]; onPick: (name: string) => void; label: string; allowCreate?: boolean; disabled?: boolean; className?: string; children: ReactNode;
}) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [active, setActive] = useState(0);
  const typed = text.trim();
  const matches = matchCategories(options, text);
  const creates = allowCreate && typed && !options.some(option => option.name.toLowerCase() === typed.toLowerCase());
  const choices = [...matches.map(option => ({ key: option.id, name: option.name, create: false })), ...(creates ? [{ key: "+new", name: typed.slice(0, 100), create: true }] : []),
    ...(value && !typed ? [{ key: "-none", name: "", create: false }] : [])];
  useEffect(() => { if (open) input.current?.focus(); }, [open]);
  useEffect(() => { document.getElementById(`${id}-${active}`)?.scrollIntoView({ block: "nearest" }); }, [active, id]);
  const place = () => {
    const box = button.current?.getBoundingClientRect(), element = panel.current;
    if (!box || !element) return;
    const below = window.innerHeight - box.bottom - PANEL.gap > PANEL.height || box.top < PANEL.height;
    element.style.left = `${Math.max(8, Math.min(box.left, window.innerWidth - PANEL.width - 8))}px`;
    element.style.top = `${below ? box.bottom + PANEL.gap : box.top - PANEL.gap - PANEL.height}px`;
  };
  const pick = (name: string) => { panel.current?.hidePopover(); if (name !== (value ?? "")) onPick(name); };
  return <>
    <button ref={button} type="button" popoverTarget={id} disabled={disabled} aria-label={label} data-category-picker className={className}>{children}</button>
    <div ref={panel} id={id} popover="auto" onBeforeToggle={event => { if (event.newState === "open") place(); }}
      onToggle={event => { setOpen(event.newState === "open"); setText(""); setActive(0); }}
      style={{ width: PANEL.width, maxHeight: PANEL.height }} className="fixed inset-auto m-0 overflow-hidden rounded-xl border border-border bg-card p-0 text-foreground shadow-[0_12px_40px_-12px_rgb(0_0_0/0.35)]">
      {open && <div className="flex max-h-[inherit] flex-col">
        <input ref={input} value={text} onChange={event => { setText(event.target.value); setActive(0); }} role="combobox" aria-expanded aria-controls={`${id}-list`} aria-activedescendant={`${id}-${active}`} aria-label={label} placeholder="Category" maxLength={100} autoComplete="off"
          className="h-11 shrink-0 border-b border-border bg-transparent px-3.5 text-sm outline-none placeholder:text-muted-foreground"
          onKeyDown={event => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); setActive(current => Math.max(0, Math.min(choices.length - 1, current + (event.key === "ArrowDown" ? 1 : -1)))); }
            const choice = choices[active];
            if (event.key === "Enter") { event.preventDefault(); event.stopPropagation(); if (choice) pick(choice.name); }
          }} />
        <ul id={`${id}-list`} role="listbox" aria-label={label} className="min-h-0 flex-1 overflow-y-auto p-1.5">{choices.map((choice, index) => <li key={choice.key} id={`${id}-${index}`} role="option" aria-selected={index === active}
          onPointerMove={() => setActive(index)} onClick={() => pick(choice.name)} className={cn("flex h-9 cursor-pointer items-center gap-2.5 rounded-lg px-2 text-[13.5px]", index === active && "bg-muted", !choice.name && "text-muted-foreground")}>
          {choice.create ? <span className="grid size-6 place-items-center"><Plus className="size-4" aria-hidden="true" /></span> : <CategoryTile name={choice.name || null} className="size-6 rounded-md [&_svg]:size-3.5" />}
          <span className="min-w-0 flex-1 truncate">{choice.create ? `Create “${choice.name}”` : choice.name || "No category"}</span>
          {choice.name && choice.name === value && <Check className="size-4 text-muted-foreground" aria-hidden="true" />}
        </li>)}</ul>
      </div>}
    </div>
  </>;
}

export function ConfirmButton({ label, confirm, note, disabled, onConfirm }: { label: string; confirm: string; note?: string; disabled?: boolean; onConfirm: () => void }) {
  const [asking, setAsking] = useState(false);
  if (!asking) return <button type="button" disabled={disabled} onClick={() => setAsking(true)} className={`${ghostButton} -ml-3 text-danger`}>{label}</button>;
  return <div role="group" aria-label={label} className="flex flex-wrap items-center gap-2">
    {note && <p className="basis-full text-sm text-muted-foreground">{note}</p>}
    <button type="button" autoFocus disabled={disabled} onClick={() => { setAsking(false); onConfirm(); }} className={`${outlineButton} border-danger/40 text-danger`}>{confirm}</button>
    <button type="button" onClick={() => setAsking(false)} className={ghostButton}>Cancel</button>
  </div>;
}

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

export type CategoryOption = { id: string; name: string };
export function matchCategories(options: CategoryOption[], text: string) {
  const query = text.trim().toLowerCase();
  if (!query) return options;
  const starts = options.filter(option => option.name.toLowerCase().startsWith(query));
  return [...starts, ...options.filter(option => !starts.includes(option) && option.name.toLowerCase().includes(query))];
}
export function resolveCategory(options: CategoryOption[], text: string, allowCreate = false): { id: string } | { name: string } | null {
  const typed = text.trim();
  const match = options.find(option => option.name.toLowerCase() === typed.toLowerCase());
  if (match) return { id: match.id };
  return allowCreate && typed ? { name: typed } : null;
}
const LIST_MAX_HEIGHT = 224;
const LIST_GAP = 4;
export function listPlacement(input: { top: number; bottom: number; left: number; width: number }, viewportHeight: number): CSSProperties {
  const below = viewportHeight - input.bottom - LIST_GAP * 2;
  const above = input.top - LIST_GAP * 2;
  const opensBelow = below >= Math.min(LIST_MAX_HEIGHT, above) || below >= above;
  const space = opensBelow ? below : above;
  return {
    position: "fixed", left: input.left, width: input.width, maxHeight: Math.max(0, Math.min(LIST_MAX_HEIGHT, space)),
    ...(opensBelow ? { top: input.bottom + LIST_GAP } : { bottom: viewportHeight - input.top + LIST_GAP }),
  };
}
export function CategoryCombobox({ label, options, value, onChange, allowCreate = false, placeholder, disabled, className = "" }: {
  label: string; options: CategoryOption[]; value: string; onChange: (text: string) => void;
  allowCreate?: boolean; placeholder?: string; disabled?: boolean; className?: string;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const [placement, setPlacement] = useState<CSSProperties>({});
  const typed = value.trim();
  const exact = options.some(option => option.name.toLowerCase() === typed.toLowerCase());
  const matches = exact ? options : matchCategories(options, value);
  const create = allowCreate && typed && !exact ? typed.slice(0, 100) : "";
  const shown = open ? [...matches.map(option => ({ key: option.id, text: option.name, label: option.name })), ...(create ? [{ key: "+new", text: create, label: `Create “${create}”` }] : [])] : [];
  useEffect(() => { if (active >= 0) document.getElementById(`${id}-${active}`)?.scrollIntoView({ block: "nearest" }); }, [active, id]);
  const listOpen = shown.length > 0;
  useLayoutEffect(() => {
    if (!listOpen) return;
    const place = () => { if (inputRef.current) setPlacement(listPlacement(inputRef.current.getBoundingClientRect(), window.innerHeight)); };
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => { window.removeEventListener("scroll", place, true); window.removeEventListener("resize", place); };
  }, [listOpen]);
  const choose = (text: string) => { onChange(text); setOpen(false); setActive(-1); };
  return <span className={`relative block min-w-0 ${className}`}>
    <input ref={inputRef} role="combobox" aria-label={label} aria-expanded={shown.length > 0} aria-controls={`${id}-list`} aria-autocomplete="list" aria-activedescendant={active >= 0 ? `${id}-${active}` : undefined}
      autoComplete="off" value={value} maxLength={100} placeholder={placeholder} disabled={disabled} suppressHydrationWarning
      className="h-10 w-full rounded-lg border border-input bg-card px-3 text-sm text-foreground outline-none focus:border-foreground lg:h-9"
      onChange={event => { onChange(event.target.value); setOpen(true); setActive(-1); }}
      onFocus={event => { event.target.select(); setOpen(true); }}
      onBlur={() => { setOpen(false); setActive(-1); }}
      onKeyDown={event => {
        if (event.key === "Escape" && open) { event.preventDefault(); event.stopPropagation(); setOpen(false); setActive(-1); }
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault(); setOpen(true);
          const step = event.key === "ArrowDown" ? 1 : -1;
          if (shown.length) setActive(current => Math.max(0, Math.min(shown.length - 1, current + step)));
        }
        if (event.key === "Enter" && shown[active]) { event.preventDefault(); choose(shown[active].text); }
      }} />
    <ul id={`${id}-list`} role="listbox" aria-label={label} hidden={!shown.length} style={placement} className="z-30 min-w-48 overflow-auto rounded-lg border border-border bg-card py-1 text-sm text-foreground shadow-lg">
      {shown.map((option, index) => <li key={option.key} id={`${id}-${index}`} role="option" aria-selected={index === active}
        className={`cursor-pointer px-3 py-2 hover:bg-muted ${index === active ? "bg-muted" : ""} ${option.key === "+new" ? "font-medium text-brand" : ""}`}
        onMouseDown={event => { event.preventDefault(); choose(option.text); }}>{option.label}</li>)}
    </ul>
  </span>;
}

const COMMON = ["EUR", "USD", "GBP", "CHF", "JPY", "CAD", "AUD", "SEK", "NOK", "DKK", "PLN", "INR", "CNY"];
const field = `${control} w-full`;
export type CurrencyOption = { code: string; name: string; label: string };
export function currencyOptions(locale = "en"): CurrencyOption[] {
  const names = new Intl.DisplayNames([locale], { type: "currency" });
  const codes = [...COMMON, ...supportedCurrencies().filter(code => !COMMON.includes(code))];
  return codes.map(code => { const name = names.of(code) ?? code; return { code, name, label: name === code ? code : `${code} · ${name}` }; });
}
export function matchCurrencies(options: CurrencyOption[], text: string) {
  const query = text.trim().toLowerCase();
  if (!query) return options;
  const byCode = options.filter(option => option.code.toLowerCase().startsWith(query));
  return [...byCode, ...options.filter(option => !byCode.includes(option) && option.label.toLowerCase().includes(query))];
}
export function currencyCode(options: CurrencyOption[], text: string) {
  return options.find(option => option.label === text)?.code ?? text.trim().toUpperCase();
}
export function CurrencySelect({ name, label, defaultValue = "", locale, onChange, className = "" }: {
  name: string; label: string; defaultValue?: string; locale?: string; onChange?: (code: string) => void; className?: string;
}) {
  const id = useId();
  const [options] = useState(() => currencyOptions(locale));
  const known = (code: string) => options.find(option => option.code === code);
  const [text, setText] = useState(known(defaultValue)?.label ?? defaultValue);
  const [saved, setSaved] = useState(defaultValue);
  if (defaultValue !== saved) { setSaved(defaultValue); setText(known(defaultValue)?.label ?? defaultValue); }
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const code = currencyCode(options, text);
  const shown = open ? (options.some(option => option.label === text) ? options : matchCurrencies(options, text)) : [];
  useEffect(() => { if (active >= 0) document.getElementById(`${id}-${active}`)?.scrollIntoView({ block: "nearest" }); }, [active, id]);
  const type = (next: string) => { setText(next); setOpen(true); setActive(-1); onChange?.(currencyCode(options, next)); };
  const choose = (option: CurrencyOption) => { setText(option.label); setOpen(false); setActive(-1); onChange?.(option.code); };
  return <span className={cn("relative block w-full", className)}>
    <input type="hidden" name={name} value={code} />
    <input role="combobox" aria-label={label} aria-expanded={shown.length > 0} aria-controls={`${id}-list`} aria-autocomplete="list" aria-activedescendant={active >= 0 ? `${id}-${active}` : undefined}
      autoComplete="off" required value={text} className={field} suppressHydrationWarning
      onChange={event => type(event.target.value)}
      onFocus={event => { event.target.select(); setOpen(true); }}
      onBlur={() => { const match = known(code); if (match) setText(match.label); setOpen(false); setActive(-1); }}
      onKeyDown={event => {
        if (event.key === "Escape") setOpen(false);
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault(); setOpen(true);
          const step = event.key === "ArrowDown" ? 1 : -1;
          if (shown.length) setActive(current => Math.max(0, Math.min(shown.length - 1, current + step)));
        }
        if (event.key === "Enter" && shown[active]) { event.preventDefault(); choose(shown[active]); }
      }} />
    <ul id={`${id}-list`} role="listbox" aria-label={label} hidden={!shown.length} className="absolute z-20 mt-1 max-h-56 w-full overflow-auto rounded-[10px] border border-border bg-card py-1 text-sm text-foreground shadow-lg">
      {shown.map((option, index) => <li key={option.code} id={`${id}-${index}`} role="option" aria-selected={index === active}
        className={`cursor-pointer px-3 py-2 hover:bg-muted ${index === active ? "bg-muted" : ""}`}
        onMouseDown={event => { event.preventDefault(); choose(option); }}>{option.label}</li>)}
    </ul>
    {!open && text.trim() && !known(code) && <span role="alert" className="mt-1 block text-xs text-danger">Pick a currency from the list.</span>}
  </span>;
}
