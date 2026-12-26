import { categorySlug } from "@/lib/category-style";
import { type ColorRole, type Font, type Look, type Shade, LIMITS } from "./layout";

type Theme = "light" | "dark";
type Palette = Partial<Record<ColorRole | "highlightText" | "marker" | "aiSoft" | "aiBorder" | "success" | "warning" | "danger" | "successSoft" | "warningSoft" | "dangerSoft", string>>;
const TOKENS: Record<keyof Palette, string[]> = {
  background: ["background"], card: ["card"], ground: ["ground", "sidebar"], muted: ["muted", "accent"], border: ["border"], input: ["input"],
  foreground: ["foreground", "accent-foreground", "ai"], mutedForeground: ["muted-foreground"], subtle: ["subtle"], primary: ["primary"], primaryForeground: ["primary-foreground"],
  highlight: ["lime"], highlightText: ["lime-foreground"], marker: ["marker"], link: ["brand"], chartIn: ["chart-input"], chartOut: ["chart-output"], chartMuted: ["chart-out"],
  aiSoft: ["ai-soft"], aiBorder: ["ai-border"], success: ["success"], warning: ["warning"], danger: ["danger"], successSoft: ["success-soft"], warningSoft: ["warning-soft"], dangerSoft: ["danger-soft"],
};
const STOCK_COLORS: Record<Theme, Required<Palette>> = {
  light: { background: "#ffffff", card: "#ffffff", ground: "#eceef0", muted: "#f2f3f5", border: "#e6e8eb", input: "#d5d9de", foreground: "#14161a", mutedForeground: "#5f656e", subtle: "#686e77", primary: "#14161a", primaryForeground: "#ffffff",
    highlight: "#c8f542", highlightText: "#14161a", marker: "#d4f95f", link: "#14161a", chartIn: "#2a78d6", chartOut: "#e0652c", chartMuted: "#b4b9c0", aiSoft: "#f5f6f7", aiBorder: "#e6e8eb",
    success: "#0a7d45", warning: "#a34f0c", danger: "#c02b20", successSoft: "#e5f5ec", warningSoft: "#fdf1e4", dangerSoft: "#fdeeec" },
  dark: { background: "#141517", card: "#18191c", ground: "#0b0c0d", muted: "#212327", border: "#26282c", input: "#34373c", foreground: "#ececee", mutedForeground: "#a0a4ab", subtle: "#8d9199", primary: "#ececee", primaryForeground: "#141517",
    highlight: "#c8f542", highlightText: "#14161a", marker: "#c8f542", link: "#ececee", chartIn: "#4d96ff", chartOut: "#ff7a45", chartMuted: "#565a61", aiSoft: "#1b1c1f", aiBorder: "#2b2d32",
    success: "#5fd38d", warning: "#f3a55c", danger: "#ff7a6b", successSoft: "#14291d", warningSoft: "#2c1f12", dangerSoft: "#2f1613" },
};
const SURFACES = ["background", "card", "ground", "muted"] as const;
const INK = "#14161a", PAPER = "#ffffff";
const FONT_STACKS: Record<Font, string> = {
  hanken: "var(--font-hanken)", inter: "var(--font-inter)", figtree: "var(--font-figtree)", serif: "var(--font-serif-text)", mono: "var(--font-mono-text)", system: "ui-sans-serif",
};
const RADII = { square: ["0", "0", "0", "0"], round: ["0.625rem", "0.875rem", "1.375rem", "1.75rem"] } as const;
const SPACING = { compact: "0.225rem", roomy: "0.275rem" } as const;
const ZOOM = { small: 0.93, large: 1.1, larger: 1.2 } as const;
const NUMBERS = { large: 1.2, larger: 1.4 } as const;
const STROKES = { fine: ["1.25", "0"], bold: ["3.5", "2.2"] } as const;
const inTheme = (canvas: string, theme: Theme) => {
  const { l, c, h } = toOklch(canvas);
  if (theme === "light") return l >= 0.5 ? { l: Math.max(0.88, l), c, h } : { l: 0.985, c: Math.min(c * 0.35, 0.02), h };
  return l < 0.5 ? { l: Math.min(0.32, l), c, h } : { l: 0.195, c: Math.min(c * 0.7, 0.028), h };
};
const shifted = ({ l, c, h }: Oklch, by: number) => toHex({ l: l + by, c, h });
function surfacesFrom(canvas: Oklch, theme: Theme): Palette {
  const step = (light: number, dark: number) => shifted(canvas, theme === "light" ? light : dark);
  const tint = Math.min(canvas.c * 1.6, 0.035);
  return { background: toHex(canvas), card: step(0.012, 0.018), ground: step(-0.05, canvas.l < 0.06 ? 0.03 : -0.045), muted: step(-0.032, 0.06), border: step(-0.07, 0.085), input: step(-0.115, 0.14), aiSoft: step(-0.022, 0.025), aiBorder: step(-0.07, 0.1),
    foreground: toHex(theme === "light" ? { l: 0.2, c: tint, h: canvas.h } : { l: 0.945, c: tint * 0.4, h: canvas.h }),
    mutedForeground: toHex(theme === "light" ? { l: 0.5, c: tint, h: canvas.h } : { l: 0.725, c: tint * 0.7, h: canvas.h }),
    subtle: toHex(theme === "light" ? { l: 0.535, c: tint, h: canvas.h } : { l: 0.66, c: tint * 0.7, h: canvas.h }),
    chartMuted: toHex(theme === "light" ? { l: canvas.l - 0.25, c: tint, h: canvas.h } : { l: canvas.l + 0.27, c: tint, h: canvas.h }) };
}
function accentFrom(accent: string, theme: Theme): Palette {
  const { l, c, h } = toOklch(accent);
  return { highlight: accent, marker: theme === "light" ? toHex({ l: Math.max(0.89, l), c: Math.min(c, 0.17), h }) : accent, primary: accent, link: accent };
}
function clampSurface(color: string, theme: Theme) {
  const { l, c, h } = toOklch(color);
  if (theme === "light" ? l >= 0.82 : l <= 0.38) return color;
  return toHex({ l: theme === "light" ? 0.82 : 0.38, c: Math.min(c, 0.08), h });
}
export function buildPalette(look: Look, theme: Theme): { palette: Required<Palette>; changed: boolean; fixed: string[] } {
  const own: Shade = look[theme] ?? {}, canvas = own.canvas ?? look.canvas, accent = own.accent ?? look.accent;
  const chosen: Palette = { ...look.colors, ...own.colors };
  const palette: Required<Palette> = { ...STOCK_COLORS[theme], ...canvas && surfacesFrom(inTheme(canvas, theme), theme), ...canvas && !accent && { primary: undefined, link: undefined }, ...accent && accentFrom(accent, theme), ...chosen } as Required<Palette>;
  const changed = !!canvas || !!accent || Object.keys(chosen).length > 0;
  if (!changed) return { palette, changed, fixed: [] };
  const fixed = new Set<string>();
  const set = (role: keyof Palette, value: string) => { if (value === palette[role]) return; if (Object.hasOwn(chosen, role) || (role === "background" && own.canvas)) fixed.add(role); palette[role] = value; };
  palette.primary ??= palette.foreground;
  palette.link ??= palette.foreground;
  for (const role of SURFACES) set(role, clampSurface(palette[role], theme));
  const surfaces = SURFACES.map(role => palette[role]);
  set("foreground", readableOn(palette.foreground, [...surfaces, palette.aiSoft], 7));
  set("mutedForeground", readableOn(palette.mutedForeground, [...surfaces, palette.aiSoft], 4.6));
  set("subtle", readableOn(palette.subtle, surfaces, 4.5));
  set("link", readableOn(palette.link, [palette.background, palette.card, palette.muted], 4.5));
  set("primary", readableOn(palette.primary, [palette.background, palette.card], 3));
  const onColor = (fill: string) => contrast(INK, fill) >= contrast(PAPER, fill) ? INK : PAPER;
  const text = Object.hasOwn(chosen, "primaryForeground") ? palette.primaryForeground : onColor(palette.primary);
  if (contrast(text, palette.primary) < 4.5) {
    if (Object.hasOwn(chosen, "primaryForeground")) fixed.add("primaryForeground");
    palette.primaryForeground = contrast(onColor(palette.primary), palette.primary) >= 4.5 ? onColor(palette.primary) : readableOn(onColor(palette.primary), [palette.primary], 4.5);
  } else palette.primaryForeground = text;
  palette.highlightText = readableOn(onColor(palette.highlight), [palette.highlight], 4.5);
  set("marker", theme === "light" ? toHex({ ...toOklch(palette.marker), l: Math.max(0.86, toOklch(palette.marker).l) }) : palette.marker);
  if (Object.hasOwn(chosen, "highlight")) palette.marker = accentFrom(palette.highlight, theme).marker ?? palette.marker;
  for (const [role, soft] of [["success", "successSoft"], ["warning", "warningSoft"], ["danger", "dangerSoft"]] as const) {
    const { c, h } = toOklch(palette[soft]), base = toOklch(palette.background);
    palette[soft] = toHex({ l: theme === "light" ? Math.min(0.96, base.l - 0.02) : base.l + 0.05, c: Math.max(c, 0.02), h });
    palette[role] = readableOn(palette[role], [...surfaces, palette[soft]], 4.5);
  }
  for (const role of ["chartIn", "chartOut"] as const) set(role, readableOn(palette[role], [palette.background, palette.card], 3));
  set("chartMuted", readableOn(palette.chartMuted, [palette.background, palette.card], 1.6));
  return { palette, changed, fixed: [...fixed] };
}
const ROLE_NAMES: Partial<Record<string, string>> = { mutedForeground: "secondary text", foreground: "text", subtle: "quiet text", primaryForeground: "button text", chartIn: "money in on charts", chartOut: "money out on charts", chartMuted: "quiet chart lines", primary: "buttons", link: "links" };
export type CompiledLook = { css: string; notes: string[] };
export function compileLook(look: Look): CompiledLook {
  const root: string[] = [], rules: string[] = [], notes: string[] = [];
  const light = buildPalette(look, "light"), dark = buildPalette(look, "dark");
  if (light.changed || dark.changed) for (const role of Object.keys(TOKENS) as (keyof Palette)[])
    for (const token of TOKENS[role]) root.push(`--color-${token}:light-dark(${light.palette[role]},${dark.palette[role]})`);
  const fixed = [...new Set([...light.fixed, ...dark.fixed])];
  if (fixed.length) notes.push(`Adjusted ${fixed.map(role => ROLE_NAMES[role] ?? role).join(", ")} to stay readable`);
  for (const [name, color] of Object.entries(look.categories ?? {})) root.push(`--cat-${categorySlug(name)}:${Math.round(toOklch(color).h)}`);
  if (look.font && look.font !== "hanken") for (const token of ["sans", "display", "mono"]) root.push(`--font-${token}:${FONT_STACKS[look.font]},ui-sans-serif,system-ui,sans-serif`);
  if (look.corners && look.corners !== "soft") ["md", "lg", "xl", "2xl"].forEach((size, index) => root.push(`--radius-${size}:${RADII[look.corners === "square" ? "square" : "round"][index]}`));
  if (look.corners === "square") rules.push(`[data-part="tile"]{border-radius:0}`);
  if (look.charts && look.charts !== "normal") { const [line, fill] = STROKES[look.charts]; root.push(`--chart-line:${line}`, `--chart-fill:${fill}`); }
  if (look.density && look.density !== "normal") rules.push(`@media (min-width:1024px){[data-part="page"]{--spacing:${SPACING[look.density]}}}`);
  if (look.text && look.text !== "normal") rules.push(`[data-part="page"],[data-part="sidebar"]>*{zoom:${ZOOM[look.text]}}`);
  if (look.numbers && look.numbers !== "normal") rules.push(`@media (min-width:1024px){[data-part="page"] .display-figure{zoom:${NUMBERS[look.numbers]}}}@media (max-width:1023px){[data-part="page"] .display-figure{zoom:${(1 + NUMBERS[look.numbers]) / 2}}}`);
  const extra = sanitizeCss(look.css ?? "");
  if (extra.errors.length) notes.push(...extra.errors);
  return { css: [root.length ? `:root:root{${root.join(";")}}` : "", ...rules, extra.css].filter(Boolean).join("\n"), notes };
}

export type Oklch = { l: number; c: number; h: number };
type RGB = [number, number, number];
export const HEX = /^#[0-9a-f]{6}$/i;
const toLinear = (value: number) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
const toGamma = (value: number) => value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;
const channels = (hex: string): RGB => [1, 3, 5].map(at => toLinear(parseInt(hex.slice(at, at + 2), 16) / 255)) as RGB;
function toOklch(hex: string): Oklch {
  const [r, g, b] = channels(hex);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, second = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const c = Math.hypot(a, second);
  return { l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, c, h: c < 0.0005 ? 0 : (Math.atan2(second, a) * 180 / Math.PI + 360) % 360 };
}
function linear({ l, c, h }: Oklch): RGB {
  const a = c * Math.cos(h * Math.PI / 180), b = c * Math.sin(h * Math.PI / 180);
  const x = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3, y = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3, z = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * x - 3.3077115913 * y + 0.2309699292 * z, -1.2684380046 * x + 2.6097574011 * y - 0.3413193965 * z, -0.0041960863 * x - 0.7034186147 * y + 1.707614701 * z];
}
export function toHex(color: Oklch): string {
  const l = Math.max(0, Math.min(1, color.l));
  let c = Math.max(0, color.c), rgb = linear({ l, c, h: color.h });
  for (let step = 0; step < 24 && rgb.some(value => value < -0.0005 || value > 1.0005); step++) { c *= 0.9; rgb = linear({ l, c, h: color.h }); }
  return `#${rgb.map(value => Math.round(toGamma(Math.max(0, Math.min(1, value))) * 255).toString(16).padStart(2, "0")).join("")}`;
}
const luminance = (hex: string) => { const [r, g, b] = channels(hex); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
function contrast(a: string, b: string) {
  const first = luminance(a), second = luminance(b);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}
const leastContrast = (color: string, surfaces: readonly string[]) => Math.min(...surfaces.map(surface => contrast(color, surface)));
function readableOn(color: string, surfaces: readonly string[], ratio: number): string {
  if (leastContrast(color, surfaces) >= ratio) return color;
  const from = toOklch(color), white = leastContrast("#ffffff", surfaces) > leastContrast("#000000", surfaces);
  for (let step = 1; step <= 50; step++) {
    const share = step / 50, candidate = toHex({ l: from.l + ((white ? 1 : 0) - from.l) * share, c: from.c * (1 - share * 0.5), h: from.h });
    if (leastContrast(candidate, surfaces) >= ratio) return candidate;
  }
  return white ? "#ffffff" : "#000000";
}

export const CSS_PARTS = {
  page: "the page area", "page-title": "the page's heading", sidebar: "the sidebar", "nav-item": "one sidebar row", section: "one block on a page", "section-title": "a block's heading",
  card: "a card's frame", figure: "a big amount", tile: "a category's icon tile", "chart-line": "a chart's main line", "chart-bar": "a chart bar",
} as const;
const STATES = ["hover", "first-child", "last-child", "nth-child(odd)", "nth-child(even)"];
const SURFACE_TOKENS = ["background", "card", "ground", "muted", "accent", "ai-soft"];
const TEXT_TOKENS = ["foreground", "muted-foreground", "subtle", "brand"];
const DECOR_TOKENS = [...SURFACE_TOKENS, ...TEXT_TOKENS, "border", "input", "primary", "lime", "chart-input", "chart-output", "chart-out"];
const PART = /^\[data-part="([a-z-]+)"\]((?:\[data-(?:section|page)="[a-z0-9:-]{1,60}"\])*)((?::[a-z-]+(?:\((?:odd|even)\))?)*)( li)?$/;
const THEME = /^\[data-theme="(light|dark)"\]$/;
const PAGE = /^\[data-page="[a-z0-9:-]{1,60}"\]$/;
const token = (names: string[]) => new RegExp(`^var\\(--color-(${names.join("|")})\\)$`);
const COLOR = /#[0-9a-f]{3,8}\b|\b(?:rgb|rgba|hsl|hsla|oklch)\([0-9.,%/ a-z-]*\)/gi;
const NUMBER = /(-?\d*\.?\d+)(px|rem|em|%|deg|s|ms)?/g;
const MOST: Record<string, number> = { px: 64, rem: 4, em: 4, "%": 100, deg: 360, s: 1, ms: 1000 };
const only = (allowed: RegExp) => (value: string) => allowed.test(value) ? null : "that value is not allowed";
const between = (least: number, most: number, units: string[]) => (value: string) => {
  const match = /^(-?\d*\.?\d+)([a-z%]*)$/.exec(value);
  const number = Number(match?.[1]);
  return match && units.includes(match[2] ?? "") && number >= least && number <= most ? null : `use ${least} to ${most}${units.filter(Boolean).length ? ` ${units.join(" or ")}` : ""}`;
};
const size = (value: string) => {
  const match = /^(\d*\.?\d+)(px|rem|em)$/.exec(value), pixels = Number(match?.[1]) * (match?.[2] === "px" ? 1 : 16);
  return match && pixels >= 11 && pixels <= 64 ? null : "use 11px to 64px";
};
const lengths = (value: string) => value.split(/\s+/).every(part => /^\d*\.?\d+(px|rem|em)?$/.test(part)) ? null : "use lengths of 0 or more";
function decorated(value: string) {
  const left = value.replace(COLOR, " ").replace(/var\(--color-([a-z-]+)\)/g, (whole, name: string) => DECOR_TOKENS.includes(name) ? " " : whole)
    .replace(NUMBER, " ").replace(/\b(solid|dashed|dotted|double|none|inset|transparent|0)\b/g, " ").replace(/[\s,/]/g, "");
  return left ? "use lengths, line styles and colors only" : null;
}
function surface(value: string) {
  const mixes = value.replace(/color-mix\(in oklab, ?var\(--color-(?:lime|brand|chart-input|chart-output)\) (\d+)%, ?var\(--color-([a-z-]+)\)\)/g, (whole, share: string, base: string) => Number(share) <= 18 && SURFACE_TOKENS.includes(base) ? " " : whole);
  const left = mixes.replace(/var\(--color-([a-z-]+)\)/g, (whole, name: string) => SURFACE_TOKENS.includes(name) ? " " : whole).replace(/\b(linear-gradient|radial-gradient|to|top|bottom|left|right|circle|ellipse|at|center|transparent|none)\b/g, " ").replace(NUMBER, " ").replace(/[\s,()]/g, "");
  return left ? "use surface tokens, gradients of them, or color-mix(in oklab, var(--color-lime) up to 18%, a surface token), so text stays readable" : null;
}
const PROPERTIES: Record<string, (value: string) => string | null> = {
  color: value => token(TEXT_TOKENS).test(value) ? null : `use a text token: ${TEXT_TOKENS.map(name => `var(--color-${name})`).join(", ")}`,
  background: surface, "background-color": surface, "background-image": surface,
  border: decorated, "border-top": decorated, "border-bottom": decorated, "border-left": decorated, "border-right": decorated, "border-color": decorated, "border-width": lengths,
  "border-style": only(/^(solid|dashed|dotted|double|none)$/), "border-radius": lengths, "box-shadow": decorated,
  padding: lengths, "padding-top": lengths, "padding-bottom": lengths, "padding-left": lengths, "padding-right": lengths, "padding-inline": lengths, "padding-block": lengths, gap: lengths,
  "font-size": size, "font-weight": between(300, 900, [""]), "font-style": only(/^(normal|italic)$/), "font-family": only(/^var\(--font-(sans|display|mono|code|hanken|inter|figtree|serif-text|mono-text)\)$/),
  "letter-spacing": between(-0.06, 0.2, ["em"]), "line-height": between(1, 2, [""]), "text-transform": only(/^(none|uppercase|capitalize|lowercase)$/), "text-align": only(/^(left|center|right|start|end)$/),
  "text-decoration": only(/^(none|underline)$/), opacity: between(0.75, 1, [""]), "stroke-width": between(0.5, 6, ["", "px"]), "stroke-dasharray": lengths, "backdrop-filter": only(/^blur\((\d|[12]\d)px\)$/),
  transition: only(/^[a-z0-9 .,-]{1,80}$/),
};
export const CSS_PROPERTIES = Object.keys(PROPERTIES);
function selectorError(selector: string) {
  const steps = selector.replace(/\s+/g, " ").replace(/\] li\b/g, "]\u0000li").split(" ").map(step => step.replace("\u0000", " "));
  const parts = steps.filter(step => !THEME.test(step) && !PAGE.test(step));
  if (!parts.length) return `"${selector}" names no part`;
  for (const step of parts) {
    const match = PART.exec(step);
    if (!match || !Object.hasOwn(CSS_PARTS, match[1] ?? "")) return `"${step}" is not a selector you can use`;
    const states = (match[3] ?? "").split(":").filter(Boolean);
    if (states.some(state => !STATES.includes(state))) return `"${step}" uses a state that is not allowed`;
  }
  return null;
}
const tooLong = (value: string) => [...value.replace(COLOR, " ").matchAll(NUMBER)].some(([, number, unit]) => unit !== undefined && Math.abs(Number(number)) > (MOST[unit] ?? 0));
export function sanitizeCss(source: string): { css: string; errors: string[] } {
  const errors: string[] = [], rules: string[] = [];
  const text = source.replace(/\/\*[\s\S]*?\*\//g, " ").trim();
  if (!text) return { css: "", errors };
  if (source.length > LIMITS.css) return { css: "", errors: [`CSS is limited to ${LIMITS.css} characters`] };
  if (/[@\\<>]|url|image-set|expression|attr\(|!important/i.test(text)) return { css: "", errors: ["CSS cannot use @-rules, url(), escapes, attr(), >, or !important"] };
  const blocks = [...text.matchAll(/([^{}]*)\{([^{}]*)\}/g)];
  if (blocks.map(block => block[0]).join("").length !== text.length) return { css: "", errors: ["CSS must be plain rules: selector { property: value; }"] };
  for (const [, head = "", body = ""] of blocks) {
    const selectors = head.split(",").map(selector => selector.trim().replace(/\s+/g, " "));
    const wrong = selectors.map(selectorError).find(Boolean);
    if (wrong) { errors.push(wrong); continue; }
    const kept = body.split(";").map(line => line.trim()).filter(Boolean).flatMap(line => {
      const at = line.indexOf(":"), property = line.slice(0, at).trim().toLowerCase(), value = line.slice(at + 1).trim().replace(/\s+/g, " ").toLowerCase();
      const check = Object.hasOwn(PROPERTIES, property) ? PROPERTIES[property] : undefined;
      const problem = at < 1 || !check ? "that property is not allowed" : tooLong(value) ? "a length is too large" : check(value);
      if (problem) errors.push(`${property || line}: ${problem}`);
      return problem ? [] : [`${property}:${value}`];
    });
    if (kept.length) rules.push(`${selectors.join(",")}{${kept.join(";")}}`);
  }
  return { css: rules.join("\n"), errors };
}

export type Preset = { name: string; about: string; look: Omit<Look, "preset" | "appearance" | "categories" | "css" | "text" | "numbers"> };
export const PRESETS: Record<string, Preset> = {
  moneo: { name: "Moneo", about: "ink on white with a lime marker", look: {} },
  linen: { name: "Linen", about: "warm paper, terracotta, a serif", look: { canvas: "#faf6ef", accent: "#c4552d", font: "serif", corners: "soft" } },
  harbor: { name: "Harbor", about: "cool blue-grey, clear blue", look: { canvas: "#f6f9fc", accent: "#2563eb", dark: { canvas: "#0f1722", accent: "#6ea8ff" }, font: "inter", corners: "soft" } },
  forest: { name: "Forest", about: "deep green, brass", look: { canvas: "#f7f8f2", accent: "#2f6b45", dark: { canvas: "#121a15", accent: "#d9b75a" }, font: "figtree", corners: "round" } },
  orchid: { name: "Orchid", about: "soft lilac, rounded", look: { canvas: "#fbf8fd", accent: "#8b3fc7", dark: { canvas: "#19131f", accent: "#d59cff" }, font: "figtree", corners: "round", density: "roomy" } },
  ledger: { name: "Ledger", about: "square, compact, oxblood", look: { canvas: "#fdfdfb", accent: "#8c1d2f", dark: { canvas: "#171515", accent: "#e8788a" }, font: "inter", corners: "square", density: "compact", charts: "fine" } },
  terminal: { name: "Terminal", about: "monospace, black and green", look: { canvas: "#f4f6f3", accent: "#1f7a3d", dark: { canvas: "#0a0c0a", accent: "#5df28b" }, font: "mono", corners: "square", density: "compact", charts: "bold" } },
};
export const PRESET_IDS = Object.keys(PRESETS);
export function withPreset(look: Look, id: string): Look {
  const preset = PRESETS[id];
  if (!preset) return look;
  const { appearance, categories, css, text, numbers } = look;
  return { ...preset.look, ...id !== "moneo" && { preset: id }, ...appearance && { appearance }, ...categories && { categories }, ...css && { css }, ...text && { text }, ...numbers && { numbers } };
}
export function presetOf(look: Look): string | null {
  const id = look.preset ?? "moneo", colors = ({ canvas, accent, colors, light, dark }: Look) => JSON.stringify([canvas, accent, colors, light, dark]);
  return colors(look) === colors(PRESETS[id]?.look ?? {}) ? id : null;
}

export const CUSTOMIZED_EVENT = "moneo-customized";
export const CUSTOMIZE_TOOL = "customize_change";
