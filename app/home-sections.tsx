import Link from "next/link";
import { AskAbout } from "@/components/ask-about";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { loadHomeSpending } from "@/lib/finance/dashboard-spending";
import { displayFormat } from "@/lib/display-format";
import { formatMoney } from "@/lib/finance/format";
import { CashFlowShow, CashFlowView } from "./cash-flow-view";
import { WidgetFrame, WidgetNote } from "@/components/widget-frame";

type SectionProps = { db: SupabaseClient; workspaceId: string; currency: string; today: string; locale: string };

const monthName = (from: string, locale: string, month: "short" | "long" = "long") => month === "short" ? displayFormat(locale).shortMonth(from) : displayFormat(locale).month(from);

export async function CashFlowPanel({ data: spending, currency, locale }: Pick<SectionProps, "currency" | "locale"> & { data: ReturnType<typeof loadHomeSpending> }) {
  let data;
  try { data = await spending; } catch { data = null; }
  const ask = <AskAbout question="How did my money in and out change over the last six months? What drove it?" about={{ kind: "chart", label: "Six-month cash flow" }} />;
  const frame = { id: "cash-flow", title: "Cash flow · 6 months", label: "Cash flow", open: "/money/transactions" };
  if (!data) return <WidgetFrame {...frame} actions={ask}><WidgetNote kind="error" className="mt-3">Cash flow is unavailable right now. Your balances are not affected.</WidgetNote></WidgetFrame>;
  if (data.history !== "in range") return <WidgetFrame {...frame}>
    <div className="mt-4 flex h-[240px] flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border px-4 text-center text-sm text-muted-foreground">
      {data.history === "none" ? <p>Import a statement or connect a bank to see cash flow.</p> : <p>No transactions in this period.</p>}
      {data.history === "none" && <p><Link href="/import" className="text-brand hover:underline">Import a statement</Link> · <Link href="/money/accounts?connect=bank#connected" className="text-brand hover:underline">Connect a bank</Link></p>}
    </div></WidgetFrame>;
  const months = data.months.map((month, index) => ({ ...month, label: monthName(month.from, locale, "short"), name: monthName(month.from, locale),
    incomeMinor: data.trend[index].incomeMinor, spendingMinor: data.trend[index].spendingMinor }));
  return <WidgetFrame {...frame} actions={<><CashFlowShow />{ask}</>}>
    <CashFlowView months={months} categoryNames={Object.fromEntries(data.categoryNames)} merchantNames={Object.fromEntries(data.merchantNames)} currency={currency} locale={locale} />
  </WidgetFrame>;
}

export async function RecentTransactions({ db, workspaceId, locale, names: pendingNames }: Omit<SectionProps, "currency" | "today"> & { names: Promise<Map<string, string>> }) {
  const [{ data, count, error }, names] = await Promise.all([
    db.from("transactions").select("id, posted_on, description, amount_minor::text, currency_code, status, account_id, review_reasons", { count: "exact" })
      .eq("workspace_id", workspaceId).order("posted_on", { ascending: false }).order("id").limit(8),
    pendingNames,
  ]);
  const rows = (data ?? []) as { id: string; posted_on: string; description: string | null; amount_minor: string; currency_code: string; status: string; account_id: string; review_reasons: string[] | null }[];
  return <WidgetFrame title="Recent transactions" open="/money/transactions" actions={<Link href="/money/transactions" className="text-sm font-medium text-brand hover:underline">All {count ?? 0}</Link>}>
    {error ? <WidgetNote kind="error" className="mt-3">Recent transactions are unavailable right now.</WidgetNote>
      : rows.length ? <ul data-feed className="mt-2 divide-y divide-border">{rows.map(row => <li key={row.id}>
        <Link href={`/money/transactions?transaction=${row.id}`} className="flex items-center gap-3 py-2 text-sm hover:bg-muted">
          <span className="w-20 shrink-0 font-mono text-xs text-muted-foreground">{displayFormat(locale).date(row.posted_on)}</span>
          <span className="min-w-0 flex-1"><span title={row.description ?? undefined} className="line-clamp-2 break-words">{row.description ?? "Recorded posting"}</span><span className="block truncate text-xs text-muted-foreground">{names.get(row.account_id) ?? "Account"}{row.status === "pending" ? " · pending" : ""}{row.review_reasons?.length ? " · needs review" : ""}</span></span>
          <span className="shrink-0 whitespace-nowrap font-mono tabular-nums">{formatMoney(row.amount_minor, row.currency_code, locale)}</span>
        </Link>
      </li>)}</ul>
      : <WidgetNote kind="empty" className="mt-3">No transactions yet. <Link href="/import" className="text-brand underline">Import a statement</Link>.</WidgetNote>}
  </WidgetFrame>;
}
