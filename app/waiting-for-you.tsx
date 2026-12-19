import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { openStandaloneProposals, type OpenProposal } from "@/lib/ai/open-proposals";
import { syncRecurringProposals } from "@/lib/ai/recurring-proposals";
import { loadHomeReview, type HomeReview } from "@/lib/ai/home-review";
import { RefreshPage } from "./refresh-page";
import { WaitingForYouList } from "./waiting-for-you-list";

const waitingCardsCouldNotBeLoaded = () => null;

type Workspace = { id: string; timezone: string; locale: string };

export const loadWaitingForYou = cache((supabase: SupabaseClient, workspace: Workspace) => openStandaloneProposals(supabase, workspace.id).catch(waitingCardsCouldNotBeLoaded));
export const loadReview = cache((supabase: SupabaseClient, workspace: Workspace): Promise<HomeReview | null> => loadHomeReview(supabase, workspace.id).catch(waitingCardsCouldNotBeLoaded));
export const detectRecurring = cache((supabase: SupabaseClient, workspace: Workspace) => syncRecurringProposals({ supabase, workspace }).catch(() => false));

export function WaitingForYou({ proposals, review, locale }: { proposals: OpenProposal[] | null; review?: HomeReview | null; locale?: string }) {
  const proposalsFailed = proposals === null;
  const reviewFailed = review === null;
  const openProposals = proposals ?? [];
  const openReview = review ?? { uncategorized: 0, findings: [] };
  const hasItems = openProposals.length > 0 || openReview.uncategorized > 0 || openReview.findings.length > 0;
  if (!hasItems && !proposalsFailed && !reviewFailed) return null;
  return <>
    {(proposalsFailed || reviewFailed) && <p role="alert" className="text-sm text-danger">
      {proposalsFailed && reviewFailed ? "Could not check what is waiting for you. Reload to try again."
        : proposalsFailed ? "Could not load waiting cards. Reload to try again."
        : "Could not check uncategorized transactions or findings. Reload to try again."}
    </p>}
    {hasItems && <WaitingForYouList proposals={openProposals} review={openReview} locale={locale} />}
  </>;
}

export async function RecurringDetection({ supabase, workspace }: { supabase: SupabaseClient; workspace: Workspace }) {
  return await detectRecurring(supabase, workspace) ? <RefreshPage /> : null;
}
