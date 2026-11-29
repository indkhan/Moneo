import type { CSSProperties, ReactNode } from "react";

export const CHART_COLORS = ["var(--color-brand)", "var(--color-chart-out)", "var(--color-chart-input)", "var(--color-chart-output)", "var(--color-warning)", "var(--color-success)", "var(--color-danger)", "var(--color-muted-foreground)"];

export function ChartTooltip({ values, label, note, style }: { values: { text: string; color?: string }[]; label?: string; note?: ReactNode; style?: CSSProperties }) {
  return <div role="status" className="pointer-events-none absolute z-10 rounded-lg border border-border bg-card px-3 py-2 shadow-lg" style={style}>
    {values.map((value, index) => <p key={index} className="flex items-center gap-1.5 whitespace-nowrap font-mono text-sm font-semibold">
      {value.color && <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ background: value.color }} />}{value.text}</p>)}
    {label && <p className="whitespace-nowrap text-[11px] text-muted-foreground">{label}</p>}
    {note}
  </div>;
}
