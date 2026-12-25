import { createOpenAI } from "@ai-sdk/openai";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { defaultSettingsMiddleware, wrapLanguageModel, type LanguageModel, type ToolSet } from "ai";
import { qaMockAi } from "@/lib/env";
import { serviceKey } from "@/lib/service-keys";
import { antigravityAccount, antigravityModel } from "./antigravity";
import { ANTIGRAVITY_PROVIDER, isAntigravityModel } from "./antigravity-ids";
import { chatgptFetch, usesChatGPT } from "./chatgpt";
import { claudeAccount, claudeModel, type ClaudeSteering } from "./claude";
import { usageMiddleware, type UsageScope, type UsageSource } from "./usage-ledger";

type SourceModel = Parameters<typeof wrapLanguageModel>[0]["model"];

const usageScopes = new WeakMap<object, { scope: UsageScope; source: UsageSource }>();

function recorded(model: SourceModel, scope: UsageScope, source: UsageSource) {
  const wrapped = wrapLanguageModel({ model, middleware: usageMiddleware(scope, source) });
  usageScopes.set(wrapped, { scope, source });
  return wrapped;
}

async function sourceModel(modelId: string): Promise<{ model: SourceModel; source: UsageSource }> {
  if (qaMockAi()) return { model: (await import("./qa-model")).qaModel(modelId), source: "local" };
  if (isAntigravityModel(modelId)) {
    const account = await antigravityAccount();
    if (!account.signedIn) throw new Error(account.problem ?? (account.installed ? "Antigravity is signed out. Sign in under Settings → AI." : "Antigravity isn't installed on this computer. Install it, or pick another AI under Settings → AI."));
    return { model: antigravityModel(modelId), source: "antigravity" };
  }
  if (modelId.includes("/")) {
    const apiKey = await serviceKey("openrouter_api_key");
    if (!apiKey) throw new Error("Model IDs with a / run on OpenRouter. Add an OpenRouter API key under Settings → AI access.");
    return { model: createOpenRouter({ apiKey }).chat(modelId), source: "openrouter" };
  }
  if (modelId.startsWith("claude-")) {
    const account = await claudeAccount();
    if (!account.signedIn) throw new Error(account.problem ?? "Claude models run on your Claude plan. Sign in with Claude under Settings → AI access.");
    return { model: await claudeModel(modelId), source: "claude" };
  }
  if (await usesChatGPT()) {
    return { model: wrapLanguageModel({ model: createOpenAI({ apiKey: "chatgpt", fetch: chatgptFetch })(modelId),
      middleware: defaultSettingsMiddleware({ settings: { providerOptions: { openai: { store: false } } } }) }), source: "chatgpt" };
  }
  const apiKey = await serviceKey("openai_api_key");
  if (apiKey) return { model: createOpenAI({ apiKey })(modelId), source: "openai" };
  const openRouterKey = await serviceKey("openrouter_api_key");
  if (openRouterKey) return { model: createOpenRouter({ apiKey: openRouterKey }).chat(`openai/${modelId}`), source: "openrouter" };
  throw new Error("No AI is set up. Sign in with ChatGPT, Claude or Antigravity, or add an API key under Settings → AI access.");
}

export async function buildModel(modelId: string, scope: UsageScope) {
  const { model, source } = await sourceModel(modelId);
  return recorded(model, scope, source);
}

export async function withOwnTools<T extends ToolSet>(model: Exclude<LanguageModel, string>, tools: T, steering?: ClaudeSteering): Promise<{ model: LanguageModel; tools: T | undefined }> {
  const withMcp = model.provider === ANTIGRAVITY_PROVIDER ? antigravityModel(model.modelId, tools) : await claudeModel(model.modelId, tools, steering);
  const usage = usageScopes.get(model);
  return { model: usage ? recorded(withMcp, usage.scope, usage.source) : withMcp, tools: undefined };
}
