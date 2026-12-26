import { Plus, AlertTriangle, ArrowRight, SlidersHorizontal } from "lucide-react";
import Link from "next/link";
import { chip, control, fieldLabel, ghostButton, primaryButton, textarea, outlineButton } from "@/components/form-styles";
import { SafeForm } from "@/components/app-shell";
import { CategoryTile, DirectionToggle, Empty, listRow, quietAction, Section, Figure, Inspector, iconButton } from "@/components/ui/page";
import { Drawer, CurrencySelect } from "@/components/ui/drawer";
import { requireWorkspace } from "@/lib/auth";
import { displayFormat } from "@/lib/display-format";
import { scheduleCadences, cadenceLabels } from "@/lib/finance/cadences";
import { formatInputAmount, describeMissingInputs, formatMoney } from "@/lib/finance/format";
import { addScenarioEventSafely, createScenarioSafely, removeScenarioRecordSafely, updateScenarioEventSafely, updateScenarioSafely, undoGoalPlanSafely, undoPlanningEventSafely, undoReservationSafely, undoScenarioRecordSafely, saveForecastPreferencesSafely, undoForecastPreferencesSafely } from "./actions";
import { accountLiquidity, forecastDaily, withInternalFunding, type ForecastInput, missingInputAccount, type ForecastPreferences } from "@/lib/finance/calculations";
import { forecastInput } from "@/lib/finance/tools";
import type { SafeState } from "@/lib/safe-action";
import type { Goal } from "@/app/plan/goals/goal-form";
import { SourceCoverageDetails } from "@/app/today-sections";
import type { SourceCoverage } from "@/lib/finance/source-coverage";
import { z } from "zod";
import { parseManualAmount } from "@/lib/finance/transaction-input";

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

export type LiquidityParams = { horizon?: string; scenario?: string; account?: string; fundingFrom?: string; fundingDate?: string; funding?: string };
export function planLiquidity(input: ForecastInput, params: LiquidityParams) {
  let appliedInput = input;
  let fundingError: string | null = null;
  let fundingMinor: string | null = null;
  if (params.fundingFrom || params.fundingDate || params.funding) {
    fundingMinor = positiveMinor(params.funding ?? "", input.currencyCode);
    const parsed = forecastInput.safeParse({ funding: [{ fromAccountId: params.fundingFrom, toAccountId: params.account,
      date: params.fundingDate, amountMinor: fundingMinor ?? undefined, currencyCode: input.currencyCode }] });
    if (!parsed.success) fundingError = "Choose two different liquid accounts, a date within the horizon, and a positive amount.";
    else try { appliedInput = withInternalFunding(input, parsed.data.funding!.map(item => ({ ...item, amountMinor: BigInt(item.amountMinor) }))); }
    catch (error) { fundingError = error instanceof Error ? error.message : "Invalid funding"; }
  }
  return { liquidity: accountLiquidity(appliedInput), forecast: forecastDaily(appliedInput), fundingError, fundingMinor };
}
export function AccountPanel({ input, params, names, locale, today, result, closeHref, balance }: {
  input: ForecastInput; params: LiquidityParams & { account: string }; names: Map<string, string>; locale: string; today: string; result: ReturnType<typeof planLiquidity>; closeHref: string; balance?: string;
}) {
  const { liquidity, fundingError } = result;
  if (liquidity.status === "unavailable") return null;
  const { money, dayMonth, longDate } = displayFormat(locale), code = input.currencyCode;
  const account = liquidity.accounts.find(item => item.accountId === params.account), source = input.accounts.find(item => item.id === params.account);
  const name = names.get(params.account) ?? "Account";
  if (!account || !source) return <Inspector label="Account" closeHref={closeHref}><p role="alert" className="text-sm">This account is not part of the forecast.</p></Inspector>;
  const others = input.accounts.filter(item => item.id !== params.account);
  const applied = !!(params.fundingFrom || params.fundingDate || params.funding) && !fundingError;
  const lines: [string, bigint][] = [["Lowest balance", account.amountMinor + account.protectedMinor], ["Set aside for goals", -(source.reservedMinor ?? 0n)], ["Minimum balance", -(source.minimumMinor ?? 0n)], ["Safety buffer", -(source.safetyBufferMinor ?? 0n)]];
  return <Inspector label={name} closeHref={closeHref}>
    <h2 className="text-xl font-semibold tracking-[-0.02em]">{name}</h2>
    {balance && <p className="mt-1 text-[13px] text-muted-foreground">{balance}</p>}
    <dl className="mt-6"><Figure label="Free to spend from here" value={money(account.spendableMinor, code)} highlight note={`Tightest on ${longDate(account.spendingLimitingDate)}`} /></dl>
    {account.shortfallMinor > 0n && <p role="alert" className="mt-5 flex gap-2.5 rounded-xl bg-danger-soft px-4 py-3 text-sm text-danger"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />{name} is short {money(account.shortfallMinor, code)} from {dayMonth(account.firstShortfallDate ?? account.limitingDate)}.</p>}
    <dl className="mt-6 divide-y divide-border text-sm">{lines.filter(([, minor], index) => index === 0 || minor !== 0n).map(([label, minor]) => <div key={label} className="flex justify-between gap-4 py-2.5"><dt className="text-muted-foreground">{label}</dt><dd>{money(minor, code)}</dd></div>)}
      {account.spendableMinor < account.amountMinor && <div className="flex justify-between gap-4 py-2.5"><dt className="text-muted-foreground">Needed by other accounts</dt><dd>{money(account.spendableMinor - account.amountMinor, code)}</dd></div>}</dl>
    {account.supportingEvents.length > 0 && <><h3 className="mb-1 mt-7 text-[15px] font-semibold">Before then</h3>
      <ul className="text-sm">{account.supportingEvents.map((event, index) => <li key={index} className="flex min-h-10 items-center gap-3"><span className="w-14 shrink-0 text-[13px] text-muted-foreground">{dayMonth(event.date)}</span><span className="min-w-0 flex-1 truncate">{event.name ?? "Planned"}</span><span>{money(event.conservativeMinor ?? event.expectedMinor, code)}</span></li>)}</ul></>}
    {others.length > 0 && <form method="get" id="account-headroom" className="mt-8 grid grid-cols-2 gap-3"><h3 className="col-span-2 text-[15px] font-semibold">Try a transfer in</h3>
      <input type="hidden" name="horizon" value={params.horizon ?? input.horizonDays} />{params.scenario && <input type="hidden" name="scenario" value={params.scenario} />}<input type="hidden" name="account" value={params.account} />
      <label className={`${fieldLabel} col-span-2`}>From<select name="fundingFrom" required defaultValue={params.fundingFrom ?? others[0]?.id} className={control}>{others.map(item => <option key={item.id} value={item.id}>{names.get(item.id) ?? item.id}</option>)}</select></label>
      <label className={fieldLabel}>Amount ({code})<input name="funding" required inputMode="decimal" placeholder="0.00" defaultValue={params.funding ?? ""} className={control} /></label>
      <label className={fieldLabel}>On<input type="date" name="fundingDate" required defaultValue={params.fundingDate ?? today} className={control} /></label>
      {fundingError && <p role="alert" className="col-span-2 text-sm text-danger">{fundingError}</p>}
      <div className="col-span-2 flex items-center gap-3"><button className={outlineButton}>Try it</button>{applied && <Link href={closeHref} scroll={false} className="text-[13px] text-muted-foreground hover:text-foreground">Clear</Link>}</div>
      {applied && <p role="status" className="col-span-2 flex items-center gap-1.5 text-[13px] text-muted-foreground">Trying {money(result.fundingMinor ?? "0", code)}: {names.get(params.fundingFrom ?? "")}<ArrowRight className="size-3.5" aria-label="to" />{name}</p>}
    </form>}
  </Inspector>;
}

export type Blocker = { key: string; text: string; action: string; href: string };
const RATES = { action: "Add rate", href: "/plan/currency#add-rate" };
const WEALTH = { action: "Review wealth", href: "/money/wealth" };
function accountProblem(key: string, id: string) {
  const balance = { href: `/money/accounts#account-${id}` };
  if (/^(available-)?balance:/.test(key)) {
    const reason = key.split(":").slice(2).join(":");
    if (reason === "ambiguous") return { rank: 0, reason: "its balance sources disagree. Review which one is right.", action: "Review balance", ...balance };
    if (!reason || reason === "missing") return { rank: 1, reason: "needs a current balance.", action: "Add balance", ...balance };
    if (reason === "stale") return { rank: 2, reason: "has an out-of-date balance.", action: "Update balance", ...balance };
    return { rank: 1, reason: "its balance could not be confirmed.", action: "Review balance", ...balance };
  }
  if (key.startsWith("debt") || key.startsWith("fx:debt")) return { rank: 3, reason: "a debt paid from it needs complete repayment terms.", ...WEALTH };
  return { rank: 4, reason: "needs an exchange rate.", ...RATES };
}
function generalFix(key: string) {
  if (key === "accounts") return { action: "Add account", href: "/money/accounts" };
  if (/^(rate|currency|fx):/.test(key)) return RATES;
  if (/^(valuation|debt):/.test(key)) return WEALTH;
  if (key.startsWith("occurrence:")) return { action: "Review bills", href: "/money/recurring" };
  if (key.includes("spending account")) return { action: "Open forecast settings", href: "#forecast-preferences" };
  return { action: "Review bills", href: "/money/recurring" };
}
export function forecastBlockers(keys: string[], accounts: { id: string }[], names: Map<string, string>): Blocker[] {
  const known = new Set(accounts.map(account => account.id));
  const byAccount = new Map<string, ReturnType<typeof accountProblem>>();
  const general = new Map<string, Blocker>();
  for (const raw of new Set(keys)) {
    const key = raw.replace(/ for .+$/, "");
    const id = missingInputAccount(key);
    if (id && known.has(id)) {
      const problem = accountProblem(key, id), current = byAccount.get(id);
      if (!current || problem.rank < current.rank) byAccount.set(id, problem);
    } else {
      const [text] = describeMissingInputs([raw], names);
      if (!general.has(text)) general.set(text, { key: raw, text: key === "accounts" ? "Add an account to start a forecast." : text, ...generalFix(key) });
    }
  }
  return [...[...byAccount].map(([id, { reason, action, href }]) => ({ key: id, text: `${names.get(id) ?? "An account"}: ${reason}`, action, href })), ...general.values()];
}
export function ForecastBlockers({ blockers, unavailable }: { blockers: Blocker[]; unavailable: boolean }) {
  return <section aria-label="Missing" role={unavailable ? "alert" : undefined} className="text-sm">
    {unavailable && <h2 className="mb-1 text-[15px] font-semibold">The forecast needs a few things first</h2>}
    <ul className="divide-y divide-border">{blockers.map(blocker => <li key={blocker.key} className="flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2">
      <span>{blocker.text}</span><Link href={blocker.href} className={outlineButton}>{blocker.action}</Link></li>)}</ul>
  </section>;
}

type Undo = (state: SafeState, form: FormData) => Promise<SafeState>;
type HistoryEvent = { id: string; title: string; detail?: string; at: string; state?: string; version?: number; undo?: Undo };
async function HistoryList({ events, undo, open, destination }: { events: HistoryEvent[]; undo?: Undo; open?: boolean; destination?: string }) {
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

export async function ForecastPreferenceEditor({ preferences, version, accounts, today, coverage }: { preferences: ForecastPreferences; version: number; accounts: { id: string; name: string; type: string }[]; today: string; coverage: SourceCoverage }) {
  const { supabase, workspace } = await requireWorkspace();
  const { data: events, error } = await supabase.from("forecast_preference_events").select("id, after, undo_of, undone_at, created_at").eq("workspace_id", workspace.id).order("created_at", { ascending: false }).limit(50);
  if (error) throw error;
  const { money } = displayFormat(workspace.locale);
  const summary = (value: ForecastPreferences) => [`${money(value.safety_buffer_minor, value.currency_code)} buffer`, `±${bpsToPercent(value.uncertainty_bps)}%`, value.daily_spending_minor !== "0" && `${money(value.daily_spending_minor, value.currency_code)} a day`].filter(Boolean).join(" · ");
  return <Drawer trigger={<SlidersHorizontal className="size-4.5" aria-hidden="true" />} triggerLabel="Forecast settings" triggerClassName={iconButton} title="Forecast settings" hash="forecast-preferences">
    <SafeForm key={version} action={saveForecastPreferencesSafely} className="grid grid-cols-2 gap-x-3 gap-y-4"><input type="hidden" name="version" value={version} /><input type="hidden" name="requestId" value={crypto.randomUUID()} />
      <label className={fieldLabel}>Always keep back<input name="buffer" required inputMode="decimal" aria-label="Safety buffer" defaultValue={formatInputAmount(preferences.safety_buffer_minor, preferences.currency_code)} className={control} /></label>
      <label className={fieldLabel}>Currency<CurrencySelect name="currency" label="Currency" defaultValue={preferences.currency_code} locale={workspace.locale} /></label>
      <label className={fieldLabel}>Everyday spending per day<input name="dailySpending" required inputMode="decimal" defaultValue={formatInputAmount(preferences.daily_spending_minor, preferences.currency_code)} className={control} /></label>
      <label className={fieldLabel}>From<select name="spendingAccountId" aria-label="Account for everyday spending" defaultValue={preferences.spending_account_id ?? ""} className={control}><option value="">No account</option>{accounts.filter(account => ["checking", "savings", "cash", "wallet"].includes(account.type)).map(account => <option key={account.id} value={account.id}>{account.name}</option>)}</select></label>
      <label className={fieldLabel}>Starting<input name="spendingStartsOn" type="date" defaultValue={preferences.spending_starts_on ?? today} className={control} /></label>
      <label className={fieldLabel}>Uncertainty in estimates (%)<input name="uncertaintyPercent" required inputMode="decimal" pattern="\d{1,3}(\.\d{1,2})?" defaultValue={bpsToPercent(preferences.uncertainty_bps)} className={control} /></label>
      <button className={`${primaryButton} col-span-2 mt-2`}>Save</button>
    </SafeForm>
    <div className="mt-8 space-y-3"><SourceCoverageDetails coverage={coverage} locale={workspace.locale} />
      <HistoryList undo={undoForecastPreferencesSafely} events={events.map(event => ({ id: event.id, title: summary(event.after as ForecastPreferences), at: event.created_at, state: event.undo_of ? "Restored" : event.undone_at ? "Undone" : undefined, version: event.undo_of || event.undone_at ? undefined : version }))} /></div>
  </Drawer>;
}

export function percentOf(part: bigint, whole: bigint) {
  if (whole <= 0n || part <= 0n) return 0;
  return part >= whole ? 100 : Number(part * 100n / whole);
}
export function percentToBps(raw: unknown) {
  const [whole, fraction = ""] = z.string().trim().regex(/^\d{1,3}(\.\d{1,2})?$/, "Enter a percent from 0 to 100 with up to 2 decimals").parse(raw).split(".");
  return z.number().int().min(0).max(10000, "Uncertainty cannot exceed 100%").parse(Number(whole) * 100 + Number(fraction.padEnd(2, "0")));
}
export const bpsToPercent = (bps: number) => String(bps / 100);
export function positiveMinor(raw: string, currency: string) {
  try {
    const minor = parseManualAmount(raw, currency);
    return minor > 0n ? minor.toString() : null;
  } catch { return null; }
}
type PlanningRecord = Record<string, unknown> | null;
export function planningTitle(record: PlanningRecord, categories?: Map<string, string>) {
  if (typeof record?.name === "string") return record.name;
  const category = categories?.get(String(record?.category_id)) ?? "Spending limit";
  return typeof record?.currency_code === "string" ? `${category} (${record.currency_code})` : category;
}
export function planningChange(before: PlanningRecord, after: PlanningRecord, locale?: string) {
  const record = after ?? before;
  const currency = record?.currency_code, key = record && "limit_minor" in record ? "limit_minor" : "amount_minor";
  const money = (value: unknown) => typeof value === "string" && typeof currency === "string" ? formatMoney(value, currency, locale) : null;
  if (!before || !after) return money(record?.[key]) ?? "";
  const parts = [];
  if (before[key] !== after[key]) parts.push(`${money(before[key])} → ${money(after[key])}`);
  if (before.enabled !== after.enabled) parts.push(after.enabled ? "Enabled" : "Disabled");
  if (before.rollover !== after.rollover) parts.push(after.rollover ? "Rollover on" : "Rollover off");
  else if (before.rollover_from !== after.rollover_from) parts.push(`Rollover from ${String(after.rollover_from).slice(0, 7)}`);
  return parts.join(", ") || (money(record?.[key]) ?? "");
}
