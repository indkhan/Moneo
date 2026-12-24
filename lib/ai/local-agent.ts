import type { ToolSet } from "ai";
import type { z } from "zod";

export const CHAT_MAX_STEPS = 60;

export const moneoToolName = (name: string) => name.replace(/^mcp__moneo__/, "");

export const checkedTools = (tools: ToolSet) => Object.fromEntries(Object.entries(tools).map(([name, definition]) => [name, { ...definition,
  execute: (input: unknown, options: Parameters<NonNullable<typeof definition.execute>>[1]) =>
    definition.execute!((definition.inputSchema as z.ZodType).parse(input), options) }])) as ToolSet;
