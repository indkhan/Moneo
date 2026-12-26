import Link from "next/link";
import type { ReactNode } from "react";
import { chip, control, ghostButton, outlineButton, primaryButton, fieldLabel } from "@/components/form-styles";
import { SafeForm } from "@/components/app-shell";
import { iconButton, Section, listRow, Amount, CategoryTile, Empty } from "@/components/ui/page";
import type { SafeState } from "@/lib/safe-action";
import { type Answered, PAGE_SIZE, SOURCES, SOURCE_LABEL, type Decision, type RunGroup, type MemoryEntry } from "@/lib/organize/load";
import { undoAnswerSafely, confirmSafely, undoSafely, editMemorySafely, removeMemorySafely } from "./actions";
import { Check, Undo2, Pencil } from "lucide-react";
import { displayFormat } from "@/lib/display-format";
import { Drawer } from "@/components/ui/drawer";
import { MEANING_LABELS, type Meaning } from "@/lib/organize/meaning-labels";

function Chips({ label, items }: { label: string; items: { href: string; text: string; active: boolean }[] }) {
  return <nav aria-label={label} className="flex flex-wrap gap-1.5">
    {items.map(item => <Link key={item.href} href={item.href} aria-current={item.active ? "page" : undefined} className={chip(item.active)}>{item.text}</Link>)}
  </nav>;
}
type Option = { id: string; name: string };
function Pick({ name, label, options, empty, value }: { name: string; label: string; options: Option[]; empty: string; value?: string | null }) {
  return <select name={name} aria-label={label} defaultValue={value ?? ""} className={`${control} w-full`}>
    <option value="">{empty}</option>
    {options.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
  </select>;
}
const STYLES = { icon: iconButton, quiet: outlineButton, ghost: ghostButton, primary: primaryButton };
function Action({ action, fields, label, name, look = "quiet" }: { action: (state: SafeState, form: FormData) => Promise<SafeState>; fields: [string, string][]; label: ReactNode; name: string; look?: keyof typeof STYLES }) {
  return <SafeForm action={action} className="inline-flex flex-wrap items-center gap-2">
    {fields.map(([key, value], index) => <input key={`${key}${index}`} type="hidden" name={key} value={value} />)}
    <button aria-label={name} title={look === "icon" ? name : undefined} className={STYLES[look]}>{label}</button>
  </SafeForm>;
}

export function RecentlyAnswered({ answered }: { answered: Answered[] }) {
  if (!answered.length) return null;
  return <Section title="Recently answered">
    <ul>{answered.map(item => <li key={item.id} className={listRow}>
      <span className="min-w-0 flex-1 truncate font-medium">{item.identityName ?? item.question}</span>
      <span className="text-[13px] text-muted-foreground">{item.applied} labelled</span>
      <Action action={undoAnswerSafely} fields={[["batch", item.batchId]]} label="Undo" name={`Undo the answer for ${item.identityName ?? item.question}`} look="ghost" />
    </li>)}</ul>
  </Section>;
}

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

type Options = { id: string; name: string }[];
type Created = { id: string; name: string; owner_touched: boolean }[];
export function Memory({ entries, categories, merchants, aiCategories, aiMerchants }: { entries: MemoryEntry[]; categories: Options; merchants: Options; aiCategories: Created; aiMerchants: Created }) {
  const name = (id: string | null, list: Options) => (id && list.find(item => item.id === id)?.name) || null;
  const created = (title: string, items: Created) => items.length > 0 && <Section title={title}>
    <ul className="flex flex-wrap gap-1.5 text-[13px]">{items.map(item => <li key={item.id} className={`rounded-full bg-muted px-2.5 py-1 ${item.owner_touched ? "" : "text-muted-foreground"}`}>{item.name}</li>)}</ul>
  </Section>;
  return <>
    {entries.length === 0 ? <Empty>Tell Moneo what a payee is and it remembers it here.</Empty>
      : <ul aria-label="Remembered payees">{entries.map(entry => {
        const category = name(entry.categoryId, categories), merchant = name(entry.merchantId, merchants);
        const summary = [category, merchant === entry.identityName ? null : merchant, entry.incoming && `Money in: ${MEANING_LABELS[entry.incoming as Meaning].toLowerCase()}`, entry.purpose].filter(Boolean).join(" · ");
        return <li key={entry.id}><section aria-label={`Memory for ${entry.identityName}`} className={`group ${listRow} py-2`}>
          <CategoryTile name={category} />
          <div className="min-w-0 flex-1" title={entry.examples.join("\n")}>
            <h2 className="truncate font-medium">{entry.identityName}</h2>
            <p className="truncate text-[13px] text-muted-foreground">{summary || "Nothing set"}{entry.source === "owner" ? "" : " · noted by AI"}</p>
          </div>
          <span className="shrink-0 text-[13px] text-muted-foreground">{entry.covered} {entry.covered === 1 ? "payment" : "payments"}</span>
          <Drawer trigger={<Pencil className="size-4" aria-hidden="true" />} triggerLabel={`Edit ${entry.identityName}`} triggerClassName={iconButton} title={entry.identityName}>
            <SafeForm action={editMemorySafely} className="grid gap-4">
              <input type="hidden" name="identity" value={entry.identityId} />
              <label className={fieldLabel}>Category<Pick name="category" label={`Category for ${entry.identityName}`} options={categories} empty="No category" value={entry.categoryId} /></label>
              <label className={fieldLabel}>Merchant<Pick name="merchant" label={`Merchant for ${entry.identityName}`} options={merchants} empty="No merchant" value={entry.merchantId} /></label>
              <label className={fieldLabel}>What it is for<input name="purpose" aria-label={`What ${entry.identityName} is for`} defaultValue={entry.purpose ?? ""} maxLength={200} className={control} /></label>
              <button aria-label={`Save memory for ${entry.identityName}`} className={primaryButton}>Save</button>
            </SafeForm>
            <div className="mt-6"><Action action={removeMemorySafely} fields={[["memory", entry.id]]} label="Forget this payee" name={`Remove memory for ${entry.identityName}`} look="ghost" /></div>
          </Drawer>
        </section></li>;
      })}</ul>}
    {created("Categories AI added", aiCategories)}
    {created("Merchants AI added", aiMerchants)}
  </>;
}
