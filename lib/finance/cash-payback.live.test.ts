import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "@/lib/database";
import { clientOver, inProcessFetch } from "@/lib/db/client";
import { defined } from "@/lib/testing";
import { settleInCash } from "./shared-expenses";
import { listPersonLines, listSharedPaybackAllocations, undoSharedPayback } from "./shared-expenses";

describe.skipIf(process.env.RUN_SCHEMA_DB_TESTS !== "1")("paid back in cash", () => {
  const owner = randomUUID(), lena = randomUUID();
  let sql: ReturnType<typeof postgres>, db: Db, workspace: string;

  beforeAll(async () => {
    process.loadEnvFile(".env.qa");
    const address = defined(process.env.DATABASE_URL);
    sql = postgres(address, { max: 1, onnotice: () => {} });
    await sql`insert into auth.users(id, email) values(${owner}, ${`qa-${owner}@example.invalid`})`;
    workspace = defined((await sql<{ id: string }[]>`select id from public.workspaces where owner_id = ${owner}`)[0]).id;
    await sql`insert into public.workspace_settings(workspace_id, timezone) values(${workspace}, 'Europe/Berlin')`;
    await sql`insert into public.expense_people(id, workspace_id, name, normalized_name) values(${lena}, ${workspace}, 'Lena', 'lena')`;
    db = clientOver(inProcessFetch(address, "unused", { role: "authenticated", userId: owner })) as unknown as Db;
    const { id: account } = defined((await sql<{ id: string }[]>`insert into public.accounts(workspace_id, name, type, currency_code) values(${workspace}, 'Card', 'checking', 'EUR') returning id`)[0]);
    for (const [day, share] of [["2026-10-01", "-2000"], ["2026-10-02", "-3000"]] as const) {
      const { data } = await db.rpc("create_manual_transaction", { p_account_id: account, p_posted_on: day, p_description: "Dinner", p_amount_minor: "-5000", p_status: "posted", p_category_id: null, p_note: "", p_request_id: randomUUID() });
      const { error } = await db.rpc("split_transaction", { p_transaction_id: defined(data?.id ?? undefined), p_expected_version: 0, p_request_id: randomUUID(),
        p_children: [{ amount_minor: (-5000n - BigInt(share)).toString(), category_id: null, note: "" }, { amount_minor: share, category_id: null, note: "", person_id: lena }] });
      expect(error).toBeNull();
    }
  });
  afterAll(async () => {
    await sql`select set_config('request.jwt.claim.sub', ${owner}, false)`;
    await sql`select public.reset_workspace()`;
    await sql`delete from public.categories where workspace_id in (select id from public.workspaces where owner_id = ${owner})`;
    await sql`delete from public.workspaces where owner_id = ${owner}`;
    await sql`delete from auth.users where id = ${owner}`;
    await sql.end();
  });

  const open = async () => (await listPersonLines(db, workspace)).map(line => line.openMinor);
  const cash = () => sql`select t.amount_minor::text, a.name, a.type from public.transactions t join public.accounts a on a.id = t.account_id where t.workspace_id = ${workspace} and a.type = 'cash'`;
  const pay = (amountMinor: bigint) => settleInCash(db, workspace, { personId: lena, amountMinor, currencyCode: "EUR", today: "2026-10-05", accountId: null, requestId: randomUUID() });

  it("refuses more than is open and leaves no cash behind", async () => {
    const before = await cash();
    await expect(pay(5001n)).rejects.toThrow(/more than what is open/);
    expect(await cash()).toEqual(before);
  });
  it("puts the money in a cash account, settles the oldest share first, and can be undone", async () => {
    const { transactionId } = await pay(2500n);
    expect(await cash()).toEqual([{ amount_minor: "2500", name: "Cash", type: "cash" }]);
    expect(await open()).toEqual(["0", "2500"]);
    const links = await listSharedPaybackAllocations(db, workspace, { paymentId: transactionId });
    for (const [index, link] of links.entries()) await undoSharedPayback(db, link.id, defined(links[0]).paymentVersion + index, randomUUID());
    expect(await open()).toEqual(["2000", "3000"]);
  });
});
