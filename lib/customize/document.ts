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

export type Appearance = typeof APPEARANCES[number];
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
export type SectionEntry = { id: string; place: Place; rows?: number };
export type OptionValue = string | string[];
export type PageLayout = { sections?: SectionEntry[]; hidden?: string[]; options?: Record<string, Record<string, OptionValue>>; split?: Split };
export type OwnPage = { id: string; title: string; icon: PageIcon };
export type NavLayout = { order?: string[]; hidden?: string[]; labels?: Record<string, string>; start?: string };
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
