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

export const APPEARANCES = ["light", "dark", "system"] as const;
export const FONTS = ["hanken", "inter", "figtree", "serif", "mono", "system"] as const;
export const CORNERS = ["square", "soft", "round"] as const;
export const DENSITIES = ["compact", "normal", "roomy"] as const;
export const TEXT_SIZES = ["small", "normal", "large", "larger"] as const;
export const NUMBER_SIZES = ["normal", "large", "larger"] as const;
export const CHART_STYLES = ["fine", "normal", "bold"] as const;
export const PLACES = ["wide", "left", "right"] as const;
export const SPLITS = ["even", "left", "right"] as const;
export const PAGE_ICON_NAMES = ["grid", "star", "heart", "house", "chart", "wallet", "cash", "plane", "flag", "target", "gem", "compass", "book"] as const;
export const COLOR_ROLES = ["background", "card", "ground", "muted", "border", "input", "foreground", "mutedForeground", "subtle", "primary", "primaryForeground", "highlight", "link", "chartIn", "chartOut", "chartMuted"] as const;
type Appearance = typeof APPEARANCES[number];
export type Font = typeof FONTS[number];
export type ColorRole = typeof COLOR_ROLES[number];
export type Place = typeof PLACES[number];
export type Split = typeof SPLITS[number];
export type PageIcon = typeof PAGE_ICON_NAMES[number];
export type Shade = { canvas?: string; accent?: string; colors?: Partial<Record<ColorRole, string>> };
export type Look = Shade & {
  preset?: string; appearance?: Appearance; light?: Shade; dark?: Shade; categories?: Record<string, string>;
  font?: Font; corners?: typeof CORNERS[number]; density?: typeof DENSITIES[number]; text?: typeof TEXT_SIZES[number]; numbers?: typeof NUMBER_SIZES[number]; charts?: typeof CHART_STYLES[number]; css?: string;
};
type SectionEntry = { id: string; place: Place; rows?: number };
export type OptionValue = string | string[];
export type PageLayout = { sections?: SectionEntry[]; hidden?: string[]; options?: Record<string, Record<string, OptionValue>>; split?: Split };
export type OwnPage = { id: string; title: string; icon: PageIcon };
type NavLayout = { order?: string[]; hidden?: string[]; labels?: Record<string, string>; start?: string };
export type Customization = { v: 1; look: Look; nav: NavLayout; pages: Record<string, PageLayout>; own: OwnPage[] };
export const STOCK: Customization = { v: 1, look: {}, nav: {}, pages: {}, own: [] };
export const LIMITS = { css: 8000, own: 20, sections: 60, label: 40, rows: { least: 3, most: 12 } } as const;
const CARD = /^card:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
export const cardSection = (id: string) => `card:${id.toLowerCase()}`;
export const cardOfSection = (section: string) => CARD.exec(section)?.[1] ?? null;
export const ownPageId = (id: string) => `own:${id}`;
export const ownPageHref = (id: string) => `/p/${id}`;
export const ownPageOf = (page: string) => page.startsWith("own:") ? page.slice(4) : null;
export type CustomizeState = { document: Customization; css: string; version: number; safe: boolean; problems: string[] };
export const STOCK_STATE: CustomizeState = { document: STOCK, css: "", version: 0, safe: false, problems: [] };

type ReadyCard = { title: string; half: boolean; rows: number; queries: { name: string; source: string; input: Record<string, unknown> }[]; params?: Record<string, unknown>[]; preset: string; config: Record<string, unknown> };
const month = { kind: "month", name: "month" };
const thisMonth = { from: "@param:month.from", to: "@param:month.to" };
const ranked = (groupBy: string) => ({ name: "spending", source: "investigate", input: { version: 1, period: thisMonth, metric: "spending", groupBy: [groupBy], sort: "current-desc", page: { size: 10 } } });
export const READY_CARDS = {
  bills: { title: "Bills and income", half: true, rows: 6, queries: [{ name: "bills", source: "recurring", input: {} }], preset: "list", config: { rows: "bills.schedules", primary: "name", secondary: "next", trailing: "amount" } },
  categories: { title: "Spending by category", half: true, rows: 6, queries: [ranked("category")], params: [month], preset: "bar_list", config: { rows: "spending.groups", label: "dimensions.categoryName", value: "currentFormatted", amount: "currentMinor" } },
  merchants: { title: "Spending by merchant", half: true, rows: 6, queries: [ranked("merchant")], params: [month], preset: "bar_list", config: { rows: "spending.groups", label: "dimensions.merchantName", value: "currentFormatted", amount: "currentMinor" } },
  worth: { title: "Net worth over time", half: false, rows: 5, queries: [{ name: "worth", source: "net_worth", input: { days: 90 } }], preset: "trend", config: { rows: "worth.trend", label: "date", amount: "amountMinor", kind: "area", headline: "worth.amountFormatted" } },
  accounts: { title: "Account balances", half: true, rows: 6, queries: [{ name: "balances", source: "balances", input: {} }], preset: "list", config: { rows: "balances", primary: "name", trailing: "balance.amount_formatted" } },
  latest: { title: "Latest payments", half: true, rows: 6, queries: [{ name: "latest", source: "transactions", input: { limit: 12 } }], preset: "list", config: { rows: "latest", primary: "description", secondary: "posted_on", trailing: "amount_formatted" } },
} as const satisfies Record<string, ReadyCard>;
export type ReadyCardId = keyof typeof READY_CARDS;
export const READY_CARD_IDS = Object.keys(READY_CARDS) as [ReadyCardId, ...ReadyCardId[]];

type SectionOption = { label: string; many?: true; choices: readonly (readonly [string, string])[]; standard: string | readonly string[] };
export type SectionInfo = { label: string; place?: Place; close?: true; keep?: true; options?: Record<string, SectionOption> };
export type PageInfo = { label: string; href: string; sections: Record<string, SectionInfo> };
const rows = (standard: string, ...choices: string[]): SectionOption => ({ label: "Rows", choices: choices.map(value => [value, value] as const), standard });
const PAGES = {
  today: { label: "Today", href: "/", sections: {
    money: { label: "Your money", options: {
      figure: { label: "Show", choices: [["cash", "Cash"], ["worth", "Net worth"], ["free", "Free"]], standard: "cash" },
      period: { label: "Period", choices: [["31", "1M"], ["92", "3M"], ["183", "6M"], ["366", "1Y"]], standard: "92" },
    } },
    waiting: { label: "Waiting for you", keep: true, close: true },
    month: { label: "This month", place: "left" },
    bills: { label: "Coming up", place: "right", options: { rows: rows("6", "3", "6", "10") } },
    briefing: { label: "Heads-up" },
    latest: { label: "Latest", place: "left", options: { rows: rows("6", "3", "6", "10", "15") } },
    goals: { label: "Goals", place: "right" },
    pinned: { label: "Pinned" },
  } },
  inbox: { label: "Inbox", href: "/inbox", sections: {
    questions: { label: "Questions", keep: true },
    paybacks: { label: "Paid back?", keep: true },
    needs: { label: "Needs you", keep: true },
    proposals: { label: "Suggestions", keep: true },
    findings: { label: "Findings", keep: true },
    categorize: { label: "To categorize", keep: true },
  } },
  transactions: { label: "Transactions", href: "/money/transactions", sections: {
    flow: { label: "Money in and out" },
    ledger: { label: "Transactions", keep: true, close: true, options: {
      group: { label: "Group by", choices: [["day", "Day"], ["month", "Month"], ["category", "Category"], ["merchant", "Merchant"]], standard: "day" },
      columns: { label: "Show", many: true, choices: [["category", "Category"], ["account", "Account"]], standard: ["category", "account"] },
    } },
    edits: { label: "Recent edits", keep: true },
  } },
  spending: { label: "Spending", href: "/plan/spending", sections: {
    months: { label: "Money in and out" },
    pace: { label: "Day by day" },
    categories: { label: "Categories", place: "left" },
    merchants: { label: "Where it went", place: "right", options: { rows: rows("8", "5", "8", "15") } },
    sources: { label: "Where it came from", place: "right" },
    edits: { label: "Limit changes" },
  } },
  forecast: { label: "Forecast", href: "/plan", sections: {
    outlook: { label: "Outlook" },
    problems: { label: "What is missing", keep: true, close: true },
    changes: { label: "What if", keep: true, place: "left" },
    upcoming: { label: "Coming up", place: "left", options: { rows: rows("12", "6", "12", "20") } },
    accounts: { label: "Free by account", place: "right" },
    people: { label: "Not counted", place: "right" },
    days: { label: "Every day" },
    edits: { label: "What-if changes" },
  } },
  bills: { label: "Bills", href: "/money/recurring", sections: {
    totals: { label: "Per month" },
    review: { label: "Suggestions" },
    bills: { label: "Bills", place: "left" },
    income: { label: "Income", place: "right" },
    once: { label: "One-off", place: "right" },
    detected: { label: "Found in your payments", place: "right" },
    ended: { label: "Paused and ended", place: "right" },
    edits: { label: "Bill changes" },
  } },
  goals: { label: "Goals", href: "/plan/goals", sections: {
    active: { label: "Goals" },
    inactive: { label: "Not active" },
    edits: { label: "Goal changes" },
  } },
  wealth: { label: "Wealth", href: "/money/wealth", sections: {
    worth: { label: "Net worth" },
    problems: { label: "What is missing", keep: true, close: true },
    investments: { label: "Investments", place: "left" },
    cash: { label: "Cash", place: "right" },
    people: { label: "People", place: "right" },
    things: { label: "Things you own", place: "right" },
    debts: { label: "Debts", place: "right" },
    edits: { label: "Wealth changes", keep: true },
  } },
  accounts: { label: "Accounts", href: "/money/accounts", sections: {
    totals: { label: "In your accounts" },
    connected: { label: "Connected", keep: true },
    kept: { label: "Kept by you" },
    more: { label: "Transfers, archive and history" },
  } },
  people: { label: "People", href: "/money/people", sections: {
    totals: { label: "Owed" },
    paybacks: { label: "Paid back?", keep: true },
    people: { label: "People", keep: true, place: "left" },
    shared: { label: "You paid", place: "right" },
  } },
  currency: { label: "Currency", href: "/plan/currency", sections: {
    shown: { label: "Shown in" },
    rates: { label: "Rates" },
  } },
} as const satisfies Record<string, PageInfo>;
export type PageId = keyof typeof PAGES;
export type SectionId<Page extends PageId> = keyof (typeof PAGES)[Page]["sections"] & string;
const pages: Record<string, PageInfo> = PAGES;
export const pageInfo = (page: string): PageInfo | undefined => Object.hasOwn(pages, page) ? pages[page] : undefined;
export const pageIds = Object.keys(pages);
export const sectionInfo = (page: string, section: string): SectionInfo | undefined => {
  const sections = pageInfo(page)?.sections;
  return sections && Object.hasOwn(sections, section) ? sections[section] : undefined;
};
export function pageOfPath(path: string): string | null {
  const pathname = path.split(/[?#]/)[0] || "/";
  const own = /^\/p\/([a-z0-9-]+)$/.exec(pathname)?.[1];
  if (own) return `own:${own}`;
  return pageIds.find(id => pages[id]?.href === pathname) ?? null;
}

export const CUSTOMIZED_EVENT = "moneo-customized";
export const CUSTOMIZE_TOOL = "customize_change";
