import { beforeEach, expect, it, vi } from "vitest";
import { investigationDetail } from "@/lib/finance/investigation-reader";
import { POST } from "./route";
import { requireWorkspace } from "@/lib/auth";
import { modelForSettings } from "@/lib/ai/provider";
import { DEFAULT_SETTINGS } from "@/lib/settings";
import { loadCategoryPreview } from "@/lib/finance/edit-preview";
import { loadFinancialReviewEvidence } from "@/lib/finance/review-loader";
import { listAccounts, getBalances, cashflow, searchTransactions, listGoals, evaluateForecast } from "@/lib/finance/tools";
import { startFinancialReview } from "@/lib/finance/start-review";
type Run = { text: string; usage?: unknown; steps?: unknown[] };
const { generateObject, generateText } = vi.hoisted(() => ({ generateObject: vi.fn(async (): Promise<{ object: { title: string; vague: boolean } }> => ({ object: { title: "Spending explained", vague: false } })), generateText: vi.fn(async (options: { tools: unknown; stopWhen?: unknown; instructions?: string; messages?: unknown }): Promise<Run> => { void options; return { text: "Evidence reviewed" }; }) }));
vi.mock("@/lib/service-keys", () => ({ serviceKey: async (name: string) => process.env[name.toUpperCase()] || undefined }));
vi.mock("@/lib/finance/investigation-reader", async original => ({ ...await original<typeof import("@/lib/finance/investigation-reader")>(), investigationDetail: vi.fn(async () => ({ synthetic: "detail" })) }));
vi.mock("ai", () => ({ generateObject, tool: (value: unknown) => value, stepCountIs: (value: number) => value, streamText: (options: Parameters<typeof generateText>[0]) => {
  const run = generateText(options);
  run.catch(() => {});
  return { fullStream: (async function* () { const { text } = await run; yield { type: "text-delta", text }; yield { type: "finish-step" }; })(),
    totalUsage: run.then(result => result.usage ?? {}, () => ({})), steps: run.then(result => result.steps ?? [], () => []) };
} }));
const { after } = vi.hoisted(() => ({ after: vi.fn() }));
vi.mock("next/server", async original => ({ ...await original<typeof import("next/server")>(), after }));
vi.mock("@/lib/auth", () => ({ requireWorkspace: vi.fn() }));
vi.mock("@/lib/ai/provider", () => ({ SYSTEM_PROMPT: "", modelForSettings: vi.fn(async () => ({ modelId: "free" })), withTools: (model: unknown, tools: unknown) => ({ model, tools }) }));
vi.mock("@/lib/finance/start-review", () => ({ startFinancialReview: vi.fn(async () => ({ jobId: "job", status: "queued" })) }));
vi.mock("@/lib/finance/review-loader", () => ({ loadFinancialReviewEvidence: vi.fn(async () => ({ source: "exact evidence" })) }));
vi.mock("@/lib/ai/artifact-agent", () => ({ artifactBriefing: async () => null, artifactTools: () => ({}) }));
vi.mock("@/lib/finance/edit-preview", async original => ({ ...await original<typeof import("@/lib/finance/edit-preview")>(), loadCategoryPreview: vi.fn(async () => ({ href: "/ai/actions/preview?ids=selected&category=owned", warning: "Preview only" })) }));
vi.mock("@/lib/organize/shared-payback-review", async original => ({ ...await original<typeof import("@/lib/organize/shared-payback-review")>(), refreshSharedPaybacksAfterOwnerChange: vi.fn(async () => undefined) }));
vi.mock("@/lib/ai/chart-data", async original => ({ ...await original<typeof import("@/lib/ai/chart-data")>(),
  loadChartData: vi.fn(async () => ({ dataset: { columns: { month: { kind: "date" }, spending: { kind: "money", currency: "EUR" } }, rows: [{ month: "2026-09", spending: "123456" }, { month: "2026-10", spending: "7" }] } })) }));
vi.mock("@/lib/finance/tools", async importOriginal => ({
  ...(await importOriginal<typeof import("@/lib/finance/tools")>()),
  ...Object.fromEntries(["listAccounts", "getBalances", "cashflow", "searchTransactions", "listGoals", "evaluateForecast"].map(name => [name, vi.fn(async () => ({ synthetic: name }))])),
}));
beforeEach(() => {
  vi.clearAllMocks(); process.env.OPENAI_API_KEY = "test"; process.env.SUPABASE_SERVICE_ROLE_KEY = "test"; process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.test";
  const query = { select: () => query, eq: () => query, order: () => query, limit: async () => ({ data: [], error: null }), maybeSingle: async () => ({ data: { id: "conversation" }, error: null }) };
  const rpc = vi.fn(async (name: string) => ({ error: null, data: name === "start_chat_request" ? { started: true } : "completed" }));
  vi.mocked(requireWorkspace).mockResolvedValue({ supabase: { from: () => query, rpc }, user: { id: "00000000-0000-4000-8000-000000000099" }, workspace: { id: "workspace", display_currency: "EUR" }, settings: DEFAULT_SETTINGS } as unknown as Awaited<ReturnType<typeof requireWorkspace>>);
});
const requestId = "00000000-0000-4000-8000-000000000001";
type Row = { role: string; content: string; context?: unknown; request_id?: string | null; reply_to?: string | null; chat_request_id: string };
async function withHistory(nodes: { id: string; parent_id: string | null; regenerates?: string }[], rows: Row[], parent: string) {
  const context = await requireWorkspace();
  const skeleton = nodes.map((node, index) => ({ regenerates: null, ...node, created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString() }));
  const query = (table: string) => {
    const chain = { select: () => chain, eq: () => chain, in: () => chain, is: () => chain, order: () => table === "messages" ? Promise.resolve({ data: rows, error: null }) : chain,
      limit: async () => ({ data: table === "chat_requests" ? skeleton.toReversed() : [], error: null }), maybeSingle: async () => ({ data: { id: "conversation" }, error: null }) };
    return chain;
  };
  const rpc = vi.fn(async (name: string) => ({ error: null, data: name === "start_chat_request" ? { started: true, parent } : "completed" }));
  vi.mocked(requireWorkspace).mockResolvedValue({ ...context, settings: { ...DEFAULT_SETTINGS, ai_data_scopes: ["accounts"] }, supabase: { from: query, rpc } } as unknown as typeof context);
}
const replayed = () => (vi.mocked(generateText).mock.calls[0][0].messages as { content: unknown }[]).map(item => String(item.content).split("\n")[0]);
const request = (message: string) => new Request("http://localhost/api/chat", { method: "POST", body: JSON.stringify({ conversationId: "00000000-0000-4000-8000-000000000002", requestId, message }) });
const TX = "00000000-0000-4000-8000-0000000000aa", ALI_ID = "00000000-0000-4000-8000-0000000000bb", SARA_ID = "00000000-0000-4000-8000-0000000000cc", FOOD_ID = "00000000-0000-4000-8000-0000000000dd";
type SharedRow = Record<string, unknown>;
async function useSharedDb() {
  const smart = new Set(["transactions", "expense_people", "categories", "transaction_split_sets", "agent_proposals", "chat_requests"]);
  const tables: Record<string, SharedRow[]> = {
    transactions: [{ id: TX, workspace_id: "workspace", description: "Team dinner", posted_on: "2026-10-01", amount_minor: "-9000", currency_code: "EUR", status: "posted", kind: "ordinary", review_reasons: [], transfer_id: null, refund_of_id: null, category_id: FOOD_ID, version: 3 }],
    expense_people: [{ id: ALI_ID, workspace_id: "workspace", name: "Ali" }, { id: SARA_ID, workspace_id: "workspace", name: "Sara" }],
    categories: [{ id: FOOD_ID, workspace_id: "workspace", name: "Food" }],
    transaction_split_sets: [],
    agent_proposals: [],
    chat_requests: [{ id: requestId, workspace_id: "workspace", status: "completed", parent_id: null, regenerates: null, created_at: "2026-10-01T00:00:00.000Z" }],
  };
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  let sequence = 900;
  const from = (table: string) => {
    if (!smart.has(table)) {
      const query: Record<string, unknown> = { select: () => query, eq: () => query, order: () => query, limit: async () => ({ data: [], error: null }), maybeSingle: async () => ({ data: { id: "conversation", title_settled: true }, error: null }) };
      query.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve);
      return query;
    }
    const rows = tables[table] ??= [];
    const filters: [string, "eq" | "in" | "is" | "ilike", unknown][] = [];
    let updateValues: SharedRow | undefined, inserted: SharedRow[] = [], limitValue: number | undefined;
    const matches = (row: SharedRow) => filters.every(([column, operation, value]) => operation === "eq" ? row[column] === value : operation === "in" ? Array.isArray(value) && value.includes(row[column]) : operation === "is" ? (row[column] ?? null) === value : new RegExp(`^${String(value).replace(/[%_]/g, char => char === "%" ? ".*" : ".")}$`, "i").test(String(row[column] ?? "")));
    const filtered = () => rows.filter(matches);
    const flush = () => { if (!updateValues) return []; const matched = filtered(); for (const row of matched) Object.assign(row, updateValues); updateValues = undefined; return matched; };
    const query: Record<string, unknown> = {
      select: () => query,
      eq: (column: string, value: unknown) => { filters.push([column, "eq", value]); return query; },
      in: (column: string, value: unknown) => { filters.push([column, "in", value]); return query; },
      is: (column: string, value: unknown) => { filters.push([column, "is", value]); return query; },
      ilike: (column: string, value: string) => { filters.push([column, "ilike", value]); return query; },
      order: () => query, range: () => query,
      limit: (value: number) => { limitValue = value; return query; },
      update: (values: SharedRow) => { updateValues = values; return query; },
      insert: (value: SharedRow | SharedRow[]) => { inserted = (Array.isArray(value) ? value : [value]).map(row => { const stored = { ...(table === "agent_proposals" ? { status: "proposed" } : {}), id: `00000000-0000-4000-8000-${String(++sequence).padStart(12, "0")}`, ...row }; rows.push(stored); return stored; }); return query; },
      maybeSingle: async () => updateValues ? { data: flush()[0] ?? null, error: null } : { data: filtered()[0] ?? null, error: null },
      single: async () => ({ data: inserted[0] ?? filtered()[0] ?? null, error: null }),
    };
    query.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data: updateValues ? flush() : inserted.length ? inserted : limitValue === undefined ? filtered() : filtered().slice(0, limitValue), error: null }).then(resolve);
    return query;
  };
  const rpc = async (name: string, args: Record<string, unknown>) => {
    calls.push({ name, args });
    if (name === "start_chat_request") return { data: { started: true, parent: null }, error: null };
    if (name === "finish_chat_request") return { data: "completed", error: null };
    if (name === "split_transaction") return { data: { setId: "00000000-0000-4000-8000-0000000000ee", undone: false }, error: null };
    if (name === "create_expense_person") return { data: { id: ALI_ID, name: String(args.p_name) }, error: null };
    return { data: null, error: null };
  };
  const base = await requireWorkspace();
  const context = { ...base, supabase: { from, rpc } } as unknown as typeof base;
  vi.mocked(requireWorkspace).mockResolvedValue(context);
  const post = (message: string, extra: Record<string, unknown> = {}, settings?: string[]) => {
    if (settings) vi.mocked(requireWorkspace).mockResolvedValue({ ...context, settings: { ...DEFAULT_SETTINGS, ai_data_scopes: settings } } as typeof context);
    return POST(new Request("http://localhost/api/chat", { method: "POST", body: JSON.stringify({ conversationId: "00000000-0000-4000-8000-000000000002", requestId, message, ...extra }) }));
  };
  return { tables, calls, context, post };
}
type SharedTool = { execute: (input: unknown, options?: unknown) => Promise<unknown> };
it("publishes the model's own Markdown answer with usage and tool calls", async () => {
  vi.mocked(generateText).mockImplementationOnce(async options => {
    const tools = options.tools as unknown as Record<string, { execute: (input: unknown, options: unknown) => Promise<unknown> }>;
    await tools.accounts_list.execute({}, { toolCallId: "call" });
    return { text: "You spent **€12.00**.", usage: { inputTokens: 5, outputTokens: 7, totalTokens: 12 } };
  });
  const response = await POST(request("Explain my spending"));
  const body = await response.json();
  expect(response.status).toBe(200);
  expect(body.answer).toBe("You spent **€12.00**.");
  const context = await requireWorkspace();
  expect(vi.mocked(context.supabase.rpc).mock.calls.find(call => call[0] === "finish_chat_request")?.[1]).toMatchObject({ p_status: "completed", p_content: body.answer,
    p_usage: { model_id: "free", input_tokens: 5, output_tokens: 7, total_tokens: 12 }, p_tool_calls: [{ name: "accounts_list", input: {}, output: expect.stringContaining("listAccounts") }] });
});
it("gives the model readable tool output without internal evidence", async () => {
  vi.mocked(cashflow).mockResolvedValueOnce({ currencyCode: "EUR", spendingMinor: "2500", calculationEvidence: { rows: [] } } as never);
  await POST(request("Show September spending"));
  const tools = vi.mocked(generateText).mock.calls[0][0].tools as unknown as Record<string, { execute: (input: unknown, options: unknown) => Promise<unknown> }>;
  expect(await tools.analytics_cashflow.execute({ from: "2026-09-01", to: "2026-09-30", currencyCode: "EUR" }, {})).toEqual({ currencyCode: "EUR", spendingMinor: "2500", spendingFormatted: "€25.00" });
});
it("saves a chart with the exact numbers of the chart_data it references", async () => {
  vi.mocked(generateText).mockImplementationOnce(async options => {
    const tools = options.tools as unknown as Record<string, { execute: (input: unknown, options: unknown) => Promise<{ datasetId: string }> }>;
    const { datasetId } = await tools.chart_data.execute({ dataset: "spending_by_month", from: "2026-09-01", to: "2026-10-31" }, { toolCallId: "call" });
    const chart = { type: "bar", title: "Spending", unit: { kind: "money", currency: "EUR" }, datasetId, labels: { column: "month" }, series: [{ name: "Spending", values: { column: "spending" } }] };
    return { text: `Spending fell.\n\n\`\`\`moneo-chart\n${JSON.stringify(chart)}\n\`\`\`` };
  });
  const body = await (await POST(request("Chart my spending"))).json();
  const block = /```moneo-chart\n(.*)\n```/.exec(body.answer)?.[1];
  expect(JSON.parse(block!)).toEqual({ type: "bar", title: "Spending", unit: { kind: "money", currency: "EUR" }, labels: ["2026-09", "2026-10"], series: [{ name: "Spending", values: ["123456", "7"] }] });
});
it("keeps earlier assistant turns in history without their chart blocks", async () => {
  await withHistory([{ id: "q1", parent_id: null }], [{ role: "user", content: "Earlier", context: {}, request_id: "q1", chat_request_id: "q1" },
    { role: "assistant", content: "Here:\n```moneo-chart\n{\"type\":\"bar\"}\n```\nDone", context: null, reply_to: "q1", chat_request_id: "q1" }], "q1");
  await POST(request("And now?"));
  expect(vi.mocked(generateText).mock.calls[0][0].messages).toEqual([{ role: "user", content: "Earlier" }, { role: "assistant", content: "Here:\n[chart]\nDone" }, { role: "user", content: "And now?" }]);
});
it("lets a call request replace only the latest running request, and never one it adds to", async () => {
  const [older, latest] = ["00000000-0000-4000-8000-000000000003", "00000000-0000-4000-8000-000000000004"];
  const runningTasks = [{ requestId: older, text: "Spending this month" }, { requestId: latest, text: "Who did I lend to" }];
  const post = (message: string) => POST(new Request("http://localhost/api/chat", { method: "POST", body: JSON.stringify({ conversationId: "00000000-0000-4000-8000-000000000002", requestId, message, context: { via: "call", runningTasks } }) }));
  await post("Leave that, check my rent instead");
  const tools = vi.mocked(generateText).mock.calls[0][0].tools as unknown as Record<string, { execute: (input: unknown, options: unknown) => Promise<unknown> }>;
  await expect(tools.call_replace_task.execute({ requestId: older }, {})).rejects.toThrow("Only the latest request");
  await post("At the same time, can you also do last month as well");
  expect(vi.mocked(generateText).mock.calls[1][0].tools).not.toHaveProperty("call_replace_task");
});
it("lets a call correction replace the last answered request when none is running", async () => {
  const answered = "00000000-0000-4000-8000-000000000005";
  await POST(new Request("http://localhost/api/chat", { method: "POST", body: JSON.stringify({ conversationId: "00000000-0000-4000-8000-000000000002", requestId, message: "Actually make it fifteen",
    context: { via: "call", runningTasks: [], answered: [{ requestId: answered, text: "Coffee 5 euros", answer: "Card on screen." }] } }) }));
  expect(String((vi.mocked(generateText).mock.calls[0][0].tools as Record<string, { description?: string }>).call_replace_task.description)).toContain(answered);
});
it("leaves this call's still-running questions out of a call request's history", async () => {
  const running = "00000000-0000-4000-8000-000000000003";
  await withHistory([{ id: "earlier", parent_id: null }, { id: running, parent_id: "earlier" }], [{ role: "user", content: "Earlier", context: {}, request_id: "earlier", chat_request_id: "earlier" },
    { role: "user", content: "Analyze last month", context: { via: "call" }, request_id: running, chat_request_id: running }], running);
  await POST(new Request("http://localhost/api/chat", { method: "POST", body: JSON.stringify({ conversationId: "00000000-0000-4000-8000-000000000002", requestId, message: "Total spent last month?",
    context: { via: "call", runningTasks: [{ requestId: running, text: "Analyze last month" }] } }) }));
  expect(replayed()).toEqual(["Earlier", "Total spent last month?"]);
});
it("continues from the reply the owner is viewing, not a newer regenerated one", async () => {
  await withHistory([{ id: "q1", parent_id: null }, { id: "q1b", parent_id: null, regenerates: "q1" }], [
    { role: "user", content: "Question", context: {}, request_id: "q1", chat_request_id: "q1" },
    { role: "assistant", content: "First answer", reply_to: "q1", chat_request_id: "q1" },
    { role: "assistant", content: "Second answer", reply_to: "q1b", chat_request_id: "q1b" }], "q1");
  await POST(request("Go on"));
  expect(replayed()).toEqual(["Question", "First answer", "Go on"]);
});
it("offers scoped investigation and question-bound review start within the model step guard", async () => {
  expect((await POST(request("Start a deep financial review"))).status).toBe(200);
  const options = vi.mocked(generateText).mock.calls[0][0];
  expect(options.stopWhen).toBe(60);
  const tools = options.tools as unknown as Record<string, { execute: () => Promise<unknown> }>;
  expect(await tools.reviews_investigate.execute()).toEqual({ source: "exact evidence" });
  expect(await tools.reviews_start.execute()).toMatchObject({ jobId: "job", status: "queued", href: "/ai" });
  expect(startFinancialReview).toHaveBeenCalledWith(expect.anything(), "workspace", requestId, requestId, expect.objectContaining({question: "Start a deep financial review"}));
});
it.each(["Run a deep financial review for September", "Review my finances and focus on subscriptions", "Investigate the decline in grocery spending"])("accepts ordinary investigation phrasing and retains exact question, chosen dates and focus: %s", async message => {
  await POST(request(message));
  const tools = vi.mocked(generateText).mock.calls[0][0].tools as unknown as Record<string, {execute: (input: unknown) => Promise<unknown>}>;
  expect(tools).toHaveProperty("reviews_start");
  const query = {version: 1, period: {from: "2026-09-01", to: "2026-09-30"}, comparison: {from: "2026-08-01", to: "2026-08-31"}, groupBy: ["merchant"]};
  await tools.reviews_start.execute({query, focus: "Subscriptions", output: "answer"});
  expect(startFinancialReview).toHaveBeenLastCalledWith(expect.anything(), "workspace", requestId, requestId, expect.objectContaining({question: message, query: expect.objectContaining(query), focus: "Subscriptions", output: "answer"}));
});
it("binds review navigation hints and read policy to actual submission rather than model replacements", async () => {
  const visible = {page: "/money/investigations", accountId: "selected-owned"};
  await POST(new Request("http://localhost/api/chat", {method: "POST", body: JSON.stringify({conversationId: "00000000-0000-4000-8000-000000000002", requestId, message: "Explain the selected spending change", context: visible})}));
  const tools = vi.mocked(generateText).mock.calls[0][0].tools as unknown as Record<string, {execute: (input: unknown) => Promise<unknown>}>;
  await tools.reviews_start.execute({context: {page: "forged"}, allowedScopes: ["imports"]});
  expect(startFinancialReview).toHaveBeenLastCalledWith(expect.anything(), "workspace", requestId, requestId, expect.objectContaining({context: visible, allowedScopes: DEFAULT_SETTINGS.ai_data_scopes}));
});
it("offers import status separately from financial balance freshness and respects import scope", async () => {
  await POST(request("Have my imports completed?"));
  expect(vi.mocked(generateText).mock.calls[0][0].tools).toHaveProperty("imports_status");
  const context = await requireWorkspace();
  vi.mocked(requireWorkspace).mockResolvedValue({ ...context, settings: { ...DEFAULT_SETTINGS, ai_data_scopes: ["accounts", "transactions", "planning"] } });
  await POST(request("Have my imports completed?"));
  expect(vi.mocked(generateText).mock.calls[1][0].tools).not.toHaveProperty("imports_status");
});
it("broad category requests offer only an owned-selection preview, never an immediate write", async () => {
  await POST(request("Categorize all grocery transactions as Food"));
  const tools = vi.mocked(generateText).mock.calls[0][0].tools as unknown as Record<string, { execute: (input: unknown) => Promise<unknown> }>;
  expect(tools).not.toHaveProperty("transactions_setCategory");
  expect(await tools.transactions_previewCategory.execute({ transactionIds: [requestId], categoryId: requestId })).toMatchObject({ warning: "Preview only", href: expect.stringContaining("/ai/actions/preview") });
});

it("shows the model's plan as a stream event and returns follow-ups without treating them as evidence", async () => {
  vi.mocked(generateText).mockImplementationOnce(async options => {
    const tools = options.tools as unknown as Record<string, { execute: (input: unknown) => Promise<unknown> }>;
    expect(await tools.plan_investigation.execute({ steps: ["Compare September with August", "Rank categories by change"], followUps: ["Which merchant grew most?"] })).toEqual({ shown: true });
    return { text: "Done", steps: [{ toolResults: [{ toolName: "plan_investigation" }, { toolName: "finance_investigate" }] }] };
  });
  const response = await POST(new Request("http://localhost/api/chat", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/x-ndjson" },
    body: JSON.stringify({ conversationId: requestId, requestId, message: "Why did I spend more in September?" }) }));
  const events = (await response.text()).trim().split("\n").map(line => JSON.parse(line));
  expect(events).toContainEqual({ type: "plan", steps: ["Compare September with August", "Rank categories by change"] });
  const result = events.find(event => event.type === "result").body;
  expect(result.followUps.map((item: { label: string }) => item.label)).toEqual(["Which merchant grew most?", "Break this down by merchant", "Compare with the same period last year", "Start a deep review"]);
});

it("returns only completed tool names from actual model steps, without leaking tool inputs or results", async () => {
  vi.mocked(generateText).mockResolvedValueOnce({ text: "Done", steps: [
    { toolResults: [{ toolName: "transactions_search", output: { private: "record" } }, { toolName: "accounts_list" }] },
    { toolResults: [undefined, { toolName: "transactions_search" }] },
  ] } as never);
  const result = await (await POST(request("Create a spending chart"))).json();
  expect(result.toolsUsed).toEqual(["transactions_search", "accounts_list"]);
  expect(JSON.stringify(result)).not.toContain("private");
});

const scopeTools = [
  ["accounts_list", "accounts"], ["accounts_getBalances", "accounts"],
  ["analytics_cashflow", "transactions"], ["transactions_search", "transactions"],
  ["goals_list", "planning"], ["forecast_evaluate", "planning"],
  ["forecast_evaluate", "accounts"], ["forecast_evaluate", "transactions"],
  ["imports_status", "imports"], ["transactions_previewCategory", "transactions"],
  ["reviews_investigate", "accounts"], ["reviews_investigate", "transactions"],
  ["reviews_start", "accounts"], ["reviews_start", "transactions"],
] as const;

it.each(scopeTools)("denies newly revoked %s evidence governed by %s", async (name, scope) => {
  await POST(request("Start a deep financial review"));
  const tools = vi.mocked(generateText).mock.calls[0][0].tools as unknown as Record<string, { execute: (input: unknown) => Promise<unknown> }>;
  const current = await requireWorkspace();
  vi.mocked(requireWorkspace).mockResolvedValue({ ...current, settings: { ...DEFAULT_SETTINGS, ai_data_scopes: DEFAULT_SETTINGS.ai_data_scopes.filter(value => value !== scope) } });
  await expect(tools[name].execute({ query: "synthetic", from: "2026-10-01", to: "2026-10-02", currencyCode: "EUR", horizonDays: 30, transactionIds: [requestId], categoryId: requestId })).rejects.toThrow(/disabled|permission/i);
});

const readTools = [
  ["accounts_getBalances", "imports", getBalances], ["analytics_cashflow", "imports", cashflow],
  ["forecast_evaluate", "imports", evaluateForecast], ["reviews_investigate", "imports", loadFinancialReviewEvidence],
  ["accounts_list", "accounts", listAccounts], ["accounts_getBalances", "accounts", getBalances],
  ["analytics_cashflow", "transactions", cashflow], ["transactions_search", "transactions", searchTransactions],
  ["goals_list", "planning", listGoals], ["forecast_evaluate", "planning", evaluateForecast],
  ["forecast_evaluate", "accounts", evaluateForecast], ["forecast_evaluate", "transactions", evaluateForecast],
  ["reviews_investigate", "accounts", loadFinancialReviewEvidence], ["reviews_investigate", "transactions", loadFinancialReviewEvidence],
  ["reviews_investigate", "planning", loadFinancialReviewEvidence], ["transactions_previewCategory", "transactions", loadCategoryPreview],
  ["reviews_start", "accounts", startFinancialReview], ["reviews_start", "transactions", startFinancialReview],
] as const;
it.each(readTools)("withholds %s when %s is revoked during its paused read", async (name, scope, read) => {
  const current = await requireWorkspace();
  let release!: (value: never) => void;
  let reading!: () => void;
  const started = new Promise<void>(resolve => { reading = resolve; });
  vi.mocked(read).mockImplementationOnce(async () => { reading(); return new Promise(resolve => { release = resolve; }); });
  let received: unknown;
  vi.mocked(generateText).mockImplementationOnce(async options => {
    const tools = options.tools as unknown as Record<string, { execute: (input: unknown) => Promise<unknown> }>;
    const result = tools[name].execute(name === "reviews_start" ? {} : { query: "synthetic", from: "2026-10-01", to: "2026-10-02", currencyCode: "EUR", horizonDays: 30, transactionIds: [requestId], categoryId: requestId });
    await started;
    vi.mocked(requireWorkspace).mockResolvedValue({ ...current, settings: { ...DEFAULT_SETTINGS, ai_data_scopes: DEFAULT_SETTINGS.ai_data_scopes.filter(value => value !== scope) } });
    release({ synthetic: "withheld evidence" } as never);
    await expect(result).rejects.toThrow(/disabled|permission/i);
    received = await result.catch(() => undefined);
    return { text: "Permission unavailable" };
  });
  expect((await POST(request("Start a deep financial review"))).status).toBe(200);
  expect(received).toBeUndefined();
});

it("allows unrelated tools and deliberately restored permissions in an existing request", async () => {
  await POST(request("Read my finances"));
  const current = await requireWorkspace();
  const tools = vi.mocked(generateText).mock.calls[0][0].tools as unknown as Record<string, { execute: (input?: unknown) => Promise<unknown> }>;
  vi.mocked(requireWorkspace).mockResolvedValue({ ...current, settings: { ...DEFAULT_SETTINGS, ai_data_scopes: ["planning"] } });
  await expect(tools.accounts_list.execute()).rejects.toThrow(/disabled/);
  expect(await tools.goals_list.execute()).toEqual({ synthetic: "listGoals" });
  vi.mocked(requireWorkspace).mockResolvedValue(current);
  expect(await tools.accounts_list.execute()).toEqual({ synthetic: "listAccounts" });
});

it("withholds import status revoked during a paused database read", async () => {
  await POST(request("Have imports completed?"));
  const current = await requireWorkspace();
  const tools = vi.mocked(generateText).mock.calls[0][0].tools as unknown as Record<string, { execute: () => Promise<unknown> }>;
  let release!: (value: unknown) => void;
  let reading!: () => void;
  const started = new Promise<void>(resolve => { reading = resolve; });
  const query = { select: () => query, eq: () => query, order: () => query, limit: async () => { reading(); return new Promise(resolve => { release = resolve; }); } };
  vi.mocked(requireWorkspace).mockResolvedValue({ ...current, supabase: { ...current.supabase, from: () => query } } as unknown as typeof current);
  const pending = tools.imports_status.execute();
  await started;
  vi.mocked(requireWorkspace).mockResolvedValue({ ...current, settings: { ...DEFAULT_SETTINGS, ai_data_scopes: ["accounts", "transactions", "planning"] } });
  release({ data: [{ id: "synthetic-import", filename: "synthetic.csv" }], error: null });
  await expect(pending).rejects.toThrow(/disabled/);
});

it("uses freshly checked workspace context for shared reads and denies a changed workspace", async () => {
  await POST(request("Read my accounts"));
  const current = await requireWorkspace();
  const tools = vi.mocked(generateText).mock.calls[0][0].tools as unknown as Record<string, { execute: () => Promise<unknown> }>;
  await tools.accounts_list.execute();
  expect(listAccounts).toHaveBeenCalledWith(current);
  vi.mocked(listAccounts).mockClear();
  vi.mocked(requireWorkspace).mockResolvedValue({ ...current, workspace: { ...current.workspace, id: "different-workspace" } });
  await expect(tools.accounts_list.execute()).rejects.toThrow("Workspace changed");
  expect(listAccounts).not.toHaveBeenCalled();
});

it("denies a workspace change during a read before releasing its result", async () => {
  await POST(request("Read my accounts"));
  const current = await requireWorkspace();
  const tools = vi.mocked(generateText).mock.calls[0][0].tools as unknown as Record<string, { execute: () => Promise<unknown> }>;
  vi.mocked(listAccounts).mockImplementationOnce(async () => {
    vi.mocked(requireWorkspace).mockResolvedValue({ ...current, workspace: { ...current.workspace, id: "different-workspace" } });
    return { synthetic: "withheld" } as never;
  });
  await expect(tools.accounts_list.execute()).rejects.toThrow("Workspace changed");
});

it("investigates remaining evidence when planning is already revoked before a new read", async () => {
  await POST(request("Review my finances"));
  const current = await requireWorkspace();
  const reduced = { ...current, settings: { ...DEFAULT_SETTINGS, ai_data_scopes: ["accounts", "transactions"] as const } };
  vi.mocked(requireWorkspace).mockResolvedValue(reduced as unknown as typeof current);
  const tools = vi.mocked(generateText).mock.calls[0][0].tools as unknown as Record<string, { execute: () => Promise<unknown> }>;
  await expect(tools.reviews_investigate.execute()).resolves.toEqual({ source: "exact evidence" });
  expect(loadFinancialReviewEvidence).toHaveBeenCalledWith(current.supabase, current.workspace, { timezone: reduced.settings.timezone, scopes: reduced.settings.ai_data_scopes, now: expect.any(Date) }, undefined);
});
it.each(["planning", "imports"] as const)("carries actual %s reads across a revocation after the read", async revoked => {
  await POST(request("Review my finances"));
  const current = await requireWorkspace();
  let checks = 0;
  vi.mocked(loadFinancialReviewEvidence).mockImplementationOnce(async () => {
    vi.mocked(requireWorkspace).mockImplementation(async () => ++checks === 1 ? current : { ...current, settings: { ...DEFAULT_SETTINGS, ai_data_scopes: DEFAULT_SETTINGS.ai_data_scopes.filter(scope => scope !== revoked) } });
    return { planning: { synthetic: "retained" } } as never;
  });
  const tools = vi.mocked(generateText).mock.calls[0][0].tools as unknown as Record<string, { execute: () => Promise<unknown> }>;
  await expect(tools.reviews_investigate.execute()).rejects.toThrow(new RegExp(`${revoked}.*disabled`));
});

it("preserves the separately authorized exact category command after data-scope revocation", async () => {
  await POST(request(`Set category of transaction ${requestId} to "Groceries"`));
  const current = await requireWorkspace();
  vi.mocked(requireWorkspace).mockResolvedValue({ ...current, settings: { ...DEFAULT_SETTINGS, ai_data_scopes: [] } });
  const tools = vi.mocked(generateText).mock.calls[0][0].tools as unknown as Record<string, { execute: (input: unknown) => Promise<unknown> }>;
  await tools.transactions_setCategory.execute({ transactionId: requestId, category: "Groceries" });
  expect(current.supabase.rpc).toHaveBeenCalledWith("chat_set_category", { p_request_id: requestId, p_transaction_id: requestId, p_category: "Groceries" });
  await expect(tools.transactions_setCategory.execute({ transactionId: requestId, category: "Other" })).rejects.toThrow("Action must match");
});

it.each(["before", "during"])("requires planning for recurring detail when revoked %s the read", async when => {
  await POST(request("Explain my transactions"));
  const context = await requireWorkspace();
  const revoked = { ...context, settings: { ...context.settings, ai_data_scopes: ["accounts", "transactions"] as typeof context.settings.ai_data_scopes } };
  if (when === "before") vi.mocked(requireWorkspace).mockResolvedValue(revoked);
  else vi.mocked(investigationDetail).mockImplementationOnce(async () => { vi.mocked(requireWorkspace).mockResolvedValue(revoked); return { series: {} } as unknown as Awaited<ReturnType<typeof investigationDetail>>; });
  const tools = vi.mocked(generateText).mock.calls[0][0].tools as unknown as Record<string, { execute: (input: unknown) => Promise<unknown> }>;
  await expect(tools.finance_detail.execute({ kind: "recurring", id: requestId })).rejects.toThrow(/disabled/);
  if (when === "before") expect(investigationDetail).not.toHaveBeenCalled();
});
it("allows transaction detail with planning disabled", async () => {
  await POST(request("Explain my transactions"));
  const context = await requireWorkspace();
  vi.mocked(requireWorkspace).mockResolvedValue({ ...context, settings: { ...context.settings, ai_data_scopes: ["accounts", "transactions"] } });
  const tools = vi.mocked(generateText).mock.calls[0][0].tools as unknown as Record<string, { execute: (input: unknown) => Promise<unknown> }>;
  await expect(tools.finance_detail.execute({ kind: "transaction", id: requestId })).resolves.toEqual({ synthetic: "detail" });
});

it("streams tool progress, answer text and the answer before durable publication finishes", async () => {
  let publish!: () => void;
  const context = await requireWorkspace();
  vi.mocked(context.supabase.rpc).mockImplementation((async (name: string) => name === "finish_chat_request" ? new Promise(resolve => { publish = () => resolve({ error: null, data: "completed" }); }) : { error: null, data: { started: true } }) as never);
  vi.mocked(generateText).mockImplementationOnce(async options => {
    const tools = options.tools as unknown as Record<string, { execute: (input: unknown, options: unknown) => Promise<unknown> }>;
    await tools.accounts_list.execute({}, { toolCallId: "call" });
    return { text: "Evidence reviewed", steps: [] };
  });
  const streamed = new Request("http://localhost/api/chat", { method: "POST", headers: { Accept: "application/x-ndjson" }, body: JSON.stringify({ conversationId: "00000000-0000-4000-8000-000000000002", requestId, message: "List accounts" }) });
  const response = await POST(streamed);
  expect(response.headers.get("content-type")).toContain("application/x-ndjson");
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let text = "";
  while (!text.includes('"type":"answer"')) text += (await reader.read()).value ?? "";
  expect(text).toContain('{"type":"tool","id":"call","name":"accounts_list","state":"running","input":{}}');
  expect(text).toContain('"state":"done"');
  expect(text).toContain('{"type":"delta","text":"Evidence reviewed"}');
  expect(text).not.toContain('"type":"result"');
  await vi.waitFor(() => expect(publish).toBeTypeOf("function"));
  publish();
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) text += chunk.value;
  expect(JSON.parse(text.trim().split("\n").at(-1)!)).toMatchObject({ type: "result", status: 200, body: { conversationId: "00000000-0000-4000-8000-000000000002" } });
});

it("switches to spoken call mode and offers call_replace_task only for this call's running requests", async () => {
  const running = "00000000-0000-4000-8000-000000000003";
  const post = (context: unknown) => POST(new Request("http://localhost/api/chat", { method: "POST", body: JSON.stringify({ conversationId: "00000000-0000-4000-8000-000000000002", requestId, message: "no, last month", context }) }));
  await post({ via: "call", runningTasks: [{ requestId: running, text: "Netto this month" }] });
  const options = vi.mocked(generateText).mock.calls[0][0];
  expect(options.instructions).toContain("live voice call");
  const tools = options.tools as unknown as Record<string, { execute: (input: unknown, options: unknown) => Promise<unknown> }>;
  await expect(tools.call_replace_task.execute({ requestId: "00000000-0000-4000-8000-000000000009" }, {})).rejects.toThrow("Only the latest request");
  expect(vi.mocked(modelForSettings).mock.calls.filter(call => call[1] !== "titles").at(-1)?.[1]).toBe("voice_call");
  await post(undefined);
  expect(vi.mocked(modelForSettings).mock.calls.filter(call => call[1] !== "titles").at(-1)?.[1]).toBe("chat");
  expect(vi.mocked(generateText).mock.calls[1][0].instructions).not.toContain("live voice call");
  expect(vi.mocked(generateText).mock.calls[1][0].tools).not.toHaveProperty("call_replace_task");
});

const streamed = async (body: Record<string, unknown>) => {
  const response = await POST(new Request("http://localhost/api/chat", { method: "POST", headers: { Accept: "application/x-ndjson" }, body: JSON.stringify({ conversationId: "00000000-0000-4000-8000-000000000002", requestId, message: "hey so can you explain my spending", ...body }) }));
  return (await response.text()).trim().split("\n").map(line => JSON.parse(line) as { type: string; title?: string });
};
const conversationWrites = async (row: unknown) => {
  const context = await requireWorkspace();
  const writes: { insert: unknown[]; update: unknown[] } = { insert: [], update: [] };
  const query = { select: () => query, eq: () => query, order: () => query, limit: async () => ({ data: [], error: null }), maybeSingle: async () => ({ data: row, error: null }),
    insert: async (values: unknown) => { writes.insert.push(values); return { error: null }; }, update: (values: unknown) => { writes.update.push(values); return query; },
    then: (resolve: (value: unknown) => unknown) => Promise.resolve({ error: null }).then(resolve) };
  vi.mocked(requireWorkspace).mockResolvedValue({ ...context, supabase: { ...context.supabase, from: () => query } } as unknown as typeof context);
  return writes;
};
it("streams the answer's first text before titling a typed chat", async () => {
  const writes = await conversationWrites(null);
  const events = await streamed({});
  expect(writes.insert[0]).toMatchObject({ title: "hey so can you explain my spending" });
  expect(writes.update).toContainEqual({ title: "Spending explained", title_settled: true });
  expect(events.findIndex(event => event.type === "delta")).toBeGreaterThanOrEqual(0);
  expect(events.findIndex(event => event.type === "title")).toBeGreaterThan(events.findIndex(event => event.type === "delta"));
  expect(events.findIndex(event => event.type === "title")).toBeLessThan(events.findIndex(event => event.type === "result"));
  expect(events.find(event => event.type === "title")?.title).toBe("Spending explained");
});
it("leaves a settled chat's title alone", async () => {
  const writes = await conversationWrites({ id: "c", title_settled: true });
  expect((await streamed({})).some(event => event.type === "title")).toBe(false);
  expect(generateObject).not.toHaveBeenCalled();
  expect(writes.update).toEqual([]);
});
it("never titles an artifact's chat", async () => {
  await conversationWrites({ id: "c", artifact_id: "00000000-0000-4000-8000-000000000007" });
  await streamed({});
  expect(generateObject).not.toHaveBeenCalled();
});
it("calls a chat started by a call Voice call, and titles each task without touching the chat", async () => {
  const writes = await conversationWrites(null);
  const events = await streamed({ context: { via: "call" } });
  expect(writes.insert[0]).toMatchObject({ title: "Voice call" });
  expect(writes.update).toEqual([]);
  expect(events.find(event => event.type === "title")?.title).toBe("Spending explained");
});
it("still answers when the title can't be written", async () => {
  generateObject.mockRejectedValueOnce(new Error("down"));
  vi.spyOn(console, "error").mockImplementation(() => {});
  const events = await streamed({});
  expect(events.some(event => event.type === "title")).toBe(false);
  expect(events.at(-1)).toMatchObject({ type: "result", status: 200 });
});
it("keeps running and publishes the answer after the client goes away", async () => {
  let release!: () => void;
  vi.mocked(generateText).mockImplementationOnce(async () => { await new Promise<void>(resolve => { release = resolve; }); return { text: "Saved while you were away" }; });
  const client = new AbortController();
  const response = await POST(new Request("http://localhost/api/chat", { method: "POST", signal: client.signal, headers: { Accept: "application/x-ndjson" },
    body: JSON.stringify({ conversationId: "00000000-0000-4000-8000-000000000002", requestId, message: "Explain my spending" }) }));
  client.abort();
  await response.body!.cancel();
  await vi.waitFor(() => expect(release).toBeTypeOf("function"));
  expect(vi.mocked(generateText).mock.calls[0][0]).not.toHaveProperty("abortSignal.aborted", true);
  release();
  await vi.mocked(after).mock.calls[0][0]();
  const rpc = vi.mocked((await requireWorkspace()).supabase.rpc);
  expect(rpc).not.toHaveBeenCalledWith("cancel_chat_request", expect.anything());
  expect(rpc.mock.calls.find(call => call[0] === "finish_chat_request")?.[1]).toMatchObject({ p_status: "completed", p_content: "Saved while you were away" });
});

it("stops at the next model step after an explicit cancel and never publishes over it", async () => {
  const context = await requireWorkspace();
  const query = { select: () => query, eq: () => query, order: () => query, limit: async () => ({ data: [], error: null }), maybeSingle: async () => ({ data: { id: "conversation", status: "canceled" }, error: null }) };
  vi.mocked(requireWorkspace).mockResolvedValue({ ...context, supabase: { ...context.supabase, from: () => query } } as unknown as typeof context);
  let signal: AbortSignal | undefined;
  vi.mocked(generateText).mockImplementationOnce(async options => {
    signal = (options as unknown as { abortSignal: AbortSignal }).abortSignal;
    await (options as unknown as { prepareStep: (step: { messages: unknown[] }) => Promise<unknown> }).prepareStep({ messages: [] });
    return { text: "Should not be published" };
  });
  const response = await POST(request("Explain my spending"));
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ status: "canceled" });
  expect(signal?.aborted).toBe(true);
  const finishes = vi.mocked(context.supabase.rpc).mock.calls.filter(call => call[0] === "finish_chat_request");
  expect(finishes.map(call => (call[1] as { p_status: string }).p_status)).toEqual(["failed"]);
  expect(vi.mocked(context.supabase.rpc)).not.toHaveBeenCalledWith("take_chat_steers", expect.anything());
});

const toolsOf = (index: number) => (vi.mocked(generateText).mock.calls[index]?.[0].tools ?? {}) as Record<string, SharedTool>;

it("offers shared expense reads only with transactions and planning, and the split write with transactions", async () => {
  const base = await requireWorkspace();
  await POST(request("What is owed?"));
  expect(toolsOf(0)).toHaveProperty("shared_expenses");
  expect(toolsOf(0)).toHaveProperty("shared_split");
  expect(toolsOf(0)).not.toHaveProperty("shared_split_confirm");
  vi.mocked(requireWorkspace).mockResolvedValue({ ...base, settings: { ...DEFAULT_SETTINGS, ai_data_scopes: ["transactions"] } } as unknown as typeof base);
  await POST(request("What is owed?"));
  expect(toolsOf(1)).not.toHaveProperty("shared_expenses");
  expect(toolsOf(1)).toHaveProperty("shared_split");
});

it("denies shared expense tools after their scope is revoked or the workspace changes", async () => {
  await POST(request("What is owed?"));
  const tools = toolsOf(0), current = await requireWorkspace();
  vi.mocked(requireWorkspace).mockResolvedValue({ ...current, settings: { ...DEFAULT_SETTINGS, ai_data_scopes: ["transactions"] } } as unknown as typeof current);
  await expect(tools.shared_expenses?.execute({}, {})).rejects.toThrow(/disabled/);
  vi.mocked(requireWorkspace).mockResolvedValue({ ...current, settings: { ...DEFAULT_SETTINGS, ai_data_scopes: [] } } as unknown as typeof current);
  await expect(tools.shared_split?.execute({ transactionId: TX, shares: [{ personName: "Ali", amount: "30" }] }, {})).rejects.toThrow(/disabled/);
  vi.mocked(requireWorkspace).mockResolvedValue({ ...current, workspace: { ...current.workspace, id: "different" } } as unknown as typeof current);
  await expect(tools.shared_split?.execute({ transactionId: TX, shares: [{ personName: "Ali", amount: "30" }] }, {})).rejects.toThrow("Workspace changed");
});

it("applies an exact shared split directly only for the pinned transaction, with no card", async () => {
  const shared = await useSharedDb();
  let result: unknown;
  vi.mocked(generateText).mockImplementationOnce(async options => {
    result = await (options.tools as Record<string, SharedTool>).shared_split?.execute({ transactionId: TX, shares: [{ personName: "Ali", amount: "30" }, { personId: SARA_ID, amount: "30" }] }, { toolCallId: "split" });
    return { text: "Split applied." };
  });
  const body = await (await shared.post("Split this dinner with Ali and Sara, 30 each", { context: { about: { kind: "transaction", id: TX, label: "Team dinner" } } })).json();
  expect(body.answer).toBe("Split applied.");
  expect(result).toMatchObject({ applied: true, href: `/money/transactions?transaction=${TX}` });
  expect(shared.calls.filter(call => call.name === "split_transaction")).toHaveLength(1);
  expect(shared.tables.agent_proposals?.[0]).toMatchObject({ kind: "shared_split", status: "accepted" });
});

it("uses a proposal card instead of applying directly when the transaction is not pinned", async () => {
  const shared = await useSharedDb();
  let result: unknown;
  vi.mocked(generateText).mockImplementationOnce(async options => {
    result = await (options.tools as Record<string, SharedTool>).shared_split?.execute({ transactionId: TX, shares: [{ personName: "Ali", amount: "30" }, { personId: SARA_ID, amount: "30" }] }, { toolCallId: "split" });
    return { text: "Waiting for you." };
  });
  const body = await (await shared.post("Split the dinner with Ali and Sara, 30 each")).json();
  expect(body.answer).toContain("```moneo-proposal\n");
  expect(result).toMatchObject({ proposed: expect.stringContaining("Team dinner") });
  expect(shared.calls.filter(call => call.name === "split_transaction")).toEqual([]);
  expect(shared.tables.agent_proposals?.[0]).toMatchObject({ kind: "shared_split", status: "proposed" });
});

it("in a voice call prepares the exact draft and refuses to confirm in the drafting turn", async () => {
  const shared = await useSharedDb();
  let draft: { proposalId: string } | undefined, confirmError: unknown, hasConfirm = false;
  vi.mocked(generateText).mockImplementationOnce(async options => {
    const tools = options.tools as Record<string, SharedTool>;
    hasConfirm = "shared_split_confirm" in tools;
    draft = await tools.shared_split?.execute({ transactionId: TX, shares: [{ personName: "Ali", amount: "30" }, { personName: "Sara", amount: "30" }] }, { toolCallId: "draft" }) as { proposalId: string };
    await tools.shared_split_confirm?.execute({
      proposalId: draft.proposalId, transactionId: TX, transactionVersion: 3, ownAmountMinor: "-3000",
      shares: [{ personId: ALI_ID, amountMinor: "-3000" }, { personId: SARA_ID, amountMinor: "-3000" }],
    }, { toolCallId: "confirm" }).catch((cause: unknown) => { confirmError = cause; });
    return { text: "I read back the split." };
  });
  const body = await (await shared.post("yes", { context: { via: "call", answered: [{ requestId, text: "Split the dinner", answer: "Ali 30 and Sara 30" }] } })).json();
  expect(body.answer).toContain("I read back the split.");
  expect(hasConfirm).toBe(true);
  expect(draft?.proposalId).toBeTruthy();
  expect(confirmError).toBeInstanceOf(Error);
  expect((confirmError as Error).message).toMatch(/later turn/);
  expect(shared.calls.filter(call => call.name === "split_transaction")).toEqual([]);
  expect(shared.tables.agent_proposals?.[0]).toMatchObject({ kind: "shared_split", status: "proposed" });
});
