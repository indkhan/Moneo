import { isTab, namedEntry, navEntry } from "@/lib/navigation";
import { sanitizeCss } from "./css";
import { cardOfSection, cardSection, LIMITS, ownPageId, ownPageOf, STOCK, type Customization, type Look, type OptionValue, type OwnPage, type PageIcon, type PageLayout, type Place, type Shade, type Split } from "./document";
import { pagePlaces, placeSection, resolveNav, resolvePage, type Spot } from "./layout";
import { compileLook } from "./look";
import { PRESET_IDS, PRESETS, withPreset } from "./presets";
import { pageIds, pageInfo, sectionInfo } from "./registry";

type Clearable<Fields> = { [Key in keyof Fields]?: Fields[Key] | null };
export type LookChange = Omit<Clearable<Look>, "light" | "dark" | "colors" | "categories" | "preset"> & { colors?: Clearable<NonNullable<Shade["colors"]>> | null; categories?: Record<string, string | null> | null; light?: ShadeChange | null; dark?: ShadeChange | null };
export type ShadeChange = Omit<Clearable<Shade>, "colors"> & { colors?: Clearable<NonNullable<Shade["colors"]>> | null };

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
