import type { ReactNode } from "react";

const TONES = [
  { avatar: "bg-chart-input/15 text-chart-input", bar: "bg-chart-input" },
  { avatar: "bg-chart-output/15 text-chart-output", bar: "bg-chart-output" },
  { avatar: "bg-ai-soft text-ai", bar: "bg-ai" },
  { avatar: "bg-warning-soft text-warning", bar: "bg-warning" },
  { avatar: "bg-success-soft text-success", bar: "bg-brand" },
] as const;

export const ME_BAR = "bg-foreground";

export function personTone(key: string) {
  let hash = 0;
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return TONES[hash % TONES.length] ?? TONES[0];
}

export function Avatar({ name, size = "md" }: { name: string; size?: "sm" | "md" }) {
  const initial = [...name.trim()][0]?.toUpperCase() ?? "?";
  return <span aria-hidden="true" className={`inline-flex shrink-0 items-center justify-center rounded-full font-semibold ${size === "sm" ? "size-6 text-[11px]" : "size-9 text-sm"} ${personTone(name.trim().toLowerCase()).avatar}`}>{initial}</span>;
}

export function MeAvatar({ size = "md" }: { size?: "sm" | "md" }) {
  return <span aria-hidden="true" className={`inline-flex shrink-0 items-center justify-center rounded-full bg-foreground font-semibold text-background ${size === "sm" ? "size-6 text-[11px]" : "size-9 text-sm"}`}>You</span>;
}

export function ShareBar({ parts, label }: { parts: { key: string; minor: bigint; className: string }[]; label: string }) {
  const total = parts.reduce((sum, part) => sum + (part.minor > 0n ? part.minor : 0n), 0n);
  if (total <= 0n) return null;
  return <div role="img" aria-label={label} className="flex h-2 w-full gap-0.5 overflow-hidden rounded-full">
    {parts.filter(part => part.minor > 0n).map(part => <span key={part.key} className={`h-full min-w-1 ${part.className}`} style={{ flexGrow: Number(part.minor), flexBasis: 0 }} />)}
  </div>;
}

const PILL = {
  owed: "bg-warning-soft text-warning",
  partial: "bg-warning-soft text-warning",
  paid: "bg-success-soft text-success",
  owe: "bg-ai-soft text-ai",
  quiet: "bg-muted text-muted-foreground",
} as const;

export function Pill({ tone, children }: { tone: keyof typeof PILL; children: ReactNode }) {
  return <span className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-xs font-medium tabular-nums ${PILL[tone]}`}>{children}</span>;
}

export const primaryButton = "inline-flex min-h-10 items-center justify-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:opacity-50";
export const ghostButton = "inline-flex min-h-10 items-center justify-center rounded-lg px-3 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:opacity-50";
export const outlineButton = "inline-flex min-h-10 items-center justify-center rounded-lg border border-input px-3 text-sm font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:opacity-50";
