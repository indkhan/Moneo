import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { ChevronRight } from "lucide-react";
import { control, outlineButton } from "@/components/form-styles";
import { Figure, Figures } from "@/components/ui/figure";
import { Empty, listRow, Page, PageHeader, quietAction, Section } from "@/components/ui/page";
import { requireWorkspace } from "@/lib/auth";
import { displayFormat } from "@/lib/display-format";
import { aiScopeGuard } from "@/lib/settings";
import { readEvidenceView } from "@/lib/finance/evidence-view";
import { formatMoney } from "@/lib/finance/format";
import { financialMetricHref, financialQualificationText } from "@/lib/finance/evidence-receipts";
import { dayTime } from "@/lib/finance/calendar";

export const metadata = { title: "Evidence" };

const day = (value: string, locale?: string) => { const date = new Date(dayTime(value.slice(0, 10))); return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(locale, { timeZone: "UTC", dateStyle: "medium" }); };
function recordSummary(record: unknown, locale?: string) {
  if (!record || typeof record !== "object") return "";
  const fields = record as Record<string, unknown>;
  const text = (...names: string[]) => names.map(name => fields[name]).find((value): value is string => typeof value === "string" && !!value);
  const minor = fields.amount_minor ?? fields.amountMinor, currency = text("currency_code", "currency", "currencyCode");
  const money = currency && (typeof minor === "string" || typeof minor === "number") && /^-?\d+$/.test(String(minor)) ? formatMoney(String(minor), currency, locale) : "";
  const date = text("posted_on", "postedOn", "date");
  return [text("description", "name", "title", "label"), date && day(date, locale), money].filter(Boolean).join(" · ");
}
const EVIDENCE_RETURN = /^\/ai\/activity\/[0-9a-f-]{36}$/i;
export default async function EvidencePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ metric?: string; sourcePage?: string; metricPage?: string; q?: string; from?: string }> }) {
  let context: Awaited<ReturnType<typeof requireWorkspace>>;
  try { context = await requireWorkspace(); } catch { redirect("/setup"); }
  const { id } = await params, query = await searchParams;
  const parsed = z.object({ id: z.uuid(), metric: z.string().min(1).max(200).optional(), sourcePage: z.coerce.number().int().min(0).max(1000).default(0), metricPage: z.coerce.number().int().min(0).max(40).default(0), q: z.string().trim().max(100).optional(), from: z.string().regex(EVIDENCE_RETURN).optional().catch(undefined) }).safeParse({ id, ...query });
  if (!parsed.success) notFound();
  const { locale, timezone } = context.workspace;
  const back = parsed.data.from ? { href: parsed.data.from, label: "Review" } : { href: "/ai/activity?filter=analyses", label: "Reviews" };
  const failed = await readEvidenceView({ ...context, requireScopes: aiScopeGuard(context.settings) }, id, parsed.data.metric).then(view => ({ view, failure: null }), (cause: unknown) => {
    const message = cause instanceof Error ? cause.message : "";
    return { view: null, failure: /mismatch|Metric unavailable/.test(message) ? null : /^AI access to /.test(message) ? "scope" as const : "service" as const };
  });
  const { view, failure } = failed;
  if (failure) return <Page width="max-w-3xl"><PageHeader path="/ai/activity" title="Evidence" back={back} />
    {failure === "scope" ? <Empty action={<Link href="/settings#ai-access" className={outlineButton}>AI access</Link>}><span role="alert">Moneo’s AI can no longer read this data.</span></Empty>
      : <Empty action={<Link href={`/ai/evidence/${id}`} className={outlineButton}>Try again</Link>}><span role="alert">This could not be loaded.</span></Empty>}</Page>;
  if (!view) notFound();
  const { receipt, metric, freshness, supportingRecords: allRecords } = view;
  const q = parsed.data.q?.toLowerCase();
  const supportingRecords = q ? allRecords.filter(source => `${source.type} ${JSON.stringify(source.record)}`.toLowerCase().includes(q)) : allRecords;
  const sourceOffset = parsed.data.sourcePage * 25, metricOffset = parsed.data.metricPage * 50;
  const visible = supportingRecords.slice(sourceOffset, sourceOffset + 25);
  const raw = (value: unknown) => JSON.stringify(value, null, 2);
  const amount = (item: typeof receipt.metrics[number]) => item.valueMinor === null ? "Unavailable" : item.unit === "count" ? `${item.valueMinor} records` : formatMoney(item.valueMinor, item.currency, locale);
  const href = (extra: Record<string, string>) => `/ai/evidence/${id}?${new URLSearchParams({ ...(metric ? { metric: metric.id } : {}), ...(parsed.data.q ? { q: parsed.data.q } : {}), ...(parsed.data.from ? { from: parsed.data.from } : {}), sourcePage: String(parsed.data.sourcePage), metricPage: String(parsed.data.metricPage), ...extra })}`;
  const pages = (shown: number, size: number, total: number, link: (page: number) => string) => total > size && <nav aria-label="Pages" className="mt-3 flex items-center gap-1 text-[13px] text-muted-foreground">
    <span className="mr-2 tabular-nums">{shown * size + 1}–{Math.min((shown + 1) * size, total)} of {total}</span>
    {shown > 0 && <Link href={link(shown - 1)} className={quietAction}>Previous</Link>}{(shown + 1) * size < total && <Link href={link(shown + 1)} className={quietAction}>Next</Link>}</nav>;
  const { dateTime } = displayFormat(locale, timezone), period = (item: typeof receipt.metrics[number]) => `${day(item.period.from, locale)} – ${day(item.period.to, locale)}`;
  return <Page width="max-w-3xl">
    <PageHeader path="/ai/activity" title="Evidence" back={back} meta={<time dateTime={receipt.fetchedAt}>{dateTime(receipt.fetchedAt)}</time>} />
    <div className="grid grid-cols-1 gap-10">
      {metric ? <div>
        <Figures><Figure label={metric.label} value={amount(metric)} note={period(metric)} /></Figures>
        <p className="mt-5 whitespace-pre-wrap break-words text-sm">{metric.calculation}</p>
        {!!metric.qualifiers.length && <p className="mt-2 text-sm text-warning">{metric.qualifiers.map(financialQualificationText).join(" ")}</p>}
        <Link href={`/ai/evidence/${id}`} className={`${quietAction} -ml-2 mt-3`}>All {receipt.metrics.length} results</Link>
      </div> : <Section title="Results"><ul>{receipt.metrics.slice(metricOffset, metricOffset + 50).map(item => <li key={item.id}><Link href={financialMetricHref(id, item.id)} className={listRow}>
        <span className="min-w-0 flex-1"><span className="block truncate font-medium">{item.label}</span><span className="block text-xs text-muted-foreground">{period(item)}{item.qualifiers.length > 0 && <span className="text-warning"> · with limits</span>}</span></span>
        <span className="shrink-0 tabular-nums">{amount(item)}</span></Link></li>)}</ul>{pages(parsed.data.metricPage, 50, receipt.metrics.length, page => href({ metricPage: String(page) }))}</Section>}
      {(freshness.status !== "current" || !!receipt.limitations?.length) && <ul role="status" className="space-y-1 text-sm text-warning">
        {freshness.status !== "current" && <li>{freshness.reason} <Link href="/ai" className="underline">Ask again</Link></li>}
        {receipt.limitations?.map(item => <li key={item.id}>{item.message}</li>)}</ul>}
      <Section id="supporting-records" title={`${q ? `${supportingRecords.length} of ` : ""}${allRecords.length} ${allRecords.length === 1 ? "record" : "records"}`} action={allRecords.length > 25 && <form role="search">
        {metric && <input type="hidden" name="metric" value={metric.id} />}{parsed.data.from && <input type="hidden" name="from" value={parsed.data.from} />}
        <input type="search" name="q" aria-label="Search records" defaultValue={parsed.data.q} maxLength={100} placeholder="Search" className={`${control} w-44`} /></form>}>
        {!visible.length && <Empty action={(q || parsed.data.sourcePage > 0) && <Link href={href({ q: "", sourcePage: "0" })} className={outlineButton}>Show all</Link>}>Nothing matches</Empty>}
        <ul className="divide-y divide-border">{visible.map(source => { const name = recordSummary(source.record, locale) || source.type; return <li id={`source-${source.id}`} key={source.id} className="py-1">
          <details className="group"><summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 text-sm [&::-webkit-details-marker]:hidden"><span className="min-w-0 flex-1 truncate">{name}</span><span className="text-xs text-muted-foreground">{source.type}</span>
            <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden="true" /></summary>
            <p className="flex gap-4 pb-2 text-[13px]"><a href={source.href} aria-label={`Open ${name}`} className="underline underline-offset-4">Open</a><a href={`/api/evidence/${id}?${new URLSearchParams({ source: source.id })}`} className="text-muted-foreground underline-offset-4 hover:underline">JSON</a></p>
            <pre className="mb-3 max-h-80 overflow-auto rounded-lg bg-muted/60 p-3 font-code text-xs">{raw(source.record).slice(0, 100000)}</pre></details></li>; })}</ul>
        {pages(parsed.data.sourcePage, 25, supportingRecords.length, page => href({ sourcePage: String(page) }))}
      </Section>
      <details className="text-sm text-muted-foreground"><summary className="cursor-pointer hover:text-foreground">How it was calculated</summary>
        <pre className="mt-3 max-h-96 overflow-auto rounded-lg bg-muted/60 p-3 font-code text-xs">{raw(receipt.query).slice(0, 100000)}</pre>
        <p className="mt-2 break-all text-xs"><a href={`/api/evidence/${id}`} className="underline">Everything as JSON</a> · {receipt.id} · {receipt.calculationVersion}</p></details>
    </div>
  </Page>;
}
