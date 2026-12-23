"use client";

import { Eye, EyeOff } from "lucide-react";
import { useState } from "react";
import { useCustomize } from "@/components/customize/provider";
import { IntentLink } from "@/components/intent-link";
import { activeItem, sectionOf, settings } from "@/components/nav-items";
import { ownPageId } from "@/lib/customize/document";
import { isTab } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import { ScrollToCurrent } from "./scroll-to-current";

export function PageTitle({ path, title, back }: { path: string; title?: string; back?: { label: string; href: string } }) {
  const { document: customization, editing, change } = useCustomize(), { labels = {}, hidden = [] } = customization.nav;
  const [naming, setNaming] = useState(false);
  const current = activeItem(path), section = sectionOf(current), own = customization.own.find(page => path === `/p/${page.id}`);
  const tabs = !title && !back ? section?.tabs?.filter(tab => editing || tab === current || !hidden.includes(tab.id)) : undefined;
  const id = own ? ownPageId(own.id) : !title && !back && section !== settings ? current?.id : undefined;
  const text = own?.title ?? title ?? (current && (labels[current.id] ?? current.label));
  const rename = (name: string) => { setNaming(false); if (id && name.trim() !== text) change([{ op: "nav", rename: { [id]: name.trim() || null } }]); };
  const heading = editing && id ? naming
    ? <input autoFocus defaultValue={text} maxLength={40} aria-label="Page name" size={Math.max(8, (text?.length ?? 0) + 2)} onFocus={event => event.target.select()} onBlur={event => rename(event.target.value)}
        onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); if (event.key === "Escape") { event.preventDefault(); setNaming(false); } }} className="page-title -mx-1.5 max-w-full rounded-md bg-muted px-1.5 outline-none ring-1 ring-input" />
    : <button type="button" onClick={() => setNaming(true)} aria-label={`Rename ${text}`} title="Rename" className="page-title -mx-1.5 rounded-md px-1.5 outline-1 outline-dashed outline-input transition-colors hover:bg-muted">{text}</button>
    : text;
  if (!tabs || tabs.length < 2) return <h1 data-part="page-title" className="page-title min-w-0 break-words">{back && <><IntentLink href={back.href} className="text-muted-foreground/60 transition-colors hover:text-foreground">{back.label}</IntentLink><span aria-hidden="true" className="mx-2 font-normal text-muted-foreground/40">/</span></>}{heading}</h1>;
  return <ScrollToCurrent label={section && (labels[section.id] ?? section.label)} className="-ml-5 min-w-0 grow basis-52 overflow-x-auto py-1 pl-5 sm:-ml-2 sm:pl-2"><ul className="flex w-max items-baseline gap-5">
    {tabs.map(tab => { const off = hidden.includes(tab.id), name = labels[tab.id] ?? tab.label; return <li key={tab.href} className="flex items-center gap-1">
      {tab === current ? <h1 data-part="page-title" className="page-title"><span aria-current="page">{heading}</span></h1>
        : <IntentLink href={tab.href} className={cn("page-title text-muted-foreground/60 transition-colors hover:text-foreground", off && "line-through decoration-1")}>{name}</IntentLink>}
      {editing && isTab(tab.id) && !naming && <button type="button" aria-label={off ? `Show ${name}` : `Hide ${name}`} title={off ? "Show" : "Hide"} onClick={() => change([{ op: "nav", [off ? "show" : "hide"]: [tab.id] }], off ? undefined : { say: `Hid ${name}` })} className="grid size-6 place-items-center rounded-md text-subtle hover:bg-muted hover:text-foreground max-lg:size-9">{off ? <EyeOff className="size-3.5" aria-hidden="true" /> : <Eye className="size-3.5" aria-hidden="true" />}</button>}</li>; })}
  </ul></ScrollToCurrent>;
}
