import { cache } from "react";
import { loadHomeReview } from "@/lib/ai/home-review";
import { WAITING_CARDS } from "@/lib/ai/open-proposals";
import { loadAttention } from "@/lib/attention";
import type { Db } from "@/lib/database";
import { listSharedPaybackReviews } from "@/lib/finance/shared-expenses";

export const loadOpenPaybacks = cache((db: Db, workspaceId: string) => listSharedPaybackReviews(db, workspaceId, { openOnly: true }));

export const loadInboxCount = cache(async (db: Db, workspaceId: string) => {
  const counting = { count: "exact", head: true } as const;
  const [review, prepared, cards, paybacks, attention, unsure, asking] = await Promise.all([
    loadHomeReview(db, workspaceId),
    db.from("organization_reviews").select("id", counting).eq("workspace_id", workspaceId).eq("status", "pending"),
    db.from("agent_proposals").select("id", counting).eq("workspace_id", workspaceId).is("run_id", null).or(WAITING_CARDS).in("status", ["proposed", "failed"]),
    loadOpenPaybacks(db, workspaceId),
    loadAttention(db, workspaceId),
    db.from("transactions").select("id, identity_id").eq("workspace_id", workspaceId).eq("status", "posted").eq("kind", "ordinary").eq("meaning", "unsure").limit(1000),
    db.from("bank_connection_accounts").select("provider_account_uid, bank_connections!inner(status)", counting).eq("workspace_id", workspaceId).is("account_id", null).not("asks_account_id", "is", null).neq("bank_connections.status", "revoked"),
  ]);
  return Number(review.uncategorized > 0) + review.findings.length + (prepared.count ?? 0) + new Set((unsure.data ?? []).map(row => row.identity_id ?? row.id)).size + (asking.count ?? 0) + (cards.count ?? 0) + paybacks.length + attention.length;
});
