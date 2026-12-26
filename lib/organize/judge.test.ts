import { expect, it, vi } from "vitest";
import { judgeMoves, judgeReceived, type Received } from "./meaning";
import type { Ask } from "./organizer";

const line = (id: string, amountMinor: bigint, description: string) => ({ id, date: "2026-12-01", amountMinor, currency: "EUR", description });
const received = (key: string, kind: string, name: string, ids: string[]): Received => ({ key, kind, name, category: null, payments: ids.map(id => line(id, 2000n, `${name} DE89370400440532013000`)), paidBefore: [] });
const answering = (answers: unknown[]) => vi.fn<Ask>(async () => ({ answers }));

it("writes what the AI is sure of for every payment of that payee, and keeps the rest as a guess to ask about", async () => {
  const ask = answering([{ ref: "q1", meaning: "back", confidence: 90, reason: "refund" }, { ref: "q2", meaning: "earned", confidence: 40, reason: "unclear" }, { ref: "q9", meaning: "back", confidence: 99, reason: "not asked" }]);
  const { readings, guesses } = await judgeReceived([received("shop", "merchant", "Buchladen", ["a", "b"]), received("anna", "person", "Anna Beispiel", ["c"])], ask);
  expect(readings).toEqual([{ id: "a", meaning: "back" }, { id: "b", meaning: "back" }]);
  expect([...guesses]).toEqual([["c", "earned"]]);
});

it("never sends an account number, nor a person's name as the sender", async () => {
  const ask = answering([]);
  await judgeReceived([received("anna", "person", "Anna Beispiel", ["c"])], ask);
  const sent = ask.mock.calls[0]?.[0].prompt ?? "";
  expect(sent).not.toContain("DE89370400440532013000");
  expect(JSON.parse(sent).items[0].from).toEqual({ kind: "person", name: null });
});

it("decides a possible move between own accounts only when sure, and says which it looked at", async () => {
  const pairs = [{ out: line("o", -5000n, "Sparen"), into: line("i", 5000n, "Sparen") }];
  const ask = answering([{ ref: "q1", same: true, confidence: 95 }, { ref: "q2", same: false, confidence: 50 }]);
  expect(await judgeMoves([{ id: "m1", from: "Giro", to: "Tagesgeld", pairs }, { id: "m2", from: "Giro", to: "Karte", pairs }], ask)).toMatchObject({ decided: [{ id: "m1", same: true }], asked: ["m1", "m2"] });
});
