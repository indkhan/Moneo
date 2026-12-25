import { expect, test } from "vitest";
import { connectedDefault, modelIsConnected, modelOptions } from "./model-options";

test("Claude-only installs offer and default to Claude without OpenAI", () => {
  const connections = { openai: false, claude: true, openrouter: false, antigravity: null };
  expect(modelOptions(connections).every(id => id.startsWith("claude-"))).toBe(true);
  expect(connectedDefault("chat", connections, "chatgpt")).toBe("claude-opus-5-5");
  expect(modelIsConnected("gpt-custom", connections)).toBe(false);
  expect(modelIsConnected("claude-future", connections)).toBe(true);
  expect(modelIsConnected("anthropic/claude-opus-5.5", connections)).toBe(false);
});

test("OpenRouter-only defaults use explicit OpenRouter IDs and combined connections include both catalogs", () => {
  const connections = { openai: false, claude: false, openrouter: true, antigravity: null };
  expect(connectedDefault("chat", connections, "chatgpt")).toBe("openai/gpt-6-luna");
  expect(modelOptions(connections).every(id => id.includes("/"))).toBe(true);
  expect(modelOptions({ ...connections, claude: true })).toEqual(expect.arrayContaining(["claude-opus-5-5", "openai/gpt-6.1-sol"]));
  expect(modelOptions({ openai: false, claude: false, openrouter: false, antigravity: null })).toEqual([]);
});

test("Antigravity models stay apart from Claude plan and OpenRouter IDs", () => {
  const connections = { openai: false, claude: true, openrouter: false, antigravity: ["gemini-4-neon-low", "claude-opus-5-5-low"] };
  expect(modelOptions(connections)).toEqual(expect.arrayContaining(["antigravity", "antigravity:gemini-4-neon-low", "antigravity:claude-opus-5-5-low", "claude-opus-5-5"]));
  expect(connectedDefault("chat", connections, "antigravity")).toBe("antigravity");
  expect(connectedDefault("chat", connections, "claude")).toBe("claude-opus-5-5");
  expect(connectedDefault("chat", { ...connections, claude: false }, "chatgpt")).toBe("antigravity");
  expect(modelIsConnected("antigravity:claude-opus-5-5-low", { ...connections, claude: false })).toBe(true);
  expect(modelIsConnected("antigravity:gemini-4-neon-low", { ...connections, antigravity: null })).toBe(false);
});
