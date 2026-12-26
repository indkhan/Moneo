"use client";

import { Check } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { outlineButton } from "@/components/form-styles";
import { quietAction, Section } from "@/components/ui/page";
import { useBusy } from "@/components/use-busy";
import { decideAgentProposals } from "@/lib/ai/agent-actions";
import type { HomeFinding } from "@/lib/ai/open-proposals";
import { displayFormat } from "@/lib/display-format";

const DECIDE_BATCH = 100;

export function Findings({ findings, locale }: { findings: HomeFinding[]; locale: string }) {
  const { date, money } = displayFormat(locale);
  const [cleared, setCleared] = useState<string[]>([]);
  const [error, setError] = useState<string>();
  const [pending, start] = useBusy();
  const keyOf = (item: HomeFinding) => item.ids[0] ?? item.title;
  const dismiss = (items: HomeFinding[]) => start(async () => {
    const keys = items.map(keyOf), ids = [...new Set(items.flatMap(item => item.ids))], failed = new Set<string>();
    let problem: string | undefined;
    setError(undefined);
    setCleared(current => [...current, ...keys]);
    try {
      for (let offset = 0; offset < ids.length; offset += DECIDE_BATCH) for (const outcome of await decideAgentProposals(ids.slice(offset, offset + DECIDE_BATCH), "reject")) if (outcome.error) { failed.add(outcome.id); problem ??= outcome.error; }
    } catch (cause) { ids.forEach(id => failed.add(id)); problem = cause instanceof Error ? cause.message : "Could not save"; }
    if (!failed.size) return;
    const back = items.filter(item => item.ids.some(id => failed.has(id))).map(keyOf);
    setCleared(current => current.filter(key => !back.includes(key)));
    setError(problem);
  });
  const left = findings.filter(item => !cleared.includes(keyOf(item)));
  if (!left.length) return null;
  return <Section title="Worth a look" action={left.length > 1 && <button type="button" disabled={pending} onClick={() => dismiss(left)} className={quietAction}>All fine</button>}>
    {error && <p role="alert" className="mb-2 text-sm text-danger">{error}</p>}
    <ul className="divide-y divide-border">{left.map(item => <li key={keyOf(item)} className="flex items-start gap-4 py-3">
      <div className="min-w-0 flex-1 text-sm"><p className="font-medium">{item.title}</p>{item.detail && <p className="mt-0.5 text-pretty text-muted-foreground">{item.detail}</p>}
        {item.transactions.length > 1 && <details className="mt-1 text-[13px] text-muted-foreground"><summary className="w-fit cursor-pointer hover:text-foreground">{item.transactions.length} transactions</summary>
          <ul className="mt-1">{item.transactions.map(row => <li key={row.id}><Link href={`/money/transactions?transaction=${row.id}`} className="flex max-w-lg gap-3 py-1 hover:text-foreground"><span className="w-24 shrink-0">{date(row.date)}</span><span className="min-w-0 flex-1 truncate">{row.description}</span><span>{money(row.amountMinor, row.currency)}</span></Link></li>)}</ul></details>}</div>
      {item.href && <Link href={item.href} className={`${outlineButton} lg:min-h-8`}>Open</Link>}
      <button type="button" disabled={pending} onClick={() => dismiss([item])} className={`${outlineButton} lg:min-h-8`}><Check className="size-4" aria-hidden="true" />Fine</button>
    </li>)}</ul>
  </Section>;
}
