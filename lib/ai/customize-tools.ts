import { tool } from "ai";
import { z } from "zod";
import type { requireWorkspace } from "@/lib/auth";
import type { ScalableArtifactAccess } from "@/lib/ai/artifact-data";
import type { Session } from "@/lib/ai/artifact-preview";
import { CSS_PARTS, CSS_PROPERTIES } from "@/lib/customize/css";
import { cardSection, CHART_STYLES, COLOR_ROLES, CORNERS, DENSITIES, FONTS, NUMBER_SIZES, PAGE_ICON_NAMES, PLACES, TEXT_SIZES, type Customization } from "@/lib/customize/document";
import { pagePlaces, resolveNav, resolvePage, sectionOption } from "@/lib/customize/layout";
import type { Change } from "@/lib/customize/patch";
import { PRESETS } from "@/lib/customize/presets";
import { READY_CARDS, type ReadyCardId } from "@/lib/customize/ready-cards";
import { pageIds, pageInfo, pageOfPath, sectionInfo } from "@/lib/customize/registry";
import { changesSchema, looseChangesSchema } from "@/lib/customize/schema";
import { cardNames, changeStored, listVersions, readStored, restoreVersion, undoStored } from "@/lib/customize/store";
import { NAVIGATION } from "@/lib/navigation";

type Context = Awaited<ReturnType<typeof requireWorkspace>>;
export type CustomizeRun = { context: () => Promise<Context>; page: string | null; pointed: string | null; build?: { requestId: string | null; model?: string; signal: AbortSignal; ensureActive: () => Promise<void>; scalable: ScalableArtifactAccess; ownerWords: string[]; session: Session } };

const asked = z.string().trim().min(1).max(60);
export const customizeReadInput = z.object({ topic: z.enum(["layout", "look", "cards", "history"]), page: asked.optional().describe("A page id; leave out for the page the owner is on") }).strict();
const cardInput = z.object({
  page: asked.optional(), place: z.enum(PLACES).optional(), before: asked.optional(), after: asked.optional(), rows: z.number().int().min(3).max(12).optional(),
  title: z.string().trim().min(1).max(80), queries: z.array(z.record(z.string(), z.unknown())).min(1).max(8), params: z.array(z.record(z.string(), z.unknown())).max(6).optional(),
  preset: z.string().max(40).optional(), config: z.record(z.string(), z.unknown()).optional(), brief: z.string().trim().min(1).max(4000).optional(),
}).strict();
export const customizeChangeInput = z.object({
  changes: looseChangesSchema.optional().describe("Applied together, in order. page may be left out for the page the owner is on."),
  build_cards: z.array(cardInput).min(1).max(4).optional().describe("Make new cards with live data and put them on a page, which may be one added in the same call. Read topic cards first."),
  undo: z.literal(true).optional().describe("Take back the latest change"),
  restore: z.number().int().min(0).optional().describe("Go back to a version from topic history; 0 is the standard app"),
}).strict();

const GUIDE = {
  layout: `place puts a section or card (section "card:<id>") on a page: place is wide, left or right (neighbouring left and right sections share a row of two columns), before/after name another section there, rows is a card's height (3 to 12, about 68 px each). hide and show, options, split (even, left or right column wider). Sections marked keep can move but not hide. nav changes the sidebar and the page tabs, listed with their tabs under menu: order (sidebar), hide (gone from both, still under More and in search), show (brings back a hidden one, otherwise pins a tab to the sidebar), unpin, rename (a tab, a sidebar item or a page heading), start (the page Moneo opens on). add_page makes a page of the owner's own; its id is own:<slug of the title>, usable in the same call. Icons: ${PAGE_ICON_NAMES.join(", ")}.`,
  look: `Prefer a preset or canvas + accent: from those two every light and dark shade is derived and kept readable. light and dark set one theme only. colors overrides single roles (${COLOR_ROLES.join(", ")}). categories maps a category's name to a color (its hue is used). fonts: ${FONTS.join(", ")}; corners: ${CORNERS.join(", ")}; density: ${DENSITIES.join(", ")}; text (everything on the page): ${TEXT_SIZES.join(", ")}; numbers (only the big figures): ${NUMBER_SIZES.join(", ")}; charts: ${CHART_STYLES.join(", ")}; appearance: light, dark, system. null clears a field. css is the last resort for what no field covers, and replaces the css already there: rules like [data-part="card"] { border-width: 2px }, optionally after [data-theme="dark"] or [data-page="spending"], or on [data-part="section"][data-section="pace"].`,
  history: "restore takes one of these versions. undo twice in a row brings the change back, so use restore to go further back.",
};

async function read(run: CustomizeRun, input: z.infer<typeof customizeReadInput>) {
  const { supabase, workspace } = await run.context(), { document, version, problems } = await readStored(supabase), page = input.page ?? run.page;
  const here = { ownerIsOn: run.page ?? "a page that cannot be arranged", ...run.pointed && { ownerPointsAt: run.pointed }, version, ...problems.length && { problems } };
  if (input.topic === "look") {
    const { data, error } = await supabase.from("categories").select("name").eq("workspace_id", workspace.id).order("name").limit(100);
    if (error) throw error;
    return { ...here, look: document.look, presets: Object.fromEntries(Object.entries(PRESETS).map(([id, preset]) => [id, preset.about])), categories: data.map(row => row.name), guide: GUIDE.look, cssParts: CSS_PARTS, cssProperties: CSS_PROPERTIES };
  }
  if (input.topic === "history") return { ...here, versions: (await listVersions(supabase)).slice(0, 25), guide: GUIDE.history };
  if (input.topic === "cards") {
    const [cards, { queryHelp }, { PRESETS: SHAPES }] = await Promise.all([supabase.from("artifact_cards").select("id, title, artifacts!inner(deleted_at)").eq("workspace_id", workspace.id).is("deleted_at", null).is("artifacts.deleted_at", null).order("updated_at", { ascending: false }).limit(60), import("@/lib/ai/artifact-agent"), import("@/lib/cards/presets")]);
    if (cards.error) throw cards.error;
    return { ...here, cards: cards.data.map(card => ({ section: cardSection(card.id), title: card.title })),
      guide: `To show an existing card, place its section on a page. To make some, build_cards: use preset + config when a shape fits (seconds), otherwise brief (a designer writes it; minutes). Take field paths from what your finance tools returned.\nPresets (config fields; ? is optional):\n${Object.entries(SHAPES).map(([name, shape]) => `- ${name}: ${shape.description} config: ${Object.entries(shape.config.shape).map(([key, field]) => `${key}${(field as z.ZodType).safeParse(undefined).success ? "?" : ""}`).join(", ")}`).join("\n")}\nPaths start with the query's name (bills.schedules); row fields are plain names (name, amount).\n${queryHelp(run.build?.scalable ?? null)}` };
  }
  const names = await cardNames(supabase, page ? resolvePage(page, document).map(section => section.id) : []);
  return { ...here, ...page && { page, places: pagePlaces(page), split: document.pages[page]?.split ?? "even", sections: resolvePage(page, document).map(({ id, place, rows, hidden }) => {
    const info = sectionInfo(page, id);
    return { id, label: info?.label ?? names.get(id) ?? "Card", place, ...rows && { rows }, ...hidden && { hidden }, ...info?.keep && { keep: true }, ...info?.options && { options: Object.fromEntries(Object.entries(info.options).map(([key, option]) => [key, { now: sectionOption(page, id, key, document), choices: option.choices.map(([choice]) => choice) }])) } };
  }) }, pages: [...pageIds.map(id => ({ id, label: pageInfo(id)?.label })), ...document.own.map(own => ({ id: `own:${own.id}`, label: own.title }))], menu: menuOf(document), startsOn: document.nav.start ?? "today", guide: GUIDE.layout };
}

function menuOf(document: Customization) {
  const named = ({ id, label }: { id: string; label: string }) => ({ id, label: document.nav.labels?.[id] ?? label, ...document.nav.hidden?.includes(id) && { hidden: true } });
  return resolveNav(document).map(row => { const group = NAVIGATION.find(item => item.id === row.id); return { id: row.id, label: row.label, ...row.hidden && { hidden: true }, ...row.kind === "pinned" && { pinned: !row.hidden }, ...group && "tabs" in group && { tabs: group.tabs.map(named) } }; });
}

const refused = (errors: string[]) => ({ changed: false, errors });

export async function buildCard(run: Pick<CustomizeRun, "build">, context: Context, input: z.input<typeof cardInput>): Promise<{ section: string; discard: () => Promise<unknown> } | { errors: string[] }> {
  if (!run.build) return { errors: ["Cards can only be built in Moneo's own chat"] };
  const { supabase, workspace } = context, { artifactTools } = await import("@/lib/ai/artifact-agent");
  const wish = run.build.ownerWords[0]?.slice(0, 4000) || input.title;
  const artifact = await supabase.from("artifacts").insert({ workspace_id: workspace.id, title: input.title, first_prompt: wish, first_prompt_claimed_at: new Date().toISOString() }).select("id").single();
  if (artifact.error) throw artifact.error;
  const artifactId = artifact.data.id, discard = async () => supabase.from("artifacts").update({ deleted_at: new Date().toISOString() }).eq("workspace_id", workspace.id).eq("id", artifactId);
  try {
    const conversation = await supabase.from("conversations").insert({ workspace_id: workspace.id, title: input.title, artifact_id: artifactId });
    if (conversation.error) throw conversation.error;
    const tools = artifactTools({ ...run.build, context, artifactId, branch: new Set(run.build.requestId ? [run.build.requestId] : []) });
    const chosen = input.preset ? tools.card_preset : tools.write_card;
    const { title, queries, params = [], preset, config = {}, brief } = input;
    const parsed = await z.safeParseAsync(chosen.inputSchema as z.ZodType, preset ? { title, queries, params, preset, config } : { title, queries, params, brief: brief ?? title });
    if (!parsed.success) { await discard(); return { errors: parsed.error.issues.slice(0, 8).map(issue => `${issue.path.join(".")}: ${issue.message}`) }; }
    const execute = chosen.execute as (input: unknown, options: unknown) => Promise<{ saved: boolean; cardId?: string; errors?: string[] }>;
    const built = await execute(parsed.data, { toolCallId: run.build.requestId ?? artifactId, messages: [] });
    if (built.saved && built.cardId) return { section: cardSection(built.cardId), discard };
    await discard();
    return { errors: built.errors ?? ["The card could not be built"] };
  } catch (cause) { await discard(); throw cause; }
}

export function buildReadyCard(context: Context, id: ReadyCardId) {
  const card = READY_CARDS[id], { title, preset } = card;
  return buildCard({ build: { requestId: null, signal: AbortSignal.timeout(30_000), ensureActive: async () => undefined, scalable: null, ownerWords: [title], session: [] } }, context,
    { title, preset, queries: [...card.queries], params: "params" in card ? [...card.params] : [], config: { ...card.config } });
}

async function change(run: CustomizeRun, input: z.infer<typeof customizeChangeInput>) {
  const context = await run.context(), { supabase } = context;
  const done = (summary: string, extra: object = {}) => ({ changed: true, summary, ...extra, note: "It already shows in the app, with an Undo button. Say in one short sentence what changed." });
  if ([input.undo, input.restore !== undefined, input.changes?.length || input.build_cards].filter(Boolean).length !== 1) return refused(["Give either changes and build_cards, or undo, or restore"]);
  if (input.undo) return await undoStored(supabase, "ai") ? done("Took back the latest change") : refused(["There is nothing to undo"]);
  if (input.restore !== undefined) { await restoreVersion(supabase, input.restore, "ai"); return done(input.restore ? `Went back to version ${input.restore}` : "Went back to the standard app"); }
  const page = run.page ?? undefined, filled = z.array(z.unknown()).parse(input.changes ?? []).map(item => { const given = item as { op: string; page?: string; what?: string }; return "page" in given || !page || ["preset", "look", "nav", "add_page"].includes(given.op) || (given.op === "reset" && given.what !== "page") ? given : { ...given, page }; });
  const changes: Change[] = [];
  if (filled.length) {
    const parsed = changesSchema.safeParse(filled);
    if (!parsed.success) return refused(parsed.error.issues.slice(0, 8).map(issue => `changes.${issue.path.join(".")}: ${issue.message}`));
    changes.push(...parsed.data);
  }
  const cards = input.build_cards ?? [];
  if (cards.length) {
    const spots = cards.map(card => ({ op: "place" as const, page: card.page ?? page ?? "", place: card.place ?? "wide" as const, before: card.before, after: card.after, rows: card.rows }));
    if (spots.some(spot => !spot.page)) return refused(["Name the page the cards go on"]);
    const { applyChanges } = await import("@/lib/customize/patch");
    const trial = applyChanges((await readStored(supabase)).document, [...changes, ...spots.map(spot => ({ ...spot, section: `card:${crypto.randomUUID()}` }))]);
    if (trial.errors.length) return refused(trial.errors);
    const made: { section: string; discard: () => Promise<unknown> }[] = [];
    for (const [at, card] of cards.entries()) {
      const built = await buildCard(run, context, card).catch(async (cause: unknown) => { for (const card of made) await card.discard(); throw cause; });
      if ("errors" in built) { for (const card of made) await card.discard(); return refused(built.errors.map(error => `build_cards.${at}: ${error}`)); }
      made.push(built);
      const spot = spots[at];
      if (spot) changes.push({ ...spot, section: built.section });
    }
  }
  const saved = await changeStored(supabase, changes, "ai");
  if (saved.errors.length) return refused(saved.errors);
  return done(saved.summary, saved.notes.length ? { adjusted: saved.notes } : {});
}

export function customizeTools(run: CustomizeRun) {
  return {
    customize_read: tool({ description: "How Moneo itself looks and is arranged for this owner, and what can be changed: layout (a page's sections, sidebar, own pages), look (colors, fonts, spacing), cards (cards that can go on a page and how to make one), history. Read the topic before changing it.", inputSchema: customizeReadInput, execute: input => read(run, input) }),
    customize_change: tool({ description: "Change how Moneo looks or is arranged, when the owner asks: theme, colors, fonts, density, category colors, the sidebar, a page's sections and their options, a new page, a card on any page (\"show my subscriptions as a small card here\"). It applies at once and can be undone; it never touches financial data.", inputSchema: customizeChangeInput, execute: input => change(run, input) }),
  };
}

export function customizeWhere(context: Record<string, unknown> | undefined): { page: string | null; pointed: string | null } {
  const about = z.object({ kind: z.literal("section"), id: z.string().max(120) }).safeParse(context?.about), path = z.string().safeParse(context?.path);
  return { page: path.success ? pageOfPath(path.data) : null, pointed: about.success ? about.data.id : null };
}
