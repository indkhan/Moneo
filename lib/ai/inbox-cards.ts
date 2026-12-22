import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadHomeReview, type HomeReview } from "@/lib/ai/home-review";
import { openStandaloneProposals } from "@/lib/ai/open-proposals";

const shownAsUnavailable = () => null;

export const loadWaitingCards = cache((db: SupabaseClient, workspaceId: string) => openStandaloneProposals(db, workspaceId).catch(shownAsUnavailable));
export const loadReview = cache((db: SupabaseClient, workspaceId: string): Promise<HomeReview | null> => loadHomeReview(db, workspaceId).catch(shownAsUnavailable));
