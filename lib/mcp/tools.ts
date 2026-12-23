import { dataQueryDescription, dataQueryInput, dataQueryOutput, runDataQuery } from "@/lib/ai/data-query";
import { READ_TOOLS } from "@/lib/ai/read-tools";
import { requireAiScope } from "@/lib/settings";
import { accounts } from "./areas/accounts";
import { artifacts } from "./areas/artifacts";
import { customize } from "./areas/customize";
import { imports, sync } from "./areas/imports";
import { history, inbox } from "./areas/inbox";
import { investments } from "./areas/investments";
import { organize } from "./areas/organize";
import { forecast, goals, recurring, spending } from "./areas/planning";
import { settings } from "./areas/settings";
import { transactions, views } from "./areas/transactions";
import { people, wealth } from "./areas/wealth";
import type { McpArea, McpTool } from "./registry";

const snakeCase = (name: string) => name.replace(/[A-Z]/g, letter => `_${letter.toLowerCase()}`);

const COVERED_BY_AREAS = new Set(["finance_entities", "finance_scenario", "reviews_investigate", "agents_findings", "wealth_list", "transactions_previewCategory"]);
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

export const MCP_AREAS = { accounts, transactions, views, organize, recurring, spending, goals, forecast, wealth, people, investments, imports, sync, inbox, history, artifacts, customize, settings, query } satisfies Record<string, McpArea>;

export const MCP_TOOLS: Record<string, McpTool | undefined> = { ...fromChat, ...Object.assign({}, ...Object.values(MCP_AREAS)) as McpArea };
