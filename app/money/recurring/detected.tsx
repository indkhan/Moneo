import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { ghostButton, outlineButton, primaryButton } from "@/components/form-styles";
import { evidenceLink, evidenceSummary } from "@/components/ui/decision";
import { Section } from "@/components/ui/page";
import { displayFormat } from "@/lib/display-format";
import type { ReadonlyDb } from "@/lib/database";
import { cadenceWords } from "@/lib/finance/cadences";
import { formatInputAmount } from "@/lib/finance/format";
import { expandSchedule } from "@/lib/finance/model";
import { seriesKey } from "@/lib/recurring/series";
import { loadSuggestions, rankSuggestions, seriesDecision, type Suggestion } from "@/lib/recurring/suggestions";
import { confirmSeries, declineSeries } from "./actions";
import { ActionForm, ConfirmSchedule } from "./forms";
import { absMinor } from "@/lib/finance/minor";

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
