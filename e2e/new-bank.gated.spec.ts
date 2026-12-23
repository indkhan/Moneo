import { expect, test, type Page } from "@playwright/test";
import postgres, { type Sql } from "postgres";
import { createQaUser, deleteDisposableUser, gatedSkipReason, hasTestDatabase, signIn } from "./fixtures";

test.skip(!hasTestDatabase(), gatedSkipReason());
test.setTimeout(120_000);
test.use({ storageState: { cookies: [], origins: [] }, locale: "de-DE" });

const FAKE_BANKS = "http://127.0.0.1:3144";
const money = (minor: string | bigint) => new Intl.NumberFormat("en-GB", { style: "currency", currency: "EUR" }).format(Number(minor) / 100);
const control = (settings: { bank?: string; broken?: boolean; expired?: boolean; slowMs?: number }) => fetch(`${FAKE_BANKS}/control`, { method: "POST", body: JSON.stringify(settings) });

let db: Sql, user: string, workspace: string;
test.beforeEach(async ({ context, page }) => {
  db = postgres(process.env.DATABASE_URL ?? "", { max: 1, onnotice: () => {} });
  user = await createQaUser(db, "new-bank");
  await signIn(context, user);
  await page.goto("/");
  workspace = (await db<{ id: string }[]>`select id from public.workspaces where owner_id = ${user}`)[0]?.id ?? "";
  await db`update public.workspace_settings set locale = 'en-GB' where workspace_id = ${workspace}`;
});
test.afterEach(async () => {
  for (const bank of ["Wackelbank", "Nordbank"]) await control({ bank, broken: false, expired: false });
  await control({ slowMs: 0 });
  await deleteDisposableUser(db, user);
  await db.end();
});

const ready = (page: Page) => expect(page.getByRole("status").filter({ hasText: /^Ready$/ })).toBeVisible({ timeout: 60_000 });
async function connect(page: Page, bank: string) {
  const opened = await page.request.post("/api/bank/connect", { data: { aspspName: bank, country: "DE" } });
  await page.goto((await opened.json() as { url: string }).url);
  await page.getByRole("link", { name: "Allow" }).click();
  await expect(page.getByRole("heading", { name: bank })).toBeVisible();
}
const found = (page: Page, label: string | RegExp) => page.getByRole("main").getByRole("link").filter({ hasText: label });
const count = async (query: PromiseLike<Iterable<unknown>>) => ([...await query] as { n: number }[])[0]?.n ?? 0;
const moves = () => count(db`select count(*)::int n from public.transactions where workspace_id = ${workspace} and kind = 'transfer'`);
const paired = () => count(db`select count(*)::int n from public.transactions where workspace_id = ${workspace} and kind = 'transfer' and transfer_id is not null and amount_minor < 0`);
const ledger = () => db<{ id: string }[]>`select id, kind, meaning, category_id, merchant_id, account_id, amount_minor::text from public.transactions where workspace_id = ${workspace} order by id`;

async function expectPageToMatchTheLedger(page: Page) {
  const accounts = await db<{ name: string; n: number }[]>`select a.name, count(t.id)::int n from public.accounts a join public.transactions t on t.account_id = a.id where a.workspace_id = ${workspace} group by 1`;
  for (const { name, n } of accounts) await expect(found(page, new RegExp(`^${name}${n} payment`))).toBeVisible();
  const [back] = await db<{ n: number; minor: string }[]>`select count(*)::int n, sum(amount_minor)::text minor from public.transactions where workspace_id = ${workspace} and amount_minor > 0 and (kind = 'refund' or (kind = 'ordinary' and meaning = 'back'))`;
  if (back?.n) await expect(found(page, `Came back${back.n} payment`)).toContainText(money(back.minor));
  const [sorted] = await db<{ n: number; done: number }[]>`select count(*)::int n, count(category_id)::int done from public.transactions where workspace_id = ${workspace} and kind <> 'transfer' and coalesce(meaning, 'earned') not in ('neither', 'unsure')`;
  await expect(found(page, /^Categorized/)).toContainText(`${sorted?.done} of ${sorted?.n}`);
}

test("the first bank arrives complete, and every answer can be taken back", async ({ page }) => {
  await page.goto("/money/accounts");
  await page.getByRole("link", { name: "Add an account" }).click();
  await page.getByRole("button", { name: "Connect a bank" }).click();
  await page.getByRole("button", { name: "Nordbank" }).click();
  await page.getByRole("link", { name: "Allow" }).click();
  await ready(page);
  await expectPageToMatchTheLedger(page);
  await expect(found(page, "14 transfers")).toContainText(money(280000n));

  const before = await ledger(), regular = () => count(db`select count(*)::int n from public.financial_assumptions where workspace_id = ${workspace} and enabled and removed_at is null`), bills = await regular();
  const mine = page.getByRole("listitem").filter({ hasText: "Is ••7720 yours?" });
  await mine.getByRole("button", { name: "Yes" }).click();
  await expect(mine.getByRole("button", { name: /^Undo/ })).toBeVisible({ timeout: 20_000 });
  expect(await count(db`select count(*)::int n from public.transactions where workspace_id = ${workspace} and kind = 'transfer' and transfer_id is null`)).toBe(15);
  expect(await regular()).toBe(bills - 1);
  await mine.getByRole("button", { name: /^Undo/ }).click();
  await expect(mine.getByRole("button", { name: "Yes" })).toBeVisible({ timeout: 20_000 });
  expect(await ledger()).toEqual(before);
  expect(await regular()).toBe(bills);
  await mine.getByRole("button", { name: "No" }).click();
  await expect(mine.getByRole("button", { name: /^Undo/ })).toBeVisible({ timeout: 20_000 });
  await mine.getByRole("button", { name: /^Undo/ }).click();
  await expect(mine.getByRole("button", { name: "Yes" })).toBeVisible({ timeout: 20_000 });
  expect(await ledger()).toEqual(before);

  const unsure = page.getByRole("listitem").filter({ hasText: "Wohnbau Beispiel eG" });
  for (const [label, meaning] of [["Earned", "earned"], ["Money back", "back"], ["Doesn’t count", "neither"]] as const) {
    await unsure.getByRole("button", { name: label }).click();
    await expect(unsure.getByRole("button", { name: /^Undo/ })).toBeVisible({ timeout: 20_000 });
    expect(await count(db`select count(*)::int n from public.transactions where workspace_id = ${workspace} and amount_minor = 42000 and meaning = ${meaning}`)).toBe(1);
    await unsure.getByRole("button", { name: /^Undo/ }).click();
    await expect(unsure.getByRole("button", { name: label })).toBeVisible({ timeout: 20_000 });
    expect(await ledger()).toEqual(before);
  }
});

for (const saidBefore of [false, true]) test(`a second bank finds its transfers with the first${saidBefore ? ", also when the owner already said it is theirs" : ""}`, async ({ page }) => {
  await connect(page, "Nordbank");
  await ready(page);
  if (saidBefore) {
    const mine = page.getByRole("listitem").filter({ hasText: "Is ••7720 yours?" });
    await mine.getByRole("button", { name: "Yes" }).click();
    await expect(mine.getByRole("button", { name: /^Undo/ })).toBeVisible({ timeout: 20_000 });
  }
  await connect(page, "Hafenbank");
  await ready(page);
  await expect(found(page, "15 transfers")).toContainText(money(450000n));
  await expect(page.getByText("Is ••7720 yours?")).toHaveCount(0);
  expect(await paired()).toBe(29);
  expect(await moves()).toBe(58);
  expect(await count(db`select count(*)::int n from public.effective_transactions where workspace_id = ${workspace} and kind <> 'transfer' and abs(amount_minor) in (30000, 20000)`)).toBe(0);
  expect(await count(db`select count(*)::int n from public.accounts where workspace_id = ${workspace}`)).toBe(3);
});

test("an account that fails is read again without repeating the other", async ({ page }) => {
  await control({ bank: "Wackelbank", broken: true });
  await connect(page, "Wackelbank");
  await expect(page.getByRole("status").filter({ hasText: "did not answer" })).toBeVisible({ timeout: 60_000 });
  const first = await count(db`select count(*)::int n from public.transactions where workspace_id = ${workspace}`);
  expect(first).toBeGreaterThan(200);
  await control({ bank: "Wackelbank", broken: false });
  await page.getByRole("button", { name: "Try now" }).click();
  await ready(page);
  await expectPageToMatchTheLedger(page);
  expect(await count(db`select count(*)::int n from public.transactions where workspace_id = ${workspace}`)).toBe(first + 14);
});

test("an ended sign-in is renewed without a second copy of anything", async ({ page }) => {
  await connect(page, "Nordbank");
  await ready(page);
  const before = await ledger(), [connection] = await db<{ id: string }[]>`select id from public.bank_connections where workspace_id = ${workspace}`;
  await db`update public.accounts set name = 'Everyday' where workspace_id = ${workspace} and name like '%4411'`;
  await db`update public.bank_connections set last_synced_at = last_synced_at - interval '1 day' where id = ${connection?.id ?? null}`;
  await control({ bank: "Nordbank", expired: true });
  await page.request.post(`/api/bank/connections/${connection?.id}/sync`);
  await expect(async () => { await page.goto(`/money/arrivals/bank/${connection?.id}`); await expect(page.getByRole("status").filter({ hasText: "Signed out" })).toBeVisible({ timeout: 1000 }); }).toPass({ timeout: 60_000 });
  await page.getByRole("button", { name: "Sign in again" }).click();
  await page.getByRole("link", { name: "Allow" }).click();
  await ready(page);
  await expect(found(page, /^Everyday334 payments/)).toBeVisible();
  expect((await ledger()).map(row => row.id)).toEqual(before.map(row => row.id));
  expect(await count(db`select count(*)::int n from public.accounts where workspace_id = ${workspace}`)).toBe(2);
});

test("without AI the bank is still ready, with its transfers and refunds matched", async ({ page }) => {
  await db`update public.workspace_settings set ai_data_scopes = '{}' where workspace_id = ${workspace}`;
  await connect(page, "Nordbank");
  await ready(page);
  await expectPageToMatchTheLedger(page);
  expect(await paired()).toBe(14);
  await expect(page.getByRole("link", { name: "Let AI sort the rest" })).toBeVisible();
});

test("a refused sign-in says so and adds nothing", async ({ page }) => {
  const opened = await page.request.post("/api/bank/connect", { data: { aspspName: "Nordbank", country: "DE" } });
  await page.goto((await opened.json() as { url: string }).url);
  await page.getByRole("link", { name: "Deny" }).click();
  await expect(page).toHaveURL(/\/money\/accounts\?bank=error/);
  await expect(page.getByText("The bank didn’t connect", { exact: false })).toBeVisible();
  expect(await count(db`select count(*)::int n from public.accounts where workspace_id = ${workspace}`)).toBe(0);
});
