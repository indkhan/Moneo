import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { categoryByName } from "@/lib/category-by-name";
import { containingText } from "@/lib/like-pattern";
import { clientOver, inProcessFetch } from "./client";

const enabled = process.env.RUN_SCHEMA_DB_TESTS === "1";

describe.skipIf(!enabled)("the in-app database layer", () => {
  const owner = randomUUID(), stranger = randomUUID();
  let sql: ReturnType<typeof postgres>, files: string, workspace: string, account: string;
  const as = (userId: string) => clientOver(inProcessFetch(process.env.DATABASE_URL!, files, { role: "authenticated", userId }));
  const service = () => clientOver(inProcessFetch(process.env.DATABASE_URL!, files, { role: "service_role" }));

  beforeAll(async () => {
    process.loadEnvFile(".env.qa");
    sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
    files = await mkdtemp(join(tmpdir(), "moneo-files-"));
    for (const id of [owner, stranger]) await sql`insert into auth.users(id, email) values(${id}, ${`qa-${id}@example.invalid`})`;
    [{ id: workspace }] = await sql<{ id: string }[]>`select id from public.workspaces where owner_id = ${owner}`;
    [{ id: account }] = await sql<{ id: string }[]>`insert into public.accounts(workspace_id, name, type, currency_code) values(${workspace}, 'Checking', 'checking', 'EUR') returning id`;
    await sql`insert into public.transactions(workspace_id, account_id, posted_on, description, amount_minor, currency_code, tags) values
      (${workspace}, ${account}, '2026-10-01', 'Coffee, "large"', -9007199254740993, 'EUR', ${["trip, 2026", "food"]}),
      (${workspace}, ${account}, '2026-10-02', '100% wool', -200, 'EUR', '{}'), (${workspace}, ${account}, '2026-10-03', 'Rent', -300, 'EUR', '{}')`;
  });
  afterAll(async () => {
    await sql`delete from public.transactions where workspace_id = ${workspace}`;
    await sql`delete from public.accounts where workspace_id = ${workspace}`;
    for (const id of [owner, stranger]) {
      await sql`delete from public.categories where workspace_id in (select id from public.workspaces where owner_id = ${id})`;
      await sql`delete from public.workspaces where owner_id = ${id}`;
      await sql`delete from auth.users where id = ${id}`;
    }
    await sql.end();
    await rm(files, { recursive: true, force: true });
  });

  it("finds a category whatever its capitals, and takes % and * as ordinary characters", async () => {
    const db = as(owner), groceries = await categoryByName(db, workspace, "Groceries");
    expect(await categoryByName(db, workspace, "groceries")).toEqual(groceries);
    expect((await categoryByName(db, workspace, "Gro%")).id).not.toBe(groceries.id);
    const matching = async (text: string) => (await db.from("transactions").select("description").ilike("description", containingText(text))).data;
    expect(await matching("100%")).toEqual([{ description: "100% wool" }]);
    expect(await matching("*")).toEqual([]);
  });

  it("reads exact amounts, related rows, pages and counts", async () => {
    const { data, count, error } = await as(owner).from("transactions").select("description, amount_minor::text, accounts(name)", { count: "exact" }).order("posted_on").range(0, 1);
    expect(error).toBeNull();
    expect(count).toBe(3);
    expect(data).toEqual([
      { description: "Coffee, \"large\"", amount_minor: "-9007199254740993", accounts: { name: "Checking" } },
      { description: "100% wool", amount_minor: "-200", accounts: { name: "Checking" } },
    ]);
  });

  it("filters by lists, text, tags and nested alternatives without mistaking data for syntax", async () => {
    const found = async (filter: (query: ReturnType<typeof base>) => PromiseLike<{ data: { description: string }[] | null; error: unknown }>) => {
      const { data, error } = await filter(base());
      expect(error).toBeNull();
      return data?.map(row => row.description);
    };
    const base = () => as(owner).from("transactions").select("description").order("posted_on");
    expect(await found(query => query.in("description", ["Coffee, \"large\"", "Rent"]))).toEqual(["Coffee, \"large\"", "Rent"]);
    expect(await found(query => query.ilike("description", "%WOOL"))).toEqual(["100% wool"]);
    expect(await found(query => query.contains("tags", "{\"trip, 2026\"}"))).toEqual(["Coffee, \"large\""]);
    expect(await found(query => query.or("description.eq.\"Coffee, \\\"large\\\"\",and(posted_on.gt.2026-10-02,amount_minor.lt.0)"))).toEqual(["Coffee, \"large\"", "Rent"]);
    expect(await found(query => query.or(`and(account_id.eq.${account},or(posted_on.lte.2026-10-01,posted_on.gte.2026-10-03))`).or(`not.and(amount_minor.lt.0,or(amount_minor.eq.-200,description.like."Re%"))`))).toEqual(["Coffee, \"large\""]);
    expect(await found(query => query.eq("description", "'; drop table transactions; --"))).toEqual([]);
    expect(await found(query => query.not("posted_on", "in", "(2026-10-01,2026-10-02)"))).toEqual(["Rent"]);
  });

  it("keeps one owner's rows and files from another", async () => {
    expect((await as(stranger).from("transactions").select("id").eq("workspace_id", workspace)).data).toEqual([]);
    await as(stranger).from("accounts").update({ name: "Taken" }).eq("id", account);
    expect((await as(owner).from("accounts").select("name")).data).toEqual([{ name: "Checking" }]);
    const path = `${workspace}/${randomUUID()}.csv`;
    expect((await as(owner).storage.from("imports").upload(path, "a,b", { contentType: "text/csv" })).error).toBeNull();
    expect(await (await as(owner).storage.from("imports").download(path)).data?.text()).toBe("a,b");
    expect((await as(owner).storage.from("imports").upload(path, new TextEncoder().encode("changed"))).error).not.toBeNull();
    expect((await as(stranger).storage.from("imports").download(path)).error).not.toBeNull();
    expect((await as(stranger).storage.from("imports").list(workspace)).data).toBeNull();
    expect((await service().storage.from("imports").download(`${workspace}/../../${workspace}/x.csv`)).error).not.toBeNull();
    expect((await service().storage.from("imports").remove([path])).data).toHaveLength(1);
  });

  it("writes, reports conflicts by their database code and refuses to change every row at once", async () => {
    const id = randomUUID(), db = as(owner);
    const added = await db.from("accounts").insert({ id, workspace_id: workspace, name: "Savings", type: "savings", currency_code: "EUR" }).select("name, version").single();
    expect(added.data).toMatchObject({ name: "Savings" });
    expect((await db.from("accounts").insert({ id, workspace_id: workspace, name: "Again", type: "savings", currency_code: "EUR" })).error?.code).toBe("23505");
    expect((await db.from("accounts").select("id").eq("id", randomUUID()).single()).error?.code).toBe("PGRST116");
    expect((await db.from("accounts").select("id").eq("id", randomUUID()).maybeSingle())).toMatchObject({ data: null, error: null });
    expect((await service().from("accounts").delete()).error).not.toBeNull();
    expect((await service().from("accounts").delete().eq("id", id)).error).toBeNull();
    expect((await db.from("accounts").select("id")).data).toEqual([{ id: account }]);
  });

  it("stops a query when its caller gives up", async () => {
    const stopped = AbortSignal.abort();
    expect((await service().from("transactions").select("id").abortSignal(stopped)).error).not.toBeNull();
  });
});
