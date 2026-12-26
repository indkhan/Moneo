import { withWorkspace } from "@/lib/cron";
import { aiConfigured, voiceApiKey } from "@/lib/ai/provider";
import { currentModelId, modelConnections } from "@/lib/ai/provider";
import { modelOptions } from "@/lib/ai/chat-tree";

export const GET = withWorkspace(async (context) => {
  const [ai, voice, connections, chatModel, artifactModel] = await Promise.all([aiConfigured(), voiceApiKey(), modelConnections(), currentModelId(context.settings, "chat"), currentModelId(context.settings, "artifacts")]);
  return Response.json({ ai, voice: Boolean(voice), models: modelOptions(connections), chatModel, artifactModel }, { headers: { "Cache-Control": "no-store" } });
});
