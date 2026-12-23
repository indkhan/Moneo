import { z } from "zod";
import { namedEntry, navEntry } from "@/lib/navigation";
import { APPEARANCES, CHART_STYLES, COLOR_ROLES, CORNERS, DENSITIES, FONTS, LIMITS, NUMBER_SIZES, ownPageOf, PAGE_ICON_NAMES, PLACES, SPLITS, STOCK, TEXT_SIZES, type Customization } from "./document";
import { HEX } from "./color";
import { PRESET_IDS } from "./presets";
import type { Change } from "./patch";

const plainText = (most: number) => z.string().trim().min(1).max(most).regex(/^[^\p{Cc}\p{Cf}]*$/u, "Use plain text");
const hex = z.string().regex(HEX, "Use a color such as #2563eb").transform(value => value.toLowerCase());
const hexOut = z.string().regex(HEX);
const pageId = z.string().regex(/^(own:)?[a-z0-9-]{1,60}$/);
const sectionId = z.string().regex(/^(card:)?[a-z0-9-]{1,60}$/i);
const navId = z.string().refine(id => ownPageOf(id) !== null || !!navEntry(id), "Unknown sidebar item").max(60);
const nameId = z.string().refine(id => ownPageOf(id) !== null || !!namedEntry(id), "Unknown page").max(60);
const label = plainText(LIMITS.label);
const rows = z.number().int().min(LIMITS.rows.least).max(LIMITS.rows.most);
const option = z.union([z.string().max(40), z.array(z.string().max(40)).max(20)]);
const roles = <Value extends z.ZodType>(value: Value) => z.object(Object.fromEntries(COLOR_ROLES.map(role => [role, value.optional()])) as Record<typeof COLOR_ROLES[number], z.ZodOptional<Value>>).strict();

const shade = z.object({ canvas: hexOut.optional(), accent: hexOut.optional(), colors: roles(hexOut).optional() }).strict();
const lookSchema = shade.extend({
  preset: z.enum(PRESET_IDS).optional(), appearance: z.enum(APPEARANCES).optional(), light: shade.optional(), dark: shade.optional(), categories: z.record(plainText(100), hexOut).refine(items => Object.keys(items).length <= 100).optional(),
  font: z.enum(FONTS).optional(), corners: z.enum(CORNERS).optional(), density: z.enum(DENSITIES).optional(), text: z.enum(TEXT_SIZES).optional(), numbers: z.enum(NUMBER_SIZES).optional(), charts: z.enum(CHART_STYLES).optional(), css: z.string().max(LIMITS.css).optional(),
}).strict();
const navSchema = z.object({ order: z.array(navId).max(60).optional(), hidden: z.array(navId).max(60).optional(), labels: z.record(nameId, label).optional(), start: navId.optional() }).strict();
const pageSchema = z.object({
  sections: z.array(z.object({ id: sectionId, place: z.enum(PLACES), rows: rows.optional() }).strict()).max(LIMITS.sections).optional(), hidden: z.array(sectionId).max(LIMITS.sections).optional(),
  options: z.record(sectionId, z.record(z.string().max(40), option)).optional(), split: z.enum(SPLITS).optional(),
}).strict();
const ownSchema = z.array(z.object({ id: z.string().regex(/^[a-z0-9-]{1,50}$/), title: label, icon: z.enum(PAGE_ICON_NAMES) }).strict()).max(LIMITS.own).refine(pages => new Set(pages.map(page => page.id)).size === pages.length, "Pages must be unique");
export const customizationSchema = z.object({ v: z.literal(1), look: lookSchema, nav: navSchema, pages: z.record(pageId, pageSchema).refine(pages => Object.keys(pages).length <= 40), own: ownSchema }).strict();

const envelope = z.object({ v: z.literal(1), look: z.unknown(), nav: z.unknown(), pages: z.unknown(), own: z.unknown() });

export function readDocument(stored: unknown): { document: Customization; problems: string[] } {
  const whole = envelope.safeParse(stored);
  if (!whole.success) return { document: STOCK, problems: ["Your customization could not be read, so this is the standard app"] };
  const problems: string[] = [];
  const part = <Value>(schema: z.ZodType<Value>, value: unknown, fallback: Value, name: string) => {
    const parsed = schema.safeParse(value);
    if (parsed.success) return parsed.data;
    problems.push(`Your ${name} could not be read, so it is back to standard`);
    return fallback;
  };
  return { document: { v: 1, look: part(lookSchema, whole.data.look, {}, "look"), nav: part(navSchema, whole.data.nav, {}, "sidebar"), pages: part(z.record(pageId, pageSchema), whole.data.pages, {}, "page layout"), own: part(ownSchema, whole.data.own, [], "own pages") }, problems };
}

const clearable = <Value extends z.ZodType>(value: Value) => value.nullable().optional();
const shadeChange = z.object({ canvas: clearable(hex), accent: clearable(hex), colors: clearable(roles(hex.nullable())) }).strict();
const lookChange = shadeChange.extend({
  appearance: clearable(z.enum(APPEARANCES)), light: clearable(shadeChange), dark: clearable(shadeChange), categories: clearable(z.record(plainText(100), hex.nullable())),
  font: clearable(z.enum(FONTS)), corners: clearable(z.enum(CORNERS)), density: clearable(z.enum(DENSITIES)), text: clearable(z.enum(TEXT_SIZES)), numbers: clearable(z.enum(NUMBER_SIZES)), charts: clearable(z.enum(CHART_STYLES)), css: clearable(z.string().max(LIMITS.css)),
}).strict();
const onPage = { page: pageId, section: sectionId };
const spot = { place: z.enum(PLACES).optional(), before: sectionId.optional(), after: sectionId.optional(), rows: rows.optional() };

const changeOptions = [
  z.object({ op: z.literal("preset"), preset: z.enum(PRESET_IDS) }).strict(),
  z.object({ op: z.literal("look"), set: lookChange }).strict(),
  z.object({ op: z.literal("nav"), order: z.array(navId).max(60).optional(), hide: z.array(navId).max(30).optional(), show: z.array(navId).max(30).optional(), unpin: z.array(navId).max(30).optional(), rename: z.record(nameId, label.nullable()).optional(), start: navId.nullable().optional() }).strict(),
  z.object({ op: z.literal("place"), ...onPage, ...spot }).strict(),
  z.object({ op: z.literal("hide"), ...onPage }).strict(),
  z.object({ op: z.literal("show"), ...onPage }).strict(),
  z.object({ op: z.literal("options"), ...onPage, set: z.record(z.string().max(40), option.nullable()) }).strict(),
  z.object({ op: z.literal("split"), page: pageId, split: z.enum(SPLITS) }).strict(),
  z.object({ op: z.literal("add_page"), title: label, icon: z.enum(PAGE_ICON_NAMES).optional() }).strict(),
  z.object({ op: z.literal("edit_page"), page: pageId, title: label.optional(), icon: z.enum(PAGE_ICON_NAMES).optional() }).strict(),
  z.object({ op: z.literal("remove_page"), page: pageId }).strict(),
  z.object({ op: z.literal("reset"), what: z.enum(["all", "look", "sidebar", "page"]), page: pageId.optional() }).strict(),
] as const;
export const changeSchema = z.discriminatedUnion("op", changeOptions) satisfies z.ZodType<Change>;
export const changesSchema = z.array(changeSchema).min(1).max(40);

export const looseChangesSchema = z.array(z.discriminatedUnion("op", changeOptions.map(option => "page" in option.shape && option.shape.op.value !== "reset" ? option.extend({ page: pageId.optional() }) : option) as unknown as typeof changeOptions)).max(40);

export const lookFileSchema = z.object({ moneoLook: z.literal(1), look: lookSchema }).strict();
