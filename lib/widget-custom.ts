export const PART_CHOICES = ["pin", "hide"] as const;
export type PartChoice = typeof PART_CHOICES[number];
export const CHART_TYPES = ["line", "area", "bar"] as const;
export type ChartType = typeof CHART_TYPES[number];
export const ACCENT_NAMES = ["green", "blue", "orange", "violet", "red", "grey"] as const;
export type Accent = typeof ACCENT_NAMES[number];
export const ACCENTS: Record<Accent, string> = {
  green: "var(--color-brand)", blue: "var(--color-chart-input)", orange: "var(--color-chart-output)",
  violet: "var(--color-ai)", red: "var(--color-danger)", grey: "var(--color-chart-out)",
};
export type WidgetCustom = { parts?: Partial<Record<string, PartChoice>>; chart?: ChartType; accent?: Accent };
export type HomeCustom = Partial<Record<string, WidgetCustom>>;

export const isChartType = (type: unknown): type is ChartType => CHART_TYPES.includes(type as ChartType);

function tidy({ parts, chart, accent }: WidgetCustom): WidgetCustom | undefined {
  const kept = parts && Object.keys(parts).length ? { parts } : {};
  const next = { ...kept, ...chart && { chart }, ...accent && { accent } };
  return Object.keys(next).length ? next : undefined;
}

export function keepParts(custom: WidgetCustom | undefined, ids: readonly string[]): WidgetCustom | undefined {
  if (!custom) return undefined;
  const parts = Object.fromEntries(Object.entries(custom.parts ?? {}).filter(([id]) => ids.includes(id)));
  return tidy({ ...custom, parts });
}

export function choosePart(custom: WidgetCustom | undefined, id: string, choice: PartChoice | null): WidgetCustom | undefined {
  const parts = { ...custom?.parts };
  if (choice) parts[id] = choice;
  else delete parts[id];
  return tidy({ ...custom, parts });
}

export const chooseLook = (custom: WidgetCustom | undefined, look: Pick<WidgetCustom, "chart" | "accent">) => tidy({ ...custom, ...look });

export function homeCustom(custom: HomeCustom, keys: readonly string[], known: Partial<Record<string, readonly string[]>>): HomeCustom {
  return Object.fromEntries(keys.flatMap(key => {
    const ids = known[key], kept = ids ? keepParts(custom[key], ids) : custom[key];
    return kept ? [[key, kept] as const] : [];
  }));
}
