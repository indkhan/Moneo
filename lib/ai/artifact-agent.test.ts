import { beforeEach, expect, it, vi } from "vitest";
import { generateText } from "ai";
import type { z } from "zod";
import { artifactTools } from "./artifact-agent";

vi.mock("ai", async importOriginal => ({ ...await importOriginal<object>(), generateText: vi.fn() }));
vi.mock("@/lib/ai/provider", () => ({ modelForSettings: async () => ({ modelId: "test-model" }) }));
const queries = vi.hoisted(() => ({ run: async (): Promise<Record<string, unknown>> => ({ recurring: { schedules: [] } }) }));
vi.mock("@/lib/ai/artifact-data", async importOriginal => ({ ...await importOriginal<object>(), runArtifactQueries: () => queries.run() }));
const preview = vi.hoisted(() => ({ seen: null as null | { label: string; png: Uint8Array; problems: string[] }[] }));
vi.mock("@/lib/ai/artifact-preview", () => ({ lookAt: async () => preview.seen }));

const BROKEN = "<html><body><script>const x = list.filter(s => (s.a || (s.b)) : [];</script></body></html>";
const FIXED = "<html><body><script>const x = [];</script></body></html>";

type Saved = { version: number; request_id: string | null; html: string };
function run(versions: Saved[] = [{ version: 1, request_id: null, html: "<p>v1</p>" }], branch = new Set(["this-turn"])) {
  const inserts: Record<string, unknown>[] = [];
  let version: number | undefined;
  const query: Record<string, unknown> = {};
  for (const name of ["select", "order", "limit", "update"]) query[name] = () => query;
  query.eq = (column: string, value: unknown) => { if (column === "version") version = value as number; return query; };
  query.single = async () => ({ data: versions.find(row => row.version === version), error: null });
  query.maybeSingle = async () => ({ data: versions.reduce((newest, row) => row.version > newest.version ? row : newest), error: null });
  query.insert = async (row: Record<string, unknown>) => { inserts.push(row); return { error: null }; };
  query.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data: versions, error: null }).then(resolve);
  const context = { supabase: { from: () => { version = undefined; return query; } }, workspace: { id: "w", locale: "en-GB" }, settings: { timezone: "Europe/Berlin" } };
  const tools = artifactTools({ context, artifactId: "a", requestId: "this-turn", branch, signal: new AbortController().signal, ensureActive: async () => {}, scalable: null, ownerWords: [], session: [] } as never);
  const write = (input: object) => (tools.write_page.execute as unknown as (input: object, options: object) => Promise<Record<string, unknown>>)(input, { toolCallId: "t", messages: [] });
  return { inserts, write };
}
const input = { title: "Subscription radar", brief: "Outgoing items only", queries: [{ name: "recurring", source: "recurring", input: {} }] };

beforeEach(() => { vi.mocked(generateText).mockReset(); preview.seen = null; });

it("sends a page whose script doesn't parse back to the designer and saves the fixed one", async () => {
  vi.mocked(generateText).mockResolvedValueOnce({ text: BROKEN } as never).mockResolvedValueOnce({ text: FIXED } as never);
  const { inserts, write } = run();
  expect(await write(input)).toMatchObject({ saved: true, pageVersion: 2 });
  expect(inserts).toEqual([expect.objectContaining({ html: FIXED, version: 2 })]);
  expect(String(vi.mocked(generateText).mock.calls[1][0].prompt)).toContain("does not parse");
});

it("changes the page of the reply being continued, not a newer one from another branch, and files the new version under this turn", async () => {
  vi.mocked(generateText).mockResolvedValue({ text: FIXED } as never);
  const { inserts, write } = run([{ version: 1, request_id: "first", html: "<p>monthly</p>" }, { version: 2, request_id: "regenerated", html: "<p>weekly</p>" }], new Set(["first", "this-turn"]));
  expect(await write(input)).toMatchObject({ saved: true, pageVersion: 3 });
  const prompt = String(vi.mocked(generateText).mock.calls[0]?.[0].prompt);
  expect(prompt).toContain("<p>monthly</p>");
  expect(prompt).not.toContain("<p>weekly</p>");
  expect(inserts).toEqual([expect.objectContaining({ version: 3, request_id: "this-turn" })]);
});

it("keeps the current version when the designer can't produce a page that parses", async () => {
  vi.mocked(generateText).mockResolvedValue({ text: BROKEN } as never);
  const { inserts, write } = run();
  const result = await write(input);
  expect(result).toMatchObject({ saved: false });
  expect(String((result.errors as string[])[0])).toContain("current version was kept");
  expect(inserts).toEqual([]);
  expect(generateText).toHaveBeenCalledTimes(3);
});

it("shows the designer every query's shape even when an earlier one is large", async () => {
  const rows = Array.from({ length: 100 }, (_, index) => ({ merchant: `Merchant ${index}`, amount_minor: "-1250", note: "x".repeat(200) }));
  queries.run = async () => ({ history: { groups: rows }, balances: { accounts: [{ name: "Giro", currency: "EUR", balance_minor: "100346" }] } });
  vi.mocked(generateText).mockResolvedValue({ text: FIXED } as never);
  await run().write({ ...input, queries: [{ name: "history", source: "transactions", input: {} }, { name: "balances", source: "balances", input: {} }] });
  const prompt = String(vi.mocked(generateText).mock.calls[0][0].prompt);
  expect(prompt).toContain("balance_minor");
  expect(prompt).toContain("Merchant 0");
  expect(prompt).toMatch(/97 more/);
});

it("shows the designer how its page renders and saves the version it fixes, or keeps it when it says OK", async () => {
  const LOOKED = "<html><body><p>roomier</p></body></html>";
  preview.seen = [{ label: "Phone, light", png: new Uint8Array([137, 80]), problems: ["The page scrolls sideways at 390px wide"] }];
  vi.mocked(generateText).mockResolvedValueOnce({ text: FIXED } as never).mockResolvedValueOnce({ text: LOOKED } as never).mockResolvedValueOnce({ text: "OK" } as never);
  const first = run();
  expect(await first.write(input)).toMatchObject({ saved: true });
  expect(first.inserts).toEqual([expect.objectContaining({ html: LOOKED })]);
  const look = vi.mocked(generateText).mock.calls[1][0] as unknown as { messages: { role: string; content: unknown }[] };
  expect(JSON.stringify(look.messages.at(-1)?.content)).toContain("scrolls sideways");
  expect(look.messages.at(-1)?.content).toEqual(expect.arrayContaining([expect.objectContaining({ type: "file", mediaType: "image/png" })]));

  vi.mocked(generateText).mockReset().mockResolvedValueOnce({ text: FIXED } as never).mockResolvedValueOnce({ text: "OK" } as never);
  const second = run();
  await second.write(input);
  expect(second.inserts).toEqual([expect.objectContaining({ html: FIXED })]);
});

const CARD_ID = "00000000-0000-4000-8000-0000000000c1";
type CardVersionRow = { version: number; request_id: string | null; source: string; compiled: string; suggested_w: number | null; suggested_h: number | null };
function cardRun(versions: CardVersionRow[], branch = new Set(["first", "this-turn"])) {
  const inserts: Record<string, unknown>[] = [];
  const from = (table: string) => {
    const filters: Record<string, unknown> = {};
    const query: Record<string, unknown> = {};
    for (const name of ["select", "order", "limit", "update", "is"]) query[name] = () => query;
    query.eq = (column: string, value: unknown) => { filters[column] = value; return query; };
    query.maybeSingle = async () => table === "artifact_cards" ? { data: { id: CARD_ID }, error: null }
      : { data: filters.version ? versions.find(row => row.version === filters.version) ?? null : versions.at(-1) ?? null, error: null };
    query.insert = (row: Record<string, unknown>) => {
      inserts.push({ table, ...row });
      return { select: () => ({ single: async () => ({ data: { id: CARD_ID }, error: null }) }), then: (resolve: (value: unknown) => unknown) => Promise.resolve({ error: null }).then(resolve) };
    };
    query.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data: versions, error: null }).then(resolve);
    return query;
  };
  const context = { supabase: { from }, workspace: { id: "w", locale: "en-GB" }, settings: { timezone: "Europe/Berlin" } };
  const tools = artifactTools({ context, artifactId: "a", requestId: "this-turn", branch, signal: new AbortController().signal, ensureActive: async () => {}, scalable: null, ownerWords: [], session: [] } as never);
  const call = (name: keyof typeof tools, input: object) => (tools[name].execute as unknown as (input: object, options: object) => Promise<Record<string, unknown>>)(input, { toolCallId: "t", messages: [] });
  return { tools, call, versions: () => inserts.filter(row => row.table === "artifact_card_versions") };
}
const DESIGNED = `export const suggested = { w: 4, h: 3, why: "one figure" };
export default function Card() { return <Kit.Part id="total" priority="always"><Kit.Stat label="Total" value="€12" /></Kit.Part>; }`;
const v1 = { version: 1, request_id: "first", source: "A", compiled: "compiled A", suggested_w: 6, suggested_h: 4 };
const v2 = { version: 2, request_id: "other-branch", source: "B", compiled: "compiled B", suggested_w: 4, suggested_h: 4 };

it("accepts a card size only inside Home's grid, and a resize only with a card and a size", () => {
  const { tools } = cardRun([]);
  const accepts = (name: "write_card" | "resize_card", value: object) => (tools[name].inputSchema as z.ZodType).safeParse(value).success;
  const card = { title: "Spending", brief: "This month", queries: input.queries };
  expect(accepts("write_card", { ...card, suggested: { w: 8, h: 4 } })).toBe(true);
  for (const suggested of [{ w: 2, h: 4 }, { w: 13, h: 4 }, { w: 8, h: 13 }, { w: 6.5, h: 4 }, { w: 6 }])
    expect(accepts("write_card", { ...card, suggested }), JSON.stringify(suggested)).toBe(false);
  expect(accepts("resize_card", { cardId: CARD_ID, suggested: { w: 8, h: 4 } })).toBe(true);
  for (const bad of [{ cardId: CARD_ID }, { cardId: "card-1", suggested: { w: 8, h: 4 } }, { cardId: CARD_ID, suggested: { w: 8, h: 4 }, source: "x" }])
    expect(accepts("resize_card", bad), JSON.stringify(bad)).toBe(false);
});

it("resizes the version this chat is on into a new version with the same code, and refuses a size it already has", async () => {
  const run = cardRun([v1, v2]);
  expect(await run.call("resize_card", { cardId: CARD_ID, suggested: { w: 8, h: 4 } })).toMatchObject({ saved: true, version: 3, suggested: "8×4" });
  expect(run.versions()).toEqual([expect.objectContaining({ version: 3, source: "A", compiled: "compiled A", suggested_w: 8, suggested_h: 4, prompt: "Resized to 8×4", request_id: "this-turn" })]);
  const same = cardRun([v1]);
  expect(await same.call("resize_card", { cardId: CARD_ID, suggested: { w: 6, h: 4 } })).toMatchObject({ saved: false });
  expect(same.versions()).toEqual([]);
});

it("keeps a changed card's size unless the owner asked for one, and gives a new card the designer's size", { timeout: 20_000 }, async () => {
  vi.mocked(generateText).mockResolvedValue({ text: DESIGNED } as never);
  const card = { title: "Spending", brief: "Also show the yearly total", queries: input.queries, params: [] };
  const changed = cardRun([v1]);
  expect(await changed.call("write_card", { ...card, cardId: CARD_ID })).toMatchObject({ saved: true, suggested: "6×4" });
  const asked = cardRun([v1]);
  await asked.call("write_card", { ...card, cardId: CARD_ID, suggested: { w: 8, h: 5 } });
  const fresh = cardRun([]);
  expect(await fresh.call("write_card", card)).toMatchObject({ saved: true, suggested: "4×3", why: "one figure" });
  expect([changed, asked, fresh].map(run => run.versions().map(row => [row.suggested_w, row.suggested_h, row.legacy_size]))).toEqual([[[6, 4, null]], [[8, 5, null]], [[4, 3, null]]]);
});

it("tells the chat what the card showed at each size it was looked at, once per size", { timeout: 20_000 }, async () => {
  const png = new Uint8Array([137, 80]);
  preview.seen = [
    { label: "Suggested 6×4, dark", png, problems: [], hidden: ["shows 5 of 9 rows of the list starting \"Rent\" and folds 4 into Other"], cells: "6×4" } as never,
    { label: "Largest 12×8, dark", png, problems: [], hidden: [], cells: "12×8" } as never,
    { label: "Suggested 6×4, light", png, problems: [], hidden: ["shows 5 of 9 rows of the list starting \"Rent\" and folds 4 into Other"], cells: "6×4" } as never,
  ];
  vi.mocked(generateText).mockResolvedValueOnce({ text: DESIGNED } as never).mockResolvedValueOnce({ text: "OK" } as never);
  const result = await cardRun([]).call("write_card", { title: "Spending", brief: "By category", queries: input.queries, params: [] });
  expect(result.fits).toEqual(["At 6×4 it shows 5 of 9 rows of the list starting \"Rent\" and folds 4 into Other", "At 12×8 it shows everything"]);
});
