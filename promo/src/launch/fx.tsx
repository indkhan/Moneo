import type { CSSProperties, ReactNode } from "react";
import { AbsoluteFill, useCurrentFrame } from "remotion";
import { c, clamp, font, lerp, LINEAR, OUT, pop, ramp, seeded, useB } from "./theme";

export function Grain({ opacity = 0.07 }: { opacity?: number }) {
  const frame = useCurrentFrame();
  return <AbsoluteFill style={{ pointerEvents: "none", mixBlendMode: "overlay", opacity }}>
    <svg width="1920" height="1080">
      <filter id="grain"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed={frame % 12} stitchTiles="stitch" /><feColorMatrix type="saturate" values="0" /></filter>
      <rect width="1920" height="1080" filter="url(#grain)" />
    </svg>
  </AbsoluteFill>;
}

export function Vignette({ strength = 0.75 }: { strength?: number }) {
  return <AbsoluteFill style={{ pointerEvents: "none", background: `radial-gradient(ellipse 75% 70% at 50% 50%, transparent 55%, rgb(0 0 0 / ${strength}) 100%)` }} />;
}

export function Ambient({ lime = 0.1, ai = 0.12, speed = 1 }: { lime?: number; ai?: number; speed?: number }) {
  const t = useB() * speed;
  return <AbsoluteFill style={{ overflow: "hidden" }}>
    <div style={{ position: "absolute", width: 1500, height: 1500, left: 900 + Math.sin(t * 0.13) * 220, top: -700 + Math.cos(t * 0.11) * 160, background: `radial-gradient(circle, rgb(184 166 255 / ${ai}), transparent 62%)` }} />
    <div style={{ position: "absolute", width: 1500, height: 1500, left: -600 + Math.cos(t * 0.09) * 240, top: 100 + Math.sin(t * 0.12) * 180, background: `radial-gradient(circle, rgb(203 242 107 / ${lime}), transparent 62%)` }} />
  </AbsoluteFill>;
}

export function GridFloor({ opacity = 0.5, speed = 0.4, color = "rgb(255 255 255 / .06)" }: { opacity?: number; speed?: number; color?: string }) {
  const t = useB();
  return <AbsoluteFill style={{ perspective: 900, overflow: "hidden", opacity }}>
    <div style={{
      position: "absolute", left: -1920, right: -1920, top: 540, height: 2400, transformOrigin: "50% 0", transform: "rotateX(76deg)",
      backgroundImage: `linear-gradient(${color} 2px, transparent 2px), linear-gradient(90deg, ${color} 2px, transparent 2px)`,
      backgroundSize: "120px 120px", backgroundPosition: `0 ${(t * speed * 120) % 120}px`,
      maskImage: "linear-gradient(to bottom, transparent, black 25%, black 60%, transparent)",
    }} />
  </AbsoluteFill>;
}

export const LOGO_PATH = "M22 84 V24 L50 60 L78 24 V84";

export function Logo({ size, draw = 1, glow = 0.6, color = c.lime, tile = false }: { size: number; draw?: number; glow?: number; color?: string; tile?: boolean }) {
  const inner = <svg width={size} height={size} viewBox="0 0 100 100" style={{ overflow: "visible", filter: glow ? `drop-shadow(0 0 ${size * 0.08}px rgb(203 242 107 / ${glow}))` : undefined }}>
    <path d={LOGO_PATH} fill="none" stroke={color} strokeWidth={14} strokeLinecap="round" strokeLinejoin="round" pathLength={1} strokeDasharray={1} strokeDashoffset={1 - draw} />
  </svg>;
  if (!tile) return inner;
  return <div style={{ width: size, height: size, borderRadius: size * 0.5, background: c.lime, display: "grid", placeItems: "center" }}>
    <span style={{ fontFamily: font.display, fontWeight: 700, fontSize: size * 0.6, color: c.bg, marginTop: -size * 0.08 }}>m</span>
  </div>;
}

export function Shockwave({ at, x = 960, y = 540, color = c.lime, rings = 3, size = 1400 }: { at: number; x?: number; y?: number; color?: string; rings?: number; size?: number }) {
  const t = useB();
  if (t < at || t > at + 3) return null;
  return <AbsoluteFill style={{ pointerEvents: "none" }}>
    {Array.from({ length: rings }, (_, i) => {
      const p = ramp(t, at + i * 0.12, at + 1.6 + i * 0.2);
      const r = lerp(20, size * (1 - i * 0.18), p);
      return <div key={i} style={{ position: "absolute", left: x - r, top: y - r, width: r * 2, height: r * 2, borderRadius: "50%", border: `${lerp(10, 1, p)}px solid ${color}`, opacity: (1 - p) * (1 - i * 0.25) }} />;
    })}
  </AbsoluteFill>;
}

export function Burst({ at, x = 960, y = 540, count = 90, color = c.lime, spread = 900, seed = 3 }: { at: number; x?: number; y?: number; count?: number; color?: string; spread?: number; seed?: number }) {
  const t = useB();
  if (t < at || t > at + 4) return null;
  const random = seeded(seed);
  const parts = Array.from({ length: count }, () => ({ a: random() * Math.PI * 2, d: 0.25 + random() * 0.75, s: 2 + random() * 6, life: 1.2 + random() * 2, hue: random() }));
  return <AbsoluteFill style={{ pointerEvents: "none" }}>
    {parts.map((part, i) => {
      const p = ramp(t, at, at + part.life, OUT);
      const fade = 1 - ramp(t, at + part.life * 0.4, at + part.life, LINEAR);
      const dist = spread * part.d * p;
      return <div key={i} style={{ position: "absolute", left: x + Math.cos(part.a) * dist, top: y + Math.sin(part.a) * dist + p * p * 80, width: part.s, height: part.s, borderRadius: "50%", background: part.hue > 0.8 ? c.ai : part.hue > 0.6 ? "#fff" : color, opacity: fade, boxShadow: `0 0 ${part.s * 3}px ${color}` }} />;
    })}
  </AbsoluteFill>;
}

export function Flash({ at, beats = 0.35, color = "#fff", max = 1 }: { at: number; beats?: number; color?: string; max?: number }) {
  const t = useB();
  if (t < at || t > at + beats) return null;
  return <AbsoluteFill style={{ background: color, opacity: max * (1 - ramp(t, at, at + beats, LINEAR)), pointerEvents: "none" }} />;
}

export function Letters({ text, at, step = 0.04, beats = 0.6, style, blur = 18, rise = 60 }: { text: string; at: number; step?: number; beats?: number; style?: CSSProperties; blur?: number; rise?: number }) {
  const t = useB();
  return <span style={{ display: "inline-block", whiteSpace: "pre", ...style }}>
    {[...text].map((ch, i) => {
      const p = ramp(t, at + i * step, at + i * step + beats);
      return <span key={i} style={{ display: "inline-block", opacity: clamp(p * 1.6), transform: `translateY(${(1 - p) * rise}px) rotate(${(1 - p) * 8}deg)`, filter: `blur(${(1 - p) * blur}px)` }}>{ch}</span>;
    })}
  </span>;
}

export function Words({ text, at, step = 0.12, beats = 0.5, style, highlight }: { text: string; at: number; step?: number; beats?: number; style?: CSSProperties; highlight?: (word: string, index: number) => CSSProperties | undefined }) {
  const t = useB();
  return <span style={style}>
    {text.split(" ").map((word, i) => {
      const p = ramp(t, at + i * step, at + i * step + beats);
      return <span key={i} style={{ display: "inline-block", marginRight: "0.25em", opacity: p, transform: `translateY(${(1 - p) * 24}px)`, filter: `blur(${(1 - p) * 8}px)`, ...highlight?.(word, i) }}>{word}</span>;
    })}
  </span>;
}

export function Typed({ text, from, to, caret = true, reserve = false, style }: { text: string; from: number; to: number; caret?: boolean; reserve?: boolean; style?: CSSProperties }) {
  const t = useB();
  const shown = Math.round(text.length * ramp(t, from, to, LINEAR));
  const blink = Math.floor(t * 2) % 2 === 0 || (t > from && t < to);
  return <span style={style}>{text.slice(0, shown)}{caret && <span style={{ display: "inline-block", width: "0.08em", height: "1.05em", marginLeft: "0.04em", marginRight: "-0.12em", verticalAlign: "-0.15em", background: c.lime, opacity: blink ? 1 : 0 }} />}{reserve && <span style={{ color: "transparent" }}>{text.slice(shown)}</span>}</span>;
}

export function Odometer({ value, decimals = 2, prefix = "€", size, color = c.fg, centsColor = c.subtle, weight = 600 }: { value: number; decimals?: number; prefix?: string; size: number; color?: string; centsColor?: string; weight?: number }) {
  const minor = Math.max(0, value);
  const whole = Math.floor(minor / 10 ** decimals);
  const digits = String(Math.max(1, whole)).length;
  const columns: ReactNode[] = [];
  const total = digits + decimals;
  for (let pos = total - 1; pos >= 0; pos--) {
    const v = minor / 10 ** pos;
    const digit = v % 10;
    const settled = Math.floor(digit) + clamp((digit % 1 - 0.85) / 0.15) ;
    const isCents = pos < decimals;
    const scale = isCents ? 0.42 : 1;
    const h = size * scale * 1.0;
    columns.push(<span key={pos} style={{ display: "inline-block", height: h, overflow: "hidden", verticalAlign: isCents ? "top" : "bottom", marginTop: isCents ? size * 0.1 : 0 }}>
      <span style={{ display: "block", transform: `translateY(${-settled * h}px)` }}>
        {Array.from({ length: 11 }, (_, n) => <span key={n} style={{ display: "block", height: h, lineHeight: `${h}px`, fontSize: size * scale, color: isCents ? centsColor : color }}>{n % 10}</span>)}
      </span>
    </span>);
    if (!isCents && pos > decimals && (pos - decimals) % 3 === 0) columns.push(<span key={`g${pos}`} style={{ fontSize: size, lineHeight: `${size}px`, color }}>,</span>);
    if (pos === decimals && decimals > 0) columns.push(<span key="dot" style={{ fontSize: size * 0.42, lineHeight: `${size * 0.42}px`, verticalAlign: "top", marginTop: size * 0.1, color: centsColor }}>.</span>);
  }
  return <span style={{ fontFamily: font.display, fontWeight: weight, letterSpacing: "-0.05em", whiteSpace: "nowrap", display: "inline-flex", alignItems: "flex-start", lineHeight: 1, fontVariantNumeric: "tabular-nums" }}>
    <span style={{ fontSize: size, lineHeight: `${size}px`, color, marginRight: size * 0.04 }}>{prefix}</span>{columns}
  </span>;
}

export function Caption({ at, until, kicker, text, x = 110, y = 900, size = 72, width }: { at: number; until: number; kicker?: string; text: string; x?: number; y?: number; size?: number; width?: number }) {
  const t = useB();
  if (t < at - 0.1 || t > until + 0.5) return null;
  const out = ramp(t, until, until + 0.45);
  return <div style={{ position: "absolute", left: x, top: y, transform: `translateY(${-out * 30}px)`, opacity: 1 - out }}>
    <div style={{ position: "absolute", left: -34, top: 8, width: 8, height: (kicker ? 64 : 0) + size * 1.1 * (width ? 2 : 1), background: c.lime, borderRadius: 4, transformOrigin: "top", transform: `scaleY(${ramp(t, at, at + 0.5)})` }} />
    {kicker && <div style={{ fontFamily: font.mono, fontSize: 26, letterSpacing: "0.16em", textTransform: "uppercase", color: c.lime, marginBottom: 12, opacity: ramp(t, at, at + 0.3) }}>{kicker}</div>}
    <div style={{ fontFamily: font.display, fontWeight: 600, fontSize: size, letterSpacing: "-0.04em", color: c.fg, lineHeight: 1.05, maxWidth: width, textShadow: "0 4px 40px rgb(0 0 0 / .7)" }}><Words text={text} at={at + 0.1} step={0.07} /></div>
  </div>;
}

export function Cursor({ x, y, press = 0 }: { x: number; y: number; press?: number }) {
  return <div style={{ position: "absolute", left: x, top: y, transform: `scale(${1 - press * 0.18})`, transformOrigin: "0 0", filter: "drop-shadow(0 6px 14px rgb(0 0 0 / .6))", zIndex: 50 }}>
    <svg width="44" height="52" viewBox="0 0 22 26"><path d="M2 1 L2 21 L7.5 16 L11 24 L14.5 22.5 L11 15 L18.5 15 Z" fill="#fff" stroke="#111" strokeWidth="1.4" strokeLinejoin="round" /></svg>
  </div>;
}

export function Ripple({ at, x, y, color = c.lime }: { at: number; x: number; y: number; color?: string }) {
  const t = useB();
  if (t < at || t > at + 1.2) return null;
  const p = ramp(t, at, at + 1.1);
  const r = lerp(6, 90, p);
  return <div style={{ position: "absolute", left: x - r, top: y - r, width: r * 2, height: r * 2, borderRadius: "50%", border: `3px solid ${color}`, opacity: 1 - p, zIndex: 49 }} />;
}

export function Spinner({ size = 26, color = c.ai }: { size?: number; color?: string }) {
  const t = useB();
  return <svg width={size} height={size} viewBox="0 0 24 24" style={{ transform: `rotate(${t * 520}deg)` }}><circle cx="12" cy="12" r="9" fill="none" stroke={color} strokeWidth="2.6" strokeDasharray="40 60" strokeLinecap="round" /></svg>;
}

export function Check({ size = 26, p = 1, color = c.lime }: { size?: number; p?: number; color?: string }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" style={{ transform: `scale(${lerp(0.4, 1, p)})`, opacity: clamp(p * 3) }}>
    <circle cx="12" cy="12" r="10" fill="none" stroke={color} strokeWidth="2" />
    <path d="M7 12.5 L10.5 16 L17 9" fill="none" stroke={color} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" pathLength={1} strokeDasharray={1} strokeDashoffset={1 - p} />
  </svg>;
}

export function Sparkle({ size = 28, color = c.ai }: { size?: number; color?: string }) {
  return <svg width={size} height={size} viewBox="0 0 24 24"><path d="M12 2 C13 8 16 11 22 12 C16 13 13 16 12 22 C11 16 8 13 2 12 C8 11 11 8 12 2 Z" fill={color} /></svg>;
}

export function Pop({ at, from = 0.6, beats = 0.6, style, children }: { at: number; from?: number; beats?: number; style?: CSSProperties; children: ReactNode }) {
  const t = useB();
  return <div style={{ ...style, opacity: ramp(t, at, at + 0.15), transform: `${style?.transform ?? ""} scale(${lerp(from, 1, pop(t, at, beats))})` }}>{children}</div>;
}

export function Rise({ at, by = 50, beats = 0.7, style, children }: { at: number; by?: number; beats?: number; style?: CSSProperties; children: ReactNode }) {
  const t = useB();
  const p = ramp(t, at, at + beats);
  return <div style={{ ...style, opacity: ramp(t, at, at + beats * 0.4), transform: `translateY(${(1 - p) * by}px)`, filter: `blur(${(1 - p) * 6}px)` }}>{children}</div>;
}

export function Panel({ style, children, glow }: { style?: CSSProperties; children?: ReactNode; glow?: string }) {
  return <div style={{ background: c.card, border: `1px solid ${c.border}`, borderRadius: 28, boxShadow: `0 40px 120px rgb(0 0 0 / .55)${glow ? `, 0 0 0 1px ${glow}, 0 0 80px ${glow}` : ""}`, ...style }}>{children}</div>;
}

export function Chip({ children, color = c.lime, bg, style }: { children: ReactNode; color?: string; bg?: string; style?: CSSProperties }) {
  return <span style={{ display: "inline-flex", alignItems: "center", gap: 10, padding: "8px 18px", borderRadius: 999, border: `1px solid ${bg ? "transparent" : c.border}`, background: bg, color, fontFamily: font.mono, fontSize: 22, ...style }}>{children}</span>;
}

export function WhipOut({ at, beats = 0.6, dir = -1, children }: { at: number; beats?: number; dir?: number; children: ReactNode }) {
  const t = useB();
  const p = ramp(t, at, at + beats, x => x * x * x);
  return <AbsoluteFill style={{ transform: `translateX(${dir * p * 2200}px) skewX(${dir * p * -12}deg)`, filter: p > 0 ? `blur(${p * 40}px)` : undefined, opacity: 1 - ramp(t, at + beats * 0.7, at + beats, LINEAR) }}>{children}</AbsoluteFill>;
}

export function WhipIn({ beats = 0.6, dir = 1, children }: { beats?: number; dir?: number; children: ReactNode }) {
  const t = useB();
  const p = 1 - ramp(t, 0, beats);
  return <AbsoluteFill style={{ transform: `translateX(${dir * p * 1800}px) skewX(${dir * p * -10}deg)`, filter: p > 0.01 ? `blur(${p * 30}px)` : undefined }}>{children}</AbsoluteFill>;
}
