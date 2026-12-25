import type { SupabaseClient } from "@supabase/supabase-js";

type Connection = { name: string; status: string; last_error: string | null; historyMissing?: boolean; accountsMissing?: boolean; neverSynced?: boolean };

export const LINK_ACCOUNTS = "Link your accounts to your application in Enable Banking, then sign in again.";

export const AGENTIC_INVESTING = "Check that Agentic Investing is on in Scalable under Profile → Security";

export const SCALABLE_RESULTS: Record<string, string> = {
  connected: "Connected.",
  error: `Scalable didn’t connect. ${AGENTIC_INVESTING}, then try again.`,
  invalid: "That sign-in expired. Try again.",
};

export function syncProblems(connections: Connection[]) {
  const active = new Set(connections.filter(row => row.status === "active").map(row => row.name));
  return [...new Set(connections.flatMap(({ name, status, last_error, historyMissing, accountsMissing, neverSynced }) => {
    if (status !== "active") return active.has(name) ? [] : [`${name} needs reconnecting, so its numbers may be old.`];
    if (accountsMissing) return [`${name} sent no accounts. ${LINK_ACCOUNTS}`];
    if (last_error && neverSynced) return [`${name} has not shared your portfolio yet. ${AGENTIC_INVESTING}, then sync again.`];
    if (last_error && historyMissing) return [`${name} hasn't sent its transaction history yet, so its numbers are incomplete. Moneo tries again by itself.`];
    return last_error ? [`${name} could not sync, so its numbers may be old. Moneo tries again by itself.`] : [];
  }))];
}

export async function loadSyncProblems(db: SupabaseClient, workspaceId: string) {
  const live = ["active", "expired", "error"];
  const [banks, scalable] = await Promise.all([
    db.from("bank_connections").select("aspsp_name, status, last_error, accounts:bank_connection_accounts(last_booked_on, last_error)").eq("workspace_id", workspaceId).in("status", live),
    db.from("scalable_connections").select("status, last_error, last_synced_at").eq("workspace_id", workspaceId).in("status", live),
  ]);
  return syncProblems([...(banks.data ?? []).map(({ aspsp_name, accounts, ...row }) =>
    ({ ...row, name: aspsp_name, accountsMissing: !accounts.length, historyMissing: accounts.some(account => account.last_error && !account.last_booked_on) })), ...(scalable.data ?? []).map(({ last_synced_at, ...row }) => ({ ...row, name: "Scalable", neverSynced: !last_synced_at }))]);
}
