"use client";

import { Check, ChevronDown } from "lucide-react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useMemo, useOptimistic, useRef, useState, useTransition } from "react";
import { IntentLink } from "@/components/intent-link";
import { Amount } from "@/components/ui/amount";
import { CategoryTile } from "@/components/ui/category";
import { CategoryPicker } from "@/components/ui/category-picker";
import { Toast, type ToastMessage } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { nameList } from "../shared-expenses/name-list";
import { Avatar } from "../shared-expenses/people-ui";
import { setTransactionCategory, undoBulkEdit } from "./actions";
import { counts, kindLabel, kindOf, statusLabel } from "./labels";
import { useWindowEvent } from "@/lib/use-window-event";

const BulkBar = dynamic(() => import("./bulk-bar").then(module => module.BulkBar), {
  loading: () => <div aria-busy="true" className="sticky bottom-shelf mb-4 h-14 animate-pulse rounded-2xl bg-muted" />,
});

export type LedgerRow = {
  id: string; version: number; posted_on: string; description: string; amount_minor: string; currency_code: string; status: string; kind: string; meaning: string | null; note: string | null;
  account_id: string; category_id: string | null; merchant_id: string | null; tags: string[] | null; event_name: string | null; review_reasons: string[] | null;
};
export type LedgerHeading = { label: string; detail?: string };
type Named = { id: string; name: string };

const typing = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
const floating = () => document.querySelector(":popover-open, dialog:modal") !== null;

export function LedgerTable({ rows, headings, dates, accountNames, categories, merchants, split, company, query, openId, closeHref, locale, requestId, columns }: {
  rows: LedgerRow[]; headings: (LedgerHeading | null)[]; dates: Record<string, string> | null; accountNames: Record<string, string>; categories: Named[]; merchants: Named[]; split: string[]; company: Record<string, string[]>;
  query: string; openId: string | null; closeHref: string; locale: string; requestId: string; columns: string[];
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<string[]>([]);
  const [active, setActive] = useState(() => rows.findIndex(row => row.id === openId));
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [, startChange] = useTransition();
  const [changed, showChange] = useOptimistic<Record<string, string>, { id: string; name: string }>({}, (current, change) => ({ ...current, [change.id]: change.name }));
  const body = useRef<HTMLTableSectionElement>(null), long = rows.some(row => row.amount_minor.length > 13);
  const href = (id: string) => `/money/transactions?${query}${query ? "&" : ""}transaction=${id}`;
  const categoryNames = useMemo(() => Object.fromEntries(categories.map(row => [row.id, row.name])), [categories]);
  const merchantNames = useMemo(() => Object.fromEntries(merchants.map(row => [row.id, row.name])), [merchants]);
  const showsCategory = columns.includes("category"), showsAccount = columns.includes("account");
  const toggle = (id: string) => setSelected(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id]);
  const allSelected = rows.length > 0 && selected.length === rows.length;
  const categoryOf = (row: LedgerRow) => changed[row.id] ?? (row.category_id ? categoryNames[row.category_id] ?? "Unknown" : "");

  const recategorize = (row: LedgerRow, version: number, name: string, previous: string | null) => startChange(async () => {
    showChange({ id: row.id, name });
    const result = await setTransactionCategory({ id: row.id, version, category: name, note: row.note ?? "" });
    if ("error" in result) { setToast({ key: Date.now(), text: result.error, error: true }); return; }
    setToast(previous === null ? null : { key: Date.now(), text: name ? `Moved to ${name}` : "Category removed", undo: () => { setToast(null); recategorize(row, result.version, previous, null); } });
  });

  useWindowEvent("keydown", event => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented || floating()) return;
    if (event.key === "Escape" && openId) { router.push(closeHref, { scroll: false }); return; }
    if (typing(event.target)) return;
    if (event.key === "/") { event.preventDefault(); document.getElementById("ledger-search")?.focus(); return; }
    if (!rows.length) return;
    if (event.key === "Escape" && selected.length) { setSelected([]); return; }
    if (event.key === "Enter" && event.target instanceof Element && event.target.closest("a, button, summary, input")) return;
    const move = (index: number) => { event.preventDefault(); const next = Math.min(rows.length - 1, Math.max(0, index)), row = rows[next]; setActive(next); if (openId && row) router.push(href(row.id), { scroll: false }); };
    const row = rows[active];
    if (event.key === "j" || event.key === "ArrowDown") move(active + 1);
    else if (event.key === "k" || event.key === "ArrowUp") move(active - 1);
    else if (!row) return;
    else if (event.key === "Enter" || event.key === "o") { event.preventDefault(); router.push(href(row.id), { scroll: false }); }
    else if (event.key === "x") { event.preventDefault(); toggle(row.id); }
    else if (event.key === "c") { event.preventDefault(); body.current?.querySelector<HTMLButtonElement>(`[data-index="${active}"] [data-category-picker]`)?.click(); }
  });
  useEffect(() => { body.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" }); }, [active]);
  const wasOpen = useRef(openId);
  useEffect(() => {
    const closed = wasOpen.current && !openId ? wasOpen.current : null;
    wasOpen.current = openId;
    if (closed) body.current?.querySelector<HTMLElement>(`a[href*="transaction=${closed}"]`)?.focus();
  }, [openId]);

  const targets = rows.filter(row => selected.includes(row.id));
  const bulkApplied = (request: string, count: number) => {
    setSelected([]);
    setToast({ key: Date.now(), text: `${count} changed`, undo: () => { setToast(null); void undoBulkEdit(request).then(({ error }) => { if (error) setToast({ key: Date.now(), text: error, error: true }); }); } });
  };
  return <div className="@container">
    <table className="-mx-2 w-[calc(100%+1rem)] table-fixed border-separate border-spacing-0 text-left text-sm">
      <thead className="sr-only"><tr><th scope="col">Select</th><th scope="col">Transaction</th><th scope="col">Category</th><th scope="col">Account</th><th scope="col">Amount</th></tr></thead>
      <colgroup><col className="w-13" /><col /><col className={cn("w-0", showsCategory && "@2xl:w-44")} /><col className={cn("w-0", showsAccount && "@4xl:w-40")} /><col className={long ? "w-50" : "w-28 @2xl:w-34"} /></colgroup>
      <tbody ref={body}>
        {rows.map((row, index) => {
          const heading = headings[index], checked = selected.includes(row.id), parts = split.includes(row.id), category = parts && !company[row.id] ? "Split" : categoryOf(row), merchant = row.merchant_id ? merchantNames[row.merchant_id] : undefined;
          const uncategorized = row.kind === "transfer" ? "Transfer" : "Categorize";
          const kind = kindOf(row), status = [kind !== "ordinary" && (kind !== "transfer" || category) && kindLabel(kind), row.status !== "posted" && statusLabel(row.status)].filter(Boolean).join(" · ");
          return <Fragment key={row.id}>
            {heading && <tr><th colSpan={5} scope="rowgroup" className={cn("px-2 pb-1.5 text-left font-normal", index ? "pt-5" : "pt-0")}>
              <span className="flex items-baseline justify-between gap-3 border-b border-border pb-2"><span className="text-[13px] font-medium">{heading.label}</span>{heading.detail && <span className="text-[13px] text-muted-foreground">{heading.detail}</span>}</span>
            </th></tr>}
            <tr data-index={index} data-active={index === active || undefined}
              onClick={event => { setActive(index); if (!(event.target as Element).closest("a, button, input, label, [popover]")) router.push(href(row.id), { scroll: false }); }}
              className={cn("group/row cursor-pointer [&>td]:h-14 [&>td]:transition-colors @2xl:[&>td]:h-11", checked || row.id === openId ? "[&>td]:bg-muted" : index === active ? "[&>td]:bg-muted/70" : "hover:[&>td]:bg-muted/60")}>
              <td className="rounded-l-lg pl-2"><label className="relative grid size-8 cursor-pointer place-items-center">
                <input type="checkbox" aria-label={`Select ${row.description}`} checked={checked} onChange={() => toggle(row.id)} className="peer absolute inset-0 z-10 size-full cursor-pointer opacity-0" />
                <CategoryTile name={category || (row.kind === "transfer" ? "Transfer" : null)} className={cn("size-7 rounded-lg peer-focus-visible:outline-2 peer-focus-visible:outline-offset-1 peer-focus-visible:outline-foreground [&_svg]:size-3.5", checked ? "hidden" : "[@media(hover:hover)]:group-hover/row:hidden")} />
                <span aria-hidden="true" className={cn("size-[18px] place-items-center rounded-[5px] border", checked ? "grid border-foreground bg-foreground text-background" : "hidden border-muted-foreground/60 [@media(hover:hover)]:group-hover/row:grid")}>{checked && <Check className="size-3.5" strokeWidth={3} />}</span>
              </label></td>
              <td className="pr-3"><span className="flex min-w-0 items-baseline gap-2 @max-2xl:flex-wrap @max-2xl:gap-y-0">
                <IntentLink href={href(row.id)} scroll={false} title={row.description} className="flex min-w-0 items-baseline gap-2 outline-offset-4 @max-2xl:w-full">
                  <span className={cn("truncate font-medium", merchant && "max-w-full shrink-0")}>{merchant ?? row.description}</span>
                  {merchant && merchant.toLowerCase() !== row.description.trim().toLowerCase() && <span className="hidden truncate text-[13px] text-muted-foreground @3xl:inline">{row.description}</span>}
                </IntentLink>
                <span className="truncate text-[12.5px] text-muted-foreground @2xl:hidden">{[dates?.[row.posted_on], showsCategory && (category || (row.kind === "transfer" ? "Transfer" : "No category")), status].filter(Boolean).join(" · ")}</span>
                {dates && <span className="hidden shrink-0 text-[13px] text-muted-foreground @2xl:inline">{dates[row.posted_on]}</span>}
                {status && <span className="hidden shrink-0 text-[13px] text-muted-foreground @2xl:inline">{status}</span>}
                {company[row.id] && <span role="img" aria-label={`Split with ${nameList(company[row.id] ?? [])}`} title={`Split with ${nameList(company[row.id] ?? [])}`} className="flex shrink-0 -space-x-1 self-center">{company[row.id]?.slice(0, 4).map(name => <span key={name} className="rounded-full bg-card ring-2 ring-card"><Avatar name={name} size="xs" /></span>)}</span>}
                {row.review_reasons?.length ? <span className="shrink-0 text-[12.5px] font-medium text-warning">Check</span> : null}
                {row.tags?.map(tag => <span key={tag} className="hidden shrink-0 rounded-md bg-muted px-1.5 py-px text-xs text-muted-foreground @4xl:inline">{tag}</span>)}
              </span></td>
              <td className="overflow-hidden">{parts ? <span className={cn("hidden text-[13px] text-muted-foreground", showsCategory && "@2xl:inline")}>{category || "Split"}</span> : <CategoryPicker value={category || null} options={categories} label={`Category for ${row.description}: ${category || "none"}`} onPick={name => recategorize(row, row.version, name, category)}
                className={cn("-ml-2 hidden h-8 max-w-full items-center gap-1 rounded-lg px-2 text-[13px] hover:bg-foreground/[0.07]", showsCategory && "@2xl:inline-flex", category ? "text-muted-foreground hover:text-foreground" : "text-subtle hover:text-foreground")}>
                <span className="truncate">{category || uncategorized}</span><ChevronDown className="size-3.5 shrink-0 opacity-0 group-hover/row:opacity-60" aria-hidden="true" /></CategoryPicker>}</td>
              <td className="overflow-hidden"><span className={cn("hidden truncate text-[13px] text-muted-foreground", showsAccount && "@4xl:block")}>{accountNames[row.account_id] ?? "Unknown"}</span></td>
              <td className="rounded-r-lg pr-2 text-right font-medium"><Amount minor={row.amount_minor} currency={row.currency_code} locale={locale} className={counts(row) ? undefined : "text-muted-foreground"} /></td>
            </tr>
          </Fragment>;
        })}
      </tbody>
    </table>
    {targets.length > 0 && <BulkBar targets={targets} categories={categories} merchants={merchants} query={query} requestId={requestId} locale={locale} allSelected={allSelected} onSelectAll={() => setSelected(rows.map(row => row.id))} onClear={() => setSelected([])} onApplied={bulkApplied} />}
    <Toast message={toast} onDone={() => setToast(null)} />
  </div>;
}
