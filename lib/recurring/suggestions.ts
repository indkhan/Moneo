import { cache } from "react";
import type { ReadonlyDb } from "@/lib/database";
import { detectRecurring, type RecurringSeries } from "@/lib/finance/recurring";
import { normalizeLabel } from "./series";
import { absMinor } from "@/lib/finance/minor";
import { isCash } from "@/lib/finance/own-transfers";
import { expandSchedule } from "@/lib/finance/model";
import { samePlan, shareAWord } from "@/lib/finance/twin";

const MAX_TRANSACTIONS = 10_000;
const PAGE_SIZE = 1000;

export type TxRow = {
  id: string; posted_on: string; description: string; amount_minor: string; currency_code: string; account_id: string;
  merchant_id: string | null; version: number; status: "posted"; kind: "ordinary"; review_reasons: string[]; meaning?: string | null;
  merchants?: { name: string } | null; organize_identities?: { kind: string; display_name: string } | null;
};

type Ranked = { series: Pick<RecurringSeries, "label" | "currencyCode" | "cadence" | "occurrences" | "observedOccurrences" | "payeePayments" | "amountMinMinor" | "amountMaxMinor">; evidence: { meaning?: string | null }[] };
const OFTEN = new Set(["weekly", "biweekly"]), PROVEN = 6;
const mostOfThePayee = ({ series }: Ranked) => series.observedOccurrences * 10 >= series.payeePayments * 6;
const isPay = ({ series, evidence }: Ranked) => series.amountMinMinor < 0n || evidence.some(row => row.meaning === "earned");

export function rankSuggestions<T extends Ranked>(pending: T[]) {
  const spread = ({ series }: T) => {
    const low = absMinor(series.amountMinMinor), high = absMinor(series.amountMaxMinor);
    const [small, large] = low < high ? [low, high] : [high, low];
    return large === 0n ? 0 : Number(((large - small) * 1000n) / large);
  };
  const ordered = [...pending].sort((a, b) => spread(a) - spread(b) || b.series.occurrences - a.series.occurrences);
  const seen = new Set<string>(), likely: T[] = [], lessLikely: T[] = [];
  for (const item of ordered) {
    const merchant = `${item.series.label.toLocaleLowerCase("en")}|${item.series.currencyCode}`;
    const steady = mostOfThePayee(item) || (spread(item) === 0 && item.series.occurrences >= 4 && !OFTEN.has(item.series.cadence));
    if (seen.has(merchant) || spread(item) > 150 || !steady || !isPay(item)) lessLikely.push(item);
    else likely.push(item);
    seen.add(merchant);
  }
  return { likely, sure: likely.filter(item => mostOfThePayee(item) && (spread(item) === 0 || item.series.occurrences >= PROVEN)), lessLikely };
}

type Schedule = Pick<Parameters<typeof expandSchedule>[0], "account_id" | "amount_minor" | "currency_code" | "cadence" | "starts_on" | "ends_on" | "schedule_anchor_on"> & { id: string; name: string };

export function plannedByHand({ series, evidence }: { series: Pick<RecurringSeries, "accountId" | "currencyCode" | "cadence" | "label">; evidence: Pick<TxRow, "posted_on" | "amount_minor" | "description">[] }, schedules: Schedule[]) {
  const latest = evidence.at(-1);
  if (!latest) return null;
  const next = (item: Omit<Schedule, "id" | "name">) => expandSchedule(item, latest.posted_on, 400, 0).map(event => ({ accountId: event.accountId, date: event.date, amountMinor: event.expectedMinor }));
  const seen = next({ account_id: series.accountId, amount_minor: latest.amount_minor, currency_code: series.currencyCode, cadence: series.cadence, starts_on: latest.posted_on, ends_on: null, schedule_anchor_on: null });
  const twins = schedules.filter(item => item.currency_code === series.currencyCode && item.cadence === series.cadence && next(item).slice(0, 1).some(first => seen.some(event => samePlan(first, event))));
  const same = twins.find(item => shareAWord(item.name, `${series.label} ${latest.description}`)), twin = same ?? twins[0];
  return twin ? { name: twin.name, same: Boolean(same) } : null;
}

export const loadSuggestions = cache(async (supabase: ReadonlyDb, workspace: { id: string }) => {
  const storedQuery = Promise.resolve(supabase.from("recurring_series")
    .select("id, account_id, normalized_label, cadence, currency_code, status, assumption_id, run_anchor_id, label, evidence_invalidated, evidence_baseline, recurring_series_transactions(transaction_id), assumption:financial_assumptions(id,name,amount_minor::text,cadence,starts_on,source,confirmed,enabled,removed_at,category:categories(name))")
    .eq("workspace_id", workspace.id));
  const schedulesQuery = Promise.resolve(supabase.from("financial_assumptions").select("id, name, account_id, amount_minor::text, currency_code, cadence, starts_on, ends_on, schedule_anchor_on")
    .eq("workspace_id", workspace.id).eq("confirmed", true).eq("enabled", true).is("removed_at", null).limit(1000));

  const rows: TxRow[] = [];
  let queryError: string | null = null;
  let cursor: TxRow | undefined;
  while (rows.length <= MAX_TRANSACTIONS) {
    let query = supabase.from("transactions")
      .select("id, posted_on, description, amount_minor::text, currency_code, account_id, merchant_id, version, status, kind, review_reasons, meaning, merchants(name), organize_identities(kind, display_name)")
      .eq("workspace_id", workspace.id)
      .eq("status", "posted")
      .eq("kind", "ordinary").filter("review_reasons", "eq", "{}")
      .order("posted_on", { ascending: false }).order("id", { ascending: false });
    if (cursor) query = query.or(`posted_on.lt.${cursor.posted_on},and(posted_on.eq.${cursor.posted_on},id.lt.${cursor.id})`);
    const size = Math.min(PAGE_SIZE, MAX_TRANSACTIONS + 1 - rows.length);
    const { data, error } = await query.range(0, size - 1);
    if (error) { queryError = error.message; break; }
    const page = (data ?? []) as unknown as TxRow[];
    rows.push(...page);
    if (page.length < size) break;
    cursor = page.at(-1);
  }
  const [{ data: storedData, error: storedError }, { data: schedules, error: schedulesError }] = await Promise.all([storedQuery, schedulesQuery]);
  const stored = storedData ?? [], found = new Set(stored.map(item => item.assumption_id));
  const byHand = (schedules ?? []).filter(item => !found.has(item.id)) as unknown as Schedule[];
  const truncated = rows.length > MAX_TRANSACTIONS;
  const cutoff = rows[MAX_TRANSACTIONS]?.posted_on ?? null;
  if (cutoff) rows.splice(0, rows.length, ...rows.filter(row => row.posted_on > cutoff));
  const observedFrom = rows.at(-1)?.posted_on;
  const observedTo = rows[0]?.posted_on;

  let detected: RecurringSeries[] = [];
  let detectError: string | null = null;
  if (!queryError) {
    try {
      detected = detectRecurring(rows.filter(row => row.organize_identities?.kind !== "own_account" && !isCash(row.description)).map(row => ({ id: row.id, date: row.posted_on, description: row.description, amountMinor: BigInt(row.amount_minor),
        currencyCode: row.currency_code, accountId: row.account_id, merchantId: row.merchant_id,
        payee: row.merchants?.name ?? row.organize_identities?.display_name })));
    } catch (error) {
      detectError = error instanceof Error ? error.message : String(error);
    }
  }
  const byId = new Map(rows.map(row => [row.id, row]));
  const candidates = detected.map(series => {
    const related = stored.filter(item => item.account_id === series.accountId && item.currency_code === series.currencyCode &&
      (item.run_anchor_id === series.runAnchorId || item.recurring_series_transactions?.some(link => series.transactionIds.includes(link.transaction_id))));
    const exact = related.filter(item => item.cadence === series.cadence);
    const state = related.length === 1 && exact.length === 1 ? exact[0] : undefined;
    const allDismissed = related.length > 0 && related.every(item => item.status === "dismissed");
    const confirmedOtherCadence = related.some(item => item.cadence !== series.cadence && item.status === "confirmed");
    const status = state?.status ?? (allDismissed ? "dismissed" : confirmedOtherCadence ? "confirmed" : "pending");
    const assumption = state ? (Array.isArray(state.assumption) ? state.assumption[0] : state.assumption) : undefined;
    const evidence = series.transactionIds.map(id => byId.get(id)).filter((row): row is TxRow => Boolean(row));
    return { series, related, status, assumption, evidence, twin: status === "pending" ? plannedByHand({ series, evidence }, byHand) : null };
  });
  const superseded = candidates.filter(item => item.status === "pending" && candidates.some(other => other !== item && sameRun(item, other) && firstDate(other) > lastDate(item)));
  const pending = candidates.filter(item => item.status === "pending" && !item.twin?.same && !superseded.includes(item)), reviewed = candidates.filter(item => item.status !== "pending");
  const invalidated = stored.filter(series => series.evidence_invalidated);

  return { candidates, pending, reviewed, superseded, invalidated, truncated, cutoff, observedFrom, observedTo, detected, queryError, storedError: (storedError ?? schedulesError)?.message ?? null, detectError };
});

export type Suggestion = Awaited<ReturnType<typeof loadSuggestions>>["candidates"][number];

type Run = { series: RecurringSeries; evidence: TxRow[] };
const firstDate = (item: Run) => item.evidence[0]?.posted_on ?? "";
const lastDate = (item: Run) => item.evidence.at(-1)?.posted_on ?? "";
const sameRun = (a: Run, b: Run) => a.series.accountId === b.series.accountId && a.series.currencyCode === b.series.currencyCode
  && a.series.cadence === b.series.cadence && normalizeLabel(a.series.label) === normalizeLabel(b.series.label);

export function olderRuns<T extends Run>(superseded: T[], item: Run) {
  return superseded.filter(other => sameRun(other, item) && lastDate(other) < firstDate(item));
}

export function seriesDecision({ series, evidence }: Pick<Suggestion, "series" | "evidence">) {
  return { accountId: series.accountId, label: series.label, cadence: series.cadence, currencyCode: series.currencyCode,
    evidence: evidence.map(row => ({ id: row.id, version: row.version })), runAnchorId: series.runAnchorId, evidenceLimited: series.evidenceLimited };
}

export function priceChanges(candidates: Suggestion[]) {
  return candidates.flatMap(item => {
    const [related] = item.related;
    const schedule = item.assumption, linked = related && item.related.length === 1 ? related.recurring_series_transactions ?? [] : null;
    const latest = item.evidence.at(-1);
    if (item.status !== "confirmed" || !related || !linked || (item.series && related.cadence && related.cadence !== item.series.cadence) || !schedule?.confirmed || !schedule.enabled || schedule.removed_at || !latest) return [];
    if (linked.some(link => link.transaction_id === latest.id) || latest.amount_minor === schedule.amount_minor) return [];
    return [{ ...item, schedule, latest }];
  });
}
