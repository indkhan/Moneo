import { expect, it } from "vitest";
import { sanitizeCss } from "./css";
import { STOCK, type Customization, type Look } from "./document";
import { bandsOf, resolveNav, resolvePage, shownSections } from "./layout";
import { buildPalette, compileLook } from "./look";
import { applyChanges, type Change } from "./patch";
import { PRESET_IDS, presetOf, withPreset } from "./presets";
import { changesSchema, readDocument } from "./schema";

const luminance = (hex: string) => {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255).map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
};
const ratio = (one: string, other: string) => { const [light = 0, dark = 0] = [luminance(one), luminance(other)].sort((a, b) => b - a); return (light + 0.05) / (dark + 0.05); };
const changed = (document: Customization, ...changes: Change[]) => { const result = applyChanges(document, changes); expect(result.errors).toEqual([]); return result.document; };

const HARD: [string, Look][] = [
  ["everything the same grey", { canvas: "#777777", accent: "#777777", colors: { foreground: "#777777", mutedForeground: "#777777", subtle: "#777777", card: "#777777", muted: "#777777", primaryForeground: "#777777", link: "#777777" } }],
  ["white text on white", { canvas: "#ffffff", accent: "#ffffff", colors: { foreground: "#ffffff", primaryForeground: "#ffffff" } }],
  ["black on black", { canvas: "#000000", accent: "#000000", colors: { foreground: "#000000", mutedForeground: "#000000" } }],
  ["loud yellow", { canvas: "#ffff00", accent: "#ffff00" }],
  ["pure red", { canvas: "#ff0000", accent: "#ff0000", light: { accent: "#ff0000", canvas: "#ff0000" }, dark: { accent: "#ff0000", canvas: "#ff0000" } }],
  ...PRESET_IDS.filter(id => id !== "moneo").map((id): [string, Look] => [id, withPreset({}, id)]),
];
it.each(HARD)("keeps text, buttons and warnings readable in both themes: %s", (_name, look) => {
  for (const theme of ["light", "dark"] as const) {
    const { palette } = buildPalette(look, theme);
    for (const surface of [palette.background, palette.card, palette.ground, palette.muted]) {
      for (const role of ["foreground", "mutedForeground", "subtle", "danger", "warning", "success"] as const) expect(ratio(palette[role], surface), `${theme} ${role} on ${surface}`).toBeGreaterThanOrEqual(4.5);
    }
    expect(ratio(palette.primaryForeground, palette.primary), `${theme} button text`).toBeGreaterThanOrEqual(4.5);
    expect(ratio(palette.primary, palette.background), `${theme} button against the page`).toBeGreaterThanOrEqual(3);
    expect(ratio(palette.highlightText, palette.highlight), `${theme} highlighted text`).toBeGreaterThanOrEqual(4.5);
    expect(ratio(palette.link, palette.background), `${theme} link`).toBeGreaterThanOrEqual(4.5);
    if (theme === "light") expect(ratio(palette.foreground, palette.marker), "marked text").toBeGreaterThanOrEqual(4.5);
  }
});

it.each([
  "[data-part=\"card\"] { background: url(https://evil.test/x) }", "@import 'https://evil.test/x.css';", "[data-part=\"card\"] { background: \\75rl(x) }", "</style><script>alert(1)</script>",
  "button { opacity: 0.8 }", "[data-part=\"card\"] button { color: var(--color-foreground) }", "[role=\"alert\"] { font-size: 11px }", "body { padding: 1px }", "* { padding: 1px }",
  "[data-part=\"card\"] { display: none }", "[data-part=\"figure\"] { opacity: 0 }", "[data-part=\"figure\"] { font-size: 1px }", "[data-part=\"figure\"] { color: #ffffff }", "[data-part=\"figure\"] { color: var(--color-background) }",
  "[data-part=\"card\"] { position: fixed }", "[data-part=\"card\"] { transform: scale(0) }", "[data-part=\"page-title\"]::after { content: 'Paid' }", "[data-part=\"card\"] { padding: 9000px }", "[data-part=\"card\"] { --color-danger: #fff }",
])("refuses CSS that loads, hides or fakes: %s", source => {
  const { css, errors } = sanitizeCss(source);
  expect(css).toBe("");
  expect(errors).not.toEqual([]);
});

it("keeps harmless CSS and drops only the bad line next to it", () => {
  const { css, errors } = sanitizeCss("[data-theme=\"dark\"] [data-part=\"card\"] { border-width: 2px; display: none }");
  expect(css).toContain("border-width:2px");
  expect(css).not.toContain("display");
  expect(errors).toHaveLength(1);
});

it("falls back to the standard app when the stored document cannot be read", () => {
  for (const stored of [null, "junk", [], {}, { v: 2, look: {}, nav: {}, pages: {}, own: [] }]) {
    const { document, problems } = readDocument(stored);
    expect(document).toEqual(STOCK);
    expect(problems).toHaveLength(1);
  }
});

it("drops only the unreadable part of a stored document", () => {
  const { document, problems } = readDocument({ v: 1, look: { accent: "#2563eb" }, nav: { order: "all of them" }, pages: { spending: { hidden: ["pace"] } }, own: [{ id: "../x", title: "Bad", icon: "star" }] });
  expect(document).toEqual({ v: 1, look: { accent: "#2563eb" }, nav: {}, pages: { spending: { hidden: ["pace"] } }, own: [] });
  expect(problems).toHaveLength(2);
});

it("never compiles stored CSS that the sanitiser refuses", () => {
  const { document } = readDocument({ v: 1, look: { css: "[data-part=\"figure\"] { opacity: 0 } [data-part=\"card\"] { border-width: 2px }" }, nav: {}, pages: {}, own: [] });
  const { css } = compileLook(document.look);
  expect(css).not.toContain("opacity");
  expect(css).toContain("border-width:2px");
});

it("cannot hide what the owner has to act on, nor Settings", () => {
  for (const change of [{ op: "hide", page: "inbox", section: "paybacks" }, { op: "hide", page: "today", section: "waiting" }, { op: "nav", hide: ["settings"] }] satisfies Change[]) {
    const { document, errors } = applyChanges(STOCK, [change]);
    expect(errors).toHaveLength(1);
    expect(document).toBe(STOCK);
  }
  const stored: Customization = { ...STOCK, pages: { inbox: { hidden: ["proposals"] } } };
  expect(shownSections("inbox", stored).map(section => section.id)).toContain("proposals");
});

it("applies a list of changes completely or not at all", () => {
  const { document, errors } = applyChanges(STOCK, [{ op: "hide", page: "spending", section: "pace" }, { op: "hide", page: "spending", section: "nonsense" }]);
  expect(document).toBe(STOCK);
  expect(errors[0]).toContain("Change 2");
});

it("keeps every section of a page when one is moved, and shows sections added to the app later", () => {
  const card = "card:4c24eaaa-e0a1-4cd9-97b5-f9bc4f99b2fc", stock = resolvePage("spending", STOCK).map(section => section.id);
  const document = changed(STOCK, { op: "place", page: "spending", section: "merchants", place: "wide", before: "months" }, { op: "place", page: "spending", section: card, place: "left", after: "pace", rows: 5 });
  const placed = resolvePage("spending", document);
  expect(placed[0]).toMatchObject({ id: "merchants", place: "wide" });
  expect(placed.map(section => section.id).toSorted()).toEqual([...stock, card].toSorted());
  const older: Customization = { ...document, pages: { spending: { sections: (document.pages.spending?.sections ?? []).filter(section => section.id !== "pace") } } };
  expect(resolvePage("spending", older).map(section => section.id)).toContain("pace");
  const bands = bandsOf(placed);
  expect(bands.map(band => band.kind)).toEqual(["wide", "wide", "wide", "columns", "wide"]);
});

it("removes a card when it is hidden, and brings a hidden section back where it was", () => {
  const card = "card:4c24eaaa-e0a1-4cd9-97b5-f9bc4f99b2fc";
  const withCard = changed(STOCK, { op: "place", page: "goals", section: card });
  expect(resolvePage("goals", changed(withCard, { op: "hide", page: "goals", section: card })).map(section => section.id)).not.toContain(card);
  const back = changed(STOCK, { op: "hide", page: "spending", section: "pace" }, { op: "show", page: "spending", section: "pace" });
  expect(shownSections("spending", back)).toEqual(shownSections("spending", STOCK));
});

it("forgets an own page everywhere when it is removed", () => {
  const document = changed(STOCK, { op: "add_page", title: "Trips" }, { op: "nav", order: ["own:trips", "today"], start: "own:trips" }, { op: "place", page: "own:trips", section: "card:4c24eaaa-e0a1-4cd9-97b5-f9bc4f99b2fc" }, { op: "remove_page", page: "own:trips" });
  expect(JSON.stringify(document)).not.toContain("own:trips");
});

it("hides a page tab without losing the page, and tells unpinning from hiding", () => {
  const row = (document: Customization, id: string) => resolveNav(document).find(item => item.id === id);
  const hidden = changed(STOCK, { op: "nav", hide: ["currency"] });
  expect(row(hidden, "currency")).toMatchObject({ hidden: true, href: "/plan/currency" });
  expect(changed(hidden, { op: "nav", show: ["currency"] })).toEqual(STOCK);
  const pinned = changed(STOCK, { op: "nav", show: ["currency"] });
  expect(row(pinned, "currency")).toMatchObject({ hidden: false });
  const unpinned = changed(pinned, { op: "nav", unpin: ["currency"] });
  expect(row(unpinned, "currency")).toBeUndefined();
  expect(unpinned.nav.hidden ?? []).toEqual([]);
});

it("renames a page and gives the standard name back", () => {
  const renamed = changed(STOCK, { op: "nav", rename: { spending: "Where it goes", currency: "Exchange" } });
  expect(resolveNav(renamed).find(item => item.id === "spending")?.label).toBe("Where it goes");
  expect(renamed.nav.labels).toEqual({ spending: "Where it goes", currency: "Exchange" });
  expect(changed(renamed, { op: "nav", rename: { spending: null, currency: null } })).toEqual(STOCK);
});

it("fills a page made in the same request, in order", () => {
  const cards = ["card:4c24eaaa-e0a1-4cd9-97b5-f9bc4f99b2fc", "card:9e0c6f0a-51b8-4d0c-8f0e-2f6a7b1d3c55"];
  const document = changed(STOCK, { op: "add_page", title: "Trip to Japan" }, ...cards.map((section, at): Change => ({ op: "place", page: "own:trip-to-japan", section, place: at ? "right" : "left" })));
  expect(resolvePage("own:trip-to-japan", document).map(({ id, place }) => [id, place])).toEqual([[cards[0], "left"], [cards[1], "right"]]);
});

it("keeps the owner's number size through a new look, and names the look only while its colors are untouched", () => {
  const large = changed(STOCK, { op: "look", set: { numbers: "large" } }, { op: "preset", preset: "linen" });
  expect(large.look.numbers).toBe("large");
  expect(compileLook(large.look).css).toContain("display-figure");
  expect(presetOf(large.look)).toBe("linen");
  expect(presetOf(changed(large, { op: "look", set: { accent: "#2563eb" } }).look)).toBeNull();
  expect(presetOf(STOCK.look)).toBe("moneo");
});

it("refuses unknown fields and colors from outside", () => {
  for (const change of [{ op: "look", set: { accent: "red;}body{display:none" } }, { op: "look", set: { danger: "#ffffff" } }, { op: "nav", rename: { today: "a\u202Eb" } }, { op: "sql", run: "drop" }]) expect(changesSchema.safeParse([change]).success, JSON.stringify(change)).toBe(false);
});
