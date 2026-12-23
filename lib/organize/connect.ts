import type { Db } from "@/lib/database";
import { linkOwnTransfers } from "@/lib/finance/own-transfers";
import { logError } from "@/lib/log";
import { loadWorkspaceSettings } from "@/lib/settings";
import { readMeanings } from "./meanings";
import { resolveNewIdentities } from "./resolve";
import { refreshPaybacksForOpenPeople, refreshSharedPaybackReviews } from "./shared-payback-review";

export async function connectPayments(db: Db, workspaceId: string, importId?: string) {
  const parts: [string, () => Promise<unknown>][] = [
    ["Payees were not recognised", () => resolveNewIdentities(db, workspaceId)],
    ["Own-account transfers were not linked", async () => { const { locale, timezone } = await loadWorkspaceSettings(db, workspaceId); return linkOwnTransfers(db, workspaceId, { locale, timezone, now: new Date() }); }],
    ["Incoming money was not read", () => readMeanings(db, workspaceId)],
    ["Paybacks were not looked for", () => importId ? refreshSharedPaybackReviews(db, workspaceId, { importId }) : refreshPaybacksForOpenPeople(db, workspaceId)],
  ];
  for (const [problem, part] of parts) try { await part(); } catch (error) { logError("import", problem.toLowerCase().replaceAll(" ", "_"), problem, error); }
}
