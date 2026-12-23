import type { Look } from "./document";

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
