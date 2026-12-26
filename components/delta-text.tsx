import type { Delta } from "@/lib/scalable/portfolio";

export const TONE = { up: "text-success", down: "text-danger", flat: "text-muted-foreground" };

export function DeltaText({ delta }: { delta: Delta | null }) {
  return delta ? <span className={`block text-xs ${TONE[delta.direction]}`}>{delta.amount}{delta.percent ? ` ${delta.percent}` : ""}</span> : null;
}
