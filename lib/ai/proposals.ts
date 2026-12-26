import { z } from "zod";
import { displayFormat } from "@/lib/display-format";
import type { SupabaseClient } from "@supabase/supabase-js";
import { calendarDate, daysBefore } from "@/lib/finance/calendar";
import { formatMoney, formatInputAmount } from "@/lib/finance/format";
import { minorDigits } from "@/lib/finance/fx";
import { wealthAmount } from "@/lib/finance/wealth";
import { loadBalanceEvidence, resolveBalances } from "@/lib/finance/balances";
import { iouCreateSchema } from "@/lib/finance/shared-expenses";
import type { ReadonlyDb } from "@/lib/database";
import { setMemory, SOURCES, SOURCE_LABEL, loadDecisions, loadMemory, loadNames } from "@/lib/organize/load";
import { recurringCadences } from "@/lib/finance/cadences";
import { expandSchedule } from "@/lib/finance/model";
import { loadMoveQuestionPayments } from "@/lib/finance/own-transfers";
import { stillRunning, createSchedule, decideSeries, editSchedule, removeSchedule, scheduleFields, seriesSchema, type ScheduleFields, type SeriesDecision, loadSuggestions, olderRuns, priceChanges, rankSuggestions, seriesDecision } from "@/lib/finance/recurring";
import { logWarn } from "@/lib/log";
import { absMinor } from "@/lib/finance/minor";

const currency = z.string().regex(/^[A-Z]{3}$/);
export const payloadSchemas = {
  budget: z.object({ categoryId: z.uuid(), currencyCode: currency, limitMinor: z.string().regex(/^[1-9]\d{0,17}$/) }).strict(),
  finding: z.object({ severity: z.enum(["high", "medium", "low"]), transactionIds: z.array(z.uuid()).max(50) }).strict(),
};

type Context = { supabase: SupabaseClient; workspace: { id: string; timezone: string; locale: string }; chatRequestId?: string };
export const balanceInputSchema = z.object({
  account: z.string().trim().min(1).max(120).optional().describe("The account's name, e.g. 'Wallet EUR'. Omit for cash: the currency's single cash account, or a new Cash account when there is none"),
  amount: z.string().trim().regex(/^-?\d{1,15}(\.\d{1,4})?$/).describe("The balance as a decimal, e.g. 115 or 1250.40"),
  currency: z.string().regex(/^[A-Z]{3}$/),
  asOf: z.iso.date().optional().describe("The date the balance was true; defaults to today"),
}).strict();
const balanceSetSchema = z.object({
  accountId: z.uuid().nullable(), amountMinor: z.string().regex(/^-?\d{1,18}$/), currencyCode: z.string().regex(/^[A-Z]{3}$/), asOf: z.iso.date(),
}).strict();
export async function proposeBalance({ supabase, workspace, chatRequestId }: Context, input: z.infer<typeof balanceInputSchema>) {
  minorDigits(input.currency);
  const today = calendarDate(new Date(), workspace.timezone);
  const asOf = input.asOf ?? today;
  if (asOf > today) throw new Error("The date cannot be in the future");
  const accounts = await liveAccounts(supabase, workspace.id, input.currency);
  const word = input.account?.toLocaleLowerCase("en");
  const cash = accounts.filter(account => account.type === "cash");
  const pool = word ? accounts.filter(account => account.name.toLocaleLowerCase("en").includes(word)) : cash;
  const createCash = !word && cash.length === 0;
  if (!createCash && pool.length !== 1) throw new Error(word ? `No single ${input.currency} account matches "${input.account}"` : `Name the ${input.currency} account whose balance this is`);
  const account = pool[0];
  const payload = balanceSetSchema.parse({ accountId: account?.id ?? null, amountMinor: wealthAmount(input.amount, input.currency).toString(), currencyCode: input.currency, asOf });
  const amount = formatMoney(payload.amountMinor, payload.currencyCode, workspace.locale);
  const title = (account ? `Set ${account.name} balance to ${amount}` : `Create a Cash ${input.currency} account and set its balance to ${amount}`).slice(0, 200);
  const { data, error } = await supabase.from("agent_proposals").insert({ workspace_id: workspace.id, agent: "chat", kind: "balance_set", ...(chatRequestId ? { chat_request_id: chatRequestId } : {}), 
    conflict_key: `balance_set:${crypto.randomUUID()}`, title, detail: asOf === today ? "Today" : displayFormat(workspace.locale).date(asOf), payload, confidence: 100 }).select("id").single();
  if (error) throw new Error(error.message);
  return { proposalId: data.id as string, title };
}
export async function applyBalanceProposal({ supabase, workspace }: Context, proposalId: string, payload: unknown) {
  const parsed = balanceSetSchema.parse(payload);
  let accountId = parsed.accountId, createdAccount = false;
  if (accountId) {
    const account = await supabase.from("accounts").select("currency_code").eq("workspace_id", workspace.id).eq("id", accountId).is("archived_at", null).maybeSingle();
    if (account.error || !account.data) throw new Error("Account not found");
    if (account.data.currency_code !== parsed.currencyCode) throw new Error(`Choose an account in ${parsed.currencyCode}`);
  } else {
    const created = await supabase.from("accounts").insert({ workspace_id: workspace.id, name: "Cash", type: "cash", currency_code: parsed.currencyCode }).select("id").single();
    if (created.error) throw new Error(created.error.message);
    accountId = created.data.id as string; createdAccount = true;
  }
  const latest = await supabase.from("balance_snapshots").select("id, version").eq("workspace_id", workspace.id).eq("account_id", accountId)
    .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle();
  if (latest.error) throw new Error(latest.error.message);
  const { error } = await supabase.rpc("record_manual_balance", { p_account_id: accountId, p_amount_minor: parsed.amountMinor, p_date: parsed.asOf,
    p_reviewed: false, p_covered_transactions: null, p_expected_snapshot_id: latest.data?.id ?? null, p_expected_version: latest.data?.version ?? 0, p_request_id: proposalId });
  if (error) throw new Error(error.message);
  return { href: "/money/accounts", undo: "Undo the balance on Accounts", accountId, createdAccount };
}

type CashProposalContext = { supabase: SupabaseClient; workspace: { id: string; timezone: string; locale: string } };
export const cashWithdrawalSchema = z.object({ transactionId: z.uuid(), amountMinor: z.string().regex(/^[1-9]\d{0,17}$/), currencyCode: z.string().regex(/^[A-Z]{3}$/), date: z.iso.date() }).strict();
export async function cashAccountOptions(supabase: SupabaseClient, workspaceId: string, payload: unknown) {
  const parsed = cashWithdrawalSchema.parse(payload);
  const cash = (await liveAccounts(supabase, workspaceId, parsed.currencyCode)).filter(account => account.type === "cash");
  return { accounts: cash.map(({ id, name }) => ({ id, name })), selected: cash.length === 1 ? cash[0].id : null, createsCash: cash.length === 0 };
}
export async function applyCashWithdrawal({ supabase, workspace }: CashProposalContext, proposalId: string, payload: unknown, accountOverride?: string) {
  const parsed = cashWithdrawalSchema.parse(payload);
  const bank = await supabase.from("transactions").select("status, amount_minor::text, currency_code").eq("workspace_id", workspace.id).eq("id", parsed.transactionId).maybeSingle();
  if (bank.error || !bank.data || bank.data.status !== "posted" || bank.data.currency_code !== parsed.currencyCode || BigInt(bank.data.amount_minor) !== -BigInt(parsed.amountMinor))
    throw new Error("The withdrawal changed since this card was made");
  const options = await cashAccountOptions(supabase, workspace.id, parsed);
  let accountId = accountOverride ?? options.selected, createdAccount = false;
  if (accountId && !options.accounts.some(account => account.id === accountId)) throw new Error("Choose a Cash account");
  if (!accountId) {
    if (options.accounts.length) throw new Error("Choose a Cash account");
    const created = await supabase.from("accounts").insert({ workspace_id: workspace.id, name: "Cash", type: "cash", currency_code: parsed.currencyCode }).select("id").single();
    if (created.error) throw new Error(created.error.message);
    accountId = created.data.id as string; createdAccount = true;
  }
  const balance = async () => {
    const evidence = await loadBalanceEvidence(supabase, workspace.id, new Date().toISOString());
    return resolveBalances(evidence.accounts.filter(account => account.id === accountId), evidence.snapshots, evidence.ledger, evidence.asOf, workspace.timezone)[0]?.balance ?? null;
  };
  const before = await balance();
  const entry = await supabase.rpc("create_manual_transaction", { p_account_id: accountId, p_posted_on: parsed.date, p_description: "Cash withdrawn from the bank", p_amount_minor: parsed.amountMinor,
    p_status: "posted", p_category_id: null, p_note: "Added from a cash withdrawal card", p_request_id: proposalId });
  if (entry.error) throw new Error(entry.error.message);
  const row = await supabase.from("transactions").select("id, kind, version").eq("id", entry.data.id).single();
  if (row.error) throw new Error(row.error.message);
  if (row.data.kind === "ordinary") {
    const marked = await supabase.rpc("mark_own_named_transfer", { p_transaction_id: row.data.id, p_expected_version: row.data.version, p_kind: "cash" });
    if (marked.error) throw new Error(marked.error.message);
  }
  const record = async (amount: string, date: string) => {
    const latest = await supabase.from("balance_snapshots").select("id, version").eq("workspace_id", workspace.id).eq("account_id", accountId).order("created_at", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle();
    if (latest.error) throw new Error(latest.error.message);
    const saved = await supabase.rpc("record_manual_balance", { p_account_id: accountId, p_amount_minor: amount, p_date: date, p_reviewed: false, p_covered_transactions: null,
      p_expected_snapshot_id: latest.data?.id ?? null, p_expected_version: latest.data?.version ?? 0, p_request_id: crypto.randomUUID() });
    if (saved.error) throw new Error(saved.error.message);
    return z.object({ snapshotId: z.uuid() }).parse(saved.data).snapshotId;
  };
  let snapshotId: string | null = null;
  if (before?.amount_minor == null) snapshotId = await record("0", daysBefore(parsed.date, 1));
  else {
    const after = await balance(), expected = BigInt(before.amount_minor) + BigInt(parsed.amountMinor);
    if (after?.amount_minor !== expected.toString()) snapshotId = await record(expected.toString(), calendarDate(new Date(), workspace.timezone));
  }
  return { href: "/money/accounts", undo: "Undo on the card", accountId, createdAccount, snapshotId };
}

type IouProposalContext = { supabase: SupabaseClient; workspace: { id: string; timezone: string; locale: string }; chatRequestId?: string };
export const iouInputSchema = z.object({ direction: z.enum(["lent", "borrowed"]).describe("lent: the user gave money to the person; borrowed: the user received money from the person"),
  person: z.string().trim().min(1).max(100), amount: z.string().trim().regex(/^\d{1,15}(\.\d{1,4})?$/).describe("Positive decimal amount, e.g. 500 or 12.50"),
  currency: z.string().regex(/^[A-Z]{3}$/), date: z.iso.date().optional().describe("When the money changed hands; defaults to today") }).strict();
const sentence = (direction: "lent" | "borrowed", person: string, amount: string) => direction === "lent" ? `${person} owes you ${amount}` : `You owe ${person} ${amount}`;
const firstName = (person: string) => person.normalize("NFD").replace(/\p{M}/gu, "").trim().toLowerCase().split(/\s+/)[0];
export async function proposeIou({ supabase, workspace, chatRequestId }: IouProposalContext, input: z.infer<typeof iouInputSchema>, earlier: string[] = []) {
  minorDigits(input.currency);
  const today = calendarDate(new Date(), workspace.timezone);
  const payload = iouCreateSchema.parse({ direction: input.direction, person: input.person, currencyCode: input.currency, date: input.date ?? today,
    amountMinor: wealthAmount(input.amount, input.currency).toString() });
  if (payload.date > today) throw new Error("The date cannot be in the future");
  const formatted = formatMoney(payload.amountMinor, payload.currencyCode, workspace.locale);
  const { data, error } = await supabase.from("agent_proposals").insert({ workspace_id: workspace.id, agent: "chat", kind: "iou_create", ...(chatRequestId ? { chat_request_id: chatRequestId } : {}),  conflict_key: `iou_create:${crypto.randomUUID()}`,
    title: sentence(payload.direction, payload.person, formatted), detail: `${payload.direction === "lent" ? "Lent" : "Borrowed"} on ${displayFormat(workspace.locale).date(payload.date)}. Added to Wealth and net worth once you accept.`,
    payload, confidence: 100 }).select("id").single();
  if (error) throw new Error(error.message);
  let replaced = 0;
  if (earlier.length) {
    const open = await supabase.from("agent_proposals").select("id, payload").eq("workspace_id", workspace.id).is("run_id", null).eq("kind", "iou_create")
      .in("status", ["proposed", "failed"]).in("id", earlier);
    if (open.error) throw new Error(open.error.message);
    const same = (open.data ?? []).filter(row => row.payload?.direction === payload.direction && firstName(String(row.payload?.person ?? "")) === firstName(payload.person)).map(row => row.id as string);
    if (same.length) {
      const dismissed = await supabase.from("agent_proposals").update({ status: "rejected", decided_at: new Date().toISOString() }).eq("workspace_id", workspace.id).in("id", same).in("status", ["proposed", "failed"]);
      if (dismissed.error) throw new Error(dismissed.error.message);
      replaced = same.length;
    }
  }
  return { proposalId: data.id as string, title: sentence(payload.direction, payload.person, formatted), replaced };
}

type OrganizeProposalContext = { supabase: SupabaseClient; workspace: { id: string; timezone: string; locale: string }; chatRequestId?: string };
export const organizeReviewSchema = z.object({
  view: z.enum(["decisions", "memory"]).describe("decisions: rows it, a rule, a confirmed payee or the bank's data labelled; memory: what the owner told it each payee is"),
  source: z.enum(SOURCES).optional().describe("decisions only: who labelled the rows"),
}).strict();
export async function organizeReview({ supabase, workspace }: Omit<OrganizeProposalContext, "supabase"> & { supabase: ReadonlyDb }, input: z.infer<typeof organizeReviewSchema>) {
  const names = await loadNames(supabase, workspace.id);
  if (input.view === "memory") {
    const memory = await loadMemory(supabase, workspace.id);
    return { memory: memory.slice(0, 50).map(item => ({ memoryId: item.id, identityId: item.identityId, payee: item.identityName, category: item.categoryId && names.categories.get(item.categoryId), merchant: item.merchantId && names.merchants.get(item.merchantId),
      purpose: item.purpose, saidBy: item.source === "owner" ? "owner" : "organizer", rows: item.covered })) };
  }
  const { decisions, total } = await loadDecisions(supabase, workspace.id, { source: input.source, pageSize: 30 });
  return { total, showing: decisions.length, decisions: decisions.map(row => ({ id: row.id, identityId: row.identity_id, date: row.posted_on, description: row.description, amountFormatted: formatMoney(row.amount_minor, row.currency_code, workspace.locale),
    category: row.category_id && names.categories.get(row.category_id), merchant: row.merchant_id && names.merchants.get(row.merchant_id), decidedBy: SOURCE_LABEL[row.source], confidence: row.ai_confidence, reason: row.ai_reason })) };
}
export const organizeInputSchema = z.object({
  identityId: z.uuid().describe("The payee's id from organize_review"),
  category: z.string().trim().min(1).max(100).optional().describe("An existing category's name"),
  merchant: z.string().trim().min(1).max(100).optional().describe("An existing merchant's name"),
}).strict().refine(input => input.category || input.merchant, "Give a category or a merchant");
const organizeAnswerSchema = z.object({ identityId: z.uuid(), categoryId: z.uuid().nullable(), merchantId: z.uuid().nullable() }).strict();
const named = <T extends { id: string; name: string }>(list: T[], text: string | undefined, what: string) => {
  if (!text) return null;
  const match = list.find(item => item.name.toLocaleLowerCase("en") === text.toLocaleLowerCase("en"));
  if (!match) throw new Error(`There is no ${what} called "${text}". Only existing ones can be used; tell the owner to add it first.`);
  return match;
};
export async function proposeOrganizeAnswer({ supabase, workspace, chatRequestId }: OrganizeProposalContext, input: z.infer<typeof organizeInputSchema>) {
  const [names, identity] = await Promise.all([loadNames(supabase, workspace.id),
    supabase.from("organize_identities").select("display_name").eq("workspace_id", workspace.id).eq("id", input.identityId).maybeSingle()]);
  if (identity.error || !identity.data) throw new Error("Payee not found");
  const category = named(names.categoryList, input.category, "category"), merchant = named(names.merchantList, input.merchant, "merchant");
  const payload = organizeAnswerSchema.parse({ identityId: input.identityId, categoryId: category?.id ?? null, merchantId: merchant?.id ?? null });
  const who = String(identity.data.display_name);
  const title = `Label ${who} as ${[category?.name, merchant?.name].filter(Boolean).join(" · ")}`.slice(0, 200);
  const detail = "Applies to its rows that are blank or labelled by the AI, and is remembered for its future payments.";
  const { data, error } = await supabase.from("agent_proposals").insert({ workspace_id: workspace.id, agent: "chat", kind: "organize_answer", ...(chatRequestId ? { chat_request_id: chatRequestId } : {}),
    conflict_key: `organize_answer:${crypto.randomUUID()}`, title, detail, payload, confidence: 100 }).select("id").single();
  if (error) throw new Error(error.message);
  return { proposalId: data.id as string, title };
}
export async function applyOrganizeAnswer({ supabase }: OrganizeProposalContext, payload: unknown) {
  const parsed = organizeAnswerSchema.parse(payload);
  await setMemory(supabase, { identityId: parsed.identityId, categoryId: parsed.categoryId, merchantId: parsed.merchantId, applyToExisting: true });
  return { href: "/money/organize?tab=memory", undo: "Undo from the transactions" };
}

const supersededRunsAreAlreadyHiddenFromPending = () => undefined;
type RecurringProposalContext = { supabase: SupabaseClient; workspace: { id: string; timezone: string; locale: string }; chatRequestId?: string };
type ReadonlyContext = Omit<RecurringProposalContext, "supabase"> & { supabase: ReadonlyDb };
export const recurringInputSchema = z.object({
  action: z.enum(["add", "change", "remove", "confirm"]).describe("add a new schedule, change or remove an existing one, or confirm a detected suggestion"),
  target: z.string().trim().min(1).max(200).optional().describe("For change/remove: the schedule's name or id. For confirm: the suggestion's label or id from recurring_list"),
  name: z.string().trim().min(1).max(120).optional(),
  amount: z.string().trim().regex(/^\d{1,15}(\.\d{1,4})?$/).optional().describe("Positive decimal amount per payment, e.g. 12.99"),
  direction: z.enum(["out", "in"]).optional().describe("out for bills and subscriptions, in for salary or other income"),
  currency: z.string().regex(/^[A-Z]{3}$/).optional().describe("Needed for add"),
  cadence: z.enum(recurringCadences).optional(),
  nextDate: z.iso.date().optional().describe("The next date it is paid or received"),
  category: z.string().trim().max(100).optional().describe("e.g. Job, Rent, Subscriptions; empty string clears it"),
  account: z.string().trim().min(1).max(120).optional().describe("Account name for add; omit when the currency has one account"),
}).strict();
const recurringEditSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("add"), accountId: z.uuid(), fields: scheduleFields }).strict(),
  z.object({ action: z.literal("change"), assumptionId: z.uuid(), changes: scheduleFields.partial() }).strict(),
  z.object({ action: z.literal("remove"), assumptionId: z.uuid() }).strict(),
  z.object({ action: z.literal("confirm"), series: seriesSchema, changes: scheduleFields.partial() }).strict(),
]);
type Schedule = { id: string; version: number; name: string; amount_minor: string; currency_code: string; cadence: string; starts_on: string; schedule_anchor_on: string | null; account_id: string | null; category: { name: string } | null };
async function activeSchedules({ supabase, workspace }: ReadonlyContext) {
  const { data, error } = await supabase.from("financial_assumptions").select("id, version, name, amount_minor::text, currency_code, cadence, starts_on, schedule_anchor_on, account_id, category:categories(name)")
    .eq("workspace_id", workspace.id).eq("confirmed", true).eq("enabled", true).is("removed_at", null).in("cadence", recurringCadences).order("name").limit(500).overrideTypes<Schedule[], { merge: false }>();
  if (error) throw new Error(error.message);
  return data ?? [];
}
function pick<T extends { id: string; name: string }>(items: T[], target: string | undefined, what: string) {
  if (!target) throw new Error(`Say which ${what}`);
  const word = target.toLocaleLowerCase("en");
  const exact = items.filter(item => item.id === target || item.name.toLocaleLowerCase("en") === word);
  const found = exact.length ? exact : items.filter(item => item.name.toLocaleLowerCase("en").includes(word));
  if (found.length !== 1) throw new Error(found.length ? `Several ${what}s match "${target}": ${found.map(item => item.name).join(", ")}` : `No ${what} matches "${target}"`);
  return found[0];
}
export async function listRecurring(context: ReadonlyContext) {
  const today = calendarDate(new Date(), context.workspace.timezone);
  const money = (minor: string | bigint, currency: string) => formatMoney(minor, currency, context.workspace.locale);
  const [schedules, suggestions] = await Promise.all([activeSchedules(context), loadSuggestions(context.supabase, context.workspace)]);
  return {
    schedules: schedules.map(item => ({ id: item.id, version: item.version, name: item.name, amount: money(item.amount_minor, item.currency_code), amount_minor: item.amount_minor, currency_code: item.currency_code, direction: item.amount_minor.startsWith("-") ? "out" : "in",
      cadence: item.cadence, next: expandSchedule({ ...item, account_id: item.account_id ?? "unassigned", ends_on: null }, today, 400)[0]?.date ?? null, category: item.category?.name ?? null })).toSorted((a, b) => (a.next ?? "9999").localeCompare(b.next ?? "9999")),
    suggestions: suggestions.pending.filter(item => item.related.length <= 1).map(({ series }) => ({ id: series.runAnchorId, label: series.label, cadence: series.cadence,
      amount: series.amountMinMinor === series.amountMaxMinor ? money(series.amountMinMinor, series.currencyCode) : `${money(series.amountMinMinor, series.currencyCode)} to ${money(series.amountMaxMinor, series.currencyCode)}`,
      amount_min_minor: series.amountMinMinor.toString(), amount_max_minor: series.amountMaxMinor.toString(), currency_code: series.currencyCode,
      direction: series.amountMinMinor < 0n ? "out" : "in", occurrences: series.occurrences })),
  };
}
function signed(amount: string, currency: string, direction: "out" | "in") {
  const minor = wealthAmount(amount, currency);
  if (minor <= 0n) throw new Error("The amount must be above zero");
  return (direction === "out" ? -minor : minor).toString();
}
export async function proposeRecurring(context: RecurringProposalContext, input: z.infer<typeof recurringInputSchema>) {
  const { supabase, workspace } = context;
  const money = (minor: string, currency: string) => formatMoney(minor, currency, workspace.locale);
  const describe = (fields: Partial<ScheduleFields>, currency: string) => [
    fields.amountMinor && `${money(fields.amountMinor.replace("-", ""), currency)} ${fields.amountMinor.startsWith("-") ? "going out" : "coming in"}`,
    fields.cadence, fields.startsOn && `next on ${fields.startsOn}`, fields.category !== undefined && (fields.category ? `category ${fields.category}` : "no category"),
  ].filter(Boolean).join(", ");
  const changes = (currency: string, currentMinor?: string): Partial<ScheduleFields> => {
    const direction = input.direction ?? (currentMinor && !currentMinor.startsWith("-") ? "in" : "out");
    const current = currentMinor?.replace("-", "");
    const amountMinor = input.amount ? signed(input.amount, currency, direction) : input.direction && current ? (direction === "out" ? `-${current}` : current) : undefined;
    const fields = { name: input.name, cadence: input.cadence, startsOn: input.nextDate, amountMinor, category: input.category === undefined ? undefined : input.category || null };
    return scheduleFields.partial().parse(Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)));
  };
  let payload: z.infer<typeof recurringEditSchema>, title: string;
  if (input.action === "add") {
    if (!input.name || !input.amount || !input.currency) throw new Error("Adding needs a name, an amount and a currency");
    const accounts = await liveAccounts(supabase, workspace.id, input.currency);
    const word = input.account?.toLocaleLowerCase("en");
    const pool = word ? accounts.filter(account => account.name.toLocaleLowerCase("en").includes(word)) : accounts;
    if (pool.length !== 1) throw new Error(pool.length ? `Name the ${input.currency} account: ${pool.map(account => account.name).join(", ")}` : `No ${input.currency} account${word ? ` matches "${input.account}"` : ""}`);
    const fields = scheduleFields.parse({ name: input.name, amountMinor: signed(input.amount, input.currency, input.direction ?? "out"), cadence: input.cadence ?? "monthly",
      startsOn: input.nextDate ?? calendarDate(new Date(), workspace.timezone), category: input.category || null });
    payload = { action: "add", accountId: pool[0].id, fields };
    title = `Add recurring ${fields.name}: ${describe(fields, input.currency)}`;
  } else if (input.action === "confirm") {
    const { pending } = await loadSuggestions(supabase, workspace);
    const candidates = pending.filter(item => item.related.length <= 1).map(item => ({ ...item, id: item.series.runAnchorId, name: item.series.label }));
    const chosen = pick(candidates, input.target, "suggestion");
    const series = seriesDecision(chosen);
    const edits = changes(series.currencyCode, chosen.evidence.at(-1)?.amount_minor);
    payload = { action: "confirm", series, changes: edits };
    title = `Confirm ${chosen.name} as recurring (${series.cadence})${Object.keys(edits).length ? `: ${describe(edits, series.currencyCode)}` : ""}`;
  } else {
    const schedule = pick(await activeSchedules(context), input.target, "recurring payment");
    if (input.action === "remove") {
      payload = { action: "remove", assumptionId: schedule.id };
      title = `Remove ${schedule.name} from recurring`;
    } else {
      const edits = changes(schedule.currency_code, schedule.amount_minor);
      if (!Object.keys(edits).length) throw new Error("Say what to change: name, amount, direction, cadence, next date or category");
      payload = { action: "change", assumptionId: schedule.id, changes: edits };
      title = `Change ${schedule.name}: ${[edits.name && `rename to ${edits.name}`, describe(edits, schedule.currency_code)].filter(Boolean).join(", ")}`;
    }
  }
  const { data, error } = await supabase.from("agent_proposals").insert({ workspace_id: workspace.id, agent: "chat", kind: "recurring_edit", ...(context.chatRequestId ? { chat_request_id: context.chatRequestId } : {}),
    conflict_key: `recurring_edit:${crypto.randomUUID()}`, title: title.slice(0, 200), detail: "Recurring payments", payload: recurringEditSchema.parse(payload), confidence: 100 }).select("id").single();
  if (error) throw new Error(error.message);
  return { proposalId: data.id as string, title };
}
const STALE_DISMISS_ERROR = /^(Source changed|Evidence not found|Source not eligible|Sources do not|Anchor or amount|Account not found|Account currency changed|Account changed|Sources already belong|Sources overlap|Original anchor)/;
export async function decideCurrentSeries(context: RecurringProposalContext, stored: SeriesDecision, decision: "confirmed" | "dismissed", changes: Partial<ScheduleFields> = {}, requestId?: string) {
  const { candidates, superseded } = await loadSuggestions(context.supabase, context.workspace);
  const found = candidates.find(item => item.series.accountId === stored.accountId && item.series.runAnchorId === stored.runAnchorId && item.series.cadence === stored.cadence);
  await decideSeries(context, found ? seriesDecision(found) : stored, decision, changes, requestId);
  for (const older of found ? olderRuns(superseded, found) : []) await decideSeries(context, seriesDecision(older), "dismissed").catch(supersededRunsAreAlreadyHiddenFromPending);
}
export async function applyRecurringProposal(context: RecurringProposalContext, proposalId: string, payload: unknown, edits: Partial<ScheduleFields> = {}) {
  const parsed = recurringEditSchema.parse(payload);
  if (parsed.action === "add") await createSchedule(context, parsed.accountId, parsed.fields);
  else if (parsed.action === "change") await editSchedule(context, parsed.assumptionId, parsed.changes, proposalId);
  else if (parsed.action === "remove") await removeSchedule(context, parsed.assumptionId, proposalId);
  else await decideCurrentSeries(context, parsed.series, "confirmed", { ...parsed.changes, ...edits }, proposalId);
  return { href: "/money/recurring", undo: parsed.action === "add" ? "Remove it on the Recurring page" : "Undo the change in Plan history" };
}
export async function dismissRecurringProposal(context: RecurringProposalContext, proposalId: string, payload: unknown) {
  const parsed = recurringEditSchema.parse(payload);
  if (parsed.action !== "confirm") return;
  const { candidates, superseded } = await loadSuggestions(context.supabase, context.workspace);
  const found = candidates.find(item => item.series.accountId === parsed.series.accountId && item.series.runAnchorId === parsed.series.runAnchorId && item.series.cadence === parsed.series.cadence);
  if (found?.status === "dismissed") return;
  try {
    await decideSeries(context, found ? seriesDecision(found) : parsed.series, "dismissed", {}, proposalId);
  } catch (cause) {
    if (!found && cause instanceof Error && STALE_DISMISS_ERROR.test(cause.message)) return;
    throw cause;
  }
  for (const older of found ? olderRuns(superseded, found) : []) await decideSeries(context, seriesDecision(older), "dismissed").catch(supersededRunsAreAlreadyHiddenFromPending);
}
export type RecurringCardDetails = {
  name: string; amount: string; direction: "out" | "in"; cadence: string; startsOn: string; category: string; currencyCode: string; planned: string | null;
  transactions: { id: string; date: string; description: string; amountMinor: string }[];
};
export async function recurringCardDetails(context: RecurringProposalContext, proposals: { id: string; payload: unknown }[]): Promise<Record<string, RecurringCardDetails | null>> {
  const { candidates } = await loadSuggestions(context.supabase, context.workspace);
  const today = calendarDate(new Date(), context.workspace.timezone);
  return Object.fromEntries(proposals.map(({ id, payload }) => {
    const parsed = recurringEditSchema.safeParse(payload);
    if (!parsed.success || parsed.data.action !== "confirm") return [id, null];
    const { series: stored, changes } = parsed.data;
    const found = candidates.find(item => item.series.accountId === stored.accountId && item.series.runAnchorId === stored.runAnchorId && item.series.cadence === stored.cadence);
    if (!found) return [id, null];
    const { series, evidence, assumption, twin } = found;
    const latest = evidence.at(-1);
    const amount = BigInt(changes.amountMinor ?? latest?.amount_minor ?? series.amountMaxMinor);
    const next = latest ? expandSchedule({ account_id: series.accountId, amount_minor: amount.toString(), currency_code: series.currencyCode, cadence: series.cadence,
      starts_on: latest.posted_on, ends_on: null, schedule_anchor_on: series.anchorDate }, today, 400)[0]?.date : undefined;
    const details: RecurringCardDetails = { name: assumption?.name ?? series.label, amount: formatInputAmount(absMinor(amount), series.currencyCode),
      direction: amount < 0n ? "out" : "in", cadence: series.cadence, startsOn: next ?? today, category: assumption?.category?.name ?? "", currencyCode: series.currencyCode, planned: twin?.name ?? null,
      transactions: evidence.slice(-12).reverse().map(row => ({ id: row.id, date: row.posted_on, description: row.description, amountMinor: row.amount_minor })) };
    return [id, details];
  }));
}
const AUTO = ["recurring_new:", "recurring_price:"];
const MAX_NEW = 10;
export async function syncRecurringProposals(context: RecurringProposalContext): Promise<boolean> {
  const { supabase, workspace } = context;
  const [suggestions, maybeOwn] = await Promise.all([loadSuggestions(supabase, workspace), loadMoveQuestionPayments(supabase, workspace.id)]);
  if (suggestions.queryError || suggestions.storedError || suggestions.detectError) return false;
  const money = (minor: string | bigint, currency: string) => formatMoney(minor, currency, workspace.locale);
  const today = calendarDate(new Date(), workspace.timezone);
  const { likely, sure: steady } = rankSuggestions(suggestions.pending.filter(item => item.related.length <= 1 && !item.evidence.some(row => maybeOwn.has(row.id)) && stillRunning(item.series, item.evidence.at(-1)?.posted_on ?? "", today)));
  const sure = steady.filter(item => !item.twin);
  const added = new Set(sure.map(item => item.series.runAnchorId));
  const wanted = [
    ...priceChanges(suggestions.candidates).map(({ series, evidence, schedule, latest }) => {
      return { conflict_key: `recurring_price:${latest.id}`, title: `${schedule.name} changed to ${money(latest.amount_minor, series.currencyCode)}`.slice(0, 200),
        detail: `Was ${money(schedule.amount_minor, series.currencyCode)} · charged ${money(latest.amount_minor, series.currencyCode)} on ${displayFormat(workspace.locale).date(latest.posted_on)}`,
        payload: { action: "confirm" as const, series: seriesDecision({ series, evidence }), changes: { amountMinor: latest.amount_minor } } };
    }),
    ...likely.filter(item => !added.has(item.series.runAnchorId)).slice(0, MAX_NEW).concat(sure).map(({ series, evidence, twin }) => {
      const latest = evidence.at(-1)?.amount_minor ?? series.amountMaxMinor.toString();
      return { conflict_key: `recurring_new:${series.runAnchorId}:${series.cadence}`, title: `${series.label} · ${money(latest, series.currencyCode)} ${series.cadence}`.slice(0, 200),
        detail: `${series.occurrences} matching ${latest.startsWith("-") ? "payments" : "incoming payments"}${twin ? ` · same amount and day as “${twin.name}”` : ""}`,
        payload: { action: "confirm" as const, series: seriesDecision({ series, evidence }), changes: {} } };
    }),
  ];
  const open = await supabase.from("agent_proposals").select("id, conflict_key").eq("workspace_id", workspace.id).is("run_id", null).eq("kind", "recurring_edit").in("status", ["proposed", "failed"]).limit(200);
  if (open.error) return false;
  const keys = new Set(wanted.map(item => item.conflict_key));
  const stale = (open.data ?? []).filter(row => AUTO.some(prefix => String(row.conflict_key).startsWith(prefix)) && !keys.has(row.conflict_key)).map(row => row.id);
  const closed = stale.length ? !(await supabase.from("agent_proposals").update({ status: "rejected", decided_at: new Date().toISOString(), result: { stale: true } }).eq("workspace_id", workspace.id).in("id", stale).in("status", ["proposed", "failed"])).error : false;
  const seen = wanted.length ? await supabase.from("agent_proposals").select("conflict_key").eq("workspace_id", workspace.id).is("run_id", null).in("conflict_key", [...keys]) : { data: [], error: null };
  if (seen.error) return false;
  const raised = new Set((seen.data ?? []).map(row => row.conflict_key));
  const fresh = wanted.filter(item => !raised.has(item.conflict_key));
  const inserted = fresh.length ? await supabase.from("agent_proposals").insert(fresh.map(item => ({ workspace_id: workspace.id, agent: "chat", kind: "recurring_edit", confidence: 100, ...item, payload: recurringEditSchema.parse(item.payload) }))).select("id, conflict_key") : { data: [], error: null };
  if (inserted.error) return closed;
  const cards = new Map(inserted.data.map(row => [row.conflict_key, row.id]));
  for (const { series, evidence } of sure) {
    const card = cards.get(`recurring_new:${series.runAnchorId}:${series.cadence}`);
    if (!card) continue;
    try {
      await decideSeries(context, seriesDecision({ series, evidence }), "confirmed");
      await supabase.from("agent_proposals").update({ status: "accepted", decided_at: new Date().toISOString(), result: { auto: true, href: "/money/recurring", undo: "Not a bill, on the Recurring page" } }).eq("workspace_id", workspace.id).eq("id", card);
    } catch (error) {
      logWarn("server", "regular_payment_left_as_a_question", "A regular payment was left as a question", error instanceof Error ? error.message : undefined);
    }
  }
  return closed || inserted.data.length > 0;
}
export async function openRecurringProposals(supabase: SupabaseClient, workspaceId: string, prefixes = AUTO) {
  const { data } = await supabase.from("agent_proposals").select("id, title, detail, conflict_key").eq("workspace_id", workspaceId).is("run_id", null).eq("kind", "recurring_edit")
    .in("status", ["proposed", "failed"]).order("created_at", { ascending: false }).limit(50);
  return (data ?? []).filter(row => prefixes.some(prefix => String(row.conflict_key).startsWith(prefix))) as { id: string; title: string; detail: string; conflict_key: string }[];
}

type TransactionProposalContext = { supabase: SupabaseClient; workspace: { id: string; timezone: string; locale: string }; chatRequestId?: string };
type Account = { id: string; name: string; type: string; currency_code: string };
export const transactionInputSchema = z.object({
  direction: z.enum(["spent", "received"]),
  amount: z.string().trim().regex(/^\d{1,15}(\.\d{1,4})?$/).describe("Positive decimal amount, e.g. 10 or 12.50"),
  currency: z.string().regex(/^[A-Z]{3}$/),
  description: z.string().trim().min(1).max(200).describe("What it was for, e.g. 'Lunch at Vapiano' or 'Rewe groceries'"),
  date: z.iso.date().optional().describe("When it happened; defaults to today"),
  account: z.string().trim().min(1).max(120).optional().describe("Only when the user named an account or how they paid, e.g. 'card', 'N26', 'cash'"),
  category: z.string().trim().min(1).max(100).optional().describe("An existing category name that fits, if any"),
}).strict();
export const transactionCreateSchema = z.object({
  direction: z.enum(["spent", "received"]), amountMinor: z.string().regex(/^[1-9]\d{0,17}$/), currencyCode: z.string().regex(/^[A-Z]{3}$/),
  date: z.iso.date(), description: z.string().trim().min(1).max(200), accountId: z.uuid().nullable(), categoryId: z.uuid().nullable(),
  paidInCash: z.boolean().optional(),
}).strict();
async function liveAccounts(supabase: SupabaseClient, workspaceId: string, currency: string) {
  const { data, error } = await supabase.from("accounts").select("id, name, type, currency_code").eq("workspace_id", workspaceId)
    .eq("currency_code", currency).is("archived_at", null).order("created_at").limit(200);
  if (error) throw new Error(error.message);
  return (data ?? []) as Account[];
}
export function chooseAccount(accounts: Account[], named?: string, lastUsed?: string | null) {
  const word = named?.toLocaleLowerCase("en");
  if (!word) return null;
  if (word.includes("cash")) return accounts.find(account => account.type === "cash")?.id ?? null;
  const matches = accounts.filter(account => account.name.toLocaleLowerCase("en").includes(word) || account.type === word
    || (word.includes("card") && ["checking", "credit"].includes(account.type)));
  return (matches.length === 1 ? matches[0] : matches.find(account => account.id === lastUsed))?.id ?? null;
}
async function lastUsedAccount(supabase: SupabaseClient, workspaceId: string, accounts: Account[]) {
  const ids = accounts.filter(account => ["checking", "credit"].includes(account.type)).map(account => account.id);
  if (ids.length < 2) return null;
  const { data, error } = await supabase.from("transactions").select("account_id").eq("workspace_id", workspaceId).in("account_id", ids).order("posted_on", { ascending: false }).limit(1);
  if (error) throw new Error(error.message);
  return (data?.[0]?.account_id as string | undefined) ?? null;
}
export async function proposeTransaction({ supabase, workspace, chatRequestId }: TransactionProposalContext, input: z.infer<typeof transactionInputSchema>) {
  minorDigits(input.currency);
  const today = calendarDate(new Date(), workspace.timezone);
  const date = input.date ?? today;
  if (date > today) throw new Error("The date cannot be in the future");
  const [accounts, categories] = await Promise.all([liveAccounts(supabase, workspace.id, input.currency),
    input.category ? supabase.from("categories").select("id, name").eq("workspace_id", workspace.id).ilike("name", input.category).limit(1) : null]);
  if (categories?.error) throw new Error(categories.error.message);
  const category = categories?.data?.[0] as { id: string; name: string } | undefined;
  const lastUsed = input.account?.toLocaleLowerCase("en").includes("card") ? await lastUsedAccount(supabase, workspace.id, accounts) : null;
  const payload = transactionCreateSchema.parse({ direction: input.direction, amountMinor: wealthAmount(input.amount, input.currency).toString(), currencyCode: input.currency,
    date, description: input.description, accountId: chooseAccount(accounts, input.account, lastUsed), categoryId: category?.id ?? null,
    ...(input.account?.toLocaleLowerCase("en").includes("cash") ? { paidInCash: true } : {}) });
  const amount = formatMoney(payload.amountMinor, payload.currencyCode, workspace.locale);
  const title = `${payload.direction === "spent" ? "Spent" : "Received"} ${amount} · ${payload.description}`.slice(0, 200);
  const { data, error } = await supabase.from("agent_proposals").insert({ workspace_id: workspace.id, agent: "chat", kind: "transaction_create", ...(chatRequestId ? { chat_request_id: chatRequestId } : {}), 
    conflict_key: `transaction_create:${crypto.randomUUID()}`, title, detail: [date === today ? "Today" : displayFormat(workspace.locale).date(date), category?.name].filter(Boolean).join(" · "), payload, confidence: 100 }).select("id").single();
  if (error) throw new Error(error.message);
  return { proposalId: data.id as string, title };
}
export async function transactionAccountOptions(supabase: SupabaseClient, workspaceId: string, payload: unknown) {
  const parsed = transactionCreateSchema.parse(payload);
  const accounts = await liveAccounts(supabase, workspaceId, parsed.currencyCode);
  const cash = parsed.paidInCash ? accounts.find(account => account.type === "cash") : undefined;
  return { accounts: accounts.map(({ id, name }) => ({ id, name })), selected: parsed.accountId ?? cash?.id ?? null, createsCash: !!parsed.paidInCash && !cash };
}
export async function applyTransactionProposal({ supabase, workspace }: TransactionProposalContext, proposalId: string, payload: unknown, accountOverride?: string) {
  const parsed = transactionCreateSchema.parse(payload);
  let accountId = accountOverride ?? parsed.accountId, createdAccount = false;
  if (!accountId) {
    if (!parsed.paidInCash) throw new Error("Choose an account for this transaction");
    const cash = (await liveAccounts(supabase, workspace.id, parsed.currencyCode)).find(account => account.type === "cash");
    if (cash) accountId = cash.id;
    else {
      const created = await supabase.from("accounts").insert({ workspace_id: workspace.id, name: "Cash", type: "cash", currency_code: parsed.currencyCode }).select("id").single();
      if (created.error) throw new Error(created.error.message);
      accountId = created.data.id as string; createdAccount = true;
    }
  }
  const account = await supabase.from("accounts").select("currency_code").eq("workspace_id", workspace.id).eq("id", accountId).is("archived_at", null).maybeSingle();
  if (account.error || !account.data) throw new Error("Account not found");
  if (account.data.currency_code !== parsed.currencyCode) throw new Error(`Choose an account in ${parsed.currencyCode}`);
  const { data, error } = await supabase.rpc("create_manual_transaction", { p_account_id: accountId, p_posted_on: parsed.date, p_description: parsed.description,
    p_amount_minor: parsed.direction === "spent" ? `-${parsed.amountMinor}` : parsed.amountMinor, p_status: "posted", p_category_id: parsed.categoryId,
    p_note: "Added from chat", p_request_id: proposalId });
  if (error) throw new Error(error.message);
  return { href: `/money/transactions?transaction=${data.id}`, undo: "Undo from the transaction", accountId, createdAccount };
}
