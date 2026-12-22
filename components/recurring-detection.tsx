import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { RefreshPage } from "@/components/refresh-page";
import { syncRecurringProposals } from "@/lib/ai/recurring-proposals";

type Workspace = { id: string; timezone: string; locale: string };
const nothingNewWhenDetectionFails = () => false;
const detectRecurring = cache((supabase: SupabaseClient, workspace: Workspace) => syncRecurringProposals({ supabase, workspace }).catch(nothingNewWhenDetectionFails));

export async function RecurringDetection({ supabase, workspace }: { supabase: SupabaseClient; workspace: Workspace }) {
  return await detectRecurring(supabase, workspace) ? <RefreshPage /> : null;
}
