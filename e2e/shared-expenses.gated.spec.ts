import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { e2eStorageStatePath, gatedSkipReason, hasSupabaseEnv } from "./fixtures";

const state = e2eStorageStatePath();
if (state) test.use({ storageState: state });
test.skip(!hasSupabaseEnv() || !state || !process.env.SUPABASE_DB_URL || !process.env.E2E_USER_EMAIL, gatedSkipReason());
test.setTimeout(240_000);

const eur = (whole: number) => new RegExp(`€${whole}(\\.00)?`);

test("a split dinner and a loan to the same person are owed in Wealth, paid back by one payment the owner confirms, and undone", async ({ page }) => {
  const db = postgres(process.env.SUPABASE_DB_URL!, { max: 1, onnotice: () => {} });
  const [{ id: workspace }] = await db`select w.id from public.workspaces w join auth.users u on u.id=w.owner_id where u.email=${process.env.E2E_USER_EMAIL!}`;
  const tag = crypto.randomUUID().slice(0, 8);
  const ali = `Ali${tag}`, sara = `Sara${tag}`;
  const [account] = await db`insert into public.accounts(workspace_id,name,type,currency_code) values(${workspace},${`Shared ${tag}`},'checking','EUR') returning id`;
  const [dinner] = await db`insert into public.transactions(workspace_id,account_id,posted_on,description,amount_minor,currency_code,status)
    values(${workspace},${account.id},current_date - 2,${`Team dinner ${tag}`},-9000,'EUR','posted') returning id`;
  const [payment] = await db`insert into public.transactions(workspace_id,account_id,posted_on,description,amount_minor,currency_code,status)
    values(${workspace},${account.id},current_date - 1,${`${ali} dinner payback ${tag}`},3000,'EUR','posted') returning id`;
  const [both] = await db`insert into public.transactions(workspace_id,account_id,posted_on,description,amount_minor,currency_code,status)
    values(${workspace},${account.id},current_date,${`Transfer ${ali} ${tag}`},10000,'EUR','posted') returning id`;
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
    const people = page.getByRole("region", { name: "People" }), personRow = (name: string) => people.getByRole("button", { name: new RegExp(name) });
    const personDrawer = (name: string) => page.getByRole("dialog", { name });
    const openPerson = async (name: string) => {
      await page.goto("/money/wealth");
      const settled = people.getByText(/^Settled \d+$/);
      await expect(people).toBeVisible({ timeout: 30_000 });
      if (await settled.count() && !await personRow(name).isVisible()) await settled.click();
      await personRow(name).click();
      return personDrawer(name);
    };
    await expect(personRow(ali)).toContainText("owes you", { timeout: 30_000 });
    await expect(personRow(ali)).toContainText(eur(30));
    await expect(personRow(sara)).toContainText("owes you");
    const aliDrawer = await openPerson(ali);
    await expect(aliDrawer).toContainText("••3000");
    await aliDrawer.getByRole("link", { name: "Find the payback" }).click();
    await page.getByRole("link", { name: `${ali} dinner payback ${tag}`, exact: true }).click();
    const prepared = drawer.getByRole("region", { name: "Payback question" });
    await expect(prepared.getByRole("group", { name: "Whose share does this cover?" }).getByRole("button", { name: ali, exact: true })).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
    await expect(prepared.getByRole("checkbox", { name: new RegExp(`Team dinner ${tag}`) })).toBeChecked();
    await (await openPerson(ali)).getByRole("link", { name: new RegExp(`Team dinner ${tag}`) }).click();
    await expect(drawer.getByRole("region", { name: "Shared with people" })).toBeVisible({ timeout: 30_000 });

    await page.goto("/inbox");
    const paybackCard = page.getByRole("region", { name: "Paid back?" }).locator("div.py-4").filter({ hasText: `dinner payback ${tag}` });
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
    const aliHistory = await openPerson(ali);
    await expect(aliHistory).toContainText("settled");
    await expect(aliHistory.getByRole("link", { name: new RegExp(`Team dinner ${tag}`) })).toHaveAttribute("href", `/money/transactions?transaction=${dinner.id}`);
    await expect(aliHistory.getByRole("link", { name: new RegExp(`dinner payback ${tag}`) })).toHaveAttribute("href", `/money/transactions?transaction=${payment.id}`);

    await page.goto("/ai/activity?filter=paybacks");
    const history = page.locator("main div.py-4").filter({ hasText: `dinner payback ${tag}` });
    await expect(history).toBeVisible({ timeout: 30_000 });
    await expect(history.getByRole("link", { name: new RegExp(`Team dinner ${tag}`) })).toBeVisible();
    await history.getByRole("button", { name: "Undo", exact: true }).click();
    await page.goto(`/money/transactions?transaction=${dinner.id}`);
    await expect(drawer.getByRole("region", { name: "Shared with people" }).getByRole("listitem").filter({ hasText: ali }).first()).toContainText(/owed/);
    await page.goto("/inbox");
    await expect(questions).toHaveCount(1, { timeout: 30_000 });
    await paybackCard.getByRole("button", { name: "Not a payback" }).click();
    await expect(questions).toHaveCount(0, { timeout: 30_000 });

    await page.goto("/money/wealth");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    const addLoan = page.getByRole("dialog", { name: "Add" });
    await addLoan.getByRole("button", { name: "Loan to someone" }).click();
    await addLoan.getByRole("combobox", { name: "Person" }).fill(ali);
    await addLoan.getByRole("textbox", { name: "Amount" }).fill("50");
    await addLoan.getByRole("textbox", { name: "Date", exact: true }).fill(await db`select (current_date - 3)::text as day`.then(([row]) => row.day));
    await addLoan.getByRole("button", { name: "Add", exact: true }).click();
    await expect(personRow(ali)).toContainText(eur(80), { timeout: 30_000 });
    await openPerson(ali);
    await expect(aliHistory).toContainText(eur(80), { timeout: 30_000 });
    await expect(aliHistory).toContainText("Loan");
    await expect(aliHistory).toContainText(`Team dinner ${tag}`);

    await page.goto(`/money/transactions?transaction=${both.id}`);
    const question = drawer.getByRole("region", { name: "Payback question" });
    await question.getByRole("checkbox", { name: /Loan/ }).check();
    await expect(question.getByRole("textbox", { name: "Amount for Loan" })).toHaveValue("50.00");
    await question.getByRole("checkbox", { name: new RegExp(`Team dinner ${tag}`) }).check();
    await expect(question.getByRole("textbox", { name: `Amount for Team dinner ${tag}` })).toHaveValue("30.00");
    await expect(question).toContainText(/€20(\.00)? stays yours/);
    await question.getByRole("button", { name: "Confirm", exact: true }).click();
    await expect(question).toContainText("paid back", { timeout: 30_000 });
    expect(await db`select kind, sum(amount_minor)::int as minor from public.effective_transactions where parent_transaction_id=${both.id} group by kind order by kind`).toEqual([{ kind: "ordinary", minor: 2000 }, { kind: "transfer", minor: 8000 }]);
    await expect(await openPerson(ali)).toContainText("settled", { timeout: 30_000 });

    await page.goto(`/money/transactions?transaction=${both.id}`);
    await question.getByRole("listitem").filter({ hasText: "Loan" }).getByRole("button", { name: "Undo" }).click();
    await expect(question.getByRole("button", { name: "Undo" })).toHaveCount(1, { timeout: 30_000 });
    await page.goto("/money/wealth");
    await expect(personRow(ali)).toContainText(/€50(\.00)?owes you/, { timeout: 30_000 });
  } finally {
    try {
      await db.begin(async tx => {
        await tx`delete from public.iou_repayments where workspace_id=${workspace} and transaction_id=${both.id}`;
        await tx`delete from public.wealth_events where workspace_id=${workspace} and item_id in (select id from public.wealth_items where name=${`Lent to ${ali}`})`;
        await tx`delete from public.wealth_items where workspace_id=${workspace} and name=${`Lent to ${ali}`}`;
        await tx`delete from public.shared_payback_allocations where workspace_id=${workspace} and payment_id in (${payment.id},${both.id})`;
        await tx`delete from public.shared_payback_reviews where workspace_id=${workspace} and payment_id in (${payment.id},${both.id})`;
        await tx`delete from public.correction_events where workspace_id=${workspace} and transaction_id in (${dinner.id},${payment.id},${both.id})`;
        await tx`delete from public.transaction_splits where workspace_id=${workspace} and parent_transaction_id=${dinner.id}`;
        await tx`delete from public.transaction_split_sets where workspace_id=${workspace} and transaction_id=${dinner.id}`;
        await tx`delete from public.transactions where workspace_id=${workspace} and id in (${dinner.id},${payment.id},${both.id})`;
        await tx`delete from public.money_metadata_events where workspace_id=${workspace} and entity_id=${account.id}`;
        await tx`delete from public.accounts where workspace_id=${workspace} and id=${account.id}`;
        await tx`delete from public.organize_identities where workspace_id=${workspace} and display_name=${ali}`;
        await tx`delete from public.expense_people where workspace_id=${workspace} and name in (${ali},${sara})`;
      });
    } finally { await db.end(); }
  }
});
