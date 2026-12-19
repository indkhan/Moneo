import { SafeForm } from "@/components/safe-form";
import { scheduleCadences } from "@/lib/finance/cadences";
import { requireWorkspace } from "@/lib/auth";
import { formatInputAmount, formatMoney } from "@/lib/finance/format";
import { removeScenarioRecordSafely, undoScenarioRecordSafely, updateScenarioSafely, updateScenarioEventSafely } from "./scenario-actions";
import { cadenceLabels } from "./ui";
import { amountControl, control, fieldLabel, outlineButton, primaryButton, quietLink, textarea } from "@/components/form-styles";

type Scenario = { id: string; name: string; description: string | null; version: number };
function Metadata({ id, version }: { id: string; version: number }) {
  return <><input type="hidden" name="recordId" value={id} /><input type="hidden" name="version" value={version} /><input type="hidden" name="requestId" value={crypto.randomUUID()} /></>;
}
export async function ScenarioEditor({ scenario }: { scenario: Scenario }) {
  const { supabase, workspace } = await requireWorkspace();
  const { data: events, error } = await supabase.from("scenario_overrides").select("id, name, amount_delta_minor::text, currency_code, cadence, starts_on, ends_on, version").eq("workspace_id", workspace.id).eq("scenario_id", scenario.id).is("removed_at", null).order("starts_on").order("id");
  if (error) throw error;
  return <div key={`${scenario.id}:${scenario.version}`} className="space-y-4"><details><summary className={`${quietLink} cursor-pointer`}>Edit {scenario.name}</summary><SafeForm action={updateScenarioSafely} className="mt-3 grid gap-3 sm:grid-cols-2"><Metadata id={scenario.id} version={scenario.version} /><label className={fieldLabel}>Scenario name<input name="name" defaultValue={scenario.name} required maxLength={120} className={control} /></label><label className={fieldLabel}>Description<textarea name="description" defaultValue={scenario.description ?? ""} maxLength={1000} rows={1} className={textarea} /></label><button className={`${primaryButton} justify-self-start`}>Save scenario</button></SafeForm><SafeForm action={removeScenarioRecordSafely} className="mt-2"><Metadata id={scenario.id} version={scenario.version} /><input type="hidden" name="entityType" value="scenario" /><button className={quietLink}>Remove scenario</button></SafeForm></details>
    <ul className="divide-y divide-border rounded-xl border border-border empty:hidden">{(events ?? []).map(event => <li key={`${event.id}:${event.version}`} className="p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2"><p className="text-sm font-medium">{event.name}</p><p className="font-mono text-sm tabular-nums">{formatMoney(event.amount_delta_minor, event.currency_code, workspace.locale)}</p></div>
      <p className="text-xs text-muted-foreground">{cadenceLabels[event.cadence as keyof typeof cadenceLabels] ?? event.cadence} from {event.starts_on}{event.ends_on ? ` until ${event.ends_on}` : ""}</p>
      <details className="mt-2"><summary className={`${quietLink} cursor-pointer`}>Edit scenario event</summary><SafeForm action={updateScenarioEventSafely} className="mt-3 grid gap-3 sm:grid-cols-2"><Metadata id={event.id} version={event.version} /><label className={fieldLabel}>Event name<input name="name" required maxLength={120} defaultValue={event.name} className={control} /></label><label className={fieldLabel}>Change ({event.currency_code}), minus is money out<input name="amount" required defaultValue={formatInputAmount(event.amount_delta_minor, event.currency_code)} className={amountControl} /></label><label className={fieldLabel}>Cadence<select name="cadence" defaultValue={event.cadence} className={control}>{scheduleCadences.map(value => <option key={value} value={value}>{cadenceLabels[value]}</option>)}</select></label><label className={fieldLabel}>Starts<input type="date" name="startsOn" required defaultValue={event.starts_on} className={control} /></label><label className={fieldLabel}>Ends<input type="date" name="endsOn" defaultValue={event.ends_on ?? ""} className={control} /></label><button className={`${primaryButton} self-end justify-self-start`}>Save scenario event</button></SafeForm></details>
      <SafeForm action={removeScenarioRecordSafely} className="mt-2"><Metadata id={event.id} version={event.version} /><input type="hidden" name="entityType" value="override" /><button className={quietLink}>Remove scenario event</button></SafeForm></li>)}</ul>{!events?.length && <p className="text-sm text-muted-foreground">No changes yet.</p>}
  </div>;
}
export async function ScenarioHistory() {
  const { supabase, workspace } = await requireWorkspace();
  const history = await supabase.from("scenario_events").select("id, entity_type, entity_id, before, after, undone, created_at").eq("workspace_id", workspace.id).order("created_at", { ascending: false }).limit(50);
  if (history.error) throw history.error;
  const ids = (type: string) => [...new Set((history.data ?? []).filter(event => !event.undone && event.entity_type === type).map(event => event.entity_id))];
  const scenarioIds = ids("scenario"), overrideIds = ids("override");
  const [scenarios, overrides] = await Promise.all([
    scenarioIds.length ? supabase.from("scenarios").select("id, version").eq("workspace_id", workspace.id).in("id", scenarioIds) : { data: [], error: null },
    overrideIds.length ? supabase.from("scenario_overrides").select("id, version").eq("workspace_id", workspace.id).in("id", overrideIds) : { data: [], error: null },
  ]);
  for (const error of [scenarios.error, overrides.error]) if (error) throw error;
  const versions = new Map([...(scenarios.data ?? []), ...(overrides.data ?? [])].map(record => [record.id, record.version]));
  return <details className="rounded-xl border border-border bg-card p-5"><summary className="cursor-pointer font-semibold">Scenario history and undo</summary><p className="mt-2 text-sm text-muted-foreground">Latest 50 changes. Undo the newest first. Your real transactions are never affected.</p><ul className="mt-4 space-y-3">{(history.data ?? []).map(event => { const after = event.after as { name: string; amount_delta_minor?: string; currency_code?: string; removed_at: string | null }; return <li key={event.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3 text-sm"><div><p>{after.name}{after.amount_delta_minor && after.currency_code ? ` · ${formatMoney(after.amount_delta_minor, after.currency_code, workspace.locale)}` : ""}</p><p className="text-sm text-muted-foreground">{new Date(event.created_at).toLocaleString(workspace.locale, { timeZone: workspace.timezone })} · {event.undone ? "Undone" : after.removed_at ? "Removed" : event.before ? "Changed" : "Created"}</p></div>{!event.undone && <SafeForm action={undoScenarioRecordSafely}><input type="hidden" name="eventId" value={event.id} /><input type="hidden" name="version" value={versions.get(event.entity_id)} /><button className={outlineButton}>Undo scenario change</button></SafeForm>}</li>; })}</ul></details>;
}
