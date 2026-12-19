import Link from "next/link";
import { requireWorkspace } from "@/lib/auth";
import { formatMoney } from "@/lib/finance/format";
import { applyCategoryToSimilarSafely, clearLinkSafely, undoManualTransactionSafely, markOwnAccountTransferSafely, markRefundSafely, quickEditTransactionSafely, undoCorrectionSafely, undoTransactionSplitsSafely, undoVerifiedLinkSafely } from "./actions";
import { SafeForm } from "@/components/safe-form";
import { FocusOnOpen } from "@/components/focus-on-open";
import { SplitEditor } from "./split-editor";
import { AskAbout } from "@/components/ask-about";
import { VerifiedLinkEditor, type LinkPosting } from "./verified-link-editor";
import { PendingHoldPanel } from "./pending-hold-panel";
import { similarRows } from "./similar";
import { describeChanges, kindLabel, operationLabel, reviewReasonLabel, statusLabel } from "./labels";
import { listExpensePersonAccounts, listLoanRepayments, listPersonLines, listSharedExpensePeople, listSharedExpenseShares, listSharedPaybackAllocations, listSharedPaybackReviews } from "@/lib/finance/shared-expenses";
import { PaybackReview } from "../shared-expenses/payback-review";
import { absMinor, dedupePaybackReviews, settleableMinor } from "../shared-expenses/share-view";
import { PeopleShares } from "./people-shares";
import { LinkChoices } from "./link-choices";
import { control, fieldLabel, ghostButton, outlineButton, primaryButton, quietLink, textarea } from "@/components/form-styles";

type Named = { id: string; name: string };
const LINK_COLUMNS = "id, version, description, posted_on, amount_minor::text, currency_code";

function escapeLike(value: string) { return value.replace(/[%_]/g, "\\$&"); }

export async function TransactionDrawer({ id, query, linkSearch, linkPanel, accountNames, categories, merchants, paybackRefreshFailed = false, paybackShareId }: {
  id: string; query: string; linkSearch: string; linkPanel?: string; accountNames: Record<string, string>; categories: Named[]; merchants: Named[]; paybackRefreshFailed?: boolean; paybackShareId?: string;
}) {
  const { supabase, workspace } = await requireWorkspace();
  const money = (amount: string | bigint, currency: string) => formatMoney(amount, currency, workspace.locale);
  const ws = workspace.id;
  const [selectedResult, sources, manualSource, splitSet, history, inboundRefunds, inboundTransfer, receipt, rates] = await Promise.all([
    supabase.from("transactions").select("*, amount_minor::text").eq("workspace_id", ws).eq("id", id).maybeSingle(),
    supabase.from("transaction_sources").select("source_transactions(original_row, fee_evidence, import_id, row_number)").eq("transaction_id", id),
    supabase.from("manual_transaction_entries").select("id, version, undone_at, original_record, created_at").eq("workspace_id", ws).eq("transaction_id", id).maybeSingle(),
    supabase.from("transaction_split_sets").select("id").eq("workspace_id", ws).eq("transaction_id", id).is("undone_at", null).maybeSingle(),
    supabase.from("correction_events").select("id, before, after, undone, created_at").eq("workspace_id", ws).eq("transaction_id", id).order("created_at", { ascending: false }),
    supabase.from("transactions").select("id, description, posted_on").eq("workspace_id", ws).eq("refund_of_id", id).order("posted_on", { ascending: false }).limit(10),
    supabase.from("transactions").select("id, description, posted_on").eq("workspace_id", ws).eq("transfer_id", id).limit(5),
    supabase.from("transaction_links").select("id, operation, fx_evidence, original_equivalent_minor::text").eq("workspace_id", ws).is("undone_at", null)
      .or(`primary_transaction_id.eq.${id},and(operation.eq.transfer,counterpart_transaction_id.eq.${id})`).maybeSingle(),
    supabase.from("fx_rates").select("id, from_currency, to_currency, rate_text, rate_date, source").eq("workspace_id", ws).order("rate_date", { ascending: false }).limit(100),
  ]);
  for (const result of [selectedResult, splitSet, receipt, rates]) if (result.error) throw result.error;
  const selected = selectedResult.data;
  const close = <Link href={`/money/transactions?${query}`} scroll={false} className="text-sm text-muted-foreground underline hover:text-foreground">Close</Link>;
  if (!selected) return <aside aria-label="Transaction details" className="fixed inset-y-0 right-0 z-50 w-full max-w-lg border-l border-border bg-card p-6 shadow-2xl">{close}<p role="alert" className="mt-6 text-sm">This transaction isn’t available.</p></aside>;

  const amount = BigInt(selected.amount_minor);
  const linked = Boolean(receipt.data);
  const canLinkTransfer = selected.status === "posted" && selected.kind === "ordinary" && !linked;
  const canLinkRefund = selected.status === "posted" && ["ordinary", "refund"].includes(selected.kind) && !linked && !selected.refund_of_id && amount > 0n;
  const candidateBase = () => supabase.from("transactions").select(LINK_COLUMNS).eq("workspace_id", ws).neq("id", selected.id).eq("status", "posted").eq("kind", "ordinary").is("transfer_id", null).is("refund_of_id", null);
  const transferQuery = () => { let q = candidateBase().neq("account_id", selected.account_id); q = amount < 0n ? q.gt("amount_minor", 0) : q.lt("amount_minor", 0); if (linkSearch) q = q.ilike("description", `%${escapeLike(linkSearch)}%`); return q.order("posted_on", { ascending: false }).order("id").limit(100); };
  const refundQuery = () => { let q = candidateBase().filter("review_reasons", "eq", "{}").lte("posted_on", selected.posted_on).lt("amount_minor", 0); if (linkSearch) q = q.ilike("description", `%${escapeLike(linkSearch)}%`); return q.order("posted_on", { ascending: false }).order("id").limit(100); };
  const none = { data: null, error: null };
  const canMarkOwnTransfer = canLinkTransfer && !splitSet.data && amount !== 0n && (selected.review_reasons ?? []).every((reason: string) => reason === "source_transfer");
  const [splitRows, counterpart, refundOriginal, fees, transferCandidates, refundCandidates, untrackedOwn] = await Promise.all([
    splitSet.data ? supabase.from("transaction_splits").select("id, amount_minor::text, category_id, note, ordinal").eq("workspace_id", ws).eq("split_set_id", splitSet.data.id).order("ordinal") : none,
    selected.transfer_id ? supabase.from("transactions").select("id, description, posted_on, version, currency_code").eq("workspace_id", ws).eq("id", selected.transfer_id).maybeSingle() : none,
    selected.refund_of_id ? supabase.from("transactions").select("id, description, posted_on").eq("workspace_id", ws).eq("id", selected.refund_of_id).maybeSingle() : none,
    receipt.data ? supabase.from("transaction_link_fees").select("transaction_id, fee_minor::text, treatment, note").eq("workspace_id", ws).eq("link_id", receipt.data.id) : none,
    canLinkTransfer ? transferQuery() : none,
    canLinkRefund ? refundQuery() : none,
    canMarkOwnTransfer ? supabase.from("own_account_identifiers").select("id, label").eq("workspace_id", ws).is("account_id", null).order("label") : none,
  ]);
  for (const result of [splitRows, fees, transferCandidates, refundCandidates, untrackedOwn]) if (result.error) throw result.error;
  const similar = splitSet.data ? [] : (await similarRows(supabase, ws, selected)).rows;
  const [sharedPeople, personAccounts, sharesForTransaction, paybackReviews] = await Promise.all([
    listSharedExpensePeople(supabase, ws),
    listExpensePersonAccounts(supabase, ws),
    listSharedExpenseShares(supabase, ws, { transactionId: id }),
    listSharedPaybackReviews(supabase, ws, { paymentId: id }),
  ]);
  const paybackReview = dedupePaybackReviews(paybackReviews)[0] ?? null;
  const canChoosePayback = !paybackReview && canLinkTransfer && !splitSet.data && !selected.transfer_id && !selected.refund_of_id
    && !inboundRefunds.data?.length && !inboundTransfer.data?.length && sharedPeople.length > 0 && amount !== 0n;
  const [paybackShares, allocationsForPayment, allocationsForShares] = await Promise.all([
    paybackReview || canChoosePayback ? listPersonLines(supabase, ws) : Promise.resolve([]),
    paybackReview ? Promise.all([listSharedPaybackAllocations(supabase, ws, { paymentId: id }), listLoanRepayments(supabase, ws, { paymentId: id })]).then(links => links.flat()) : Promise.resolve([]),
    sharesForTransaction.length ? listSharedPaybackAllocations(supabase, ws, { shareIds: sharesForTransaction.map(share => share.id) }) : Promise.resolve([]),
  ]);
  const manualChoices = canChoosePayback ? paybackShares.filter(share => settleableMinor(share, { amountMinor: selected.amount_minor, postedOn: selected.posted_on }) > 0n) : [];
  const targetShare = paybackShares.find(share => share.id === paybackShareId && share.currencyCode === selected.currency_code
    && settleableMinor(share, { amountMinor: selected.amount_minor, postedOn: selected.posted_on }) > 0n);

  const categoryNames = Object.fromEntries(categories.map(row => [row.id, row.name]));
  const merchantNames = Object.fromEntries(merchants.map(row => [row.id, row.name]));
  const names = { categories: categoryNames, merchants: merchantNames };
  const open = (other: string) => `/money/transactions?${query}${query ? "&" : ""}transaction=${other}`;
  const versionRows = JSON.stringify([{ id: selected.id, version: selected.version }, ...(counterpart.data ? [{ id: counterpart.data.id, version: counterpart.data.version }] : [])]);
  const hidden = (name: string, value: string | number) => <input type="hidden" name={name} value={value} />;
  const categoryName = selected.category_id ? categoryNames[selected.category_id] ?? "" : "";
  const latestUndoable = history.data?.findIndex(item => !item.undone) ?? -1;
  const ownAccountTransfer = selected.kind === "transfer" && !selected.transfer_id
    ? history.data?.find(item => !item.undone && (item.after as { operation?: string }).operation === "own_account_transfer") : undefined;
  const originals = (sources.data ?? []).flatMap(source => [source.source_transactions].flat().filter(Boolean)) as { import_id: string; row_number: number }[];
  const canSplit = selected.kind === "ordinary" && selected.status === "posted" && !selected.review_reasons?.length && !selected.transfer_id && !selected.refund_of_id && !inboundRefunds.data?.length && !inboundTransfer.data?.length;

  const search = (panel: string) => <form method="get" className="flex gap-2">{hidden("linkPanel", panel)}{[...new URLSearchParams(query)].filter(([key]) => key !== "transaction" && key !== "linkSearch" && key !== "linkPanel").map(([key, value]) => <input key={key} type="hidden" name={key} value={value} />)}{hidden("transaction", selected.id)}<input name="linkSearch" defaultValue={linkSearch} maxLength={200} aria-label="Find the other side by description" placeholder="Search by description" className={`${control} flex-1`} /><button className={outlineButton}>Search</button></form>;

  return <aside aria-label="Transaction details" className="fixed inset-y-0 right-0 z-50 w-full max-w-lg overflow-y-auto border-l border-border bg-card shadow-2xl">
    <FocusOnOpen label={`Details for ${selected.description}`} />
    <div className="sticky top-0 z-10 flex items-center justify-between border-b border-border bg-card px-6 py-3">{close}<span className="text-xs text-muted-foreground">Esc to close · j/k to move</span></div>
    <div className="space-y-6 p-6">
      <header>
        <p className="font-mono text-[11px] text-subtle">{selected.posted_on} · {accountNames[selected.account_id] ?? "Unknown account"} · {statusLabel(selected.status)} · {kindLabel(selected.kind)}</p>
        <h2 className="mt-1.5 font-display text-[28px] font-semibold leading-tight tracking-tight">{selected.description}</h2>
        <p className={`mt-1 font-mono text-[26px] tabular-nums ${amount > 0n ? "text-success" : ""}`}>{money(amount, selected.currency_code)}</p>
        <p className="mt-2 flex flex-wrap gap-3"><AskAbout question="Explain this transaction: is it normal for me, is it recurring, and how does it compare with similar ones?" about={{ kind: "transaction", id: selected.id, label: `${selected.posted_on} · ${selected.description.slice(0, 60)}` }} /></p>
        {(selected.tags?.length || selected.event_name) ? <p className="mt-1 text-sm text-muted-foreground">{selected.tags?.length ? `Tags: ${selected.tags.join(", ")}` : ""}{selected.tags?.length && selected.event_name ? " · " : ""}{selected.event_name ? `Group: ${selected.event_name}` : ""}</p> : null}
      </header>

      {manualSource.data && !manualSource.data.undone_at && selected.version === 0 && !selected.transfer_id && !selected.refund_of_id && <SafeForm action={undoManualTransactionSafely} className="flex flex-wrap items-center gap-3 text-sm">
        {hidden("entryId", manualSource.data.id)}{hidden("entryVersion", manualSource.data.version)}{hidden("version", 0)}
        <span className="text-muted-foreground">Added by hand.</span><button className="min-h-10 rounded-lg border border-input px-3 hover:bg-muted">Undo manual entry</button>
      </SafeForm>}

      {selected.review_reasons?.length ? <div role="alert" className="rounded-lg border border-warning/40 bg-warning-soft p-3 text-sm text-warning">
        <p>Check this before relying on it for spending: {selected.review_reasons.map(reviewReasonLabel).join("; ")}.</p>
        {originals.map(original => <Link key={`${original.import_id}-${original.row_number}`} href={`/import/${original.import_id}/review`} className="mr-3 underline">Review import row {original.row_number}</Link>)}
      </div> : null}

      {selected.status === "pending" && selected.kind === "ordinary" && amount < 0n && <PendingHoldPanel transaction={selected} />}

      {paybackRefreshFailed && <p role="status" className="rounded-lg border border-border bg-muted p-3 text-sm">Saved. Payback suggestions couldn’t refresh.</p>}

      {paybackReview && <section aria-label="Payback question" className="rounded-lg border border-border p-3">
        <PaybackReview key={`${selected.id}:${selected.version}:${targetShare?.id ?? ""}`} review={paybackReview} people={sharedPeople} shares={paybackShares} allocations={allocationsForPayment} locale={workspace.locale} targetShare={targetShare} />
      </section>}
      {canChoosePayback && manualChoices.length > 0 && <details open={targetShare ? true : undefined} className="space-y-2 rounded-lg border border-border p-3">
        <summary className="cursor-pointer text-sm font-medium">Link a payback</summary>
        <PaybackReview manual people={sharedPeople} shares={manualChoices} allocations={[]} locale={workspace.locale} targetShare={targetShare} review={{
          paymentId: id, paymentVersion: selected.version, personId: null,
          candidatePersonIds: [...new Set(manualChoices.map(share => share.personId))], suggestedShareIds: [],
          description: selected.description, postedOn: selected.posted_on, currencyCode: selected.currency_code,
          amountMinor: selected.amount_minor, remainingMinor: absMinor(amount).toString(), status: "pending",
        }} />
      </details>}

      {canSplit && !splitSet.data && <SplitEditor locale={workspace.locale} id={selected.id} version={selected.version} amountMinor={selected.amount_minor} currency={selected.currency_code} categories={categories} query={query} requestId={crypto.randomUUID()} people={sharedPeople} accounts={personAccounts} currentCategoryId={selected.category_id ?? null} />}

      {sharesForTransaction.length > 0 && <PeopleShares shares={sharesForTransaction} allocations={allocationsForShares} amountMinor={amount} currency={selected.currency_code} locale={workspace.locale} openTransaction={open}
        undo={splitSet.data && <SafeForm action={undoTransactionSplitsSafely}>{hidden("setId", splitSet.data.id)}{hidden("id", selected.id)}{hidden("version", selected.version)}{hidden("query", query)}<button className="text-sm text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">Undo split</button></SafeForm>} />}

      <section aria-label="Quick edit"><SafeForm action={quickEditTransactionSafely} className="grid gap-3 sm:grid-cols-2">
        {hidden("id", selected.id)}{hidden("version", selected.version)}{hidden("query", query)}{hidden("requestId", crypto.randomUUID())}
        {hidden("originalCategory", categoryName)}{hidden("originalNote", selected.note ?? "")}{hidden("originalMerchant", selected.merchant_id ?? "")}
        <label className={fieldLabel}>Category<input name="category" list="drawer-categories" defaultValue={categoryName} readOnly={!!splitSet.data} maxLength={100} placeholder="Uncategorized" className={`${control} w-full`} />{splitSet.data && <span>Undo the split to change it.</span>}</label>
        <datalist id="drawer-categories">{categories.map(category => <option key={category.id} value={category.name} />)}</datalist>
        <label className={fieldLabel}>Merchant<select name="merchant" defaultValue={selected.merchant_id ?? ""} className={`${control} w-full`}><option value="">Unknown merchant</option>{merchants.map(merchant => <option key={merchant.id} value={merchant.id}>{merchant.name}</option>)}</select></label>
        <label className={`${fieldLabel} sm:col-span-2`}>Note<textarea name="note" defaultValue={selected.note ?? ""} maxLength={2000} rows={2} className={textarea} /></label>
        <button className={`${primaryButton} justify-self-start`}>Save correction</button>
      </SafeForm></section>

      {similar.length > 0 && <section aria-label="Similar transactions"><SafeForm action={applyCategoryToSimilarSafely} className="flex flex-col gap-2 rounded-xl border border-border p-4 text-sm">
        {hidden("id", selected.id)}{hidden("query", query)}
        <p>{similar.length} more with this description {similar.length === 1 ? "isn’t" : "aren’t"} in {categoryName}.</p>
        <button className={`${outlineButton} self-start`}>Put {similar.length === 1 ? "it" : `all ${similar.length}`} in {categoryName}</button>
        <p className="text-xs text-muted-foreground">Also sets a rule for future imports. Undo in <Link href="/money/organization" className="underline">Organization</Link>.</p>
      </SafeForm></section>}

      {splitSet.data && sharesForTransaction.length === 0 && <section aria-label="Split allocations" className="rounded-xl border border-border p-4">
        <h3 className="text-sm font-medium">Split</h3>
        <ul className="mt-2 divide-y divide-border text-sm">{splitRows.data?.map(row => <li key={row.id} className="flex items-baseline justify-between gap-3 py-2"><span className="min-w-0">{categoryNames[row.category_id ?? ""] ?? "Uncategorized"}{row.note ? <span className="text-muted-foreground"> · {row.note}</span> : null}</span><span className="shrink-0 font-mono tabular-nums">{money(row.amount_minor, selected.currency_code)}</span></li>)}</ul>
        <SafeForm action={undoTransactionSplitsSafely} className="mt-2">{hidden("setId", splitSet.data.id)}{hidden("id", selected.id)}{hidden("version", selected.version)}{hidden("query", query)}<button className={`${ghostButton} -ml-3`}>Undo splits</button></SafeForm>
      </section>}

      <section aria-label="Transfer or refund" className="space-y-3 border-t border-border pt-5">
        <h3 className="text-sm font-medium">Transfer or refund</h3>
        {counterpart.data && <p className="text-sm">Transfer pair: <Link className="underline" href={open(counterpart.data.id)}>{counterpart.data.description} · {counterpart.data.posted_on}</Link></p>}
        {ownAccountTransfer && (ownAccountTransfer.after as { rule?: string }).rule === "exchange" ? <p className="text-sm">Currency exchange within your own money. Moneo keeps this side as the bank booked it, in its own currency{(ownAccountTransfer.after as { exchange_with?: string | null }).exchange_with ? <>; <Link className="underline" href={open(String((ownAccountTransfer.after as { exchange_with: string }).exchange_with))}>the other side</Link> is in another account</> : ""}.</p>
          : ownAccountTransfer && <p className="text-sm">Transfer {amount < 0n ? "to" : "from"} your own account {String((ownAccountTransfer.after as { own_account?: string }).own_account ?? "")}, which Moneo doesn’t track.</p>}
        {refundOriginal.data && <p className="text-sm">Refund of: <Link className="underline" href={open(refundOriginal.data.id)}>{refundOriginal.data.description} · {refundOriginal.data.posted_on}</Link></p>}
        {inboundRefunds.data?.length ? <div className="text-sm"><p className="text-muted-foreground">Refunds of this:</p><ul className="mt-1 space-y-1">{inboundRefunds.data.map(item => <li key={item.id}><Link className="underline" href={open(item.id)}>{item.description} · {item.posted_on}</Link></li>)}</ul></div> : null}
        {inboundTransfer.data?.filter(item => item.id !== counterpart.data?.id).map(item => <p key={item.id} className="text-sm text-muted-foreground">Also linked as a transfer: {item.description} · {item.posted_on}</p>)}
        {splitSet.data ? <p className="text-sm text-muted-foreground">Undo the split to link a transfer or refund.</p> : selected.status !== "posted" ? <p className="text-sm text-muted-foreground">Only posted transactions can be linked.</p> : <>
          {receipt.data ? <div className="space-y-2 rounded-xl border border-border p-4 text-sm">
            <p className="font-medium">Verified {receipt.data.operation === "refund" ? "refund" : "transfer"}</p>
            {fees.data?.length ? <ul className="space-y-1 text-muted-foreground">{fees.data.map(fee => <li key={fee.transaction_id} className="flex justify-between gap-3"><span className="min-w-0">{fee.treatment === "included" ? "Fee inside the amount" : "Fee charged on top"} · {fee.note}</span><span className="shrink-0 font-mono tabular-nums">{money(fee.fee_minor, fee.transaction_id === selected.id ? selected.currency_code : counterpart.data?.currency_code ?? selected.currency_code)}</span></li>)}</ul> : null}
            {receipt.data.fx_evidence ? <details><summary className="cursor-pointer text-muted-foreground">Exchange rate used</summary><pre className="mt-2 whitespace-pre-wrap text-xs">{JSON.stringify(receipt.data.fx_evidence, null, 2)}</pre></details> : null}
            <SafeForm action={undoVerifiedLinkSafely}>{hidden("id", selected.id)}{hidden("linkId", receipt.data.id)}{hidden("query", query)}{hidden("rows", versionRows)}<button className={`${ghostButton} -ml-3`}>Undo verified link</button></SafeForm>
          </div> : <LinkChoices initial={linkPanel ?? (linkSearch ? canLinkTransfer ? "transfer" : "refund" : undefined)} options={[
            ...(canLinkTransfer ? [{ key: "transfer", label: "Link transfer", panel: <>{search("transfer")}<VerifiedLinkEditor locale={workspace.locale} operation="transfer" primary={selected} candidates={(transferCandidates.data ?? []) as LinkPosting[]} rates={rates.data ?? []} categories={categories} query={query} /></> }] : []),
            ...(canLinkRefund ? [{ key: "refund", label: "Link refund", panel: <>{search("refund")}<VerifiedLinkEditor locale={workspace.locale} operation="refund" primary={selected} candidates={(refundCandidates.data ?? []) as LinkPosting[]} rates={rates.data ?? []} categories={categories} query={query} />
              <SafeForm action={markRefundSafely}>{hidden("id", selected.id)}{hidden("version", selected.version)}{hidden("query", query)}<button className={quietLink}>Mark as a refund without a purchase</button></SafeForm></> }] : []),
            ...(untrackedOwn.data?.length ? [{ key: "own", label: "My other account", panel: <SafeForm action={markOwnAccountTransferSafely} className="flex flex-col gap-3">{hidden("id", selected.id)}{hidden("version", selected.version)}{hidden("query", query)}
              <label className={fieldLabel}>{amount < 0n ? "Moved to" : "Moved from"} (not tracked in Moneo)<select name="identifierId" required className={`${control} w-full`}>{untrackedOwn.data.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
              <p className="text-xs text-muted-foreground">It stops counting as income or spending.</p>
              <button className={`${primaryButton} self-start`}>Mark as transfer</button></SafeForm> }] : []),
          ]} />}
          {!receipt.data && (selected.kind !== "ordinary" || selected.transfer_id || selected.refund_of_id) && <SafeForm action={clearLinkSafely}>{hidden("id", selected.id)}{hidden("version", selected.version)}{hidden("query", query)}<button className={quietLink}>Make this a regular transaction again</button></SafeForm>}
        </>}
      </section>

      <section aria-label="Correction history" className="border-t border-border pt-5">
        <h3 className="font-medium">Correction history</h3>
        {history.data?.length ? <ol className="mt-2 space-y-2 text-sm">{history.data.map((event, index) => {
          const changes = describeChanges(event.before, event.after, names);
          return <li key={event.id} className="rounded-lg border border-border p-3">
            <p className="text-xs text-muted-foreground">{operationLabel((event.after as { operation?: unknown })?.operation)} · {new Date(event.created_at).toLocaleString(workspace.locale, { timeZone: workspace.timezone })}{event.undone ? " · Undone" : ""}</p>
            <ul className={`mt-1 ${event.undone ? "text-muted-foreground line-through" : ""}`}>{(changes.length ? changes : ["No visible field changes"]).map(change => <li key={change}>{change}</li>)}</ul>
            {index === latestUndoable && <SafeForm action={undoCorrectionSafely} className="mt-2">{hidden("rows", versionRows)}{hidden("eventId", event.id)}{hidden("transactionId", selected.id)}{hidden("version", selected.version)}{hidden("query", query)}<button className="underline">Undo correction</button></SafeForm>}
          </li>;
        })}</ol> : <p className="mt-2 text-sm text-muted-foreground">No corrections yet.</p>}
      </section>

      <details className="border-t border-border pt-5">
        <summary className="cursor-pointer font-medium">Original source</summary>
        <p className="mt-2 text-xs text-muted-foreground">Exactly as imported or entered. This record never changes.</p>
        <pre aria-label="Original source evidence" className="mt-2 overflow-x-auto whitespace-pre-wrap rounded bg-muted p-3 text-xs">{JSON.stringify(manualSource.data ? { type: "manual", original_record: manualSource.data.original_record, created_at: manualSource.data.created_at } : sources.data ?? [], null, 2)}</pre>
      </details>
    </div>
  </aside>;
}
