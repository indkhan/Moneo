import type { CSSProperties } from "react";
import { Audio, Sequence, staticFile, useVideoConfig } from "remotion";
import voice from "./voice.json";
import { LINES, type LineId } from "./lines";
import { c, font, ramp, useB } from "./theme";
import { BEAT, VOICE_CUES } from "./timeline";

type Line = { seconds: number; words: { word: string; start: number; end: number }[]; level: number[] };
const data = voice as Record<LineId, Line>;

export const lineBeats = (id: LineId) => data[id].seconds / BEAT;

export function VoiceTrack() {
  const { fps } = useVideoConfig();
  return <>{VOICE_CUES.map(cue => <Sequence key={cue.id} from={Math.round(cue.at * BEAT * fps)} durationInFrames={Math.ceil((data[cue.id].seconds + 0.2) * fps)} name={`voice ${cue.id}`}>
    <Audio src={staticFile(`voice/${cue.id}.wav`)} volume={1.35} />
  </Sequence>)}</>;
}

export function level(id: LineId, at: number, t: number) {
  const seconds = (t - at) * BEAT;
  const levels = data[id].level;
  if (seconds < 0 || seconds >= data[id].seconds) return 0;
  return levels[Math.min(levels.length - 1, Math.floor(seconds * 60))] ?? 0;
}

export function speaking(id: LineId, at: number, t: number) {
  return t >= at && t < at + lineBeats(id);
}

function wordTimes(id: LineId) {
  const line = data[id];
  const shown = ("show" in LINES[id] ? (LINES[id] as { show: string }).show : LINES[id].text).split(" ");
  if (shown.length === line.words.length) return shown.map((word, i) => ({ word, start: line.words[i].start }));
  const heard = line.words.flatMap(w => { const chars = Math.max(1, w.word.length); return Array.from({ length: chars }, (_, k) => w.start + ((w.end - w.start) * k) / chars); });
  const total = shown.join(" ").length;
  let index = 0;
  return shown.map(word => { const start = heard[Math.min(heard.length - 1, Math.floor((index / total) * heard.length))]; index += word.length + 1; return { word, start }; });
}

export function Spoken({ id, at, style, lit = c.fg, dim = 0.18, accent, accentColor = c.lime }: { id: LineId; at: number; style?: CSSProperties; lit?: string; dim?: number; accent?: RegExp; accentColor?: string }) {
  const t = useB();
  const seconds = (t - at) * BEAT;
  return <span style={style}>
    {wordTimes(id).map((w, i) => {
      const p = ramp(seconds, w.start - 0.04, w.start + 0.12);
      const hot = accent?.test(w.word);
      return <span key={i} style={{ display: "inline-block", marginRight: "0.24em", color: hot && p > 0.5 ? accentColor : lit, opacity: dim + (1 - dim) * p, transform: `translateY(${(1 - p) * 10}px)`, filter: p < 1 ? `blur(${(1 - p) * 4}px)` : undefined }}>{w.word}</span>;
    })}
  </span>;
}

export function SpokenCaption({ id, at, from = at, until, kicker, x = 110, y = 820, size = 72, width = 1500, accent }: { id: LineId; at: number; from?: number; until?: number; kicker?: string; x?: number; y?: number; size?: number; width?: number; accent?: RegExp }) {
  const t = useB();
  const end = until ?? at + lineBeats(id) + 1;
  if (t < from - 0.3 || t > end + 0.5) return null;
  const out = ramp(t, end, end + 0.45);
  return <div style={{ position: "absolute", left: x, top: y, width, opacity: ramp(t, from - 0.3, from) * (1 - out), transform: `translateY(${-out * 30}px)` }}>
    <div style={{ position: "absolute", left: -34, top: 8, bottom: 8, width: 8, background: c.lime, borderRadius: 4, transformOrigin: "top", transform: `scaleY(${ramp(t, from - 0.3, from + 0.3)})` }} />
    {kicker && <div style={{ fontFamily: font.mono, fontSize: 26, letterSpacing: "0.16em", textTransform: "uppercase", color: c.lime, marginBottom: 12 }}>{kicker}</div>}
    <div style={{ fontFamily: font.display, fontWeight: 600, fontSize: size, letterSpacing: "-0.04em", color: c.fg, lineHeight: 1.06, textShadow: "0 4px 40px rgb(0 0 0 / .7)" }}><Spoken id={id} at={at} accent={accent} /></div>
  </div>;
}

export function Wave({ id, at, bars = 28, height = 40, color = c.ai, width = 6, gap = 5 }: { id: LineId; at: number; bars?: number; height?: number; color?: string; width?: number; gap?: number }) {
  const t = useB();
  return <div style={{ display: "flex", alignItems: "center", gap, height }}>
    {Array.from({ length: bars }, (_, i) => {
      const lag = (bars - 1 - i) * 0.035;
      const v = level(id, at, t - lag / BEAT * 1);
      const wobble = 0.5 + 0.5 * Math.sin(i * 1.7 + t * 3);
      return <div key={i} style={{ width, height: Math.max(width, height * Math.min(1, v * (0.6 + wobble * 0.6))), borderRadius: width, background: color, opacity: 0.45 + v * 0.55 }} />;
    })}
  </div>;
}

export function Mic({ id, at, until, label = "Listening…" }: { id: LineId; at: number; until: number; label?: string }) {
  const t = useB();
  const seconds = Math.max(0, (t - at) * BEAT);
  return <div style={{ display: "flex", alignItems: "center", gap: 18, opacity: ramp(t, at - 0.4, at) * (1 - ramp(t, until, until + 0.3)) }}>
    <span style={{ width: 14, height: 14, borderRadius: 7, background: c.danger, opacity: 0.6 + 0.4 * Math.sin(t * 8) }} />
    <span style={{ fontFamily: font.mono, fontSize: 22, color: c.fg }}>0:{String(Math.floor(seconds)).padStart(2, "0")}</span>
    <Wave id={id} at={at} bars={46} height={44} color={c.ai} width={5} gap={4} />
    <span style={{ fontFamily: font.sans, fontSize: 22, color: c.mutedFg }}>{label}</span>
  </div>;
}
