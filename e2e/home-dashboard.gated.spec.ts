import { test, expect, type Locator, type Page, type Request } from "@playwright/test";
import postgres from "postgres";
import { randomUUID } from "node:crypto";
import { compileCard } from "../lib/cards/sandbox";
import { e2eStorageStatePath, ensureAccount, gatedSkipReason, hasSupabaseEnv } from "./fixtures";

const state = e2eStorageStatePath();
if (state) test.use({ storageState: state });
test.skip(!hasSupabaseEnv() || !state || !process.env.SUPABASE_DB_URL || !process.env.E2E_USER_EMAIL, gatedSkipReason());
test.setTimeout(120_000);

const order = (page: Page) => page.locator("[data-widget]").evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset.widget));
const open = async (page: Page) => {
  await page.goto("/", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Customize", exact: true }).click();
};
test.beforeEach(async () => {
  const db = postgres(process.env.SUPABASE_DB_URL!, { max: 1, onnotice: () => {} });
  try {
    const [{ id: workspace }] = await db`select w.id from public.workspaces w join auth.users u on u.id = w.owner_id where u.email = ${process.env.E2E_USER_EMAIL!}`;
    await db`delete from public.dashboard_layouts where workspace_id = ${workspace}`;
    await ensureAccount(db, workspace);
    for (let index = 1; index <= 8; index++) await db`insert into public.goals(workspace_id,name,target_minor,currency_code,priority) select ${workspace},${`Layout goal ${index}`},100000,'EUR',${index}
      where not exists (select 1 from public.goals where workspace_id=${workspace} and name=${`Layout goal ${index}`})`;
  } finally { await db.end(); }
});
const hide = async (widget: Locator, name: string) => {
  await widget.getByRole("button", { name: `Options for ${name}` }).click();
  await widget.getByRole("menuitem", { name: "Hide" }).click();
};
const saved = (page: Page) => page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === "/");

test("Home widgets are moved, resized, hidden and added back in place, and stay that way", async ({ page }) => {
  await open(page);
  await expect(page.getByRole("link", { name: "Edit layout" })).toHaveCount(0);
  await expect(page.locator("[data-widget]:visible").first()).toBeVisible({ timeout: 30_000 });
  if (!(await order(page)).includes("goals")) {
    await page.getByRole("button", { name: "Add widget" }).click();
    const added = saved(page);
    await page.getByRole("list", { name: "Hidden widgets" }).getByRole("button", { name: "Goals", exact: true }).click();
    await added;
  }
  const goals = page.locator('[data-widget="goals"]');
  await expect(goals.getByRole("heading", { name: "Goals" })).toBeVisible({ timeout: 30_000 });

  if ((await order(page)).indexOf("goals") === 0) {
    await goals.getByRole("button", { name: "Move Goals" }).focus();
    const forward = saved(page);
    await page.keyboard.press("ArrowRight");
    await forward;
  }
  const before = await order(page);
  const at = before.indexOf("goals");
  await goals.getByRole("button", { name: "Move Goals" }).focus();
  const moved = saved(page);
  await page.keyboard.press("ArrowLeft");
  await moved;
  await expect(goals.getByRole("button", { name: "Move Goals" })).toBeFocused();
  const after = await order(page);
  expect(after.indexOf("goals")).toBe(at - 1);

  const resize = goals.getByRole("button", { name: /^Resize Goals/ });
  const rows = () => goals.locator("li:visible").count();
  const box = (await goals.boundingBox())!;
  const shown = await rows();
  const fetched: string[] = [];
  const watch = (request: Request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith("/api/cards/") || (pathname === "/" && request.method() === "GET")) fetched.push(request.url());
  };
  page.on("request", watch);
  await resize.focus();
  const taller = saved(page);
  await page.keyboard.press("ArrowDown");
  await taller;
  await expect.poll(rows).toBeGreaterThan(shown);
  const narrow = await resize.getAttribute("aria-label");
  const wider = saved(page);
  await page.keyboard.press("ArrowRight");
  await wider;
  page.off("request", watch);
  expect(fetched).toEqual([]);
  const grown = (await goals.boundingBox())!;
  expect(grown.width).toBeGreaterThan(box.width);
  expect(grown.height).toBeGreaterThan(box.height);

  const undone = saved(page);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await undone;
  await expect(resize).toHaveAttribute("aria-label", narrow!);
  const changed = (await goals.boundingBox())!.height;

  await page.reload({ waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Customize", exact: true }).click();
  await expect(goals).toBeVisible({ timeout: 30_000 });
  expect(await order(page)).toEqual(after);
  await expect(resize).toHaveAttribute("aria-label", narrow!);
  expect((await goals.boundingBox())!.height).toBeCloseTo(changed, 0);

  await goals.hover();
  const hiding = saved(page);
  await hide(goals, "Goals");
  await expect(goals).toHaveCount(0);
  await hiding;
  const undoHide = saved(page);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(goals).toBeVisible();
  await undoHide;
  await goals.hover();
  const hideAgain = saved(page);
  await hide(goals, "Goals");
  await hideAgain;
  await page.getByRole("button", { name: "Add widget", exact: true }).click();
  const other = page.getByRole("list", { name: "Hidden widgets" }).getByRole("button").filter({ hasNotText: /^Goals$/ }).first();
  if (await other.count()) {
    const otherKey = async () => (await order(page)).find(key => key !== "goals" && !before.includes(key ?? ""));
    const addedOther = saved(page);
    await other.click();
    await addedOther;
    const added = await otherKey();
    expect(added).toBeTruthy();
    const undone = saved(page);
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await undone;
    await expect(page.locator(`[data-widget="${added}"]`)).toHaveCount(0);
    await expect(goals).toHaveCount(0);
    await page.getByRole("button", { name: "Add widget", exact: true }).click();
  }
  const goalsBack = saved(page);
  await page.getByRole("list", { name: "Hidden widgets" }).getByRole("button", { name: "Goals", exact: true }).click();
  await goalsBack;
  await expect(goals.getByRole("heading", { name: "Goals", exact: true })).toBeVisible({ timeout: 30_000 });

  await goals.hover();
  const hidden = saved(page);
  await hide(goals, "Goals");
  await hidden;
  await page.reload({ waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Customize", exact: true }).click();
  await expect(page.locator("[data-widget]:visible").first()).toBeVisible({ timeout: 30_000 });
  await expect(goals).toHaveCount(0);
  await page.getByRole("button", { name: "Add widget" }).click();
  await page.getByRole("list", { name: "Hidden widgets" }).getByRole("button", { name: "Goals", exact: true }).click();
  await expect(goals.getByRole("heading", { name: "Goals" })).toBeVisible({ timeout: 30_000 });

  const beforeReset = await order(page);
  await page.getByRole("button", { name: "Home options" }).click();
  const reset = saved(page);
  await page.getByRole("menuitem", { name: "Reset Home layout" }).click();
  await reset;
  await expect(goals).toHaveCount(0);
  const restored = saved(page);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await restored;
  await expect(goals.getByRole("heading", { name: "Goals" })).toBeVisible({ timeout: 30_000 });
  expect(await order(page)).toEqual(beforeReset);
});

const PARTS_CARD = `export default function Card() {
  return <>
    <Kit.Part id="total" label="Total" priority="always"><Kit.Stat label="Spent" minor="123400" currency="EUR" /></Kit.Part>
    <Kit.Part id="trend" label="Trend" grow min={90}><Kit.Chart type="line" labels={["Jan", "Feb", "Mar"]} series={[{ name: "Spent", values: [1, 3, 2] }]} /></Kit.Part>
    <Kit.Part id="note" label="Note" priority="large"><p style={{ margin: 0 }}>Only on large cards</p></Kit.Part>
  </>;
}`;

test("an AI card's parts are hidden, pinned and redrawn by the owner on Home without asking the server, kept while it is hidden, and Reset brings it back as built", async ({ page }) => {
  const title = `Parts QA ${randomUUID().slice(0, 8)}`;
  const db = postgres(process.env.SUPABASE_DB_URL!, { max: 1, onnotice: () => {} });
  const [{ id: workspace }] = await db`select w.id from public.workspaces w join auth.users u on u.id = w.owner_id where u.email = ${process.env.E2E_USER_EMAIL!}`;
  const [{ id: artifact }] = await db`insert into public.artifacts (workspace_id, title) values (${workspace}, ${title}) returning id`;
  try {
    const [{ id: cardId }] = await db`insert into public.artifact_cards (workspace_id, artifact_id, title) values (${workspace}, ${artifact}, ${title}) returning id`;
    await db`insert into public.artifact_card_versions (workspace_id, card_id, version, title, kind, source, compiled, prompt, suggested_w, suggested_h)
      values (${workspace}, ${cardId}, 1, ${title}, 'code', ${PARTS_CARD}, ${compileCard(PARTS_CARD)}, 'Spending with a trend', 4, 5)`;
    await db`update public.artifact_cards set published_version = 1 where id = ${cardId}`;
    await db`insert into public.dashboard_layouts (workspace_id, items, cells) values (${workspace}, ${["overview", `card:${cardId}`]}, ${db.json({ [`card:${cardId}`]: { w: 4, h: 5 } })})`;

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
    await hide(page.locator(`[data-widget="card:${cardId}"]`), title);
    await saving;
    await expect(card).toHaveCount(0);
    await page.reload({ waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Add widget", exact: true }).click();
    saving = saved(page);
    await page.getByRole("list", { name: "Hidden widgets" }).getByRole("button", { name: title, exact: true }).click();
    await saving;
    await expect(part("note")).toHaveText("Only on large cards", { timeout: 30_000 });
    await expect(part("trend").locator("svg rect")).toHaveCount(3);

    saving = saved(page);
    await hide(page.locator(`[data-widget="card:${cardId}"]`), title);
    await saving;
    await page.getByRole("button", { name: "Home options" }).click();
    saving = saved(page);
    await page.getByRole("menuitem", { name: "Reset Home layout" }).click();
    await saving;
    await expect(part("trend")).toBeVisible({ timeout: 30_000 });
    await expect(page.locator(`[data-widget="card:${cardId}"]`)).toHaveAttribute("data-cells", "4×5");
    await expect(part("note")).toHaveCount(0);
    await expect(part("trend").locator("svg polyline")).toHaveCount(1);
  } finally {
    await db`delete from public.artifacts where id = ${artifact}`;
    await db.end();
  }
});

test("a long press drags a widget on a phone, and a swipe still scrolls", async ({ browser }) => {
  const context = await browser.newContext({ storageState: state!, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await open(page);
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
  await page.getByRole("button", { name: "Customize", exact: true }).click();
  await expect(page.locator("[data-widget]:visible").first()).toBeVisible({ timeout: 30_000 });
  expect((await order(page)).indexOf(first)).toBeGreaterThan(0);
  await context.close();
});
