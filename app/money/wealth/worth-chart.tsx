"use client";

import { useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import { hue } from "@/components/ui/page";
import { niceTicks, cn } from "@/lib/utils";
import { displayFormat } from "@/lib/display-format";
import { formatWholeMoney, formatInputAmount } from "@/lib/finance/format";
import { worthOf, type WorthDay } from "@/lib/finance/worth-history";
import { dayTime } from "@/lib/finance/calendar";
import { Plus } from "lucide-react";
import { chip, outlineButton, control, fieldLabel, primaryButton } from "@/components/form-styles";
import { Drawer, CurrencySelect } from "@/components/ui/drawer";
import { saveWealthItemSafely } from "./actions";
import { SafeForm } from "@/components/app-shell";
import type { WealthItem } from "@/lib/finance/wealth";

type Part = "cash" | "invested" | "people" | "things" | "debts";
const HEIGHT = 260, DAY = 86400000;
const RANGES = [["1M", 31], ["3M", 92], ["1Y", 366], ["All", Infinity]] as const;
const HUES: Record<Part, string> = { cash: "phone", invested: "invest", people: "loan", things: "coffee", debts: "health" };
const NAMES: Record<Part, string> = { cash: "Cash", invested: "Investments", people: "People", things: "Things", debts: "Debts" };
const PARTS = ["cash", "invested", "people", "things", "debts"] as const;
export function WorthChart({ days, currency, locale, moves }: { days: WorthDay[]; currency: string; locale: string; moves: { label: string; minor: string }[] }) {
  const [range, setRange] = useState<number>(366), [active, setActive] = useState<number | null>(null);
  const { money, longDate, dayMonth, monthYear } = useMemo(() => displayFormat(locale), [locale]);
  const parts = PARTS.filter(part => days.some(day => day[part] !== "0"));
  const today = days.at(-1);

  const chart = useMemo(() => {
    const last = days.at(-1), from = last ? dayTime(last.date) - range * DAY : 0, shown = days.filter(day => dayTime(day.date) >= from);
    const first = shown[0];
    if (!first || !last || shown.length < 2) return null;
    const start = dayTime(first.date), end = dayTime(last.date), used = PARTS.filter(part => shown.some(day => day[part] !== "0"));
    const bands = used.map(part => ({ part, edges: shown.map(day => {
      const value = Number(day[part]), sign = Math.sign(value);
      const under = used.slice(0, used.indexOf(part)).reduce((sum, other) => { const minor = Number(day[other]); return Math.sign(minor) === sign ? sum + minor : sum; }, 0);
      return [under, under + value] as const;
    }) }));
    const values = bands.flatMap(band => band.edges.flat()), low = Math.min(0, ...values) * 1.08, high = Math.max(1, ...values) * 1.1;
    const x = (date: string) => ((dayTime(date) - start) / (end - start)) * 100, y = (minor: number) => HEIGHT - ((minor - low) / (high - low)) * HEIGHT;
    const at = (index: number, minor: number) => `${x(shown[index]?.date ?? first.date).toFixed(3)},${y(minor).toFixed(2)}`;
    return { shown, start, end, x, y, ticks: niceTicks(low, high), line: shown.map((day, index) => at(index, Number(worthOf(day)))).join(" "),
      areas: bands.map(({ part, edges }) => ({ part, points: [...edges.map(([, top], index) => at(index, top)), ...edges.map(([base], index) => at(index, base)).reverse()].join(" ") })) };
  }, [days, range]);

  if (!today) return null;
  const day = active === null || !chart ? null : chart.shown[active] ?? null, shown = day ?? today, since = day ? worthOf(today) - worthOf(day) : 0n;
  const signed = (minor: bigint) => `${minor > 0n ? "+" : ""}${money(minor, currency)}`;
  const pick = (clientX: number, box: DOMRect) => {
    if (!chart) return;
    const at = chart.start + ((clientX - box.left) / box.width) * (chart.end - chart.start);
    setActive(chart.shown.reduce((best, item, index) => Math.abs(dayTime(item.date) - at) < Math.abs(dayTime(chart.shown[best]?.date ?? item.date) - at) ? index : best, 0));
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const step = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
    if (!step || !chart) return;
    event.preventDefault();
    setActive(current => Math.max(0, Math.min(chart.shown.length - 1, (current ?? chart.shown.length - 1) + step)));
  };
  const long = !!chart && chart.end - chart.start > 200 * DAY;
  const marks = chart ? [0, 0.25, 0.5, 0.75].map(share => new Date(chart.start + share * (chart.end - chart.start)).toISOString().slice(0, 10)) : [];

  return <section aria-label="Net worth">
    <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-5">
      <div role="status" className="min-w-0">
        <p className="text-[13px] font-medium text-muted-foreground">{day ? longDate(day.date) : "Net worth"}</p>
        <p className="mt-2"><span className={cn("display-figure text-[40px] sm:text-[52px]", !day && "highlighter")}>{money(worthOf(shown), currency)}</span></p>
        <p className="mt-3 flex min-h-5 flex-wrap gap-x-5 gap-y-1 text-[13px] text-muted-foreground">{day
          ? <><span><b className={cn("font-medium", since > 0n ? "text-success" : since < 0n ? "text-danger" : "text-foreground")}>{signed(since)}</b> since</span>{day.uncertain && <span className="text-warning">{day.uncertain}</span>}</>
          : moves.map(move => <span key={move.label}><b className={cn("font-medium", BigInt(move.minor) > 0n ? "text-success" : "text-foreground")}>{signed(BigInt(move.minor))}</b> {move.label}</span>)}</p>
      </div>
      <div role="group" aria-label="Period" className="flex gap-0.5">{RANGES.map(([label, length]) => <button key={label} type="button" aria-pressed={range === length} onClick={() => { setRange(length); setActive(null); }}
        className={cn("h-7 rounded-md px-2 text-[12.5px] font-medium transition-colors", range === length ? "bg-muted text-foreground" : "text-subtle hover:text-foreground")}>{label}</button>)}</div>
    </div>
    <dl className="mt-7 grid grid-cols-2 gap-x-9 gap-y-4 sm:flex sm:flex-wrap">{parts.map(part => <div key={part}><dt className="flex items-center gap-1.5 text-[13px] text-muted-foreground"><span aria-hidden="true" style={hue(HUES[part])} className="hue-fill size-2 rounded-full" />{NAMES[part]}</dt>
      <dd className="mt-0.5 text-[17px] font-medium tracking-[-0.015em]">{money(shown[part], currency)}</dd></div>)}</dl>
    {chart && <div className="relative mt-6" onPointerLeave={() => setActive(null)}>
      <svg role="img" aria-label="Net worth over time. Use the arrow keys to read each day." tabIndex={0} viewBox={`0 0 100 ${HEIGHT}`} preserveAspectRatio="none" style={{ height: HEIGHT }} onKeyDown={onKeyDown} onBlur={() => setActive(null)}
        onPointerMove={event => pick(event.clientX, event.currentTarget.getBoundingClientRect())} onPointerDown={event => pick(event.clientX, event.currentTarget.getBoundingClientRect())} className="relative block w-full cursor-crosshair touch-pan-y overflow-visible rounded-md">
        {chart.areas.map(({ part, points }) => <polygon key={part} points={points} style={hue(HUES[part])} className="hue-area" />)}
        <polyline points={chart.line} fill="none" stroke="currentColor" strokeWidth={2.25} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0" style={{ height: HEIGHT }}>
        {chart.ticks.map(tick => <div key={tick} className={cn("absolute inset-x-0 border-t", tick === 0 ? "border-foreground/40" : "border-foreground/10")} style={{ top: chart.y(tick) }}>{tick !== 0 && <span className="absolute right-0 top-1 text-[11px] text-subtle">{formatWholeMoney(BigInt(Math.round(tick)), currency, locale)}</span>}</div>)}
        {day && <><span className="absolute inset-y-0 w-px bg-foreground/40" style={{ left: `${chart.x(day.date)}%` }} /><span className="absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-[2.5px] border-background bg-foreground" style={{ left: `${chart.x(day.date)}%`, top: chart.y(Number(worthOf(day))) }} /></>}
      </div>
      <div aria-hidden="true" className="mt-2.5 flex justify-between text-[11.5px] text-subtle">{marks.map(date => <span key={date}>{long ? monthYear(date) : dayMonth(date)}</span>)}<span>Today</span></div>
    </div>}
  </section>;
}

export function AddWealth({ forms }: { forms: { key: string; label: string; form: ReactNode }[] }) {
  return <Drawer trigger={<><Plus className="size-4" aria-hidden="true" />Add</>} triggerClassName={outlineButton} title="Add" hash="add"><Choice forms={forms} /></Drawer>;
}
function Choice({ forms }: { forms: { key: string; label: string; form: ReactNode }[] }) {
  const [kind, setKind] = useState(forms[0]?.key);
  return <><div role="group" aria-label="What to add" className="flex flex-wrap gap-1.5">{forms.map(item => <button key={item.key} type="button" aria-pressed={item.key === kind} onClick={() => setKind(item.key)} className={chip(item.key === kind)}>{item.label}</button>)}</div>
    {forms.find(item => item.key === kind)?.form}</>;
}

export function WealthFields({ itemId, requestId, kind, item, accounts, assumptions, pending, today, currency, locale }: { itemId: string; requestId: string; kind: WealthItem["kind"]; item?: WealthItem;
  accounts: { id: string; name: string; type: string; currency_code: string; archived_at?:string|null }[]; assumptions: { id: string; label: string; currency_code: string }[]; pending: { id: string; label: string; currency_code: string }[]; today: string; currency: string; locale?: string }) {
  const [code, setCode] = useState(item?.currency_code ?? currency), [linked, setLinked] = useState(item?.linked_account_id ?? "");
  const own = accounts.filter(account => account.currency_code === code), more = !!(item?.linked_account_id || item?.payment_assumption_id || item?.payment_transaction_id);
  const amount = (value: string | null | undefined) => value ? formatInputAmount(BigInt(value) < 0n ? -BigInt(value) : value, code) : "";
  return <SafeForm action={saveWealthItemSafely} className="mt-5 grid grid-cols-2 gap-x-3 gap-y-4 text-sm">
    <input type="hidden" name="id" value={itemId} /><input type="hidden" name="version" value={item?.version ?? 0} /><input type="hidden" name="requestId" value={requestId} /><input type="hidden" name="kind" value={kind} />
    {!linked && <input type="hidden" name="standaloneConfirmed" value="on" />}
    <label className={`${fieldLabel} col-span-2`}>Name<input name="name" required maxLength={120} defaultValue={item?.name} placeholder={kind === "holding" ? "Index fund, shares…" : kind === "debt" ? "Car loan, mortgage…" : "Home, car…"} className={control} /></label>
    {kind === "holding" ? <><label className={fieldLabel}>Quantity<input name="quantity" required inputMode="decimal" defaultValue={item?.quantity_text ?? ""} className={control} /></label><label className={fieldLabel}>Price each<input name="unitPrice" required inputMode="decimal" defaultValue={item?.unit_price_text ?? ""} className={control} /></label></>
      : <label className={fieldLabel}>{kind === "debt" ? "Still owed" : "Worth"}<input name="amount" required inputMode="decimal" defaultValue={amount(item?.amount_minor)} placeholder="0.00" className={control} /></label>}
    <label className={fieldLabel}>Currency{item ? <input name="currency" readOnly value={code} className={control} /> : <CurrencySelect name="currency" label="Currency" defaultValue={code} locale={locale} onChange={setCode} />}</label>
    <label className={fieldLabel}>Valued on<input name="asOf" required type="date" max={today} defaultValue={item?.as_of ?? today} className={control} /></label>
    {kind === "debt" ? <><label className={fieldLabel}>Interest a year (%)<input name="annualRate" required inputMode="decimal" defaultValue={item?.annual_rate_text ?? "0"} className={control} /></label>
      <label className={fieldLabel}>Payment a month<input name="monthlyPayment" required inputMode="decimal" defaultValue={amount(item?.monthly_payment_minor) || "0"} className={control} /></label>
      <label className={fieldLabel}>Next payment<input name="nextPaymentOn" type="date" defaultValue={item?.next_payment_on ?? today} className={control} /></label>
      <label className={fieldLabel}>Paid from<select name="paymentAccountId" defaultValue={item?.payment_account_id ?? ""} className={control}><option value="">Not in the forecast</option>{own.filter(account => ["checking", "savings", "cash", "wallet"].includes(account.type) && (!account.archived_at || account.id === item?.payment_account_id)).map(account => <option key={account.id} value={account.id}>{account.name}</option>)}</select></label></>
      : <label className={fieldLabel}>Paid for it (optional)<input name="costBasis" inputMode="decimal" defaultValue={amount(item?.cost_basis_minor)} className={control} /></label>}
    <details open={more} className="col-span-2"><summary className="w-fit cursor-pointer text-[13px] text-muted-foreground hover:text-foreground">Avoid counting twice</summary>
      <div className="mt-3 grid gap-4"><label className={fieldLabel}>Already inside an account<select name="linkedAccountId" value={linked} onChange={event => setLinked(event.target.value)} className={control}><option value="">No</option>{own.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}</select></label>
        {kind === "debt" && <><label className={fieldLabel}>Payment is this bill<select name="paymentAssumptionId" defaultValue={item?.payment_assumption_id ?? ""} className={control}><option value="">None</option>{assumptions.filter(row => row.currency_code === code || row.id === item?.payment_assumption_id).map(row => <option key={row.id} value={row.id}>{row.label}</option>)}</select></label>
          <label className={fieldLabel}>Payment is pending as<select name="paymentTransactionId" defaultValue={item?.payment_transaction_id ?? ""} className={control}><option value="">None</option>{pending.filter(row => row.currency_code === code || row.id === item?.payment_transaction_id).map(row => <option key={row.id} value={row.id}>{row.label}</option>)}</select></label></>}</div></details>
    <button className={`${primaryButton} col-span-2 mt-1`}>{item ? "Save" : "Add"}</button>
  </SafeForm>;
}
