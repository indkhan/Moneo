import Link from "next/link";
import { ChevronRight, Link2 } from "lucide-react";
import { ghostButton, outlineButton, primaryButton, evidenceLink, evidenceSummary } from "@/components/form-styles";
import { Section, quietAction } from "@/components/ui/page";
import { displayFormat } from "@/lib/display-format";
import type { ReadonlyDb } from "@/lib/database";
import { cadenceWords } from "@/lib/finance/cadences";
import { formatInputAmount } from "@/lib/finance/format";
import { expandSchedule } from "@/lib/finance/model";
import { seriesKey, loadSuggestions, rankSuggestions, seriesDecision, type Suggestion } from "@/lib/finance/recurring";
import { confirmSeries, declineSeries, undoOccurrence } from "./actions";
import { ActionForm, ConfirmSchedule, OccurrenceForm, RecurringCards } from "./cards";
import { absMinor } from "@/lib/finance/minor";
import { Drawer } from "@/components/ui/drawer";
import type { SupabaseClient } from "@supabase/supabase-js";
import { openRecurringProposals, syncRecurringProposals } from "@/lib/ai/proposals";
import { cache } from "react";
import { RefreshPage } from "@/components/app-shell";

const SHOWN = 6;
export async function DetectedPatterns({ supabase, workspace, names, today, categories }: { supabase: ReadonlyDb; workspace: { id: string; locale: string }; names: Map<string, string>; today: string; categories: string[] }) {
  const { money, date } = displayFormat(workspace.locale);
  const { pending, reviewed, invalidated, truncated, cutoff, queryError, storedError, detectError } = await loadSuggestions(supabase, workspace);
  const { likely, lessLikely } = rankSuggestions(pending), failed = storedError ?? queryError ?? detectError;
  const row = (item: Suggestion) => {
    const { series, related, status, evidence, twin } = item, decision = seriesDecision({ series, evidence });
    const hidden = { accountId: decision.accountId, label: decision.label, cadence: decision.cadence, currencyCode: decision.currencyCode,
      sourceEvidence: JSON.stringify(decision.evidence), runAnchorId: decision.runAnchorId, evidenceLimited: String(decision.evidenceLimited) };
    const latest = evidence.at(-1), amount = BigInt(latest?.amount_minor ?? series.amountMaxMinor);
    const next = latest ? expandSchedule({ account_id: series.accountId, amount_minor: amount.toString(), currency_code: series.currencyCode, cadence: series.cadence,
      starts_on: latest.posted_on, ends_on: null, schedule_anchor_on: series.anchorDate }, today, 400)[0]?.date : undefined;
    const blocked = related.length > 1 || (status === "confirmed" && related.some(other => other.cadence !== series.cadence));
    const [least, most] = series.amountMaxMinor < 0n ? [series.amountMaxMinor, series.amountMinMinor] : [series.amountMinMinor, series.amountMaxMinor], cadence = cadenceWords[series.cadence] ?? series.cadence;
    return <li key={seriesKey(series)} className="flex flex-wrap items-start gap-x-4 gap-y-2 py-3 text-sm">
      <div className="min-w-48 flex-1"><p className="font-medium">{series.label}</p>
        <details><summary className={evidenceSummary}>{cadence} · {names.get(series.accountId) ?? "Account"} · {evidence.length} payments</summary>
          <ul className="mt-1">{evidence.map(payment => <li key={payment.id}><Link className={evidenceLink} href={`/money/transactions?transaction=${payment.id}`}><span className="w-24 shrink-0">{date(payment.posted_on)}</span><span className="min-w-0 flex-1 truncate">{payment.description}</span><span>{money(payment.amount_minor, payment.currency_code)}</span></Link></li>)}</ul></details>
        {twin && <p className="mt-0.5 text-[13px] text-warning">Same amount and day as “{twin.name}”</p>}
        {blocked && <p className="mt-0.5 text-[13px] text-warning">Overlaps bills you already decided on.</p>}</div>
      <span className="pt-0.5 text-right">{money(least, series.currencyCode)}{least !== most && ` to ${money(most, series.currencyCode)}`}</span>
      {!blocked && <div className="flex gap-1.5">
        {status !== "confirmed" && <ConfirmSchedule title={series.label} trigger={status === "dismissed" ? "Add" : "Yes"} triggerLabel={`Add ${series.label}, ${cadence}`} submitLabel="Add" action={confirmSeries} hidden={hidden} categories={categories} triggerClassName={status === "dismissed" ? outlineButton : primaryButton}
          defaults={{ name: series.label, amount: formatInputAmount(absMinor(amount), series.currencyCode), direction: amount < 0n ? "out" : "in", cadence: series.cadence, startsOn: next ?? today, category: "", currencyCode: series.currencyCode }} />}
        {status !== "dismissed" && <ActionForm action={declineSeries} hidden={hidden}><button aria-label={`Not a bill: ${series.label}, ${cadence}`} className={status === "confirmed" ? ghostButton : outlineButton}>{status === "confirmed" ? "Not a bill" : "No"}</button></ActionForm>}
      </div>}
    </li>;
  };
  const more = (label: string, items: Suggestion[]) => items.length > 0 && <details className="group mt-2"><summary className="flex w-fit cursor-pointer list-none items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground"><ChevronRight className="size-3.5 transition-transform group-open:rotate-90" aria-hidden="true" />{label} ({items.length})</summary><ul className="divide-y divide-border">{items.map(row)}</ul></details>;
  if (!failed && !pending.length && !invalidated.length) return reviewed.length ? <div id="suggestions">{more("Already decided", reviewed)}</div> : null;
  return <Section title="Look like bills" id="suggestions">
    {failed && <p role="alert" className="text-sm text-danger">Your history could not be checked: {failed}</p>}
    {invalidated.map(series => <p key={series.id} className="py-2 text-sm text-warning">{series.label} was paused because one of its payments changed.{" "}
      {((series.evidence_baseline ?? []) as { id: string; posted_on: string }[]).slice(-1).map(source => <Link key={source.id} href={`/money/transactions?transaction=${source.id}`} className="underline">See it</Link>)}</p>)}
    {likely.length > 0 && <ul className="divide-y divide-border">{likely.slice(0, SHOWN).map(row)}</ul>}
    {more("More", likely.slice(SHOWN))}{more("Less likely", lessLikely)}{more("Already decided", reviewed)}
    {truncated && cutoff && <p className="mt-3 text-[13px] text-muted-foreground">Checked since {date(cutoff)}.</p>}
  </Section>;
}

type Schedule = { id: string; name: string; version: number; account_id: string | null; amount_minor: string; currency_code: string; cadence: string; starts_on: string; ends_on: string | null; schedule_anchor_on: string | null };
export async function OccurrenceReview({ supabase, workspace, accountNames, schedules }: {
  supabase: ReadonlyDb; workspace: { id: string; locale: string }; accountNames: Map<string, string>; schedules: Schedule[];
}) {
  const [transactions, settlements] = await Promise.all([
    schedules.length ? supabase.from("transactions").select("id, account_id, description, version, posted_on, status, amount_minor::text, currency_code").eq("workspace_id", workspace.id).eq("kind", "ordinary").filter("review_reasons", "eq", "{}").in("status", ["pending", "posted"]).order("posted_on", { ascending: false }).limit(500) : { data: [], error: null },
    supabase.from("recurring_occurrence_settlements").select("id, assumption_id, transaction_id, scheduled_on, completes_occurrence, undone_at, version, receipt").eq("workspace_id", workspace.id).order("created_at", { ascending: false }).limit(500),
  ]);
  if (transactions.error) throw transactions.error;
  if (settlements.error) throw settlements.error;
  if (!schedules.length && !settlements.data.length) return null;
  const { money, date } = displayFormat(workspace.locale), names = new Map(schedules.map(row => [row.id, row.name]));
  const start = new Date(new Date().getTime() - 62 * 86_400_000).toISOString().slice(0, 10);
  const scheduleOptions = schedules.map(row => ({ value: `${row.id}:${row.version}`, accountId: row.account_id, currency: row.currency_code, amountMinor: row.amount_minor, label: `${row.name} · ${money(row.amount_minor, row.currency_code)}`,
    dates: [...new Set(expandSchedule({ ...row, account_id: row.account_id ?? "unassigned" }, start, 92).map(item => item.date))].slice(0, 12).map(value => ({ value, label: date(value) })) }));
  const transactionOptions = (transactions.data ?? []).map(row => ({ value: `${row.id}:${row.version}`, accountId: row.account_id, currency: row.currency_code, amountMinor: row.amount_minor,
    label: `${date(row.posted_on)} · ${row.description} · ${money(row.amount_minor, row.currency_code)} · ${accountNames.get(row.account_id) ?? "Account"}` }));
  return <Drawer trigger={<><Link2 className="size-3.5" aria-hidden="true" />Match a payment</>} triggerClassName={quietAction} title="Match a payment">
    <OccurrenceForm key={settlements.data.length} schedules={scheduleOptions} transactions={transactionOptions} />
    {settlements.data.length > 0 && <><h3 className="mb-1 mt-9 text-[15px] font-semibold">Matched</h3><ul className="divide-y divide-border">{settlements.data.map(row => <li key={row.id} className="flex min-h-12 items-center gap-3 py-2 text-sm">
      <Link href={`/money/transactions?transaction=${row.transaction_id}`} className="min-w-0 flex-1 truncate hover:underline">{names.get(row.assumption_id) ?? "Bill"} <span className="text-muted-foreground">· {date(row.scheduled_on)}{row.completes_occurrence ? "" : " · part"}{row.undone_at ? " · Undone" : ""}</span></Link>
      {!row.undone_at && <ActionForm action={undoOccurrence} hidden={{ settlementId: row.id, version: String(row.version) }}><button className={quietAction}>Undo</button></ActionForm>}</li>)}</ul></>}
  </Drawer>;
}

export async function RecurringReview({ supabase, workspace, prices = false }: { supabase: SupabaseClient; workspace: { id: string; timezone: string; locale: string }; prices?: boolean }) {
  const proposals: Awaited<ReturnType<typeof openRecurringProposals>> | null = await syncRecurringProposals({ supabase, workspace })
    .then(() => openRecurringProposals(supabase, workspace.id, prices ? ["recurring_price:"] : undefined)).catch(() => null);
  if (!proposals) return <p role="status" className="mb-8 text-sm text-warning">Price changes could not be checked. <a className="underline" href="/money/recurring">Try again</a></p>;
  if (!proposals.length) return null;
  return <div data-flat className="mb-10"><Section title="Price changed"><RecurringCards cards={proposals} /></Section></div>;
}

type Workspace = { id: string; timezone: string; locale: string };
const nothingNewWhenDetectionFails = () => false;
const detectRecurring = cache((supabase: SupabaseClient, workspace: Workspace) => syncRecurringProposals({ supabase, workspace }).catch(nothingNewWhenDetectionFails));
export async function RecurringDetection({ supabase, workspace }: { supabase: SupabaseClient; workspace: Workspace }) {
  return await detectRecurring(supabase, workspace) ? <RefreshPage /> : null;
}
