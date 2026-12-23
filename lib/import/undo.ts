import type { WorkspaceContext } from "@/lib/auth";
import { hasServiceRoleKey } from "@/lib/env";
import { jsonObject } from "@/lib/database";
import { serviceDb } from "@/lib/service-db";

export async function undoImport({ supabase, workspace }: WorkspaceContext, importId: string, expected: { transactions: number; balances: number }) {
  const { data, error } = await supabase.rpc("undo_import", { p_import_id: importId, p_expected_transactions: expected.transactions, p_expected_balances: expected.balances });
  if (error) throw new Error(error.message);
  if (!hasServiceRoleKey()) return data;
  const imported = await supabase.from("imports").select("mapping").eq("id", importId).eq("workspace_id", workspace.id).maybeSingle();
  const accountName = jsonObject.safeParse(imported.data?.mapping).data?.accountName;
  if (typeof accountName === "string") await serviceDb().from("bank_connection_accounts").update({ last_booked_on: null }).eq("workspace_id", workspace.id).eq("account_name", accountName);
  return data;
}
