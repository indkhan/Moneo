import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function Figures({ children }: { children: ReactNode }) {
  return <dl className="flex flex-wrap gap-x-10 gap-y-5">{children}</dl>;
}

export function Figure({ label, value, note, highlight, tone, size = "large" }: { label: ReactNode; value: ReactNode; note?: ReactNode; highlight?: boolean; tone?: string; size?: "large" | "small" }) {
  return <div className="min-w-0"><dt className="text-[13px] font-medium text-muted-foreground">{label}</dt>
    <dd className="mt-1.5"><span data-part="figure" className={cn("display-figure", size === "large" ? "text-[30px] sm:text-[36px]" : "text-2xl", highlight && "highlighter", tone)}>{value}</span>
      {note && <span className="mt-1.5 block text-[13px] text-muted-foreground">{note}</span>}</dd></div>;
}
