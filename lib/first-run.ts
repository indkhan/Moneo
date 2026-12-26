import type { SupabaseClient } from "@supabase/supabase-js";
import { cache } from "react";

export type FirstRunState = { ai: boolean; aiSkipped: boolean; money: boolean };
type AiStep = "on" | "skipped" | "todo";
export type FirstRun = { show: boolean; ai: AiStep; money: boolean; canCustomize: boolean };

export function firstRun({ ai, aiSkipped, money }: FirstRunState): FirstRun {
  const aiStep: AiStep = ai ? "on" : aiSkipped ? "skipped" : "todo";
  return { show: aiStep === "todo" || !money, ai: aiStep, money, canCustomize: money };
}

const anyRow = async (query: PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>) => {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data?.length ?? 0) > 0;
};

export const loadFirstRun = cache(async (
  db: SupabaseClient,
  workspaceId: string,
  ai: Promise<boolean>,
  known?: { money?: boolean; aiSkipped?: boolean },
) => {
  const [money, aiSkipped, aiOn] = await Promise.all([
    known?.money ? Promise.resolve(true) : Promise.all([
      anyRow(db.from("accounts").select("id").eq("workspace_id", workspaceId).is("archived_at", null).limit(1)),
      anyRow(db.from("wealth_items").select("id").eq("workspace_id", workspaceId).is("removed_at", null).limit(1)),
      anyRow(db.from("transactions").select("id").eq("workspace_id", workspaceId).limit(1)),
    ]).then(([accounts, wealth, transactions]) => accounts || wealth || transactions),
    known?.aiSkipped !== undefined ? Promise.resolve(known.aiSkipped) : db.from("workspace_settings").select("ai_setup_skipped_at").eq("workspace_id", workspaceId).maybeSingle().then(skipped => {
      if (skipped.error) throw new Error(skipped.error.message);
      return Boolean(skipped.data?.ai_setup_skipped_at);
    }),
    ai,
  ]);
  return firstRun({ ai: aiOn, aiSkipped, money });
});
