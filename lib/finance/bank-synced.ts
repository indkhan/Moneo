import type { Db } from "@/lib/database";

export async function syncedAccounts(db: Db, workspaceId: string) {
  const { data, error } = await db.from("bank_connection_accounts").select("account_id, bank_connections!inner(status)").eq("workspace_id", workspaceId).not("account_id", "is", null).neq("bank_connections.status", "revoked");
  if (error) throw new Error(error.message);
  const ids = new Set((data ?? []).map(row => row.account_id));
  return (accountId: string) => ids.has(accountId);
}
