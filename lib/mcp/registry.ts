import { z } from "zod";
import type { WorkspaceContext } from "@/lib/auth";
import type { AiDataScope } from "@/lib/settings";
import type { Access } from "./access";
import type { McpConnection } from "./tokens";

export type McpContext = WorkspaceContext & { connection: Pick<McpConnection, "id" | "name" | "access"> };

export const REVERSALS = {
  clear_transaction_link: false, edit_assumption: true, edit_goal_plan: true, edit_money_metadata: true, edit_scenario_record: true, edit_spending_plan: true, edit_wealth_item: true,
  remove_organize_memory: false, save_organization_rule: false, undo_ai_organization: false, undo_forecast_preferences: false, undo_import_row_decision: false, undo_goal_plan: false, undo_goal_reservation: false,
  undo_manual_balance: false, undo_manual_transaction: false, undo_money_metadata: true, undo_own_account_transfer: false, undo_payee_answer: false, undo_pending_hold_resolution: false, undo_planning_event: false, undo_recurring_occurrence: false,
  undo_scenario_record: false, undo_transaction_batch: false, undo_transaction_classification: false, undo_transaction_correction: false, undo_transaction_link: false, undo_transaction_splits: false,
  undo_wealth_event: false,
} as const;
export type Reversal = keyof typeof REVERSALS;
export type UndoStep = { rpc: Reversal; args: Record<string, unknown> } | { tool: string; input: Record<string, unknown> };
export const undoSchema = z.array(z.union([
  z.object({ rpc: z.enum(Object.keys(REVERSALS) as [Reversal, ...Reversal[]]), args: z.record(z.string(), z.unknown()) }).strict(),
  z.object({ tool: z.string(), input: z.record(z.string(), z.unknown()) }).strict(),
])).min(1).max(5);

type Written = { data?: Record<string, unknown>; href?: string; undo?: UndoStep[] };
export type Plan = { title: string; detail?: string; href?: string; run: (requestId: string) => Promise<Written> };
export type Card = { proposalId: string; title: string } | { message: string };

type Common = { description: string | ((scopes: readonly AiDataScope[]) => string); input: z.ZodObject; scopes: AiDataScope[]; outside?: true };
export type McpReadTool = Common & { kind: "read"; run: (input: unknown, context: McpContext) => Promise<unknown> };
export type McpWriteTool = Common & { kind: "write"; needs: Exclude<Access, "read">; destructive: boolean; plan: (input: unknown, context: McpContext) => Promise<Plan> };
export type McpCardTool = Common & { kind: "card"; propose: (input: unknown, context: McpContext) => Promise<Card> };
export type McpTool = McpReadTool | McpWriteTool | McpCardTool;
export type McpArea = Record<string, McpTool>;

type Definition<Schema extends z.ZodObject> = { description: string; input: Schema; scopes: AiDataScope[]; outside?: true };

export function listTool<Schema extends z.ZodObject>({ run, ...definition }: Definition<Schema> & { run: (input: z.output<Schema>, context: McpContext) => Promise<unknown> }): McpReadTool {
  return { ...definition, kind: "read", run: (input, context) => run(input as z.output<Schema>, context) };
}

export function writeTool<Schema extends z.ZodObject>({ plan, needs = "suggest", destructive = false, ...definition }: Definition<Schema> & {
  needs?: McpWriteTool["needs"]; destructive?: boolean; plan: (input: z.output<Schema>, context: McpContext) => Promise<Plan>;
}): McpWriteTool {
  return { ...definition, kind: "write", needs, destructive, plan: (input, context) => plan(input as z.output<Schema>, context) };
}

export function cardTool<Schema extends z.ZodObject>({ propose, ...definition }: Definition<Schema> & { propose: (input: z.output<Schema>, context: McpContext) => Promise<Card> }): McpCardTool {
  return { ...definition, kind: "card", propose: (input, context) => propose(input as z.output<Schema>, context) };
}

const RANK: Record<Access, number> = { read: 0, suggest: 1, write: 2 };
const needed = (tool: McpTool): Access => tool.kind === "read" ? "read" : tool.kind === "write" ? tool.needs : "suggest";
export const mayUse = (tool: McpTool, access: Access, scopes: readonly AiDataScope[]) => RANK[access] >= RANK[needed(tool)] && tool.scopes.every(scope => scopes.includes(scope));
