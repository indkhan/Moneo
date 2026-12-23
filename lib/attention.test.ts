import { beforeEach, expect, it, vi } from "vitest";
import type { Db } from "@/lib/database";

type Row = Record<string, unknown>;
const tables: Record<string, Row[]> = {};
const db = { from: (table: string) => {
  const checks: ((row: Row) => boolean)[] = [];
  const query = {
    select: () => query, order: () => query, limit: () => query, or: () => query, not: () => query,
    eq: (column: string, value: unknown) => { if (column !== "workspace_id") checks.push(row => row[column] === value); return query; },
    neq: (column: string, value: unknown) => { checks.push(row => row[column] !== value); return query; },
    is: (column: string, value: unknown) => { checks.push(row => (row[column] ?? null) === value); return query; },
    in: (column: string, values: unknown[]) => { checks.push(row => values.includes(row[column])); return query; },
    then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: (tables[table] ?? []).filter(row => checks.every(check => check(row))), error: null }).then(resolve),
  };
  return query;
} } as unknown as Db;
const chat = (id: string, conversation_id: string, status: string, minute: number, extra: Row = {}) => ({ id, conversation_id, status, created_at: `2026-10-04T10:0${minute}:00Z`, updated_at: `2026-10-04T10:0${minute}:00Z`, ...extra });
const load = async () => (await import("./attention")).loadAttention(db, "w");
beforeEach(() => { vi.resetModules(); for (const key of Object.keys(tables)) delete tables[key]; });

it("names a chat by the card that waits in it, once, however many cards it holds", async () => {
  tables.chat_requests = [chat("c1", "holiday", "completed", 1)];
  tables.agent_proposals = [{ title: "Move Rent to Housing", chat_request_id: "c1", status: "proposed" }, { title: "Add a goal", chat_request_id: "c1", status: "failed" }, { title: "Done already", chat_request_id: "c1", status: "applied" }];
  expect(await load()).toEqual([expect.objectContaining({ title: "Move Rent to Housing", detail: "2 cards in chat", href: "/ai?conversation=holiday", dismissible: false })]);
});

it("keeps a failed chat reply only until that conversation is answered", async () => {
  tables.chat_requests = [chat("f1", "retried", "failed", 1), chat("ok", "retried", "completed", 3, { regenerates: "f1" }), chat("f2", "broken", "failed", 5), chat("old", "broken", "completed", 2), chat("f3", "hidden", "failed", 6, { attention_dismissed_at: "2026-10-05T00:00:00Z" })];
  expect((await load()).map(item => item.id)).toEqual(["f2"]);
});

it("sends a failed import to a retry and an unfinished one to its rows, newest first", async () => {
  tables.imports = [{ id: "bad", filename: "bad.csv", status: "failed", review_rows: 0, classification_review_rows: 0, error: "Bad file", created_at: "2026-10-01T10:00:00Z" },
    { id: "rows", filename: "rows.csv", status: "completed", review_rows: 1, classification_review_rows: 2, error: null, created_at: "2026-10-02T10:00:00Z" }];
  expect(await load()).toEqual([expect.objectContaining({ id: "rows", detail: "3 rows to check", href: "/import/rows/review", dismissible: false }), expect.objectContaining({ id: "bad", detail: "Bad file", href: "/import", dismissible: true })]);
});
