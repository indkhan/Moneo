import { contrast, leastContrast, readableOn, toHex, toOklch, type Oklch } from "./color";
import { categorySlug } from "@/lib/category-style";
import { sanitizeCss } from "./css";
import type { ColorRole, Font, Look, Shade } from "./document";

type Theme = "light" | "dark";
type Palette = Partial<Record<ColorRole | "highlightText" | "marker" | "aiSoft" | "aiBorder" | "success" | "warning" | "danger" | "successSoft" | "warningSoft" | "dangerSoft", string>>;

const TOKENS: Record<keyof Palette, string[]> = {
  background: ["background"], card: ["card"], ground: ["ground", "sidebar"], muted: ["muted", "accent"], border: ["border"], input: ["input"],
  foreground: ["foreground", "accent-foreground", "ai"], mutedForeground: ["muted-foreground"], subtle: ["subtle"], primary: ["primary"], primaryForeground: ["primary-foreground"],
  highlight: ["lime"], highlightText: ["lime-foreground"], marker: ["marker"], link: ["brand"], chartIn: ["chart-input"], chartOut: ["chart-output"], chartMuted: ["chart-out"],
  aiSoft: ["ai-soft"], aiBorder: ["ai-border"], success: ["success"], warning: ["warning"], danger: ["danger"], successSoft: ["success-soft"], warningSoft: ["warning-soft"], dangerSoft: ["danger-soft"],
};
export const STOCK_COLORS: Record<Theme, Required<Palette>> = {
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

export const palettePairs = (palette: Required<Palette>) => {
  const surfaces = SURFACES.map(role => palette[role]);
  return { foreground: leastContrast(palette.foreground, surfaces), mutedForeground: leastContrast(palette.mutedForeground, surfaces), subtle: leastContrast(palette.subtle, surfaces),
    primaryForeground: contrast(palette.primaryForeground, palette.primary), highlightText: contrast(palette.highlightText, palette.highlight), link: contrast(palette.link, palette.background),
    markerText: contrast(palette.foreground, palette.marker), danger: leastContrast(palette.danger, [...surfaces, palette.dangerSoft]), success: leastContrast(palette.success, [...surfaces, palette.successSoft]), warning: leastContrast(palette.warning, [...surfaces, palette.warningSoft]) };
};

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
  if (look.density && look.density !== "normal") rules.push(`@media (min-width:1024px){:root{--spacing:${SPACING[look.density]}}}`);
  if (look.text && look.text !== "normal") rules.push(`[data-part="page"],[data-part="sidebar"]>*{zoom:${ZOOM[look.text]}}`);
  const extra = sanitizeCss(look.css ?? "");
  if (extra.errors.length) notes.push(...extra.errors);
  return { css: [root.length ? `:root:root{${root.join(";")}}` : "", ...rules, extra.css].filter(Boolean).join("\n"), notes };
}
