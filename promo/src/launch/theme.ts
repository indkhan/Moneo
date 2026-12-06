import { Easing, interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { loadFont as loadDisplay } from "@remotion/google-fonts/BricolageGrotesque";
import { loadFont as loadSans } from "@remotion/google-fonts/Geist";
import { loadFont as loadMono } from "@remotion/google-fonts/GeistMono";
import { BEAT } from "./timeline";

const display = loadDisplay("normal", { weights: ["400", "500", "600", "700", "800"], subsets: ["latin"] }).fontFamily;
const sans = loadSans("normal", { weights: ["400", "500", "600", "700"], subsets: ["latin"] }).fontFamily;
const mono = loadMono("normal", { weights: ["400", "500", "600"], subsets: ["latin"] }).fontFamily;

export const font = { display, sans, mono };

export const c = {
  bg: "#0f1011",
  ink: "#08090a",
  card: "#16171a",
  muted: "#1d1e22",
  border: "#24262a",
  input: "#2a2c30",
  fg: "#eeece6",
  mutedFg: "#a3a39e",
  subtle: "#85867f",
  lime: "#cbf26b",
  limeDeep: "#9cc23a",
  ai: "#b8a6ff",
  aiSoft: "#1a1922",
  aiBorder: "#3d3760",
  danger: "#ff7a6b",
  warning: "#ff9a76",
  chartIn: "#3987e5",
  chartOut: "#5b5d62",
};

export const OUT = Easing.bezier(0.16, 1, 0.3, 1);
export const IN = Easing.bezier(0.7, 0, 0.84, 0);
export const SNAP = Easing.bezier(0.85, 0, 0.15, 1);
export const BACK = Easing.bezier(0.34, 1.56, 0.64, 1);
export const LINEAR = (x: number) => x;

export function useB() {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return frame / fps / BEAT;
}

export const ramp = (t: number, from: number, to: number, easing: (x: number) => number = OUT) =>
  interpolate(t, [from, to], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing });
export const pop = (t: number, at: number, beats = 0.6) => ramp(t, at, at + beats, BACK);
export const lerp = (a: number, b: number, p: number) => a + (b - a) * p;
export const clamp = (x: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
export const window01 = (t: number, from: number, to: number, fade = 0.25) => ramp(t, from, from + fade) * (1 - ramp(t, to - fade, to, IN));

export function shake(t: number, at: number, size = 14, beats = 0.8) {
  if (t < at) return [0, 0] as const;
  const left = 1 - ramp(t, at, at + beats, LINEAR);
  return [Math.sin(t * 71) * size * left, Math.cos(t * 53) * size * left] as const;
}

export function seeded(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

const eur = new Intl.NumberFormat("en-IE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const money = (minor: number) => `${minor < 0 ? "−" : ""}€${eur.format(Math.abs(minor) / 100)}`;
export const moneyPlain = (minor: number) => eur.format(Math.abs(minor) / 100);
