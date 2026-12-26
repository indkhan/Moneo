import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import type { Db } from "@/lib/database";
import { logError } from "@/lib/log";
import { ownerDb } from "@/lib/service-db";
import { currentUserId } from "@/lib/service-db";
import { cardOfSection, cardSection, STOCK, STOCK_STATE, type Customization, type CustomizeState, LIMITS, ownPageId, ownPageOf, type Look, type OptionValue, type OwnPage, type PageIcon, type PageLayout, type Place, type Shade, type Split, pagePlaces, placeSection, resolveNav, resolvePage, type Spot, pageIds, pageInfo, sectionInfo, APPEARANCES, CHART_STYLES, COLOR_ROLES, CORNERS, DENSITIES, FONTS, NUMBER_SIZES, PAGE_ICON_NAMES, PLACES, SPLITS, TEXT_SIZES } from "./layout";
import { compileLook, sanitizeCss, PRESET_IDS, PRESETS, withPreset, HEX } from "./look";
import { isTab, namedEntry, navEntry } from "@/lib/navigation";
import { z } from "zod";

export const SAFE_COOKIE = "moneo-safe-view";
export type ChangeSource = "owner" | "ai";
export type Version = { version: number; summary: string; source: string; name: string | null; at: string };
const stateOf = (document: Customization, version: number, problems: string[] = []): CustomizeState => ({ document, css: compileLook(document.look).css, version, safe: false, problems });
export async function readStored(db: Db): Promise<CustomizeState> {
  const { data, error } = await db.from("customizations").select("document, version").limit(1).maybeSingle();
  if (error) throw error;
  if (!data) return STOCK_STATE;
  const { document, problems } = readDocument(data.document);
  return stateOf(document, data.version, problems);
}
export const loadCustomization = cache(async (): Promise<CustomizeState> => {
  if ((await cookies()).has(SAFE_COOKIE)) return { ...STOCK_STATE, safe: true };
  const owner = await currentUserId();
  if (!owner) return STOCK_STATE;
  try { return await readStored(ownerDb(owner)); }
  catch (cause) { logError("server", "customization_unavailable", "customization unavailable; showing the standard app", cause); return STOCK_STATE; }
});
export async function cardNames(db: Db, sections: readonly string[]) {
  const ids = [...new Set(sections.flatMap(section => cardOfSection(section.toLowerCase()) ?? []))];
  if (!ids.length) return new Map<string, string>();
  const { data, error } = await db.from("artifact_cards").select("id, title, artifacts!inner(deleted_at)").in("id", ids).is("deleted_at", null).is("artifacts.deleted_at", null);
  if (error) throw error;
  return new Map(data.map(card => [cardSection(card.id), card.title]));
}
export type Saved = { state: CustomizeState; summary: string; notes: string[]; errors: string[] };
async function write(db: Db, current: CustomizeState, patched: Pick<Patched, "document" | "summary">, source: ChangeSource): Promise<CustomizeState | null> {
  const document = customizationSchema.parse(patched.document);
  const { data, error } = await db.rpc("save_customization", { p_expected_version: current.version, p_document: document, p_summary: patched.summary, p_source: source });
  if (error?.code === "PT409") return null;
  if (error) throw new Error("The change could not be saved; try again");
  return stateOf(document, data);
}
const ATTEMPTS = 3;
export async function changeStored(db: Db, changes: readonly Change[], source: ChangeSource): Promise<Saved> {
  const cards = await cardNames(db, changes.flatMap(change => "section" in change ? [change.section] : []));
  const missing = changes.find(change => change.op === "place" && cardOfSection(change.section.toLowerCase()) && !cards.has(change.section.toLowerCase()));
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const current = await readStored(db);
    if (missing) return { state: current, summary: "", notes: [], errors: ["That card does not exist any more"] };
    const patched = applyChanges(current.document, changes, section => cards.get(section));
    if (patched.errors.length) return { state: current, ...patched };
    if (JSON.stringify(patched.document) === JSON.stringify(current.document) && !current.problems.length) return { state: current, summary: "Nothing changed", notes: patched.notes, errors: [] };
    const state = await write(db, current, patched, source);
    if (state) return { state, summary: patched.summary, notes: patched.notes, errors: [] };
  }
  throw new Error("The app is being customized somewhere else; try again");
}
export async function replaceStored(db: Db, document: Customization, summary: string, source: ChangeSource): Promise<CustomizeState> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const state = await write(db, await readStored(db), { document, summary }, source);
    if (state) return state;
  }
  throw new Error("The app is being customized somewhere else; try again");
}
export async function listVersions(db: Db): Promise<Version[]> {
  const { data, error } = await db.from("customization_versions").select("version, summary, source, name, created_at").order("version", { ascending: false }).limit(60);
  if (error) throw error;
  return data.map(({ created_at, ...version }) => ({ ...version, at: created_at }));
}
export async function latestSummary(db: Db) {
  const { data, error } = await db.from("customization_versions").select("summary").order("version", { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  return data?.summary ?? "";
}
export async function restoreVersion(db: Db, version: number, source: ChangeSource): Promise<CustomizeState> {
  if (version === 0) return replaceStored(db, STOCK, "Went back to the standard app", source);
  const { data, error } = await db.from("customization_versions").select("document, name, summary").eq("version", version).limit(1).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("That version is gone");
  return replaceStored(db, readDocument(data.document).document, `Went back to ${data.name ?? `“${data.summary}”`}`.slice(0, 300), source);
}
export async function undoStored(db: Db, source: ChangeSource): Promise<CustomizeState | null> {
  const { data, error } = await db.from("customization_versions").select("version, summary, document").order("version", { ascending: false }).limit(2);
  if (error) throw error;
  const [latest, before] = data;
  if (!latest) return null;
  return replaceStored(db, before ? readDocument(before.document).document : STOCK, `Undid: ${latest.summary}`.slice(0, 300), source);
}

export { compileLook } from "./look";

type Clearable<Fields> = { [Key in keyof Fields]?: Fields[Key] | null };
export type LookChange = Omit<Clearable<Look>, "light" | "dark" | "colors" | "categories" | "preset"> & { colors?: Clearable<NonNullable<Shade["colors"]>> | null; categories?: Record<string, string | null> | null; light?: ShadeChange | null; dark?: ShadeChange | null };
type ShadeChange = Omit<Clearable<Shade>, "colors"> & { colors?: Clearable<NonNullable<Shade["colors"]>> | null };
export type Change =
  | { op: "preset"; preset: string }
  | { op: "look"; set: LookChange }
  | { op: "nav"; order?: string[]; hide?: string[]; show?: string[]; unpin?: string[]; rename?: Record<string, string | null>; start?: string | null }
  | { op: "place"; page: string; section: string; place?: Place; before?: string; after?: string; rows?: number }
  | { op: "hide"; page: string; section: string }
  | { op: "show"; page: string; section: string }
  | { op: "options"; page: string; section: string; set: Record<string, OptionValue | null> }
  | { op: "split"; page: string; split: Split }
  | { op: "add_page"; title: string; icon?: PageIcon }
  | { op: "edit_page"; page: string; title?: string; icon?: PageIcon }
  | { op: "remove_page"; page: string }
  | { op: "reset"; what: "all" | "look" | "sidebar" | "page"; page?: string };
export type Patched = { document: Customization; summary: string; notes: string[]; errors: string[] };
type Names = (section: string) => string | undefined;
class Refused extends Error {}
const refuse = (text: string): never => { throw new Refused(text); };
function merged<Fields extends object>(current: Fields | undefined, change: object | null | undefined): Fields | undefined {
  if (change === null) return undefined;
  if (!change) return current;
  const next = Object.fromEntries(Object.entries({ ...current, ...change }).filter(([, value]) => value !== null && value !== undefined && value !== ""));
  return Object.keys(next).length ? next as Fields : undefined;
}
const shadeWith = (current: Shade | undefined, change: ShadeChange | null | undefined): Shade | undefined => {
  if (!change) return change === null ? undefined : current;
  const { colors, ...rest } = change;
  return merged<Shade>({ ...merged<Shade>(current, rest), colors: merged(current?.colors, colors) }, {});
};
const tidy = <Fields extends object>(value: Fields): Fields => Object.fromEntries(Object.entries(value).filter(([, field]) => field !== undefined)) as Fields;
function changeLook(look: Look, set: LookChange): Look {
  const { colors, categories, light, dark, ...rest } = set;
  if (rest.css) { const { errors } = sanitizeCss(rest.css); if (errors.length) refuse(errors.slice(0, 5).join("; ")); }
  const next = tidy({ ...merged<Look>(look, rest), colors: merged(look.colors, colors), light: shadeWith(look.light, light), dark: shadeWith(look.dark, dark), categories: merged(look.categories, categories) });
  const { canvas, accent } = rest;
  for (const [key, value] of [["canvas", canvas], ["accent", accent]] as const) if (value !== undefined)
    for (const theme of ["light", "dark"] as const) if (!set[theme]?.[key] && next[theme]?.[key]) next[theme] = merged<Shade>(next[theme], { [key]: null });
  return tidy(next);
}
const pageLabel = (document: Customization, page: string) => pageInfo(page)?.label ?? document.own.find(item => item.id === ownPageOf(page))?.title;
function checkedPage(document: Customization, page: string) {
  return pageLabel(document, page) ?? refuse(`There is no page "${page}" to arrange. Pages: ${[...pageIds, ...document.own.map(item => ownPageId(item.id))].join(", ")}`);
}
function withPage(document: Customization, page: string, change: (layout: PageLayout) => PageLayout): Customization {
  const next = tidy(change(document.pages[page] ?? {}));
  const rest = lacking(document.pages, page);
  return { ...document, pages: Object.keys(next).length ? { ...rest, [page]: next } : rest };
}
const entries = (sections: ReturnType<typeof resolvePage>) => sections.map(({ id, place, rows }) => ({ id, place, ...rows && { rows } }));
const lacking = <Value>(record: Record<string, Value>, key: string): Record<string, Value> => Object.fromEntries(Object.entries(record).filter(([name]) => name !== key));
const slug = (title: string) => title.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "page";
function lookSummary(set: LookChange) {
  const names: Record<string, string> = { appearance: "light or dark", canvas: "background", accent: "accent", colors: "colors", light: "light colors", dark: "dark colors", categories: "category colors", font: "font", corners: "corners", density: "spacing", text: "text size", numbers: "size of the numbers", charts: "charts", css: "details" };
  return `Changed the ${Object.keys(set).map(key => names[key] ?? key).join(", ")}`;
}
function applyOne(document: Customization, change: Change, names: Names): [Customization, string] {
  const section = (page: string, id: string) => sectionInfo(page, id)?.label ?? names(id) ?? (cardOfSection(id) ? "card" : id);
  const existing = (page: string, id: string) => {
    checkedPage(document, page);
    return resolvePage(page, document).find(item => item.id === id) ?? refuse(`"${id}" is not on ${page}. Sections: ${resolvePage(page, document).map(item => item.id).join(", ") || "none"}`);
  };
  switch (change.op) {
    case "preset": {
      const preset = PRESETS[change.preset] ?? refuse(`There is no look "${change.preset}". Looks: ${PRESET_IDS.join(", ")}`);
      return [{ ...document, look: withPreset(document.look, change.preset) }, `Switched to ${preset.name}`];
    }
    case "look": return [{ ...document, look: changeLook(document.look, change.set) }, lookSummary(change.set)];
    case "nav": {
      const wasHidden = new Set(document.nav.hidden ?? []), pinning = (change.show ?? []).filter(id => isTab(id) && !wasHidden.has(id)), listed = (document.nav.order ?? []).filter(id => !change.unpin?.includes(id));
      const rows = resolveNav({ ...document, nav: { ...document.nav, order: [...listed, ...pinning] } }), ids = rows.map(row => row.id).filter(id => !isTab(id) || listed.includes(id) || pinning.includes(id));
      const label = (id: string) => rows.find(row => row.id === id)?.label ?? document.nav.labels?.[id] ?? namedEntry(id)?.label ?? id;
      const wanted = [...change.order ?? [], ...change.hide ?? [], ...change.show ?? [], ...change.unpin ?? [], ...change.start ? [change.start] : []];
      for (const id of wanted) if (!rows.some(row => row.id === id) && !navEntry(id)) refuse(`"${id}" is not a sidebar item`);
      for (const id of Object.keys(change.rename ?? {})) if (!rows.some(row => row.id === id) && !namedEntry(id)) refuse(`"${id}" is not a page`);
      const pinned = change.unpin?.find(id => !isTab(id));
      if (pinned) refuse(`${label(pinned)} is always in the sidebar or hidden; hide it instead`);
      if (change.hide?.includes("settings")) refuse("Settings always stays in the sidebar");
      const labels = { ...document.nav.labels };
      const own = [...document.own];
      for (const [id, name] of Object.entries(change.rename ?? {})) {
        const page = ownPageOf(id), at = own.findIndex(item => item.id === page), current = own[at];
        if (page && current) own[at] = { ...current, title: name ?? current.title };
        else if (name) labels[id] = name; else delete labels[id];
      }
      const hidden = new Set([...document.nav.hidden ?? [], ...change.hide ?? []].filter(id => !change.show?.includes(id)));
      const order = change.order ? [...new Set([...change.order.filter(id => !isTab(id) || ids.includes(id) || !wasHidden.has(id)), ...ids])] : ids;
      const start = change.start === undefined ? document.nav.start : change.start === null || change.start === "today" ? undefined : change.start;
      const nav = tidy({ order: change.order || pinning.length || listed.length ? order : undefined, hidden: hidden.size ? [...hidden] : undefined, labels: Object.keys(labels).length ? labels : undefined, start });
      const text = [change.hide?.length && `Hid ${change.hide.map(label).join(", ")}`, change.show?.length && `${pinning.length ? "Added" : "Brought back"} ${change.show.map(label).join(", ")}`, change.unpin?.length && `Unpinned ${change.unpin.map(label).join(", ")}`, change.rename && `Renamed ${Object.entries(change.rename).map(([id, name]) => `${label(id)}${name ? ` to ${name}` : " back"}`).join(", ")}`,
        change.start !== undefined && `Start on ${label(change.start ?? "today")}`].filter(Boolean).join(", ") || "Reordered the sidebar";
      return [{ ...document, nav, own }, text];
    }
    case "place": {
      const page = checkedPage(document, change.page), sections = resolvePage(change.page, document), id = cardOfSection(change.section) ? cardSection(cardOfSection(change.section) ?? "") : change.section;
      const now = sections.find(item => item.id === id);
      if (!now && !cardOfSection(id)) existing(change.page, id);
      if (!now && sections.length >= LIMITS.sections) refuse("That page is full");
      if (change.place && !pagePlaces(change.page).includes(change.place)) refuse(`${page} has one column, so place must be wide`);
      for (const anchor of [change.before, change.after]) if (anchor) existing(change.page, anchor);
      const spot: Spot = change, moved = placeSection(sections, id, spot), name = section(change.page, id);
      const next = withPage(document, change.page, layout => { const hidden = (layout.hidden ?? []).filter(item => item !== id); return { ...layout, sections: entries(moved), hidden: hidden.length ? hidden : undefined }; });
      return [next, now && !now.hidden ? change.rows && change.rows !== now.rows ? `Resized ${name}` : `Moved ${name} on ${page}` : `Added ${name} to ${page}`];
    }
    case "hide": {
      const page = checkedPage(document, change.page), found = existing(change.page, change.section), name = section(change.page, change.section);
      if (sectionInfo(change.page, change.section)?.keep) refuse(`${name} always stays on ${page}; it can be moved`);
      if (cardOfSection(found.id)) return [withPage(document, change.page, layout => ({ ...layout, sections: entries(resolvePage(change.page, document)).filter(item => item.id !== found.id) })), `Removed ${name} from ${page}`];
      return [withPage(document, change.page, layout => ({ ...layout, hidden: [...new Set([...layout.hidden ?? [], found.id])] })), `Hid ${name} on ${page}`];
    }
    case "show": {
      const page = checkedPage(document, change.page), found = existing(change.page, change.section);
      return [withPage(document, change.page, layout => { const hidden = (layout.hidden ?? []).filter(id => id !== found.id); return { ...layout, hidden: hidden.length ? hidden : undefined }; }), `Brought back ${section(change.page, found.id)} on ${page}`];
    }
    case "options": {
      checkedPage(document, change.page);
      existing(change.page, change.section);
      const allowed = sectionInfo(change.page, change.section)?.options ?? {};
      for (const [key, value] of Object.entries(change.set)) {
        const option = Object.hasOwn(allowed, key) ? allowed[key] : undefined;
        if (!option) { refuse(`${change.section} has no option "${key}". Options: ${Object.keys(allowed).join(", ") || "none"}`); continue; }
        const choices = option.choices.map(([choice]) => choice), given = value === null ? [] : Array.isArray(value) ? value : [value];
        if (Array.isArray(value) !== !!option.many && value !== null) refuse(`${key} takes ${option.many ? "a list" : "one value"}`);
        const wrong = given.find(item => !choices.includes(item));
        if (wrong !== undefined) refuse(`${key} cannot be "${wrong}". Choices: ${choices.join(", ")}`);
      }
      const options = document.pages[change.page]?.options ?? {}, next = merged<Record<string, OptionValue>>(options[change.section], change.set), rest = lacking(options, change.section);
      const all = next ? { ...rest, [change.section]: next } : rest;
      return [withPage(document, change.page, layout => ({ ...layout, options: Object.keys(all).length ? all : undefined })), `Changed ${section(change.page, change.section)} on ${pageLabel(document, change.page)}`];
    }
    case "split": {
      const page = checkedPage(document, change.page);
      return [withPage(document, change.page, layout => ({ ...layout, split: change.split === "even" ? undefined : change.split })), `Resized the columns on ${page}`];
    }
    case "add_page": {
      if (document.own.length >= LIMITS.own) refuse(`There is room for ${LIMITS.own} pages`);
      if (document.own.some(item => item.title.toLowerCase() === change.title.toLowerCase())) refuse(`There is already a page called ${change.title}`);
      let id = slug(change.title);
      for (let copy = 2; document.own.some(item => item.id === id); copy++) id = `${slug(change.title)}-${copy}`;
      const page: OwnPage = { id, title: change.title, icon: change.icon ?? "grid" };
      const { order } = document.nav;
      return [{ ...document, own: [...document.own, page], nav: tidy({ ...document.nav, order: order && [...order, ownPageId(id)] }) }, `Added the page ${change.title}`];
    }
    case "edit_page": {
      const id = ownPageOf(change.page), found = document.own.find(item => item.id === id) ?? refuse(`${change.page} is not one of the owner's own pages`);
      return [{ ...document, own: document.own.map(item => item.id === id ? { ...item, title: change.title ?? item.title, icon: change.icon ?? item.icon } : item) }, `Changed the page ${change.title ?? found.title}`];
    }
    case "remove_page": {
      const id = ownPageOf(change.page), found = document.own.find(item => item.id === id) ?? refuse(`${change.page} is not one of the owner's own pages`);
      const pages = lacking(document.pages, change.page), { order, hidden, start, ...nav } = document.nav, without = (list?: string[]) => list?.filter(item => item !== change.page);
      return [{ ...document, pages, own: document.own.filter(item => item.id !== id), nav: tidy({ ...nav, order: without(order), hidden: without(hidden), start: start === change.page ? undefined : start }) }, `Removed the page ${found.title}`];
    }
    case "reset": {
      if (change.what === "all") return [STOCK, "Reset everything"];
      if (change.what === "look") return [{ ...document, look: {} }, "Reset the look"];
      if (change.what === "sidebar") return [{ ...document, nav: {} }, "Reset the sidebar"];
      const page = change.page ?? refuse("Name the page to reset"), label = checkedPage(document, page);
      return [{ ...document, pages: lacking(document.pages, page) }, `Reset ${label}`];
    }
    default: return change satisfies never;
  }
}
export function applyChanges(document: Customization, changes: readonly Change[], names: Names = () => undefined): Patched {
  let next = document;
  const summaries: string[] = [];
  for (const [index, change] of changes.entries()) {
    try {
      const [changed, summary] = applyOne(next, change, names);
      next = changed;
      if (!summaries.includes(summary)) summaries.push(summary);
    } catch (cause) {
      if (!(cause instanceof Refused)) throw cause;
      return { document, summary: "", notes: [], errors: [`Change ${index + 1} (${change.op}): ${cause.message}`] };
    }
  }
  const looked = changes.some(change => change.op === "look" || change.op === "preset");
  return { document: next, summary: summaries.join(". ").slice(0, 300) || "No change", notes: looked ? compileLook(next.look).notes : [], errors: [] };
}

const plainText = (most: number) => z.string().trim().min(1).max(most).regex(/^[^\p{Cc}\p{Cf}]*$/u, "Use plain text");
const hex = z.string().regex(HEX, "Use a color such as #2563eb").transform(value => value.toLowerCase());
const hexOut = z.string().regex(HEX);
const pageId = z.string().regex(/^(own:)?[a-z0-9-]{1,60}$/);
const sectionId = z.string().regex(/^(card:)?[a-z0-9-]{1,60}$/i);
const navId = z.string().refine(id => ownPageOf(id) !== null || !!navEntry(id), "Unknown sidebar item").max(60);
const nameId = z.string().refine(id => ownPageOf(id) !== null || !!namedEntry(id), "Unknown page").max(60);
const label = plainText(LIMITS.label);
const rows = z.number().int().min(LIMITS.rows.least).max(LIMITS.rows.most);
const option = z.union([z.string().max(40), z.array(z.string().max(40)).max(20)]);
const roles = <Value extends z.ZodType>(value: Value) => z.object(Object.fromEntries(COLOR_ROLES.map(role => [role, value.optional()])) as Record<typeof COLOR_ROLES[number], z.ZodOptional<Value>>).strict();
const shade = z.object({ canvas: hexOut.optional(), accent: hexOut.optional(), colors: roles(hexOut).optional() }).strict();
const lookSchema = shade.extend({
  preset: z.enum(PRESET_IDS).optional(), appearance: z.enum(APPEARANCES).optional(), light: shade.optional(), dark: shade.optional(), categories: z.record(plainText(100), hexOut).refine(items => Object.keys(items).length <= 100).optional(),
  font: z.enum(FONTS).optional(), corners: z.enum(CORNERS).optional(), density: z.enum(DENSITIES).optional(), text: z.enum(TEXT_SIZES).optional(), numbers: z.enum(NUMBER_SIZES).optional(), charts: z.enum(CHART_STYLES).optional(), css: z.string().max(LIMITS.css).optional(),
}).strict();
const navSchema = z.object({ order: z.array(navId).max(60).optional(), hidden: z.array(navId).max(60).optional(), labels: z.record(nameId, label).optional(), start: navId.optional() }).strict();
const pageSchema = z.object({
  sections: z.array(z.object({ id: sectionId, place: z.enum(PLACES), rows: rows.optional() }).strict()).max(LIMITS.sections).optional(), hidden: z.array(sectionId).max(LIMITS.sections).optional(),
  options: z.record(sectionId, z.record(z.string().max(40), option)).optional(), split: z.enum(SPLITS).optional(),
}).strict();
const ownSchema = z.array(z.object({ id: z.string().regex(/^[a-z0-9-]{1,50}$/), title: label, icon: z.enum(PAGE_ICON_NAMES) }).strict()).max(LIMITS.own).refine(pages => new Set(pages.map(page => page.id)).size === pages.length, "Pages must be unique");
export const customizationSchema = z.object({ v: z.literal(1), look: lookSchema, nav: navSchema, pages: z.record(pageId, pageSchema).refine(pages => Object.keys(pages).length <= 40), own: ownSchema }).strict();
const envelope = z.object({ v: z.literal(1), look: z.unknown(), nav: z.unknown(), pages: z.unknown(), own: z.unknown() });
export function readDocument(stored: unknown): { document: Customization; problems: string[] } {
  const whole = envelope.safeParse(stored);
  if (!whole.success) return { document: STOCK, problems: ["Your customization could not be read, so this is the standard app"] };
  const problems: string[] = [];
  const part = <Value>(schema: z.ZodType<Value>, value: unknown, fallback: Value, name: string) => {
    const parsed = schema.safeParse(value);
    if (parsed.success) return parsed.data;
    problems.push(`Your ${name} could not be read, so it is back to standard`);
    return fallback;
  };
  return { document: { v: 1, look: part(lookSchema, whole.data.look, {}, "look"), nav: part(navSchema, whole.data.nav, {}, "sidebar"), pages: part(z.record(pageId, pageSchema), whole.data.pages, {}, "page layout"), own: part(ownSchema, whole.data.own, [], "own pages") }, problems };
}
const clearable = <Value extends z.ZodType>(value: Value) => value.nullable().optional();
const shadeChange = z.object({ canvas: clearable(hex), accent: clearable(hex), colors: clearable(roles(hex.nullable())) }).strict();
const lookChange = shadeChange.extend({
  appearance: clearable(z.enum(APPEARANCES)), light: clearable(shadeChange), dark: clearable(shadeChange), categories: clearable(z.record(plainText(100), hex.nullable())),
  font: clearable(z.enum(FONTS)), corners: clearable(z.enum(CORNERS)), density: clearable(z.enum(DENSITIES)), text: clearable(z.enum(TEXT_SIZES)), numbers: clearable(z.enum(NUMBER_SIZES)), charts: clearable(z.enum(CHART_STYLES)), css: clearable(z.string().max(LIMITS.css)),
}).strict();
const onPage = { page: pageId, section: sectionId };
const spot = { place: z.enum(PLACES).optional(), before: sectionId.optional(), after: sectionId.optional(), rows: rows.optional() };
const changeOptions = [
  z.object({ op: z.literal("preset"), preset: z.enum(PRESET_IDS) }).strict(),
  z.object({ op: z.literal("look"), set: lookChange }).strict(),
  z.object({ op: z.literal("nav"), order: z.array(navId).max(60).optional(), hide: z.array(navId).max(30).optional(), show: z.array(navId).max(30).optional(), unpin: z.array(navId).max(30).optional(), rename: z.record(nameId, label.nullable()).optional(), start: navId.nullable().optional() }).strict(),
  z.object({ op: z.literal("place"), ...onPage, ...spot }).strict(),
  z.object({ op: z.literal("hide"), ...onPage }).strict(),
  z.object({ op: z.literal("show"), ...onPage }).strict(),
  z.object({ op: z.literal("options"), ...onPage, set: z.record(z.string().max(40), option.nullable()) }).strict(),
  z.object({ op: z.literal("split"), page: pageId, split: z.enum(SPLITS) }).strict(),
  z.object({ op: z.literal("add_page"), title: label, icon: z.enum(PAGE_ICON_NAMES).optional() }).strict(),
  z.object({ op: z.literal("edit_page"), page: pageId, title: label.optional(), icon: z.enum(PAGE_ICON_NAMES).optional() }).strict(),
  z.object({ op: z.literal("remove_page"), page: pageId }).strict(),
  z.object({ op: z.literal("reset"), what: z.enum(["all", "look", "sidebar", "page"]), page: pageId.optional() }).strict(),
] as const;
const changeSchema = z.discriminatedUnion("op", changeOptions) satisfies z.ZodType<Change>;
export const changesSchema = z.array(changeSchema).min(1).max(40);
export const looseChangesSchema = z.array(z.discriminatedUnion("op", changeOptions.map(option => "page" in option.shape && option.shape.op.value !== "reset" ? option.extend({ page: pageId.optional() }) : option) as unknown as typeof changeOptions)).max(40);
export const lookFileSchema = z.object({ moneoLook: z.literal(1), look: lookSchema }).strict();
