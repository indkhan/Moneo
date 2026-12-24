import { serviceKey } from "@/lib/service-keys";
import { chatgptStatus } from "./chatgpt";
import { isPlanSource, PLANS } from "./plans";

export async function aiConfigured() {
  const [openai, openrouter, chatgpt] = await Promise.all([serviceKey("openai_api_key"), serviceKey("openrouter_api_key"), chatgptStatus()]);
  return Boolean(openai || openrouter) || chatgpt.signedIn || (isPlanSource(chatgpt.source) && (await PLANS[chatgpt.source].account()).signedIn);
}

export const voiceApiKey = () => serviceKey("openai_api_key");
