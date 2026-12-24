import { SafeForm } from "@/components/safe-form";
import { quietAction } from "@/components/ui/page";
import { requireWorkspace } from "@/lib/auth";
import { displayFormat } from "@/lib/display-format";
import type { SafeState } from "@/lib/safe-action";
import { undoGoalPlanSafely, undoPlanningEventSafely, undoReservationSafely } from "./actions";
import type { Goal } from "./goals/goal-form";
import { undoScenarioRecordSafely } from "./scenario-actions";
import { planningChange, planningTitle } from "./ui";

type Undo = (state: SafeState, form: FormData) => Promise<SafeState>;
export type HistoryEvent = { id: string; title: string; detail?: string; at: string; state?: string; version?: number; undo?: Undo };

export async function HistoryList({ events, undo, open, destination }: { events: HistoryEvent[]; undo?: Undo; open?: boolean; destination?: string }) {
  if (!events.length) return null;
  const { workspace } = await requireWorkspace(), { dateTime } = displayFormat(workspace.locale, workspace.timezone);
  return <details open={open} className="text-sm">
    <summary className="w-fit cursor-pointer text-[13px] text-muted-foreground hover:text-foreground">History</summary>
    <ul className="mt-2 divide-y divide-border">{events.map(event => { const action = event.undo ?? undo; return <li key={event.id} className="flex min-h-12 flex-wrap items-center justify-between gap-3 py-2">
      <p>{event.title} <span className="text-muted-foreground">· {[event.detail, dateTime(event.at), event.state].filter(Boolean).join(" · ")}</span></p>
      {action && event.version !== undefined && <SafeForm action={action}><input type="hidden" name="eventId" value={event.id} /><input type="hidden" name="version" value={event.version} />{destination && <input type="hidden" name="destination" value={destination} />}
        <button aria-label={`Undo ${event.title} change`} className={quietAction}>Undo</button></SafeForm>}
    </li>; })}</ul>
  </details>;
}

export async function PlanningHistory({ entityType, destination, open, categories }: { entityType: "assumption" | "spending_plan"; destination: "/money/recurring" | "/plan/spending"; open?: boolean; categories?: Map<string, string> }) {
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
  return <HistoryList undo={undoPlanningEventSafely} open={open} destination={destination} events={(events ?? []).map(event => {
    const after = event.after as Record<string, string | boolean | null> | null, before = event.before as Record<string, string | boolean | null> | null;
    return { id: event.id, title: planningTitle(after ?? before, categories), detail: after?.removed_at ? "Removed" : !before ? "Added" : planningChange(before, after, workspace.locale) || "Changed", at: event.created_at,
      state: event.undone ? "Undone" : undefined, version: event.undone ? undefined : versions.get(event.entity_id) };
  })} />;
}

export async function ScenarioHistory() {
  const { supabase, workspace } = await requireWorkspace();
  const history = await supabase.from("scenario_events").select("id, entity_type, entity_id, before, after, undone, created_at").eq("workspace_id", workspace.id).order("created_at", { ascending: false }).limit(50);
  if (history.error) throw history.error;
  const ids = (type: string) => [...new Set(history.data.filter(event => !event.undone && event.entity_type === type).map(event => event.entity_id))];
  const scenarioIds = ids("scenario"), overrideIds = ids("override");
  const [scenarios, overrides] = await Promise.all([
    scenarioIds.length ? supabase.from("scenarios").select("id, version").eq("workspace_id", workspace.id).in("id", scenarioIds) : { data: [], error: null },
    overrideIds.length ? supabase.from("scenario_overrides").select("id, version").eq("workspace_id", workspace.id).in("id", overrideIds) : { data: [], error: null },
  ]);
  for (const error of [scenarios.error, overrides.error]) if (error) throw error;
  const versions = new Map([...(scenarios.data ?? []), ...(overrides.data ?? [])].map(record => [record.id, record.version])), { money } = displayFormat(workspace.locale);
  return <HistoryList undo={undoScenarioRecordSafely} events={history.data.map(event => {
    const after = event.after as { name: string; amount_delta_minor?: string; currency_code?: string; removed_at: string | null };
    return { id: event.id, title: after.name, detail: [after.amount_delta_minor && after.currency_code && money(after.amount_delta_minor, after.currency_code), after.removed_at ? "Removed" : event.before ? "Changed" : "Added"].filter(Boolean).join(" · "),
      at: event.created_at, state: event.undone ? "Undone" : undefined, version: event.undone ? undefined : versions.get(event.entity_id) };
  })} />;
}

export async function GoalHistory({ goals, allocations }: { goals: Pick<Goal, "id" | "name" | "version" | "currency_code">[]; allocations: { id: string; version: number }[] }) {
  const { supabase, workspace } = await requireWorkspace();
  const [changes, reservations] = await Promise.all([
    supabase.from("goal_events").select("id, goal_id, before, after, created_at, undone").eq("workspace_id", workspace.id).order("created_at", { ascending: false }).limit(50),
    supabase.from("goal_reservation_events").select("id, allocation_id, before, after, undo_of, undone_at, created_at").eq("workspace_id", workspace.id).order("created_at", { ascending: false }).limit(50),
  ]);
  if (changes.error) throw changes.error;
  if (reservations.error) throw reservations.error;
  const goalVersions = new Map(goals.map(goal => [goal.id, goal])), allocationVersions = new Map(allocations.map(item => [item.id, item.version])), { money } = displayFormat(workspace.locale);
  const events: HistoryEvent[] = [...changes.data.map(event => {
    const after = event.after as Goal;
    return { id: event.id, title: after.name, detail: `${event.before ? "Changed" : "Added"} · ${money(after.target_minor, after.currency_code)}`, at: event.created_at, state: event.undone ? "Undone" : undefined, version: event.undone ? undefined : goalVersions.get(event.goal_id)?.version, undo: undoGoalPlanSafely };
  }), ...reservations.data.flatMap(event => {
    const after = event.after as { amount_minor: string; goal_id: string }, before = event.before as { amount_minor: string }, goal = goalVersions.get(after.goal_id);
    return goal ? [{ id: event.id, title: goal.name, detail: `Set aside ${money(before.amount_minor, goal.currency_code)} → ${money(after.amount_minor, goal.currency_code)}`, at: event.created_at, state: event.undo_of ? "Restored" : event.undone_at ? "Undone" : undefined,
      version: event.undo_of || event.undone_at ? undefined : allocationVersions.get(event.allocation_id), undo: undoReservationSafely }] : [];
  })];
  return <HistoryList events={events.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 50)} />;
}
