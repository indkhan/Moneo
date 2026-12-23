import { test, expect } from "@playwright/test";
import postgres from "postgres";
import { createQaUser, deleteDisposableUser, hasTestDatabase, needsTestDatabase, signIn } from "./fixtures";

test.skip(!hasTestDatabase(), needsTestDatabase);

const GROUPS = 36;

test("the Inbox review shows every uncategorized group, files them under one category, and lets a group be changed afterwards without the review closing itself (#230)", async ({ browser }) => {
  test.setTimeout(240_000);
  const db = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
  const user = await createQaUser(db, "home-categorize");
  const context = await browser.newContext();
  try {
    const [{ id: workspace }] = await db`select id from public.workspaces where owner_id=${user}`;
    await signIn(context, user);
    const [account] = await db`insert into public.accounts(workspace_id,name,type,currency_code) values(${workspace},'Checking','checking','EUR') returning id`;
    const names = Array.from({ length: GROUPS }, (_, index) => `Shop${String.fromCharCode(97 + (index % 26))}${String.fromCharCode(97 + Math.floor(index / 26))}x`);
    await db`insert into public.transactions(workspace_id,account_id,posted_on,description,amount_minor,currency_code,status)
      select ${workspace},${account.id},current_date - n,${db.array(names)}[g] || ' purchase',-450,'EUR','posted' from generate_series(1,${GROUPS}) g, generate_series(1,2) n`;
    const categories = async () => (await db`select c.name, count(*)::int as count from public.transactions t left join public.categories c on c.id=t.category_id where t.workspace_id=${workspace} group by c.name`);
    const page = await context.newPage();

    await page.goto("/inbox");
    const review = page.getByRole("region", { name: "Categorize" });
    await review.getByRole("button", { name: `${GROUPS - 8} more` }).click();
    await expect(review.getByRole("button", { name: /^Category for / })).toHaveCount(GROUPS);

    await review.getByRole("button", { name: `One category for all ${GROUPS * 2} left` }).click();
    await page.getByRole("combobox", { name: `One category for all ${GROUPS * 2} left` }).fill("Everything else");
    await page.keyboard.press("Enter");
    await expect(review.getByRole("status").filter({ hasText: "Saved" })).toHaveCount(GROUPS, { timeout: 120_000 });
    await expect.poll(categories, { timeout: 120_000 }).toEqual([{ name: "Everything else", count: GROUPS * 2 }]);
    await page.waitForLoadState("networkidle");
    await expect(review.getByRole("status").filter({ hasText: "Saved" })).toHaveCount(GROUPS);

    await review.getByRole("button", { name: /^Category for / }).first().click();
    await page.getByRole("combobox", { name: /^Category for / }).fill("Treats");
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await categories()).find(row => row.name === "Treats")?.count, { timeout: 30_000 }).toBe(2);
    expect((await categories()).find(row => row.name === "Everything else")?.count).toBe(GROUPS * 2 - 2);

    await page.reload();
    await expect(page.getByText("All clear")).toBeVisible({ timeout: 30_000 });
  } finally {
    await context.close();
    await deleteDisposableUser(db, user);
    await db.end();
  }
});
