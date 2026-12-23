import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { IntentLink } from "@/components/intent-link";
import { ScrollToCurrent } from "./scroll-to-current";
import { activeItem, sectionOf } from "@/components/nav-items";

export function Page({ children, className, width = "max-w-[1180px]" }: { children: ReactNode; className?: string; width?: string }) {
  return <main data-part="page" className={cn("mx-auto w-full px-5 pb-16 pt-3 sm:px-8 lg:px-10 lg:pt-9 lg:[html:not([data-ai-panel]):has([data-inspector])_&]:mr-112 lg:[html:not([data-ai-panel]):has([data-inspector])_&]:w-auto", width, className)}>{children}</main>;
}

export function PageHeader({ path, title, back, actions, meta }: { path: string; title?: string; back?: { label: string; href: string }; actions?: ReactNode; meta?: ReactNode }) {
  const current = activeItem(path);
  const tabs = !title && !back ? sectionOf(current)?.tabs : undefined;
  return <header className="mb-6 flex min-h-9 flex-wrap items-center gap-x-6 gap-y-3 lg:mb-8">
    {tabs ? <ScrollToCurrent label={sectionOf(current)?.label} className="-ml-5 min-w-0 grow basis-52 overflow-x-auto pl-5 sm:ml-0 sm:pl-0"><ul className="flex w-max items-baseline gap-5">
      {tabs.map(tab => <li key={tab.href}>{tab === current
        ? <h1 data-part="page-title" className="page-title"><span aria-current="page">{tab.label}</span></h1>
        : <IntentLink href={tab.href} className="page-title text-muted-foreground/60 transition-colors hover:text-foreground">{tab.label}</IntentLink>}</li>)}
    </ul></ScrollToCurrent>
      : <h1 data-part="page-title" className="page-title min-w-0 break-words">{back && <><IntentLink href={back.href} className="text-muted-foreground/60 transition-colors hover:text-foreground">{back.label}</IntentLink><span aria-hidden="true" className="mx-2 font-normal text-muted-foreground/40">/</span></>}{title ?? current?.label}</h1>}
    {meta && <div className="text-sm text-muted-foreground">{meta}</div>}
    {actions && <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div>}
  </header>;
}

export function Section({ title, action, children, className, id }: { title: string; action?: ReactNode; children: ReactNode; className?: string; id?: string }) {
  return <section aria-label={title} id={id} className={cn("min-w-0 scroll-mt-6", className)}>
    <div className="mb-2 flex min-h-8 items-center justify-between gap-3"><h2 data-part="section-title" className="text-[15px] font-semibold tracking-[-0.015em]">{title}</h2>{action && <div className="-mr-2">{action}</div>}</div>
    {children}
  </section>;
}

export const quietAction = "inline-flex min-h-8 items-center gap-1 rounded-md px-2 text-[13px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground";

export const listRow = "-mx-2.5 flex min-h-12 items-center gap-3 rounded-lg px-2.5 text-sm transition-colors hover:bg-muted/70";

export function Columns({ children }: { children: ReactNode }) {
  return <div className="grid gap-x-14 gap-y-10 lg:grid-cols-2">{children}</div>;
}

export function Empty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return <div className="flex flex-col items-start gap-3 rounded-xl border border-dashed border-input px-5 py-6 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between"><p>{children}</p>{action}</div>;
}
