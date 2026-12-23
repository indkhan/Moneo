import { test, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { randomUUID, randomBytes } from "node:crypto";
import postgres from "postgres";
import { deleteDisposableUser } from "./fixtures";

test.skip(!process.env.SUPABASE_SERVICE_ROLE_KEY || !process.env.SUPABASE_DB_URL || !process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  "Requires configured Supabase admin/auth/database for a disposable real user");

const GROUPS = 36;

test("the Inbox review shows every uncategorized group, files them under one category, and lets a group be changed afterwards without the review closing itself (#230)", async ({ browser }) => {
  test.setTimeout(240_000);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!, key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
  const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
  const db = postgres(process.env.SUPABASE_DB_URL!, { max: 1, onnotice: () => {} });
  const email = `qa-${randomUUID()}@example.invalid`, password = randomBytes(24).toString("hex");
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { qa_test: "home-categorize" } });
  expect(created.error).toBeNull();
  const user = created.data.user!.id;
  const context = await browser.newContext();
  try {
    const [{ id: workspace }] = await db`select id from public.workspaces where owner_id=${user}`;
    const cookies = new Map<string, string>();
    const auth = createServerClient(url, key, { cookies: { getAll: () => [...cookies].map(([name, value]) => ({ name, value })), setAll: values => { for (const value of values) cookies.set(value.name, value.value); } } });
    expect((await auth.auth.signInWithPassword({ email, password })).error).toBeNull();
    await context.addCookies([...cookies].map(([name, value]) => ({ name, value, domain: "localhost", path: "/", sameSite: "Lax" as const })));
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
