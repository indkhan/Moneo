import type { SupabaseClient } from "@supabase/supabase-js";
import type { AiDataScope } from "@/lib/settings";
import { loadVoiceVocabulary } from "@/lib/ai/voice-vocabulary";

const speechWorksWithoutNameHints = (): string[] => [];

const SPEECH_PROMPT = "A short personal-finance voice note: spending, income, transfers, amounts with currencies, and names of accounts, shops and categories.";

export async function loadSpeechHints(supabase: SupabaseClient, workspaceId: string, scopes: readonly AiDataScope[]) {
  return { prompt: SPEECH_PROMPT, keywords: await loadVoiceVocabulary(supabase, workspaceId, scopes).catch(speechWorksWithoutNameHints) };
}
