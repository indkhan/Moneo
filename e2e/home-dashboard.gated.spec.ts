import { test, expect, type Locator, type Page, type Request } from "@playwright/test";
import postgres from "postgres";
import { randomUUID } from "node:crypto";
import { compileCard } from "../lib/cards/sandbox";
import { e2eStorageStatePath, ensureAccount, gatedSkipReason, hasSupabaseEnv } from "./fixtures";

const state = e2eStorageStatePath();
if (state) test.use({ storageState: state });
test.skip(!hasSupabaseEnv() || !state || !process.env.SUPABASE_DB_URL || !process.env.E2E_USER_EMAIL, gatedSkipReason());
test.setTimeout(120_000);

const PARTS_CARD = `export default function Card() {
  return <>
    <Kit.Part id="total" label="Total" priority="always"><Kit.Stat label="Spent" minor="123400" currency="EUR" /></Kit.Part>
    <Kit.Part id="trend" label="Trend" grow min={90}><Kit.Chart type="line" labels={["Jan", "Feb", "Mar"]} series={[{ name: "Spent", values: [1, 3, 2] }]} /></Kit.Part>
    <Kit.Part id="note" label="Note" priority="large"><p style={{ margin: 0 }}>Only on large cards</p></Kit.Part>
  </>;
}`;

const db = postgres(process.env.SUPABASE_DB_URL ?? "", { max: 1, onnotice: () => {} });
let workspace = "";
const made: string[] = [];
test.beforeEach(async () => {
  [{ id: workspace }] = await db`select w.id from public.workspaces w join auth.users u on u.id = w.owner_id where u.email = ${process.env.E2E_USER_EMAIL!}`;
  await db`delete from public.dashboard_layouts where workspace_id = ${workspace}`;
  await ensureAccount(db, workspace);
});
test.afterEach(async () => { await db`delete from public.artifacts where id in ${db(made.length ? made.splice(0) : [randomUUID()])}`; });
test.afterAll(async () => { await db.end(); });

async function pinCards(titles: string[]) {
  const keys: string[] = [];
  for (const title of titles) {
    const [{ id: artifact }] = await db`insert into public.artifacts (workspace_id, title) values (${workspace}, ${title}) returning id`;
    made.push(artifact);
    const [{ id: card }] = await db`insert into public.artifact_cards (workspace_id, artifact_id, title) values (${workspace}, ${artifact}, ${title}) returning id`;
    await db`insert into public.artifact_card_versions (workspace_id, card_id, version, title, kind, source, compiled, prompt, suggested_w, suggested_h)
      values (${workspace}, ${card}, 1, ${title}, 'code', ${PARTS_CARD}, ${compileCard(PARTS_CARD)}, 'Spending with a trend', 4, 5)`;
    await db`update public.artifact_cards set published_version = 1 where id = ${card}`;
    keys.push(`card:${card}`);
  }
  await db`insert into public.dashboard_layouts (workspace_id, items, cells) values (${workspace}, ${keys}, ${db.json(Object.fromEntries(keys.map(key => [key, { w: 4, h: 5 }])))})`;
  return keys;
}
const order = (page: Page) => page.locator("[data-widget]").evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset.widget));
const hide = async (widget: Locator, name: string) => {
  await widget.getByRole("button", { name: `Options for ${name}` }).click();
  await widget.getByRole("menuitem", { name: "Hide" }).click();
};
const saved = (page: Page) => page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === "/");

test("pinned cards are moved, resized, hidden, added back and reset in place, and stay that way", async ({ page }) => {
  const suffix = randomUUID().slice(0, 8), first = `First ${suffix}`, second = `Second ${suffix}`;
  const [firstKey, secondKey] = await pinCards([first, second]);
  await page.goto("/", { waitUntil: "networkidle" });
  const card = page.locator(`[data-widget="${secondKey}"]`);
  await expect(card.locator('[data-part="trend"]')).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Arrange", exact: true }).click();
  const fetched: string[] = [];
  page.on("request", (request: Request) => { if (new URL(request.url()).pathname.startsWith("/api/cards/")) fetched.push(request.url()); });

  const grip = card.getByRole("button", { name: `Move ${second}` });
  let saving = saved(page);
  await grip.focus();
  await page.keyboard.press("ArrowLeft");
  await saving;
  await expect(grip).toBeFocused();
  expect(await order(page)).toEqual([secondKey, firstKey]);

  const resize = card.getByRole("button", { name: `Resize ${second}` }), before = (await card.boundingBox())!;
  for (const key of ["ArrowDown", "ArrowRight"]) {
    saving = saved(page);
    await resize.focus();
    await page.keyboard.press(key);
    await saving;
  }
  await expect(card).toHaveAttribute("data-cells", "5×6");
  const grown = (await card.boundingBox())!;
  expect(grown.width).toBeGreaterThan(before.width);
  expect(grown.height).toBeGreaterThan(before.height);
  saving = saved(page);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await saving;
  await expect(card).toHaveAttribute("data-cells", "4×6");
  expect(fetched).toEqual([]);

  await page.reload({ waitUntil: "networkidle" });
  await expect(card).toHaveAttribute("data-cells", "4×6", { timeout: 30_000 });
  expect(await order(page)).toEqual([secondKey, firstKey]);

  saving = saved(page);
  await card.hover();
  await hide(card, second);
  await saving;
  await expect(card).toHaveCount(0);
  await page.reload({ waitUntil: "networkidle" });
  await expect(page.locator(`[data-widget="${firstKey}"]`)).toBeVisible({ timeout: 30_000 });
  await expect(card).toHaveCount(0);
  saving = saved(page);
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("list", { name: "Hidden widgets" }).getByRole("button", { name: second, exact: true }).click();
  await saving;
  await expect(card.locator('[data-part="trend"]')).toBeVisible({ timeout: 30_000 });

  const kept = await order(page);
  await page.getByRole("button", { name: "Home options" }).click();
  saving = saved(page);
  await page.getByRole("menuitem", { name: "Reset layout" }).click();
  await saving;
  await expect(card).toHaveAttribute("data-cells", "4×5");
  saving = saved(page);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await saving;
  await expect(card).toHaveAttribute("data-cells", "4×6");
  expect(await order(page)).toEqual(kept);
});

test("an AI card's parts are hidden, pinned and redrawn by the owner on Home without asking the server, kept while it is hidden, and Reset brings it back as built", async ({ page }) => {
  const title = `Parts QA ${randomUUID().slice(0, 8)}`;
  const [key] = await pinCards([title]);
  await page.goto("/", { waitUntil: "networkidle" });
  const card = page.getByRole("region", { name: title, exact: true });
  const part = (id: string) => card.locator(`[data-part="${id}"]`);
  await expect(part("trend")).toBeVisible({ timeout: 30_000 });
  await expect(part("note")).toHaveCount(0);
  const fetched: string[] = [];
  page.on("request", request => { if (request.url().includes("/api/cards/")) fetched.push(request.url()); });
  const panel = page.getByRole("dialog", { name: `Customize ${title}` });
  const customize = async () => {
    await card.getByRole("button", { name: `Options for ${title}` }).click();
    await page.getByRole("menuitem", { name: "Customize…" }).click();
    await expect(panel).toBeVisible();
  };

  await customize();
  let saving = saved(page);
  await panel.getByRole("group", { name: "Trend" }).getByRole("button", { name: "Hide" }).click();
  await saving;
  await expect(part("trend")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  saving = saved(page);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await saving;
  await expect(part("trend")).toBeVisible();

  await customize();
  saving = saved(page);
  await panel.getByRole("group", { name: "Note" }).getByRole("button", { name: "Pin" }).click();
  await saving;
  await expect(part("note")).toHaveText("Only on large cards");
  saving = saved(page);
  await panel.getByRole("group", { name: "Chart type" }).getByRole("button", { name: "Bar" }).click();
  await saving;
  await expect(part("trend").locator("svg rect")).toHaveCount(3);
  expect(fetched).toEqual([]);

  await page.reload({ waitUntil: "networkidle" });
  await expect(part("note")).toHaveText("Only on large cards", { timeout: 30_000 });
  await expect(part("trend").locator("svg rect")).toHaveCount(3);

  saving = saved(page);
  await hide(page.locator(`[data-widget="${key}"]`), title);
  await saving;
  await expect(card).toHaveCount(0);
  await page.reload({ waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Add", exact: true }).click();
  saving = saved(page);
  await page.getByRole("list", { name: "Hidden widgets" }).getByRole("button", { name: title, exact: true }).click();
  await saving;
  await expect(part("note")).toHaveText("Only on large cards", { timeout: 30_000 });
  await expect(part("trend").locator("svg rect")).toHaveCount(3);

  saving = saved(page);
  await hide(page.locator(`[data-widget="${key}"]`), title);
  await saving;
  await page.getByRole("button", { name: "Home options" }).click();
  saving = saved(page);
  await page.getByRole("menuitem", { name: "Reset layout" }).click();
  await saving;
  await expect(part("trend")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(`[data-widget="${key}"]`)).toHaveAttribute("data-cells", "4×5");
  await expect(part("note")).toHaveCount(0);
  await expect(part("trend").locator("svg polyline")).toHaveCount(1);
});

test("a long press drags a widget on a phone, and a swipe still scrolls", async ({ browser }) => {
  const context = await browser.newContext({ storageState: state!, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  const suffix = randomUUID().slice(0, 8);
  await pinCards([`Upper ${suffix}`, `Lower ${suffix}`]);
  await page.goto("/", { waitUntil: "networkidle" });
  await expect(page.locator("[data-widget]:visible").nth(1)).toBeVisible({ timeout: 30_000 });
  let height = -1;
  await expect.poll(async () => { const now = await page.evaluate(() => document.scrollingElement!.scrollHeight), steady = now === height; height = now; return steady; }, { intervals: [500] }).toBe(true);
  const cdp = await context.newCDPSession(page);
  const touch = async (type: "touchStart" | "touchMove" | "touchEnd", x = 0, y = 0) => {
    await cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
  };
  const [first, second] = await page.locator("[data-widget]:visible").evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset.widget));
  await page.locator(`[data-widget="${first}"]`).evaluate(node => node.scrollIntoView({ block: "start" }));
  await page.evaluate(() => scrollBy(0, -120));
  const start = (await page.locator(`[data-widget="${first}"]`).boundingBox())!;
  const end = (await page.locator(`[data-widget="${second}"]`).boundingBox())!;
  await touch("touchStart", start.x + 40, start.y + 30);
  // eslint-disable-next-line no-restricted-syntax -- the long-press delay is the behaviour under test
  await page.waitForTimeout(400);
  for (let step = 1; step <= 10; step++) await touch("touchMove", start.x + 40, start.y + 30 + (end.y + end.height - 20 - start.y - 30) * step / 10);
  const moved = saved(page);
  await touch("touchEnd");
  await moved;
  expect((await order(page)).indexOf(first)).toBeGreaterThan(0);

  const after = await order(page);
  await page.locator("[data-widget]:visible").first().evaluate(node => node.scrollIntoView({ block: "start" }));
  await page.evaluate(() => scrollBy(0, -120));
  const from = (await page.locator("[data-widget]:visible").first().boundingBox())!;
  const top = await page.evaluate(() => scrollY);
  await touch("touchStart", from.x + 40, from.y + 30);
  for (let step = 1; step <= 6; step++) await touch("touchMove", from.x + 40, from.y + 30 - step * 20);
  await touch("touchEnd");
  await expect.poll(() => page.evaluate(() => scrollY)).not.toBe(top);
  expect(await order(page)).toEqual(after);

  await page.reload({ waitUntil: "networkidle" });
  await expect(page.locator("[data-widget]:visible").first()).toBeVisible({ timeout: 30_000 });
  expect((await order(page)).indexOf(first)).toBeGreaterThan(0);
  await context.close();
});
