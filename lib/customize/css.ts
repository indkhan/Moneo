import { LIMITS } from "./document";

export const CSS_PARTS = {
  page: "the page area", "page-title": "the page's heading", sidebar: "the sidebar", "nav-item": "one sidebar row", section: "one block on a page", "section-title": "a block's heading",
  card: "an artifact card's frame", figure: "a big amount", tile: "a category's icon tile", "chart-line": "a chart's main line", "chart-bar": "a chart bar",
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
