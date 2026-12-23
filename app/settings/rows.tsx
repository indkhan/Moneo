import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export const rowControl = "w-full sm:w-60";

export function Group({ id, title, status, children }: { id: string; title: string; status?: ReactNode; children: ReactNode }) {
  return <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-8">
    <div className="flex min-h-8 items-center gap-3"><h2 id={`${id}-title`} className="text-[15px] font-semibold tracking-[-0.015em]">{title}</h2>{status}</div>
    <div className="divide-y divide-border">{children}</div>
  </section>;
}

export function Row({ label, detail, control, htmlFor, children, className }: { label: ReactNode; detail?: ReactNode; control?: ReactNode; htmlFor?: string; children?: ReactNode; className?: string }) {
  const name = <><span className="block text-sm">{label}</span>{detail && <span className="block text-[13px] text-muted-foreground">{detail}</span>}</>;
  return <div className={cn("py-2.5", className)}>
    <div className="flex min-h-10 flex-wrap items-center justify-between gap-x-6 gap-y-2">
      {htmlFor ? <label htmlFor={htmlFor} className="min-w-0 max-w-full">{name}</label> : <div className="min-w-0 max-w-full">{name}</div>}
      {control && <div className="flex min-w-0 max-w-full items-center gap-2 max-sm:w-full max-sm:[&:has([role=switch])]:w-auto">{control}</div>}
    </div>
    {children}
  </div>;
}

export function Switch({ id, name, value, label, checked, defaultChecked, disabled, onChange }: { id?: string; name?: string; value?: string; label?: string; checked?: boolean; defaultChecked?: boolean; disabled?: boolean; onChange?: (checked: boolean) => void }) {
  return <input id={id} type="checkbox" role="switch" aria-label={label} name={name} value={value} checked={checked} defaultChecked={defaultChecked} disabled={disabled} onChange={onChange && (event => onChange(event.target.checked))}
    className="relative h-6 w-10 shrink-0 cursor-pointer appearance-none rounded-full bg-muted-foreground/30 transition-colors before:absolute before:left-0.5 before:top-0.5 before:size-5 before:rounded-full before:bg-background before:shadow-sm before:transition-transform checked:bg-foreground checked:before:translate-x-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand" />;
}
