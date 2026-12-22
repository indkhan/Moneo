"use client";

import { Search, SlidersHorizontal } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { CategoryCombobox, resolveCategory } from "@/components/category-combobox";
import { control, fieldLabel, ghostButton, primaryButton } from "@/components/form-styles";
import { calendarDate } from "@/lib/finance/calendar";
import { formatInputAmount } from "@/lib/finance/format";
import { amountBounds, shownBounds } from "@/lib/finance/transaction-input";
import { cn } from "@/lib/utils";
import { compileFilterQuery } from "./nl-filter";

type Named = { id: string; name: string };
export type FilterValues = Partial<Record<"q" | "from" | "to" | "account" | "category" | "merchant" | "status" | "kind" | "direction" | "tag" | "event" | "minAmount" | "maxAmount" | "sort" | "group", string>>;

const field = `${control} w-full`;
export const barButton = "inline-flex h-10 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-[13.5px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground lg:h-9";

export function FilterBar({ values, accounts, categories, merchants, displayCurrency, timezone = "UTC" }: {
  values: FilterValues; accounts: (Named & { currency_code: string })[]; categories: Named[]; merchants: Named[]; displayCurrency: string; timezone?: string;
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

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape" && !event.defaultPrevented) { event.preventDefault(); setOpen(false); } };
    window.addEventListener("pointerdown", outside);
    window.addEventListener("keydown", escape, true);
    return () => { window.removeEventListener("pointerdown", outside); window.removeEventListener("keydown", escape, true); };
  }, [open]);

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
      <label className={`${fieldLabel} col-span-2`}>Description<input name="q" defaultValue={values.q} maxLength={200} className={field} /></label>
      <label className={fieldLabel}>From<input name="from" type="date" defaultValue={values.from} aria-label="From date" className={field} /></label>
      <label className={fieldLabel}>To<input name="to" type="date" defaultValue={values.to} aria-label="To date" className={field} /></label>
      <label className={fieldLabel}>Account<select name="account" value={account} onChange={event => setAccount(event.target.value)} className={field}><option value="">All</option>{accounts.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
      <input type="hidden" name="category" value={categoryId} />
      <div className={fieldLabel}><span aria-hidden="true">Category</span><CategoryCombobox label="Category" options={categoryOptions} value={categoryText} placeholder="All" onChange={setCategoryText} /></div>
      <label className={fieldLabel}>Merchant<select name="merchant" defaultValue={values.merchant ?? ""} className={field}><option value="">All</option><option value="none">Unknown</option>{merchants.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
      <label className={fieldLabel}>Direction<select name="direction" value={direction} onChange={event => setDirection(event.target.value)} className={field}><option value="">In and out</option><option value="income">Money in</option><option value="outflow">Money out</option></select></label>
      <label className={fieldLabel}>{direction ? "At least" : "Amount from"}<input key={`min-${currency}`} name="minAmount" defaultValue={decimal(shown.from)} placeholder={direction ? "10" : "-50"} aria-label={`Smallest amount in ${currency}`} inputMode="decimal" className={field} /></label>
      <label className={fieldLabel}>{direction ? "At most" : "Amount to"}<input key={`max-${currency}`} name="maxAmount" defaultValue={decimal(shown.to)} placeholder={direction ? "50" : "-10"} aria-label={`Largest amount in ${currency}`} inputMode="decimal" className={field} /></label>
      <label className={fieldLabel}>Type<select name="kind" defaultValue={values.kind ?? ""} className={field}><option value="">Any</option><option value="ordinary">Regular</option><option value="transfer">Transfer</option><option value="refund">Refund</option></select></label>
      <label className={fieldLabel}>Status<select name="status" defaultValue={values.status ?? ""} className={field}><option value="">Any</option><option value="posted">Posted</option><option value="pending">Pending</option></select></label>
      <label className={fieldLabel}>Tag<input name="tag" defaultValue={values.tag} aria-label="Filter by tag" maxLength={40} className={field} /></label>
      <label className={fieldLabel}>Trip or event<input name="event" defaultValue={values.event} aria-label="Filter by spending group" maxLength={120} className={field} /></label>
      {error && <p role="alert" className="col-span-2 text-sm text-danger">{error}</p>}
      <div className="col-span-2 mt-1 flex justify-end gap-2">{active > 0 && <button type="button" onClick={() => { setOpen(false); go(new URLSearchParams()); }} className={ghostButton}>Clear</button>}<button className={primaryButton}>Apply filters</button></div>
    </form>
  </div>;
}
