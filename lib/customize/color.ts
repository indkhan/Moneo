export type Oklch = { l: number; c: number; h: number };
type RGB = [number, number, number];

export const HEX = /^#[0-9a-f]{6}$/i;
const toLinear = (value: number) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
const toGamma = (value: number) => value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;
const channels = (hex: string): RGB => [1, 3, 5].map(at => toLinear(parseInt(hex.slice(at, at + 2), 16) / 255)) as RGB;

export function toOklch(hex: string): Oklch {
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
export function contrast(a: string, b: string) {
  const first = luminance(a), second = luminance(b);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}
export const leastContrast = (color: string, surfaces: readonly string[]) => Math.min(...surfaces.map(surface => contrast(color, surface)));

export function readableOn(color: string, surfaces: readonly string[], ratio: number): string {
  if (leastContrast(color, surfaces) >= ratio) return color;
  const from = toOklch(color), white = leastContrast("#ffffff", surfaces) > leastContrast("#000000", surfaces);
  for (let step = 1; step <= 50; step++) {
    const share = step / 50, candidate = toHex({ l: from.l + ((white ? 1 : 0) - from.l) * share, c: from.c * (1 - share * 0.5), h: from.h });
    if (leastContrast(candidate, surfaces) >= ratio) return candidate;
  }
  return white ? "#ffffff" : "#000000";
}
