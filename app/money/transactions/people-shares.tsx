import Link from "next/link";
import type { ReactNode } from "react";
import { Check } from "lucide-react";
import { formatMoney } from "@/lib/finance/format";
import type { SharedExpenseShare, SharedPaybackAllocation } from "@/lib/finance/shared-expense-types";
import { shareState } from "../shared-expenses/share-view";
import { Avatar, ME_BAR, MeAvatar, Pill, ShareBar, personTone } from "../shared-expenses/people-ui";

export function PeopleShares({ shares, allocations, amountMinor, currency, locale, openTransaction, undo }: {
  shares: SharedExpenseShare[];
  allocations: SharedPaybackAllocation[];
  amountMinor: bigint;
  currency: string;
  locale?: string;
  openTransaction: (id: string) => string;
  undo?: ReactNode;
}) {
  const money = (minor: bigint | string, code = currency) => formatMoney(minor, code, locale);
  const lent = shares.filter(share => share.currencyCode === currency).reduce((sum, share) => sum + shareState(share).originalMinor, 0n);
  const mine = amountMinor < 0n ? -amountMinor - lent : null;
  return <section aria-label="Shared with people" className="space-y-3 rounded-xl border border-border p-4">
    <div className="flex items-center justify-between gap-3">
      <h3 className="font-medium">With people</h3>
      <Link href="/money/wealth#lent-to-people" className="text-sm text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">In Wealth</Link>
    </div>
    {mine !== null && <ShareBar label="Who paid what" parts={[{ key: "me", minor: mine, className: ME_BAR }, ...shares.map(share => ({ key: share.id, minor: shareState(share).originalMinor, className: personTone(share.personName.trim().toLowerCase()).bar }))]} />}
    <ul className="space-y-3">
      {mine !== null && <li className="flex items-center gap-3">
        <MeAvatar />
        <span className="min-w-0 flex-1 text-sm font-medium">You</span>
        <span className="font-mono text-sm tabular-nums">{money(mine)}</span>
      </li>}
      {shares.map(share => {
        const state = shareState(share);
        const payments = allocations.filter(allocation => allocation.shareId === share.id);
        return <li key={share.id} className="space-y-1.5">
          <div className="flex items-center gap-3">
            <Avatar name={share.personName} />
            <span className="min-w-0 flex-1 truncate text-sm font-medium">{share.personName}</span>
            {state.kind === "paid" ? <Pill tone="paid">Paid back</Pill>
              : state.kind === "youOwe" ? <Pill tone="owe">You owe {money(-state.openMinor, share.currencyCode)}</Pill>
              : <Pill tone={state.kind === "partial" ? "partial" : "owed"}>{money(state.openMinor, share.currencyCode)} owed</Pill>}
            <span className="w-20 text-right font-mono text-sm tabular-nums">{money(state.originalMinor, share.currencyCode)}</span>
          </div>
          {payments.length > 0 && <ul className="space-y-1 pl-12">{payments.map(allocation => <li key={allocation.id} className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Check className="size-3.5 shrink-0 text-success" aria-hidden="true" />
            <Link className="min-w-0 truncate underline-offset-2 hover:underline" href={openTransaction(allocation.paymentId)}>{allocation.description}</Link>
            <span className="font-mono tabular-nums">{money(allocation.amountMinor, allocation.currencyCode)}</span>
          </li>)}</ul>}
        </li>;
      })}
    </ul>
    {undo}
  </section>;
}
