import { dataQueryDescription, dataQueryInput, dataQueryOutput, runDataQuery } from "@/lib/ai/data-query";
import { READ_TOOLS } from "@/lib/ai/read-tools";
import { requireAiScope } from "@/lib/settings";
import { accounts } from "@/lib/mcp/areas/transactions";
import { library } from "@/lib/mcp/areas/imports";
import { customize } from "@/lib/mcp/areas/imports";
import { imports, sync } from "./areas/imports";
import { history, inbox } from "@/lib/mcp/areas/imports";
import { investments } from "@/lib/mcp/areas/transactions";
import { organize } from "@/lib/mcp/areas/imports";
import { forecast, goals, recurring, spending } from "./areas/planning";
import { settings } from "@/lib/mcp/areas/imports";
import { transactions, views } from "./areas/transactions";
import { people, wealth } from "@/lib/mcp/areas/transactions";
import type { McpArea, McpTool } from "./run";

const snakeCase = (name: string) => name.replace(/[A-Z]/g, letter => `_${letter.toLowerCase()}`);

const COVERED_BY_AREAS = new Set(["finance_entities", "finance_scenario", "findings_list", "wealth_list"]);
const FOR_AGENTS: Record<string, string> = { recurring_list: "Confirmed recurring payments and income, and detected ones to confirm or dismiss with recurring_decide" };

const fromChat: McpArea = Object.fromEntries(Object.entries(READ_TOOLS).filter(([name]) => !COVERED_BY_AREAS.has(name)).map(([name, tool]): [string, McpTool] => [snakeCase(name), { kind: "read", description: FOR_AGENTS[name] ?? tool.description, input: tool.inputSchema, scopes: tool.scopes,
  run: async (input, context) => {
    requireAiScope(context.settings, ...tool.scopesFor(input));
    return tool.run(input, context);
  } }]));

const query: McpArea = {
  data_query: { kind: "read", description: dataQueryDescription, input: dataQueryInput, scopes: [],
    run: async (input, { supabase, settings }) => { const { sql, maxRows } = dataQueryInput.parse(input); return dataQueryOutput(await runDataQuery(supabase, sql, settings.ai_data_scopes, maxRows)); } },
};

const MCP_AREAS = { accounts, transactions, views, organize, recurring, spending, goals, forecast, wealth, people, investments, imports, sync, inbox, history, library, customize, settings, query } satisfies Record<string, McpArea>;

export const MCP_TOOLS: Record<string, McpTool | undefined> = { ...fromChat, ...Object.assign({}, ...Object.values(MCP_AREAS)) as McpArea };
