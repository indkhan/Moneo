import Link from "next/link";
import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { requireWorkspace } from "@/lib/auth";
import { ClassificationActions, ReviewActions, UndoRowDecision } from "./actions";
import { formatMoney } from "@/lib/finance/format";
import { mappingSchema, mapImportReviewRow, type SourceRow } from "@/lib/import/csv";
import { PendingSettlement } from "./pending-settlement";
import { ResolveRepeats } from "./repeats";
import { findWaitingRepeats } from "@/lib/import/repeats";
import { displayFormat } from "@/lib/display-format";
import { outlineButton, quietLink } from "@/components/form-styles";
import { Empty, Page, PageHeader, Section, listRow } from "@/components/ui/page";

export const metadata = { title: "Review import" };

function SourceFields({ row }: { row: SourceRow }) {
  return <dl className="grid gap-x-4 gap-y-1 rounded-xl bg-muted/60 p-3 text-xs sm:grid-cols-[max-content_1fr]">{Object.entries(row ?? {}).filter(([column]) => !column.startsWith("__moneo_csv_")).map(([column, value]) =>
    <div key={column} className="contents"><dt className="font-medium text-muted-foreground">{column}</dt><dd className="break-words [overflow-wrap:anywhere]">{String(value) || "—"}</dd></div>)}</dl>;
}

const rowIsShownAsUnreadable = () => undefined;
const repeatsCouldNotBeChecked = () => null;

const PAGE_SIZE = 100;
const HISTORY_SIZE = 20;

export default async function ImportReviewPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ after?: string; reviewedAfter?: string; decidedAfter?: string; typeAfter?: string; historyBefore?: string }> }) {
  let context: Awaited<ReturnType<typeof requireWorkspace>>;
  try { context = await requireWorkspace(); }
  catch { redirect("/setup"); }
  const { id } = await params;
  const query = await searchParams;
  const rowCursor = (value?: string) => { const number = Number(value); return Number.isSafeInteger(number) && number > 0 ? number : 0; };
  const after = rowCursor(query.after), reviewedAfter = rowCursor(query.reviewedAfter), decidedAfter = rowCursor(query.decidedAfter);
  const typeAfter = z.uuid().safeParse(query.typeAfter).data;
  const historyBefore = z.iso.datetime({ offset: true }).safeParse(query.historyBefore).data;
  const { supabase, workspace } = context;
  const { data: imported } = await supabase.from("imports").select("id, filename, status, total_rows, new_rows, matched_rows, rejected_rows, route_accounts, mapping, review_rows, classification_review_rows")
    .eq("workspace_id", workspace.id).eq("id", id).maybeSingle();
  if (!imported) notFound();
  const interpretation = mappingSchema.safeParse(imported.mapping);
  const decisions = interpretation.success ? interpretation.data.rowDecisions ?? [] : [];
  const decidedQuery = supabase.from("source_transactions").select("id, row_number, status, original_row, normalized_row, transaction_sources(transaction_id)")
    .eq("workspace_id", workspace.id).eq("import_id", id).in("status", ["new", "matched", "accepted", "rejected"]).gt("row_number", decidedAfter).order("row_number").limit(PAGE_SIZE);
  const typesQuery = supabase.from("transactions")
    .select("id, description, amount_minor::text, currency_code, version, review_reasons, transaction_sources!inner(source_transactions!inner(import_id, row_number, original_row))")
    .eq("workspace_id", workspace.id).eq("transaction_sources.source_transactions.import_id", id)
    .not("review_reasons", "eq", "{}");
  const historyQuery = supabase.from("correction_events")
    .select("id, transaction_id, undone, created_at, after, transactions!inner(version, description, amount_minor::text, currency_code, transaction_sources!inner(source_transactions!inner(import_id)))")
    .eq("workspace_id", workspace.id).eq("transactions.transaction_sources.source_transactions.import_id", id)
    .contains("after", { operation: "classification_review" });
  const [decisionRows, { data: rows, error }, destinations, classifications, reviewHistory, decidedRows] = await Promise.all([
    decisions.length ? supabase.from("source_transactions").select("id, row_number, original_row, status")
      .eq("workspace_id", workspace.id).eq("import_id", id).in("row_number", decisions.map(row => row.rowNumber)).gt("row_number", reviewedAfter).order("row_number").limit(PAGE_SIZE) : null,
    supabase.from("source_transactions")
      .select("id, row_number, original_row, external_id, normalized_row")
      .eq("workspace_id", workspace.id).eq("import_id", id).eq("status", "review")
      .gt("row_number", after).order("row_number").limit(PAGE_SIZE),
    supabase.from("accounts").select("id, name, currency_code, version, archived_at")
      .eq("workspace_id", workspace.id).order("name").limit(1000),
    (typeAfter ? typesQuery.gt("id", typeAfter) : typesQuery).order("id").limit(PAGE_SIZE),
    (historyBefore ? historyQuery.lt("created_at", historyBefore) : historyQuery).order("created_at", { ascending: false }).limit(HISTORY_SIZE),
    decidedQuery,
  ]);
  const decided = decidedRows.data?.filter(row => !decisions.some(item => item.rowNumber === row.row_number && item.action === "exclude")) ?? [];
  const decisionSources = [...(decidedRows.data ?? []), ...(rows ?? [])].map(row => row.id);
  const decisionEvents = decisionSources.length ? await supabase.from("import_row_decisions")
    .select("id, source_id, action, created_at, undone_at").eq("workspace_id", workspace.id)
    .in("source_id", decisionSources).order("created_at", { ascending: false }).limit(1000) : null;
  const complete = imported.status === "completed" && !imported.review_rows && !imported.classification_review_rows;
  const repeats = await findWaitingRepeats(supabase, workspace.id).catch(repeatsCouldNotBeChecked);

  const format = displayFormat(workspace.locale, workspace.timezone);
  const again = `/import/${id}/review`;
  const waiting = imported.review_rows + imported.classification_review_rows;
  const counts = [imported.new_rows ? `${imported.new_rows} new` : "", imported.matched_rows ? `${imported.matched_rows} known` : "", imported.rejected_rows ? `${imported.rejected_rows} left out` : ""].filter(Boolean).join(" · ");
  const failed = (what: string) => <p role="alert" className="text-sm text-danger">Could not load {what}. <Link className="underline" href={again}>Try again</Link></p>;
  const pages = (first: string | null, next: string | null) => (first || next) && <nav aria-label="Pages" className="mt-3 flex gap-2">{first && <Link className={outlineButton} href={first}>Back to the start</Link>}{next && <Link className={outlineButton} href={next}>Show more</Link>}</nav>;
  const reviewed = decisionRows?.data ?? [], typed = reviewHistory.data ?? [];

  return <Page>
    <PageHeader path="/import" back={{ label: "Import", href: "/import" }} title={imported.filename.replace(/\.(csv|xlsx)$/i, "")} meta={counts}
      actions={<><Link className={outlineButton} href={`/money/organization?import=${id}`}>Organize</Link>{imported.status === "completed" && <Link className={outlineButton} href={`/ai/agents?import=${id}`}>Watch the agents</Link>}</>} />
    <div id="review-progress" tabIndex={-1} role="status" className="outline-none">
      {complete && <Empty action={<Link className={outlineButton} href="/money/transactions">Open transactions</Link>}>Nothing left to review.</Empty>}
      {imported.status !== "completed" && <Empty action={<Link className={outlineButton} href="/import">See progress</Link>}>You can decide once this import has finished.</Empty>}
      {!complete && imported.status === "completed" && <span className="sr-only">{waiting} left to review</span>}
    </div>
    <div className="mt-8 grid grid-cols-1 gap-10">
    {repeats === null ? failed("repeated rows") : repeats.length > 0 && <ResolveRepeats count={repeats.length} />}
    {error && failed("the rows to review")}
    {destinations.error && failed("your accounts")}
    {!error && (imported.review_rows > 0 || after > 0) && <Section title={`${imported.review_rows} possible ${imported.review_rows === 1 ? "duplicate" : "duplicates"}`}>
      {rows?.map((row) => {
        const normalized = row.normalized_row as { accountId?: string | null; row?: { currencyCode: string; status: string } } | null;
        let currency = normalized?.row?.currencyCode;
        let interpreted: { postedOn: string; description: string; amountMinor: bigint | string; currencyCode: string } | null = (normalized?.row as never) ?? null;
        let frozenId = normalized?.accountId ?? null;
        if (!normalized) try {
          const mapped = mapImportReviewRow(row.original_row as SourceRow, row.row_number, imported.mapping);
          currency = mapped.currencyCode;
          interpreted = mapped;
          frozenId = Object.entries(imported.route_accounts ?? {}).find(([key]) => {
            const route = JSON.parse(key);
            return route[0] === mapped.accountName && route[1] === mapped.currencyCode;
          })?.[1] as string ?? null;
        } catch { rowIsShownAsUnreadable(); }
        const frozen = destinations.data?.find(account => account.id === frozenId);
        const eligible = destinations.error ? [] : (destinations.data ?? []).filter(account => !account.archived_at && account.currency_code === currency);
        const reopened = (decisionEvents?.data ?? []).filter(event => event.source_id === row.id && event.undone_at);
        return <article className="grid gap-3 border-t border-border py-4 text-sm" key={row.id} aria-label={`Row ${row.row_number}`}>
          {interpreted ? <p className="flex items-baseline justify-between gap-4"><span className="min-w-0 break-words"><span className="font-medium">{interpreted.description}</span> <span className="ml-1 text-[13px] text-muted-foreground">{format.date(interpreted.postedOn)}</span></span><span className="shrink-0 font-medium tabular-nums">{formatMoney(BigInt(interpreted.amountMinor), interpreted.currencyCode, workspace.locale)}</span></p>
            : <p role="alert" className="text-warning">Row {row.row_number} could not be read. Check the original.</p>}
          {imported.status === "completed" && row.external_id && frozenId && currency && normalized?.row?.status === "posted" &&
            <Suspense fallback={null}><PendingSettlement importId={id} sourceId={row.id} externalId={row.external_id} accountId={frozenId} currency={currency} /></Suspense>}
          {imported.status === "completed" && <ReviewActions importId={id} sourceId={row.id} rowNumber={row.row_number} frozenId={frozenId} frozenName={frozen?.name}
            unavailable={!frozen || !!frozen.archived_at || frozen.currency_code !== currency}
            destinations={eligible} />}
          {imported.status === "completed" && !destinations.error && !eligible.length && <p className="text-muted-foreground">No active account{currency ? ` in ${currency}` : ""}. <Link className="underline" href="/money/accounts">Add one</Link></p>}
          <details><summary className={`cursor-pointer ${quietLink}`}>Original row {row.row_number}{reopened.length ? ` · reopened ${format.dateTime(reopened[0].undone_at!)}` : ""}</summary><div className="mt-2 grid gap-2">{row.external_id && <p className="text-xs text-muted-foreground">Bank ID {row.external_id}</p>}<SourceFields row={row.original_row as SourceRow} /></div></details>
        </article>; })}
      {pages(after > 0 ? again : null, rows?.length === PAGE_SIZE ? `${again}?after=${rows.at(-1)!.row_number}` : null)}
    </Section>}

    {classifications.error ? failed("the transactions to type") : (!!classifications.data?.length || typeAfter) && <Section id="transaction-type" title={`${imported.classification_review_rows} to name: spending, refund or transfer`}>
      {classifications.data?.map(transaction => <article className="grid gap-3 border-t border-border py-4 text-sm" key={transaction.id}>
        <p className="flex items-baseline justify-between gap-4"><span className="min-w-0 break-words"><Link className="font-medium hover:underline" href={`/money/transactions?transaction=${transaction.id}`}>{transaction.description}</Link> <span className="ml-1 text-[13px] text-muted-foreground">{transaction.review_reasons.map((reason: string) => reason.replaceAll("_", " ")).join(", ")}</span></span><span className="shrink-0 font-medium tabular-nums">{formatMoney(transaction.amount_minor, transaction.currency_code, workspace.locale)}</span></p>
        <ClassificationActions importId={id} transactionId={transaction.id} version={transaction.version} reasons={transaction.review_reasons} name={transaction.description} />
        <details><summary className={`cursor-pointer ${quietLink}`}>Original row</summary><div className="mt-2 grid gap-2">{(transaction.transaction_sources as unknown as { source_transactions: { row_number: number; original_row: SourceRow } }[]).map(link => <SourceFields key={link.source_transactions.row_number} row={link.source_transactions.original_row} />)}</div></details>
      </article>)}
      {pages(typeAfter ? `${again}#transaction-type` : null, classifications.data?.length === PAGE_SIZE ? `${again}?typeAfter=${classifications.data.at(-1)!.id}#transaction-type` : null)}
    </Section>}

    {(decided.length > 0 || decidedAfter > 0 || decidedRows.error) && <Section id="decided-rows" title="Rows">
      {decidedRows.error && failed("decided rows")}
      {decisionEvents?.error && failed("the decision history")}
      {decided.map(row => {
        const events = decisionEvents?.data?.filter(event => event.source_id === row.id) ?? [];
        const activeDecision = events.find(event => !event.undone_at);
        const interpreted = (row.normalized_row as { row?: { postedOn: string; description: string; amountMinor: string; currencyCode: string } } | null)?.row;
        const links = row.transaction_sources;
        const transactionId = (Array.isArray(links) ? links[0] : links)?.transaction_id;
        return <details key={row.id} className="group">
          <summary className={`${listRow} min-h-10 cursor-pointer list-none [&::-webkit-details-marker]:hidden`} aria-label={`Row ${row.row_number}, ${row.status === "rejected" ? "left out" : "accepted"}`}>
            <span className="w-24 shrink-0 text-[13px] text-muted-foreground max-sm:hidden">{interpreted ? format.date(interpreted.postedOn) : `Row ${row.row_number}`}</span>
            <span className={`min-w-0 flex-1 truncate ${row.status === "rejected" ? "text-muted-foreground line-through" : ""}`}>{interpreted?.description ?? `Row ${row.row_number}`}</span>
            {(row.status === "rejected" || row.status === "matched") && <span className="text-[13px] text-muted-foreground">{row.status === "rejected" ? "Left out" : "Known"}</span>}
            {interpreted && <span className="shrink-0 tabular-nums">{formatMoney(BigInt(interpreted.amountMinor), interpreted.currencyCode, workspace.locale)}</span>}
          </summary>
          <div className="grid gap-3 pb-4 pt-2 text-sm">
            <SourceFields row={row.original_row as SourceRow} />
            {events.length > 0 && <ol className="grid gap-1 text-[13px] text-muted-foreground" aria-label={`Decision history for row ${row.row_number}`}>{events.map(event => <li key={event.id}>{event.action === "accepted" ? "Accepted" : "Left out"} {format.dateTime(event.created_at)}{event.undone_at ? `, reopened ${format.dateTime(event.undone_at)}` : ""}</li>)}</ol>}
            <div className="flex flex-wrap items-start gap-2">
              {row.status !== "rejected" && transactionId && <Link className={outlineButton} href={`/money/transactions?transaction=${transactionId}`}>Open transaction</Link>}
              {activeDecision && imported.status === "completed" && <UndoRowDecision importId={id} sourceId={row.id} decisionId={activeDecision.id} rowNumber={row.row_number} />}
            </div>
          </div>
        </details>;
      })}
      {pages(decidedAfter > 0 ? `${again}#decided-rows` : null, decidedRows.data?.length === PAGE_SIZE ? `${again}?decidedAfter=${decidedRows.data.at(-1)!.row_number}#decided-rows` : null)}
    </Section>}

    {(reviewed.length > 0 || reviewedAfter > 0 || decisionRows?.error) && <Section id="source-coverage" title="Corrected and left out before import">
      {decisionRows?.error && failed("the corrected rows")}
      {reviewed.map(row => {
        const decision = decisions.find(item => item.rowNumber === row.row_number)!;
        return <details key={row.id}>
          <summary className={`${listRow} min-h-10 cursor-pointer list-none [&::-webkit-details-marker]:hidden`}><span className="w-24 shrink-0 text-[13px] text-muted-foreground">Row {row.row_number}</span>
            <span className="min-w-0 flex-1 truncate">{decision.action === "exclude" ? decision.reason : Object.entries(decision.values).map(([column, value]) => `${column}: ${value}`).join(", ")}</span>
            <span className="text-[13px] text-muted-foreground">{decision.action === "exclude" ? "Left out" : "Corrected"}</span></summary>
          <div className="pb-4 pt-2"><SourceFields row={row.original_row as SourceRow} /></div>
        </details>;
      })}
      {pages(reviewedAfter > 0 ? `${again}#source-coverage` : null, reviewed.length === PAGE_SIZE ? `${again}?reviewedAfter=${reviewed.at(-1)!.row_number}#source-coverage` : null)}
    </Section>}

    {(typed.length > 0 || historyBefore || reviewHistory.error) && <Section id="type-history" title="Types you set">
      {reviewHistory.error && failed("the history")}
      {typed.map(event => {
        const transaction = event.transactions;
        const kind = (event.after as { kind?: string } | null)?.kind;
        return <article className={`${listRow} flex-wrap`} key={event.id}><span className={`min-w-0 flex-1 truncate ${event.undone ? "text-muted-foreground line-through" : ""}`}>{transaction.description}</span>
          <span className="text-[13px] text-muted-foreground">{[kind, format.dateTime(event.created_at), event.undone ? "undone" : ""].filter(Boolean).join(" · ")}</span>
          {!event.undone && <ClassificationActions importId={id} transactionId={event.transaction_id} version={transaction.version} eventId={event.id} name={transaction.description} />}
        </article>;
      })}
      {pages(historyBefore ? `${again}#type-history` : null, typed.length === HISTORY_SIZE ? `${again}?historyBefore=${encodeURIComponent(typed.at(-1)!.created_at)}#type-history` : null)}
    </Section>}
    </div>
  </Page>;
}
