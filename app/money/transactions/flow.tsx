import type { Db } from "@/lib/database";
import { allPages } from "@/lib/all-pages";
import { MonthBars } from "@/components/month-bars";
import { rateBook } from "@/lib/finance/fx";
import { loadRates } from "@/lib/finance/rates";
import { MissingRates } from "../../plan/currency/missing-rates";
import type { ParsedTransactionParams } from "./filters";
import { monthlyFlow } from "./monthly-flow";
import { ledgerTable, scopeLedger } from "./scope";
import { dayTime } from "@/lib/finance/calendar";

type FlowRow = { posted_on: string; amount_minor: string; currency_code: string };

export async function LedgerFlow({ db, workspaceId, filters, today, currency, locale, hrefFor }: {
  db: Db; workspaceId: string; filters: ParsedTransactionParams; today: string; currency: string; locale: string; hrefFor: (range: { from: string; to: string } | null) => string;
}) {
  const scope: ParsedTransactionParams = { ...filters, from: undefined, to: undefined };
  const window = monthlyFlow([], { today, from: filters.from, to: filters.to, book: rateBook([], currency) });
  const rows = await allPages<FlowRow>((from, to, count) => {
    const query = scopeLedger(db.from(ledgerTable(filters)).select("posted_on, amount_minor::text, currency_code", count ? { count } : undefined).eq("workspace_id", workspaceId), { ...scope, from: window.readFrom, to: window.readTo });
    return (filters.kind ? query : query.neq("kind", "transfer")).order("posted_on").order("id").range(from, to);
  });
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
