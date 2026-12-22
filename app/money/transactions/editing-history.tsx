import { requireWorkspace } from "@/lib/auth";
import { SafeForm } from "@/components/safe-form";
import { restoreManualTransactionSafely, undoTransactionBatchSafely } from "./actions";
import { describePatch } from "./labels";
import { ghostButton, outlineButton } from "@/components/form-styles";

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
