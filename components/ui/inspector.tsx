import { X } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { FocusOnOpen } from "@/components/focus-on-open";

export const inspectorPanel = "fixed inset-0 z-40 overflow-y-auto bg-background lg:bottom-2 lg:top-(--sheet-top) lg:left-auto lg:right-2 lg:w-110 lg:rounded-2xl lg:border lg:border-border lg:bg-card lg:shadow-[0_12px_48px_-12px_rgb(0_0_0/0.25)]";
export const iconButton = "grid size-9 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground lg:size-8";

export function Inspector({ label, closeHref, actions, children }: { label: string; closeHref: string; actions?: ReactNode; children: ReactNode }) {
  return <aside aria-label={label} data-inspector className={inspectorPanel}>
    <FocusOnOpen label={label} />
    <div className="sticky top-0 z-10 flex items-center justify-end gap-1 bg-inherit px-3 pt-[max(0.75rem,var(--top-inset))]">{actions}
      <Link href={closeHref} scroll={false} aria-label="Close" title="Esc" className={iconButton}><X className="size-4.5" aria-hidden="true" /></Link></div>
    <div className="px-6 pb-10">{children}</div>
  </aside>;
}
