import type { ReactNode } from "react";
import { AbsoluteFill } from "remotion";
import { ArrowUp, Mic, Phone, PhoneOff, X } from "lucide-react";
import { Ambient, Caption, Check, Flash, Spinner } from "../fx";
import { c, clamp, font, lerp, LINEAR, pop, ramp, SNAP, useB } from "../theme";
import { CALL } from "../timeline";
import { mono, sans } from "../ui";

const SAID = "How much did I spend on groceries this month, what do my subscriptions cost a year, and am I on track for Japan?";
const TASKS = [
  { title: "Groceries this month", working: "Adding up 14 trips", done: "€312.47 across 14 trips", big: "€312.47", label: "on groceries in November" },
  { title: "Subscriptions per year", working: "Finding recurring charges", done: "€503.52 a year · 4 subscriptions", big: "€503.52", label: "a year on Spotify, Netflix, YouTube & iCloud+" },
  { title: "Japan goal check", working: "Projecting your savings to April", done: "On track · €3,180 of €4,500", big: "On track", label: "for Japan, with €330 a month until April" },
];
const PHONE = { x: 1180, y: 70, w: 470, h: 960 };

const voice = (t: number) => {
  const speaking = t > CALL.words[0] && t < CALL.words[1] ? 1 : t > CALL.done[0] && t < 14 ? 0.8 : 0.1;
  return speaking * (0.35 + 0.65 * Math.abs(Math.sin(t * 9.3) * Math.sin(t * 3.7 + 1) * Math.cos(t * 1.9)));
};

function Orb({ t, size }: { t: number; size: number }) {
  const amp = voice(t);
  return <div style={{ position: "relative", width: size, height: size }}>
    {[0, 1, 2].map(i => {
      const s = 1 + amp * (0.25 + i * 0.22) + Math.sin(t * 3 + i) * 0.02;
      return <div key={i} style={{ position: "absolute", inset: 0, borderRadius: "50%", border: `2px solid rgb(203 242 107 / ${0.5 - i * 0.14})`, transform: `scale(${s})` }} />;
    })}
    <div style={{ position: "absolute", inset: size * 0.08, borderRadius: "50%", background: "radial-gradient(circle at 35% 30%, #effcc4, #cbf26b 45%, #9cc23a 100%)", boxShadow: `0 0 ${80 + amp * 120}px rgb(203 242 107 / ${0.35 + amp * 0.3})`, transform: `scale(${1 + amp * 0.06})` }} />
  </div>;
}

function PhoneShell({ children }: { children: ReactNode }) {
  return <div style={{ position: "absolute", left: PHONE.x, top: PHONE.y, width: PHONE.w, height: PHONE.h, borderRadius: 64, background: "#050506", padding: 12, boxSizing: "border-box", boxShadow: "0 0 0 2px #2c2e33, 0 60px 160px rgb(0 0 0 / .7), 0 0 120px rgb(203 242 107 / .08)" }}>
    <div style={{ position: "relative", width: "100%", height: "100%", borderRadius: 52, overflow: "hidden", background: c.bg }}>{children}
      <div style={{ position: "absolute", left: "50%", top: 14, width: 120, height: 34, marginLeft: -60, borderRadius: 20, background: "#000" }} />
    </div>
  </div>;
}

function Task({ t, i }: { t: number; i: number }) {
  const task = TASKS[i];
  const p = pop(t, CALL.tasks[i], 0.5);
  const done = ramp(t, CALL.done[i], CALL.done[i] + 0.4);
  return <div style={{ display: "flex", alignItems: "center", gap: 16, padding: "16px 18px", borderRadius: 22, border: `1px solid ${done ? "#3b4a1e" : c.border}`, background: done ? "#161b0f" : c.card, opacity: clamp(p * 2), transform: `translateY(${(1 - p) * 40}px)`, marginBottom: 12 }}>
    {done > 0 ? <Check size={28} p={done} /> : <Spinner size={28} />}
    <div style={{ flex: 1 }}>
      <div style={sans(20, c.fg, 600)}>{task.title}</div>
      <div style={{ ...sans(16, done ? c.lime : c.mutedFg), marginTop: 3 }}>{done > 0.5 ? task.done : task.working}</div>
    </div>
    {done === 0 && <X size={20} color={c.subtle} />}
  </div>;
}

function CallScreen({ t }: { t: number }) {
  const working = CALL.done.filter(b => t >= b).length;
  const shown = CALL.tasks.filter(b => t >= b).length;
  return <>
    <div style={{ display: "flex", alignItems: "center", padding: "62px 26px 18px", borderBottom: `1px solid ${c.border}` }}>
      <span style={sans(24, c.fg, 600)}>Call with Moneo</span>
      <span style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: 8, padding: "6px 14px", borderRadius: 999, background: "#1c2410", ...sans(16, c.lime, 500) }}><span style={{ width: 8, height: 8, borderRadius: 4, background: c.lime, opacity: 0.5 + 0.5 * Math.sin(t * 6) }} />Live</span>
    </div>
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", paddingTop: 34 }}>
      <Orb t={t} size={190} />
      <div style={{ ...sans(24, c.fg, 500), marginTop: 30 }}>{t < CALL.words[1] ? "Listening…" : working < 3 ? "Moneo is working" : "Moneo is talking"}</div>
    </div>
    <div style={{ padding: "26px 18px 0" }}>
      {shown > 0 && <div style={{ ...mono(15, c.subtle), letterSpacing: "0.12em", marginBottom: 12 }}>{working < 3 ? `WORKING ON ${3 - working} OF 3` : "ALL 3 ANSWERED"}</div>}
      {[0, 1, 2].map(i => t >= CALL.tasks[i] && <Task key={i} t={t} i={i} />)}
    </div>
    <div style={{ position: "absolute", left: 0, right: 0, bottom: 26, display: "flex", justifyContent: "center", gap: 50 }}>
      <div style={{ textAlign: "center" }}><div style={{ width: 72, height: 72, borderRadius: 36, border: `1px solid ${c.border}`, display: "grid", placeItems: "center", color: c.fg }}><Mic size={28} /></div><div style={{ ...sans(15, c.mutedFg), marginTop: 6 }}>Mute</div></div>
      <div style={{ textAlign: "center" }}><div style={{ width: 72, height: 72, borderRadius: 36, background: c.danger, display: "grid", placeItems: "center", color: "#fff" }}><PhoneOff size={28} /></div><div style={{ ...sans(15, c.mutedFg), marginTop: 6 }}>End</div></div>
    </div>
    <div style={{ position: "absolute", left: 18, right: 18, bottom: 140, height: 56, borderRadius: 28, border: `1px solid ${c.border}`, display: "flex", alignItems: "center", padding: "0 8px 0 22px", ...sans(17, c.subtle) }}>Or type a message…<span style={{ marginLeft: "auto", width: 42, height: 42, borderRadius: 21, background: "#3a4a1c", display: "grid", placeItems: "center", color: c.bg }}><ArrowUp size={20} /></span></div>
  </>;
}

function Transcript({ t }: { t: number }) {
  const words = SAID.split(" ");
  const fade = 1 - ramp(t, CALL.done[0] - 0.6, CALL.done[0]);
  if (fade <= 0) return null;
  const per = (CALL.words[1] - CALL.words[0]) / words.length;
  return <div style={{ position: "absolute", left: 120, top: 250, width: 920, opacity: fade * ramp(t, CALL.words[0] - 0.3, CALL.words[0]) }}>
    <div style={{ ...mono(26, c.ai), letterSpacing: "0.14em", marginBottom: 22 }}>YOU, OUT LOUD</div>
    <div style={{ fontFamily: font.display, fontWeight: 600, fontSize: 70, lineHeight: 1.1, letterSpacing: "-0.035em" }}>
      {words.map((word, i) => {
        const lit = ramp(t, CALL.words[0] + i * per, CALL.words[0] + i * per + 0.25);
        const key = /groceries|subscriptions|Japan/.test(word);
        return <span key={i} style={{ display: "inline-block", marginRight: "0.24em", color: key && lit > 0.5 ? c.lime : c.fg, opacity: 0.16 + 0.84 * lit, transform: `translateY(${(1 - lit) * 8}px)` }}>{word}</span>;
      })}
    </div>
  </div>;
}

function Results({ t }: { t: number }) {
  if (t < CALL.done[0] - 0.2) return null;
  const out = ramp(t, CALL.caption - 0.6, CALL.caption);
  return <div style={{ position: "absolute", left: 120, top: 170, width: 960, opacity: 1 - out, transform: `translateY(${-out * 60}px)` }}>
    {TASKS.map((task, i) => {
      const p = pop(t, CALL.done[i], 0.6);
      if (t < CALL.done[i]) return null;
      return <div key={i} style={{ marginBottom: 34, opacity: clamp(p * 2), transform: `translateX(${(1 - p) * -80}px)` }}>
        <div style={{ fontFamily: font.display, fontWeight: 700, fontSize: 118, lineHeight: 1, letterSpacing: "-0.05em", color: i === 2 ? c.lime : c.fg }}>{task.big}</div>
        <div style={{ ...sans(30, c.mutedFg), marginTop: 8 }}>{task.label}</div>
      </div>;
    })}
  </div>;
}

export function Call() {
  const t = useB();
  const press = ramp(t, 0.15, 0.35) * (1 - ramp(t, 0.35, 0.55));
  const morph = ramp(t, 0.45, 1.4, SNAP);
  const phoneIn = ramp(t, CALL.phone + 0.4, CALL.phone + 1.6);
  const out = ramp(t, CALL.out, CALL.out + 1.3, x => x * x * x);
  const slices = 14;
  const content = <>
    <Ambient lime={0.1} ai={0.08} />
    <Transcript t={t} />
    <Results t={t} />
    <div style={{ position: "absolute", inset: 0, opacity: phoneIn, transform: `perspective(2000px) translateY(${(1 - phoneIn) * 500}px) rotateY(${lerp(-24, -8, ramp(t, 1, 18, LINEAR))}deg) rotateX(${(1 - phoneIn) * 20}deg)`, transformOrigin: "75% 50%" }}>
      <PhoneShell><CallScreen t={t} /></PhoneShell>
    </div>
    <AbsoluteFill style={{ background: "linear-gradient(90deg, rgb(8 9 10 / .9), transparent 60%)", opacity: ramp(t, CALL.caption - 0.4, CALL.caption + 0.4) }} />
    <Caption at={CALL.caption} until={CALL.out + 0.4} kicker="Voice calls" text="Three questions. One breath." y={380} size={120} width={980} />
  </>;
  return <AbsoluteFill style={{ background: c.bg, overflow: "hidden" }}>
    {out === 0 ? content : Array.from({ length: slices }, (_, s) => {
      const delay = (s % 2 ? 0.1 : 0) + Math.abs(s - slices / 2) * 0.012;
      const p = ramp(out, delay, Math.min(1, delay + 0.75), LINEAR);
      return <AbsoluteFill key={s} style={{ clipPath: `inset(${(s / slices) * 100}% 0 ${100 - ((s + 1) / slices) * 100}% 0)`, transform: `translateX(${(s % 2 ? 1 : -1) * p * 2000}px)` }}>{content}</AbsoluteFill>;
    })}
    {morph < 1 && <AbsoluteFill style={{ display: "grid", placeItems: "center" }}>
      <div style={{ position: "relative", display: "grid", placeItems: "center" }}>
        <div style={{ position: "absolute", width: lerp(470, 3200, morph), height: lerp(124, 3200, morph), borderRadius: 2000, background: c.lime, opacity: 1 - ramp(morph, 0.7, 1, LINEAR) }} />
        <div style={{ position: "relative", display: "flex", alignItems: "center", gap: 22, transform: `scale(${(1 - press * 0.1) * 1.45})`, opacity: 1 - ramp(t, 0.5, 0.7), ...sans(34, c.bg, 600) }}><Phone size={34} />Call Moneo</div>
      </div>
    </AbsoluteFill>}
    <Flash at={0.4} beats={0.3} color={c.lime} max={0.4} />
  </AbsoluteFill>;
}
