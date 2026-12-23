import { expect, it, vi } from "vitest";
import { filterCommands, type Command } from "@/components/command-palette";

const path = vi.hoisted(() => ({ current: "/money/transactions" }));
vi.mock("next/navigation", () => ({ usePathname: () => path.current, useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/components/ai-panel", () => ({ AiPanel: () => <button>Ask Moneo</button> }));
const { activeItem } = await import("./nav-items");

it("marks the most specific nav item active", () => {
  expect(activeItem("/")?.href).toBe("/");
  expect(activeItem("/ai/activity/123")?.href).toBe("/ai/activity");
  expect(activeItem("/ai/evidence/9")?.href).toBe("/ai");
  expect(activeItem("/ai/artifacts/a1")?.href).toBe("/ai/artifacts");
  expect(activeItem("/plan/spending")?.href).toBe("/plan/spending");
  expect(activeItem("/import/abc/review")?.href).toBe("/import");
  expect(activeItem("/planner")).toBeUndefined();
});

it("filters commands by every typed word", () => {
  const command = (label: string, group: string, keywords?: string): Command => ({ id: label, label, group, keywords, run: () => {} });
  const commands = [command("Transactions", "Pages", "Money"), command("Checking", "Accounts", "account transactions"), command("New AI chat", "Actions")];
  expect(filterCommands(commands, "").length).toBe(3);
  expect(filterCommands(commands, "TRANS").map(c => c.id)).toEqual(["Transactions", "Checking"]);
  expect(filterCommands(commands, "account check").map(c => c.id)).toEqual(["Checking"]);
  expect(filterCommands(commands, "zzz")).toEqual([]);
});

