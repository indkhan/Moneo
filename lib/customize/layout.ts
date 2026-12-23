import { cardOfSection, LIMITS, ownPageHref, ownPageOf, type Customization, type OptionValue, type Place, type SectionEntry } from "./document";
import { pageInfo, sectionInfo, type PageId, type SectionId } from "./registry";
import { isTab, navEntry, SIDEBAR_IDS } from "@/lib/navigation";

export type Placed = SectionEntry & { hidden: boolean };
export type Band = { kind: "wide"; section: Placed } | { kind: "columns"; left: Placed[]; right: Placed[] };

const CARD_ROWS = 4;
const known = (page: string, id: string) => !!cardOfSection(id) || !!sectionInfo(page, id);

export function resolvePage(page: string, document: Customization): Placed[] {
  const saved = document.pages[page], hidden = new Set(saved?.hidden ?? []);
  const listed: SectionEntry[] = [];
  for (const entry of saved?.sections ?? []) if (known(page, entry.id) && !listed.some(item => item.id === entry.id)) listed.push(entry);
  const standard = Object.entries(pageInfo(page)?.sections ?? {});
  standard.forEach(([id, info], index) => {
    if (listed.some(item => item.id === id)) return;
    const before = standard.slice(0, index).reverse().find(([earlier]) => listed.some(item => item.id === earlier));
    listed.splice(before ? listed.findIndex(item => item.id === before[0]) + 1 : saved?.sections ? listed.length : index, 0, { id, place: info.place ?? "wide" });
  });
  return listed.map(entry => ({ id: entry.id, place: entry.place, ...cardOfSection(entry.id) && { rows: entry.rows ?? CARD_ROWS }, hidden: hidden.has(entry.id) && !sectionInfo(page, entry.id)?.keep }));
}

export const shownSections = (page: string, document: Customization) => resolvePage(page, document).filter(section => !section.hidden);

export function bandsOf(sections: Placed[]): Band[] {
  const bands: Band[] = [];
  for (const section of sections) {
    if (section.place === "wide") { bands.push({ kind: "wide", section }); continue; }
    const last = bands.at(-1), band = last?.kind === "columns" ? last : { kind: "columns" as const, left: [], right: [] };
    if (band !== last) bands.push(band);
    band[section.place].push(section);
  }
  return bands;
}

export type Spot = { place?: Place; before?: string; after?: string; rows?: number };

export function placeSection(sections: Placed[], id: string, spot: Spot): Placed[] {
  const now = sections.find(section => section.id === id);
  const rest = sections.filter(section => section.id !== id);
  const anchor = rest.findIndex(section => section.id === (spot.before ?? spot.after));
  const place = spot.place ?? now?.place ?? (anchor >= 0 ? rest[anchor]?.place : undefined) ?? "wide";
  const rows = cardOfSection(id) ? { rows: Math.max(LIMITS.rows.least, Math.min(LIMITS.rows.most, spot.rows ?? now?.rows ?? CARD_ROWS)) } : {};
  const at = anchor < 0 ? now ? sections.indexOf(now) : rest.length : anchor + (spot.before ? 0 : 1);
  return rest.toSpliced(at, 0, { id, place, ...rows, hidden: false });
}

export type Box = { id: string; place: Place; left: number; top: number; right: number; bottom: number };
export type Drop = Required<Pick<Spot, "place">> & Pick<Spot, "before" | "after"> & { line: { left: number; top: number; width: number; height: number } };

const EDGE = 0.2;
const LINE = 3;

export function dropAt(boxes: Box[], page: { left: number; right: number }, moving: string, pointer: { x: number; y: number }): Drop | null {
  const others = boxes.filter(box => box.id !== moving);
  if (!others.length) return null;
  const bands: { place: "wide" | "columns"; top: number; bottom: number; boxes: Box[] }[] = [];
  for (const box of others) {
    const last = bands.at(-1);
    if (box.place !== "wide" && last?.place === "columns") { last.boxes.push(box); last.top = Math.min(last.top, box.top); last.bottom = Math.max(last.bottom, box.bottom); }
    else bands.push({ place: box.place === "wide" ? "wide" : "columns", top: box.top, bottom: box.bottom, boxes: [box] });
  }
  const width = page.right - page.left, middle = page.left + width / 2;
  const across = (top: number) => ({ left: page.left, top: top - LINE / 2, width, height: LINE });
  const index = bands.findIndex(band => pointer.y < band.bottom), band = bands[index];
  const first = band?.boxes[0], final = bands.at(-1)?.boxes.at(-1);
  if (!band || !first) return final ? { place: "wide", after: final.id, line: across((bands.at(-1)?.bottom ?? 0) + 14) } : null;
  if (pointer.y < band.top) return { place: "wide", before: first.id, line: across(band.top - 14) };
  if (band.place === "wide") {
    const share = (pointer.x - page.left) / width;
    if (share < EDGE) return { place: "left", before: first.id, line: { left: page.left - 10, top: first.top, width: LINE, height: first.bottom - first.top } };
    if (share > 1 - EDGE) return { place: "right", after: first.id, line: { left: page.right + 7, top: first.top, width: LINE, height: first.bottom - first.top } };
    return pointer.y < (first.top + first.bottom) / 2 ? { place: "wide", before: first.id, line: across(first.top - 14) } : { place: "wide", after: first.id, line: across(first.bottom + 14) };
  }
  const divide = band.boxes.find(box => box.place === "right")?.left ?? middle;
  const side = pointer.x < divide ? "left" as const : "right" as const;
  const column = band.boxes.filter(box => box.place === side);
  const target = column.find(box => pointer.y < (box.top + box.bottom) / 2), bottom = column.at(-1), last = band.boxes.at(-1);
  if (target) return { place: side, before: target.id, line: { left: target.left, top: target.top - 14, width: target.right - target.left, height: LINE } };
  if (bottom) return { place: side, after: bottom.id, line: { left: bottom.left, top: bottom.bottom + 11, width: bottom.right - bottom.left, height: LINE } };
  return last ? { place: side, after: last.id, line: { left: side === "left" ? page.left : middle + 20, top: band.top, width: width / 2 - 20, height: LINE } } : null;
}

export const pagePlaces = (page: string): readonly Place[] => page === "inbox" ? ["wide"] : ["wide", "left", "right"];

export function sectionOption(page: string, section: string, key: string, document: Customization): OptionValue {
  const option = sectionInfo(page, section)?.options?.[key], saved = document.pages[page]?.options?.[section]?.[key];
  if (!option) return "";
  const allowed = (value: string) => option.choices.some(([choice]) => choice === value);
  if (option.many) return Array.isArray(saved) ? saved.filter(allowed) : [...option.standard];
  return typeof saved === "string" && allowed(saved) ? saved : String(option.standard);
}

export function optionsOf<Page extends PageId>(document: Customization, page: Page, section: SectionId<Page>) {
  const text = (key: string) => String(sectionOption(page, section, key, document));
  return { text, number: (key: string) => Number(text(key)), list: (key: string) => { const value = sectionOption(page, section, key, document); return Array.isArray(value) ? value : [value]; } };
}

export type NavRow = { id: string; label: string; href: string; hidden: boolean; kind: "main" | "pinned" | "own" };

export function resolveNav({ nav, own }: Customization): NavRow[] {
  const hidden = new Set(nav.hidden ?? []), labels = nav.labels ?? {}, rows: NavRow[] = [];
  const add = (id: string) => {
    if (rows.some(row => row.id === id)) return;
    const page = ownPageOf(id), mine = page ? own.find(item => item.id === page) : undefined, entry = page ? undefined : navEntry(id);
    if (mine) rows.push({ id, label: mine.title, href: ownPageHref(mine.id), hidden: hidden.has(id), kind: "own" });
    else if (entry && id !== "settings") rows.push({ id, label: labels[id] ?? entry.label, href: id === "today" && nav.start ? "/?home=1" : entry.href, hidden: hidden.has(id), kind: SIDEBAR_IDS.includes(id) ? "main" : "pinned" });
  };
  (nav.order ?? []).forEach(add);
  const missing = SIDEBAR_IDS.filter(id => !rows.some(row => row.id === id));
  missing.forEach(add);
  own.forEach(page => add(`own:${page.id}`));
  (nav.hidden ?? []).filter(isTab).forEach(add);
  return rows;
}

export function startHref(document: Customization): string | null {
  const { start } = document.nav;
  if (!start || start === "today") return null;
  const page = ownPageOf(start);
  if (page) return document.own.some(item => item.id === page) ? ownPageHref(page) : null;
  return navEntry(start)?.href ?? null;
}
