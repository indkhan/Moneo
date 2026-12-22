import { cache } from "react";
import { loadHomeReview } from "@/lib/ai/home-review";
import { STANDALONE_KINDS } from "@/lib/ai/open-proposals";
import { loadAttention } from "@/lib/attention";
import type { Db } from "@/lib/database";
import { listSharedPaybackReviews } from "@/lib/finance/shared-expenses";

export const loadInboxCount = cache(async (db: Db, workspaceId: string) => {
  const counting = { count: "exact", head: true } as const;
  const [review, questions, cards, paybacks, attention] = await Promise.all([
    loadHomeReview(db, workspaceId),
    db.from("organization_reviews").select("id", counting).eq("workspace_id", workspaceId).eq("status", "pending"),
    db.from("agent_proposals").select("id", counting).eq("workspace_id", workspaceId).is("run_id", null).in("kind", STANDALONE_KINDS).in("status", ["proposed", "failed"]),
    listSharedPaybackReviews(db, workspaceId, { openOnly: true }),
    loadAttention(db, workspaceId),
  ]);
  return Number(review.uncategorized > 0) + review.findings.length + (questions.count ?? 0) + (cards.count ?? 0) + paybacks.length + attention.length;
});
