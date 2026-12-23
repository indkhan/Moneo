import { z } from "zod";
import { recurringCadences, scheduleCadences } from "@/lib/finance/cadences";
import { monthStart, loadMonthSpending } from "@/lib/finance/month-spending";
import { defaultForecastPreferences, forecastPreferencesSchema } from "@/lib/finance/preferences";
import { createSchedule } from "@/lib/recurring/schedules";
import { loadSuggestions, seriesDecision } from "@/lib/recurring/suggestions";
import { decideCurrentSeries } from "@/lib/ai/recurring-proposals";
import { listTool, writeTool, type McpArea, type McpContext } from "../registry";
import { accountOf, amount, byName, categoryOf, changed, checked, currency, day, direction, done, found, given, id, insertedOnce, listInput, minor, money, named, noInput, notInFuture, page, positive, signed, today, undoEvent, version } from "../support";

const orNull = <Schema extends z.ZodType>(schema: Schema) => schema.nullable().optional();
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).describe("YYYY-MM");
const cadence = z.enum(scheduleCadences);
const SCHEDULE = "name, amount_minor::text, currency_code, cadence, version";

const goalOf = async ({ supabase, workspace }: McpContext, goalId: string) =>
  found(await supabase.from("goals").select("name, currency_code, contribution_starts_on, version").eq("workspace_id", workspace.id).eq("id", goalId).maybeSingle(), "Goal");
const scheduleOf = async ({ supabase, workspace }: McpContext, scheduleId: string) =>
  found(await supabase.from("financial_assumptions").select(SCHEDULE).eq("workspace_id", workspace.id).eq("id", scheduleId).is("removed_at", null).maybeSingle(), "Schedule");
const removeScheduleTool = (scheduleId: string, expected: number) => [{ tool: "schedules_edit", input: { schedule_id: scheduleId, version: expected, removed: true } }];

export const goals: McpArea = {
  goals_list: listTool({ description: "Goals with savings evidence, plan, reserved cash and the version each edit needs", input: listInput, scopes: ["planning"],
    run: async (input, { supabase, workspace }) => {
      const { rows, nextCursor } = await page(input, (from, to) => supabase.from("goals").select("id, name, target_minor::text, currency_code, target_date, status, priority, notes, planned_monthly_minor::text, contribution_starts_on, recorded_saved_minor::text, saved_as_of, version, reservations:goal_allocations(account_id, amount_minor::text, version)")
        .eq("workspace_id", workspace.id).order("created_at", { ascending: false }).order("id").range(from, to));
      return { goals: rows, nextCursor };
    } }),
  goals_create: writeTool({ description: "Add a savings goal", input: z.object({ name: named, target: amount, currency, target_date: day.optional() }).strict(), scopes: ["planning"],
    plan: async (input, context) => {
      const target = positive(input.target, input.currency);
      return { title: `Add the goal ${input.name}: ${money(context, target, input.currency)}`, detail: input.target_date ? `By ${input.target_date}` : "", href: "/plan/goals",
        run: async requestId => {
          insertedOnce(await context.supabase.from("goals").insert({ id: requestId, workspace_id: context.workspace.id, name: input.name, target_minor: target.toString(), currency_code: input.currency, target_date: input.target_date ?? null, idempotency_key: requestId }));
          const { version: created } = await goalOf(context, requestId);
          return { data: { goal_id: requestId, version: created }, undo: [{ tool: "goals_edit", input: { goal_id: requestId, version: created, status: "archived" } }] };
        } };
    } }),
  goals_edit: writeTool({ description: "Change a goal, its monthly plan, the savings recorded for it or its status", scopes: ["planning"],
    input: z.object({ goal_id: id, version, name: named.optional(), target: amount.optional(), target_date: orNull(day), priority: z.number().int().min(0).max(100).optional(), status: z.enum(["active", "paused", "completed", "archived"]).optional(), notes: z.string().trim().max(1000).optional(),
      monthly: amount.optional().describe("Planned saving per month"), monthly_from: orNull(day), saved: orNull(amount).describe("What is already saved, with saved_as_of"), saved_as_of: orNull(day) }).strict(),
    plan: async (input, context) => {
      const goal = await goalOf(context, input.goal_id), code = goal.currency_code;
      if (input.saved_as_of) notInFuture(context, input.saved_as_of);
      if (input.monthly && minor(input.monthly, code) > 0n && !input.monthly_from && !goal.contribution_starts_on) throw new Error("Give monthly_from, the day the monthly saving starts");
      const patch = changed({ name: input.name, target_minor: input.target === undefined ? undefined : positive(input.target, code).toString(), target_date: input.target_date, priority: input.priority, status: input.status, notes: input.notes,
        planned_monthly_minor: input.monthly === undefined ? undefined : minor(input.monthly, code).toString(), contribution_starts_on: input.monthly_from,
        recorded_saved_minor: input.saved === undefined ? undefined : input.saved === null ? null : minor(input.saved, code).toString(), saved_as_of: input.saved_as_of });
      return { title: `Change the goal ${goal.name}`, detail: [input.status, input.target && `target ${money(context, minor(input.target, code), code)}`, input.monthly && `${money(context, minor(input.monthly, code), code)} a month`, input.saved && `saved ${money(context, minor(input.saved, code), code)}`].filter(Boolean).join(" · "), href: "/plan/goals",
        run: async requestId => {
          done(await context.supabase.rpc("edit_goal_plan", { p_goal_id: input.goal_id, p_expected_version: input.version, p_patch: patch, p_request_id: requestId }));
          const undo = await undoEvent(context, "undo_goal_plan", "goal_events", requestId, "goals", input.goal_id);
          return { data: { goal_id: input.goal_id, version: undo.args.p_expected_version }, undo: [undo] };
        } };
    } }),
  goals_reserve: writeTool({ description: "Set how much of an account's cash is kept for a goal. Moves no money", scopes: ["accounts", "planning"],
    input: z.object({ goal_id: id, account: byName, amount: amount.describe("The new total to keep; 0 releases it"), version: version.default(0).describe("The reservation's version, or 0 for the first one") }).strict(),
    plan: async (input, context) => {
      const goal = await goalOf(context, input.goal_id), account = await accountOf(context, input.account, goal.currency_code), value = minor(input.amount, goal.currency_code);
      return { title: `Keep ${money(context, value, goal.currency_code)} in ${account.name} for ${goal.name}`, href: "/plan/goals",
        run: async requestId => {
          const saved = z.object({ eventId: id, version: z.number() }).parse(checked(await context.supabase.rpc("reserve_goal_funds", { p_goal_id: input.goal_id, p_account_id: account.id, p_amount_minor: value.toString(), p_expected_version: input.version, p_request_id: requestId })));
          return { data: { goal_id: input.goal_id, account_id: account.id, version: saved.version }, undo: [{ rpc: "undo_goal_reservation", args: { p_event_id: saved.eventId, p_expected_version: saved.version } }] };
        } };
    } }),
};

export const spending: McpArea = {
  spending_month: listTool({ description: "One month's spending: total, daily pace, the month before, categories, merchants and income sources. Same numbers as the Spending page", input: z.object({ month: month.optional(), currency: currency.optional() }).strict(), scopes: ["transactions"],
    run: async (input, context) => {
      const now = today(context), code = input.currency ?? context.workspace.display_currency;
      const named = (rows: { id: string | null; minor: bigint; count: number }[], key: string) => rows.map(row => ({ [key]: row.id, amount_minor: row.minor.toString(), count: row.count }));
      const { months, total, categories, merchants, sources, beforeSoFarMinor, ...rest } = await loadMonthSpending(context.supabase, context.workspace.id, code, input.month ?? now.slice(0, 7), now);
      return { currency_code: code, ...rest, total, months, before_so_far_minor: beforeSoFarMinor, categories: named(categories, "category_id"), merchants: named(merchants, "merchant_id"), income: named(sources, "merchant_id") };
    } }),
  limits_list: listTool({ description: "Monthly spending limits per category, with the version each edit needs", input: listInput, scopes: ["planning"],
    run: async (input, { supabase, workspace }) => {
      const { rows, nextCursor } = await page(input, (from, to) => supabase.from("spending_plans").select("id, category_id, currency_code, limit_minor::text, enabled, rollover, rollover_from, version").eq("workspace_id", workspace.id).order("created_at").order("id").range(from, to));
      return { limits: rows, nextCursor };
    } }),
  limits_create: writeTool({ description: "Set a monthly limit for a category", input: z.object({ category: byName, amount, currency }).strict(), scopes: ["planning"],
    plan: async (input, context) => {
      const category = await categoryOf(context, input.category), limit = positive(input.amount, input.currency);
      return { title: `Limit ${category.name} to ${money(context, limit, input.currency)} a month`, href: "/plan/spending",
        run: async requestId => {
          insertedOnce(await context.supabase.from("spending_plans").insert({ id: requestId, workspace_id: context.workspace.id, category_id: category.id, currency_code: input.currency, limit_minor: limit.toString(), enabled: true, updated_at: new Date().toISOString() }), "This category already has a limit in this currency; change it with limits_edit");
          const { version: created } = checked(await context.supabase.from("spending_plans").select("version").eq("workspace_id", context.workspace.id).eq("id", requestId).single());
          return { data: { limit_id: requestId, version: created }, undo: [{ tool: "limits_edit", input: { limit_id: requestId, version: created, enabled: false } }] };
        } };
    } }),
  limits_edit: writeTool({ description: "Change a limit, switch it on or off, or carry over what is left each month", scopes: ["planning"],
    input: z.object({ limit_id: id, version, amount: amount.optional(), enabled: z.boolean().optional(), rollover: z.boolean().optional(), rollover_from: month.optional() }).strict(),
    plan: async (input, context) => {
      const plan = found(await context.supabase.from("spending_plans").select("currency_code, category:categories(name)").eq("workspace_id", context.workspace.id).eq("id", input.limit_id).maybeSingle(), "Limit");
      const patch = changed({ limit_minor: input.amount === undefined ? undefined : positive(input.amount, plan.currency_code).toString(), enabled: input.enabled, rollover: input.rollover, rollover_from: input.rollover_from && monthStart(input.rollover_from) });
      return { title: `Change the ${plan.category?.name ?? "category"} limit`, href: "/plan/spending",
        detail: [input.amount && money(context, minor(input.amount, plan.currency_code), plan.currency_code), input.enabled !== undefined && (input.enabled ? "on" : "off"), input.rollover !== undefined && (input.rollover ? "carries over" : "no carry-over")].filter(Boolean).join(" · "),
        run: async requestId => {
          done(await context.supabase.rpc("edit_spending_plan", { p_id: input.limit_id, p_expected_version: input.version, p_patch: patch, p_request_id: requestId }));
          const undo = await undoEvent(context, "undo_planning_event", "planning_events", requestId, "spending_plans", input.limit_id);
          return { data: { limit_id: input.limit_id, version: undo.args.p_expected_version }, undo: [undo] };
        } };
    } }),
};

export const recurring: McpArea = {
  schedules_list: listTool({ description: "Every planned payment and income the forecast uses, one-off and switched-off ones included, with the version each edit needs", input: listInput, scopes: ["planning"],
    run: async (input, { supabase, workspace }) => {
      const { rows, nextCursor } = await page(input, (from, to) => supabase.from("financial_assumptions").select("id, name, kind, amount_minor::text, currency_code, cadence, starts_on, ends_on, account_id, category_id, enabled, version").eq("workspace_id", workspace.id).is("removed_at", null).order("name").order("id").range(from, to));
      return { schedules: rows, nextCursor };
    } }),
  schedules_create: writeTool({ description: "Add a bill, subscription, salary or one-off planned payment", scopes: ["accounts", "planning"],
    input: z.object({ name: named, account: byName, amount, direction, cadence, next_date: day, category: byName.optional() }).strict(),
    plan: async (input, context) => {
      const account = await accountOf(context, input.account), value = signed(input.amount, account.currency_code, input.direction), category = input.category ? await categoryOf(context, input.category) : null;
      return { title: `Add ${input.name}: ${money(context, value, account.currency_code)} ${input.cadence}`, detail: [`From ${input.next_date}`, account.name, category?.name].filter(Boolean).join(" · "), href: "/money/recurring",
        run: async requestId => {
          if (input.cadence === "once" || input.cadence === "daily") insertedOnce(await context.supabase.from("financial_assumptions").insert({ id: requestId, workspace_id: context.workspace.id, account_id: account.id, name: input.name, kind: value > 0n ? "income" : "expense",
            amount_minor: value.toString(), currency_code: account.currency_code, cadence: input.cadence, starts_on: input.next_date, category_id: category?.id ?? null, source: "user", confirmed: true, enabled: true }));
          else await createSchedule(context, account.id, { name: input.name, amountMinor: value.toString(), cadence: input.cadence, startsOn: input.next_date, category: category?.name ?? null }, requestId);
          const { version: created } = await scheduleOf(context, requestId);
          return { data: { schedule_id: requestId, version: created }, undo: removeScheduleTool(requestId, created) };
        } };
    } }),
  schedules_edit: writeTool({ description: "Change a planned payment, switch it off, or remove it", destructive: true, scopes: ["planning"],
    input: z.object({ schedule_id: id, version, name: named.optional(), amount: amount.optional(), direction: direction.optional(), cadence: cadence.optional(), next_date: day.optional(), ends_on: orNull(day), category: orNull(byName), enabled: z.boolean().optional(), removed: z.literal(true).optional() }).strict(),
    plan: async (input, context) => {
      const current = await scheduleOf(context, input.schedule_id), way = input.direction ?? (current.amount_minor.startsWith("-") ? "out" : "in");
      const value = input.amount !== undefined ? signed(input.amount, current.currency_code, way) : input.direction ? (way === "out" ? -1n : 1n) * BigInt(current.amount_minor.replace("-", "")) : undefined;
      const patch = changed({ name: input.name, amount_minor: value?.toString(), kind: value === undefined ? undefined : value > 0n ? "income" : "expense", cadence: input.cadence, starts_on: input.next_date, ends_on: input.ends_on,
        category_id: input.category === undefined ? undefined : input.category === null ? null : (await categoryOf(context, input.category)).id, enabled: input.enabled, removed: input.removed });
      if (input.removed && Object.keys(patch).length > 1) throw new Error("Remove it, or change it, not both");
      return { title: `${input.removed ? "Remove" : "Change"} ${current.name}`, detail: [value !== undefined && money(context, value, current.currency_code), input.cadence, input.next_date, input.enabled === false && "off", input.enabled && "on"].filter(Boolean).join(" · "), href: "/money/recurring",
        run: async requestId => {
          done(await context.supabase.rpc("edit_assumption", { p_id: input.schedule_id, p_expected_version: input.version, p_patch: patch, p_request_id: requestId }));
          const undo = await undoEvent(context, "undo_planning_event", "planning_events", requestId, "financial_assumptions", input.schedule_id);
          return { data: { schedule_id: input.schedule_id, version: undo.args.p_expected_version }, undo: [undo] };
        } };
    } }),
  recurring_decide: writeTool({ description: "Confirm or dismiss a detected recurring payment (a suggestion from recurring_list)", scopes: ["transactions", "planning"],
    input: z.object({ suggestion_id: id, decision: z.enum(["confirm", "dismiss"]), name: named.optional(), cadence: z.enum(recurringCadences).optional(), category: byName.optional() }).strict(),
    plan: async (input, context) => {
      const { pending } = await loadSuggestions(context.supabase, context.workspace), match = pending.find(item => item.series.runAnchorId === input.suggestion_id);
      if (!match) throw new Error("This suggestion is gone; read recurring_list again");
      const category = input.category ? (await categoryOf(context, input.category)).name : undefined;
      return { title: input.decision === "confirm" ? `${match.series.label} is a recurring payment` : `${match.series.label} is not recurring`, detail: input.cadence ?? match.series.cadence, href: "/money/recurring",
        run: async requestId => {
          await decideCurrentSeries(context, seriesDecision(match), input.decision === "confirm" ? "confirmed" : "dismissed", given({ name: input.name, cadence: input.cadence, category }), requestId);
          return {};
        } };
    } }),
  recurring_record_payment: writeTool({ description: "Say which transaction paid a planned payment's date", scopes: ["transactions", "planning"],
    input: z.object({ schedule_id: id, schedule_version: version, due_on: day, transaction_id: id, transaction_version: version, in_full: z.boolean().default(true) }).strict(),
    plan: async (input, context) => {
      const schedule = await scheduleOf(context, input.schedule_id);
      return { title: `${schedule.name} for ${input.due_on} was paid`, href: "/money/recurring",
        run: async () => {
          const saved = checked(await context.supabase.rpc("record_recurring_occurrence", { p_assumption_id: input.schedule_id, p_assumption_version: input.schedule_version, p_scheduled_on: input.due_on, p_transaction_id: input.transaction_id, p_transaction_version: input.transaction_version, p_completes_occurrence: input.in_full }));
          const { id: settlement, version: settled } = z.object({ id, version: z.number() }).parse(saved);
          return { data: { payment_id: settlement }, undo: [{ rpc: "undo_recurring_occurrence", args: { p_settlement_id: settlement, p_version: settled } }] };
        } };
    } }),
};

const scenarioOf = async ({ supabase, workspace }: McpContext, scenarioId: string) =>
  found(await supabase.from("scenarios").select("name, version").eq("workspace_id", workspace.id).eq("id", scenarioId).is("removed_at", null).maybeSingle(), "Scenario");
const changeOf = async ({ supabase, workspace }: McpContext, changeId: string) =>
  found(await supabase.from("scenario_overrides").select("name, currency_code, amount_delta_minor::text, version, scenario_id").eq("workspace_id", workspace.id).eq("id", changeId).is("removed_at", null).maybeSingle(), "Scenario change");

export const forecast: McpArea = {
  scenarios_list: listTool({ description: "What-if scenarios and their changes. Evaluate one with forecast_evaluate and its scenarioId", input: noInput, scopes: ["planning"],
    run: async (_input, { supabase, workspace }) => {
      const [scenarios, changes] = await Promise.all([supabase.from("scenarios").select("id, name, description, version").eq("workspace_id", workspace.id).is("removed_at", null).order("created_at").limit(100),
        supabase.from("scenario_overrides").select("id, scenario_id, account_id, name, amount_delta_minor::text, currency_code, cadence, starts_on, ends_on, version").eq("workspace_id", workspace.id).is("removed_at", null).order("starts_on").limit(1000)]);
      const all = checked(changes);
      return { scenarios: checked(scenarios).map(scenario => ({ ...scenario, changes: all.filter(change => change.scenario_id === scenario.id) })) };
    } }),
  scenarios_create: writeTool({ description: "Start a what-if scenario. It changes no real record", input: z.object({ name: named }).strict(), scopes: ["planning"],
    plan: async ({ name }, context) => ({ title: `Add the scenario ${name}`,
      run: async requestId => {
        insertedOnce(await context.supabase.from("scenarios").insert({ id: requestId, workspace_id: context.workspace.id, name }));
        const { version: created } = await scenarioOf(context, requestId);
        return { data: { scenario_id: requestId, version: created }, href: `/plan?scenario=${requestId}`, undo: [{ tool: "scenarios_edit", input: { scenario_id: requestId, version: created, removed: true } }] };
      } }) }),
  scenarios_edit: writeTool({ description: "Rename, describe or remove a scenario", input: z.object({ scenario_id: id, version, name: named.optional(), description: z.string().trim().max(1000).optional(), removed: z.literal(true).optional() }).strict(), scopes: ["planning"], destructive: true,
    plan: async ({ scenario_id, version: expected, ...fields }, context) => {
      const current = await scenarioOf(context, scenario_id), patch = fields.removed ? { removed: true } : changed(fields);
      return { title: `${fields.removed ? "Remove" : "Change"} the scenario ${current.name}`, href: fields.removed ? "/plan" : `/plan?scenario=${scenario_id}`,
        run: async requestId => {
          done(await context.supabase.rpc("edit_scenario_record", { p_entity_type: "scenario", p_id: scenario_id, p_expected_version: expected, p_patch: patch, p_request_id: requestId }));
          return { data: { scenario_id }, undo: [await undoEvent(context, "undo_scenario_record", "scenario_events", requestId, "scenarios", scenario_id)] };
        } };
    } }),
  scenarios_add_change: writeTool({ description: "Add a what-if payment or income to a scenario", input: z.object({ scenario_id: id, account: byName, name: named, amount, direction, cadence, starts_on: day }).strict(), scopes: ["accounts", "planning"],
    plan: async (input, context) => {
      const scenario = await scenarioOf(context, input.scenario_id), account = await accountOf(context, input.account), value = signed(input.amount, account.currency_code, input.direction);
      return { title: `${scenario.name}: ${input.name} ${money(context, value, account.currency_code)} ${input.cadence}`, detail: `From ${input.starts_on}`, href: `/plan?scenario=${input.scenario_id}`,
        run: async requestId => {
          insertedOnce(await context.supabase.from("scenario_overrides").insert({ id: requestId, workspace_id: context.workspace.id, scenario_id: input.scenario_id, account_id: account.id, name: input.name, amount_delta_minor: value.toString(), currency_code: account.currency_code, cadence: input.cadence, starts_on: input.starts_on }));
          const { version: created } = await changeOf(context, requestId);
          return { data: { change_id: requestId, version: created }, undo: [{ tool: "scenarios_edit_change", input: { change_id: requestId, version: created, removed: true } }] };
        } };
    } }),
  scenarios_edit_change: writeTool({ description: "Change or remove a what-if payment", scopes: ["planning"], destructive: true,
    input: z.object({ change_id: id, version, name: named.optional(), amount: amount.optional(), direction: direction.optional(), cadence: cadence.optional(), starts_on: day.optional(), ends_on: orNull(day), removed: z.literal(true).optional() }).strict(),
    plan: async (input, context) => {
      const current = await changeOf(context, input.change_id);
      if (input.direction && !input.amount) throw new Error("Give the amount with its direction");
      const way = input.direction ?? (current.amount_delta_minor.startsWith("-") ? "out" : "in");
      const patch = input.removed ? { removed: true } : changed({ name: input.name, amount_delta_minor: input.amount ? signed(input.amount, current.currency_code, way).toString() : undefined, cadence: input.cadence, starts_on: input.starts_on, ends_on: input.ends_on });
      return { title: `${input.removed ? "Remove" : "Change"} ${current.name} in a scenario`, href: `/plan?scenario=${current.scenario_id}`,
        run: async requestId => {
          done(await context.supabase.rpc("edit_scenario_record", { p_entity_type: "override", p_id: input.change_id, p_expected_version: input.version, p_patch: patch, p_request_id: requestId }));
          return { data: { change_id: input.change_id }, undo: [await undoEvent(context, "undo_scenario_record", "scenario_events", requestId, "scenario_overrides", input.change_id)] };
        } };
    } }),
  forecast_settings: listTool({ description: "The forecast's safety buffer, estimated daily spending and uncertainty", input: noInput, scopes: ["planning"],
    run: async (_input, { supabase, workspace }) => {
      const saved = await supabase.from("forecast_preferences").select("currency_code, safety_buffer_minor::text, daily_spending_minor::text, uncertainty_bps, spending_account_id, spending_starts_on, version").eq("workspace_id", workspace.id).maybeSingle();
      done(saved);
      return saved.data ?? { ...defaultForecastPreferences(workspace.display_currency), version: 0 };
    } }),
  forecast_edit_settings: writeTool({ description: "Change the forecast's safety buffer, estimated daily spending or uncertainty", scopes: ["planning"],
    input: z.object({ version, safety_buffer: amount.optional(), daily_spending: amount.optional(), spending_account: orNull(byName), spending_starts_on: orNull(day), uncertainty_percent: z.number().min(0).max(100).multipleOf(0.01).optional() }).strict(),
    plan: async (input, context) => {
      const { supabase, workspace } = context, saved = await supabase.from("forecast_preferences").select("currency_code, safety_buffer_minor::text, daily_spending_minor::text, uncertainty_bps, spending_account_id, spending_starts_on").eq("workspace_id", workspace.id).maybeSingle();
      done(saved);
      const current = saved.data ?? defaultForecastPreferences(workspace.display_currency), code = current.currency_code;
      const patch = changed({ safety_buffer_minor: input.safety_buffer === undefined ? undefined : minor(input.safety_buffer, code).toString(), daily_spending_minor: input.daily_spending === undefined ? undefined : minor(input.daily_spending, code).toString(),
        uncertainty_bps: input.uncertainty_percent === undefined ? undefined : Math.round(input.uncertainty_percent * 100), spending_account_id: input.spending_account ? (await accountOf(context, input.spending_account, code)).id : input.spending_account, spending_starts_on: input.spending_starts_on });
      const record = forecastPreferencesSchema.parse({ ...current, ...patch });
      return { title: "Change the forecast settings", detail: [`Buffer ${money(context, record.safety_buffer_minor, code)}`, `${money(context, record.daily_spending_minor, code)} a day`].join(" · "), href: "/plan",
        run: async requestId => {
          const result = z.object({ eventId: id, version: z.number() }).parse(checked(await supabase.rpc("edit_forecast_preferences", { p_workspace_id: workspace.id, p_record: record, p_expected_version: input.version, p_request_id: requestId })));
          return { data: { version: result.version }, undo: [{ rpc: "undo_forecast_preferences", args: { p_event_id: result.eventId, p_expected_version: result.version } }] };
        } };
    } }),
  rates_list: listTool({ description: "Saved exchange rates, newest first", input: listInput.extend({ from_currency: currency.optional(), to_currency: currency.optional() }), scopes: ["transactions"],
    run: async (input, { supabase, workspace }) => {
      const { rows, nextCursor } = await page(input, (from, to) => {
        let query = supabase.from("fx_rates").select("id, from_currency, to_currency, rate_text, rate_date, source").eq("workspace_id", workspace.id);
        if (input.from_currency) query = query.eq("from_currency", input.from_currency);
        if (input.to_currency) query = query.eq("to_currency", input.to_currency);
        return query.order("rate_date", { ascending: false }).order("id").range(from, to);
      });
      return { display_currency: workspace.display_currency, rates: rows, nextCursor };
    } }),
  rates_add: writeTool({ description: "Save an exchange rate for a day. A saved rate stays as evidence and cannot be removed", input: z.object({ from_currency: currency, to_currency: currency, rate: z.string().trim().max(40).regex(/^\d+(\.\d+)?$/).refine(value => /[1-9]/.test(value), "The rate must be above zero").describe("Decimal text, e.g. 1.0832"), date: day, source: named.default("manual") }).strict(), scopes: ["transactions"],
    plan: async (input, context) => {
      if (input.from_currency === input.to_currency) throw new Error("A rate needs two different currencies");
      minor("0", input.from_currency); minor("0", input.to_currency); notInFuture(context, input.date);
      return { title: `1 ${input.from_currency} = ${input.rate} ${input.to_currency} on ${input.date}`, detail: input.source, href: "/plan/currency",
        run: async requestId => {
          insertedOnce(await context.supabase.from("fx_rates").insert({ id: requestId, workspace_id: context.workspace.id, from_currency: input.from_currency, to_currency: input.to_currency, rate_text: input.rate, rate_date: input.date, source: input.source }), "A rate for this pair and day is already saved");
          return { data: { rate_id: requestId } };
        } };
    } }),
  currency_set_display: writeTool({ description: "Choose the currency totals are shown in", input: z.object({ currency }).strict(), scopes: [],
    plan: async (input, { supabase, workspace }) => {
      minor("0", input.currency);
      return { title: `Show totals in ${input.currency}`, href: "/plan/currency",
        run: async () => {
          done(await supabase.from("workspaces").update({ display_currency: input.currency }).eq("id", workspace.id));
          return { undo: [{ tool: "currency_set_display", input: { currency: workspace.display_currency } }] };
        } };
    } }),
};
