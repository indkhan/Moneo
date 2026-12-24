import type { SupabaseClient } from "@supabase/supabase-js";
import { Section } from "@/components/ui/page";
import { RecurringCards } from "./cards";
import { openRecurringProposals, syncRecurringProposals } from "@/lib/ai/recurring-proposals";

export async function RecurringReview({ supabase, workspace, prices = false }: { supabase: SupabaseClient; workspace: { id: string; timezone: string; locale: string }; prices?: boolean }) {
  const proposals: Awaited<ReturnType<typeof openRecurringProposals>> | null = await syncRecurringProposals({ supabase, workspace })
    .then(() => openRecurringProposals(supabase, workspace.id, prices ? ["recurring_price:"] : undefined)).catch(() => null);
  if (!proposals) return <p role="status" className="mb-8 text-sm text-warning">Price changes could not be checked. <a className="underline" href="/money/recurring">Try again</a></p>;
  if (!proposals.length) return null;
  return <div data-flat className="mb-10"><Section title="Price changed"><RecurringCards cards={proposals} /></Section></div>;
}
