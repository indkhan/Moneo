import { Check, Undo2 } from "lucide-react";
import Link from "next/link";
import { outlineButton } from "@/components/form-styles";
import { Amount } from "@/components/ui/amount";
import { CategoryTile } from "@/components/ui/category";
import { Empty, listRow } from "@/components/ui/page";
import { displayFormat } from "@/lib/display-format";
import { PAGE_SIZE, SOURCES, SOURCE_LABEL, type Decision, type RunGroup } from "@/lib/organize/surfaces";
import { confirmSafely, undoSafely } from "./actions";
import { Action, Chips } from "./parts";

const href = (params: Record<string, string | number | undefined>) => `/money/organize?${new URLSearchParams(Object.entries({ tab: "decided", ...params }).filter(([, value]) => value !== undefined).map(([key, value]) => [key, String(value)]))}`;

export function Runs({ groups, locale, timezone }: { groups: RunGroup[]; locale: string; timezone: string }) {
  const { dateTime } = displayFormat(locale, timezone);
  return <ul>{groups.map(group => <li key={group.key} className={listRow}>
    <span className="min-w-0 flex-1">{dateTime(group.createdAt)}</span>
    <span className="text-[13px] text-muted-foreground">{group.opIds.length} labelled</span>
    <Action action={undoSafely} fields={group.opIds.map(id => ["op", id])} label="Undo" name={`Undo all ${group.opIds.length} labels from ${dateTime(group.createdAt)}`} />
  </li>)}</ul>;
}

export function Decided({ decisions, total, source, page, categories, merchants, locale, timezone }: { decisions: Decision[]; total: number; source?: string; page: number;
  categories: Map<string, string>; merchants: Map<string, string>; locale: string; timezone: string }) {
  const { date } = displayFormat(locale, timezone);
  return <div className="grid grid-cols-1 gap-4">
    <Chips label="Filter by who decided" items={[{ href: href({}), text: "All", active: !source }, ...SOURCES.map(item => ({ href: href({ source: item }), text: SOURCE_LABEL[item], active: source === item }))]} />
    {decisions.length === 0 ? <Empty>Nothing labelled {source ? "this way" : "yet"}.</Empty>
      : <ul aria-label="Decisions">{decisions.map(row => {
        const category = row.category_id ? categories.get(row.category_id) ?? null : null, merchant = row.merchant_id ? merchants.get(row.merchant_id) : undefined;
        return <li key={row.id}><article aria-label={row.description} className={`group ${listRow} relative py-2`}>
          <CategoryTile name={category} />
          <div className="min-w-0 flex-1">
            <Link href={`/money/transactions?transaction=${row.id}`} title={row.description} className="block truncate font-medium after:absolute after:inset-0">{merchant ?? row.description}</Link>
            <p className="truncate text-[13px] text-muted-foreground" title={row.ai_reason ?? undefined}><span className="text-foreground">{category ?? "No category"}</span>{row.ai_confidence && row.ai_confidence !== "high" && " · not sure"}{row.ai_reason && ` · ${row.ai_reason}`}</p>
          </div>
          <span className="relative flex shrink-0 items-center lg:opacity-0 lg:group-focus-within:opacity-100 lg:group-hover:opacity-100">
            {row.source === "ai" && <span className="max-sm:hidden"><Action action={confirmSafely} fields={[["row", row.id]]} label={<Check className="size-4" aria-hidden="true" />} name={`Confirm the labels on ${row.description}`} look="icon" /></span>}
            {row.organize_op_id && <Action action={undoSafely} fields={[["op", row.organize_op_id]]} label={<Undo2 className="size-4" aria-hidden="true" />} name={`Undo the labels on ${row.description}`} look="icon" />}
          </span>
          <span className="hidden w-24 shrink-0 text-right text-[13px] text-muted-foreground sm:block">{date(row.posted_on)}</span>
          <Amount minor={row.amount_minor} currency={row.currency_code} locale={locale} className="shrink-0 text-right font-medium sm:w-24" />
        </article></li>;
      })}</ul>}
    {total > PAGE_SIZE && <div className="flex flex-wrap items-center gap-2 text-sm">
      {page > 0 && <Link className={outlineButton} href={href({ source, page: page - 1 || undefined })}>Newer</Link>}
      {(page + 1) * PAGE_SIZE < total && <Link className={outlineButton} href={href({ source, page: page + 1 })}>Older</Link>}
      <span className="ml-1 text-[13px] text-muted-foreground">{page * PAGE_SIZE + 1}–{Math.min(total, (page + 1) * PAGE_SIZE)} of {total}</span>
    </div>}
  </div>;
}
