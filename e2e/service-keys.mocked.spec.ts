import { expect, test } from "@playwright/test";
import { e2eStorageStatePath } from "./fixtures";

const signedIn = e2eStorageStatePath();
if (signedIn) test.use({ storageState: signedIn });
test.skip(!signedIn, "Needs the QA session (scripts/e2e-auth.mjs)");

const pem = "-----BEGIN PRIVATE KEY-----\nMIIsynthetic\n-----END PRIVATE KEY-----\n";

test("a new owner connects a first and a second bank from Accounts without visiting Settings", async ({ page }) => {
  let configured = false;
  const saved: unknown[] = [];
  const connections: unknown[] = [];
  const bank = (id: string, name: string) => ({ id, aspsp_name: name, aspsp_country: "DE", status: "active", valid_until: "2027-05-01T00:00:00Z", last_synced_at: null,
    sync_started_at: null, last_error: null, problem: null, next_sync_at: null, accounts: [{ provider_account_uid: `${id}-1`, account_name: `${name} Girokonto`, currency_code: "EUR", last_booked_on: null }],
    sync: { running: false, imports: [] } });
  await page.route("**/api/bank/connections", route => route.fulfill({ json: {
    configured, credentials: configured ? { source: "app", hint: "f00d" } : { source: null, hint: null },
    redirectUrl: "https://localhost:3443/api/bank/callback", connections } }));
  await page.route("**/api/scalable/connections", route => route.fulfill({ json: { configured: true, connection: null } }));
  await page.route("**/api/bank/credentials", async route => {
    saved.push(route.request().postDataJSON());
    configured = true;
    await route.fulfill({ json: { saved: true } });
  });
  await page.route("**/api/bank/aspsps?country=*", route => route.fulfill({ json: { banks: [{ name: "Testbank", country: "DE" }, { name: "Other Bank", country: "DE" }] } }));
  const opened: string[] = [];
  await page.route("**/api/bank/connect", async route => {
    const { aspspName } = route.request().postDataJSON();
    opened.push(aspspName);
    connections.unshift(bank(`b${connections.length + 1}`, aspspName));
    await route.fulfill({ json: { url: "/money/accounts?bank=connected#connected" } });
  });

  await page.goto("/money/accounts?connect=bank#connected");
  const flow = page.getByRole("dialog", { name: "Add an account" });
  await expect(flow.getByRole("button", { name: "Copy Redirect URL" })).toHaveAttribute("title", "https://localhost:3443/api/bank/callback");
  await flow.getByLabel("Key file").setInputFiles({ name: "5a7f0c1e-1111-4222-8333-944455556666.pem", mimeType: "application/x-pem-file", buffer: Buffer.from(pem) });
  await expect(flow.getByLabel("Search banks")).toBeVisible();
  expect(saved).toEqual([{ appId: "5a7f0c1e-1111-4222-8333-944455556666", privateKey: pem }]);
  await flow.getByLabel("Search banks").fill("test");
  await expect(flow.getByRole("button", { name: /Other Bank/ })).toHaveCount(0);
  await flow.getByRole("button", { name: /Testbank/ }).click();

  await expect(page).toHaveURL(/\/money\/accounts\?bank=connected#connected$/);
  const first = page.getByRole("region", { name: "Testbank" });
  await expect(first).toBeVisible();

  await page.getByRole("button", { name: "Add an account" }).click();
  const again = page.getByRole("dialog", { name: "Add an account" });
  await again.getByRole("button", { name: "Connect a bank" }).click();
  await expect(again.getByLabel("Key file")).toHaveCount(0);
  await again.getByRole("button", { name: /Other Bank/ }).click();
  await expect(page.getByRole("region", { name: "Other Bank" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Testbank" })).toBeVisible();
  expect(opened).toEqual(["Testbank", "Other Bank"]);
});

test("Ask points to Settings when no AI is set up", async ({ page }) => {
  await page.route("**/api/ai/status", route => route.fulfill({ json: { ai: false, voice: false } }));
  await page.goto("/ai?conversation=new");
  await page.getByRole("status").filter({ hasText: "Connect ChatGPT, Claude or an API key" }).getByRole("link", { name: "Set up" }).click();
  await expect(page).toHaveURL(/\/settings#ai-access$/);
  await expect(page.locator("#ai-access")).toBeInViewport();
});

test("Settings jumps to AI and shows no setup warning when setup is complete", async ({ page }) => {
  await page.route("**/api/bank/connections", route => route.fulfill({ json: {
    configured: false, credentials: { source: null, hint: null }, redirectUrl: "https://localhost:3443/api/bank/callback", connections: [] } }));
  await page.goto("/settings");
  await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "AI", exact: true }).click();
  await expect(page).toHaveURL(/#ai-access$/);
  await expect(page.locator("#ai-access")).toBeInViewport();
  await expect(page.getByText("Setup is incomplete")).toHaveCount(0);
});

test("Without an OpenAI key the microphone is hidden and Call asks for the key", async ({ page }) => {
  await page.route("**/api/ai/status", route => route.fulfill({ json: { ai: true, voice: false } }));
  let voiceRequests = 0;
  await page.route("**/api/voice/**", route => { voiceRequests++; return route.abort(); });
  const status = page.waitForResponse("**/api/ai/status");
  await page.goto("/ai?conversation=new");
  await status;
  await expect(page.getByRole("button", { name: "Talk: record a voice message" })).toHaveCount(0);
  await page.getByRole("button", { name: "Call", exact: true }).click();
  const ask = page.getByRole("dialog", { name: "Add an OpenAI API key" });
  await expect(ask.getByLabel("OpenAI API key")).toBeFocused();
  await expect(page.getByRole("dialog", { name: "Voice call with Moneo" })).toHaveCount(0);
  await ask.getByRole("button", { name: "Close" }).click();
  await expect(ask).toHaveCount(0);
  await page.goto("/settings#voice");
  await page.locator("#voice").getByRole("button", { name: "Add key" }).click();
  await expect(ask).toBeVisible();
  expect(voiceRequests).toBe(0);
});
