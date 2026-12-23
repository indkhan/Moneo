import type { UsageGroup } from "@/lib/ai/usage";

const SHOWN = 6;

export function UsageBreakdown({ title, groups, locale }: { title: string; groups: UsageGroup[]; locale: string }) {
  const tokens = (group: UsageGroup) => group.input_tokens + group.output_tokens;
  const number = new Intl.NumberFormat(locale), short = new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 });
  const sorted = [...groups].sort((a, b) => tokens(b) - tokens(a) || b.requests - a.requests), most = Math.max(1, ...sorted.map(tokens));
  const row = (group: UsageGroup) => <li key={group.key} className="py-1.5 text-sm" title={`${number.format(group.input_tokens)} in, ${number.format(group.output_tokens)} out${group.average_duration_ms === null ? "" : `, ${number.format(group.average_duration_ms)} ms on average`}`}>
    <div className="flex items-baseline justify-between gap-3"><span className="min-w-0 truncate">{group.key}</span>
      <span className="shrink-0 text-[13px] tabular-nums text-muted-foreground">{group.failures > 0 && <span className="text-danger">{number.format(group.failures)} failed · </span>}{number.format(group.requests)} {group.requests === 1 ? "call" : "calls"} · <span className="text-foreground">{short.format(tokens(group))}</span></span></div>
    <span aria-hidden="true" className="mt-1.5 block h-1 rounded-full bg-muted"><span className="block h-1 rounded-full bg-foreground" style={{ width: `${tokens(group) / most * 100}%` }} /></span>
  </li>;
  return <div className="min-w-0"><h3 className="mb-1 text-[13px] font-medium text-muted-foreground">{title}</h3>
    <ul>{sorted.slice(0, SHOWN).map(row)}</ul>
    {sorted.length > SHOWN && <details className="group"><summary className="cursor-pointer list-none py-1.5 text-[13px] text-muted-foreground hover:text-foreground group-open:hidden [&::-webkit-details-marker]:hidden">{sorted.length - SHOWN} more</summary><ul>{sorted.slice(SHOWN).map(row)}</ul></details>}
  </div>;
}
