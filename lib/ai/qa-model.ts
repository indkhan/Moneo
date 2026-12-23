import "server-only";
import { MockLanguageModelV3 } from "ai/test";

type Prompt = { role: string; content: unknown }[];
const SCRIPTED = /\[\[qa-tool (\w+) (\{[\s\S]*?\})\]\]/;

function scriptedCall(prompt: Prompt) {
  const last = prompt.at(-1);
  if (last?.role !== "user") return null;
  const parts = Array.isArray(last.content) ? last.content as { type?: string; text?: string }[] : [];
  const found = SCRIPTED.exec(parts.map(part => part.text ?? "").join("\n"));
  return found?.[1] && found[2] ? { toolName: found[1], input: found[2] } : null;
}

export function qaModel(modelId: string) {
  const text = "Synthetic QA reply.";
  const finishReason = { unified: "stop", raw: undefined } as const;
  const usage = {
    inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: 1, text: 1, reasoning: 0 },
  };
  return new MockLanguageModelV3({
    modelId,
    doGenerate: async () => ({ content: [{ type: "text", text }], finishReason, usage, warnings: [] }),
    doStream: async ({ prompt }) => {
      const call = scriptedCall(prompt);
      return {
        stream: new ReadableStream({
          start(controller) {
            controller.enqueue({ type: "stream-start", warnings: [] });
            if (call) controller.enqueue({ type: "tool-call", toolCallId: crypto.randomUUID(), ...call });
            else {
              controller.enqueue({ type: "text-start", id: "answer" });
              controller.enqueue({ type: "text-delta", id: "answer", delta: text });
              controller.enqueue({ type: "text-end", id: "answer" });
            }
            controller.enqueue({ type: "finish", finishReason: call ? { unified: "tool-calls", raw: undefined } : finishReason, usage });
            controller.close();
          },
        }),
      };
    },
  });
}
