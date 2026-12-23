import { createHash, randomUUID } from "node:crypto";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { Access } from "@/lib/mcp/access";
import { createPersonalToken, issueCode, revokeConnection } from "@/lib/mcp/tokens";
import { DELETE, GET, POST } from "./route";
import { POST as tokenRoute } from "./token/route";

vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

const enabled = process.env.RUN_MCP_DB_TESTS === "1";
const HOST = "localhost:47399", ORIGIN = `http://${HOST}`, RESOURCE = `${ORIGIN}/api/mcp`;
const VERIFIER = "v".repeat(50), CLIENT = "moneo-test-client", REDIRECT = "http://localhost:9/callback";
let db: ReturnType<typeof postgres>, user: string, workspace: string, account: string;

const live = it.skipIf(!enabled);

beforeAll(() => {
  if (!enabled) return;
  process.loadEnvFile(".env.qa");
  db = postgres(process.env.SUPABASE_DB_URL!, { max: 1, onnotice: () => {} });
});
beforeEach(async () => {
  if (!enabled) return;
  process.loadEnvFile(".env.qa");
  user = randomUUID();
  await db`insert into auth.users(id,email) values(${user},${`qa-${user}@example.invalid`})`;
  [{ id: workspace }] = await db<{ id: string }[]>`select id from public.workspaces where owner_id=${user}`;
  [{ id: account }] = await db<{ id: string }[]>`insert into public.accounts(workspace_id,name,type,currency_code) values(${workspace},'Main','checking','EUR') returning id`;
  return async () => {
    await db`delete from public.mcp_connections where workspace_id=${workspace}`;
    await db.begin(async sql => {
      await sql`set local session_replication_role = replica`;
      for (const { table_name: table } of await sql<{ table_name: string }[]>`select c.table_name from information_schema.columns c join information_schema.tables t using (table_schema, table_name)
        where c.table_schema='public' and c.column_name='workspace_id' and t.table_type='BASE TABLE'`) await sql.unsafe(`delete from public."${table}" where workspace_id = $1`, [workspace]);
      await sql`delete from public.workspaces where id=${workspace}`;
    });
    await db`delete from auth.users where id=${user}`;
  };
}, 30_000);
afterAll(async () => { await db?.end(); });

const withHost = (init: RequestInit | undefined, extra: Record<string, string> = {}) => { const headers = new Headers(init?.headers); headers.set("host", HOST); for (const [name, value] of Object.entries(extra)) headers.set(name, value); return { ...init, headers }; };
const routes: Record<string, (request: Request) => Promise<Response>> = { GET, POST, DELETE };
const inProcess = (url: string | URL, init?: RequestInit) => routes[init?.method ?? "GET"](new Request(url, withHost(init)));

async function connectWith(token: string) {
  const client = new Client({ name: "test", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(RESOURCE), { fetch: inProcess, requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  return client;
}
const connectAs = async (access: Access) => connectWith(await createPersonalToken(workspace, `Test ${access}`, access, "30"));
const names = async (client: Client) => (await client.listTools()).tools.map(tool => tool.name);
async function call(client: Client, name: string, args: Record<string, unknown>) {
  const result = await client.callTool({ name, arguments: args });
  return { error: result.isError ? JSON.stringify(result.content) : null, data: (result.structuredContent ?? {}) as { status?: string; activity_id?: string; can_undo?: boolean; data?: Record<string, unknown> } };
}
const post = (headers: Record<string, string>) => POST(new Request(RESOURCE, withHost({ method: "POST", body: "{}" }, { "content-type": "application/json", ...headers })));
const exchange = async (fields: Record<string, string>) => {
  const response = await tokenRoute(new Request(`${RESOURCE}/token`, withHost({ method: "POST", body: new URLSearchParams({ client_id: CLIENT, ...fields }) })));
  return { status: response.status, body: await response.json() as { access_token: string; refresh_token: string } };
};
const code = (challenge = createHash("sha256").update(VERIFIER).digest("base64url")) => issueCode({ workspaceId: workspace, clientId: CLIENT, name: "Test app", access: "suggest", redirectUri: REDIRECT, codeChallenge: challenge, resource: RESOURCE });
const tea = { account: "Main", date: "2026-12-01", description: "Tea", amount: "3.20", direction: "out" };
const booked = () => db<{ id: string; amount_minor: string; category_id: string | null }[]>`select id, amount_minor::text, category_id from public.transactions where workspace_id=${workspace}`;

live("refuses a missing, wrong, revoked or expired token, a foreign origin and a foreign host", { timeout: 30_000 }, async () => {
  const token = await createPersonalToken(workspace, "Test", "write", "30"), authorization = `Bearer ${token}`;
  expect((await post({ authorization })).status).not.toBe(401);
  const missing = await post({});
  expect(missing.status).toBe(401);
  expect(missing.headers.get("www-authenticate")).toContain(`resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/api/mcp"`);
  expect((await post({ authorization: `${authorization}x` })).status).toBe(401);
  expect((await post({ authorization, origin: "https://evil.example" })).status).toBe(403);
  expect((await post({ authorization, host: "evil.example:47399" })).status).toBe(403);
  await db`update public.mcp_tokens set expires_at = now() - interval '1 second' where connection_id in (select id from public.mcp_connections where workspace_id=${workspace})`;
  expect((await post({ authorization })).status).toBe(401);
  const second = await createPersonalToken(workspace, "Second", "read", "never");
  const [{ id }] = await db<{ id: string }[]>`select id from public.mcp_connections where workspace_id=${workspace} and name='Second'`;
  await revokeConnection(id, workspace);
  expect((await post({ authorization: `Bearer ${second}` })).status).toBe(401);
});

live("stores no token or code, only its hash", { timeout: 30_000 }, async () => {
  const token = await createPersonalToken(workspace, "Test", "read", "30"), issued = await code(), pair = await exchange({ grant_type: "authorization_code", code: issued, redirect_uri: REDIRECT, code_verifier: VERIFIER });
  const rows = await db<{ row: string }[]>`select row_to_json(t)::text as row from public.mcp_tokens t join public.mcp_connections c on c.id=t.connection_id where c.workspace_id=${workspace}
    union all select row_to_json(k)::text from public.mcp_codes k join public.mcp_connections c on c.id=k.connection_id where c.workspace_id=${workspace} union all select row_to_json(c)::text from public.mcp_connections c where c.workspace_id=${workspace}`;
  const stored = rows.map(item => item.row).join("\n");
  expect(stored).toContain(createHash("sha256").update(token).digest("hex"));
  for (const secret of [token, issued, pair.body.access_token, pair.body.refresh_token]) expect(stored).not.toContain(secret);
});

live("a code works once with its verifier, and a stolen code or old refresh token ends the connection", { timeout: 30_000 }, async () => {
  const grant = { grant_type: "authorization_code", redirect_uri: REDIRECT, code_verifier: VERIFIER };
  expect((await exchange({ ...grant, code: await code(), code_verifier: "w".repeat(50) })).status).toBe(400);
  const issued = await code(), first = await exchange({ ...grant, code: issued });
  const client = await connectWith(first.body.access_token);
  expect(await names(client)).toContain("accounts_list");
  const next = await exchange({ grant_type: "refresh_token", refresh_token: first.body.refresh_token });
  expect(next.status).toBe(200);
  await db`update public.mcp_tokens set used_at = now() - interval '10 minutes' where used_at is not null and connection_id in (select id from public.mcp_connections where workspace_id=${workspace})`;
  expect((await exchange({ grant_type: "refresh_token", refresh_token: first.body.refresh_token })).status).toBe(400);
  expect((await post({ authorization: `Bearer ${next.body.access_token}` })).status).toBe(401);
  const replayed = await code(), pair = await exchange({ ...grant, code: replayed });
  expect((await exchange({ ...grant, code: replayed })).status).toBe(400);
  expect((await post({ authorization: `Bearer ${pair.body.access_token}` })).status).toBe(401);
});

live("each access level lists and runs only what the owner allowed, within the data they share with AI", { timeout: 30_000 }, async () => {
  const [read, suggest] = [await connectAs("read"), await connectAs("suggest")];
  expect(await names(read)).toContain("transactions_list");
  expect(await names(read)).not.toContain("transactions_create");
  expect(await names(suggest)).toContain("transactions_create");
  expect(await names(suggest)).not.toContain("inbox_decide");
  await expect(call(read, "transactions_create", tea)).rejects.toThrow(/not found/);
  expect(await booked()).toEqual([]);
  await db`update public.workspace_settings set ai_data_scopes = array_remove(ai_data_scopes, 'transactions') where workspace_id=${workspace}`;
  const write = await connectAs("write");
  expect(await names(write)).toContain("accounts_list");
  expect(await names(write)).not.toContain("transactions_list");
  await expect(call(write, "transactions_create", tea)).rejects.toThrow(/not found/);
});

live("a suggestion changes nothing until it is accepted, then can be undone", { timeout: 30_000 }, async () => {
  const [suggest, write] = [await connectAs("suggest"), await connectAs("write")];
  const suggested = await call(suggest, "transactions_create", tea);
  expect(suggested.data.status).toBe("suggested");
  expect(await booked()).toEqual([]);
  const [card] = await db<{ id: string }[]>`select id from public.agent_proposals where workspace_id=${workspace} and status='proposed'`;
  expect((await call(write, "inbox_decide", { id: card.id, decision: "accept" })).error).toBeNull();
  expect((await booked()).map(row => row.amount_minor)).toEqual(["-320"]);
  expect((await call(write, "history_undo", { activity_id: suggested.data.activity_id })).error).toBeNull();
  expect(await booked()).toEqual([]);
});

live("a write keeps history, applies once per request id, refuses a stale version and can be undone", { timeout: 30_000 }, async () => {
  const write = await connectAs("write");
  const [{ id: food }] = await db<{ id: string }[]>`insert into public.categories(workspace_id,name) values(${workspace},'Test food') returning id`;
  await call(write, "transactions_create", { ...tea, request_id: "one" });
  await call(write, "transactions_create", { ...tea, request_id: "one" });
  expect((await call(write, "transactions_create", { ...tea, amount: "9", request_id: "one" })).error).toMatch(/different change/);
  const [transaction, ...others] = await booked();
  expect(others).toEqual([]);
  const edit = await call(write, "transactions_edit", { transactions: [{ id: transaction.id, version: 0 }], category: "Test food" });
  expect((await booked())[0].category_id).toBe(food);
  expect((await call(write, "transactions_edit", { transactions: [{ id: transaction.id, version: 0 }], category: "Test food" })).error).toMatch(/changed/);
  expect(await db`select 1 from public.correction_events where workspace_id=${workspace} and transaction_id=${transaction.id}`).toHaveLength(1);
  const [entry] = await db<{ tool: string; connection: string }[]>`select a.tool, c.name as connection from public.mcp_activity a join public.mcp_connections c on c.id=a.connection_id where a.id=${edit.data.activity_id!}`;
  expect(entry).toEqual({ tool: "transactions_edit", connection: "Test write" });
  expect((await call(write, "history_undo", { activity_id: edit.data.activity_id })).error).toBeNull();
  expect((await booked())[0].category_id).toBeNull();
});

live("an agent customizes the app: a suggestion waits, a write shows, undo brings back the look before it and never overwrites a later change", { timeout: 30_000 }, async () => {
  const [suggest, write] = [await connectAs("suggest"), await connectAs("write")];
  const look = async () => (await db<{ look: { accent?: string } }[]>`select document->'look' as look from public.customizations where workspace_id=${workspace}`)[0]?.look.accent;
  const accent = (color: string) => ({ changes: [{ op: "look", set: { accent: color } }] });
  expect((await call(suggest, "customize_change", accent("#aa0000"))).data.status).toBe("suggested");
  expect(await look()).toBeUndefined();
  expect((await call(write, "customize_change", { changes: [{ op: "hide", page: "today", section: "nonsense" }] })).error).toMatch(/not on today/);
  await call(write, "customize_change", accent("#00aa00"));
  const second = await call(write, "customize_change", accent("#0000aa"));
  expect(await look()).toBe("#0000aa");
  expect((await call(write, "customize_change", accent("#0000aa"))).data.can_undo).toBe(false);
  expect((await call(write, "history_undo", { activity_id: second.data.activity_id })).error).toBeNull();
  expect(await look()).toBe("#00aa00");
  const third = await call(write, "customize_change", accent("#0000aa"));
  await call(write, "customize_change", accent("#aaaa00"));
  expect((await call(write, "history_undo", { activity_id: third.data.activity_id })).error).toMatch(/customized since/);
  expect(await look()).toBe("#aaaa00");
});

live("a held payment, a saved view and a card each go back to what they were with undo", { timeout: 30_000 }, async () => {
  const write = await connectAs("write");
  const undone = async (change: Awaited<ReturnType<typeof call>>) => { expect(change.error).toBeNull(); expect((await call(write, "history_undo", { activity_id: change.data.activity_id })).error).toBeNull(); };
  const held = (await call(write, "transactions_create", { ...tea, status: "pending" })).data.data, release = { transaction_id: held?.transaction_id, version: held?.version, note: "Canceled" };
  await undone(await call(write, "transactions_release_pending", release));
  expect((await call(write, "transactions_release_pending", release)).error).toBeNull();
  expect((await call(write, "transactions_release_pending", release)).error).toMatch(/Nothing is on hold/);
  const view = (await call(write, "views_save", { name: "Teas", filters: { text: "tea" } })).data.data?.view_id;
  await undone(await call(write, "views_save", { view_id: view, version: 1, name: "Coffee", filters: { text: "coffee" } }));
  expect(await db`select name, filters from public.transaction_views where workspace_id=${workspace}`).toEqual([{ name: "Teas", filters: { q: "tea" } }]);
  const code = (label: string) => ({ title: label, queries: [{ name: "all", source: "entities", input: {} }], source: `export const suggested = { w: 4, h: 3, why: "one figure" }; export default function Card() { return <Kit.Part id="headline" priority="always"><Kit.Stat label="${label}" value="1" /></Kit.Part>; }` });
  const card = (await call(write, "artifacts_save_card", code("First"))).data.data?.card_id;
  await undone(await call(write, "artifacts_save_card", { ...code("Second"), card_id: card, version: 1 }));
  const versions = await db<{ title: string }[]>`select title from public.artifact_card_versions where workspace_id=${workspace} order by version`;
  expect(versions.map(row => row.title)).toEqual(["First", "Second", "First"]);
});

live("a trade card cannot be accepted by an agent, even with full access", { timeout: 30_000 }, async () => {
  const [{ id }] = await db<{ id: string }[]>`insert into public.agent_proposals(workspace_id,agent,kind,conflict_key,title,detail,payload,evidence,confidence)
    values(${workspace},'mcp','scalable_order','test-order','Buy 1','',${db.json({ connectionId: account })},'{}',100) returning id`;
  const write = await connectAs("write");
  expect((await call(write, "inbox_decide", { id, decision: "accept" })).error).toMatch(/Only the owner/);
  expect(await db`select status from public.agent_proposals where id=${id}`).toEqual([{ status: "proposed" }]);
});
