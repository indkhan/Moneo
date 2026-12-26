import postcss from "postcss";
import { z } from "zod";
import { isLoose, isPart, topLevel } from "./fit";
import { newQuickJSWASMModuleFromVariant, shouldInterruptAfterDeadline, type QuickJSWASMModule } from "quickjs-emscripten-core";
import releaseSync from "@jitl/quickjs-wasmfile-release-sync";
import type { ParamState } from "./render";

const HTML = ["div", "span", "p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "strong", "em", "b", "i", "small", "br", "hr",
  "table", "thead", "tbody", "tfoot", "tr", "th", "td", "section", "header", "footer", "article", "figure", "figcaption", "time", "abbr",
  "sup", "sub", "mark", "s", "u", "blockquote", "dl", "dt", "dd", "progress", "meter"];
const SVG = ["svg", "g", "path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "text", "tspan", "defs", "linearGradient",
  "radialGradient", "stop", "clipPath", "title", "filter", "feGaussianBlur", "feDropShadow", "feOffset", "feBlend", "feColorMatrix",
  "feMerge", "feMergeNode", "feFlood", "feComposite"];
const ELEMENTS = new Set([...HTML, ...SVG]);
const ATTRIBUTES = new Set(["className", "style", "title", "role", "id", "colSpan", "rowSpan", "dateTime", "value", "max", "min", "low", "high", "optimum",
  "viewBox", "width", "height", "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry", "fx", "fy", "d", "points", "pathLength",
  "fill", "fillOpacity", "fillRule", "clipRule", "stroke", "strokeWidth", "strokeOpacity", "strokeLinecap", "strokeLinejoin", "strokeDasharray",
  "strokeDashoffset", "strokeMiterlimit", "opacity", "transform", "transformOrigin", "offset", "stopColor", "stopOpacity", "gradientTransform", "gradientUnits",
  "spreadMethod", "textAnchor", "dominantBaseline", "alignmentBaseline", "fontSize", "fontWeight", "fontFamily", "letterSpacing", "dx", "dy",
  "preserveAspectRatio", "clipPath", "clipPathUnits", "filter", "filterUnits", "stdDeviation", "in", "in2", "result", "mode", "values", "type",
  "floodColor", "floodOpacity", "operator", "k1", "k2", "k3", "k4", "vectorEffect", "overflow", "display", "visibility"]);
const LOCAL_URL = /^url\(#([A-Za-z][\w-]{0,60})\)$/;
const UNSAFE_VALUE = /\\|\b(?:-webkit-)?(?:url|src|image|image-set|cross-fade|element|expression)\s*\(|@import/i;
const ID = /^[A-Za-z][\w-]{0,60}$/;
export type TreeContext = { scope: string };
const value = z.union([z.string().max(20000), z.number().finite()]);
const style = z.record(z.string().regex(/^(--)?[a-zA-Z][a-zA-Z0-9-]{0,60}$/), value).optional();
const look = { className: z.string().max(2000).optional(), style };
const ROUTES = ["transactions", "budgets", "recurring", "goals", "accounts", "wealth", "plan", "forecast", "library", "artifacts"] as const;
export const linkTarget = z.object({
  page: z.enum(ROUTES),
  account: z.uuid().optional(), category: z.union([z.uuid(), z.literal("none")]).optional(), merchant: z.union([z.uuid(), z.literal("none")]).optional(),
  from: z.iso.date().optional(), to: z.iso.date().optional(), q: z.string().max(100).optional(), direction: z.enum(["income", "outflow"]).optional(),
}).strict();
const color = z.string().regex(/^(var\(--[a-z0-9-]{1,40}\)|#[0-9a-fA-F]{3,8}|(rgb|rgba|hsl|hsla|oklch|oklab|color-mix)\([^;{}<>]{1,120}\)|[a-z]{3,20})$/);
const minor = z.union([z.string().regex(/^-?\d{1,30}$/), z.number().int()]);
const currency = z.string().regex(/^[A-Z]{3}$/);
const amount = { minor: minor.optional(), currency: currency.optional(), value: z.string().max(60).optional() };
const shown = (item: { minor?: unknown; currency?: unknown; value?: unknown }) => item.minor === undefined ? item.currency === undefined : item.currency !== undefined && item.value === undefined;
const SHOWN = "give minor with currency, or value as text";
const KIT = {
  Money: z.object({ minor, currency, signed: z.boolean().optional(), compact: z.boolean().optional(), ...look }).strict(),
  Stat: z.object({
    label: z.string().max(80).optional(), ...amount, tone: z.enum(["positive", "negative"]).optional(),
    change: z.object({ minor: minor.optional(), currency: currency.optional(), percent: z.number().finite().optional() }).strict()
      .refine(change => (change.minor === undefined) === (change.currency === undefined) && (change.minor !== undefined || change.percent !== undefined), "change needs minor with currency, or percent").optional(),
    note: z.string().max(120).optional(), ...look,
  }).strict().refine(stat => shown(stat) && (stat.minor !== undefined || stat.value !== undefined), SHOWN),
  List: z.object({
    rows: z.array(z.object({ label: z.string().max(120), sub: z.string().max(120).optional(), ...amount, signed: z.boolean().optional(), share: z.number().min(0).max(1).optional(), color: color.optional(), to: linkTarget.optional() })
      .strict().refine(shown, SHOWN)).max(200),
    mode: z.enum(["breakdown", "feed"]).optional(), empty: z.string().max(120).optional(), ...look,
  }).strict(),
  Progress: z.object({ label: z.string().max(80).optional(), current: z.number().finite(), target: z.number().finite().positive(), text: z.string().max(80).optional(), color: color.optional(), ...look }).strict(),
  Columns: z.object({ ratio: z.array(z.number().int().min(1).max(6)).min(2).max(4).optional(), ...look }).strict(),
  Chart: z.object({
    type: z.enum(["line", "area", "bar", "hbar", "donut", "sparkline"]),
    labels: z.array(z.string().max(80)).max(400).default([]),
    series: z.array(z.object({ name: z.string().max(80), values: z.array(z.number().finite().nullable()).max(400), color: color.optional(), to: linkTarget.optional() }).strict()).min(1).max(8),
    stacked: z.boolean().optional(), axis: z.boolean().optional(), currency: z.string().regex(/^[A-Z]{3}$/).optional(), minor: z.boolean().optional(),
    height: z.number().min(24).max(600).optional(), ...look,
  }).strict(),
  Tabs: z.object({ tabs: z.array(z.object({ label: z.string().min(1).max(40), content: z.unknown() }).strict()).min(2).max(6), ...look }).strict(),
  Param: z.object({ name: z.string().max(40), variant: z.enum(["pills", "select"]).optional(), ...look }).strict(),
  Link: z.object({ to: linkTarget, ...look }).strict(),
  Style: z.object({ css: z.string().max(50000) }).strict(),
  Part: z.object({
    id: z.string().regex(ID), label: z.string().trim().min(1).max(40).optional(), priority: z.enum(["always", "room", "large"]).default("room"), grow: z.boolean().optional(), side: z.boolean().optional(),
    min: z.number().int().min(0).max(2000).optional(), max: z.number().int().min(0).max(2000).optional(),
  }).strict().refine(part => part.grow || part.min === undefined && part.max === undefined, "min and max need grow")
    .refine(part => part.min === undefined || part.max === undefined || part.max >= part.min, "max must be at least min"),
};
type KitName = keyof typeof KIT;
export class CardTreeError extends Error {}
function attribute(name: string, raw: unknown, context: TreeContext): unknown {
  if (name === "style") return sanitizeStyle(raw);
  if (name === "id") {
    if (typeof raw !== "string" || !ID.test(raw)) throw new CardTreeError(`Invalid id ${JSON.stringify(raw)}`);
    return `${context.scope}-${raw}`;
  }
  if (name.startsWith("aria-")) {
    if (typeof raw !== "string" && typeof raw !== "number" && typeof raw !== "boolean") throw new CardTreeError(`Invalid ${name}`);
    return raw;
  }
  if (!ATTRIBUTES.has(name)) throw new CardTreeError(`Attribute ${name} is not allowed`);
  const parsed = value.safeParse(raw);
  if (!parsed.success) throw new CardTreeError(`Attribute ${name} must be text or a number`);
  if (typeof parsed.data === "string") {
    const local = LOCAL_URL.exec(parsed.data.trim());
    if (local) return `url(#${context.scope}-${local[1]})`;
    if (UNSAFE_VALUE.test(parsed.data)) throw new CardTreeError(`Attribute ${name} has a value that is not allowed`);
  }
  return parsed.data;
}
function sanitizeStyle(raw: unknown) {
  const parsed = style.safeParse(raw);
  if (!parsed.success) throw new CardTreeError("style must be an object of CSS properties");
  for (const [property, entry] of Object.entries(parsed.data ?? {}))
    if (typeof entry === "string" && UNSAFE_VALUE.test(entry) || /^(behavior|MozBinding)$/i.test(property)) throw new CardTreeError(`style.${property} is not allowed`);
  return parsed.data;
}
export function scopeCss(css: string, scope: string) {
  const root = postcss.parse(css);
  const keyframes = new Map<string, string>();
  root.walkAtRules(rule => {
    const name = rule.name.toLowerCase();
    if (name.endsWith("keyframes")) { const renamed = `${scope}-${rule.params.trim()}`; keyframes.set(rule.params.trim(), renamed); rule.params = renamed; }
    else if (!["media", "supports", "container"].includes(name)) rule.remove();
  });
  root.walkRules(rule => {
    if (rule.parent?.type === "atrule" && (rule.parent as postcss.AtRule).name.toLowerCase().endsWith("keyframes")) return;
    rule.selectors = rule.selectors.map(selector => selector.replace(/^\s*(:root|html|body)\b/, "").trim()).map(selector => selector ? `[data-card="${scope}"] ${selector}` : `[data-card="${scope}"]`);
  });
  root.walkDecls(decl => {
    if (UNSAFE_VALUE.test(decl.value) || UNSAFE_VALUE.test(decl.prop) || /^(behavior|-moz-binding)$/i.test(decl.prop)) { decl.remove(); return; }
    if (/^animation(-name)?$/i.test(decl.prop)) decl.value = decl.value.replace(/[\w-]+/g, word => keyframes.get(word) ?? word);
  });
  return root.toString().replace(/</g, "\\3c ");
}
function sanitizeNode(node: unknown, context: TreeContext): CardNode {
  if (typeof node === "string") return node;
  if (typeof node === "number") return String(node);
  if (!node || typeof node !== "object") throw new CardTreeError("A card must return elements");
  const { type, props = {}, children = [] } = node as { type?: unknown; props?: Record<string, unknown>; children?: unknown[] };
  if (typeof type !== "string" || typeof props !== "object" || !Array.isArray(children)) throw new CardTreeError("Malformed element");
  const kids = () => children.map(child => sanitizeNode(child, context));
  if (type === "#fragment") return { type, props: {}, children: kids() };
  if (type.startsWith("kit:")) {
    const name = type.slice(4) as KitName;
    if (!Object.hasOwn(KIT, name)) throw new CardTreeError(`Kit.${name} does not exist`);
    const rest = Object.fromEntries(Object.entries(props).filter(([prop]) => prop !== "key" && prop !== "children"));
    const parsed = KIT[name].safeParse(rest);
    if (!parsed.success) throw new CardTreeError(`Kit.${name}: ${parsed.error.issues[0]?.path.join(".")} ${parsed.error.issues[0]?.message}`);
    const checked = parsed.data as Record<string, unknown>;
    if ("style" in checked) checked.style = sanitizeStyle(checked.style);
    if (name === "Style") checked.css = scopeCss(checked.css as string, context.scope);
    if (name === "Tabs") checked.tabs = (checked.tabs as { label: string; content: unknown }[]).map(tab => ({ label: tab.label, content: sanitizeNode(tab.content ?? "", context) }));
    return { type, props: checked, children: name === "Link" || name === "Columns" || name === "Part" ? kids() : [] };
  }
  if (!ELEMENTS.has(type)) throw new CardTreeError(`<${type}> is not allowed`);
  const safe: Record<string, unknown> = {};
  for (const [name, raw] of Object.entries(props)) {
    if (name === "key" || name === "children" || raw === undefined || raw === null || raw === false) continue;
    safe[name] = attribute(name, raw, context);
  }
  return { type, props: safe, children: kids() };
}
function everyPart(node: CardNode): number {
  if (typeof node === "string") return 0;
  const tabs = node.type === "kit:Tabs" ? (node.props.tabs as { content: CardNode }[]).map(tab => tab.content) : [];
  return (isPart(node) ? 1 : 0) + [...node.children, ...tabs].reduce((sum, child) => sum + everyPart(child), 0);
}
function checkParts(tree: CardNode) {
  const top = topLevel(tree), parts = top.filter(isPart);
  if (everyPart(tree) !== parts.length) throw new CardTreeError("Kit.Part must sit at the top of the card, never inside another element or Kit.Part");
  if (parts.length && !top.every(node => isPart(node) || isLoose(node))) throw new CardTreeError("Once a card uses Kit.Part, wrap every top-level element in a Kit.Part");
  const ids = parts.map(part => part.props.id);
  if (new Set(ids).size !== ids.length) throw new CardTreeError("Every Kit.Part needs its own id");
  return tree;
}
export function sanitizeTree(node: unknown, context: TreeContext): CardNode {
  return checkParts(sanitizeNode(node, context));
}

export type CardNode = string | { type: string; props: Record<string, unknown>; children: CardNode[] };
const PRELUDE = `
const Fragment = "#fragment";
function flat(list, out) {
  for (const child of list) {
    if (Array.isArray(child)) flat(child, out);
    else if (child === null || child === undefined || child === false || child === true) continue;
    else if (typeof child === "object") out.push(child);
    else out.push(String(child));
  }
  return out;
}
function h(type, props, ...children) {
  const kids = flat(children, []);
  if (typeof type === "function") return type(Object.assign({}, props, { children: kids }));
  return { type: String(type), props: props || {}, children: kids };
}
const Kit = new Proxy({}, { get: (_, name) => "kit:" + String(name) });
const exports = {}; const module = { exports };
function require(name) { throw new Error("Cards cannot import modules (" + name + "); use Kit components."); }
`;
let quickjs: Promise<QuickJSWASMModule> | undefined;
const engine = () => quickjs ??= newQuickJSWASMModuleFromVariant(releaseSync);
const DEADLINE_MS = 1000;
const MEMORY_BYTES = 64 * 1024 * 1024;
export type CardProps = { data: unknown; params: Record<string, string | number | boolean>; size?: string };
async function evaluate(compiled: string, body: string): Promise<unknown> {
  const runtime = (await engine()).newRuntime();
  runtime.setMemoryLimit(MEMORY_BYTES);
  runtime.setMaxStackSize(1024 * 1024);
  runtime.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + DEADLINE_MS));
  const vm = runtime.newContext();
  try {
    const result = vm.evalCode(`${PRELUDE}
${compiled}
;(function () {
${body}
})()`, "card.js");
    if (result.error) {
      const error = vm.dump(result.error);
      result.error.dispose();
      throw new Error(`Card failed: ${typeof error === "object" && error ? (error.message ?? JSON.stringify(error)) : String(error)}`);
    }
    const json = vm.getString(result.value);
    result.value.dispose();
    return JSON.parse(json);
  } finally {
    vm.dispose();
    runtime.dispose();
  }
}
export const SIZE_PROP_GONE = "The card reads the size prop, which no longer exists: build the whole widget once with Kit.Part priorities and let Today fit it, and drop every size branch";
export async function runCard(compiled: string, props: CardProps, { sizeless = false } = {}): Promise<CardNode> {
  const input = JSON.stringify(JSON.stringify(props));
  return await evaluate(compiled, `const Card = module.exports.default || exports.default;
      if (typeof Card !== "function") throw new Error("The card must export a default function");
      ${sizeless ? `const props = Object.assign(JSON.parse(${input}), { children: [] });
      Object.defineProperty(props, "size", { enumerable: false, get() { throw new Error(${JSON.stringify(SIZE_PROP_GONE)}); } });
      return JSON.stringify(Card(props));` : `return JSON.stringify(h(Card, JSON.parse(${input})));`}`) as CardNode;
}
export async function cardExport(compiled: string, name: string): Promise<unknown> {
  return evaluate(compiled, `const value = exports[${JSON.stringify(name)}] ?? module.exports[${JSON.stringify(name)}];
      return JSON.stringify(value === undefined ? null : value);`);
}

export type LegacySize = string | null;
export const cardProps = (props: Omit<CardProps, "size">, legacySize: LegacySize): CardProps => legacySize ? { ...props, size: legacySize } : props;

export type LocalRun = { compiled: string; data: Record<string, unknown>; values: Record<string, string>; legacySize: LegacySize };
export function localValues(state: ParamState[]): Record<string, number | boolean> {
  return Object.fromEntries(state.flatMap((param): [string, number | boolean][] => param.control?.kind === "number" ? [[param.name, Number(param.value)]]
    : param.control?.kind === "toggle" ? [[param.name, param.value === "true"]] : []));
}
export async function rerunCard(local: LocalRun, state: ParamState[], scope: string): Promise<CardNode> {
  const [{ runCard }, { sanitizeTree }] = await Promise.all([import("./tree"), import("./tree")]);
  return sanitizeTree(await runCard(local.compiled, cardProps({ data: local.data, params: { ...local.values, ...localValues(state) } }, local.legacySize)), { scope });
}
