import { cache } from "react";
import type { Db } from "@/lib/database";
import { loadHomeReview } from "@/lib/ai/home-review";
import { STANDALONE_KINDS } from "@/lib/ai/open-proposals";
import { listSharedPaybackReviews } from "@/lib/finance/shared-expenses";

export const UNFINISHED_IMPORTS = "and(status.eq.failed,attention_dismissed_at.is.null),and(status.eq.completed,review_rows.gt.0),and(status.eq.completed,classification_review_rows.gt.0)";

export const loadInboxCount = cache(async (db: Db, workspaceId: string) => {
  const counting = { count: "exact", head: true } as const;
  const [review, questions, imports, jobs, cards, paybacks] = await Promise.all([
    loadHomeReview(db, workspaceId),
    db.from("organization_reviews").select("id", counting).eq("workspace_id", workspaceId).eq("status", "pending"),
    db.from("imports").select("id", counting).eq("workspace_id", workspaceId).neq("status", "undone").or(UNFINISHED_IMPORTS),
    db.from("background_jobs").select("id", counting).eq("workspace_id", workspaceId).eq("kind", "financial_review").eq("status", "failed").is("attention_dismissed_at", null),
    db.from("agent_proposals").select("id", counting).eq("workspace_id", workspaceId).is("run_id", null).in("kind", STANDALONE_KINDS).in("status", ["proposed", "failed"]),
    listSharedPaybackReviews(db, workspaceId, { openOnly: true }),
  ]);
  const grouped = Number(review.uncategorized > 0) + review.findings.length + Number((questions.count ?? 0) > 0);
  return grouped + paybacks.length + [imports, jobs, cards].reduce((sum, result) => sum + (result.count ?? 0), 0);
});
