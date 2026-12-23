import { expect, it } from "vitest";
import type { HistoryThread } from "./conversation-history";
import { threadGroups } from "./thread-groups";

it("groups chats by the owner's day, so a chat just after midnight in Berlin is today's", () => {
  const thread = (id: string, created_at: string) => ({ id, created_at }) as unknown as HistoryThread;
  const groups = threadGroups([thread("a", "2026-12-22T23:30:00Z"), thread("b", "2026-12-22T10:00:00Z"), thread("c", "2026-12-17T10:00:00Z"), thread("d", "2026-12-16T10:00:00Z"), thread("e", "2026-11-02T10:00:00Z")], "2026-12-23", "Europe/Berlin", "en-GB");
  expect(groups.map(group => [group.label, group.threads.map(item => item.id)])).toEqual([["Today", ["a"]], ["Yesterday", ["b"]], ["Last 7 days", ["c"]], ["December 2026", ["d"]], ["November 2026", ["e"]]]);
});
