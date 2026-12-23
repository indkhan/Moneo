export type Point = { date: string; value: bigint };

export function Sparkline({ points, label }: { points: Point[]; label: string }) {
  if (points.length < 2) return <span className="w-20" />;
  const values = points.map(point => Number(point.value)), low = Math.min(...values), span = Math.max(...values) - low || 1;
  const times = points.map(point => Date.parse(point.date)), start = times[0] ?? 0, width = (times.at(-1) ?? 0) - start || 1;
  return <svg role="img" aria-label={label} viewBox="0 0 80 24" preserveAspectRatio="none" className="h-6 w-20 overflow-visible text-muted-foreground"><polyline fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke"
    points={points.map((point, index) => `${(((times[index] ?? start) - start) / width * 80).toFixed(1)},${(22 - (Number(point.value) - low) / span * 20).toFixed(1)}`).join(" ")} /></svg>;
}
