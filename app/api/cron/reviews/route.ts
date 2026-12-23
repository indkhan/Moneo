import { cronRoute } from "@/lib/cron";
import { serviceDb } from "@/lib/service-db";
import { recoverFinancialReviews } from "@/lib/finance/start-review";
import { hasDatabase } from "@/lib/env";

export const maxDuration = 60;

export const GET = cronRoute(async () => {
  if (!hasDatabase()) return Response.json({ error: "Review recovery unavailable" }, { status: 503 });
  const db = serviceDb();
  try {
    const result = await recoverFinancialReviews(db);
    return Response.json(result, { status: result.errors ? 503 : 200 });
  } catch { return Response.json({ error: "Review recovery unavailable" }, { status: 503 }); }
});
