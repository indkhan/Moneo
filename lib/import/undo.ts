import type { WorkspaceContext } from "@/lib/auth";
import { hasDatabase } from "@/lib/env";
import { jsonObject } from "@/lib/database";
import { serviceDb } from "@/lib/service-db";

export async function undoImport({ supabase, workspace }: WorkspaceContext, importId: string, expected: { transactions: number; balances: number }) {
  const { data, error } = await supabase.rpc("undo_import", { p_import_id: importId, p_expected_transactions: expected.transactions, p_expected_balances: expected.balances });
  if (error) throw new Error(error.message);
  if (!hasDatabase()) return data;
  const imported = await supabase.from("imports").select("route_accounts").eq("id", importId).eq("workspace_id", workspace.id).maybeSingle();
  const accountIds = Object.values(jsonObject.safeParse(imported.data?.route_accounts).data ?? {}).map(String);
  if (accountIds.length) await serviceDb().from("bank_connection_accounts").update({ last_booked_on: null }).eq("workspace_id", workspace.id).in("account_id", accountIds);
  return data;
}
