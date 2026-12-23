import { z } from "zod";
import { decideProposals } from "@/lib/ai/agent-apply";
import type { WorkspaceContext } from "@/lib/auth";
import { loadRegister, openQuestion } from "@/lib/bank/accounts";
import type { PsuContext } from "@/lib/bank/enable-banking";
import { startBankSync } from "@/lib/bank/start-sync";
import { claimBankSync, releasedLease } from "@/lib/bank/sync-lease";
import { checked, jsonObject, type Db } from "@/lib/database";
import { displayFormat } from "@/lib/display-format";
import { absMinor } from "@/lib/finance/minor";
import { readOwnTransferPayload } from "@/lib/finance/own-transfers";
import { undoImport } from "@/lib/import/undo";
import { MEANING_LABELS, type Meaning } from "@/lib/organize/meaning";
import { readMeanings } from "@/lib/organize/meanings";
import { loadGuesses } from "@/lib/organize/pass";
import { serviceDb } from "@/lib/service-db";

type Payment = { id: string; date: string; description: string; amountMinor: string; currency: string };
export type Question = { key: string; title: string; detail: string; options: { value: string; label: string }[]; payments: Payment[] };
type Weighed = Question & { weight: bigint };

const SHOWN_PAYMENTS = 8;
const meanings = ["earned", "back", "neither"] as const satisfies Meaning[];
const plural = (count: number, one = "payment") => `${count} ${one}${count === 1 ? "" : "s"}`;

async function accountQuestions({ supabase, workspace }: WorkspaceContext, connectionId?: string): Promise<Weighed[]> {
  let query = supabase.from("bank_connection_accounts").select("connection_id, provider_account_uid, account_name, currency_code, account_id, asks_account_id, asks_matches, bank_connections!inner(status)")
    .eq("workspace_id", workspace.id).is("account_id", null).not("asks_account_id", "is", null).neq("bank_connections.status", "revoked");
  if (connectionId) query = query.eq("connection_id", connectionId);
  const asking = checked(await query);
  if (!asking.length) return [];
  const register = await loadRegister(supabase, workspace.id);
  return asking.filter(row => openQuestion(register, row)).map(row => ({ key: `account:${row.connection_id}:${row.provider_account_uid}`, title: `Is ${row.account_name} your “${register.accounts.find(account => account.id === row.asks_account_id)?.name}”?`,
    detail: row.asks_matches ? `${plural(row.asks_matches)} match` : "", options: [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }], payments: [], weight: 10n ** 30n }));
}

type Unsure = { id: string; posted_on: string; description: string; amount_minor: string; currency_code: string; identity_id: string | null; merchants: { name: string } | null; organize_identities: { display_name: string } | null };
export async function meaningQuestions({ supabase, workspace }: { supabase: Db; workspace: { id: string; locale: string } }, accounts?: string[]): Promise<Weighed[]> {
  let query = supabase.from("transactions").select("id, posted_on, description, amount_minor::text, currency_code, identity_id, merchants(name), organize_identities(display_name)")
    .eq("workspace_id", workspace.id).eq("status", "posted").eq("kind", "ordinary").eq("meaning", "unsure");
  if (accounts) query = query.in("account_id", accounts);
  const unsure = checked(await query.order("posted_on", { ascending: false }).limit(1000).overrideTypes<Unsure[], { merge: false }>());
  if (!unsure.length) return [];
  const guesses = await loadGuesses(supabase, workspace.id), { money, date } = displayFormat(workspace.locale);
  return [...Map.groupBy(unsure, row => row.identity_id ?? `payment:${row.id}`)].flatMap(([key, group]) => {
    const [first] = group;
    if (!first) return [];
    const total = group.reduce((sum, row) => sum + BigInt(row.amount_minor), 0n), guess = group.map(row => guesses[row.id]?.meaning).find((meaning): meaning is Meaning => meanings.includes(meaning as Meaning));
    const oneCurrency = group.every(row => row.currency_code === first.currency_code);
    return [{ key: `meaning:${key}`, title: first.merchants?.name ?? first.organize_identities?.display_name ?? first.description,
      detail: [oneCurrency && `+${money(total, first.currency_code)}`, group.length > 1 ? plural(group.length) : date(first.posted_on)].filter(Boolean).join(" · "),
      options: (guess ? [guess, ...meanings.filter(meaning => meaning !== guess)] : meanings).map(value => ({ value, label: MEANING_LABELS[value] })),
      payments: group.slice(0, SHOWN_PAYMENTS).map(row => ({ id: row.id, date: row.posted_on, description: row.description, amountMinor: row.amount_minor, currency: row.currency_code })), weight: total }];
  });
}

const cardEvidence = z.object({ transactions: z.array(z.object({ id: z.string(), date: z.string(), description: z.string(), amountMinor: z.string(), currency: z.string() })) });
const loadMoveCards = async (db: Db, workspaceId: string) => checked(await db.from("agent_proposals").select("id, title, evidence").eq("workspace_id", workspaceId).is("run_id", null).eq("kind", "own_transfer").in("status", ["proposed", "failed"]).order("created_at").limit(100))
  .map(card => ({ ...card, payments: cardEvidence.safeParse(card.evidence).data?.transactions ?? [] }));

export const loadMoveQuestionPayments = async (db: Db, workspaceId: string) => new Set((await loadMoveCards(db, workspaceId)).flatMap(card => card.payments.map(row => row.id)));

async function moveQuestions({ supabase, workspace }: WorkspaceContext, accounts?: string[]): Promise<Weighed[]> {
  const cards = await loadMoveCards(supabase, workspace.id);
  const ids = accounts && cards.length ? cards.flatMap(card => card.payments.slice(0, SHOWN_PAYMENTS).map(row => row.id)) : [], here = new Set<string>();
  for (let offset = 0; offset < ids.length; offset += 200)
    for (const row of checked(await supabase.from("transactions").select("id").eq("workspace_id", workspace.id).in("account_id", accounts ?? []).in("id", ids.slice(offset, offset + 200)))) here.add(row.id);
  return cards.filter(card => !accounts || card.payments.some(row => here.has(row.id))).map(card => {
    const [question = "", detail = ""] = card.title.split(/(?<=\?) /);
    return { key: `move:${card.id}`, title: question, detail, options: [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }], payments: card.payments.slice(0, SHOWN_PAYMENTS),
      weight: card.payments.reduce((sum, row) => sum + absMinor(BigInt(row.amountMinor)), 0n) };
  });
}

export async function loadQuestions(context: WorkspaceContext, scope?: { accounts: string[]; connectionId?: string }): Promise<Question[]> {
  const found = await Promise.all([scope && !scope.connectionId ? [] : accountQuestions(context, scope?.connectionId), meaningQuestions(context, scope?.accounts), moveQuestions(context, scope?.accounts)]);
  return found.flat().sort((a, b) => a.weight > b.weight ? -1 : a.weight < b.weight ? 1 : 0).map(({ key, title, detail, options, payments }) => ({ key, title, detail, options, payments }));
}

const undoSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("account"), connection: z.uuid(), uid: z.string().min(1).max(200), asks: z.uuid(), matches: z.number().int().nullable() }),
  z.object({ kind: z.literal("payee"), answer: z.uuid() }),
  z.object({ kind: z.literal("payment"), event: z.uuid(), transaction: z.uuid(), version: z.number().int() }),
  z.object({ kind: z.literal("move"), card: z.uuid() })]);
export type AnswerUndo = z.infer<typeof undoSchema>;

async function answerAccount({ supabase, workspace }: WorkspaceContext, connection: string, uid: string, value: string, psu: PsuContext): Promise<AnswerUndo> {
  const bank = checked(await supabase.from("bank_connection_accounts").select("asks_account_id, asks_matches").eq("workspace_id", workspace.id).eq("connection_id", connection).eq("provider_account_uid", uid).single());
  if (!bank.asks_account_id) throw new Error("This was already answered");
  checked(await supabase.rpc("settle_bank_account", { p_connection_id: connection, p_provider_account_uid: uid, ...(value === "yes" ? { p_account_id: bank.asks_account_id } : {}) }));
  await startBankSync(connection, workspace.id, psu);
  return { kind: "account", connection, uid, asks: bank.asks_account_id, matches: bank.asks_matches };
}

async function undoAccount(context: WorkspaceContext, { connection, uid, asks, matches }: Extract<AnswerUndo, { kind: "account" }>) {
  const { supabase, workspace } = context, service = serviceDb(), token = await claimBankSync(service, connection, workspace.id);
  if (!token) throw new Error("Moneo is still reading this bank. Try again in a moment.");
  try {
    const [bank, { created_at: since }] = await Promise.all([supabase.from("bank_connection_accounts").select("account_id").eq("workspace_id", workspace.id).eq("connection_id", connection).eq("provider_account_uid", uid).single().then(checked),
      supabase.from("bank_connections").select("created_at").eq("workspace_id", workspace.id).eq("id", connection).single().then(checked)]);
    const imports = checked(await supabase.from("imports").select("id, route_accounts").eq("workspace_id", workspace.id).eq("origin", "bank").neq("status", "undone").gte("created_at", since).order("created_at", { ascending: false }).limit(1000))
      .filter(row => Object.values(jsonObject.safeParse(row.route_accounts).data ?? {}).includes(bank.account_id));
    for (const { id } of imports) {
      const preview = z.object({ deletable_transactions: z.number(), deletable_balances: z.number() }).parse(checked(await supabase.rpc("preview_import_undo", { p_import_id: id })));
      await undoImport(context, id, { transactions: preview.deletable_transactions, balances: preview.deletable_balances });
    }
    const { error } = await supabase.rpc("unsettle_bank_account", { p_connection_id: connection, p_provider_account_uid: uid, p_asks: asks, p_matches: matches });
    if (error) throw new Error(error.message);
  } finally {
    await service.from("bank_connections").update({ ...releasedLease, sync_started_at: null }).eq("id", connection).eq("sync_lease_token", token);
  }
}

async function answerPayment({ supabase, workspace }: WorkspaceContext, id: string, value: Meaning) {
  const { version } = checked(await supabase.from("transactions").select("version").eq("workspace_id", workspace.id).eq("id", id).single());
  const saved = checked(await supabase.rpc("set_payment_meaning", { p_transaction_id: id, p_expected_version: version, p_meaning: value }));
  const event = checked(await supabase.from("correction_events").select("id").eq("workspace_id", workspace.id).eq("transaction_id", id).eq("undone", false).eq("after->>operation", "meaning").order("created_at", { ascending: false }).limit(1).single());
  return { kind: "payment" as const, event: event.id, transaction: id, version: saved.version };
}

async function undoMove({ supabase, workspace }: WorkspaceContext, card: string) {
  const { payload, result, status } = checked(await supabase.from("agent_proposals").select("payload, result, status").eq("workspace_id", workspace.id).eq("id", card).eq("kind", "own_transfer").single());
  const read = readOwnTransferPayload(payload);
  if (status === "accepted" && "pairs" in read) for (const { outId, inId } of read.pairs) {
    const link = checked(await supabase.from("transaction_links").select("id").eq("workspace_id", workspace.id).is("undone_at", null).eq("operation", "transfer").eq("primary_transaction_id", outId).eq("counterpart_transaction_id", inId).limit(1));
    const legs = checked(await supabase.from("transactions").select("id, version").eq("workspace_id", workspace.id).in("id", [outId, inId]));
    for (const { id } of link) { const { error } = await supabase.rpc("undo_transaction_link", { p_link_id: id, p_rows: legs }); if (error) throw new Error(error.message); }
  }
  const identifier = z.object({ identifierId: z.uuid() }).safeParse(result).data?.identifierId;
  if (status === "accepted" && identifier) { const { error } = await supabase.rpc("undo_own_account_confirmation", { p_identifier_id: identifier }); if (error) throw new Error(error.message); }
  checked(await supabase.from("agent_proposals").update({ status: "proposed", result: {}, decided_at: null }).eq("workspace_id", workspace.id).eq("id", card).select("id").single());
}

const incoming = (db: Db, workspaceId: string, identity: string) => db.from("transactions").select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId).eq("identity_id", identity).eq("kind", "ordinary").eq("status", "posted").gt("amount_minor", 0);

export async function answerMeaning(context: WorkspaceContext, key: string, value: Meaning) {
  const { supabase, workspace } = context, [, id = "", payment = ""] = key.split(":");
  if (id === "payment") return { undo: await answerPayment(context, z.uuid().parse(payment), value), applied: 1 };
  const answer = z.uuid().parse(checked(await supabase.rpc("answer_payee", { p_identity: z.uuid().parse(id), p_incoming: value })));
  await readMeanings(supabase, workspace.id);
  return { undo: { kind: "payee" as const, answer }, applied: (await incoming(supabase, workspace.id, id)).count ?? 1 };
}

export async function answerQuestion(context: WorkspaceContext, key: string, value: string, psu: PsuContext): Promise<{ undo: AnswerUndo; applied: number }> {
  const { supabase, workspace } = context, [kind = "", id = "", ...rest] = key.split(":"), choice = z.enum(kind === "meaning" ? ["earned", "back", "neither"] : ["yes", "no"]).parse(value);
  if (kind === "account") return { undo: await answerAccount(context, z.uuid().parse(id), rest.join(":"), choice, psu), applied: 1 };
  if (kind === "move") {
    const [outcome] = await decideProposals(context, [z.uuid().parse(id)], choice === "yes" ? "accept" : "reject");
    if (!outcome || outcome.error || outcome.status === "unchanged") throw new Error(outcome?.error ?? "This was already answered");
    await readMeanings(supabase, workspace.id);
    return { undo: { kind: "move", card: id }, applied: 1 };
  }
  return answerMeaning(context, key, choice as Meaning);
}

export async function undoAnswer(context: WorkspaceContext, input: unknown) {
  const { supabase, workspace } = context, undo = undoSchema.parse(input);
  if (undo.kind === "account") await undoAccount(context, undo);
  else if (undo.kind === "move") await undoMove(context, undo.card);
  else if (undo.kind === "payee") { const { error } = await supabase.rpc("undo_payee_answer", { p_answer: undo.answer }); if (error) throw new Error(error.message); }
  else {
    const { error } = await supabase.rpc("undo_transaction_correction", { p_event_id: undo.event, p_expected_version: undo.version });
    if (error) throw new Error(error.message);
  }
  await readMeanings(supabase, workspace.id);
}
