import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { SafeForm } from "@/components/safe-form";
import { quietAction, Section } from "@/components/ui/page";
import { displayFormat } from "@/lib/display-format";
import type { Discrepancy } from "@/lib/finance/net-worth-source";
import type { UnresolvedTransfer } from "@/lib/finance/net-worth-source";
import { keepRepaymentSafely } from "./actions";

export function NetWorthProblems({ findings, unresolved, unbalanced, missing, locale }: { findings: Discrepancy[]; unresolved: UnresolvedTransfer[]; unbalanced: number; missing: string[]; locale: string }) {
  const { money, dayMonth } = displayFormat(locale);
  if (!findings.length && !unresolved.length && !unbalanced && !missing.length) return null;
  const line = "flex min-h-12 items-center justify-between gap-3 text-sm";
  return <Section title="Check"><ul className="divide-y divide-border">
    {unbalanced > 0 && <li className={line}><span>{unbalanced} account{unbalanced === 1 ? "" : "s"} without a balance</span><Link href="/money/accounts#needs-balance" className={quietAction}>Set<ChevronRight className="size-3.5" aria-hidden="true" /></Link></li>}
    {missing.length > 0 && <li className={line}><span>Not in the total: {missing.join(", ")}</span><Link href="/plan/currency" className={quietAction}>Rates<ChevronRight className="size-3.5" aria-hidden="true" /></Link></li>}
    {findings.map(finding => <li key={finding.key} className={line}><details className="min-w-0"><summary className="cursor-pointer list-none truncate">{finding.title}</summary><p className="pb-3 text-[13px] text-muted-foreground">{finding.detail}</p></details>
      <span className="flex shrink-0 items-center">{finding.repaymentId && <SafeForm action={keepRepaymentSafely}><input type="hidden" name="repaymentId" value={finding.repaymentId} /><button className={quietAction}>It’s right</button></SafeForm>}<Link href={finding.href} className={quietAction}>Open<ChevronRight className="size-3.5" aria-hidden="true" /></Link></span></li>)}
    {unresolved.length > 0 && <li className="text-sm"><details><summary className={`${line} cursor-pointer list-none`}>{unresolved.length === 1 ? "1 transfer" : `${unresolved.length} transfers`} still on the way<ChevronRight className="mr-2 size-3.5 text-muted-foreground" aria-hidden="true" /></summary>
      <ul className="pb-3">{unresolved.map(item => <li key={item.key} className="flex items-baseline justify-between gap-3 py-1 text-[13px]"><span className="min-w-0 truncate"><span className="mr-2 text-muted-foreground">{dayMonth(item.date)}</span>{item.label}</span><span className="shrink-0">{money(item.amountMinor, item.currencyCode)}</span></li>)}</ul></details></li>}
  </ul></Section>;
}
