import "server-only";
import { MockLanguageModelV3 } from "ai/test";
import { qaHelperAnswer } from "./qa-helper";

type Prompt = { role: string; content: unknown }[];
const SCRIPTED = /\[\[qa-tool (\w+) (\{[\s\S]*?\})\]\]/;

function asked(prompt: Prompt) {
  const last = prompt.at(-1), parts = last?.role === "user" && Array.isArray(last.content) ? last.content as { type?: string; text?: string }[] : [];
  return parts.map(part => part.text ?? "").join("\n");
}

function scriptedCall(prompt: Prompt) {
  const found = SCRIPTED.exec(asked(prompt));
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
    doGenerate: async ({ prompt }) => ({ content: [{ type: "text", text: qaHelperAnswer(asked(prompt)) ?? text }], finishReason, usage, warnings: [] }),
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
