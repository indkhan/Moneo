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
  const ali = `Ali ${tag}`, sara = `Sara ${tag}`;
  const [account] = await db`insert into public.accounts(workspace_id,name,type,currency_code) values(${workspace},${`Shared ${tag}`},'checking','EUR') returning id`;
  const [dinner] = await db`insert into public.transactions(workspace_id,account_id,posted_on,description,amount_minor,currency_code,status)
    values(${workspace},${account.id},current_date - 2,${`Team dinner ${tag}`},-9000,'EUR','posted') returning id`;
  const [payment] = await db`insert into public.transactions(workspace_id,account_id,posted_on,description,amount_minor,currency_code,status)
    values(${workspace},${account.id},current_date - 1,${`${ali} dinner payback ${tag}`},3000,'EUR','posted') returning id`;
  const drawer = page.locator("aside[aria-label='Transaction details']");
  try {
    await page.goto(`/money/transactions?transaction=${dinner.id}`);
    await drawer.getByText("Split into categories").click();
    await drawer.getByRole("button", { name: "Split with people", exact: true }).click();
    const names = drawer.getByPlaceholder("Pick a contact or type a new name");
    await names.nth(0).fill(ali);
    await names.nth(1).fill(sara);
    await expect(drawer.getByText(/Me €30/)).toBeVisible();
    await drawer.getByRole("button", { name: "Preview splits" }).click();
    await expect(drawer.getByText(/Your spending becomes/)).toContainText(eur(30));
    await expect(drawer.getByText(new RegExp(`${ali}:`))).toContainText(eur(30));
    await drawer.getByRole("button", { name: "Confirm splits" }).click();
    await expect(drawer.getByText("Shared with people")).toBeVisible({ timeout: 30_000 });
    await expect(drawer).toContainText(ali);
    await expect(drawer).toContainText(sara);
    await expect(drawer).toContainText(eur(30));
    await expect(drawer.getByRole("link", { name: /Lent to people/ })).toBeVisible();

    await page.goto("/money/wealth");
    await expect(page.getByText("Lent to people")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(new RegExp(`${ali} owes you`))).toContainText(eur(30));
    await expect(page.getByText(new RegExp(`${sara} owes you`))).toContainText(eur(30));
    const aliStatement = page.getByRole("article").filter({ has: page.getByRole("heading", { name: ali, exact: true }) });
    await aliStatement.getByRole("link", { name: "Find a payback" }).click();
    await page.getByRole("link", { name: `${ali} dinner payback ${tag}`, exact: true }).click();
    const prepared = drawer.getByRole("region", { name: "Payback question" });
    const [aliContact] = await db`select id from public.expense_people where workspace_id=${workspace} and name=${ali}`;
    await expect(prepared.getByRole("combobox", { name: "Whose share does this cover?" })).toHaveValue(aliContact.id, { timeout: 30_000 });
    await expect(prepared.getByRole("textbox", { name: `Amount to link for Team dinner ${tag}` })).toHaveValue("30.00");
    await page.goto("/money/wealth");
    await page.getByRole("link", { name: new RegExp(`Team dinner ${tag}`) }).first().click();
    await expect(drawer.getByText("Shared with people")).toBeVisible({ timeout: 30_000 });

    await page.goto("/ai/activity?filter=attention");
    const paybackCard = page.getByRole("region", { name: "Payback questions" }).locator(":scope > div").filter({ hasText: new RegExp(`${ali} sent.*Is this a payback`) });
    const questions = paybackCard.getByText(new RegExp(`${ali} sent.*Is this a payback`));
    await expect(questions).toHaveCount(1, { timeout: 30_000 });
    await expect(questions).toContainText(eur(30));
    await expect(page.getByText(new RegExp(`dinner payback ${tag}`))).toBeVisible();
    expect(await db`select id from public.shared_payback_allocations where payment_id=${payment.id}`).toHaveLength(0);
    await paybackCard.getByRole("button", { name: "Confirm", exact: true }).click();
    await expect(questions).toHaveCount(0, { timeout: 30_000 });

    await page.goto(`/money/transactions?transaction=${dinner.id}`);
    await expect(drawer).toContainText(new RegExp(`${ali} ·.*Paid back`, "s"));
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
    await expect(drawer.getByText(new RegExp(`${ali}.*still owed`))).toContainText(eur(30));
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
        await tx`delete from public.expense_people where workspace_id=${workspace} and name in (${ali},${sara})`;
      });
    } finally { await db.end(); }
  }
});
