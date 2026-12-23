import { z } from "zod";

const path = z.string().regex(/^[a-zA-Z_][\w]*(\.[\w]+)*$/).max(200);
const field = z.string().regex(/^[\w]+(\.[\w]+)*$/).max(100);
const tone = z.enum(["positive", "negative", "neutral"]).optional();
const text = z.string().max(120);

export const PRESETS = {
  stat: { description: "One big figure with a label and an optional note line, e.g. spent this month.",
    config: z.object({ label: text, value: path, note: path.optional(), noteText: text.optional(), tone }).strict() },
  stat_row: { description: "Two to four figures side by side, e.g. income / spending / net.",
    config: z.object({ items: z.array(z.object({ label: text, value: path, tone }).strict()).min(2).max(4) }).strict() },
  bar_list: { description: "A ranked list with a bar per row, e.g. spending by category or top merchants.",
    config: z.object({ rows: path, label: field, value: field, amount: field, limit: z.number().int().min(1).max(50).default(12), headline: path.optional() }).strict() },
  trend: { description: "A headline figure over a line, area or bar chart of a series, e.g. monthly spending. With currency set, amount must be a minor-unit field (e.g. total_minor).",
    config: z.object({ rows: path, label: field, amount: field, kind: z.enum(["line", "area", "bar"]).default("area"), headline: path.optional(), caption: text.optional(), currency: z.string().regex(/^[A-Z]{3}$/).optional() }).strict() },
  progress: { description: "Progress bars toward targets, e.g. savings goals or budgets.",
    config: z.object({ rows: path, label: field, current: field, target: field, note: field.optional(), limit: z.number().int().min(1).max(20).default(6) }).strict() },
  list: { description: "A compact list of items with a trailing value, e.g. upcoming bills or recent transactions.",
    config: z.object({ rows: path, primary: field, secondary: field.optional(), trailing: field, limit: z.number().int().min(1).max(50).default(12) }).strict() },
} as const;
export type PresetName = keyof typeof PRESETS;
const PRESET_SUGGESTED: Record<PresetName, { w: number; h: number; why: string }> = {
  stat: { w: 4, h: 3, why: "one figure needs little room" },
  stat_row: { w: 6, h: 3, why: "the figures sit side by side" },
  bar_list: { w: 4, h: 6, why: "a ranked list reads best tall and narrow" },
  trend: { w: 6, h: 4, why: "the chart needs width" },
  progress: { w: 4, h: 4, why: "a few bars toward their targets" },
  list: { w: 4, h: 6, why: "a list reads best tall and narrow" },
};
export const PRESET_NAMES = Object.keys(PRESETS) as [PresetName, ...PresetName[]];
export const PRESET_GUIDE = PRESET_NAMES.map(name => `- ${name}: ${PRESETS[name].description}`).join("\n");

const HELPERS = `
const get = (from: any, path?: string) => path ? path.split(".").reduce((value, key) => value == null ? undefined : value[key], from) : undefined;
const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (text: string) => { const parts = /^\\d{4}-(\\d\\d)-(\\d\\d)$/.exec(text); return parts ? Number(parts[2]) + " " + months[Number(parts[1]) - 1] : text; };
const show = (value: any) => value == null ? "–" : typeof value === "object" ? (value.formatted ?? value.valueFormatted ?? JSON.stringify(value)) : day(String(value));
const clip = (value: string, most: number) => value.length > most ? value.slice(0, most - 1) + "…" : value;
const num = (value: any) => { const n = Number(value); return Number.isFinite(n) ? n : 0; };
const toneOf = (tone?: string) => tone === "positive" || tone === "negative" ? tone : undefined;
const rowsOf = (data: any, path: string) => { const rows = get(data, path); return Array.isArray(rows) ? rows : []; };
const empty = <Kit.Part id="empty" priority="always"><p className="text-sm text-muted-foreground">Nothing to show yet.</p></Kit.Part>;
const Controls = ({ params }: { params?: Record<string, string> }) => { const names = Object.keys(params ?? {}); return names.length ? <Kit.Part id="controls" priority="always"><div className="flex justify-end gap-1.5">{names.map(name => <Kit.Param key={name} name={name} />)}</div></Kit.Part> : null; };
`;

const TEMPLATES: Record<PresetName, string> = {
  stat: `export default function Card({ data }) {
  const note = config.note ? show(get(data, config.note)) : config.noteText;
  return [<Kit.Part id="figure" priority="always"><Kit.Stat label={clip(config.label, 80)} value={clip(show(get(data, config.value)), 60)} tone={toneOf(config.tone)} note={note && clip(note, 120)} /></Kit.Part>];
}`,
  stat_row: `export default function Card({ data }) {
  return [<Kit.Part id="figures" priority="always"><Kit.Columns>{config.items.map(item =>
    <Kit.Stat key={item.label} label={clip(item.label, 80)} value={clip(show(get(data, item.value)), 60)} tone={toneOf(item.tone)} />)}</Kit.Columns></Kit.Part>];
}`,
  bar_list: `export default function Card({ data }) {
  const rows = rowsOf(data, config.rows).slice(0, config.limit);
  const max = Math.max(1, ...rows.map(row => Math.abs(num(get(row, config.amount)))));
  return [
    config.headline ? <Kit.Part id="headline" priority="always"><Kit.Stat value={clip(show(get(data, config.headline)), 60)} /></Kit.Part> : null,
    <Kit.Part id="rows" priority="always" grow><Kit.List mode="breakdown" rows={rows.map(row => ({ label: clip(show(get(row, config.label)), 120), value: clip(show(get(row, config.value)), 60), share: Math.abs(num(get(row, config.amount))) / max }))} /></Kit.Part>,
  ];
}`,
  trend: `export default function Card({ data }) {
  const rows = rowsOf(data, config.rows);
  const caption = config.caption && clip(config.caption, 120);
  return [
    config.headline ? <Kit.Part id="headline" priority="always"><Kit.Stat value={clip(show(get(data, config.headline)), 60)} note={caption} /></Kit.Part>
      : caption ? <Kit.Part id="caption" priority="always"><p className="text-xs text-muted-foreground">{caption}</p></Kit.Part> : null,
    rows.length ? <Kit.Part id="chart" priority={config.headline ? "room" : "always"} grow min={90}><Kit.Chart type={config.kind} currency={config.currency} minor={!!config.currency}
      labels={rows.map(row => clip(show(get(row, config.label)), 80))} series={[{ name: clip(config.caption ?? "Value", 80), values: rows.map(row => num(get(row, config.amount))) }]} /></Kit.Part> : empty,
  ];
}`,
  progress: `export default function Card({ data }) {
  const rows = rowsOf(data, config.rows).slice(0, config.limit);
  if (!rows.length) return [empty];
  return rows.map((row, index) => {
    const current = num(get(row, config.current)), target = Math.max(1, num(get(row, config.target)));
    const share = Math.min(100, Math.max(0, current / target * 100));
    return <Kit.Part id={"row" + index} label={clip(show(get(row, config.label)).trim(), 40) || undefined} priority={index ? "room" : "always"}><Kit.Progress label={clip(show(get(row, config.label)), 80)} current={current} target={target}
      text={config.note ? clip(show(get(row, config.note)), 80) : Math.round(share) + "%"} /></Kit.Part>;
  });
}`,
  list: `export default function Card({ data }) {
  const rows = rowsOf(data, config.rows).slice(0, config.limit);
  return [<Kit.Part id="rows" priority="always" grow><Kit.List mode="feed" rows={rows.map(row => ({ label: clip(show(get(row, config.primary)), 120),
    sub: config.secondary ? clip(show(get(row, config.secondary)), 120) : undefined, value: clip(show(get(row, config.trailing)), 60) }))} /></Kit.Part>];
}`,
};

export function presetSource(preset: PresetName, config: unknown) {
  const parsed = PRESETS[preset].config.parse(config);
  const body = TEMPLATES[preset].replace("export default function Card(", "function Body(");
  return `const config = ${JSON.stringify(parsed)};\nexport const suggested = ${JSON.stringify(PRESET_SUGGESTED[preset])};\n${HELPERS}\n${body}\nexport default function Card(props) {
  return <>{Controls(props)}{Body(props)}</>;
}\n`;
}

export function presetRows(config: Record<string, unknown>, data: Record<string, unknown>) {
  if (typeof config.rows !== "string") return null;
  const rows = at(data, config.rows);
  if (!Array.isArray(rows)) return null;
  return `${config.rows} has ${rows.length} ${rows.length === 1 ? "row" : "rows"}${typeof config.limit === "number" ? `; the full view shows up to ${config.limit}` : ""}. Today shows the rows that fit at its size.`;
}

const BINDINGS: Record<PresetName, { display: string[]; numeric: string[]; top: string[] }> = {
  stat: { display: [], numeric: [], top: ["value", "note"] },
  stat_row: { display: [], numeric: [], top: ["items.value"] },
  bar_list: { display: ["label", "value"], numeric: ["amount"], top: ["headline"] },
  trend: { display: ["label"], numeric: ["amount"], top: ["headline"] },
  progress: { display: ["label", "note"], numeric: ["current", "target"], top: [] },
  list: { display: ["primary", "secondary", "trailing"], numeric: [], top: [] },
};
const MINOR = /(_minor|Minor)$/;
const at = (from: unknown, path: string) => path.split(".").reduce<unknown>((value, key) => value == null ? undefined : (value as Record<string, unknown>)[key], from);

export function checkPresetBindings(preset: PresetName, config: Record<string, unknown>, data: Record<string, unknown>) {
  const errors: string[] = [];
  const { display, numeric, top } = BINDINGS[preset];
  const shownTop = top.flatMap(key => key === "items.value" ? ((config.items as { value: string }[]) ?? []).map(item => item.value) : config[key] ? [config[key] as string] : []);
  for (const path of shownTop) {
    if (MINOR.test(path)) errors.push(`${path} is in minor units (cents); show its Formatted / _formatted field instead`);
    else if (at(data, path) === undefined && !(at(data, path.split(".")[0]) as { error?: unknown } | undefined)?.error) errors.push(`${path} is not in the data`);
  }
  if (typeof config.rows === "string") {
    const rows = at(data, config.rows);
    if (rows === undefined) errors.push(`rows: ${config.rows} is not in the data`);
    else if (!Array.isArray(rows)) errors.push(`rows: ${config.rows} is not a list`);
    else if (rows.length) {
      for (const key of display) if (typeof config[key] === "string" && MINOR.test(config[key] as string)) errors.push(`${key}: ${config[key]} is in minor units (cents); use its Formatted / _formatted field`);
      for (const key of [...display, ...numeric]) if (typeof config[key] === "string" && rows.every(row => at(row, config[key] as string) === undefined)) errors.push(`${key}: no row has ${config[key]}`);
      for (const key of numeric) if (typeof config[key] === "string" && !rows.some(row => Number.isFinite(Number(at(row, config[key] as string))) && at(row, config[key] as string) !== null)) errors.push(`${key}: ${config[key]} is not a number in the rows`);
    }
  }
  return errors;
}
