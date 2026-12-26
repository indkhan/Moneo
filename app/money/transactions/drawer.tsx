import Link from "next/link";
import { requireWorkspace } from "@/lib/auth";
import { formatMoney } from "@/lib/finance/format";
import { rateBook } from "@/lib/finance/fx";
import { loadRates, loadPendingResolutions, releasedPendingMinor } from "@/lib/finance/balances";
import { applyCategoryToSimilarSafely, clearLinkSafely, undoManualTransactionSafely, markOwnAccountTransferSafely, markRefundSafely, undoCorrectionSafely, undoTransactionSplitsSafely, undoVerifiedLinkSafely, restoreManualTransactionSafely, undoTransactionBatchSafely } from "./actions";
import { SafeForm, AskAbout } from "@/components/app-shell";
import { MessageCircleQuestion, Check } from "lucide-react";
import { CategoryTile, iconButton, Inspector, control, fieldLabel, ghostButton, outlineButton, primaryButton, quietLink } from "@/components/ui/page";
import { MeaningChoice, QuickEdit, SplitEditor, VerifiedLinkEditor, type LinkPosting } from "./ledger-table";
import { PendingHoldEditor, type PendingPosting } from "@/app/import/[id]/review/actions";
import { similarRows, type ParsedTransactionParams, monthlyFlow, scopeLedger } from "./filters";
import { describeChanges, kindLabel, kindOf, operationLabel, reviewReasonLabel, statusLabel, describePatch } from "./labels";
import { listLoanRepayments, listPersonLines, listSharedExpensePeople, listSharedExpenseShares, listSharedPaybackAllocations, listSharedPaybackReviews, loadLoanPayoutIds, loadPaybackRates } from "@/lib/finance/shared-expenses";
import { LinkChoices, PaybackReview } from "@/app/money/shared-expenses/payback-review";
import { dedupePaybackReviews, recentCompany, shareState, Avatar, ME_BAR, MeAvatar, Pill, ShareBar, personTone } from "@/app/money/shared-expenses/people-ui";
import { paybackValue, type SharedExpenseShare, type SharedPaybackAllocation } from "@/lib/finance/paybacks";
import { absMinor } from "@/lib/finance/minor";
import { dayTime } from "@/lib/finance/calendar";
import { containingText } from "@/lib/like-pattern";
import { type Db, allPages } from "@/lib/database";
import { MonthBars } from "@/components/forecast-chart";
import { MissingRates } from "@/app/plan/currency/rate-fields";
import type { ReactNode } from "react";

type Named = { id: string; name: string };
const LINK_COLUMNS = "id, version, description, posted_on, amount_minor::text, currency_code";
export async function TransactionDrawer({ id, query, linkSearch, linkPanel, accountNames, categories, merchants, paybackRefreshFailed = false, paybackShareId, split = false }: {
  id: string; query: string; linkSearch: string; linkPanel?: string; accountNames: Record<string, string>; categories: Named[]; merchants: Named[]; paybackRefreshFailed?: boolean; paybackShareId?: string; split?: boolean;
}) {
  const { supabase, workspace } = await requireWorkspace();
  const money = (amount: string | bigint, currency: string) => formatMoney(amount, currency, workspace.locale);
  const ws = workspace.id;
  const [selectedResult, sources, manualSource, splitSet, history, inboundRefunds, inboundTransfer, receipt] = await Promise.all([
    supabase.from("transactions").select("*, amount_minor::text, organize_identities(display_name)").eq("workspace_id", ws).eq("id", id).maybeSingle(),
    supabase.from("transaction_sources").select("source_transactions(original_row, fee_evidence, import_id, row_number)").eq("transaction_id", id),
    supabase.from("manual_transaction_entries").select("id, version, undone_at, original_record, created_at").eq("workspace_id", ws).eq("transaction_id", id).maybeSingle(),
    supabase.from("transaction_split_sets").select("id").eq("workspace_id", ws).eq("transaction_id", id).is("undone_at", null).maybeSingle(),
    supabase.from("correction_events").select("id, before, after, undone, created_at").eq("workspace_id", ws).eq("transaction_id", id).order("created_at", { ascending: false }),
    supabase.from("transactions").select("id, description, posted_on").eq("workspace_id", ws).eq("refund_of_id", id).order("posted_on", { ascending: false }).limit(10),
    supabase.from("transactions").select("id, description, posted_on").eq("workspace_id", ws).eq("transfer_id", id).limit(5),
    supabase.from("transaction_links").select("id, operation, fx_evidence, original_equivalent_minor::text").eq("workspace_id", ws).is("undone_at", null)
      .or(`primary_transaction_id.eq.${id},and(operation.eq.transfer,counterpart_transaction_id.eq.${id})`).maybeSingle(),
  ]);
  for (const result of [selectedResult, splitSet, receipt]) if (result.error) throw result.error;
  const selected = selectedResult.data;
  const closeHref = `/money/transactions${query ? `?${query}` : ""}`;
  if (!selected) return <Inspector label="Transaction details" closeHref={closeHref}><p role="alert" className="text-sm">This transaction isn’t available.</p></Inspector>;

  const amount = BigInt(selected.amount_minor);
  const linked = Boolean(receipt.data);
  const canLinkTransfer = selected.status === "posted" && selected.kind === "ordinary" && !linked;
  const canLinkRefund = selected.status === "posted" && ["ordinary", "refund"].includes(selected.kind) && !linked && !selected.refund_of_id && amount > 0n;
  const candidateBase = () => supabase.from("transactions").select(LINK_COLUMNS).eq("workspace_id", ws).neq("id", selected.id).eq("status", "posted").eq("kind", "ordinary").is("transfer_id", null).is("refund_of_id", null);
  const transferQuery = () => { let q = candidateBase().neq("account_id", selected.account_id); q = amount < 0n ? q.gt("amount_minor", 0) : q.lt("amount_minor", 0); if (linkSearch) q = q.ilike("description", containingText(linkSearch)); return q.order("posted_on", { ascending: false }).order("id").limit(100); };
  const refundQuery = () => { let q = candidateBase().filter("review_reasons", "eq", "{}").lte("posted_on", selected.posted_on).lt("amount_minor", 0); if (linkSearch) q = q.ilike("description", containingText(linkSearch)); return q.order("posted_on", { ascending: false }).order("id").limit(100); };
  const none = { data: null, error: null };
  const canMarkOwnTransfer = canLinkTransfer && !splitSet.data && amount !== 0n && (selected.review_reasons ?? []).every((reason: string) => reason === "source_transfer");
  const [splitRows, counterpart, refundOriginal, fees, transferCandidates, refundCandidates, untrackedOwn, rates] = await Promise.all([
    splitSet.data ? supabase.from("transaction_splits").select("id, amount_minor::text, category_id, note, ordinal").eq("workspace_id", ws).eq("split_set_id", splitSet.data.id).order("ordinal") : none,
    selected.transfer_id ? supabase.from("transactions").select("id, description, posted_on, version, currency_code").eq("workspace_id", ws).eq("id", selected.transfer_id).maybeSingle() : none,
    selected.refund_of_id ? supabase.from("transactions").select("id, description, posted_on").eq("workspace_id", ws).eq("id", selected.refund_of_id).maybeSingle() : none,
    receipt.data ? supabase.from("transaction_link_fees").select("transaction_id, fee_minor::text, treatment, note").eq("workspace_id", ws).eq("link_id", receipt.data.id) : none,
    canLinkTransfer ? transferQuery() : none,
    canLinkRefund ? refundQuery() : none,
    canMarkOwnTransfer ? supabase.from("own_account_identifiers").select("id, label").eq("workspace_id", ws).is("account_id", null).order("label") : none,
    loadRates(supabase, ws, workspace.display_currency, { from: selected.posted_on, to: selected.posted_on }),
  ]);
  for (const result of [splitRows, fees, transferCandidates, refundCandidates, untrackedOwn]) if (result.error) throw result.error;
  const similar = splitSet.data ? [] : (await similarRows(supabase, ws, selected)).rows;
  const [sharedPeople, allShares, paybackReviews] = await Promise.all([
    listSharedExpensePeople(supabase, ws),
    listSharedExpenseShares(supabase, ws),
    listSharedPaybackReviews(supabase, ws, { paymentId: id }),
  ]);
  const sharesForTransaction = allShares.filter(share => share.transactionId === id);
  const paybackReview = dedupePaybackReviews(paybackReviews)[0] ?? null;
  const canChoosePayback = !paybackReview && canLinkTransfer && !splitSet.data && !selected.transfer_id && !selected.refund_of_id
    && !inboundRefunds.data?.length && !inboundTransfer.data?.length && sharedPeople.length > 0 && amount !== 0n;
  const [paybackShares, allocationsForPayment, allocationsForShares] = await Promise.all([
    paybackReview || canChoosePayback ? listPersonLines(supabase, ws) : Promise.resolve([]),
    paybackReview ? Promise.all([listSharedPaybackAllocations(supabase, ws, { paymentId: id }), listLoanRepayments(supabase, ws, { paymentId: id })]).then(links => links.flat()) : Promise.resolve([]),
    sharesForTransaction.length ? listSharedPaybackAllocations(supabase, ws, { shareIds: sharesForTransaction.map(share => share.id) }) : Promise.resolve([]),
  ]);
  const asPayment = { amountMinor: amount, currencyCode: selected.currency_code, postedOn: selected.posted_on }, paybackRates = await loadPaybackRates(supabase, ws, asPayment, paybackShares), paymentBook = rateBook(paybackRates, selected.currency_code);
  const settleable = paybackShares.filter(share => paybackValue(share, asPayment, paymentBook) > 0n), manualChoices = canChoosePayback ? settleable : [], targetShare = settleable.find(share => share.id === paybackShareId);

  const inBase = selected.currency_code === workspace.display_currency ? null : rateBook(rates, workspace.display_currency).convert(amount, selected.currency_code, selected.posted_on);
  const categoryNames = Object.fromEntries(categories.map(row => [row.id, row.name]));
  const merchantNames = Object.fromEntries(merchants.map(row => [row.id, row.name]));
  const names = { categories: categoryNames, merchants: merchantNames };
  const open = (other: string) => `/money/transactions?${query}${query ? "&" : ""}transaction=${other}`;
  const versionRows = JSON.stringify([{ id: selected.id, version: selected.version }, ...(counterpart.data ? [{ id: counterpart.data.id, version: counterpart.data.version }] : [])]);
  const hidden = (name: string, value: string | number) => <input type="hidden" name={name} value={value} />;
  const categoryName = selected.category_id ? categoryNames[selected.category_id] ?? "" : "";
  const latestUndoable = history.data?.findIndex(item => !item.undone) ?? -1;
  const lastEdit = history.data?.[latestUndoable], meaningEdit = lastEdit && (lastEdit.after as { operation?: string }).operation === "meaning" ? lastEdit.id : null;
  const ownAccountTransfer = selected.kind === "transfer" && !selected.transfer_id
    ? history.data?.find(item => !item.undone && (item.after as { operation?: string }).operation === "own_account_transfer") : undefined;
  const originals = (sources.data ?? []).flatMap(source => [source.source_transactions].flat().filter(Boolean)) as { import_id: string; row_number: number }[];
  const canSplit = selected.kind === "ordinary" && selected.status === "posted" && !selected.review_reasons?.length && !selected.transfer_id && !selected.refund_of_id && !inboundRefunds.data?.length && !inboundTransfer.data?.length;

  const search = (panel: string) => <form method="get" className="flex gap-2">{hidden("linkPanel", panel)}{[...new URLSearchParams(query)].filter(([key]) => key !== "transaction" && key !== "linkSearch" && key !== "linkPanel").map(([key, value]) => <input key={key} type="hidden" name={key} value={value} />)}{hidden("transaction", selected.id)}<input name="linkSearch" defaultValue={linkSearch} maxLength={200} aria-label="Find the other side by description" placeholder="Search by description" className={`${control} flex-1`} /><button className={outlineButton}>Search</button></form>;

  const date = (value: string) => new Date(dayTime(value)).toLocaleDateString(workspace.locale, { weekday: "short", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const about = { kind: "transaction", id: selected.id, label: `${selected.posted_on} · ${selected.description.slice(0, 60)}` };
  const merchantName = selected.merchant_id ? merchantNames[selected.merchant_id] : undefined;
  const disclosure = "cursor-pointer py-2 text-[13px] text-muted-foreground hover:text-foreground";

  return <Inspector label="Transaction details" closeHref={closeHref} actions={<AskAbout question="Explain this transaction: is it normal for me, is it recurring, and how does it compare with similar ones?" about={about} label="Ask about this" className={iconButton} icon={<MessageCircleQuestion className="size-4.5" aria-hidden="true" />} />}>
    <div className="space-y-6">
      <header>
        <CategoryTile name={categoryName || null} className="size-11 rounded-xl [&_svg]:size-5" />
        <p className={`display-figure mt-4 text-[34px] ${amount > 0n && !["transfer", "neither", "unsure"].includes(kindOf(selected)) ? "text-success" : ""}`}>{money(amount, selected.currency_code)}</p>
        {inBase !== null && <p className="mt-0.5 text-sm text-muted-foreground">≈ {money(inBase, workspace.display_currency)}</p>}
        <h2 className="mt-1.5 text-[17px] font-semibold tracking-[-0.015em]">{merchantName ?? selected.description}</h2>
        {merchantName && merchantName.toLowerCase() !== selected.description.toLowerCase() && <p className="mt-0.5 break-words text-sm text-muted-foreground">{selected.description}</p>}
        <p className="mt-2 text-sm text-muted-foreground">{[date(selected.posted_on), accountNames[selected.account_id] ?? "Unknown account", selected.status !== "posted" && statusLabel(selected.status), kindOf(selected) !== "ordinary" && kindLabel(kindOf(selected))].filter(Boolean).join(" · ")}</p>
        {(selected.tags?.length || selected.event_name) ? <p className="mt-2 flex flex-wrap gap-1.5">{[...(selected.tags ?? []).map(tag => `#${tag}`), ...(selected.event_name ? [selected.event_name] : [])].map(item => <span key={item} className="rounded-md bg-muted px-2 py-0.5 text-xs text-muted-foreground">{item}</span>)}</p> : null}
      </header>

      {manualSource.data && !manualSource.data.undone_at && selected.version === 0 && !selected.transfer_id && !selected.refund_of_id && <SafeForm action={undoManualTransactionSafely} className="flex flex-wrap items-center gap-3 text-sm">
        {hidden("entryId", manualSource.data.id)}{hidden("entryVersion", manualSource.data.version)}{hidden("version", 0)}
        <span className="text-muted-foreground">Added by hand</span><button className={quietLink}>Remove</button>
      </SafeForm>}

      {selected.review_reasons?.length ? <div role="alert" className="rounded-xl bg-warning-soft px-4 py-3 text-sm text-warning">
        <p>Check: {selected.review_reasons.map(reviewReasonLabel).join("; ")}.</p>
        {originals.map(original => <Link key={`${original.import_id}-${original.row_number}`} href={`/import/${original.import_id}/review`} className="mr-3 underline">Open row {original.row_number}</Link>)}
      </div> : null}

      {selected.kind === "ordinary" && selected.status === "posted" && amount !== 0n && !selected.review_reasons?.length && <MeaningChoice key={meaningEdit} id={selected.id} meaning={selected.meaning} incoming={amount > 0n} shared={sharesForTransaction.length > 0}
        payee={selected.identity_id ? { id: selected.identity_id, name: merchantName ?? selected.organize_identities?.display_name ?? selected.description } : null} {...(meaningEdit ? { before: { kind: "payment", event: meaningEdit, transaction: selected.id, version: selected.version } } : {})} />}

      <section aria-label="Quick edit"><QuickEdit key={`${selected.id}:${selected.version}`} id={selected.id} version={selected.version} query={query} requestId={crypto.randomUUID()} category={categoryName} note={selected.note ?? ""} merchantId={selected.merchant_id ?? ""} categories={categories} merchants={merchants} categoryLocked={!!splitSet.data} /></section>

      {similar.length > 0 && <section aria-label="Similar transactions"><SafeForm action={applyCategoryToSimilarSafely} className="flex items-center justify-between gap-3 rounded-xl bg-muted py-2 pl-4 pr-2 text-sm">
        {hidden("id", selected.id)}{hidden("query", query)}
        <p>{similar.length} more like this, not in {categoryName}</p>
        <button className={`${outlineButton} bg-card`} title="Also sets a rule for future imports">Move {similar.length === 1 ? "it" : `all ${similar.length}`}</button>
      </SafeForm></section>}

      {selected.status === "pending" && selected.kind === "ordinary" && amount < 0n && <PendingHoldPanel transaction={selected} />}

      {paybackRefreshFailed && <p role="status" className="rounded-xl bg-muted px-4 py-3 text-sm">Saved. Payback suggestions couldn’t refresh.</p>}

      {paybackReview && <section aria-label="Payback question" className="rounded-xl border border-border p-4">
        <PaybackReview key={`${selected.id}:${selected.version}:${targetShare?.id ?? ""}`} review={paybackReview} people={sharedPeople} shares={paybackShares} allocations={allocationsForPayment} rates={paybackRates} locale={workspace.locale} targetShare={targetShare} />
      </section>}
      {canChoosePayback && manualChoices.length > 0 && <details open={targetShare ? true : undefined} className="rounded-xl border border-border px-4 py-3">
        <summary className="mb-1 cursor-pointer text-sm font-medium">{amount > 0n ? "Someone paid me back" : "I paid someone back"}</summary>
        <PaybackReview manual people={sharedPeople} shares={manualChoices} allocations={[]} rates={paybackRates} locale={workspace.locale} targetShare={targetShare} review={{
          paymentId: id, paymentVersion: selected.version, personId: null,
          candidatePersonIds: [...new Set(manualChoices.map(share => share.personId))], suggestedShareIds: [],
          description: selected.description, postedOn: selected.posted_on, currencyCode: selected.currency_code,
          amountMinor: selected.amount_minor, remainingMinor: absMinor(amount).toString(), status: "pending",
        }} />
      </details>}

      {canSplit && !splitSet.data && <SplitEditor locale={workspace.locale} id={selected.id} version={selected.version} amountMinor={selected.amount_minor} currency={selected.currency_code} categories={categories} query={query} requestId={crypto.randomUUID()} company={recentCompany(allShares, sharedPeople)} currentCategoryId={selected.category_id ?? null} open={split} />}

      {sharesForTransaction.length > 0 && <PeopleShares shares={sharesForTransaction} allocations={allocationsForShares} amountMinor={amount} currency={selected.currency_code} locale={workspace.locale} openTransaction={open}
        undo={splitSet.data && <SafeForm action={undoTransactionSplitsSafely}>{hidden("setId", splitSet.data.id)}{hidden("id", selected.id)}{hidden("version", selected.version)}{hidden("query", query)}<button className="text-sm text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">Undo split</button></SafeForm>} />}

      {splitSet.data && sharesForTransaction.length === 0 && <section aria-label="Split allocations" className="rounded-xl border border-border p-4">
        <h3 className="text-sm font-medium">Split</h3>
        <ul className="mt-2 divide-y divide-border text-sm">{splitRows.data?.map(row => <li key={row.id} className="flex items-baseline justify-between gap-3 py-2"><span className="min-w-0">{categoryNames[row.category_id ?? ""] ?? "Uncategorized"}{row.note ? <span className="text-muted-foreground"> · {row.note}</span> : null}</span><span className="shrink-0 font-mono tabular-nums">{money(row.amount_minor, selected.currency_code)}</span></li>)}</ul>
        <SafeForm action={undoTransactionSplitsSafely} className="mt-2">{hidden("setId", splitSet.data.id)}{hidden("id", selected.id)}{hidden("version", selected.version)}{hidden("query", query)}<button className={`${ghostButton} -ml-3`}>Undo splits</button></SafeForm>
      </section>}

      <section aria-label="Transfer or refund" className="-mt-3 space-y-3">
        {counterpart.data && <p className="text-sm">Transfer pair: <Link className="underline" href={open(counterpart.data.id)}>{counterpart.data.description} · {counterpart.data.posted_on}</Link></p>}
        {ownAccountTransfer && (ownAccountTransfer.after as { rule?: string }).rule === "exchange" ? <p className="text-sm">Currency exchange within your own money. Moneo keeps this side as the bank booked it, in its own currency{(ownAccountTransfer.after as { exchange_with?: string | null }).exchange_with ? <>; <Link className="underline" href={open(String((ownAccountTransfer.after as { exchange_with: string }).exchange_with))}>the other side</Link> is in another account</> : ""}.</p>
          : ownAccountTransfer && <p className="text-sm">Transfer {amount < 0n ? "to" : "from"} your own account {String((ownAccountTransfer.after as { own_account?: string }).own_account ?? "")}, which Moneo doesn’t track.</p>}
        {refundOriginal.data && <p className="text-sm">Refund of: <Link className="underline" href={open(refundOriginal.data.id)}>{refundOriginal.data.description} · {refundOriginal.data.posted_on}</Link></p>}
        {inboundRefunds.data?.length ? <div className="text-sm"><p className="text-muted-foreground">Refunds of this:</p><ul className="mt-1 space-y-1">{inboundRefunds.data.map(item => <li key={item.id}><Link className="underline" href={open(item.id)}>{item.description} · {item.posted_on}</Link></li>)}</ul></div> : null}
        {inboundTransfer.data?.filter(item => item.id !== counterpart.data?.id).map(item => <p key={item.id} className="text-sm text-muted-foreground">Also linked as a transfer: {item.description} · {item.posted_on}</p>)}
        {splitSet.data ? null : selected.status !== "posted" ? null : <>
          {receipt.data ? <div className="space-y-2 rounded-xl border border-border p-4 text-sm">
            <p className="font-medium">Verified {receipt.data.operation === "refund" ? "refund" : "transfer"}</p>
            {fees.data?.length ? <ul className="space-y-1 text-muted-foreground">{fees.data.map(fee => <li key={fee.transaction_id} className="flex justify-between gap-3"><span className="min-w-0">{fee.treatment === "included" ? "Fee inside the amount" : "Fee charged on top"} · {fee.note}</span><span className="shrink-0 font-mono tabular-nums">{money(fee.fee_minor, fee.transaction_id === selected.id ? selected.currency_code : counterpart.data?.currency_code ?? selected.currency_code)}</span></li>)}</ul> : null}
            {receipt.data.fx_evidence ? <details><summary className="cursor-pointer text-muted-foreground">Exchange rate used</summary><pre className="mt-2 whitespace-pre-wrap text-xs">{JSON.stringify(receipt.data.fx_evidence, null, 2)}</pre></details> : null}
            <SafeForm action={undoVerifiedLinkSafely}>{hidden("id", selected.id)}{hidden("linkId", receipt.data.id)}{hidden("query", query)}{hidden("rows", versionRows)}<button className={`${ghostButton} -ml-3`}>Unlink</button></SafeForm>
          </div> : <LinkChoices initial={linkPanel ?? (linkSearch ? canLinkTransfer ? "transfer" : "refund" : undefined)} options={[
            ...(canLinkTransfer ? [{ key: "transfer", label: "Link transfer", panel: <>{search("transfer")}<VerifiedLinkEditor locale={workspace.locale} operation="transfer" primary={selected} candidates={(transferCandidates.data ?? []) as LinkPosting[]} rates={rates} categories={categories} query={query} /></> }] : []),
            ...(canLinkRefund ? [{ key: "refund", label: "Link refund", panel: <>{search("refund")}<VerifiedLinkEditor locale={workspace.locale} operation="refund" primary={selected} candidates={(refundCandidates.data ?? []) as LinkPosting[]} rates={rates} categories={categories} query={query} />
              <SafeForm action={markRefundSafely}>{hidden("id", selected.id)}{hidden("version", selected.version)}{hidden("query", query)}<button className={quietLink}>Mark as a refund without a purchase</button></SafeForm></> }] : []),
            ...(untrackedOwn.data?.length ? [{ key: "own", label: "My other account", panel: <SafeForm action={markOwnAccountTransferSafely} className="flex flex-col gap-3">{hidden("id", selected.id)}{hidden("version", selected.version)}{hidden("query", query)}
              <label className={fieldLabel}>{amount < 0n ? "Moved to" : "Moved from"}<select name="identifierId" required className={`${control} w-full`}>{untrackedOwn.data.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
              <button className={`${primaryButton} self-start`}>Mark as transfer</button></SafeForm> }] : []),
          ]} />}
          {!receipt.data && (selected.kind !== "ordinary" || selected.transfer_id || selected.refund_of_id) && <SafeForm action={clearLinkSafely}>{hidden("id", selected.id)}{hidden("version", selected.version)}{hidden("query", query)}<button className={quietLink}>Make it a regular transaction</button></SafeForm>}
        </>}
      </section>

      <div className="border-t border-border pt-3">
      {history.data?.length ? <details aria-label="Correction history"><summary className={disclosure}>History · {history.data.length}</summary>
        <ol className="mb-3 space-y-3 text-sm">{history.data.map((event, index) => {
          const changes = describeChanges(event.before, event.after, names);
          return <li key={event.id}>
            <ul className={event.undone ? "text-muted-foreground line-through" : ""}>{(changes.length ? changes : [operationLabel((event.after as { operation?: unknown })?.operation)]).map(change => <li key={change}>{change}</li>)}</ul>
            <div className="flex items-center gap-3 text-[13px] text-muted-foreground">{new Date(event.created_at).toLocaleString(workspace.locale, { timeZone: workspace.timezone, dateStyle: "medium", timeStyle: "short" })}{event.undone ? " · Undone" : ""}
              {index === latestUndoable && <SafeForm action={undoCorrectionSafely}>{hidden("rows", versionRows)}{hidden("eventId", event.id)}{hidden("transactionId", selected.id)}{hidden("version", selected.version)}{hidden("query", query)}<button aria-label="Undo correction" className="underline hover:text-foreground">Undo</button></SafeForm>}</div>
          </li>;
        })}</ol></details> : null}

      <details>
        <summary className={disclosure}>Original source</summary>
        <pre aria-label="Original source evidence" className="overflow-x-auto whitespace-pre-wrap break-all rounded-lg bg-muted p-3 font-code text-xs">{JSON.stringify(manualSource.data ? { type: "manual", original_record: manualSource.data.original_record, created_at: manualSource.data.created_at } : sources.data ?? [], null, 2)}</pre>
      </details>
      </div>
    </div>
  </Inspector>;
}

export async function EditingHistory({ query, names }: { query: string; names: Parameters<typeof describePatch>[1] }) {
  const { supabase, workspace } = await requireWorkspace();
  const { data: batches, error: batchError } = await supabase.from("transaction_batches").select("id, selection, patch, created_at, undone").eq("workspace_id", workspace.id).order("created_at", { ascending: false }).limit(10);
  if (batchError) throw batchError;
  const ids = [...new Set((batches ?? []).flatMap(batch => (batch.selection as { id: string }[]).map(row => row.id)))];
  const { data: rows, error } = ids.length ? await supabase.from("transactions").select("id, version").eq("workspace_id", workspace.id).in("id", ids) : { data: [], error: null };
  if (error) throw error;
  const versions = new Map((rows ?? []).map(row => [row.id, row.version]));
  if (!batches?.length) return null;
  return <details className="text-sm">
    <summary className="w-fit cursor-pointer text-[13px] text-muted-foreground hover:text-foreground">Bulk edit history</summary>
    <ul className="mt-2 divide-y divide-border">{batches.map(batch => {
      const selection = batch.selection as { id: string }[];
      const targets = selection.filter(row => versions.has(row.id)).map(row => ({ id: row.id, version: versions.get(row.id)! }));
      return <li key={batch.id} className="flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2">
        <p>{describePatch(batch.patch, names)} <span className="text-muted-foreground">· {selection.length} transactions · {new Date(batch.created_at).toLocaleString(workspace.locale, { timeZone: workspace.timezone, dateStyle: "medium", timeStyle: "short" })}</span></p>
        {batch.undone ? <span className="text-muted-foreground">Undone</span> : targets.length === selection.length && <SafeForm action={undoTransactionBatchSafely}><input type="hidden" name="batchId" value={batch.id} /><input type="hidden" name="rows" value={JSON.stringify(targets)} /><input type="hidden" name="query" value={query} /><button className={ghostButton}>Undo batch</button></SafeForm>}
      </li>;
    })}</ul>
  </details>;
}
export async function RestoreManualEntry({ entryId }: { entryId: string }) {
  const { supabase, workspace } = await requireWorkspace();
  const { data: entry } = await supabase.from("manual_transaction_entries").select("id, version, undone_at, original_record").eq("workspace_id", workspace.id).eq("id", entryId).maybeSingle();
  if (!entry?.undone_at) return null;
  const original = entry.original_record as { description: string };
  return <SafeForm action={restoreManualTransactionSafely} className="flex flex-wrap items-center gap-3 mb-5 rounded-xl bg-muted px-4 py-2 text-sm">
    <input type="hidden" name="entryId" value={entry.id} /><input type="hidden" name="entryVersion" value={entry.version} />
    <p role="status">Removed “{original.description}”.</p>
    <button className={`${outlineButton} ml-auto`}>Restore</button>
  </SafeForm>;
}

type FlowRow = { id: string; parent_transaction_id: string | null; posted_on: string; amount_minor: string; currency_code: string; kind: string };
export async function LedgerFlow({ db, workspaceId, filters, today, currency, locale, hrefFor }: {
  db: Db; workspaceId: string; filters: ParsedTransactionParams; today: string; currency: string; locale: string; hrefFor: (range: { from: string; to: string } | null) => string;
}) {
  if (filters.kind && filters.kind !== "ordinary" && filters.kind !== "refund") return null;
  const scope: ParsedTransactionParams = { ...filters, from: undefined, to: undefined };
  const window = monthlyFlow([], { today, from: filters.from, to: filters.to, book: rateBook([], currency) });
  const [posted, loans] = await Promise.all([allPages<FlowRow>((from, to, count) => scopeLedger(db.from("effective_transactions").select("id, parent_transaction_id, posted_on:counts_on, amount_minor::text, currency_code, kind", count ? { count } : undefined)
    .eq("workspace_id", workspaceId).eq("status", "posted").filter("review_reasons", "eq", "{}").neq("kind", "transfer"), { ...scope, from: window.readFrom, to: window.readTo }, "counts_on").order("counts_on").order("id").range(from, to)), loadLoanPayoutIds(db, workspaceId)]);
  const rows = posted.filter(row => !loans.has(row.parent_transaction_id ?? row.id));
  const [first] = rows, last = rows.at(-1);
  if (!first || !last) return null;
  const foreign = rows.some(row => row.currency_code !== currency);
  const book = rateBook(foreign ? await loadRates(db, workspaceId, currency, { from: first.posted_on, to: last.posted_on }) : [], currency);
  const flow = monthlyFlow(rows, { today, from: filters.from, to: filters.to, book });
  const name = (month: string, style: "short" | "long") => new Date(dayTime(`${month}-01`)).toLocaleDateString(locale, { month: style, ...(style === "long" ? { year: "numeric" } : {}), timeZone: "UTC" });
  const day = (date: string) => new Date(dayTime(date)).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const period = flow.selected ? name(flow.selected, "long") : filters.from || filters.to ? [filters.from && day(filters.from), filters.to && day(filters.to)].filter(Boolean).join(" – ") : "Last 12 months";
  return <div>
    <MonthBars currency={currency} locale={locale} totals={{ in: flow.totals.in, out: flow.totals.out, name: period }} months={flow.months.map(month => ({
      key: month.key, label: name(month.key, "short"), name: name(month.key, "long"), inMinor: month.in, outMinor: month.out, selected: flow.selected === month.key,
      href: hrefFor(flow.selected === month.key ? null : { from: month.from, to: month.to }),
    }))} />
    <MissingRates currencies={flow.missing} to={currency} className="mt-2" />
  </div>;
}

export function pageWindow(page: number, pageCount: number, size = 5): number[] {
  const start = Math.max(1, Math.min(page - Math.floor(size / 2), pageCount - size + 1));
  return Array.from({ length: Math.min(size, pageCount) }, (_, index) => start + index);
}
export function LedgerPagination({ page, pageCount, href }: { page: number; pageCount: number; href: (page: number) => string }) {
  if (pageCount <= 1) return null;
  const base = "inline-flex h-10 min-w-9 items-center justify-center rounded-lg px-2.5 text-[13px] lg:h-8 lg:min-w-8";
  const step = (label: string, to: number, disabled: boolean) => disabled
    ? <span aria-disabled="true" className={`${base} text-muted-foreground/50`}>{label}</span>
    : <Link href={href(to)} className={`${base} text-muted-foreground hover:bg-muted hover:text-foreground`}>{label}</Link>;
  return <nav aria-label="Pages" className="flex flex-wrap items-center justify-center gap-0.5">
    {step("Previous", page - 1, page === 1)}
    {page > 3 && pageCount > 5 && step("1", 1, false)}
    {pageWindow(page, pageCount).map(number => number === page
      ? <span key={number} aria-current="page" className={`${base} bg-muted font-medium`}>{number}</span>
      : <Link key={number} href={href(number)} aria-label={`Page ${number}`} className={`${base} text-muted-foreground hover:bg-muted hover:text-foreground`}>{number}</Link>)}
    {page < pageCount - 2 && pageCount > 5 && step(String(pageCount), pageCount, false)}
    {step("Next", page + 1, page >= pageCount)}
  </nav>;
}

async function PendingHoldPanel({ transaction }: { transaction: PendingPosting & { account_id: string; currency_code: string } }) {
  const { supabase, workspace } = await requireWorkspace();
  const [history, postings] = await Promise.all([
    loadPendingResolutions(supabase, workspace.id, transaction.id).then(data => ({ data, error: null })).catch(() => ({ data: [], error: true })),
    supabase.from("transactions").select("id, version, description, posted_on, amount_minor::text")
      .eq("workspace_id", workspace.id).eq("account_id", transaction.account_id).eq("currency_code", transaction.currency_code)
      .eq("status", "posted").eq("kind", "ordinary").filter("review_reasons", "eq", "{}").is("transfer_id", null).is("refund_of_id", null)
      .lt("amount_minor", 0).gte("posted_on", transaction.posted_on).order("posted_on", { ascending: false }).order("id").limit(100),
  ]);
  if (history.error || postings.error) return <p role="alert">Could not load pending settlement evidence. Retry before resolving this hold.</p>;
  const resolutions = history.data;
  return <>
    <PendingHoldEditor key={`${transaction.id}:${releasedPendingMinor(resolutions)}`} pending={transaction} currency={transaction.currency_code}
      releasedMinor={releasedPendingMinor(resolutions).toString()} resolutions={resolutions} postings={postings.data as PendingPosting[]} />
    {postings.data.length === 100 && <p className="text-sm">Showing the latest 100 eligible posted debits. Older settlement evidence must be inspected before resolving this hold.</p>}
  </>;
}

function PeopleShares({ shares, allocations, amountMinor, currency, locale, openTransaction, undo }: {
  shares: SharedExpenseShare[];
  allocations: SharedPaybackAllocation[];
  amountMinor: bigint;
  currency: string;
  locale?: string;
  openTransaction: (id: string) => string;
  undo?: ReactNode;
}) {
  const money = (minor: bigint | string, code = currency) => formatMoney(minor, code, locale);
  const lent = shares.filter(share => share.currencyCode === currency).reduce((sum, share) => sum + shareState(share).originalMinor, 0n);
  const mine = amountMinor < 0n ? -amountMinor - lent : null;
  return <section aria-label="Shared with people" className="space-y-3 rounded-xl border border-border p-4">
    <div className="flex items-center justify-between gap-3">
      <h3 className="font-medium">With people</h3>
      <Link href="/money/people" className="text-sm text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">People</Link>
    </div>
    {mine !== null && <ShareBar label="Who paid what" parts={[{ key: "me", minor: mine, className: ME_BAR }, ...shares.map(share => ({ key: share.id, minor: shareState(share).originalMinor, className: personTone(share.personName.trim().toLowerCase()).bar }))]} />}
    <ul className="space-y-3">
      {mine !== null && <li className="flex items-center gap-3">
        <MeAvatar />
        <span className="min-w-0 flex-1 text-sm font-medium">You</span>
        <span className="font-mono text-sm tabular-nums">{money(mine)}</span>
      </li>}
      {shares.map(share => {
        const state = shareState(share);
        const payments = allocations.filter(allocation => allocation.shareId === share.id);
        return <li key={share.id} className="space-y-1.5">
          <div className="flex items-center gap-3">
            <Avatar name={share.personName} />
            <span className="min-w-0 flex-1 truncate text-sm font-medium">{share.personName}</span>
            {state.kind === "paid" ? <Pill tone="paid">Paid back</Pill>
              : state.kind === "youOwe" ? <Pill tone="owe">You owe {money(-state.openMinor, share.currencyCode)}</Pill>
              : <Pill tone={state.kind === "partial" ? "partial" : "owed"}>{money(state.openMinor, share.currencyCode)} owed</Pill>}
            <span className="w-20 text-right font-mono text-sm tabular-nums">{money(state.originalMinor, share.currencyCode)}</span>
          </div>
          {payments.length > 0 && <ul className="space-y-1 pl-12">{payments.map(allocation => <li key={allocation.id} className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Check className="size-3.5 shrink-0 text-success" aria-hidden="true" />
            <Link className="min-w-0 truncate underline-offset-2 hover:underline" href={openTransaction(allocation.paymentId)}>{allocation.description}</Link>
            <span className="font-mono tabular-nums">{money(allocation.amountMinor, allocation.currencyCode)}</span>
          </li>)}</ul>}
        </li>;
      })}
    </ul>
    {undo}
  </section>;
}
