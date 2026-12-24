import { expect, test } from "@playwright/test";
import { e2eStorageStatePath } from "./fixtures";

const signedIn = e2eStorageStatePath();
if (signedIn) test.use({ storageState: signedIn });
test.skip(!signedIn, "Needs the QA session (scripts/e2e-auth.mjs)");

test("a click before the page is live opens once it is", async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/_next/static/**/*.js*", async route => { await held; await route.continue(); });
  await page.goto("/money/accounts", { waitUntil: "commit" });
  await page.getByRole("button", { name: "Add an account" }).click();
  await expect(page.getByRole("dialog", { name: "Add an account" })).toHaveCount(0);
  release();
  await expect(page.getByRole("dialog", { name: "Add an account" })).toBeVisible();
});
