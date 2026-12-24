import { dayTime } from "@/lib/finance/calendar";

export type UsageBar = { label: string; input: number; output: number };

const HEIGHT = 140;

export function UsagePlot({ bars, locale }: { bars: UsageBar[]; locale: string }) {
  const number = new Intl.NumberFormat(locale), most = Math.max(1, ...bars.map(bar => bar.input + bar.output));
  const day = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: "UTC" }), name = (label: string) => day.format(new Date(dayTime(label)));
  const first = bars[0], last = bars.at(-1);
  return <figure>
    <div role="img" aria-label={`Tokens per day. ${bars.map(bar => `${name(bar.label)}: ${number.format(bar.input + bar.output)}`).join("; ")}`} className="flex items-end gap-px" style={{ height: HEIGHT }}>
      {bars.map(bar => <div key={bar.label} title={`${name(bar.label)}: ${number.format(bar.input)} in, ${number.format(bar.output)} out`} className="group flex h-full max-w-16 flex-1 flex-col justify-end hover:bg-muted">
        <span className="block rounded-t-sm bg-chart-output" style={{ height: `${bar.output / most * 100}%` }} /><span className="block bg-chart-input" style={{ height: `${bar.input / most * 100}%` }} /></div>)}
    </div>
    <figcaption className="mt-2 flex items-center gap-4 text-xs text-muted-foreground">
      <span>{first && name(first.label)}{last && last !== first ? ` to ${name(last.label)}` : ""}</span>
      <span className="ml-auto inline-flex items-center gap-1.5"><span aria-hidden="true" className="size-2 rounded-full bg-chart-input" />In</span><span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="size-2 rounded-full bg-chart-output" />Out</span>
    </figcaption>
  </figure>;
}
