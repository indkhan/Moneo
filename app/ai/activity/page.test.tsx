import { expect, it, vi } from "vitest";
import { renderToReadableStream } from "react-dom/server";

const tables: string[] = [];
const filters: [string, string][] = [];
const rows: Record<string, unknown[]> = {
  imports: [
    { id: "i1", filename: "failed.csv", status: "failed", total_rows: 1, new_rows: 0, matched_rows: 0, review_rows: 0, classification_review_rows: 0, rejected_rows: 0, error: "Bad file", attention_dismissed_at: null, created_at: "2026-10-02T10:00:00Z" },
    { id: "i2", filename: "fine.csv", status: "completed", total_rows: 2, new_rows: 2, matched_rows: 0, review_rows: 0, classification_review_rows: 0, rejected_rows: 0, error: null, attention_dismissed_at: null, created_at: "2026-10-01T10:00:00Z" },
  ],
  chat_requests: [{ id: "c1", conversation_id: "x", status: "completed", error: null, usage: null, answer: "Done", created_at: "2026-10-03T10:00:00Z", updated_at: "2026-10-03T10:00:00Z", attention_dismissed_at: null }],
};
const shared = vi.hoisted(() => ({ people: [] as { id: string; name: string }[], shares: [] as Record<string, unknown>[], reviews: [] as Record<string, unknown>[], allocations: [] as Record<string, unknown>[] }));
vi.mock("@/lib/finance/shared-expenses", () => ({
  listSharedExpensePeople: async () => shared.people,
  listPersonLines: async () => shared.shares,
  listLoanRepayments: async () => [],
  listSharedPaybackReviews: async () => shared.reviews,
  listSharedPaybackAllocations: async () => shared.allocations,
  createSharedExpensePerson: async () => { throw new Error("not in this test"); },
  decideSharedPayback: async () => {},
  undoSharedPayback: async () => {},
}));
vi.mock("../../money/shared-expenses/actions", () => ({ decidePaybackSafely: async () => ({}), undoPaybackAllocationSafely: async () => ({}), undoLoanRepaymentSafely: async () => ({}) }));
vi.mock("@/lib/auth", () => ({ requireWorkspace: async () => ({ workspace: { id: "w", locale: "en-US", timezone: "UTC" }, supabase: { from: (table: string) => {
  tables.push(table);
  let head = false;
  const query: Record<string, unknown> = { then: (resolve: (value: unknown) => void) => resolve(head ? { count: 0, error: null } : { data: rows[table] ?? [], error: null }) };
  query.select = (_cols: string, options?: { head?: boolean }) => { head = !!options?.head; return query; };
  for (const method of ["eq", "neq", "in", "is", "not", "order", "limit"]) query[method] = () => query;
  query.or = (value: string) => { filters.push([table, value]); return query; };
  return query;
} } }) }));

const { default: ActivityPage } = await import("./page");
async function render(filter?: string) {
  const stream = await renderToReadableStream(await ActivityPage({ searchParams: Promise.resolve({ filter }) }));
  await stream.allReady;
  return (await new Response(stream).text()).replaceAll("<!-- -->", "");
}

it("filters the shared feed and queries only the sources a filter shows", async () => {
  const all = await render();
  expect(all).toContain("fine.csv");
  expect(all).not.toContain("Chat reply completed");
  const attention = await render("attention");
  expect(attention).toContain("failed.csv");
  expect(attention).not.toContain("fine.csv");
  tables.length = 0;
  expect(await render("imports")).toContain("fine.csv");
  expect(tables).toEqual(["imports"]);
  expect(await render("chats")).toContain("Chat reply completed");
});

it("names what waits and keeps usage out of the attention row", async () => {
  const card = "00000000-0000-4000-8000-000000000012";
  rows.chat_requests.push({ id: "c3", conversation_id: "z", status: "completed", error: null, usage: { model: "secret-model", total_tokens: 5 }, created_at: "2026-10-05T10:00:00Z", updated_at: "2026-10-05T10:00:00Z",
    answer: ["Added.", "```moneo-proposals", JSON.stringify([card]), "```"].join(String.fromCharCode(10)) });
  rows.agent_proposals = [{ id: card, title: "Move Rent to Housing", chat_request_id: "c3" }];
  try {
    const attention = await render("attention");
    expect(attention).toContain("Needs attention");
    expect(attention).toContain("Move Rent to Housing");
    expect(attention).toContain("Ready to review");
    expect(attention).not.toContain("secret-model");
  } finally { rows.chat_requests.pop(); delete rows.agent_proposals; }
});

it("flags a chat reply whose cards are still open, even when not embedded in markdown", async () => {
  const card = "00000000-0000-4000-8000-000000000010";
  rows.chat_requests.push({ id: "c2", conversation_id: "y", status: "completed", error: null, usage: null, created_at: "2026-10-04T10:00:00Z", updated_at: "2026-10-04T10:00:00Z", answer: "Done." });
  rows.agent_proposals = [{ id: card, chat_request_id: "c2" }];
  try {
    const attention = await render("attention");
    expect(attention).toContain("Chat reply · 1 card waiting for you");
    expect(attention).toContain("/ai?conversation=y");
    expect(attention).not.toContain("Chat reply completed");
  } finally { rows.chat_requests.pop(); delete rows.agent_proposals; }
});

it("drops a failed chat reply from Needs attention once the conversation recovers", async () => {
  rows.chat_requests.push(
    { id: "cf", conversation_id: "recovered", status: "failed", error: "Timeout", usage: null, answer: null, created_at: "2026-10-04T10:00:00Z", updated_at: "2026-10-04T10:00:00Z", attention_dismissed_at: null },
    { id: "cs", conversation_id: "recovered", status: "completed", error: null, usage: null, answer: "All set", created_at: "2026-10-04T10:05:00Z", updated_at: "2026-10-04T10:05:00Z", regenerates: "cf", attention_dismissed_at: null },
  );
  try {
    const attention = await render("attention");
    expect(attention).not.toContain("/ai?conversation=recovered");
  } finally { rows.chat_requests.splice(-2, 2); }
});

it("asks exactly one payback question per booked payment, with sender, amount and bank reference, and writes nothing to open it", async () => {
  const person = "00000000-0000-4000-8000-000000000081", shareId = "00000000-0000-4000-8000-000000000082", payment = "00000000-0000-4000-8000-000000000083";
  const question = {
    paymentId: payment, paymentVersion: 2, personId: person, candidatePersonIds: [person], suggestedShareIds: [shareId],
    description: "Transfer from Ali · DINNER REF 123", postedOn: "2026-10-04", currencyCode: "EUR", amountMinor: "3000", remainingMinor: "3000", status: "pending",
  };
  shared.people = [{ id: person, name: "Ali" }];
  shared.shares = [{ id: shareId, personId: person, personName: "Ali", transactionId: "00000000-0000-4000-8000-000000000084", transactionVersion: 1, description: "Dinner", postedOn: "2026-10-01", currencyCode: "EUR", originalMinor: "3000", openMinor: "3000" }];
  shared.reviews = [question, question];
  try {
    const html = await render("attention");
    const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(html.match(/aria-label="Who sent this\?"|>Not a payback</g)).toHaveLength(1);
    expect(text).toContain("Ali sent €30.00");
    expect(text).toContain("DINNER REF 123");
    expect(text).toContain("Dinner · Oct 1 €30.00");
    expect(html).toContain(">Confirm<");
  } finally {
    shared.people = []; shared.shares = []; shared.reviews = [];
  }
});

it("asks for unresolved imports directly under Needs attention, excluding dismissed failures", async () => {
  filters.length = 0;
  await render();
  expect(filters).toEqual([]);
  await render("attention");
  expect(filters).toContainEqual(["imports", "and(status.eq.failed,attention_dismissed_at.is.null),review_rows.gt.0,classification_review_rows.gt.0"]);
});
