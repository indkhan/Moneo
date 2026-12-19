import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { e2eStorageStatePath, gatedSkipReason, hasSupabaseEnv } from "./fixtures";

const state = e2eStorageStatePath();
if (state) test.use({ storageState: state });
test.skip(!hasSupabaseEnv() || !state || !process.env.SUPABASE_DB_URL || !process.env.E2E_USER_EMAIL, gatedSkipReason());
test.setTimeout(240_000);

const eur = (whole: number) => new RegExp(`€${whole}(\\.00)?`);

test("a booked dinner split with people is owed in Wealth, answered once in Needs attention, and undone from Activity", async ({ page }) => {
  const db = postgres(process.env.SUPABASE_DB_URL!, { max: 1, onnotice: () => {} });
  const [{ id: workspace }] = await db`select w.id from public.workspaces w join auth.users u on u.id=w.owner_id where u.email=${process.env.E2E_USER_EMAIL!}`;
  const tag = crypto.randomUUID().slice(0, 8);
  const ali = `Ali${tag}`, sara = `Sara${tag}`;
  const [account] = await db`insert into public.accounts(workspace_id,name,type,currency_code) values(${workspace},${`Shared ${tag}`},'checking','EUR') returning id`;
  const [dinner] = await db`insert into public.transactions(workspace_id,account_id,posted_on,description,amount_minor,currency_code,status)
    values(${workspace},${account.id},current_date - 2,${`Team dinner ${tag}`},-9000,'EUR','posted') returning id`;
  const [payment] = await db`insert into public.transactions(workspace_id,account_id,posted_on,description,amount_minor,currency_code,status)
    values(${workspace},${account.id},current_date - 1,${`${ali} dinner payback ${tag}`},3000,'EUR','posted') returning id`;
  const drawer = page.locator("aside[aria-label='Transaction details']");
  try {
    await page.goto(`/money/transactions?transaction=${dinner.id}`);
    await drawer.getByRole("button", { name: "Split with people" }).click();
    const someone = drawer.getByRole("textbox", { name: "Add someone" });
    await someone.fill(ali);
    await someone.press("Enter");
    await drawer.getByRole("textbox", { name: `IBAN for ${ali}` }).fill("DE89 3704 0044 0532 0130 00");
    await someone.fill(sara);
    await someone.press("Enter");
    const split = drawer.getByRole("button", { name: "Split with 2 people" });
    await expect(split).toBeEnabled();
    await expect(drawer.getByRole("listitem").filter({ hasText: "You" }).first()).toContainText(eur(30));
    await expect(drawer.getByRole("listitem").filter({ hasText: ali })).toContainText(eur(30));
    await split.click();
    const shared = drawer.getByRole("region", { name: "Shared with people" });
    await expect(shared).toBeVisible({ timeout: 30_000 });
    await expect(shared).toContainText(ali);
    await expect(shared).toContainText(sara);
    await expect(shared).toContainText(eur(30));
    await expect(shared.getByRole("link", { name: "In Wealth" })).toBeVisible();

    await page.goto("/money/wealth");
    await expect(page.getByText("Lent to people")).toBeVisible({ timeout: 30_000 });
    const aliStatement = page.getByRole("article").filter({ has: page.getByRole("heading", { name: ali, exact: true }) });
    const saraStatement = page.getByRole("article").filter({ has: page.getByRole("heading", { name: sara, exact: true }) });
    await expect(aliStatement).toContainText(/owes you/);
    await expect(aliStatement).toContainText(eur(30));
    await expect(saraStatement).toContainText(/owes you/);
    await expect(aliStatement).toContainText("••3000");
    await aliStatement.getByRole("link", { name: "Find payback" }).click();
    await page.getByRole("link", { name: `${ali} dinner payback ${tag}`, exact: true }).click();
    const prepared = drawer.getByRole("region", { name: "Payback question" });
    await expect(prepared.getByRole("button", { name: ali, exact: true })).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
    await expect(prepared.getByRole("listitem").filter({ hasText: `Team dinner ${tag}` })).toContainText(eur(30));
    await page.goto("/money/wealth");
    await page.getByRole("link", { name: new RegExp(`Team dinner ${tag}`) }).first().click();
    await expect(drawer.getByRole("region", { name: "Shared with people" })).toBeVisible({ timeout: 30_000 });

    await page.goto("/ai/activity?filter=attention");
    const paybackCard = page.getByRole("region", { name: "Payback questions" }).locator(":scope > div").filter({ hasText: new RegExp(`${ali} sent`) });
    const questions = paybackCard.getByText(new RegExp(`${ali} sent`));
    await expect(questions).toHaveCount(1, { timeout: 30_000 });
    await expect(questions).toContainText(eur(30));
    await expect(page.getByText(new RegExp(`dinner payback ${tag}`))).toBeVisible();
    expect(await db`select id from public.shared_payback_allocations where payment_id=${payment.id}`).toHaveLength(0);
    await paybackCard.getByRole("button", { name: "Confirm", exact: true }).click();
    await expect(questions).toHaveCount(0, { timeout: 30_000 });

    await page.goto(`/money/transactions?transaction=${dinner.id}`);
    await expect(drawer.getByRole("region", { name: "Shared with people" }).getByRole("listitem").filter({ hasText: ali }).first()).toContainText("Paid back");
    await expect(drawer.getByText(eur(30)).first()).toBeVisible();
    await page.reload();
    await expect(drawer).toContainText("Paid back");
    await page.goto("/money/wealth");
    await expect(page.getByText(new RegExp(`^${ali} owes you`))).toHaveCount(0, { timeout: 30_000 });
    const aliHistory = page.getByRole("article").filter({ has: page.getByRole("heading", { name: ali, exact: true }) });
    await expect(aliHistory.getByRole("link", { name: new RegExp(`Team dinner ${tag}`) })).toHaveAttribute("href", `/money/transactions?transaction=${dinner.id}`);
    await expect(aliHistory.getByRole("link", { name: new RegExp(`dinner payback ${tag}`) })).toHaveAttribute("href", `/money/transactions?transaction=${payment.id}`);

    await page.goto("/ai/activity");
    const history = page.locator("section[aria-label='Payback history'] > div").filter({ hasText: `dinner payback ${tag}` });
    await expect(history).toBeVisible({ timeout: 30_000 });
    await expect(history.getByRole("link", { name: new RegExp(`Team dinner ${tag}`) })).toBeVisible();
    await history.getByRole("button", { name: "Undo", exact: true }).click();
    await page.goto(`/money/transactions?transaction=${dinner.id}`);
    await expect(drawer.getByRole("region", { name: "Shared with people" }).getByRole("listitem").filter({ hasText: ali }).first()).toContainText(/owed/);
    await page.goto("/ai/activity?filter=attention");
    await expect(questions).toHaveCount(1, { timeout: 30_000 });
  } finally {
    try {
      await db.begin(async tx => {
        await tx`delete from public.shared_payback_allocations where workspace_id=${workspace} and payment_id=${payment.id}`;
        await tx`delete from public.shared_payback_reviews where workspace_id=${workspace} and payment_id=${payment.id}`;
        await tx`delete from public.correction_events where workspace_id=${workspace} and transaction_id in (${dinner.id},${payment.id})`;
        await tx`delete from public.transaction_splits where workspace_id=${workspace} and parent_transaction_id=${dinner.id}`;
        await tx`delete from public.transaction_split_sets where workspace_id=${workspace} and transaction_id=${dinner.id}`;
        await tx`delete from public.transactions where workspace_id=${workspace} and id in (${dinner.id},${payment.id})`;
        await tx`delete from public.money_metadata_events where workspace_id=${workspace} and entity_id=${account.id}`;
        await tx`delete from public.accounts where workspace_id=${workspace} and id=${account.id}`;
        await tx`delete from public.organize_identities where workspace_id=${workspace} and display_name=${ali}`;
        await tx`delete from public.expense_people where workspace_id=${workspace} and name in (${ali},${sara})`;
      });
    } finally { await db.end(); }
  }
});
