"use server";

import { safely, type SafeState } from "@/lib/safe-action";
import { redirect } from "next/navigation";
import { z } from "zod";
import { scheduleCadences } from "@/lib/finance/cadences";
import { revalidatePath } from "next/cache";
import { requireWorkspace } from "@/lib/auth";
import { parseManualAmount } from "@/lib/finance/transaction-input";
import { calendarDate } from "@/lib/finance/calendar";
import { absMinor } from "@/lib/finance/minor";
import { categoryByName } from "@/lib/database";
import { forecastPreferencesSchema } from "@/lib/finance/calculations";
import { percentToBps } from "./what-if";

const date = z.iso.date();
const assumptionId = z.uuid();
const assumptionCadence = z.enum(scheduleCadences);
const currencyCode = z.string().regex(/^[A-Z]{3}$/, "Choose a currency from the list");
function signedAmount(form: FormData, typed: bigint) {
  const size = absMinor(typed);
  return form.get("direction") === "in" ? size : form.get("direction") === "out" ? -size : typed;
}
export async function updateGoalPlan(form: FormData) {
  const { supabase, workspace } = await requireWorkspace();
  const id = z.uuid().parse(form.get("goalId"));
  const { data: goal, error: lookupError } = await supabase.from("goals").select("currency_code").eq("workspace_id", workspace.id).eq("id", id).single();
  if (lookupError || !goal) throw new Error("Goal unavailable");
  const amount = (name: string) => parseManualAmount(String(form.get(name) ?? ""), goal.currency_code);
  const target = amount("target"), monthly = amount("monthly");
  const saved = String(form.get("saved") ?? "").trim() ? amount("saved") : null;
  if (target <= 0n || monthly < 0n || (saved !== null && saved < 0n)) throw new Error("Goal amounts must be nonnegative and the target positive");
  const optionalDate = (name: string) => form.get(name) ? date.parse(form.get(name)) : null;
  const savedAsOf = optionalDate("savedAsOf"), startsOn = optionalDate("startsOn");
  if ((saved === null) !== (savedAsOf === null)) throw new Error("Recorded savings need their evidence date; leave both blank for unknown savings");
  if (savedAsOf && savedAsOf > calendarDate(new Date(), workspace.timezone)) throw new Error("Savings evidence cannot be in the future");
  if (monthly > 0n && !startsOn) throw new Error("A contribution plan needs its first payment date");
  const { error } = await supabase.rpc("edit_goal_plan", {
    p_goal_id: id, p_expected_version: z.coerce.number().int().min(0).max(2147483646).parse(form.get("version")), p_request_id: z.uuid().parse(form.get("requestId")),
    p_patch: { name: z.string().trim().min(1).max(120).parse(form.get("name")), target_minor: target.toString(), target_date: optionalDate("targetDate"),
      priority: z.coerce.number().int().min(0).max(100).parse(form.get("priority")), status: z.enum(["active", "paused", "completed", "archived"]).parse(form.get("status")),
      notes: z.string().trim().max(1000).parse(form.get("notes") ?? ""), planned_monthly_minor: monthly.toString(), contribution_starts_on: startsOn,
      recorded_saved_minor: saved?.toString() ?? null, saved_as_of: savedAsOf },
  });
  if (error) throw new Error(error.message);
  revalidatePath("/", "layout"); redirect("/plan/goals");
}
async function undoGoalPlan(form: FormData) {
  const { supabase } = await requireWorkspace();
  const { error } = await supabase.rpc("undo_goal_plan", { p_event_id: z.uuid().parse(form.get("eventId")), p_expected_version: z.coerce.number().int().min(0).max(2147483646).parse(form.get("version")) });
  if (error) throw new Error(error.message);
  revalidatePath("/", "layout"); redirect("/plan/goals");
}
const BILLS = "/money/recurring";
function endDate(form: FormData, startsOn: string) {
  const end = form.get("endsOn") ? date.parse(form.get("endsOn")) : null;
  if (end && end < startsOn) throw new Error("End date cannot be before start date");
  return end;
}
async function categoryId(supabase: Awaited<ReturnType<typeof requireWorkspace>>["supabase"], workspaceId: string, form: FormData) {
  const name = z.string().trim().max(100).parse(form.get("category") ?? "");
  return name ? (await categoryByName(supabase, workspaceId, name)).id : null;
}
async function editAssumption(form: FormData, patch: Record<string, unknown>) {
  const { supabase } = await requireWorkspace();
  const id = assumptionId.parse(form.get("assumptionId"));
  const version = z.coerce.number().int().min(1).max(2147483647).parse(form.get("version"));
  const requestId = z.uuid().parse(form.get("requestId"));
  const { error } = await supabase.rpc("edit_assumption", {
    p_id: id, p_expected_version: version, p_patch: patch, p_request_id: requestId,
  });
  if (error) throw new Error(error.message);
  revalidatePath("/", "layout");
  redirect(BILLS);
}
export async function createGoal(form: FormData) {
  const { supabase, workspace } = await requireWorkspace();
  const name = z.string().trim().min(1).max(120).parse(form.get("name"));
  const currency = currencyCode.parse(form.get("currency"));
  const target = parseManualAmount(String(form.get("target") ?? ""), currency);
  if (target <= 0n) throw new Error("Goal target must be positive");
  const targetDate = form.get("targetDate") ? date.parse(form.get("targetDate")) : null;
  const { error } = await supabase.from("goals").insert({ workspace_id: workspace.id, name,
    target_minor: target.toString(), currency_code: currency, target_date: targetDate,
    idempotency_key: String(form.get("requestId") ?? "") });
  if (error && error.code !== "23505") throw error;
  revalidatePath("/", "layout");
  redirect("/plan/goals");
}
export async function setAllocation(form: FormData) {
  const { supabase, workspace } = await requireWorkspace();
  const goalId = z.uuid().parse(form.get("goalId"));
  const accountId = z.uuid().parse(form.get("accountId"));
  const { data: account } = await supabase.from("accounts").select("currency_code")
    .eq("workspace_id", workspace.id).eq("id", accountId).maybeSingle();
  if (!account) throw new Error("Account not found");
  const amount = parseManualAmount(String(form.get("amount") ?? ""), account.currency_code);
  if (amount < 0n) throw new Error("Allocation cannot be negative");
  const { error } = await supabase.rpc("reserve_goal_funds", {
    p_goal_id: goalId, p_account_id: accountId, p_amount_minor: amount.toString(),
    p_expected_version: z.coerce.number().int().min(0).max(2147483646).parse(form.get("version")),
    p_request_id: z.uuid().parse(form.get("requestId")),
  });
  if (error) throw new Error(error.message);
  revalidatePath("/", "layout");
  redirect("/plan/goals");
}
async function undoReservation(form: FormData) {
  const { supabase } = await requireWorkspace();
  const { error } = await supabase.rpc("undo_goal_reservation", {
    p_event_id: z.uuid().parse(form.get("eventId")),
    p_expected_version: z.coerce.number().int().min(1).max(2147483646).parse(form.get("version")),
  });
  if (error) throw new Error(error.message);
  revalidatePath("/", "layout"); redirect("/plan/goals");
}
async function addAssumption(form: FormData) {
  const { supabase, workspace } = await requireWorkspace();
  const accountId = z.uuid().parse(form.get("accountId"));
  const name = z.string().trim().min(1).max(120).parse(form.get("name"));
  const cadence = z.enum(scheduleCadences).parse(form.get("cadence"));
  const start = date.parse(form.get("startsOn"));
  const { data: account, error: accountError } = await supabase.from("accounts").select("currency_code")
    .eq("workspace_id", workspace.id).eq("id", accountId).is("archived_at", null).single();
  if (accountError || !account) throw new Error("Account not found");
  const amount = signedAmount(form, parseManualAmount(String(form.get("amount") ?? ""), account.currency_code));
  const { error } = await supabase.from("financial_assumptions").insert({
    workspace_id: workspace.id, account_id: accountId, name, kind: amount >= 0n ? "income" : "expense",
    amount_minor: amount.toString(), currency_code: account.currency_code, cadence,
    starts_on: start, ends_on: endDate(form, start), category_id: await categoryId(supabase, workspace.id, form), source: "user", confirmed: true, enabled: true,
  });
  if (error) throw error;
  revalidatePath("/", "layout");
  redirect(BILLS);
}
export async function updateAssumption(form: FormData) {
  const { supabase, workspace } = await requireWorkspace();
  const id = assumptionId.parse(form.get("assumptionId"));
  const name = z.string().trim().min(1).max(120).parse(form.get("name"));
  const cadence = assumptionCadence.parse(form.get("cadence"));
  const startsOn = date.parse(form.get("startsOn"));
  const { data: existing, error: lookupError } = await supabase.from("financial_assumptions")
    .select("id, currency_code, starts_on").eq("workspace_id", workspace.id).eq("id", id).single();
  if (lookupError || !existing) throw new Error("Assumption not found");
  const sameStart = form.get("shownStartsOn") === startsOn, endsOn = endDate(form, sameStart ? existing.starts_on : startsOn);
  const amount = signedAmount(form, parseManualAmount(String(form.get("amount") ?? ""), existing.currency_code));
  await editAssumption(form, {
    name, amount_minor: amount.toString(), kind: amount >= 0n ? "income" : "expense",
    cadence, ends_on: endsOn, ...(sameStart ? {} : { starts_on: startsOn }), ...(form.has("category") ? { category_id: await categoryId(supabase, workspace.id, form) } : {}),
  });
}
export async function toggleAssumption(form: FormData) {
  const enabled = z.enum(["true", "false"]).parse(form.get("enabled")) === "true";
  await editAssumption(form, { enabled });
}
export async function deleteAssumption(form: FormData) {
  await editAssumption(form, { removed: true });
}
async function undoPlanningEvent(form: FormData) {
  const { supabase } = await requireWorkspace();
  const eventId = z.uuid().parse(form.get("eventId"));
  const version = z.coerce.number().int().min(1).max(2147483647).parse(form.get("version"));
  const destination = z.enum([BILLS, "/plan/spending"]).parse(form.get("destination") ?? BILLS);
  const { error } = await supabase.rpc("undo_planning_event", { p_event_id: eventId, p_expected_version: version });
  if (error) throw new Error(error.message);
  revalidatePath("/", "layout");
  redirect(destination);
}
async function createScenario(form: FormData) {
  const { supabase, workspace } = await requireWorkspace();
  const name = z.string().trim().min(1).max(120).parse(form.get("name"));
  const { data, error } = await supabase.from("scenarios").insert({ workspace_id: workspace.id, name })
    .select("id").single();
  if (error) throw error;
  revalidatePath("/", "layout");
  redirect(`/plan?scenario=${data.id}`);
}
async function addScenarioEvent(form: FormData) {
  const { supabase, workspace } = await requireWorkspace();
  const scenarioId = z.uuid().parse(form.get("scenarioId"));
  const accountId = z.uuid().parse(form.get("accountId"));
  const name = z.string().trim().min(1).max(120).parse(form.get("name"));
  const cadence = z.enum(scheduleCadences).parse(form.get("cadence"));
  const start = date.parse(form.get("startsOn"));
  const { data: account } = await supabase.from("accounts").select("currency_code")
    .eq("workspace_id", workspace.id).eq("id", accountId).is("archived_at", null).maybeSingle();
  const { data: scenario } = await supabase.from("scenarios").select("id")
    .eq("workspace_id", workspace.id).eq("id", scenarioId).is("removed_at", null).maybeSingle();
  if (!account || !scenario) throw new Error("Account or scenario not found");
  const amount = signedAmount(form, parseManualAmount(String(form.get("amount") ?? ""), account.currency_code));
  const { error } = await supabase.from("scenario_overrides").insert({ workspace_id: workspace.id,
    scenario_id: scenarioId, account_id: accountId, name, amount_delta_minor: amount.toString(),
    currency_code: account.currency_code, cadence, starts_on: start });
  if (error) throw error;
  revalidatePath("/", "layout");
  redirect(`/plan?scenario=${scenarioId}`);
}
export async function createGoalSafely(_state: SafeState, form: FormData) { return safely(form, createGoal); }
export async function addAssumptionSafely(_state: SafeState, form: FormData) { return safely(form, addAssumption); }
export async function setAllocationSafely(_state: SafeState, form: FormData) { return safely(form, setAllocation); }
export async function updateGoalPlanSafely(_state: SafeState, form: FormData) { return safely(form, updateGoalPlan); }
export async function undoGoalPlanSafely(_state: SafeState, form: FormData) { return safely(form, undoGoalPlan); }
export async function undoReservationSafely(_state: SafeState, form: FormData) { return safely(form, undoReservation); }
export async function toggleAssumptionSafely(_state: SafeState, form: FormData) { return safely(form, toggleAssumption); }
export async function deleteAssumptionSafely(_state: SafeState, form: FormData) { return safely(form, deleteAssumption); }
export async function updateAssumptionSafely(_state: SafeState, form: FormData) { return safely(form, updateAssumption); }
export async function undoPlanningEventSafely(_state: SafeState, form: FormData) { return safely(form, undoPlanningEvent); }
export async function addScenarioEventSafely(_state: SafeState, form: FormData) { return safely(form, addScenarioEvent); }
export async function createScenarioSafely(_state: SafeState, form: FormData) { return safely(form, createScenario); }

async function saveForecastPreferences(form: FormData) {
  const { supabase, workspace } = await requireWorkspace();
  const currency = z.string().regex(/^[A-Z]{3}$/).parse(form.get("currency"));
  const record = forecastPreferencesSchema.parse({ currency_code: currency,
    safety_buffer_minor: parseManualAmount(String(form.get("buffer") ?? ""), currency).toString(),
    daily_spending_minor: parseManualAmount(String(form.get("dailySpending") ?? ""), currency).toString(),
    uncertainty_bps: percentToBps(form.get("uncertaintyPercent")),
    spending_account_id: form.get("spendingAccountId") || null,
    spending_starts_on: form.get("spendingStartsOn") || null });
  const { error } = await supabase.rpc("edit_forecast_preferences", { p_workspace_id: workspace.id, p_record: record,
    p_expected_version: z.coerce.number().int().min(0).max(2147483646).parse(form.get("version")), p_request_id: z.uuid().parse(form.get("requestId")) });
  if (error) throw new Error(error.message);
  revalidatePath("/", "layout"); redirect("/plan");
}
async function undoForecastPreferences(form: FormData) {
  const { supabase } = await requireWorkspace();
  const { error } = await supabase.rpc("undo_forecast_preferences", { p_event_id: z.uuid().parse(form.get("eventId")), p_expected_version: z.coerce.number().int().min(1).max(2147483646).parse(form.get("version")) });
  if (error) throw new Error(error.message);
  revalidatePath("/", "layout"); redirect("/plan");
}
export async function saveForecastPreferencesSafely(_state: SafeState, form: FormData) { return safely(form, saveForecastPreferences); }
export async function undoForecastPreferencesSafely(_state: SafeState, form: FormData) { return safely(form, undoForecastPreferences); }

const version = z.coerce.number().int().min(1).max(2147483646);
async function edit(form: FormData, type: "scenario" | "override", patch: Record<string, unknown>) {
  const { supabase } = await requireWorkspace();
  const id = z.uuid().parse(form.get("recordId"));
  let scenarioId = id;
  if (type === "override") {
    const { data, error } = await supabase.from("scenario_overrides").select("scenario_id").eq("id", id).single();
    if (error || !data) throw new Error("Scenario event unavailable");
    scenarioId = data.scenario_id;
  }
  const { error } = await supabase.rpc("edit_scenario_record", { p_entity_type: type, p_id: id, p_expected_version: version.parse(form.get("version")), p_patch: patch, p_request_id: z.uuid().parse(form.get("requestId")) });
  if (error) throw new Error(error.message);
  revalidatePath("/", "layout"); redirect(type === "scenario" && patch.removed ? "/plan" : `/plan?scenario=${scenarioId}`);
}
async function updateScenario(form: FormData) {
  await edit(form, "scenario", { name: z.string().trim().min(1).max(120).parse(form.get("name")), description: z.string().trim().max(1000).parse(form.get("description") ?? "") });
}
async function updateScenarioEvent(form: FormData) {
  const { supabase, workspace } = await requireWorkspace();
  const id = z.uuid().parse(form.get("recordId"));
  const { data, error } = await supabase.from("scenario_overrides").select("currency_code").eq("id", id).eq("workspace_id", workspace.id).single();
  if (error || !data) throw new Error("Scenario event unavailable");
  const starts = z.iso.date().parse(form.get("startsOn")), ends = form.get("endsOn") ? z.iso.date().parse(form.get("endsOn")) : null;
  if (ends && ends < starts) throw new Error("End date cannot precede start date");
  const typed = parseManualAmount(String(form.get("amount") ?? ""), data.currency_code), size = absMinor(typed);
  const amount = form.get("direction") === "in" ? size : form.get("direction") === "out" ? -size : typed;
  await edit(form, "override", { name: z.string().trim().min(1).max(120).parse(form.get("name")), amount_delta_minor: amount.toString(), cadence: z.enum(scheduleCadences).parse(form.get("cadence")), starts_on: starts, ends_on: ends });
}
async function removeScenarioRecord(form: FormData) {
  await edit(form, z.enum(["scenario", "override"]).parse(form.get("entityType")), { removed: true });
}
async function undoScenarioRecord(form: FormData) {
  const { supabase } = await requireWorkspace();
  const { error } = await supabase.rpc("undo_scenario_record", { p_event_id: z.uuid().parse(form.get("eventId")), p_expected_version: version.parse(form.get("version")) });
  if (error) throw new Error(error.message);
  revalidatePath("/", "layout"); redirect("/plan");
}
export async function removeScenarioRecordSafely(_state: SafeState, form: FormData) { return safely(form, removeScenarioRecord); }
export async function undoScenarioRecordSafely(_state: SafeState, form: FormData) { return safely(form, undoScenarioRecord); }
export async function updateScenarioSafely(_state: SafeState, form: FormData) { return safely(form, updateScenario); }
export async function updateScenarioEventSafely(_state: SafeState, form: FormData) { return safely(form, updateScenarioEvent); }
