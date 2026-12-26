import type { Db } from "@/lib/database";
import { allPages } from "@/lib/all-pages";
import { MonthBars } from "@/components/month-bars";
import { rateBook } from "@/lib/finance/fx";
import { loadLoanPayoutIds } from "@/lib/finance/shared-expenses";
import { loadRates } from "@/lib/finance/balances";
import { MissingRates } from "../../plan/currency/missing-rates";
import type { ParsedTransactionParams } from "./filters";
import { monthlyFlow } from "./monthly-flow";
import { scopeLedger } from "./scope";
import { dayTime } from "@/lib/finance/calendar";

type FlowRow = { id: string; parent_transaction_id: string | null; posted_on: string; amount_minor: string; currency_code: string; kind: string };

export async function LedgerFlow({ db, workspaceId, filters, today, currency, locale, hrefFor }: {
  db: Db; workspaceId: string; filters: ParsedTransactionParams; today: string; currency: string; locale: string; hrefFor: (range: { from: string; to: string } | null) => string;
}) {
  if (filters.kind && filters.kind !== "ordinary" && filters.kind !== "refund") return null;
  const scope: ParsedTransactionParams = { ...filters, from: undefined, to: undefined };
  const window = monthlyFlow([], { today, from: filters.from, to: filters.to, book: rateBook([], currency) });
  const [posted, loans] = await Promise.all([allPages<FlowRow>((from, to, count) => scopeLedger(db.from("effective_transactions").select("id, parent_transaction_id, posted_on:counts_on, amount_minor::text, currency_code, kind", count ? { count } : undefined)
    .eq("workspace_id", workspaceId).eq("status", "posted").filter("review_reasons", "eq", "{}").neq("kind", "transfer"), { ...scope, from: window.readFrom, to: window.readTo }, "counts_on").order("counts_on").order("id").range(from, to)), loadLoanPayoutIds(db, workspaceId)]);
  const rows = posted.filter(row => !loans.has(row.parent_transaction_id ?? row.id));
  const [first] = rows, last = rows.at(-1);
  if (!first || !last) return null;
  const foreign = rows.some(row => row.currency_code !== currency);
  const book = rateBook(foreign ? await loadRates(db, workspaceId, currency, { from: first.posted_on, to: last.posted_on }) : [], currency);
  const flow = monthlyFlow(rows, { today, from: filters.from, to: filters.to, book });
  const name = (month: string, style: "short" | "long") => new Date(dayTime(`${month}-01`)).toLocaleDateString(locale, { month: style, ...(style === "long" ? { year: "numeric" } : {}), timeZone: "UTC" });
  const day = (date: string) => new Date(dayTime(date)).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const period = flow.selected ? name(flow.selected, "long") : filters.from || filters.to ? [filters.from && day(filters.from), filters.to && day(filters.to)].filter(Boolean).join(" – ") : "Last 12 months";
  return <div>
    <MonthBars currency={currency} locale={locale} totals={{ in: flow.totals.in, out: flow.totals.out, name: period }} months={flow.months.map(month => ({
      key: month.key, label: name(month.key, "short"), name: name(month.key, "long"), inMinor: month.in, outMinor: month.out, selected: flow.selected === month.key,
      href: hrefFor(flow.selected === month.key ? null : { from: month.from, to: month.to }),
    }))} />
    <MissingRates currencies={flow.missing} to={currency} className="mt-2" />
  </div>;
}
