import { SafeForm } from "@/components/safe-form";
import { quietAction } from "@/components/ui/page";
import { requireWorkspace } from "@/lib/auth";
import { undoPlanningEventSafely } from "./actions";
import { planningChange, planningTitle } from "./ui";

export async function PlanningHistory({ entityType, destination, open, categories }: { entityType: "assumption" | "spending_plan"; destination: "/plan" | "/plan/spending"; open?: boolean; categories?: Map<string, string> }) {
  const { supabase, workspace } = await requireWorkspace();
  const { data: events, error } = await supabase.from("planning_events")
    .select("id, entity_id, before, after, created_at, undone, undone_at")
    .eq("workspace_id", workspace.id).eq("entity_type", entityType)
    .order("created_at", { ascending: false }).order("id").limit(50);
  if (error) throw error;
  const ids = [...new Set((events ?? []).filter(event => !event.undone).map(event => event.entity_id))];
  const { data: records, error: recordError } = ids.length ? await supabase.from(entityType === "assumption" ? "financial_assumptions" : "spending_plans")
    .select("id, version").eq("workspace_id", workspace.id).in("id", ids) : { data: [], error: null };
  if (recordError) throw recordError;
  const versions = new Map((records ?? []).map(row => [row.id, row.version]));
  if (!events?.length) return null;
  return <details open={open} className="text-sm">
    <summary className="w-fit cursor-pointer text-[13px] text-muted-foreground hover:text-foreground">History</summary>
    <ul className="mt-2 divide-y divide-border">{events.map(event => {
      const after = event.after as Record<string, string | boolean | null> | null;
      const before = event.before as Record<string, string | boolean | null> | null;
      const value = after ?? before;
      const title = planningTitle(value, categories);
      const change = planningChange(before, after, workspace.locale);
      const version = versions.get(event.entity_id);
      return <li key={event.id} className="flex min-h-12 flex-wrap items-center justify-between gap-3 py-2">
        <p>{title} <span className="text-muted-foreground">· {after?.removed_at ? "Removed" : !before ? "Added" : change || "Changed"} · {new Date(event.created_at).toLocaleString(workspace.locale, { timeZone: workspace.timezone, dateStyle: "medium", timeStyle: "short" })}{event.undone ? " · Undone" : ""}</span></p>
        {!event.undone && version !== undefined && <SafeForm action={undoPlanningEventSafely}>
          <input type="hidden" name="eventId" value={event.id} /><input type="hidden" name="version" value={version} /><input type="hidden" name="destination" value={destination} />
          <button aria-label={`Undo ${title} change`} className={quietAction}>Undo</button>
        </SafeForm>}
      </li>;
    })}</ul>
  </details>;
}
