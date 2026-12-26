import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ReadonlyWorkspace } from "@/lib/auth";
import { calendarDate, dayTime } from "@/lib/finance/calendar";
import { artifactQueriesSchema, checkQueries, runArtifactQueries, type ArtifactQuery, type QueryShared, resolveToken, type ResolvedParams } from "@/lib/ai/artifact-data";
import { CardTreeError, sanitizeTree } from "./tree";
import { newQuickJSWASMModuleFromVariant, shouldInterruptAfterDeadline, type QuickJSWASMModule } from "quickjs-emscripten-core";
import releaseSync from "@jitl/quickjs-wasmfile-release-sync";
import { z } from "zod";
import { transform } from "sucrase";
import { CARD_SMALLEST, HOME_COLUMNS, HOME_ROWS, cellsLabel, type Cells } from "@/lib/home-cells";

type Context = ReadonlyWorkspace;
export type CardVersion = { id: string; card_id: string; version: number; title: string; kind: "preset" | "code"; preset: string | null; compiled: string; queries: unknown; params: unknown; legacy_size: string | null };
export type RenderedCard = { tree: CardNode | null; error: string | null; params: ParamState[]; local?: LocalRun | null };
const CARD_VERSION_COLUMNS = "id, card_id, version, title, kind, preset, compiled, queries, params, legacy_size";
export const cardScope = (cardId: string) => `c${cardId.replace(/-/g, "").slice(0, 12)}`;
const cache = new Map<string, CardNode>();
const CACHE_ENTRIES = 500;
const RENDERER_VERSION = 1;
function remember(key: string, tree: CardNode) {
  cache.delete(key);
  cache.set(key, tree);
  if (cache.size > CACHE_ENTRIES) cache.delete(cache.keys().next().value!);
}
function definition(version: Pick<CardVersion, "queries" | "params">) {
  return { queries: artifactQueriesSchema.parse(version.queries), params: cardParamsSchema.parse(version.params) };
}
export async function renderCard(version: CardVersion, context: Context, { requested = {}, shared }: { requested?: Record<string, string | undefined>; shared?: QueryShared }): Promise<RenderedCard> {
  const today = calendarDate(new Date(), context.settings.timezone);
  let params: ParamState[] = [];
  try {
    const { queries, params: declared } = definition(version);
    const { resolved, state } = resolveParams(declared, requested, today, context.workspace.locale);
    params = state;
    const data = await runArtifactQueries(queries, context, today, { params: resolved, shared });
    const input = cardProps({ data, params: { ...resolved.values, ...localValues(state) } }, version.legacy_size);
    const local = state.some(param => param.control) ? { compiled: version.compiled, data, values: resolved.values, legacySize: version.legacy_size } : null;
    const key = createHash("sha256").update(JSON.stringify([RENDERER_VERSION, context.workspace.id, version.id, input])).digest("base64url");
    const hit = cache.get(key);
    if (hit) return { tree: hit, error: null, params, local };
    const tree = sanitizeTree(await runCard(version.compiled, input), { scope: cardScope(version.card_id) });
    remember(key, tree);
    return { tree, error: null, params, local };
  } catch (cause) {
    return { tree: null, error: `This card could not be shown: ${cause instanceof Error ? cause.message : "unknown error"}`, params };
  }
}
function controls(node: CardNode, found = new Set<string>()): Set<string> {
  if (typeof node === "string") return found;
  if (node.type === "kit:Param") found.add(String(node.props.name));
  if (node.type === "kit:Tabs") for (const tab of node.props.tabs as { content: CardNode }[]) controls(tab.content, found);
  for (const child of node.children) controls(child, found);
  return found;
}
export const CHECK_SCOPE = "check";
export async function checkCard(source: string, queries: ArtifactQuery[], params: CardParam[], context: Context) {
  let compiled: string;
  try { compiled = compileCard(source); } catch (cause) { return { errors: [`Syntax: ${cause instanceof Error ? cause.message : String(cause)}`] }; }
  const today = calendarDate(new Date(), context.settings.timezone);
  const { resolved, state } = resolveParams(params, {}, today, context.workspace.locale);
  const queryErrors = checkQueries(queries, today, resolved);
  if (queryErrors.length) return { errors: queryErrors };
  const data = await runArtifactQueries(queries, context, today, { params: resolved });
  const errors: string[] = [];
  const values = { ...resolved.values, ...localValues(state) };
  for (const end of ["min", "max"] as const) {
    const moved = Object.fromEntries(params.flatMap((param): [string, number | boolean][] => param.kind === "number" ? [[param.name, param[end]]] : param.kind === "toggle" ? [[param.name, !param.default]] : []));
    if (!Object.keys(moved).length) break;
    try { sanitizeTree(await runCard(compiled, { data, params: { ...values, ...moved } }, { sizeless: true }), { scope: CHECK_SCOPE }); }
    catch (cause) { errors.push(`With sliders at their ${end} and switches flipped (${JSON.stringify(moved)}): ${cause instanceof Error ? cause.message : String(cause)}`); }
  }
  let tree: CardNode | null = null, suggested: Suggested | null = null;
  try {
    tree = sanitizeTree(await runCard(compiled, { data, params: values }, { sizeless: true }), { scope: CHECK_SCOPE });
    const declared = cardSuggestion(await cardExport(compiled, "suggested"));
    if (declared.success) suggested = declared.data;
    else errors.push(declared.error);
    const shown = controls(tree);
    const missing = params.filter(param => !shown.has(param.name)).map(param => param.name);
    if (missing.length) errors.push(`Declared params without a <Kit.Param name="…" /> control: ${missing.join(", ")}`);
  }
  catch (cause) { errors.push(`${cause instanceof CardTreeError ? "" : "Runtime: "}${cause instanceof Error ? cause.message : String(cause)}`); }
  return errors.length || !tree || !suggested ? { errors } : { compiled, errors, data, tree, state, suggested, hidden: rowCoverage(data, tree) };
}
export async function loadCardVersion(supabase: SupabaseClient, workspaceId: string, cardId: string, version?: number | null) {
  const query = supabase.from("artifact_card_versions").select(CARD_VERSION_COLUMNS).eq("workspace_id", workspaceId).eq("card_id", cardId);
  const { data, error } = await (version ? query.eq("version", version) : query.order("version", { ascending: false }).limit(1)).maybeSingle();
  if (error) throw error;
  return data as CardVersion | null;
}

type DataList = { path: string; labels: string[] };
const MIN_LABEL_LENGTH = 3;
const MORE_LINE = /\+\s*\d+\s*more|\b\d+\s+(more|others)\b/i;
const NOT_A_NAME_KEY = /formatted|minor|(^|_)id$|Id$|date|At$|currency|color|colour/i;
const NOT_A_NAME_VALUE = /^\d{4}-\d{2}-\d{2}|^[\d\s.,:%+\-−€$£¥]+$/;
function nameKey(items: Record<string, unknown>[]) {
  let best: { key: string; distinct: number } | null = null;
  const keys = new Set(items.flatMap(item => Object.keys(item)));
  for (const key of keys) {
    if (NOT_A_NAME_KEY.test(key)) continue;
    const values = items.map(item => item[key]);
    if (!values.every(value => typeof value === "string" && value.trim().length >= MIN_LABEL_LENGTH && !NOT_A_NAME_VALUE.test(value.trim()))) continue;
    const distinct = new Set(values).size;
    if (distinct === items.length && (!best || distinct > best.distinct)) best = { key, distinct };
  }
  return best?.key ?? null;
}
function dataLists(data: unknown, path = "", found: DataList[] = []): DataList[] {
  if (Array.isArray(data)) {
    const objects = data.filter((item): item is Record<string, unknown> => !!item && typeof item === "object" && !Array.isArray(item));
    if (data.length >= 2 && objects.length === data.length) {
      const key = nameKey(objects);
      if (key) found.push({ path: path || "data", labels: objects.map(item => String(item[key]).trim()) });
    }
    objects.slice(0, 1).forEach(item => dataLists(item, `${path}[]`, found));
    return found;
  }
  if (data && typeof data === "object") for (const [key, value] of Object.entries(data)) dataLists(value, path ? `${path}.${key}` : key, found);
  return found;
}
const strings = (value: unknown): string[] => typeof value === "string" ? [value] : typeof value === "number" ? [String(value)]
  : Array.isArray(value) ? value.flatMap(strings) : value && typeof value === "object" ? Object.values(value).flatMap(strings) : [];
const hiddenInline = (props: Record<string, unknown>) => {
  const style = props.style as Record<string, unknown> | undefined;
  return style?.display === "none" || style?.visibility === "hidden";
};
function visibleText(node: CardNode): string {
  if (typeof node === "string") return node;
  if (hiddenInline(node.props)) return "";
  if (node.type === "kit:Style") return "";
  if (node.type.startsWith("kit:")) {
    const { tabs, ...props } = node.props;
    const panels = Array.isArray(tabs) ? (tabs as { label: string; content: CardNode }[]).map(tab => `${tab.label}\n${visibleText(tab.content)}`) : [];
    return [...strings(props), ...panels, ...node.children.map(visibleText)].join("\n");
  }
  const inline = node.children.every(child => typeof child === "string");
  return node.children.map(visibleText).join(inline ? "" : "\n");
}
export type RowGap = { path: string; shown: number; total: number; saysMore: boolean };
export function rowGaps(data: unknown, tree: CardNode): RowGap[] {
  const text = visibleText(tree), saysMore = MORE_LINE.test(text);
  return dataLists(data).flatMap(list => {
    const shown = list.labels.filter(label => text.includes(label)).length;
    return shown < 2 || shown >= list.labels.length ? [] : [{ path: list.path, shown, total: list.labels.length, saysMore }];
  });
}
const rowCoverage = (data: unknown, tree: CardNode) => rowGaps(data, tree).map(({ path, shown, total, saysMore }) =>
  `The card's code passes only ${shown} of ${total} ${path} to what it draws${saysMore ? ' and says "+N more"' : ", with nothing saying the rest are left out"}, so how many fit at each size is not known for the rest`);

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
async function cardExport(compiled: string, name: string): Promise<unknown> {
  return evaluate(compiled, `const value = exports[${JSON.stringify(name)}] ?? module.exports[${JSON.stringify(name)}];
      return JSON.stringify(value === undefined ? null : value);`);
}

type LegacySize = string | null;
const cardProps = (props: Omit<CardProps, "size">, legacySize: LegacySize): CardProps => legacySize ? { ...props, size: legacySize } : props;

export type LocalRun = { compiled: string; data: Record<string, unknown>; values: Record<string, string>; legacySize: LegacySize };
export function localValues(state: ParamState[]): Record<string, number | boolean> {
  return Object.fromEntries(state.flatMap((param): [string, number | boolean][] => param.control?.kind === "number" ? [[param.name, Number(param.value)]]
    : param.control?.kind === "toggle" ? [[param.name, param.value === "true"]] : []));
}
export async function rerunCard(local: LocalRun, state: ParamState[], scope: string): Promise<CardNode> {
  const [{ runCard }, { sanitizeTree }] = await Promise.all([import("./render"), import("./tree")]);
  return sanitizeTree(await runCard(local.compiled, cardProps({ data: local.data, params: { ...local.values, ...localValues(state) } }, local.legacySize)), { scope });
}

const name = z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,39}$/);
const PERIODS = { "7d": "7 days", "30d": "30 days", "90d": "90 days", "6m": "6 months", "12m": "12 months", mtd: "This month", ytd: "This year" } as const;
type Period = keyof typeof PERIODS;
const label = z.string().trim().min(1).max(40);
const cardParamSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("month"), name, months: z.number().int().min(2).max(24).default(12), default: z.enum(["current", "previous"]).default("current") }).strict(),
  z.object({ kind: z.literal("period"), name, options: z.array(z.enum(Object.keys(PERIODS) as [Period, ...Period[]])).min(2).max(7), default: z.enum(Object.keys(PERIODS) as [Period, ...Period[]]) }).strict(),
  z.object({ kind: z.literal("choice"), name, options: z.array(z.object({ value: z.string().min(1).max(100), label: z.string().min(1).max(40) }).strict()).min(2).max(12), default: z.string().min(1).max(100) }).strict(),
  z.object({ kind: z.literal("number"), name, label, min: z.number().finite(), max: z.number().finite(), step: z.number().finite().positive(), default: z.number().finite(),
    format: z.enum(["number", "money", "percent"]).default("number"), currency: z.string().regex(/^[A-Z]{3}$/).optional() }).strict()
    .refine(param => param.min < param.max && param.default >= param.min && param.default <= param.max, "A number param needs min < max and its default between them")
    .refine(param => (param.max - param.min) / param.step <= 10_000, "A number param can have at most 10,000 steps")
    .refine(param => param.format !== "money" || (param.currency && Number.isInteger(param.min) && Number.isInteger(param.step)), "A money param needs a currency, and min and step in minor units"),
  z.object({ kind: z.literal("toggle"), name, label, default: z.boolean() }).strict(),
]);
export const cardParamsSchema = z.array(cardParamSchema).max(6).refine(params => new Set(params.map(param => param.name)).size === params.length, "Param names must be unique")
  .refine(params => params.every(param => param.kind === "month" || param.kind === "number" || param.kind === "toggle" || (param.kind === "period" ? param.options.includes(param.default) : param.options.some(option => option.value === param.default))), "Each default must be one of its options");
export type CardParam = z.infer<typeof cardParamSchema>;
export type LocalControl = { kind: "number"; label: string; min: number; max: number; step: number; format: "number" | "money" | "percent"; currency?: string } | { kind: "toggle"; label: string };
export type ParamState = { name: string; value: string; options: { value: string; label: string }[]; control?: LocalControl };
const snap = (value: number, { min, max, step }: { min: number; max: number; step: number }) =>
  Number(Math.min(max, Math.max(min, min + Math.round((value - min) / step) * step)).toPrecision(12));
function periodRange(period: Period, today: string) {
  const from = period === "mtd" ? resolveToken("@month_start", today)
    : period === "ytd" ? resolveToken("@year_start", today)
    : period.endsWith("m") ? resolveToken(`@month_start:${1 - Number(period.slice(0, -1))}`, today)
    : resolveToken(`@days_ago:${Number(period.slice(0, -1)) - 1}`, today);
  return { from, to: today };
}
export function resolveParams(declared: CardParam[], requested: Record<string, string | undefined>, today: string, locale = "en"): { resolved: ResolvedParams; state: ParamState[] } {
  const resolved: ResolvedParams = { values: {}, ranges: {} };
  const state = declared.map((param): ParamState => {
    const wanted = requested[param.name];
    if (param.kind === "month") {
      const options = Array.from({ length: param.months }, (_, index) => {
        const start = resolveToken(`@month_start:${-index}`, today);
        return { value: start.slice(0, 7), label: new Intl.DateTimeFormat(locale, { month: "short", year: index >= 12 || start.slice(0, 4) !== today.slice(0, 4) ? "2-digit" : undefined, timeZone: "UTC" }).format(new Date(dayTime(start))) };
      }).reverse();
      const value = options.some(option => option.value === wanted) ? wanted! : resolveToken(param.default === "previous" ? "@month_start:-1" : "@month_start", today).slice(0, 7);
      const from = `${value}-01`;
      const offset = (Number(value.slice(0, 4)) - Number(today.slice(0, 4))) * 12 + Number(value.slice(5, 7)) - Number(today.slice(5, 7));
      resolved.ranges[param.name] = { from, to: offset === 0 ? today : resolveToken(`@month_end:${offset}`, today) };
      resolved.values[param.name] = value;
      return { name: param.name, value, options };
    }
    if (param.kind === "period") {
      const value = (param.options as string[]).includes(wanted ?? "") ? wanted as Period : param.default;
      resolved.ranges[param.name] = periodRange(value, today);
      resolved.values[param.name] = value;
      return { name: param.name, value, options: param.options.map(option => ({ value: option, label: PERIODS[option] })) };
    }
    if (param.kind === "number") {
      const asked = wanted === undefined || wanted.trim() === "" ? NaN : Number(wanted);
      const value = Number.isFinite(asked) ? snap(asked, param) : param.default;
      const { kind, label, min, max, step, format, currency } = param;
      return { name: param.name, value: String(value), options: [], control: { kind, label, min, max, step, format, ...(currency ? { currency } : {}) } };
    }
    if (param.kind === "toggle") return { name: param.name, value: String(wanted === "true" ? true : wanted === "false" ? false : param.default), options: [], control: { kind: "toggle", label: param.label } };
    const value = param.options.some(option => option.value === wanted) ? wanted! : param.default;
    resolved.values[param.name] = value;
    return { name: param.name, value, options: param.options };
  });
  return { resolved, state };
}

export function compileCard(source: string) {
  return transform(source, { transforms: ["typescript", "jsx", "imports"], jsxPragma: "h", jsxFragmentPragma: "Fragment", production: true }).code;
}

export const suggestedCellsSchema = z.object({
  w: z.number().int().min(CARD_SMALLEST.w).max(HOME_COLUMNS).describe(`Columns on Today's ${HOME_COLUMNS}-column grid`),
  h: z.number().int().min(CARD_SMALLEST.h).max(HOME_ROWS).describe("Rows of 56 px"),
}).strict();
const declaredSchema = suggestedCellsSchema.extend({ why: z.string().trim().min(1).max(160) }).strict();
export type Suggested = z.infer<typeof declaredSchema>;
const EXPECTED = `export const suggested = { w: ${CARD_SMALLEST.w}–${HOME_COLUMNS}, h: ${CARD_SMALLEST.h}–${HOME_ROWS}, why: "…" }`;
function cardSuggestion(value: unknown): { success: true; data: Suggested } | { success: false; error: string } {
  if (value === null) return { success: false, error: `The module must also declare its Today size: ${EXPECTED}` };
  const parsed = declaredSchema.safeParse(value);
  return parsed.success ? parsed : { success: false, error: `suggested must be ${EXPECTED}: ${parsed.error.issues.map(issue => `${issue.path.join(".") || "suggested"} ${issue.message}`).join("; ")}` };
}

const COPIED = "title, kind, preset, source, compiled, queries, params, model, legacy_size";
type Copied = { title: string; kind: string; preset: string | null; source: string; compiled: string; queries: unknown; params: unknown; model: string | null; legacy_size: string | null };
export type Resized = { saved: true; cardId: string; version: number; title: string; suggested: string } | { saved: false; errors: string[] };
const resizedLabel = (cells: Cells) => `Resized to ${cellsLabel(cells)}`;
export const isResized = (prompt: string) => /^Resized to \d+×\d+$/.test(prompt);
export async function saveResizedVersion(supabase: SupabaseClient, { workspaceId, cardId, source, cells, requestId }: { workspaceId: string; cardId: string; source: number; cells: Cells; requestId: string | null }): Promise<Resized> {
  const [from, newest] = await Promise.all([
    supabase.from("artifact_card_versions").select(COPIED).eq("workspace_id", workspaceId).eq("card_id", cardId).eq("version", source).maybeSingle(),
    supabase.from("artifact_card_versions").select("version").eq("workspace_id", workspaceId).eq("card_id", cardId).order("version", { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (from.error || newest.error) throw from.error ?? newest.error;
  if (!from.data) return { saved: false, errors: [`Card ${cardId} has no version ${source}`] };
  const version = ((newest.data?.version as number | undefined) ?? 0) + 1;
  const row = from.data as Copied;
  const saved = await supabase.from("artifact_card_versions").insert({ ...row, workspace_id: workspaceId, card_id: cardId, version, prompt: resizedLabel(cells),
    request_id: requestId, suggested_w: cells.w, suggested_h: cells.h });
  if (saved.error) return { saved: false, errors: [saved.error.code === "23505" ? "Another change finished first; try again" : "Could not save the resized card"] };
  return { saved: true, cardId, version, title: row.title, suggested: cellsLabel(cells) };
}
