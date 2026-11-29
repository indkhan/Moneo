import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { randomUUID } from "node:crypto";
import { compileCard } from "../lib/cards/sandbox";
import { e2eStorageStatePath, ensureAccount, gatedSkipReason, hasSupabaseEnv } from "./fixtures";

const state = e2eStorageStatePath();
if (state) test.use({ storageState: state });
test.skip(!hasSupabaseEnv() || !state || !process.env.SUPABASE_DB_URL || !process.env.E2E_USER_EMAIL, gatedSkipReason());

const HTML = `<!doctype html><html><head></head><body><p>Accounts: <b id="count">…</b></p>
<script>count.textContent = String((window.MONEO_DATA.accounts || []).length);</script></body></html>`;
const CARD = `export const suggested = { w: 4, h: 4, why: "a figure and a switch" };
export default function Card({ data, params }) {
  return <>
    <Kit.Part id="count" priority="always"><p style={{ fontSize: 28, fontWeight: 600, margin: 0 }}>Accounts {data.accounts.length}</p></Kit.Part>
    <Kit.Part id="pick" priority="always"><p style={{ margin: 0 }}>Picked {params.pick}</p><Kit.Param name="pick" /></Kit.Part>
  </>;
}`;
const PARAMS = [{ kind: "choice", name: "pick", options: [{ value: "a", label: "Alpha" }, { value: "b", label: "Beta" }], default: "a" }];

test("an artifact card lands on Home at its suggested size, reacts to its control, takes a size the AI or the owner picks, and leaves with the artifact", async ({ page }) => {
  test.setTimeout(150_000);
  const title = `Artifact QA ${randomUUID().slice(0, 8)}`;
  const db = postgres(process.env.SUPABASE_DB_URL!, { max: 1, onnotice: () => {} });
  const [{ id: workspaceId }] = await db`select w.id from public.workspaces w join auth.users u on u.id = w.owner_id where u.email = ${process.env.E2E_USER_EMAIL!}`;
  const [layout] = await db`select items, cells from public.dashboard_layouts where workspace_id = ${workspaceId}`;
  await ensureAccount(db, workspaceId);
  const [scopes] = await db`select ai_data_scopes from public.workspace_settings where workspace_id = ${workspaceId}`;
  if (scopes) await db`update public.workspace_settings set ai_data_scopes = array(select distinct unnest(ai_data_scopes || '{accounts}')) where workspace_id = ${workspaceId}`;
  const [{ id }] = await db`insert into public.artifacts (workspace_id, title) values (${workspaceId}, ${title}) returning id`;
  let cardId = "";
  const homeCells = async () => (await db`select cells from public.dashboard_layouts where workspace_id = ${workspaceId}`)[0]?.cells?.[`card:${cardId}`];
  try {
    const queries = db.json([{ name: "accounts", source: "accounts", input: {} }]);
    await db`insert into public.artifact_versions (workspace_id, artifact_id, version, prompt, html, queries) values (${workspaceId}, ${id}, 1, 'Count my accounts', ${HTML}, ${queries})`;
    [{ id: cardId }] = await db`insert into public.artifact_cards (workspace_id, artifact_id, title) values (${workspaceId}, ${id}, ${`${title} card`}) returning id`;
    await db`insert into public.artifact_card_versions (workspace_id, card_id, version, title, kind, source, compiled, queries, params, prompt, suggested_w, suggested_h)
      values (${workspaceId}, ${cardId}, 1, ${`${title} card`}, 'code', ${CARD}, ${compileCard(CARD)}, ${queries}, ${db.json(PARAMS)}, 'Count my accounts on Home', 4, 4)`;

    await page.goto("/ai/artifacts");
    const tile = page.getByRole("listitem").filter({ has: page.getByRole("link", { name: title, exact: true }) });
    await expect(tile).toContainText("Count my accounts");
    await expect(tile.frameLocator("iframe").frameLocator("iframe").getByText(/Accounts: \d+/)).toBeVisible({ timeout: 30_000 });

    await page.goto(`/ai/artifacts/${id}?tab=cards`);
    const preview = page.getByRole("region", { name: `${title} card`, exact: true });
    await expect(preview.getByText("Picked a")).toBeVisible({ timeout: 30_000 });
    await expect(preview.locator("iframe")).toHaveCount(0);
    await expect(page.getByRole("group", { name: `Size of ${title} card` })).toContainText("4×4");
    await page.getByRole("button", { name: "Add to Home" }).click();
    await page.getByText("On Home", { exact: true }).click({ timeout: 30_000 });
    await expect(page.getByRole("button", { name: "Remove from Home" })).toBeVisible();
    expect(await homeCells()).toEqual({ w: 4, h: 4 });

    await page.goto("/");
    const card = page.getByRole("region", { name: `${title} card`, exact: true });
    const widget = page.locator(`[data-widget="card:${cardId}"]`);
    await expect(card.getByText("Picked a")).toBeVisible({ timeout: 30_000 });
    await expect(widget).toHaveAttribute("data-cells", "4×4");
    await card.getByRole("button", { name: `Options for ${title} card` }).click();
    await expect(card.getByRole("menu")).toContainText("Made by AI · now 4×4");
    await card.getByRole("menuitem", { name: "Open full view" }).click();
    const full = page.getByRole("dialog", { name: `${title} card` });
    await expect(full.getByText("Picked a")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(full).toHaveCount(0);
    await card.getByRole("button", { name: "Beta" }).click();
    await expect(card.getByText("Picked b")).toBeVisible({ timeout: 30_000 });

    const fetched: string[] = [];
    page.on("request", request => { if (request.url().includes(`/api/cards/${cardId}`)) fetched.push(request.url()); });
    const resize = page.getByRole("button", { name: new RegExp(`^Resize ${title} card`) });
    await resize.focus();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await expect(resize).toHaveAttribute("aria-label", `Resize ${title} card, now 6×4`);
    await expect(card.getByText("Picked b")).toBeVisible();
    await expect.poll(homeCells, { timeout: 30_000 }).toEqual({ w: 6, h: 4 });
    expect(fetched).toEqual([]);

    let asked = "";
    await page.route("**/api/chat", async route => {
      const body = route.request().postDataJSON();
      asked = body.message;
      await db`insert into public.artifact_card_versions (workspace_id, card_id, version, title, kind, source, compiled, queries, params, prompt, suggested_w, suggested_h)
        select workspace_id, card_id, 2, title, kind, source, compiled, queries, params, 'Resized to 8×4', 8, 4 from public.artifact_card_versions where card_id = ${cardId} and version = 1`;
      await route.fulfill({ json: { answer: "It now suggests 8×4; Update on Home applies it.", conversationId: body.conversationId } });
    });
    await page.goto(`/ai/artifacts/${id}?tab=cards`);
    await page.getByPlaceholder("Change the page or a card…").fill("Make the card 8×4");
    await page.keyboard.press("Enter");
    await expect(page.getByText("It now suggests 8×4; Update on Home applies it.")).toBeVisible({ timeout: 30_000 });
    expect(asked).toBe("Make the card 8×4");
    await page.unrouteAll({ behavior: "wait" });
    await page.goto(`/ai/artifacts/${id}?tab=cards&card=${cardId}&cv=2`);
    await expect(page.getByText("Resized to 8×4", { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("group", { name: `Size of ${title} card` })).toContainText("Home shows it at 6×4");
    await page.getByRole("button", { name: "Update on Home" }).click();
    await expect.poll(homeCells, { timeout: 30_000 }).toEqual({ w: 8, h: 4 });

    await page.getByRole("button", { name: `Resize ${title} card, now 8×4` }).focus();
    await page.keyboard.press("ArrowDown");
    await expect(page).toHaveURL(/cv=3/, { timeout: 30_000 });
    await expect(page.getByText("Resized to 8×5", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Reset to suggested" }).click();
    await expect(page).toHaveURL(/cv=4/, { timeout: 30_000 });
    await expect(page.getByText("Resized to 4×4", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Update on Home" }).click();
    await expect.poll(homeCells, { timeout: 30_000 }).toEqual({ w: 4, h: 4 });
    expect((await db`select version, source = ${CARD} as same, suggested_w, suggested_h, prompt from public.artifact_card_versions where card_id = ${cardId} order by version`)
      .map(row => [row.version, row.same, row.suggested_w, row.suggested_h, row.prompt]))
      .toEqual([[1, true, 4, 4, "Count my accounts on Home"], [2, true, 8, 4, "Resized to 8×4"], [3, true, 8, 5, "Resized to 8×5"], [4, true, 4, 4, "Resized to 4×4"]]);

    await page.goto("/", { waitUntil: "networkidle" });
    await expect(widget).toHaveAttribute("data-cells", "4×4", { timeout: 30_000 });
    await expect(card.getByText("Picked a")).toBeVisible({ timeout: 30_000 });
    await widget.getByRole("button", { name: `Options for ${title} card` }).click();
    await widget.getByRole("menuitem", { name: "Hide" }).click();
    await expect(widget).toHaveCount(0);
    await expect.poll(async () => (await db`select items from public.dashboard_layouts where workspace_id = ${workspaceId}`)[0]?.items, { timeout: 30_000 }).not.toContain(`card:${cardId}`);
    await page.reload({ waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Add widget", exact: true }).click();
    await page.getByRole("list", { name: "Hidden widgets" }).getByRole("button", { name: `${title} card`, exact: true }).click();
    await expect(card.getByText("Picked a")).toBeVisible({ timeout: 30_000 });

    await page.goto("/ai/artifacts");
    page.once("dialog", dialog => dialog.accept());
    await page.getByRole("button", { name: `Delete ${title}` }).click();
    await expect(page.getByRole("link", { name: title, exact: true })).toHaveCount(0, { timeout: 30_000 });
    await expect(tile).toHaveCount(0);
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Overview", level: 1 })).toBeVisible();
    await expect(page.getByRole("region", { name: `${title} card`, exact: true })).toHaveCount(0);
  } finally {
    if (layout) await db`update public.dashboard_layouts set items = ${layout.items}, cells = ${layout.cells}, version = version + 1 where workspace_id = ${workspaceId}`;
    else await db`delete from public.dashboard_layouts where workspace_id = ${workspaceId}`;
    if (scopes) await db`update public.workspace_settings set ai_data_scopes = ${scopes.ai_data_scopes} where workspace_id = ${workspaceId}`;
    await db`delete from public.artifacts where id = ${id}`;
    await db.end();
  }
});

test("an empty Home cards tab sends the build request only after a press", async ({ page }) => {
  const db = postgres(process.env.SUPABASE_DB_URL!, { max: 1, onnotice: () => {} });
  const [{ id: workspaceId }] = await db`select w.id from public.workspaces w join auth.users u on u.id = w.owner_id where u.email = ${process.env.E2E_USER_EMAIL!}`;
  const [{ id }] = await db`insert into public.artifacts (workspace_id, title) values (${workspaceId}, 'Home card start QA') returning id`;
  let finish!: () => void;
  const waiting = new Promise<void>(resolve => { finish = resolve; });
  const requests: { message: string }[] = [];
  await page.route("**/api/chat", async route => {
    requests.push(route.request().postDataJSON());
    await waiting;
    await route.fulfill({ json: { answer: "Build test complete", conversationId: route.request().postDataJSON().conversationId } });
  });
  try {
    await page.goto(`/ai/artifacts/${id}?tab=cards&start=${encodeURIComponent("Sent by a link")}`);
    await expect(page.getByRole("button", { name: "Create a Home card", exact: true })).toBeVisible();
    // eslint-disable-next-line no-restricted-syntax -- proving that nothing is sent can only be observed over time
    await page.waitForTimeout(1000);
    expect(requests).toEqual([]);
    await page.getByRole("button", { name: "Create a Home card", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "Building your Home card" })).toBeVisible();
    await expect.poll(() => requests.length).toBe(1);
    await expect(page.getByText(requests[0].message, { exact: true })).toBeVisible();
    finish();
    await expect(page.getByText("Build test complete", { exact: true })).toBeVisible();
  } finally {
    finish();
    await page.unrouteAll({ behavior: "wait" });
    await db`delete from public.artifacts where id = ${id}`;
    await db.end();
  }
});

test("a new artifact sends its first request once, and a failed one takes a press", async ({ page }) => {
  const db = postgres(process.env.SUPABASE_DB_URL!, { max: 1, onnotice: () => {} });
  const [{ id: workspaceId }] = await db`select w.id from public.workspaces w join auth.users u on u.id = w.owner_id where u.email = ${process.env.E2E_USER_EMAIL!}`;
  const [{ id }] = await db`insert into public.artifacts (workspace_id, title, first_prompt) values (${workspaceId}, 'First request QA', 'Build the first page') returning id`;
  const requests: string[] = [];
  await page.route("**/api/chat", async route => { requests.push(route.request().postDataJSON().message); await route.fulfill({ status: 500, json: { error: "Synthetic failure" } }); });
  try {
    await page.goto(`/ai/artifacts/${id}`);
    await expect.poll(() => requests).toEqual(["Build the first page"]);
    await page.reload();
    const again = page.getByRole("button", { name: "Send it again", exact: true });
    await expect(again).toBeVisible();
    // eslint-disable-next-line no-restricted-syntax -- proving that nothing is sent can only be observed over time
    await page.waitForTimeout(1000);
    expect(requests).toHaveLength(1);
    await again.click();
    await expect.poll(() => requests).toHaveLength(2);
  } finally {
    await page.unrouteAll({ behavior: "wait" });
    await db`delete from public.artifacts where id = ${id}`;
    await db.end();
  }
});

test("an unfinished artifact shows progress on return and keeps scrolling inside chat", async ({ page }) => {
  const db = postgres(process.env.SUPABASE_DB_URL!, { max: 1, onnotice: () => {} });
  const [{ id: workspaceId }] = await db`select w.id from public.workspaces w join auth.users u on u.id = w.owner_id where u.email = ${process.env.E2E_USER_EMAIL!}`;
  const title = `Building QA ${randomUUID().slice(0, 8)}`;
  const [{ id }] = await db`insert into public.artifacts (workspace_id, title) values (${workspaceId}, ${title}) returning id`;
  const [{ id: conversationId }] = await db`insert into public.conversations (workspace_id, artifact_id, title) values (${workspaceId}, ${id}, ${title}) returning id`;
  const requestId = randomUUID();
  try {
    await db`insert into public.chat_requests (id, workspace_id, conversation_id, message, status) values (${requestId}, ${workspaceId}, ${conversationId}, 'Build my page', 'running')`;
    for (let i = 0; i < 12; i++) await db`insert into public.messages (workspace_id, conversation_id, role, content) values (${workspaceId}, ${conversationId}, 'user', ${`Message ${i}: ${'Long conversation content. '.repeat(30)}`})`;
    await page.goto('/ai/artifacts');
    const tile = page.getByRole('listitem').filter({ has: page.getByRole('link', { name: title, exact: true }) });
    await expect(tile.getByRole('status')).toHaveText('Building your artifact…');
    await expect(tile.locator('iframe')).toHaveCount(0);
    await page.getByRole('link', { name: title, exact: true }).click();
    await expect(page.getByRole('region', { name: 'Artifact', exact: true }).getByRole('status')).toContainText('Building your artifact');
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await expect.poll(() => page.evaluate(() => {
        const chat = document.querySelector('[aria-label="Artifact chat messages"]')!;
        return { pageFits: document.documentElement.scrollHeight <= innerHeight + 1, chatScrolls: chat.scrollHeight > chat.clientHeight };
      })).toEqual({ pageFits: true, chatScrolls: true });
    }
    await page.goto('/ai/artifacts');
    await db`insert into public.artifact_versions (workspace_id, artifact_id, version, prompt, html, queries) values (${workspaceId}, ${id}, 1, 'Build my page', '<html><body>Finished page</body></html>', '[]')`;
    await db`update public.chat_requests set status='completed' where id=${requestId}`;
    await expect(tile.frameLocator("iframe").frameLocator("iframe").getByText("Finished page")).toBeVisible({ timeout: 15000 });
  } finally {
    await db`delete from public.messages where conversation_id=${conversationId}`;
    await db`delete from public.artifacts where id=${id}`;
    await db.end();
  }
});
