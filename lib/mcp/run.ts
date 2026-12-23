import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import type { WorkspaceContext } from "@/lib/auth";
import type { Json } from "@/lib/database";
import type { Applied } from "@/lib/ai/agent-apply";
import { stableId } from "@/lib/import/row";
import { readMeanings } from "@/lib/organize/meanings";
import { readableError } from "@/lib/readable-error";
import { serviceDb } from "@/lib/service-db";
import { REVERSALS, undoSchema, type McpCardTool, type McpContext, type McpWriteTool, type Plan } from "./registry";

const INTERRUPTED_AFTER_MS = 120_000;
const MAX_SUGGESTED_INPUT = 1_000_000;

export type WriteAnswer = { status: "done" | "suggested"; summary: string; href: string | null; activity_id: string; can_undo: boolean; data: Record<string, unknown> | null };
type Entry = { id: string; status: string; summary: string; href: string | null; outcome: Json | null; undo: Json | null; input_hash: string; updated_at: string };
const ENTRY = "id, status, summary, href, outcome, undo, input_hash, updated_at";
const fingerprint = (name: string, input: unknown) => createHash("sha256").update(JSON.stringify([name, input])).digest("hex");
const text = (value: string, max: number) => value.length > max ? `${value.slice(0, max - 1)}…` : value;

function answerOf(entry: Entry): WriteAnswer {
  return { status: entry.status === "suggested" ? "suggested" : "done", summary: entry.summary, href: entry.href, activity_id: entry.id, can_undo: entry.status === "done" && entry.undo !== null,
    data: z.record(z.string(), z.unknown()).nullable().catch(null).parse(entry.outcome) };
}

async function earlier(context: McpContext, key: string): Promise<Entry | null> {
  const { data, error } = await serviceDb().from("mcp_activity").select(ENTRY).eq("connection_id", context.connection.id).eq("request_key", key).maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

function replayed(entry: Entry | null, hash: string): WriteAnswer | null {
  if (!entry) return null;
  if (entry.input_hash !== hash) throw new Error("This request_id was already used for a different change. Use a new one");
  if (entry.status === "failed") return null;
  if (entry.status !== "running") return answerOf(entry);
  if (Date.now() - Date.parse(entry.updated_at) < INTERRUPTED_AFTER_MS) throw new Error("This change is still running. Ask again in a moment with the same request_id");
  return null;
}

async function claim(context: McpContext, name: string, key: string, hash: string, summary: string, before: Entry | null): Promise<string> {
  const db = serviceDb(), now = new Date().toISOString();
  if (before) {
    const { data, error } = await db.from("mcp_activity").update({ status: "running", summary, updated_at: now }).eq("id", before.id).eq("updated_at", before.updated_at).select("id").maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) throw new Error("This change is still running. Ask again in a moment with the same request_id");
    return data.id;
  }
  const { data, error } = await db.from("mcp_activity").insert({ workspace_id: context.workspace.id, connection_id: context.connection.id, request_key: key, input_hash: hash, tool: name, status: "running", summary }).select("id").single();
  if (error?.code === "23505") throw new Error("This change is still running. Ask again in a moment with the same request_id");
  if (error) throw new Error(error.message);
  return data.id;
}

async function record(id: string, fields: { status: "done" | "suggested" | "failed"; href?: string | null; outcome?: Json; undo?: Json; proposal_id?: string }): Promise<Entry> {
  const { data, error } = await serviceDb().from("mcp_activity").update({ ...fields, updated_at: new Date().toISOString() }).eq("id", id).select(ENTRY).single();
  if (error) throw new Error(`The change was made, but its record was not saved: ${error.message}`);
  return data;
}

const asJson = (value: unknown) => JSON.parse(JSON.stringify(value)) as Json;

async function perform(activityId: string, plan: Plan): Promise<Entry> {
  let written: Awaited<ReturnType<Plan["run"]>>;
  try { written = await plan.run(activityId); }
  catch (cause) {
    await record(activityId, { status: "failed" });
    throw cause;
  }
  return record(activityId, { status: "done", href: written.href ?? plan.href ?? null, ...(written.data ? { outcome: asJson(written.data) } : {}), ...(written.undo ? { undo: asJson(undoSchema.parse(written.undo)) } : {}) });
}

async function suggest(context: McpContext, name: string, input: unknown, activityId: string, plan: Plan): Promise<Entry> {
  if (JSON.stringify(input).length > MAX_SUGGESTED_INPUT) { await record(activityId, { status: "failed" }); throw new Error("This is too large to wait in the Inbox. The connection needs Read and write access for it"); }
  const { data, error } = await serviceDb().from("agent_proposals").insert({ workspace_id: context.workspace.id, agent: "mcp", kind: "mcp_action", conflict_key: `mcp_action:${activityId}`,
    title: text(plan.title, 200), detail: text([plan.detail, `From ${context.connection.name}`].filter(Boolean).join(" · "), 500),
    payload: asJson({ tool: name, input, activityId, connection: { id: context.connection.id, name: context.connection.name } }), evidence: {}, confidence: 100 }).select("id").single();
  if (error?.code === "23505") {
    const waiting = await serviceDb().from("agent_proposals").select("id").eq("workspace_id", context.workspace.id).eq("conflict_key", `mcp_action:${activityId}`).single();
    if (waiting.error) throw new Error(waiting.error.message);
    return record(activityId, { status: "suggested", href: "/inbox", proposal_id: waiting.data.id });
  }
  if (error) { await record(activityId, { status: "failed" }); throw new Error(error.message); }
  return record(activityId, { status: "suggested", href: "/inbox", proposal_id: data.id });
}

export async function runWrite(name: string, tool: McpWriteTool | McpCardTool, input: unknown, context: McpContext, requestKey: string = crypto.randomUUID()): Promise<WriteAnswer> {
  const hash = fingerprint(name, input), before = await earlier(context, requestKey), known = replayed(before, hash);
  if (known) return known;
  if (tool.kind === "card") {
    const card = await tool.propose(input, context);
    if ("message" in card) throw new Error(card.message);
    const activityId = await claim(context, name, requestKey, hash, text(card.title, 300), before);
    return answerOf(await record(activityId, { status: "suggested", href: "/inbox", proposal_id: card.proposalId }));
  }
  const plan = await tool.plan(input, context);
  const activityId = await claim(context, name, requestKey, hash, text(plan.title, 300), before);
  return answerOf(context.connection.access === "write" ? await perform(activityId, plan) : await suggest(context, name, input, activityId, plan));
}

const suggestionSchema = z.object({ tool: z.string(), input: z.unknown(), activityId: z.uuid(), connection: z.object({ id: z.uuid(), name: z.string() }) });

async function writeToolNamed(name: string): Promise<McpWriteTool> {
  const { MCP_TOOLS } = await import("./tools");
  const tool = MCP_TOOLS[name];
  if (tool?.kind !== "write") throw new Error("This version of Moneo no longer knows this change");
  return tool;
}

export async function applySuggestion(context: WorkspaceContext, payload: unknown): Promise<Applied> {
  const suggestion = suggestionSchema.parse(payload), tool = await writeToolNamed(suggestion.tool);
  const plan = await tool.plan(tool.input.parse(suggestion.input), { ...context, connection: { ...suggestion.connection, access: "write" } });
  const entry = await perform(suggestion.activityId, plan);
  return { href: entry.href ?? "/ai/activity?filter=agents", undo: "Undo from the activity log" };
}

export async function undoActivity(context: McpContext | WorkspaceContext, activityId: string) {
  const { supabase, workspace } = context;
  const { data: entry, error } = await supabase.from("mcp_activity").select("id, status, undo, summary, connection_id").eq("workspace_id", workspace.id).eq("id", activityId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!entry) throw new Error("This change was not found");
  if (entry.status === "undone") throw new Error("This change was already undone");
  if (entry.status !== "done" || !entry.undo) throw new Error("This change cannot be undone");
  const steps = undoSchema.parse(entry.undo);
  for (const [index, step] of steps.entries()) {
    const requestId = stableId(`${entry.id}:undo:${index}`);
    if ("rpc" in step) {
      const result = await supabase.rpc(step.rpc, { ...step.args, ...(REVERSALS[step.rpc] ? { p_request_id: requestId } : {}) } as never);
      if (result.error) throw new Error(readableError(result.error));
      if (step.rpc === "undo_payee_answer") await readMeanings(supabase, workspace.id);
      continue;
    }
    const tool = await writeToolNamed(step.tool);
    const plan = await tool.plan(tool.input.parse(step.input), { ...context, connection: { id: entry.connection_id, name: "Moneo", access: "write" } });
    await plan.run(requestId);
  }
  const marked = await serviceDb().from("mcp_activity").update({ status: "undone", updated_at: new Date().toISOString() }).eq("workspace_id", workspace.id).eq("id", entry.id);
  if (marked.error) throw new Error(`Undone, but its record was not updated: ${marked.error.message}`);
  return entry.summary;
}
