import { AbsoluteFill } from "remotion";
import { Flash, Words } from "../fx";
import { c, clamp, font, IN, lerp, LINEAR, pop, ramp, seeded, SNAP, useB } from "../theme";
import { WALL_STEP, WALL_WORDS } from "../timeline";

const WORDS_END = WALL_WORDS.length * WALL_STEP;
const STREAKS = (() => { const random = seeded(5); return Array.from({ length: 70 }, () => ({ a: random() * Math.PI * 2, o: random(), len: 60 + random() * 200, lime: random() > 0.6 })); })();

function Tunnel({ t }: { t: number }) {
  return <AbsoluteFill>
    {Array.from({ length: 7 }, (_, i) => {
      const z = ((t * 0.9 + i / 7) % 1);
      const s = Math.pow(z, 2.4) * 3.2;
      return <div key={i} style={{ position: "absolute", left: 960 - 900 * s, top: 540 - 500 * s, width: 1800 * s, height: 1000 * s, border: `${Math.max(1, 3 * s)}px solid rgb(203 242 107 / ${0.5 * z * (1 - z) * 4 * 0.5})`, borderRadius: 40 * s }} />;
    })}
    <svg width="1920" height="1080" style={{ position: "absolute", inset: 0 }}>
      {STREAKS.map((streak, i) => {
        const z = (t * 1.6 + streak.o) % 1;
        const d0 = 80 + Math.pow(z, 2) * 1300, d1 = d0 + streak.len * z;
        return <line key={i} x1={960 + Math.cos(streak.a) * d0} y1={540 + Math.sin(streak.a) * d0} x2={960 + Math.cos(streak.a) * d1} y2={540 + Math.sin(streak.a) * d1} stroke={streak.lime ? c.lime : "#fff"} strokeWidth={1 + z * 3} opacity={z * 0.7} strokeLinecap="round" />;
      })}
    </svg>
  </AbsoluteFill>;
}

function Flicker({ t }: { t: number }) {
  const index = Math.min(WALL_WORDS.length - 1, Math.floor(t / WALL_STEP));
  const age = (t - index * WALL_STEP) / WALL_STEP;
  const word = WALL_WORDS[index];
  const punch = 1 - ramp(age, 0, 0.35);
  const size = Math.min(210, 2700 / word.length);
  const split = punch * 14;
  const style = { position: "absolute" as const, fontFamily: font.display, fontWeight: 800, fontSize: size, letterSpacing: "-0.055em", whiteSpace: "nowrap" as const };
  return <AbsoluteFill style={{ display: "grid", placeItems: "center", transform: `scale(${1 + punch * 0.25}) rotate(${(index % 2 ? 1 : -1) * punch * 3}deg)` }}>
    <div style={{ ...style, color: "#ff3b6b", opacity: 0.7, transform: `translateX(${split}px)`, mixBlendMode: "screen" }}>{word}</div>
    <div style={{ ...style, color: "#3bd0ff", opacity: 0.7, transform: `translateX(${-split}px)`, mixBlendMode: "screen" }}>{word}</div>
    <div style={{ ...style, color: index % 3 === 1 ? c.lime : c.fg }}>{word}</div>
    <div style={{ position: "absolute", bottom: 120, ...{ fontFamily: font.mono, fontSize: 26, letterSpacing: "0.2em", color: c.subtle } }}>{String(index + 1).padStart(2, "0")} / {WALL_WORDS.length}</div>
  </AbsoluteFill>;
}

function Grid({ t }: { t: number }) {
  const at = WORDS_END;
  const pull = ramp(t, at, at + 3, SNAP);
  const tilt = ramp(t, at + 1, 16, LINEAR);
  return <AbsoluteFill style={{ perspective: 2000 }}>
    <div style={{ position: "absolute", left: 960 - 836, top: 540 - 396 + 60, width: 1672, height: 792, display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 24, transform: `scale(${lerp(2.6, 0.82, pull)}) rotateX(${lerp(0, 18, tilt)}deg) rotateZ(${lerp(0, -4, tilt)}deg)`, transformStyle: "preserve-3d", filter: `blur(${(1 - ramp(t, at, at + 1.2)) * 10}px)` }}>
      {WALL_WORDS.map((word, i) => {
        const p = pop(t, at + 0.15 + i * 0.05, 0.6);
        const wave = Math.max(0, Math.sin((t - at) * 3 - (i % 4) * 0.6 - Math.floor(i / 4) * 0.6));
        return <div key={word} style={{ borderRadius: 26, border: `1px solid ${wave > 0.85 ? "#4d6320" : c.border}`, background: `rgb(${lerp(22, 30, wave)} ${lerp(23, 36, wave)} ${lerp(26, 18, wave)})`, padding: "24px 28px", display: "flex", flexDirection: "column", justifyContent: "space-between", opacity: clamp(p * 2), transform: `translateZ(${wave * 40}px) scale(${lerp(0.7, 1, p)})`, boxShadow: wave > 0.85 ? "0 0 60px rgb(203 242 107 / .18)" : undefined }}>
          <span style={{ fontFamily: font.mono, fontSize: 18, color: wave > 0.6 ? c.lime : c.subtle }}>{String(i + 1).padStart(2, "0")}</span>
          <span style={{ fontFamily: font.display, fontWeight: 600, fontSize: 44, letterSpacing: "-0.035em", color: c.fg, lineHeight: 1 }}>{word}</span>
        </div>;
      })}
    </div>
  </AbsoluteFill>;
}

export function Wall() {
  const t = useB();
  const words = t < WORDS_END;
  const out = ramp(t, 15.4, 16, IN);
  return <AbsoluteFill style={{ background: c.ink, overflow: "hidden" }}>
    {words && <Tunnel t={t} />}
    {words && <Flicker t={t} />}
    {!words && <AbsoluteFill style={{ opacity: 1 - out, transform: `translateY(${out * -300}px)` }}>
      <Grid t={t} />
      <AbsoluteFill style={{ background: "linear-gradient(180deg, rgb(8 9 10 / .95) 0%, rgb(8 9 10 / .5) 22%, transparent 40%)" }} />
      <div style={{ position: "absolute", left: 0, right: 0, top: 70, textAlign: "center", fontFamily: font.display, fontWeight: 700, fontSize: 104, letterSpacing: "-0.05em", color: c.fg }}>
        <Words text="All of it. On your computer." at={WORDS_END + 1.4} step={0.12} highlight={(_, i) => i >= 3 ? { color: c.lime } : undefined} />
      </div>
    </AbsoluteFill>}
    <Flash at={0} beats={0.6} color="#fff" max={1} />
    <Flash at={WORDS_END} beats={0.4} color={c.lime} max={0.5} />
  </AbsoluteFill>;
}
