const SHAPE = [0.35, 0.6, 0.85, 1, 0.85, 0.6, 0.35];

export function VoiceBars({ level, live }: { level: number; live: boolean }) {
  return <span aria-hidden="true" className="flex h-6 items-center gap-[3px] pl-1.5">{SHAPE.map((scale, index) =>
    <span key={index} className={`w-[3px] rounded-full transition-[height] duration-100 ${live ? "bg-foreground" : "bg-subtle"}`} style={{ height: `${4 + Math.round(level * scale * 18)}px` }} />)}</span>;
}
