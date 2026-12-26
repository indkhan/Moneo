"use client";

import { Check, ChevronDown, Search, SlidersHorizontal, X, Layers, Plus, Users } from "lucide-react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useMemo, useOptimistic, useRef, useState, useTransition, type FormEvent } from "react";
import { IntentLink, SafeForm, Toast, type ToastMessage, useBusy } from "@/components/app-shell";
import { Amount, CategoryTile, control, fieldLabel, ghostButton, primaryButton, chip, DirectionToggle, quietLink, segment, segmentedGroup, amountControl, iconButton, textarea } from "@/components/ui/page";
import { CategoryPicker, CategoryCombobox, resolveCategory } from "@/components/ui/drawer";
import { cn } from "@/lib/utils";
import { nameList, Avatar, ME_BAR, MeAvatar, personTone, ShareBar, buildPeopleSplit, type PeopleParticipant } from "@/app/money/shared-expenses/people-ui";
import { setTransactionCategory, undoBulkEdit, createManualTransactionSafely, splitTransactionSafely, quickEditTransactionSafely, verifiedLinkSafely } from "./actions";
import { counts, kindLabel, kindOf, statusLabel, compileFilterQuery } from "./labels";
import { useWindowEvent } from "@/lib/use-polling";
import { calendarDate } from "@/lib/finance/calendar";
import { formatInputAmount, formatMoney, parseManualAmount, formatMoney as formatCurrency } from "@/lib/finance/format";
import { amountBounds, shownBounds, absMinor } from "@/lib/finance/minor";
import { MEANING_LABELS, type Meaning, type MeaningAnswer } from "@/lib/organize/meaning-labels";
import { answer, takeBack } from "@/lib/question-actions";
import type { AnswerUndo } from "@/lib/questions";
import { PeoplePicker, type Company } from "@/app/money/shared-expenses/payback-review";
import type { splitInput } from "@/lib/finance/transaction-input";
import { impliedRate } from "@/lib/finance/fx";
import { comparisonMinor, transferPrincipal, type LinkRate } from "@/lib/finance/verified-links";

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

type FilterNamed = { id: string; name: string };
export type FilterValues = Partial<Record<"q" | "from" | "to" | "account" | "category" | "merchant" | "status" | "kind" | "direction" | "tag" | "event" | "minAmount" | "maxAmount" | "sort" | "group", string>>;
const filterField = `${control} w-full`;
export const barButton = "inline-flex h-10 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-[13.5px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground lg:h-9";
export function FilterBar({ values, accounts, categories, merchants, displayCurrency, timezone = "UTC" }: {
  values: FilterValues; accounts: (FilterNamed & { currency_code: string })[]; categories: FilterNamed[]; merchants: FilterNamed[]; displayCurrency: string; timezone?: string;
}) {
  const router = useRouter();
  const box = useRef<HTMLDivElement>(null);
  const [account, setAccount] = useState(values.account ?? "");
  const [error, setError] = useState("");
  const [direction, setDirection] = useState(values.direction ?? "");
  const [open, setOpen] = useState(false);
  const currency = accounts.find(row => row.id === account)?.currency_code ?? displayCurrency;
  const decimal = (minor?: string) => minor === undefined ? "" : formatInputAmount(minor, currency);
  const shown = shownBounds(values.direction, values.minAmount, values.maxAmount);
  const categoryOptions = [{ id: "none", name: "Uncategorized" }, ...categories];
  const [categoryText, setCategoryText] = useState(categoryOptions.find(row => row.id === values.category)?.name ?? "");
  const categoryId = (choice => choice && "id" in choice ? choice.id : "")(resolveCategory(categoryOptions, categoryText));
  const go = (query: URLSearchParams) => router.push(`/money/transactions${query.size ? `?${query}` : ""}`, { scroll: false });

  useWindowEvent("pointerdown", event => { if (!box.current?.contains(event.target as Node)) setOpen(false); }, { active: open });
  useWindowEvent("keydown", event => { if (event.key === "Escape" && !event.defaultPrevented) { event.preventDefault(); setOpen(false); } }, { active: open, capture: true });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const params = new URLSearchParams();
    if (categoryText.trim() && !categoryId) { setError("Choose a category from the list"); return; }
    try {
      for (const [key, raw] of form) {
        const value = String(raw).trim();
        if (value && key !== "minAmount" && key !== "maxAmount") params.set(key, value);
      }
      const { minAmount, maxAmount } = amountBounds(direction, String(form.get("minAmount") ?? "").trim(), String(form.get("maxAmount") ?? "").trim(), currency);
      if (minAmount !== undefined) params.set("minAmount", minAmount.toString());
      if (maxAmount !== undefined) params.set("maxAmount", maxAmount.toString());
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Check the amount"); return; }
    if (values.sort) params.set("sort", values.sort);
    if (values.group) params.set("group", values.group);
    setError("");
    setOpen(false);
    go(params);
  }

  function ask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = String(new FormData(event.currentTarget).get("ask") ?? "").trim();
    if (!text) return;
    const { params } = compileFilterQuery(text, { today: calendarDate(new Date(), timezone), currency, accounts, categories, merchants });
    go(new URLSearchParams(Object.entries(params).filter((entry): entry is [string, string] => Boolean(entry[1]))));
  }

  const active = Object.entries(values).filter(([key, value]) => value && key !== "sort" && key !== "group").length;
  return <div ref={box} className="relative flex min-w-0 flex-1 items-center gap-1">
    <form onSubmit={ask} role="search" aria-label="Find transactions" className="relative min-w-0 flex-1">
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
      <input id="ledger-search" name="ask" type="search" maxLength={200} placeholder="Coffee over 5 last month" aria-label="Find transactions" className="h-10 w-full rounded-lg bg-muted pl-9 pr-3 text-sm outline-offset-0 placeholder:text-muted-foreground lg:h-9" />
    </form>
    <button type="button" aria-expanded={open} aria-controls="ledger-filters" onClick={() => setOpen(!open)} className={cn(barButton, (open || active > 0) && "text-foreground")}><SlidersHorizontal className="size-4" aria-hidden="true" />Filters{active ? <span className="rounded-full bg-foreground px-1.5 text-[11px] font-medium leading-4 text-background">{active}</span> : null}</button>
    <form id="ledger-filters" hidden={!open} onSubmit={submit} aria-label="Filter transactions" className="absolute inset-x-0 top-full z-30 mt-2 grid max-w-xl grid-cols-2 gap-x-3 gap-y-3.5 rounded-2xl border border-border bg-card p-5 shadow-[0_16px_48px_-12px_rgb(0_0_0/0.3)] sm:left-auto sm:w-[34rem] [&[hidden]]:hidden">
      <label className={`${fieldLabel} col-span-2`}>Description<input name="q" defaultValue={values.q} maxLength={200} className={filterField} /></label>
      <label className={fieldLabel}>From<input name="from" type="date" defaultValue={values.from} aria-label="From date" className={filterField} /></label>
      <label className={fieldLabel}>To<input name="to" type="date" defaultValue={values.to} aria-label="To date" className={filterField} /></label>
      <label className={fieldLabel}>Account<select name="account" value={account} onChange={event => setAccount(event.target.value)} className={filterField}><option value="">All</option>{accounts.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
      <input type="hidden" name="category" value={categoryId} />
      <div className={fieldLabel}><span aria-hidden="true">Category</span><CategoryCombobox label="Category" options={categoryOptions} value={categoryText} placeholder="All" onChange={setCategoryText} /></div>
      <label className={fieldLabel}>Merchant<select name="merchant" defaultValue={values.merchant ?? ""} className={filterField}><option value="">All</option><option value="none">Unknown</option>{merchants.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
      <label className={fieldLabel}>Direction<select name="direction" value={direction} onChange={event => setDirection(event.target.value)} className={filterField}><option value="">In and out</option><option value="income">Money in</option><option value="outflow">Money out</option></select></label>
      <label className={fieldLabel}>{direction ? "At least" : "Amount from"}<input key={`min-${currency}`} name="minAmount" defaultValue={decimal(shown.from)} placeholder={direction ? "10" : "-50"} aria-label={`Smallest amount in ${currency}`} inputMode="decimal" className={filterField} /></label>
      <label className={fieldLabel}>{direction ? "At most" : "Amount to"}<input key={`max-${currency}`} name="maxAmount" defaultValue={decimal(shown.to)} placeholder={direction ? "50" : "-10"} aria-label={`Largest amount in ${currency}`} inputMode="decimal" className={filterField} /></label>
      <label className={fieldLabel}>Type<select name="kind" defaultValue={values.kind ?? ""} className={filterField}><option value="">Any</option><option value="ordinary">Regular</option><option value="transfer">Transfer</option><option value="refund">Money back</option><option value="neither">Doesn’t count</option><option value="unsure">Not sure</option></select></label>
      <label className={fieldLabel}>Status<select name="status" defaultValue={values.status ?? ""} className={filterField}><option value="">Any</option><option value="posted">Posted</option><option value="pending">Pending</option></select></label>
      <label className={fieldLabel}>Tag<input name="tag" defaultValue={values.tag} aria-label="Filter by tag" maxLength={40} className={filterField} /></label>
      <label className={fieldLabel}>Trip or event<input name="event" defaultValue={values.event} aria-label="Filter by spending group" maxLength={120} className={filterField} /></label>
      {error && <p role="alert" className="col-span-2 text-sm text-danger">{error}</p>}
      <div className="col-span-2 mt-1 flex justify-end gap-2">{active > 0 && <button type="button" onClick={() => { setOpen(false); go(new URLSearchParams()); }} className={ghostButton}>Clear</button>}<button className={primaryButton}>Apply filters</button></div>
    </form>
  </div>;
}

const field = `${control} w-full`;
export function ManualTransactionForm({ accounts, categories, today, requestId }: {
  accounts: { id: string; name: string; currency_code: string }[]; categories: { id: string; name: string }[]; today: string; requestId: string;
}) {
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? "");
  const currency = accounts.find(account => account.id === accountId)?.currency_code;
  return <SafeForm action={createManualTransactionSafely} className="grid grid-cols-2 gap-x-3 gap-y-4">
    <input type="hidden" name="requestId" value={requestId} />
    <DirectionToggle className="col-span-2" />
    <label className={`${fieldLabel} col-span-2`}>Amount ({currency})<input name="amount" required maxLength={30} inputMode="decimal" placeholder="0.00" autoFocus className="h-14 w-full rounded-lg border border-input bg-card px-3 text-2xl font-semibold text-foreground" /></label>
    <label className={`${fieldLabel} col-span-2`}>Description<input name="description" required maxLength={500} className={field} /></label>
    <label className={fieldLabel}>Category<select name="categoryId" className={field}><option value="">None</option>{categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
    <label className={fieldLabel}>Date<input name="postedOn" type="date" required defaultValue={today} aria-label="Posting date" className={field} /></label>
    <label className={fieldLabel}>Account<select name="accountId" required value={accountId} onChange={event => setAccountId(event.target.value)} className={field}>{accounts.map(account => <option key={account.id} value={account.id}>{account.name} ({account.currency_code})</option>)}</select></label>
    <label className={fieldLabel}>Status<select name="status" defaultValue="posted" className={field}><option value="posted">Posted</option><option value="pending">Pending</option></select></label>
    <label className={`${fieldLabel} col-span-2`}>Note<input name="note" maxLength={2000} className={field} /></label>
    <button className={`${primaryButton} col-span-2 mt-2`}>Add transaction</button>
  </SafeForm>;
}

const INCOMING = ["earned", "back", "neither"] as const satisfies Meaning[];
export function MeaningChoice({ id, meaning, incoming, shared, payee, before }: { id: string; meaning: string | null; incoming: boolean; shared: boolean; payee: { id: string; name: string } | null; before?: AnswerUndo }) {
  const [always, setAlways] = useState(meaning === "unsure"), [undo, setUndo] = useState(before), [busy, start] = useBusy(), [error, setError] = useState<string>();
  const run = (work: () => Promise<{ error?: string; undo?: AnswerUndo }>, failed: string) => start(async () => {
    setError(undefined);
    const result = await work().catch((): { error: string; undo?: AnswerUndo } => ({ error: failed }));
    if (result.error) setError(result.error); else setUndo(result.undo);
  });
  const choose = (value: MeaningAnswer) => run(() => answer(always && payee ? `meaning:${payee.id}` : `meaning:payment:${id}`, value), "Could not save. Try again.");
  const back = undo && <button type="button" disabled={busy} className={quietLink} onClick={() => run(async () => ({ undo: undefined, ...await takeBack(undo) }), "Could not undo. Try again.")}>Undo</button>;
  return <section aria-label="Counts as" className="space-y-2.5 text-sm">
    {incoming ? <>
      <div role="group" aria-label="Counts as" className={`${segmentedGroup} w-full`}>{INCOMING.map(value => <button key={value} type="button" disabled={busy} aria-pressed={meaning === value} onClick={() => choose(value)} className={`${segment(meaning === value)} h-8 flex-1 justify-center text-[13px]`}>{MEANING_LABELS[value]}</button>)}</div>
      {(payee || back) && <div className="flex min-h-6 items-center justify-between gap-3">{payee ? <label className="flex min-w-0 items-center gap-2 text-muted-foreground"><input type="checkbox" checked={always} onChange={event => setAlways(event.target.checked)} className="size-4 accent-foreground" /><span className="truncate">Always for {payee.name}</span></label> : <span />}{back}</div>}
    </> : meaning === "neither" ? <p className="flex items-center gap-3 text-muted-foreground">Left out of spending<button type="button" disabled={busy} onClick={() => choose("spent")} className={quietLink}>Count it</button></p>
      : !shared && <button type="button" disabled={busy} onClick={() => choose("neither")} className={quietLink}>Leave out of spending</button>}
    {error && <p role="alert" className="text-danger">{error}</p>}
  </section>;
}

function PeopleSplit({ id, version, amountMinor, currency, categories, query, requestId, locale, company, currentCategoryId }: {
  id: string; version: number; amountMinor: string; currency: string; categories: { id: string; name: string }[]; query: string; requestId: string; locale?: string; company: Company; currentCategoryId: string | null;
}) {
  const money = (minor: bigint) => formatMoney(minor, currency, locale);
  const [participants, setParticipants] = useState<PeopleParticipant[]>([]);
  const [withMe, setWithMe] = useState(true);
  const [meCategoryId, setMeCategoryId] = useState(currentCategoryId ?? "");
  const [extraCategories, setExtraCategories] = useState<{ amount: string; categoryId: string | null }[]>([]);
  const total = absMinor(amountMinor);

  let built: ReturnType<typeof buildPeopleSplit> | null = null, problem: string | null = null;
  if (participants.length) {
    try { built = buildPeopleSplit({ totalAbsMinor: total, currency, withMe, meCategoryId: meCategoryId || null, extraCategories: withMe ? extraCategories : [], participants, people: company.people }); }
    catch (cause) { problem = cause instanceof Error ? cause.message : "Check the amounts"; }
  }
  const patch = (index: number, amount: string) => setParticipants(participants.map((row, i) => i === index ? { ...row, amount } : row));
  const categoryOptions = <><option value="">No category</option>{categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</>;

  return <SafeForm action={splitTransactionSafely} className="flex flex-col gap-4">
    <input type="hidden" name="id" value={id} /><input type="hidden" name="version" value={version} /><input type="hidden" name="requestId" value={requestId} /><input type="hidden" name="query" value={query} />
    <input type="hidden" name="children" value={JSON.stringify(built?.children ?? [])} /><input type="hidden" name="confirmed" value="true" />
    <PeoplePicker company={company} chosen={participants} onChange={setParticipants} most={19 - extraCategories.length} />
    {participants.length > 0 && <>
      {built && <ShareBar label="Who pays what" parts={[{ key: "me", minor: built.meMinor, className: ME_BAR }, ...built.shares.map(share => ({ key: share.name, minor: share.amountMinor, className: personTone(share.name.toLowerCase()).bar }))]} />}
      <ul className="space-y-2 text-sm">
        {withMe && <li className="flex min-h-9 items-center gap-2.5">
          <MeAvatar size="sm" />
          <select aria-label="Your category" value={meCategoryId} onChange={event => setMeCategoryId(event.target.value)} className="-ml-1 min-w-0 flex-1 truncate rounded bg-transparent py-1 pl-1 text-muted-foreground focus-visible:outline-2 focus-visible:outline-brand">{categoryOptions}</select>
          <span className="tabular-nums">{built ? money(built.meMinor) : "—"}</span>
          <button type="button" aria-label="Leave me out" title="Leave me out" onClick={() => setWithMe(false)} className={`${iconButton} -mr-2`}><X className="size-4" aria-hidden="true" /></button>
        </li>}
        {withMe && extraCategories.map((row, index) => <li key={index} className="flex items-center gap-2 pl-8">
          <select aria-label="Category for part of your share" value={row.categoryId ?? ""} onChange={event => setExtraCategories(extraCategories.map((item, i) => i === index ? { ...item, categoryId: event.target.value || null } : item))} className={`${control} flex-1`}>{categoryOptions}</select>
          <input aria-label="Amount in that category" value={row.amount} inputMode="decimal" placeholder="0.00" onChange={event => setExtraCategories(extraCategories.map((item, i) => i === index ? { ...item, amount: event.target.value } : item))} className={`${amountControl} w-24`} />
          <button type="button" aria-label="Remove category" onClick={() => setExtraCategories(extraCategories.filter((_, i) => i !== index))} className={`${iconButton} -mr-2`}><X className="size-4" aria-hidden="true" /></button>
        </li>)}
        {participants.map((participant, index) => <li key={participant.personId ?? participant.name} className="flex min-h-9 items-center gap-2.5">
          <Avatar name={participant.name} size="sm" /><span className="min-w-0 flex-1 truncate font-medium">{participant.name}</span>
          <input aria-label={`Amount for ${participant.name}`} value={participant.amount ?? ""} inputMode="decimal" placeholder={built?.shares[index] ? formatInputAmount(built.shares[index].amountMinor, currency) : "0.00"} onChange={event => patch(index, event.target.value)} className={`${amountControl} w-28 placeholder:text-foreground`} />
          <button type="button" aria-label={`Remove ${participant.name}`} onClick={() => setParticipants(participants.filter((_, i) => i !== index))} className={`${iconButton} -mr-2`}><X className="size-4" aria-hidden="true" /></button>
        </li>)}
      </ul>
      {problem && <p role="alert" className="text-sm text-danger">{problem}</p>}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <button disabled={!built} className={primaryButton}>Split</button>
        {withMe ? participants.length + extraCategories.length < 19 && <button type="button" onClick={() => setExtraCategories([...extraCategories, { amount: "", categoryId: null }])} className={quietLink}>Split my share by category</button>
          : <button type="button" onClick={() => setWithMe(true)} className={quietLink}>Add me back</button>}
      </div>
    </>}
  </SafeForm>;
}

type QuickEditNamed = { id: string; name: string };
export function QuickEdit({ id, version, query, requestId, category, note, merchantId, categories, merchants, categoryLocked }: {
  id: string; version: number; query: string; requestId: string; category: string; note: string; merchantId: string; categories: QuickEditNamed[]; merchants: QuickEditNamed[]; categoryLocked: boolean;
}) {
  const [text, setText] = useState(category), [merchant, setMerchant] = useState(merchantId), [noteText, setNoteText] = useState(note);
  const dirty = text !== category || merchant !== merchantId || noteText !== note;
  return <SafeForm action={quickEditTransactionSafely} className="grid grid-cols-2 gap-3">
    {Object.entries({ id, version, query, requestId, originalCategory: category, originalNote: note, originalMerchant: merchantId, category: text }).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
    <div className={fieldLabel}><span aria-hidden="true">Category</span><CategoryCombobox label="Category" options={categories} value={text} onChange={setText} allowCreate disabled={categoryLocked} placeholder="None" />{categoryLocked && <span>Split. Undo it to change.</span>}</div>
    <label className={fieldLabel}>Merchant<select name="merchant" value={merchant} onChange={event => setMerchant(event.target.value)} className={`${control} w-full`}><option value="">Unknown</option>{merchants.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}</select></label>
    <label className={`${fieldLabel} col-span-2`}>Note<textarea name="note" value={noteText} onChange={event => setNoteText(event.target.value)} maxLength={2000} rows={noteText.length > 60 ? 3 : 1} className={textarea} /></label>
    {dirty && <button className={`${primaryButton} col-span-2`}>Save</button>}
  </SafeForm>;
}

export function SplitEditor({ id, version, amountMinor, currency, categories, query, requestId, locale, company, currentCategoryId = null, open = false }: {
  id: string; version: number; amountMinor: string; currency: string; categories: { id: string; name: string }[]; query: string; requestId: string; locale?: string;
  company: Company; currentCategoryId?: string | null; open?: boolean;
}) {
  const formatMoney = (amount: Parameters<typeof formatCurrency>[0], shareCurrency: string) => formatCurrency(amount, shareCurrency, locale);
  const [mode, setMode] = useState<"people" | "categories" | null>(open && BigInt(amountMinor) < 0n ? "people" : null);
  const [rows, setRows] = useState([{ amount: "", categoryId: "", note: "" }, { amount: "", categoryId: "", note: "" }]);
  const [preview, setPreview] = useState<ReturnType<typeof splitInput> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const parent = BigInt(amountMinor), total = absMinor(parent);
  const moneyOut = parent < 0n;
  const signed = (amount: string) => { const plain = amount.trim().replace(/^-/, ""); return plain && parent < 0n ? `-${plain}` : plain; };
  const input = rows.map(row => ({ ...row, amount: signed(row.amount), categoryId: row.categoryId || null }));
  let allocated: bigint | null = 0n;
  for (const row of rows) { if (!row.amount.trim()) continue; try { const minor = parseManualAmount(row.amount.trim().replace(/^-/, ""), currency); allocated = allocated === null ? null : allocated + minor; } catch { allocated = null; } }
  const left = allocated === null ? null : total - allocated;
  const invalidate = () => { setPreview(null); setError(null); };
  function change(index: number, key: "amount" | "categoryId" | "note", value: string) {
    setRows(rows.map((row, i) => i === index ? { ...row, [key]: value } : row)); invalidate();
  }
  const confirmPreview = async () => {
    try {
      const { splitInput } = await import("@/lib/finance/transaction-input");
      setPreview(splitInput(input, currency, BigInt(amountMinor)));
      setError(null);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Invalid allocations"); }
  };
  const toggle = (next: "people" | "categories") => { setMode(current => current === next ? null : next); invalidate(); };

  return <section aria-label="Split" className="space-y-4">
    <div className="flex flex-wrap gap-2">
      {moneyOut && <button type="button" aria-expanded={mode === "people"} onClick={() => toggle("people")} className={chip(mode === "people")}><Users className="size-4" aria-hidden="true" />Split with friends</button>}
      <button type="button" aria-expanded={mode === "categories"} onClick={() => toggle("categories")} className={chip(mode === "categories")}><Layers className="size-4" aria-hidden="true" />Split by category</button>
    </div>
    {mode === "people" && <div className="rounded-xl border border-border p-4">
      <PeopleSplit id={id} version={version} amountMinor={amountMinor} currency={currency} categories={categories} query={query} requestId={requestId} locale={locale} company={company} currentCategoryId={currentCategoryId} />
    </div>}
    <div hidden={mode !== "categories"} className="rounded-xl border border-border p-4">
      <SafeForm action={splitTransactionSafely} className="flex flex-col gap-3">
        <input type="hidden" name="id" value={id} /><input type="hidden" name="version" value={version} /><input type="hidden" name="requestId" value={requestId} /><input type="hidden" name="query" value={query} /><input type="hidden" name="children" value={JSON.stringify(input)} />
        <ul className="space-y-4">{rows.map((row, index) => <li key={index} className="space-y-2">
          <div className="flex items-center gap-2">
            <select aria-label="Category" value={row.categoryId} onChange={event => change(index, "categoryId", event.target.value)} className={`${control} flex-1`}><option value="">Uncategorized</option>{categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</select>
            <input aria-label={`Amount (${currency})`} value={row.amount} onChange={event => change(index, "amount", event.target.value)} required inputMode="decimal" placeholder="0.00" className={`${amountControl} w-28`} />
            {rows.length > 2 && <button type="button" aria-label="Remove allocation" onClick={() => { setRows(rows.filter((_, i) => i !== index)); setPreview(null); }} className={`${ghostButton} shrink-0`}><X className="size-4" aria-hidden="true" /></button>}
          </div>
          <input aria-label="Allocation note" value={row.note} maxLength={500} onChange={event => change(index, "note", event.target.value)} placeholder="Note" className={`${control} w-full`} />
        </li>)}</ul>
        <div className="flex flex-wrap items-center justify-between gap-2">
          {rows.length < 20 && <button type="button" onClick={() => { setRows([...rows, { amount: "", categoryId: "", note: "" }]); setPreview(null); }} className={`${ghostButton} -ml-3`}><Plus className="size-4" aria-hidden="true" />Add allocation</button>}
          <p role="status" className={`ml-auto text-right font-mono text-sm tabular-nums ${left !== null && left < 0n ? "text-danger" : "text-muted-foreground"}`}>{left === null ? "Check the amounts" : left === 0n ? `All ${formatMoney(total, currency)} allocated` : left > 0n ? `${formatMoney(left, currency)} left of ${formatMoney(total, currency)}` : `${formatMoney(-left, currency)} over ${formatMoney(total, currency)}`}</p>
        </div>
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        {!preview && <button type="button" onClick={() => void confirmPreview()} className={`${primaryButton} self-start`}>Preview splits</button>}
        {preview && <div className="flex flex-col gap-3 rounded-lg bg-muted p-3 text-sm">
          <ul className="space-y-1">{preview.map((row, index) => <li key={index} className="flex justify-between gap-3"><span className="min-w-0">{categories.find(category => category.id === row.category_id)?.name ?? "Uncategorized"}{row.note ? <span className="text-muted-foreground"> · {row.note}</span> : null}</span><span className="shrink-0 font-mono tabular-nums">{formatMoney(row.amount_minor, currency)}</span></li>)}</ul>
          <p className="text-muted-foreground">Spending uses these parts. The amount, balance and source stay the same.</p>
          <input type="hidden" name="confirmed" value="true" /><button className={`${primaryButton} self-start`}>Confirm splits</button>
        </div>}
      </SafeForm>
    </div>
  </section>;
}

export type LinkPosting = { id: string; version: number; posted_on: string; description: string; amount_minor: string; currency_code: string };
export function VerifiedLinkEditor({ primary, candidates, rates, categories, operation, query, locale }: { primary:LinkPosting; candidates:LinkPosting[]; rates:(LinkRate & {id:string;rate_date:string;source:string})[]; categories:{id:string;name:string}[]; operation:"transfer"|"refund"; query:string;locale?:string }) {
  const formatMoney=(amount:Parameters<typeof formatCurrency>[0],currency:string)=>formatCurrency(amount,currency,locale);
  const [requestId]=useState(()=>crypto.randomUUID()); const [otherId,setOtherId]=useState(""); const [amounts,setAmounts]=useState(["0","0"]);
  const [treatments,setTreatments]=useState<("included"|"additional")[]>(["included","included"]); const [notes,setNotes]=useState(["",""]); const [categoryIds,setCategoryIds]=useState(["",""]);
  const [reviewed,setReviewed]=useState(false);
  const other=candidates.find(row=>row.id===otherId);
  const needsRate=Boolean(other)&&other?.currency_code!==primary.currency_code;
  const rate=needsRate&&operation==="refund"?rates.filter(rate=>rate.rate_date<=primary.posted_on&&[rate.from_currency,rate.to_currency].includes(primary.currency_code)&&[rate.from_currency,rate.to_currency].includes(other?.currency_code??"")).sort((a,b)=>b.rate_date.localeCompare(a.rate_date))[0]??null:null;
  let preview=""; let valid=false; let fees: {transaction_id:string;fee_minor:string;treatment:string;category_id:string|null;note:string}[]=[];
  try {
    if(other) {
      const postings=[primary,other]; const values=postings.map((row,index)=>parseManualAmount(amounts[index],row.currency_code));
      if(values.some(value=>value<0n)) throw new Error("Fee amounts must be nonnegative");
      fees=values.flatMap((amount,index)=>amount===0n?[]:[{transaction_id:postings[index].id,fee_minor:amount.toString(),treatment:treatments[index],category_id:categoryIds[index]||null,note:notes[index].trim()}]);
      if(fees.some(fee=>!fee.note)) throw new Error("Document the source evidence for each fee");
      if(needsRate && operation==="refund" && !rate) throw new Error(`No ${other.currency_code} rate for ${primary.posted_on}. Add one under Currency.`);
      if(operation==="transfer") {
        const a=transferPrincipal(BigInt(primary.amount_minor),values[0],treatments[0]); const b=transferPrincipal(BigInt(other.amount_minor),values[1],treatments[1]);
        const compared=needsRate?b:comparisonMinor(a,primary.currency_code,other.currency_code,null);
        if(compared!==b) throw new Error(`Principals differ: comparison ${formatMoney(compared,other.currency_code)} versus ${formatMoney(b,other.currency_code)}`);
        preview=`${needsRate?`1 ${primary.currency_code} = ${impliedRate(a,primary.currency_code,b,other.currency_code)} ${other.currency_code}. `:""}Neither side counts as income or spending.${fees.length?` Fees stay as expenses: ${fees.map(fee=>formatMoney(fee.fee_minor,postings.find(row=>row.id===fee.transaction_id)!.currency_code)).join(" + ")}.`:""}${fees.some(fee=>fee.treatment==="additional")?" Additional fees also lower the account balance.":""}`;
      } else {
        const equivalent=comparisonMinor(BigInt(primary.amount_minor),primary.currency_code,other.currency_code,rate);
        preview=`Takes ${formatMoney(equivalent,other.currency_code)} off the purchase, in the purchase’s month.`;
      }
      valid=true;
    }
  } catch(error) { preview=error instanceof Error?error.message:"Review the posting evidence"; }
  const changed=()=>setReviewed(false);
  const update=<Value,>(list:Value[],set:(next:Value[])=>void,index:number,value:Value)=>{set(list.map((item,i)=>i===index?value:item));changed();};
  return <SafeForm action={verifiedLinkSafely} className="flex flex-col gap-3">
    <input type="hidden" name="id" value={primary.id}/><input type="hidden" name="version" value={primary.version}/><input type="hidden" name="otherVersion" value={other?.version??""}/><input type="hidden" name="operation" value={operation}/><input type="hidden" name="requestId" value={requestId}/><input type="hidden" name="query" value={query}/><input type="hidden" name="fees" value={JSON.stringify(operation==="transfer"?fees:[])}/>
    <label className={fieldLabel}>{operation==="transfer"?"Other side":"Original purchase"}<select name="otherId" required value={otherId} onChange={event=>{setOtherId(event.target.value);changed();}} className={`${control} w-full`}><option value="">{candidates.length?"Choose a transaction":"None found"}</option>{candidates.map(row=><option key={row.id} value={row.id}>{row.posted_on} · {row.description} · {formatMoney(row.amount_minor,row.currency_code)}</option>)}</select></label>
    {candidates.length>=100&&<p className="text-[13px] text-muted-foreground">Newest 100. Search for older ones.</p>}
    {other&&<a href={`/money/transactions?transaction=${other.id}`} target="_blank" rel="noopener noreferrer" className={`${quietLink} self-start`}>Open it in a new tab ↗</a>}
    <input type="hidden" name="fxRateId" value={rate?.id??""}/>
    {operation==="transfer" && [primary,other].map((row,index)=>row&&<details key={row.id} className="min-w-0"><summary className={`${quietLink} cursor-pointer truncate`}>Fee on {row.description}</summary>
      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        <label className={fieldLabel}>Fee ({row.currency_code})<input value={amounts[index]} onChange={event=>update(amounts,setAmounts,index,event.target.value)} inputMode="decimal" className={amountControl}/></label>
        <label className={fieldLabel}>Charged<select value={treatments[index]} onChange={event=>update(treatments,setTreatments,index,event.target.value as "included"|"additional")} className={control}><option value="included">Inside this amount</option><option value="additional">Separately, on top</option></select></label>
        <label className={fieldLabel}>Fee category<select value={categoryIds[index]} onChange={event=>update(categoryIds,setCategoryIds,index,event.target.value)} className={control}><option value="">Uncategorized</option>{categories.map(category=><option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
        <label className={fieldLabel}>Where the fee is shown<input value={notes[index]} maxLength={500} onChange={event=>update(notes,setNotes,index,event.target.value)} className={control}/></label>
      </div>
    </details>)}
    {preview&&<p role="status" className={`text-sm ${valid?"text-muted-foreground":"text-danger"}`}>{preview}</p>}
    {other&&<label className="flex items-center gap-2 text-sm"><input type="checkbox" name="confirmed" value="true" checked={reviewed} onChange={event=>setReviewed(event.target.checked)}/>I checked both records</label>}
    <button disabled={!valid||!reviewed} className={`${primaryButton} self-start`}>Link {operation}</button>
  </SafeForm>;
}
