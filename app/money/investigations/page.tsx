import { z } from "zod";
import { awaitedLater } from "@/lib/awaited-later";
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireWorkspace } from "@/lib/auth";
import { calendarDate, dayTime, daysBefore } from "@/lib/finance/calendar";
import { formatMoney } from "@/lib/finance/format";
import { loadInvestigationEntities, runInvestigation } from "@/lib/finance/investigation-reader";
import type { InvestigationSpec } from "@/lib/finance/investigation";
import { kindLabel, statusLabel } from "../transactions/labels";
import { displayFormat } from "@/lib/display-format";
import { SlidersHorizontal } from "lucide-react";
import { chip, control as field, fieldLabel, outlineButton, primaryButton, quietLink } from "@/components/form-styles";
import { Amount } from "@/components/ui/amount";
import { CategoryTile } from "@/components/ui/category";
import { Drawer } from "@/components/ui/drawer";
import { Empty, Page, PageHeader, Section, listRow } from "@/components/ui/page";
import { defaultedChoices, parseInvestigationParams, periodProblem } from "./input";
import { absMinor } from "@/lib/finance/minor";

export const metadata = { title: "Compare" };

const destination = (spec: InvestigationSpec) => `/money/investigations?${new URLSearchParams({ query: JSON.stringify(spec) })}`;
const METRICS: Record<string, string> = { spending: "Spending", income: "Income", net: "In minus out", signed: "Total as recorded", absolute: "All movement", count: "How many" };
const BAR: Record<string, string> = { "text-success": "bg-success/70", "text-danger": "bg-danger/70", "text-muted-foreground": "bg-input" };
const SORTS: Record<string, string> = { "absolute-delta-desc": "Biggest change", "delta-desc": "Largest increase", "delta-asc": "Largest decrease", "current-desc": "Highest this period", "current-asc": "Lowest this period", key: "Name" };
const DIMENSIONS: Record<string, string> = { account: "Account", category: "Category", merchant: "Merchant", tag: "Tag", event: "Trip", date: "Day", month: "Month", kind: "Type", status: "Status" };
const CLASSIFICATIONS: Record<string, string> = { resolved: "Reviewed only", all: "Everything", unresolved: "Needs review only" };

function shift(date: string, months: number) {
  const value = new Date(dayTime(date));
  value.setUTCMonth(value.getUTCMonth() + months);
  return value.toISOString().slice(0, 10);
}
const endOfMonth = (date: string) => daysBefore(shift(`${date.slice(0, 7)}-01`, 1), 1);

const sameDay = (date: string, months: number) => { const last = endOfMonth(shift(`${date.slice(0, 7)}-01`, months)); return `${last.slice(0, 8)}${date.slice(8) > last.slice(8) ? last.slice(8) : date.slice(8)}`; };

function Checks({ name, options, checked }: { name: string; options: Record<string, string>; checked: string[] }) {
  return <div className="flex flex-wrap gap-1.5">{Object.entries(options).map(([value, label]) =>
    <label key={value} className="relative inline-flex min-h-8 cursor-pointer items-center rounded-full border border-input px-3 text-[13px] text-foreground has-checked:border-foreground has-checked:bg-foreground has-checked:text-background has-focus-visible:outline-2"><input type="checkbox" className="absolute inset-0 cursor-pointer appearance-none rounded-full opacity-0" name={name} value={value} defaultChecked={checked.includes(value)} />{label}</label>)}</div>;
}

export default async function InvestigationPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  let context: Awaited<ReturnType<typeof requireWorkspace>>;
  try { context = await requireWorkspace(); } catch { redirect("/setup"); }
  const today = calendarDate(new Date(), context.workspace.timezone);
  const monthStart = `${today.slice(0, 7)}-01`;
  let spec: InvestigationSpec | undefined;
  let result: Awaited<ReturnType<typeof runInvestigation>> | undefined;
  let error: string | undefined;
  const entitiesRead = awaitedLater(loadInvestigationEntities(context));
  const lastMonth = shift(monthStart, -1);
  const presets = [
    { label: "This month so far", from: monthStart, to: today, comparisonFrom: lastMonth, comparisonTo: sameDay(today, -1) },
    { label: "Last month", from: lastMonth, to: endOfMonth(lastMonth), comparisonFrom: shift(monthStart, -2), comparisonTo: endOfMonth(shift(monthStart, -2)) },
    { label: "Last 3 months", from: shift(monthStart, -3), to: endOfMonth(lastMonth), comparisonFrom: shift(monthStart, -6), comparisonTo: endOfMonth(shift(monthStart, -4)) },
    { label: "This year", from: `${today.slice(0, 4)}-01-01`, to: today, comparisonFrom: `${Number(today.slice(0, 4)) - 1}-01-01`, comparisonTo: sameDay(today, -12) },
  ];
  const asked = await searchParams;
  const { from, to, comparisonFrom, comparisonTo } = presets[0];
  const params = Object.keys(asked).length ? asked : { from, to, comparisonFrom, comparisonTo, groupBy: "category" };
  try {
    spec = parseInvestigationParams(params, { from: monthStart, to: today });
    result = await runInvestigation(spec, context, { entities: entitiesRead });
    spec = { ...result.interpretedFilters, page: spec.page };
  } catch (e) { error = e instanceof z.ZodError ? periodProblem(params) : "This comparison couldn’t run. Try again."; }
  const entities = await entitiesRead.catch(() => { error ??= "Your accounts and categories couldn’t load. Try again."; return { accounts: [], categories: [], merchants: [] } as unknown as Awaited<typeof entitiesRead>; });
  const typed = (key: string) => { const raw = params[key]; return Array.isArray(raw) ? raw[0] : raw; };
  const defaulted = defaultedChoices(params);
  const openRecords = (groupKey: string) => `${destination({ ...spec!, page: { size: 25, period: "both", groupKey } })}#supporting-records`;
  const groupLabel = (g: { dimensions: Record<string, unknown> }) => Object.entries(g.dimensions).map(([key, value]) => display(key, value)).join(" · ") || "Everything";
  const names = new Map([entities.accounts, entities.categories, entities.merchants].flat().map(e => [e.id, e.name]));
  const display = (key: string, value: unknown) => Array.isArray(value) ? value.join(", ") || "No tags" : value === null ? "None"
    : key === "kind" ? kindLabel(String(value)) : key === "status" ? statusLabel(String(value)) : names.get(String(value)) ?? String(value);
  const money = (amount: string | null, currency: string) => amount === null ? (spec?.currencyPolicy.mode === "base" ? "No rate" : "—") : spec?.metric === "count" ? amount : formatMoney(amount, currency, context.workspace.locale);
  const selectedGroup = spec?.page.groupKey ? result?.groups.find(g => g.key === spec?.page.groupKey) : undefined;
  const format = displayFormat(context.workspace.locale, context.workspace.timezone);
  const range = ({ from, to }: { from: string; to: string }) => `${format.dayMonth(from)} – ${from.slice(0, 4) === to.slice(0, 4) && to.slice(0, 4) === today.slice(0, 4) ? format.dayMonth(to) : format.date(to)}`;
  const compared = Boolean(spec?.comparison);
  const biggest = (result?.groups ?? []).reduce((most, group) => { const size = BigInt((compared ? group.deltaMinor : group.currentMinor) ?? 0); const positive = absMinor(size); return positive > most ? positive : most; }, 1n);
  const share = (amount: string | null) => { const size = BigInt(amount ?? 0); return Number(absMinor(size) * 1000n / biggest) / 10; };
  const summable = Boolean(result?.groups.length) && !spec?.groupBy?.includes("tag") && result!.groups.every(group => group.currentMinor !== null && group.comparisonMinor !== null);
  const totals = summable ? [...result!.groups.reduce((byCurrency, group) => {
    const sum = byCurrency.get(group.currency) ?? { now: 0n, before: 0n };
    return byCurrency.set(group.currency, { now: sum.now + BigInt(group.currentMinor!), before: sum.before + BigInt(group.comparisonMinor!) });
  }, new Map<string, { now: bigint; before: bigint }>())] : [];
  const plus = (amount: string | null, currency: string) => `${amount !== null && BigInt(amount) > 0n ? "+" : ""}${money(amount, currency)}`;
  const better = (amount: string) => spec?.metric === "spending" ? BigInt(amount) < 0n : spec?.metric === "income" || spec?.metric === "net" ? BigInt(amount) > 0n : null;
  const tone = (amount: string) => BigInt(amount) === 0n || better(amount) === null ? "text-muted-foreground" : better(amount) ? "text-success" : "text-danger";
  const mixed = new Set(result?.groups.map(group => group.currency)).size > 1;
  const isPreset = (preset: typeof presets[number]) => spec?.period.from === preset.from && spec.period.to === preset.to && spec.comparison?.from === preset.comparisonFrom && spec.comparison?.to === preset.comparisonTo;
  const filtered = Boolean(spec && (["accounts", "categories", "merchants", "tags", "events"] as const).some(key => spec![key]?.include?.length || spec![key]?.exclude?.length));

  const filters = <form className="grid gap-5" action="/money/investigations" method="get" aria-label="Investigation filters">
    <div className="grid grid-cols-2 gap-x-3 gap-y-4">
      <label className={fieldLabel}>From<input className={field} type="date" name="from" required defaultValue={spec?.period.from ?? typed("from") ?? monthStart} /></label>
      <label className={fieldLabel}>To<input className={field} type="date" name="to" required defaultValue={spec?.period.to ?? typed("to") ?? today} /></label>
      <label className={fieldLabel}>Compare from<input className={field} type="date" name="comparisonFrom" defaultValue={spec?.comparison?.from ?? typed("comparisonFrom")} /></label>
      <label className={fieldLabel}>Compare to<input className={field} type="date" name="comparisonTo" defaultValue={spec?.comparison?.to ?? typed("comparisonTo")} /></label>
      <label className={fieldLabel}>Measure<select className={field} name="metric" defaultValue={spec?.metric ?? "spending"}>{Object.entries(METRICS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <label className={fieldLabel}>Sort by<select className={field} name="sort" defaultValue={spec?.sort ?? "absolute-delta-desc"}>{Object.entries(SORTS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
    </div>
    <fieldset className="grid gap-1.5"><legend className="mb-1.5 text-xs text-muted-foreground">Break down by</legend><Checks name="groupBy" options={DIMENSIONS} checked={spec?.groupBy ?? []} /></fieldset>
    {(["accounts", "categories", "merchants"] as const).map(key => <details key={key} open={Boolean(spec?.[key]?.include?.length || spec?.[key]?.exclude?.length)}><summary className="cursor-pointer text-sm font-medium capitalize">{key}</summary>
      <div className="mt-2 grid grid-cols-2 gap-3">{(["include", "exclude"] as const).map(operation => <fieldset key={operation}><legend className="mb-1.5 text-xs text-muted-foreground">{operation === "include" ? "Only" : "Leave out"}</legend>
        <div className="grid max-h-44 gap-1 overflow-y-auto rounded-lg border border-border p-2">{entities[key].map(e => <label key={e.id} className="flex items-center gap-2 text-[13px]"><input type="checkbox" name={operation === "include" ? key : `exclude${key}`} value={e.id} defaultChecked={spec?.[key]?.[operation]?.some(ref => "id" in ref && ref.id === e.id)} /><span className="truncate">{e.name}</span></label>)}{!entities[key].length && <p className="text-xs text-muted-foreground">None yet</p>}</div></fieldset>)}</div></details>)}
    <details open={Boolean(spec && (["tags", "events"] as const).some(key => spec![key]?.include?.length || spec![key]?.exclude?.length))}><summary className="cursor-pointer text-sm font-medium">Tags and trips</summary>
      <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-4">{(["tags", "events"] as const).flatMap(key => (["include", "exclude"] as const).map(operation => <label key={`${key}${operation}`} className={fieldLabel}>{operation === "include" ? "Only" : "Leave out"} {key === "tags" ? "tags" : "trips"}<input className={field} name={operation === "include" ? key : `exclude${key[0].toUpperCase()}${key.slice(1)}`} placeholder="Comma separated" defaultValue={spec?.[key]?.[operation]?.join(", ")} /></label>))}</div></details>
    <details><summary className="cursor-pointer text-sm font-medium">What counts</summary><div className="mt-3 grid gap-4">
      <Checks name="statuses" options={{ posted: "Posted", pending: "Pending" }} checked={spec?.statuses ?? ["posted"]} />
      <Checks name="kinds" options={{ ordinary: "Regular", refund: "Refund", transfer: "Transfer" }} checked={spec?.kinds ?? ["ordinary", "refund"]} />
      <div className="grid grid-cols-2 gap-x-3 gap-y-4">
        <label className={fieldLabel}>Review state<select className={field} name="classifications" defaultValue={spec?.classifications ?? "resolved"}>{Object.entries(CLASSIFICATIONS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label className={fieldLabel}>Currencies<select className={field} name="currencyMode" defaultValue={spec?.currencyPolicy.mode ?? "original"}><option value="original">Keep separate</option><option value="base">Convert to one</option></select></label>
        <label className={fieldLabel}>Currency code<input className={field} name="currency" placeholder="EUR" pattern="[A-Za-z]{3}" maxLength={3} defaultValue={spec?.currencyPolicy.mode === "base" ? spec.currencyPolicy.currency : spec?.currencyPolicy.currencies?.[0]} /></label>
      </div></div></details>
    {defaulted.length ? <p role="status" className="text-xs text-muted-foreground">{defaulted.join(". ")}.</p> : null}
    <button className={primaryButton}>Compare</button>
  </form>;

  return <Page>
    <PageHeader path="/money/investigations" actions={<Drawer key={JSON.stringify(spec)} trigger={<><SlidersHorizontal className="size-4" aria-hidden="true" />Filters{filtered && <span className="size-1.5 rounded-full bg-foreground" aria-label="active" />}</>} triggerClassName={outlineButton} title="Compare" initiallyOpen={Boolean(error)} wide>{filters}</Drawer>} />
    <nav aria-label="Quick comparisons" className="-mx-5 mb-8 flex gap-1.5 overflow-x-auto px-5 sm:mx-0 sm:px-0 [&>*]:shrink-0">{presets.map(preset => {
      const { label, ...dates } = preset;
      return <Link key={label} aria-current={isPreset(preset) ? "true" : undefined} href={spec ? destination({ ...spec, groupBy: spec.groupBy?.length ? spec.groupBy : ["category"], period: { from: dates.from, to: dates.to }, comparison: { from: dates.comparisonFrom, to: dates.comparisonTo }, page: { size: 25, period: "both" } }) : `/money/investigations?${new URLSearchParams({ ...dates, groupBy: "category" })}`} className={chip(isPreset(preset))}>{label}</Link>;
    })}</nav>
    {error && <p role="alert" className="text-sm text-danger">{error} <Link className="underline" href="/money/investigations">Start again</Link></p>}
    {result && spec && <div className="grid grid-cols-1 gap-10">
      <section aria-label="Comparison results">
        {totals.map(([currency, sum]) => { const delta = String(sum.now - sum.before); return <div key={currency} className="mb-7 flex flex-wrap items-end gap-x-8 gap-y-3">
          <div><p className="text-sm text-muted-foreground">{METRICS[spec!.metric] ?? spec!.metric}, {range(spec!.period)}</p><p className="display-figure mt-2 text-[34px]">{money(String(sum.now), currency)}</p></div>
          {spec!.comparison && <div><p className={`text-lg font-semibold tabular-nums ${tone(delta)}`}>{plus(delta, currency)}</p><p className="text-sm text-muted-foreground">{money(String(sum.before), currency)} in {range(spec!.comparison)}</p></div>}
        </div>; })}
        {!result.groups.length ? <Empty>Nothing matches.</Empty> : Boolean(spec.groupBy?.length) && <ul>{result.groups.filter(group => !compared || group.currentMinor !== "0" || group.comparisonMinor !== "0").map(group => {
          const shown = compared ? group.deltaMinor : group.currentMinor, up = BigInt(shown ?? 0) >= 0n;
          return <li key={group.key}><Link href={openRecords(group.key)} aria-current={spec!.page.groupKey === group.key ? "true" : undefined} aria-label={`${groupLabel(group)}, ${group.supportCount} transactions`} className={`${listRow} min-h-13 aria-current:bg-muted`}>
            {spec!.groupBy?.includes("category") && <CategoryTile name={group.dimensions.category ? names.get(String(group.dimensions.category)) : null} />}
            <span className="min-w-0 flex-1 sm:max-w-64 sm:flex-none sm:basis-64"><span className="block truncate font-medium">{groupLabel(group)}{mixed && <span className="ml-1.5 text-xs font-normal text-muted-foreground">{group.currency}</span>}</span>
              <span className="block truncate text-[13px] tabular-nums text-muted-foreground">{compared ? `${money(group.comparisonMinor, group.currency)} → ${money(group.currentMinor, group.currency)}` : `${group.supportCount} ${group.supportCount === 1 ? "transaction" : "transactions"}`}</span></span>
            <span aria-hidden="true" className="relative hidden h-5 flex-1 sm:block">{compared && <span className="absolute inset-y-0 left-1/2 w-px bg-border" />}
              <span className={`absolute inset-y-1 rounded-sm ${compared ? BAR[tone(String(shown ?? 0))] : "bg-foreground"}`} style={compared ? up ? { left: "50%", width: `${share(shown) / 2}%` } : { right: "50%", width: `${share(shown) / 2}%` } : { left: 0, width: `${share(shown)}%` }} /></span>
            <span className={`w-26 shrink-0 text-right font-medium tabular-nums ${compared && shown !== null ? tone(shown) : ""}`}>{compared ? plus(shown, group.currency) : money(shown, group.currency)}</span>
          </Link></li>; })}</ul>}
      </section>
      {result.coverage.classificationExcluded > 0 && <p role="status" className="text-sm text-warning">{result.coverage.classificationExcluded} left out until reviewed. <Link className="underline" href="/inbox">Review</Link></p>}
      <Section id="supporting-records" title={selectedGroup ? groupLabel(selectedGroup) : "Transactions"} action={spec.page.groupKey && <Link className={`${quietLink} pr-2`} href={destination({ ...spec, page: { size: 25, period: "both" } })}>Show all</Link>}>
        <ul>{result.records.items.map(record => <li key={record.id}><Link href={record.link} title={record.description} className={listRow}>
          <CategoryTile name={record.categoryId ? names.get(record.categoryId) : null} />
          <span className="min-w-0 flex-1"><span className="block truncate font-medium">{(record.merchantId && names.get(record.merchantId)) || record.description}</span>
            <span className="block truncate text-[13px] text-muted-foreground">{[format.date(record.date), names.get(record.accountId), record.status === "posted" ? "" : statusLabel(record.status), record.kind === "ordinary" ? "" : kindLabel(record.kind), ...record.tags, record.event].filter(Boolean).join(" · ")}{record.reviewReasons.length ? <span className="text-warning"> · Check</span> : null}</span></span>
          {compared && <span className="text-[13px] text-muted-foreground max-sm:hidden">{record.current ? "Now" : "Before"}</span>}
          <Amount minor={record.amountMinor} currency={record.currency} locale={context.workspace.locale} className="w-26 text-right font-medium" /></Link></li>)}</ul>
        {(spec.page.cursor || result.records.nextCursor) && <div className="mt-3 flex gap-2">{spec.page.cursor && <Link className={outlineButton} href={`${destination({ ...spec, page: { ...spec.page, cursor: undefined } })}#supporting-records`}>Back to the start</Link>}{result.records.nextCursor && <Link className={outlineButton} href={`${destination({ ...spec, page: { ...spec.page, cursor: result.records.nextCursor } })}#supporting-records`}>Show more</Link>}</div>}
      </Section>
      <details className="text-sm" aria-label="Interpreted scope"><summary className={`cursor-pointer ${quietLink}`}>What this covers: {result.coverage.includedRows} transactions</summary>
        <dl className="mt-3 grid gap-x-6 gap-y-1 text-[13px] sm:grid-cols-[auto_1fr] [&>dt]:text-muted-foreground">
          <dt>Includes</dt><dd>{spec.statuses.map(statusLabel).join(", ")} · {spec.kinds.map(kindLabel).join(", ")} · {CLASSIFICATIONS[spec.classifications] ?? spec.classifications}</dd>
          {(["accounts", "categories", "merchants", "tags", "events"] as const).flatMap(key => (["include", "exclude"] as const).map(operation => {
            const values = spec![key]?.[operation];
            return values?.length ? [<dt key={`${key}${operation}t`}>{operation === "include" ? "Only" : "Without"} {key}</dt>, <dd key={`${key}${operation}d`}>{values.map(v => typeof v === "string" ? v : "id" in v ? names.get(v.id) ?? v.id : v.name).join(", ")}</dd>] : [];
          }))}
          {[result.coverage.unresolvedIncluded ? `${result.coverage.unresolvedIncluded} not reviewed yet` : "", result.coverage.classificationExcluded ? `${result.coverage.classificationExcluded} waiting for review` : "", result.coverage.statusExcluded ? `${result.coverage.statusExcluded} by status` : "", result.coverage.kindExcluded ? `${result.coverage.kindExcluded} by type` : ""].some(Boolean) && <><dt>Left out</dt><dd>{[result.coverage.classificationExcluded ? `${result.coverage.classificationExcluded} waiting for review` : "", result.coverage.statusExcluded ? `${result.coverage.statusExcluded} by status` : "", result.coverage.kindExcluded ? `${result.coverage.kindExcluded} by type` : ""].filter(Boolean).join(", ") || "None"}{result.coverage.unresolvedIncluded ? `; ${result.coverage.unresolvedIncluded} included before review` : ""}</dd></>}
          <dt>Currencies</dt><dd>{spec.currencyPolicy.mode === "original" ? "Kept separate" : `Converted to ${spec.currencyPolicy.currency} at each day’s rate`}</dd>
          {result.coverage.limitation && <><dt>Note</dt><dd>{result.coverage.limitation}</dd></>}
          <dt>As of</dt><dd>{format.dateTime(result.evidence.capturedAt)}</dd>
        </dl>
      </details>
    </div>}
  </Page>;
}
