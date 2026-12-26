"use client";

import { Check, History, Menu, Palette, Plus, Redo2, Undo2, type LucideIcon, ArrowUp, Square, X, Bookmark, Download, Search, Upload } from "lucide-react";
import { cn } from "@/lib/utils";
import { NavEditor } from "./nav-editor";
import { useCustomize, type Panel, useEditData } from "./provider";
import { useWindowEvent, useAppEvent } from "@/lib/use-polling";
import Link from "next/link";
import { useRef, useState, useEffect, type ReactNode } from "react";
import { useChatRequest } from "@/lib/ai/use-chat-request";
import { type Customization, CUSTOMIZE_TOOL, APPEARANCES, CHART_STYLES, CORNERS, DENSITIES, NUMBER_SIZES, PAGE_ICON_NAMES, ownPageHref, TEXT_SIZES, type Font, type Look, type PageIcon, pagePlaces, resolvePage, READY_CARD_IDS, READY_CARDS, type ReadyCardId, pageInfo, pageOfPath, sectionInfo } from "@/lib/customize/layout";
import { usePathname, useRouter } from "next/navigation";
import { control, outlineButton, primaryButton } from "@/components/form-styles";
import { PAGE_ICONS } from "@/components/app-shell";
import { categoryStyle } from "@/lib/category-style";
import { importLook, makeReadyCard, nameVersion } from "@/lib/customize/actions";
import { toHex, buildPalette, PRESET_IDS, presetOf, PRESETS } from "@/lib/customize/look";
import type { LookChange } from "@/lib/customize/apply";
import { Choice } from "./section-tools";

const PANELS: [Panel, string, LucideIcon][] = [["look", "Look", Palette], ["add", "Add", Plus], ["menu", "Menu", Menu], ["history", "History", History]];
const icon = "grid size-9 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-30 max-lg:size-10";
const typing = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) && (target as HTMLInputElement).type !== "color"));
export function Editor() {
  const { panel, openPanel, pointed, point, undo, redo, canUndo, canRedo, setEditing } = useCustomize();
  useWindowEvent("keydown", event => {
    if (event.defaultPrevented) return;
    if (event.key === "Escape") {
      if (document.querySelector("dialog:modal")) return;
      event.preventDefault();
      if (typing(event.target)) (event.target as HTMLElement).blur(); else if (pointed) point(null); else if (panel) openPanel(null); else setEditing(false);
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z" && !typing(event.target)) { event.preventDefault(); if (event.shiftKey) redo(); else undo(); }
  });
  return <div style={{ viewTransitionName: "customize-dock" }} className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex flex-col items-center lg:bottom-6 lg:gap-2 lg:left-59 lg:right-2 lg:[html[data-ai-panel]_&]:right-114">
    {panel === "look" && <PanelFrame title="Look"><LookPanel /></PanelFrame>}
    {panel === "add" && <PanelFrame title="Add"><AddPanel /></PanelFrame>}
    {panel === "menu" && <PanelFrame title="Menu"><NavEditor /></PanelFrame>}
    {panel === "history" && <PanelFrame title="History"><HistoryPanel /></PanelFrame>}
    <div role="toolbar" aria-label="Customize" className={cn("pointer-events-auto flex w-full items-center gap-1 border border-border bg-card p-1.5 shadow-[0_16px_48px_-12px_rgb(0_0_0/0.35)] max-lg:flex-wrap max-lg:border-x-0 max-lg:border-b-0 max-lg:px-3 max-lg:pb-[calc(0.5rem+env(safe-area-inset-bottom))] lg:w-[min(760px,calc(100%-3rem))] lg:rounded-2xl", !panel && "max-lg:rounded-t-2xl")}>
      {PANELS.map(([id, label, Icon]) => <button key={id} type="button" aria-pressed={panel === id} onClick={() => openPanel(panel === id ? null : id)}
        className={cn("flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium transition-colors max-lg:order-2 max-lg:h-10", id === "menu" && "lg:hidden", panel === id ? "bg-foreground text-background" : "hover:bg-muted")}><Icon className="size-4" aria-hidden="true" /><span className="max-sm:sr-only">{label}</span></button>)}
      <MakeIt />
      <button type="button" aria-label="Undo" title="Undo" disabled={!canUndo} onClick={undo} className={cn(icon, "max-lg:order-2 max-lg:ml-auto")}><Undo2 className="size-4" aria-hidden="true" /></button>
      <button type="button" aria-label="Redo" title="Redo" disabled={!canRedo} onClick={redo} className={cn(icon, "max-lg:order-2")}><Redo2 className="size-4" aria-hidden="true" /></button>
      <button type="button" onClick={() => setEditing(false)} className="flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3.5 text-[13px] font-medium text-primary-foreground hover:opacity-90 max-lg:order-2 max-lg:h-10"><Check className="size-4" aria-hidden="true" />Done</button>
    </div>
  </div>;
}

const MAKE_EVENT = "moneo-make-it";
const IDEAS = ["Darker and warmer", "Bigger numbers", "Square corners, tighter spacing", "A page for my next trip"];
const IDEAS_HERE = ["Put this at the top", "Make this half width", "Hide this"];
type Outcome = { text: string; before?: Customization; failed?: string; conversation?: string };
const makeIt = (wish: string) => { window.dispatchEvent(new CustomEvent(MAKE_EVENT, { detail: wish })); };
const showsItOnTheNextVisit = () => undefined;
const plain = (answer: string) => answer.replace(/[*_`#>]/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").trim();
function MakeIt() {
  const { pointed, point, openPanel, now, hush, sync, putBack, document: customization } = useCustomize();
  const { send, cancel, busy } = useChatRequest();
  const [text, setText] = useState(""), [doing, setDoing] = useState(""), [outcome, setOutcome] = useState<Outcome | null>(null), [settled, setSettled] = useState(customization);
  const conversation = useRef<string | null>(null);
  const run = async (wish: string) => {
    const message = wish.trim();
    if (!message || busy) return;
    const before = now(), id = conversation.current ??= crypto.randomUUID();
    setText(""); setOutcome(null); openPanel(null); setDoing(message);
    hush(true);
    let failed = "";
    const answer = await send({ conversationId: id, message, context: { path: window.location.pathname + window.location.search, customizing: true, ...pointed && { about: { kind: "section", id: `${pointed.page}/${pointed.section}`, label: pointed.label } } } },
      event => { if (event.type === "tool" && event.name === CUSTOMIZE_TOOL && event.state === "running" && event.input && typeof event.input === "object" && "build_cards" in event.input) setDoing("Building the card"); },
      problem => { failed = problem; });
    await sync().catch(showsItOnTheNextVisit);
    hush(false);
    const after = now(), changed = JSON.stringify(after) !== JSON.stringify(before);
    setSettled(after);
    if (failed) setText(message);
    if (answer || failed || changed) setOutcome({ text: failed || plain(answer?.answer ?? "") || "Done", ...changed && { before }, ...failed && { failed: message }, ...answer && { conversation: id } });
  };
  useAppEvent<string>(MAKE_EVENT, wish => { void run(wish); });
  const shown = outcome && (outcome.failed || !outcome.before || settled === customization) ? outcome : null;
  const ideas = pointed ? IDEAS_HERE : IDEAS;
  return <form onSubmit={event => { event.preventDefault(); void run(text); }} className="group/make relative flex min-w-0 flex-1 items-center gap-1.5 rounded-lg bg-muted pl-2 pr-1 focus-within:ring-2 focus-within:ring-brand max-lg:order-1 max-lg:mb-1 max-lg:basis-full lg:mx-1">
    {shown && <div role={shown.failed ? "alert" : "status"} className="absolute inset-x-0 bottom-[calc(100%+0.875rem)] flex items-center gap-2 rounded-xl border border-border bg-card py-2 pl-3.5 pr-2 text-[13.5px] shadow-[0_16px_48px_-12px_rgb(0_0_0/0.35)] motion-safe:animate-[toast-in_0.2s_ease-out] lg:-inset-x-10">
      <p className={cn("max-h-24 min-w-0 flex-1 overflow-y-auto", shown.failed && "text-danger")}>{shown.text}</p>
      {shown.before ? <><button type="button" onClick={() => { if (shown.before) putBack(shown.before); setOutcome(null); }} className="h-8 shrink-0 rounded-lg px-3 text-[13px] font-medium hover:bg-muted max-lg:h-10">Undo</button>
        <button type="button" onClick={() => setOutcome(null)} className="h-8 shrink-0 rounded-lg bg-foreground px-3 text-[13px] font-medium text-background max-lg:h-10">Keep</button></>
        : <>{shown.conversation && <Link href={`/ai?conversation=${shown.conversation}`} className="grid h-8 shrink-0 place-items-center rounded-lg px-3 text-[13px] font-medium hover:bg-muted max-lg:h-10">Open chat</Link>}
          <button type="button" aria-label="Dismiss" onClick={() => setOutcome(null)} className="grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-muted max-lg:size-10"><X className="size-4" aria-hidden="true" /></button></>}
    </div>}
    {!busy && !shown && !text && <ul aria-label="Ideas" className="absolute bottom-[calc(100%+0.875rem)] -inset-x-3 hidden gap-1.5 max-lg:overflow-x-auto max-lg:px-3 max-lg:pb-1 lg:-inset-x-40 lg:justify-center group-focus-within/make:flex">
      {ideas.map(idea => <li key={idea}><button type="button" onClick={() => void run(idea)} className="h-8 whitespace-nowrap rounded-full border border-border bg-card px-3 text-[13px] shadow-md hover:bg-muted max-lg:h-10">{idea}</button></li>)}</ul>}
    {pointed && <span className="flex h-6 max-w-36 shrink-0 items-center gap-1 rounded-md bg-background pl-2 pr-1 text-xs font-medium"><span className="truncate">{pointed.label}</span><button type="button" aria-label="Clear selection" onClick={() => point(null)} className="grid size-4 place-items-center rounded text-muted-foreground hover:text-foreground"><X className="size-3" aria-hidden="true" /></button></span>}
    {busy ? <p role="status" className="flex h-9 min-w-0 flex-1 items-center text-sm text-muted-foreground max-lg:h-10"><span className="truncate motion-safe:animate-pulse">{doing}…</span></p>
      : <input value={text} onChange={event => setText(event.target.value)} aria-label="Ask for a change" placeholder={pointed ? "Make this…" : "Make it…"} maxLength={1000} className="h-9 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground max-lg:h-10 max-lg:text-base" />}
    {busy ? <button type="button" aria-label="Stop" title="Stop" onClick={() => void cancel()} className="grid size-7 shrink-0 place-items-center rounded-md bg-foreground text-background"><Square className="size-3 fill-current" aria-hidden="true" /></button>
      : <button aria-label="Ask" disabled={!text.trim()} className="grid size-7 shrink-0 place-items-center rounded-md bg-foreground text-background disabled:opacity-25"><ArrowUp className="size-4" aria-hidden="true" /></button>}
  </form>;
}

const FONT_NAMES: [Font, string, string][] = [["hanken", "Hanken", "var(--font-hanken)"], ["inter", "Inter", "var(--font-inter)"], ["figtree", "Figtree", "var(--font-figtree)"], ["serif", "Serif", "var(--font-serif-text)"], ["mono", "Mono", "var(--font-mono-text)"], ["system", "System", "system-ui"]];
const APPEARANCE_NAMES = { light: "Light", dark: "Dark", system: "Auto" } as const;
const title = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const choiceNow = () => document.documentElement.dataset.themeChoice ?? "system";
const themeNow = () => document.documentElement.dataset.theme === "dark" ? "dark" as const : "light" as const;
function PanelFrame({ title: heading, children }: { title: string; children: ReactNode }) {
  const { openPanel } = useCustomize();
  return <section aria-label={heading} className="pointer-events-auto flex max-h-[min(100dvh-10rem,720px)] w-full flex-col overflow-hidden border border-border bg-card shadow-[0_16px_48px_-12px_rgb(0_0_0/0.35)] max-lg:max-h-[52dvh] max-lg:rounded-t-2xl max-lg:border-x-0 max-lg:border-b-0 lg:mr-6 lg:w-86 lg:self-end lg:rounded-2xl">
    <div className="flex shrink-0 items-center justify-between py-2.5 pl-4 pr-2.5"><h2 className="text-sm font-semibold">{heading}</h2><button type="button" aria-label={`Close ${heading}`} onClick={() => openPanel(null)} className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"><X className="size-4" aria-hidden="true" /></button></div>
    <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 pt-1">{children}</div>
  </section>;
}
function Row({ label, children }: { label: string; children: ReactNode }) {
  return <div role="group" aria-label={label} className="flex min-h-9 items-center justify-between gap-4"><span className="shrink-0 text-[13px] text-muted-foreground">{label}</span><div className="flex flex-wrap justify-end gap-1">{children}</div></div>;
}
function Swatch({ label, value, onChange, onClear }: { label: string; value: string; onChange: (value: string) => void; onClear?: () => void }) {
  return <span className="flex items-center gap-1.5">{onClear && <button type="button" onClick={onClear} aria-label={`Reset ${label}`} className="grid size-6 place-items-center rounded text-subtle hover:text-foreground"><X className="size-3.5" aria-hidden="true" /></button>}
    <input type="color" aria-label={label} value={value} onChange={event => onChange(event.target.value)} className="size-7 cursor-pointer appearance-none rounded-full border border-input bg-transparent p-0 [&::-moz-color-swatch]:rounded-full [&::-moz-color-swatch]:border-0 [&::-webkit-color-swatch-wrapper]:p-0.5 [&::-webkit-color-swatch]:rounded-full [&::-webkit-color-swatch]:border-0" /></span>;
}
function LookPanel() {
  const { document: customization, change, notes, say, adopt } = useCustomize(), { look } = customization;
  const [theme, setTheme] = useState(themeNow);
  const { data } = useEditData();
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const watcher = new MutationObserver(() => setTheme(themeNow()));
    watcher.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => watcher.disconnect();
  }, []);
  const set = (changes: LookChange, still?: boolean) => change([{ op: "look", set: changes }], { still });
  const { palette } = buildPalette(look, theme);
  const pick = <Value extends string>(key: "corners" | "density" | "text" | "numbers" | "charts", choices: readonly Value[], standard: Value) => choices.map(choice => <Choice key={choice} on={(look[key] ?? standard) === choice} onClick={() => set({ [key]: choice === standard ? null : choice } as LookChange)}>{title(choice)}</Choice>);
  const download = () => {
    const link = document.createElement("a"), url = URL.createObjectURL(new Blob([JSON.stringify({ moneoLook: 1, look }, null, 2)], { type: "application/json" }));
    Object.assign(link, { href: url, download: "moneo-look.json" });
    link.click();
    URL.revokeObjectURL(url);
  };
  const open = async (chosen: File) => {
    const result = await importLook(await chosen.text()).catch(() => ({ error: "That file could not be opened" }));
    if ("error" in result) say(result.error); else adopt(result.state);
  };
  return <div className="grid gap-4">
    <div className="grid grid-cols-4 gap-2">{PRESET_IDS.map(id => <PresetTile key={id} id={id} theme={theme} on={presetOf(look) === id} onClick={() => change([{ op: "preset", preset: id }])} />)}</div>
    <div className="grid gap-1.5">
      <Row label="Theme">{APPEARANCES.map(choice => <Choice key={choice} on={(look.appearance ?? choiceNow()) === choice} onClick={() => set({ appearance: choice })}>{APPEARANCE_NAMES[choice]}</Choice>)}</Row>
      <Row label="Background"><Swatch label="Background" value={palette.background} onChange={canvas => set({ canvas }, true)} onClear={look.canvas ? () => set({ canvas: null }) : undefined} /></Row>
      <Row label="Accent"><Swatch label="Accent" value={palette.primary} onChange={accent => set({ accent }, true)} onClear={look.accent ? () => set({ accent: null }) : undefined} /></Row>
      {notes.length > 0 && <p role="status" className="text-xs text-muted-foreground">{notes[0]}</p>}
    </div>
    <div role="group" aria-label="Font" className="grid grid-cols-3 gap-1">{FONT_NAMES.map(([id, name, family]) => <button key={id} type="button" aria-pressed={(look.font ?? "hanken") === id} onClick={() => set({ font: id === "hanken" ? null : id })} style={{ fontFamily: family }} className={cn("h-9 rounded-md text-[13.5px] transition-colors", (look.font ?? "hanken") === id ? "bg-foreground text-background" : "bg-muted hover:bg-accent")}>{name}</button>)}</div>
    <div className="grid gap-1.5">
      <Row label="Corners">{pick("corners", CORNERS, "soft")}</Row>
      <Row label="Spacing">{pick("density", DENSITIES, "normal")}</Row>
      <Row label="Charts">{pick("charts", CHART_STYLES, "normal")}</Row>
      <Row label="Text">{pick("text", TEXT_SIZES, "normal")}</Row>
      <Row label="Numbers">{pick("numbers", NUMBER_SIZES, "normal")}</Row>
    </div>
    {data && data.categories.length > 0 && <details><summary className="cursor-pointer text-[13px] text-muted-foreground hover:text-foreground">Categories</summary><div className="mt-1 grid">{data.categories.map(name => <Row key={name} label={name}><CategorySwatch name={name} look={look} onChange={(value, still) => set({ categories: { [name]: value } }, still)} /></Row>)}</div></details>}
    <div className="flex gap-1 border-t border-border pt-3">
      <button type="button" onClick={() => change([{ op: "reset", what: "look" }], { say: "Reset the look" })} className="mr-auto h-8 rounded-md px-2 text-[13px] text-muted-foreground hover:bg-muted hover:text-foreground">Reset look</button>
      <button type="button" onClick={() => file.current?.click()} aria-label="Open a look file" title="Open a look file" className="grid size-8 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"><Upload className="size-4" aria-hidden="true" /></button>
      <button type="button" onClick={download} aria-label="Save as a file" title="Save as a file" className="grid size-8 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"><Download className="size-4" aria-hidden="true" /></button>
      <input ref={file} type="file" accept="application/json,.json" hidden onChange={event => { const chosen = event.target.files?.[0]; event.target.value = ""; if (chosen) void open(chosen); }} />
    </div>
  </div>;
}
function CategorySwatch({ name, look, onChange }: { name: string; look: Look; onChange: (value: string | null, still?: boolean) => void }) {
  const own = Object.entries(look.categories ?? {}).find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1];
  return <Swatch label={`${name} color`} value={own ?? toHex({ l: 0.62, c: 0.15, h: categoryStyle(name).hue })} onChange={value => onChange(value, true)} onClear={own ? () => onChange(null) : undefined} />;
}
function PresetTile({ id, theme, on, onClick }: { id: string; theme: "light" | "dark"; on: boolean; onClick: () => void }) {
  const preset = PRESETS[id];
  if (!preset) return null;
  const { palette: colors } = buildPalette(preset.look, theme), radius = { square: 0, soft: 6, round: 12 }[preset.look.corners ?? "soft"];
  return <button type="button" aria-pressed={on} onClick={onClick} className="group/tile grid gap-1 text-center text-xs">
    <span aria-hidden="true" style={{ background: colors.background, borderRadius: radius + 2, color: colors.foreground, fontFamily: FONT_NAMES.find(([font]) => font === (preset.look.font ?? "hanken"))?.[2] }} className={cn("grid h-14 content-between border border-border p-2 text-left ring-offset-2 ring-offset-card transition-shadow group-hover/tile:ring-1 group-hover/tile:ring-input", on && "ring-2 ring-foreground group-hover/tile:ring-2 group-hover/tile:ring-foreground")}>
      <span className="text-[15px] font-semibold leading-none">Aa</span>
      <span className="flex gap-1"><span className="h-2 flex-1" style={{ background: colors.primary, borderRadius: radius / 2 }} /><span className="h-2 w-3" style={{ background: colors.highlight, borderRadius: radius / 2 }} /></span></span>
    <span className={on ? "font-medium" : "text-muted-foreground"}>{preset.name}</span></button>;
}
function AddPanel() {
  const { document: customization, change, pointed, openPanel, say } = useCustomize(), router = useRouter(), page = pageOfPath(usePathname());
  const { data, reload } = useEditData();
  const [making, setMaking] = useState<ReadyCardId | null>(null), [search, setSearch] = useState(""), [wish, setWish] = useState(""), [name, setName] = useState(""), [icon, setIcon] = useState<PageIcon>("grid");
  const placed = page ? resolvePage(page, customization) : [], hidden = placed.filter(section => section.hidden);
  const cards = (data?.cards ?? []).filter(card => !placed.some(section => section.id === card.section) && card.title.toLowerCase().includes(search.trim().toLowerCase()));
  const label = page ? pageInfo(page)?.label ?? customization.own.find(own => `own:${own.id}` === page)?.title ?? "this page" : null;
  const after = pointed && pointed.page === page ? pointed.section : placed.at(-1)?.id;
  const ready = READY_CARD_IDS.filter(id => !data?.cards.some(card => card.title === READY_CARDS[id].title) && READY_CARDS[id].title.toLowerCase().includes(search.trim().toLowerCase()));
  const many = page && pagePlaces(page).length > 1, beside = placed.findLast(section => !section.hidden)?.place === "left" ? "right" : "left";
  const add = (section: string, title: string, rows?: number, half?: boolean) => { if (page) change([{ op: "place", page, section, place: many && pointed?.page === page ? undefined : many && half ? beside : "wide", rows, ...after && { after } }], { say: `Added ${title}` }); };
  const make = async (id: ReadyCardId) => {
    setMaking(id);
    const made = await makeReadyCard(id).catch(() => ({ error: "The card could not be made; try again" }));
    setMaking(null);
    if ("error" in made) say(made.error); else { add(made.section, READY_CARDS[id].title, READY_CARDS[id].rows, READY_CARDS[id].half); reload(); }
  };
  const addPage = () => {
    const wanted = name.trim();
    if (!wanted) return;
    const before = new Set(customization.own.map(own => own.id));
    change([{ op: "add_page", title: wanted, icon }], { then: next => { const made = next.own.find(own => !before.has(own.id)); if (made) router.push(ownPageHref(made.id)); } });
    setName("");
    openPanel(null);
  };
  return <div className="grid gap-5">
    {page && <div className="grid gap-2"><h3 className="text-[13px] text-muted-foreground">On {label}</h3>
      {hidden.length > 0 && <div className="flex flex-wrap gap-1">{hidden.map(section => <button key={section.id} type="button" onClick={() => change([{ op: "show", page, section: section.id }])} className="h-7 rounded-md border border-input px-2.5 text-[12.5px] font-medium hover:bg-muted max-lg:h-9">{sectionInfo(page, section.id)?.label ?? "Card"}</button>)}</div>}
      <form onSubmit={event => { event.preventDefault(); if (!wish.trim()) return; makeIt(`Add a card to ${label}: ${wish.trim()}`); setWish(""); }} className="flex gap-2"><input value={wish} onChange={event => setWish(event.target.value)} aria-label="Describe a new card" placeholder="Describe a new card" maxLength={600} className={cn(control, "min-w-0 flex-1")} /><button disabled={!wish.trim()} className={cn(primaryButton, "disabled:opacity-40")}>Make it</button></form>
      {(data?.cards.length ?? 0) + ready.length > 12 && <label className="flex items-center gap-2 rounded-lg bg-muted px-2.5"><Search className="size-4 text-muted-foreground" aria-hidden="true" /><input value={search} onChange={event => setSearch(event.target.value)} aria-label="Search cards" placeholder="Search cards" className="h-9 min-w-0 flex-1 bg-transparent text-sm outline-none" /></label>}
      {data && (cards.length > 0 || ready.length > 0) && <ul className="-mx-2">
        {cards.slice(0, 40).map(card => <li key={card.section}><button type="button" onClick={() => { const known = Object.values(READY_CARDS).find(item => item.title === card.title); add(card.section, card.title, known?.rows, known?.half); }} className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2 text-left text-[13.5px] hover:bg-muted disabled:opacity-60 max-lg:min-h-11"><span className="min-w-0 flex-1 truncate">{card.title}</span><Plus className="size-3.5 text-subtle" aria-hidden="true" /></button></li>)}
        {ready.map(id => <li key={id}><button type="button" disabled={making !== null} onClick={() => void make(id)} className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2 text-left text-[13.5px] hover:bg-muted disabled:opacity-60 max-lg:min-h-11"><span className="min-w-0 flex-1 truncate">{READY_CARDS[id].title}</span>{making === id ? <span role="status" className="text-xs text-muted-foreground">Adding…</span> : <Plus className="size-3.5 text-subtle" aria-hidden="true" />}</button></li>)}</ul>}
    </div>}
    <form onSubmit={event => { event.preventDefault(); addPage(); }} className="grid gap-2"><h3 className="text-[13px] text-muted-foreground">New page</h3>
      <div className="flex gap-2"><input value={name} onChange={event => setName(event.target.value)} aria-label="Page name" placeholder="Name" maxLength={40} className={cn(control, "min-w-0 flex-1")} /><button disabled={!name.trim()} className={cn(outlineButton, "disabled:opacity-40")}>Create</button></div>
      <div role="group" aria-label="Icon" className="flex flex-wrap gap-0.5">{PAGE_ICON_NAMES.map(option => { const Icon = PAGE_ICONS[option]; return <button key={option} type="button" aria-label={option} aria-pressed={icon === option} onClick={() => setIcon(option)} className={cn("grid size-8 place-items-center rounded-md", icon === option ? "bg-foreground text-background" : "text-muted-foreground hover:bg-muted")}><Icon className="size-4" aria-hidden="true" /></button>; })}</div></form>
  </div>;
}
function HistoryPanel() {
  const { version, restore, change, document: customization } = useCustomize(), page = pageOfPath(usePathname()), { data, reload } = useEditData(version);
  const [naming, setNaming] = useState<number | null>(null), [problem, setProblem] = useState<string | null>(null);
  const when = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const save = async (at: number, name: string) => { setNaming(null); const { error } = await nameVersion(at, name.trim() || null).catch(() => ({ error: "The name could not be saved; try again" })); setProblem(error ?? null); reload(); };
  const reset = (label: string, run: () => void) => <button key={label} type="button" onClick={run} className="h-8 rounded-md border border-input px-2.5 text-[13px] hover:bg-muted max-lg:h-10">{label}</button>;
  return <div className="grid grid-cols-1 gap-4">
    {problem && <p role="alert" className="text-[13px] text-danger">{problem}</p>}
    {data?.versions.length === 0 && <p className="text-[13px] text-muted-foreground">No changes yet.</p>}
    <ul className="-mx-2">{data?.versions.map(item => <li key={item.version} className="group/version flex items-center rounded-lg hover:bg-muted">
      {naming === item.version ? <form onSubmit={event => { event.preventDefault(); void save(item.version, String(new FormData(event.currentTarget).get("name") ?? "")); }} className="flex flex-1 gap-1 p-1"><input name="name" autoFocus defaultValue={item.name ?? ""} aria-label="Version name" placeholder="Name" maxLength={60} className={cn(control, "min-w-0 flex-1")} /><button className={outlineButton}>Save</button></form> : <>
        <button type="button" disabled={item.version === version} onClick={() => restore(item.version)} className="flex min-h-11 min-w-0 flex-1 items-center gap-2 px-2 text-left text-[13.5px]"><span className="min-w-0 flex-1"><span className={cn("block truncate", item.name && "font-semibold")}>{item.name ?? item.summary}</span><span className="block text-xs text-muted-foreground">{when.format(new Date(item.at))}{item.source === "ai" ? " · Moneo" : ""}</span></span>
          <span className="shrink-0 text-xs text-muted-foreground">{item.version === version ? "Now" : <span className="opacity-0 group-focus-within/version:opacity-100 group-hover/version:opacity-100 max-lg:opacity-100">Go back</span>}</span></button>
        <button type="button" onClick={() => setNaming(item.version)} aria-label={`Name “${item.name ?? item.summary}”`} title="Name and keep" className="grid size-9 shrink-0 place-items-center text-subtle hover:text-foreground"><Bookmark className={cn("size-4", item.name && "fill-current text-foreground")} aria-hidden="true" /></button></>}
    </li>)}</ul>
    <div role="group" aria-label="Reset" className="flex flex-wrap items-center gap-1.5 border-t border-border pt-3"><span className="mr-auto text-[13px] text-muted-foreground">Reset</span>
      {page && customization.pages[page] && reset("This page", () => change([{ op: "reset", what: "page", page }], { say: "Reset this page" }))}
      {reset("Look", () => change([{ op: "reset", what: "look" }], { say: "Reset the look" }))}
      {reset("Menu", () => change([{ op: "reset", what: "sidebar" }], { say: "Reset the menu" }))}
      {reset("Everything", () => change([{ op: "reset", what: "all" }], { say: "Back to the standard app" }))}</div>
  </div>;
}
