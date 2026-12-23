import { expect, test } from "@playwright/test";
import { Client, StreamableHTTPClientTransport, UnauthorizedError, type OAuthClientProvider } from "@modelcontextprotocol/client";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import postgres from "postgres";
import { createQaUser, deleteDisposableUser, hasTestDatabase, needsTestDatabase, signIn as signInAs } from "./fixtures";

test.skip(!hasTestDatabase(), needsTestDatabase);

function agentSignIn(returnTo: string) {
  let client: Awaited<ReturnType<OAuthClientProvider["clientInformation"]>>, tokens: Awaited<ReturnType<OAuthClientProvider["tokens"]>>, verifier = "", discovery: Awaited<ReturnType<NonNullable<OAuthClientProvider["discoveryState"]>>>;
  const asked = Promise.withResolvers<URL>();
  const provider: OAuthClientProvider = {
    redirectUrl: returnTo,
    clientMetadata: { client_name: "Test agent", redirect_uris: [returnTo], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" },
    state: () => "state-1",
    clientInformation: () => client, saveClientInformation: value => { client = value; },
    tokens: () => tokens, saveTokens: value => { tokens = value; },
    codeVerifier: () => verifier, saveCodeVerifier: value => { verifier = value; },
    discoveryState: () => discovery, saveDiscoveryState: value => { discovery = value; },
    redirectToAuthorization: url => asked.resolve(url),
  };
  return { provider, asked: asked.promise, clientId: () => client?.client_id };
}

test("an agent signs in, reads, writes and undoes, and does only what the owner allows from then on", async ({ browser, baseURL }) => {
  test.setTimeout(240_000);
  const db = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
  const user = await createQaUser(db, "agents");
  const returned = Promise.withResolvers<URLSearchParams>();
  const listener = createServer((request, response) => {
    const { pathname, searchParams } = new URL(request.url ?? "/", "http://localhost");
    response.end("Connected");
    if (pathname === "/callback") returned.resolve(searchParams);
  });
  await new Promise<void>(resolve => { listener.listen(0, "127.0.0.1", resolve); });
  const context = await browser.newContext({ storageState: undefined, extraHTTPHeaders: { "x-moneo-test": "1" } });
  const signIn = agentSignIn(`http://127.0.0.1:${(listener.address() as AddressInfo).port}/callback`);
  try {
    await context.clearCookies();
    await signInAs(context, user);
    await db`insert into public.accounts(workspace_id, name, type, currency_code) select id, 'Main', 'checking', 'EUR' from public.workspaces where owner_id = ${user}`;
    const booked = async () => (await db`select t.description from public.transactions t join public.workspaces w on w.id = t.workspace_id where w.owner_id = ${user}`).map(row => row.description);

    const address = new URL("/api/mcp", baseURL), transport = () => new StreamableHTTPClientTransport(address, { authProvider: signIn.provider }), first = transport();
    await expect(new Client({ name: "test", version: "1" }).connect(first)).rejects.toThrow(UnauthorizedError);
    const page = await context.newPage();
    await page.goto((await signIn.asked).href);
    await expect(page.getByRole("heading", { name: "Connect Test agent?" })).toBeVisible();
    await page.getByRole("radio", { name: /Read and write/ }).check();
    await page.getByRole("button", { name: "Connect" }).click();
    const answer = await returned.promise;
    expect(answer.get("state")).toBe("state-1");
    await first.finishAuth(answer);

    const agent = new Client({ name: "test", version: "1" });
    await agent.connect(transport());
    const names = async () => (await agent.listTools()).tools.map(tool => tool.name);
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const result = await agent.callTool({ name, arguments: args });
      expect(result.isError ? result.content : null).toBeNull();
      return result.structuredContent as { status?: string; activity_id?: string; accounts?: { name: string }[] };
    };
    const coffee = { account: "Main", date: "2026-12-01", description: "Coffee", amount: "3.20", direction: "out" };
    expect((await call("accounts_list")).accounts?.map(account => account.name)).toEqual(["Main"]);
    const written = await call("transactions_create", coffee);
    expect(await booked()).toEqual(["Coffee"]);
    await call("history_undo", { activity_id: written.activity_id });
    expect(await booked()).toEqual([]);

    await page.goto("/settings#agents");
    const access = page.getByLabel("Access for Test agent");
    await access.selectOption("suggest");
    await expect.poll(async () => (await names()).includes("inbox_decide")).toBe(false);
    expect((await call("transactions_create", coffee)).status).toBe("suggested");
    expect(await booked()).toEqual([]);
    await access.selectOption("read");
    await expect.poll(async () => (await names()).includes("transactions_create")).toBe(false);
    await expect(agent.callTool({ name: "transactions_create", arguments: coffee })).rejects.toThrow(/not found/);
    expect(await names()).toContain("accounts_list");

    await page.getByRole("button", { name: "Disconnect Test agent" }).click();
    await page.getByRole("button", { name: "Disconnect Test agent" }).click();
    await expect(access).toBeHidden();
    await expect(agent.listTools()).rejects.toThrow();
  } finally {
    await context.close();
    listener.close();
    if (signIn.clientId()) await db`delete from public.mcp_clients where id = ${signIn.clientId() ?? ""}`;
    await deleteDisposableUser(db, user);
    await db.end();
  }
});
