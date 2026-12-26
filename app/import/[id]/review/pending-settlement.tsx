import { requireWorkspace } from "@/lib/auth";
import { PendingHoldEditor, type PendingPosting } from "@/app/money/shared-expenses/payback-review";
import { loadPendingResolutions, releasedPendingMinor } from "@/lib/finance/balances";
import { SafeForm } from "@/components/app-shell";
import { primaryButton } from "@/components/form-styles";
import { resolveRepeatsSafely } from "./repeats-action";

export async function PendingSettlement({ importId, sourceId, externalId, accountId, currency }: {
  importId: string; sourceId: string; externalId: string; accountId: string; currency: string;
}) {
  const { supabase, workspace } = await requireWorkspace();
  const pending = await supabase.from("transactions")
    .select("id, version, description, posted_on, amount_minor::text, transaction_sources!inner(source_transactions!inner(external_id, import_id))")
    .eq("workspace_id", workspace.id).eq("account_id", accountId).eq("currency_code", currency).eq("status", "pending")
    .eq("kind", "ordinary").lt("amount_minor", 0).eq("transaction_sources.source_transactions.external_id", externalId)
    .neq("transaction_sources.source_transactions.import_id", importId).order("id").limit(101);
  if (pending.error) return <p role="alert" className="text-danger">Could not check pending payments. Reload before adding this.</p>;
  if (pending.data.length > 100) return <p className="text-warning">Over 100 pending payments match. Settle them in Transactions first.</p>;
  let released: bigint[];
  try { released = await Promise.all(pending.data.map(async row => releasedPendingMinor(await loadPendingResolutions(supabase, workspace.id, row.id)))); }
  catch { return <p role="alert" className="text-danger">Could not check pending payments. Reload before adding this.</p>; }
  const choices = pending.data.flatMap((row, index) => released[index] >= -BigInt(row.amount_minor) ? [] : [
    <PendingHoldEditor key={`${row.id}:${released[index]}`} pending={row as PendingPosting} currency={currency}
      releasedMinor={released[index].toString()} importId={importId} sourceId={sourceId} />]);
  return choices.length ? <div className="grid gap-3"><p className="text-muted-foreground">Does it settle one of these pending payments?</p>{choices}</div> : null;
}

export function ResolveRepeats({ count }: { count: number }) {
  return <SafeForm action={resolveRepeatsSafely} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-muted/60 px-5 py-4 text-sm">
    <p><span className="font-medium">{count} {count === 1 ? "row is a repeat" : "rows are repeats"}</span> <span className="text-muted-foreground">of what you already have</span></p>
    <button className={primaryButton}>Leave {count === 1 ? "it" : "them"} out</button>
  </SafeForm>;
}
