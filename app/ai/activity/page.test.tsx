import { expect, it, vi } from "vitest";
import { renderToReadableStream } from "react-dom/server";

const tables: string[] = [];
const filters: [string, string][] = [];
const rows: Record<string, unknown[]> = {
  imports: [
    { id: "i1", filename: "failed.csv", status: "failed", total_rows: 1, new_rows: 0, matched_rows: 0, review_rows: 0, classification_review_rows: 0, rejected_rows: 0, error: "Bad file", created_at: "2026-10-02T10:00:00Z" },
    { id: "i2", filename: "fine.csv", status: "completed", total_rows: 2, new_rows: 2, matched_rows: 0, review_rows: 0, classification_review_rows: 0, rejected_rows: 0, error: null, created_at: "2026-10-01T10:00:00Z" },
  ],
  chat_requests: [{ id: "c1", conversation_id: "x", status: "completed", error: null, usage: null, answer: "Done", updated_at: "2026-10-03T10:00:00Z" }],
};
const shared = vi.hoisted(() => ({ people: [] as { id: string; name: string }[], shares: [] as Record<string, unknown>[], reviews: [] as Record<string, unknown>[], allocations: [] as Record<string, unknown>[] }));
vi.mock("@/lib/finance/shared-expenses", () => ({
  listSharedExpensePeople: async () => shared.people,
  listSharedExpenseShares: async () => shared.shares,
  listSharedPaybackReviews: async () => shared.reviews,
  listSharedPaybackAllocations: async () => shared.allocations,
  createSharedExpensePerson: async () => { throw new Error("not in this test"); },
  decideSharedPayback: async () => {},
  undoSharedPayback: async () => {},
}));
vi.mock("../../money/shared-expenses/actions", () => ({ decidePaybackSafely: async () => ({}), undoPaybackAllocationSafely: async () => ({}) }));
vi.mock("@/lib/auth", () => ({ requireWorkspace: async () => ({ workspace: { id: "w", locale: "en-US", timezone: "UTC" }, supabase: { from: (table: string) => {
  tables.push(table);
  const query: Record<string, unknown> = { then: (resolve: (value: unknown) => void) => resolve({ data: rows[table] ?? [], error: null }) };
  for (const method of ["select", "eq", "neq", "in", "not", "order", "limit"]) query[method] = () => query;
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
  rows.chat_requests.push({ id: "c3", conversation_id: "z", status: "completed", error: null, usage: { model: "secret-model", total_tokens: 5 }, updated_at: "2026-10-05T10:00:00Z",
    answer: ["Added.", "```moneo-proposals", JSON.stringify([card]), "```"].join(String.fromCharCode(10)) });
  rows.agent_proposals = [{ id: card, title: "Move Rent to Housing" }];
  try {
    const attention = await render("attention");
    expect(attention).toContain("Needs attention");
    expect(attention).toContain("Move Rent to Housing");
    expect(attention).toContain("Ready to review");
    expect(attention).not.toContain("secret-model");
  } finally { rows.chat_requests.pop(); delete rows.agent_proposals; }
});

it("flags a chat reply whose cards are still open, even after the user left before it finished", async () => {
  const card = "00000000-0000-4000-8000-000000000010", decided = "00000000-0000-4000-8000-000000000011";
  rows.chat_requests.push({ id: "c2", conversation_id: "y", status: "completed", error: null, usage: null, updated_at: "2026-10-04T10:00:00Z",
    answer: ["Added.", "```moneo-proposals", JSON.stringify([card, decided]), "```"].join(String.fromCharCode(10)) });
  rows.agent_proposals = [{ id: card }];
  try {
    const attention = await render("attention");
    expect(attention).toContain("Chat reply · 1 card waiting for you");
    expect(attention).toContain("/ai?conversation=y");
    expect(attention).not.toContain("Chat reply completed");
  } finally { rows.chat_requests.pop(); delete rows.agent_proposals; }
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
    expect(html.match(/Is this a payback\?/g)).toHaveLength(1);
    expect(html).toContain("Ali sent €30.00. Is this a payback?");
    expect(html).toContain("DINNER REF 123");
    expect(html).toContain("Identified sender: Ali");
    expect(html).toContain("Ali owes €30.00 → €0.00 after this link");
    expect(html).toContain("Unused remainder: €0.00");
    expect(html).toContain(">Confirm<");
    expect(html).toContain("Choose shares");
    expect(html).toContain("Something else");
  } finally {
    shared.people = []; shared.shares = []; shared.reviews = [];
  }
});

it("asks for unresolved imports directly under Needs attention, so old ones cannot fall out of a sample", async () => {
  filters.length = 0;
  await render();
  expect(filters).toEqual([]);
  await render("attention");
  expect(filters).toContainEqual(["imports", "status.eq.failed,review_rows.gt.0,classification_review_rows.gt.0"]);
});
