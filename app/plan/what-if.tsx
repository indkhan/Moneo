import { Plus } from "lucide-react";
import Link from "next/link";
import { chip, control, fieldLabel, ghostButton, primaryButton, textarea } from "@/components/form-styles";
import { SafeForm } from "@/components/safe-form";
import { CategoryTile } from "@/components/ui/category";
import { DirectionToggle } from "@/components/ui/direction";
import { Drawer } from "@/components/ui/drawer";
import { Empty, listRow, quietAction, Section } from "@/components/ui/page";
import { requireWorkspace } from "@/lib/auth";
import { displayFormat } from "@/lib/display-format";
import { scheduleCadences } from "@/lib/finance/cadences";
import { formatInputAmount } from "@/lib/finance/format";
import { addScenarioEventSafely, createScenarioSafely } from "./actions";
import { removeScenarioRecordSafely, updateScenarioEventSafely, updateScenarioSafely } from "./scenario-actions";
import { cadenceLabels } from "@/lib/finance/cadences";

export type Scenario = { id: string; name: string; description: string | null; version: number };
type Account = { id: string; name: string; currency_code: string };

function Identity({ id, version }: { id: string; version: number }) {
  return <><input type="hidden" name="recordId" value={id} /><input type="hidden" name="version" value={version} /><input type="hidden" name="requestId" value={crypto.randomUUID()} /></>;
}
const Cadence = ({ value }: { value: string }) => <label className={fieldLabel}>How often<select name="cadence" defaultValue={value} className={control}>{scheduleCadences.map(item => <option key={item} value={item}>{cadenceLabels[item]}</option>)}</select></label>;

export function ScenarioTabs({ scenarios, selected, href }: { scenarios: Scenario[]; selected?: Scenario; href: (id?: string) => string }) {
  return <nav aria-label="What if" id="what-if" className="mb-8 flex flex-wrap items-center gap-1.5">
    {scenarios.length > 0 && <Link href={href()} scroll={false} aria-current={selected ? undefined : "page"} className={chip(!selected)}>As planned</Link>}
    {scenarios.map(item => <Link key={item.id} href={href(item.id)} scroll={false} aria-current={item.id === selected?.id ? "page" : undefined} className={chip(item.id === selected?.id)}>{item.name}</Link>)}
    <Drawer trigger={<><Plus className="size-3.5" aria-hidden="true" />What if…</>} triggerClassName={`${chip(false)} border-dashed text-muted-foreground`} title="What if…">
      <SafeForm action={createScenarioSafely} className="grid gap-4"><label className={fieldLabel}>Name<input name="name" required autoFocus maxLength={120} placeholder="New laptop" className={control} /></label><button className={primaryButton}>Create</button></SafeForm></Drawer>
  </nav>;
}

export async function ScenarioChanges({ scenario, accounts, today }: { scenario: Scenario; accounts: Account[]; today: string }) {
  const { supabase, workspace } = await requireWorkspace();
  const { data: events, error } = await supabase.from("scenario_overrides").select("id, name, amount_delta_minor::text, currency_code, cadence, starts_on, ends_on, version").eq("workspace_id", workspace.id).eq("scenario_id", scenario.id).is("removed_at", null).order("starts_on").order("id");
  if (error) throw error;
  const { money, date } = displayFormat(workspace.locale);
  const add = <Drawer trigger={<><Plus className="size-3.5" aria-hidden="true" />Change</>} triggerLabel="Add a change" triggerClassName={quietAction} title={scenario.name}>
    <SafeForm action={addScenarioEventSafely} className="grid grid-cols-2 gap-x-3 gap-y-4"><input type="hidden" name="scenarioId" value={scenario.id} /><DirectionToggle className="col-span-2" />
      <label className={`${fieldLabel} col-span-2`}>Name<input name="name" required autoFocus maxLength={120} placeholder="Laptop" className={control} /></label>
      <label className={fieldLabel}>Amount<input name="amount" required inputMode="decimal" placeholder="0.00" className={control} /></label><Cadence value="once" />
      <label className={fieldLabel}>Account<select name="accountId" className={control}>{accounts.map(account => <option key={account.id} value={account.id}>{account.name} ({account.currency_code})</option>)}</select></label>
      <label className={fieldLabel}>From<input type="date" name="startsOn" required defaultValue={today} className={control} /></label>
      <button className={`${primaryButton} col-span-2 mt-2`}>Add</button></SafeForm></Drawer>;
  return <Section title={scenario.name} action={<span className="flex">{accounts.length > 0 && add}
    <Drawer key={scenario.version} trigger="Edit" triggerLabel={`Edit ${scenario.name}`} triggerClassName={quietAction} title={scenario.name}>
      <SafeForm action={updateScenarioSafely} className="grid gap-4"><Identity id={scenario.id} version={scenario.version} /><label className={fieldLabel}>Name<input name="name" required maxLength={120} defaultValue={scenario.name} className={control} /></label>
        <label className={fieldLabel}>Note<textarea name="description" maxLength={1000} rows={3} defaultValue={scenario.description ?? ""} className={textarea} /></label><button className={primaryButton}>Save</button></SafeForm>
      <SafeForm action={removeScenarioRecordSafely} className="mt-6"><Identity id={scenario.id} version={scenario.version} /><input type="hidden" name="entityType" value="scenario" /><button className={`${ghostButton} -ml-3 text-danger`}>Remove</button></SafeForm></Drawer></span>}>
    {scenario.description && <p className="mb-2 max-w-prose text-sm text-muted-foreground">{scenario.description}</p>}
    {events.length ? <ul>{events.map(event => <li key={`${event.id}:${event.version}`}><Drawer title={event.name} triggerLabel={`Edit ${event.name}`} triggerClassName={`${listRow} w-[calc(100%+1.25rem)] text-left`}
      trigger={<><CategoryTile name={event.name} /><span className="min-w-0 flex-1"><span className="block truncate font-medium">{event.name}</span><span className="block text-xs text-muted-foreground">{cadenceLabels[event.cadence as keyof typeof cadenceLabels] ?? event.cadence} · {date(event.starts_on)}{event.ends_on ? ` to ${date(event.ends_on)}` : ""}</span></span><span>{money(event.amount_delta_minor, event.currency_code)}</span></>}>
      <SafeForm action={updateScenarioEventSafely} className="grid grid-cols-2 gap-x-3 gap-y-4"><Identity id={event.id} version={event.version} /><DirectionToggle className="col-span-2" defaultValue={BigInt(event.amount_delta_minor) > 0n ? "in" : "out"} />
        <label className={`${fieldLabel} col-span-2`}>Name<input name="name" required maxLength={120} defaultValue={event.name} className={control} /></label>
        <label className={fieldLabel}>Amount ({event.currency_code})<input name="amount" required inputMode="decimal" defaultValue={formatInputAmount(event.amount_delta_minor.replace("-", ""), event.currency_code)} className={control} /></label><Cadence value={event.cadence} />
        <label className={fieldLabel}>From<input type="date" name="startsOn" required defaultValue={event.starts_on} className={control} /></label><label className={fieldLabel}>Until<input type="date" name="endsOn" defaultValue={event.ends_on ?? ""} className={control} /></label>
        <button className={`${primaryButton} col-span-2 mt-2`}>Save</button></SafeForm>
      <SafeForm action={removeScenarioRecordSafely} className="mt-4"><Identity id={event.id} version={event.version} /><input type="hidden" name="entityType" value="override" /><button className={`${ghostButton} -ml-3 text-danger`}>Remove</button></SafeForm></Drawer></li>)}</ul>
      : <Empty action={accounts.length > 0 && add}>Nothing changed yet.</Empty>}
  </Section>;
}
