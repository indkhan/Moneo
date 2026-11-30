import type { ReactNode } from "react";
import { AbsoluteFill } from "remotion";
import { ArrowUp, Laptop, Mic, Phone, PhoneOff, Smartphone, X } from "lucide-react";
import { Check, Ripple, Spinner } from "../fx";
import { c, clamp, font, IN, lerp, LINEAR, pop, ramp, seeded, SNAP, useB } from "../theme";
import { CALL, CALL_DONE } from "../timeline";
import { mono, sans } from "../ui";
import { level, lineBeats, Spoken, speaking } from "../voice";
import { LINES, type LineId } from "../lines";

const TASKS = [
  { title: "Groceries this month", working: "Adding up 14 trips", done: "€312.47 across 14 trips", big: "€312.47", label: "on groceries this month" },
  { title: "Subscriptions per year", working: "Finding recurring charges", done: "€503.52 a year · 4 subscriptions", big: "€503.52", label: "a year on 4 subscriptions" },
  { title: "Japan goal check", working: "Projecting your savings to April", done: "On track · €3,180 of €4,500", big: "On track", label: "for Japan, by April" },
];
const MONEO_LINES: [LineId, number][] = [["callAck", CALL.ack], ["callJapan", CALL.japan], ["callGroceries", CALL.groceries], ["callSubs", CALL.subs]];
const YOU_LINES: [LineId, number][] = [["callQ1", CALL.q1], ["callQ2", CALL.q2], ["callQ3", CALL.q3], ["callThanks", CALL.thanks]];
const FEED: { id: LineId; at: number; who: "you" | "moneo"; tag?: string }[] = [
  { id: "callQ1", at: CALL.q1, who: "you" }, { id: "callAck", at: CALL.ack, who: "moneo" }, { id: "callQ2", at: CALL.q2, who: "you", tag: "adds a question" },
  { id: "callQ3", at: CALL.q3, who: "you", tag: "cuts in" }, { id: "callJapan", at: CALL.japan, who: "moneo", tag: "answers the newest first" },
  { id: "callGroceries", at: CALL.groceries, who: "moneo", tag: "back to the first" }, { id: "callSubs", at: CALL.subs, who: "moneo" }, { id: "callThanks", at: CALL.thanks, who: "you" },
];
const PHONE = { w: 470, h: 960 };

const CITY = (() => {
  const random = seeded(31);
  const layer = (count: number, minH: number, maxH: number) => { let x = -200; return Array.from({ length: count }, () => { const w = 90 + random() * 180, b = { x, w, h: minH + random() * (maxH - minH), windows: Array.from({ length: 40 }, () => random()) }; x += w + random() * 30; return b; }); };
  return { far: layer(26, 200, 520), near: layer(18, 120, 360), lights: Array.from({ length: 34 }, () => ({ x: random() * 4000, y: 520 + random() * 420, r: 20 + random() * 70, hue: random(), depth: 0.3 + random() * 0.7 })) };
})();

function moneoVoice(t: number) {
  return MONEO_LINES.reduce((sum, [id, at]) => sum + level(id, at, t), 0);
}
function youVoice(t: number) {
  return YOU_LINES.reduce((sum, [id, at]) => sum + level(id, at, t), 0);
}

function Street({ t, dim }: { t: number; dim: number }) {
  const walk = t * 18;
  return <AbsoluteFill style={{ background: "linear-gradient(180deg, #090b16 0%, #121428 45%, #1a1424 70%, #0b0b0d 100%)", filter: dim ? `blur(${dim * 10}px) brightness(${1 - dim * 0.45})` : undefined }}>
    <div style={{ position: "absolute", left: 1500, top: 110, width: 90, height: 90, borderRadius: 45, background: "radial-gradient(circle, #f4f1e6, #c9c4b2)", boxShadow: "0 0 120px 30px rgb(244 241 230 / .12)" }} />
    {(["far", "near"] as const).map((name, layerIndex) => <div key={name} style={{ position: "absolute", left: 0, bottom: layerIndex ? 150 : 260, transform: `translateX(${-(walk * (layerIndex ? 1 : 0.45)) % 1600}px)` }}>
      {[0, 1].map(copy => CITY[name].map((b, i) => <div key={`${copy}-${i}`} style={{ position: "absolute", left: b.x + copy * 3000, bottom: 0, width: b.w, height: b.h, background: layerIndex ? "#07080d" : "#0e1020", display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 10, padding: 14, boxSizing: "border-box", alignContent: "start" }}>
        {b.windows.slice(0, Math.floor(b.h / 32) * 5).map((w, k) => <div key={k} style={{ height: 10, background: w > 0.72 ? (w > 0.93 ? "#cbf26b" : "#ffcf8a") : "transparent", opacity: layerIndex ? 0.55 : 0.35 }} />)}
      </div>))}
    </div>)}
    <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 150, background: "linear-gradient(180deg, #121216, #050506)" }} />
    {CITY.lights.map((light, i) => {
      const x = ((light.x - walk * 2.4 * light.depth) % 2400 + 2400) % 2400 - 240;
      const color = light.hue > 0.82 ? "203 242 107" : light.hue > 0.55 ? "120 160 255" : "255 196 120";
      return <div key={i} style={{ position: "absolute", left: x, top: light.y, width: light.r * 2, height: light.r * 2, borderRadius: "50%", background: `radial-gradient(circle, rgb(${color} / ${0.35 * light.depth}), transparent 70%)`, filter: `blur(${(1 - light.depth) * 10 + 2}px)` }} />;
    })}
  </AbsoluteFill>;
}

function Orb({ size, amp, you }: { size: number; amp: number; you: boolean }) {
  const t = useB();
  const tone = you ? "184 166 255" : "203 242 107";
  return <div style={{ position: "relative", width: size, height: size }}>
    {[0, 1, 2].map(i => <div key={i} style={{ position: "absolute", inset: 0, borderRadius: "50%", border: `2px solid rgb(${tone} / ${0.5 - i * 0.14})`, transform: `scale(${1 + amp * (0.18 + i * 0.2) + Math.sin(t * 3 + i) * 0.02})` }} />)}
    <div style={{ position: "absolute", inset: size * 0.08, borderRadius: "50%", background: you ? "radial-gradient(circle at 35% 30%, #efeaff, #b8a6ff 50%, #7a66d9 100%)" : "radial-gradient(circle at 35% 30%, #effcc4, #cbf26b 45%, #9cc23a 100%)", boxShadow: `0 0 ${70 + amp * 120}px rgb(${tone} / ${0.3 + amp * 0.35})`, transform: `scale(${1 + amp * 0.07})` }} />
  </div>;
}

function Task({ t, i }: { t: number; i: number }) {
  const task = TASKS[i];
  const p = pop(t, CALL.tasks[i], 0.5);
  const done = ramp(t, CALL_DONE[i], CALL_DONE[i] + 0.4);
  return <div style={{ display: "flex", alignItems: "center", gap: 14, padding: "14px 16px", borderRadius: 20, border: `1px solid ${done ? "#3b4a1e" : c.border}`, background: done ? "#161b0f" : c.card, opacity: clamp(p * 2), transform: `translateY(${(1 - p) * 40}px)`, marginBottom: 10 }}>
    {done > 0 ? <Check size={26} p={done} /> : <Spinner size={26} />}
    <div style={{ flex: 1 }}>
      <div style={sans(19, c.fg, 600)}>{task.title}</div>
      <div style={{ ...sans(15, done ? c.lime : c.mutedFg), marginTop: 2 }}>{done > 0.5 ? task.done : task.working}</div>
    </div>
    {done === 0 && <X size={18} color={c.subtle} />}
  </div>;
}

function PhoneScreen({ t }: { t: number }) {
  const connected = t >= CALL.connect;
  const ended = t >= CALL.hangup;
  const you = youVoice(t), moneo = moneoVoice(t);
  const answered = CALL_DONE.filter(b => t >= b).length;
  const shown = CALL.tasks.filter(b => t >= b).length;
  const seconds = Math.max(0, Math.floor((t - CALL.connect) * 0.5));
  if (!connected) {
    const calling = t >= CALL.tap + 0.3;
    return <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", padding: "80px 28px 0" }}>
      <div style={mono(16, c.subtle)}>20:42</div>
      {!calling ? <>
        <div style={{ ...sans(18, c.mutedFg), marginTop: 50 }}>Net worth</div>
        <div style={{ fontFamily: font.display, fontWeight: 600, fontSize: 56, color: c.fg, letterSpacing: "-0.04em" }}>€63,936.41</div>
        <div style={{ ...mono(16, c.lime), marginTop: 6 }}>+€1,293.86 this month</div>
        <div style={{ width: "100%", height: 110, marginTop: 40, borderRadius: 22, background: c.card, border: `1px solid ${c.border}`, padding: 18, boxSizing: "border-box" }}><div style={sans(17, c.mutedFg)}>Groceries</div><div style={{ ...sans(28, c.fg, 600), marginTop: 6 }}>€312.47 <span style={sans(16, c.subtle)}>of €400</span></div></div>
        <div style={{ marginTop: 40, display: "flex", alignItems: "center", gap: 12, padding: "20px 40px", borderRadius: 999, background: c.lime, ...sans(24, c.bg, 600), transform: `scale(${1 - 0.08 * ramp(t, CALL.tap - 0.15, CALL.tap) * (1 - ramp(t, CALL.tap, CALL.tap + 0.2))})` }}><Phone size={24} />Call Moneo</div>
      </> : <>
        <div style={{ marginTop: 120 }}><Orb size={190} amp={0.2 + 0.2 * Math.abs(Math.sin(t * 4))} you={false} /></div>
        <div style={{ ...sans(28, c.fg, 600), marginTop: 50 }}>Calling Moneo…</div>
        <div style={{ ...sans(18, c.subtle), marginTop: 8 }}>your computer at home</div>
      </>}
    </div>;
  }
  return <>
    <div style={{ display: "flex", alignItems: "center", padding: "62px 24px 16px", borderBottom: `1px solid ${c.border}` }}>
      <span style={sans(22, c.fg, 600)}>Call with Moneo</span>
      <span style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: 8, padding: "5px 13px", borderRadius: 999, background: ended ? c.muted : "#1c2410", ...sans(15, ended ? c.mutedFg : c.lime, 500) }}>{!ended && <span style={{ width: 8, height: 8, borderRadius: 4, background: c.lime, opacity: 0.5 + 0.5 * Math.sin(t * 6) }} />}{ended ? "Ended" : `Live · 0:${String(seconds).padStart(2, "0")}`}</span>
    </div>
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", paddingTop: 26 }}>
      <Orb size={170} amp={ended ? 0 : Math.min(1, you + moneo)} you={you > moneo} />
      <div style={{ ...sans(21, c.fg, 500), marginTop: 24 }}>{ended ? "Call ended · 3 answers saved" : YOU_LINES.some(([id, at]) => speaking(id, at, t)) ? "Listening…" : moneo > 0.02 ? "Moneo is talking" : shown && answered < 3 ? "Moneo is working" : "Listening…"}</div>
    </div>
    <div style={{ padding: "20px 16px 0" }}>
      {shown > 0 && <div style={{ ...mono(14, c.subtle), letterSpacing: "0.12em", marginBottom: 10 }}>{answered === shown && shown === 3 ? "ALL 3 ANSWERED" : `WORKING ON ${shown - answered} OF ${shown}`}</div>}
      {[0, 1, 2].map(i => t >= CALL.tasks[i] && <Task key={i} t={t} i={i} />)}
    </div>
    <div style={{ position: "absolute", left: 16, right: 16, bottom: 136, height: 52, borderRadius: 26, border: `1px solid ${c.border}`, display: "flex", alignItems: "center", padding: "0 8px 0 20px", ...sans(16, c.subtle) }}>Or type a message…<span style={{ marginLeft: "auto", width: 38, height: 38, borderRadius: 19, background: "#3a4a1c", display: "grid", placeItems: "center", color: c.bg }}><ArrowUp size={18} /></span></div>
    <div style={{ position: "absolute", left: 0, right: 0, bottom: 22, display: "flex", justifyContent: "center", gap: 46 }}>
      <div style={{ textAlign: "center" }}><div style={{ width: 68, height: 68, borderRadius: 34, border: `1px solid ${c.border}`, display: "grid", placeItems: "center", color: c.fg }}><Mic size={26} /></div><div style={{ ...sans(14, c.mutedFg), marginTop: 5 }}>Mute</div></div>
      <div style={{ textAlign: "center" }}><div style={{ width: 68, height: 68, borderRadius: 34, background: ended ? c.muted : c.danger, display: "grid", placeItems: "center", color: "#fff", transform: `scale(${1 - 0.1 * ramp(t, CALL.hangup - 0.15, CALL.hangup) * (1 - ramp(t, CALL.hangup, CALL.hangup + 0.2))})` }}><PhoneOff size={26} /></div><div style={{ ...sans(14, c.mutedFg), marginTop: 5 }}>End</div></div>
    </div>
  </>;
}

function PhoneShell({ children }: { children: ReactNode }) {
  return <div style={{ width: PHONE.w, height: PHONE.h, borderRadius: 64, background: "#050506", padding: 12, boxSizing: "border-box", boxShadow: "0 0 0 2px #2c2e33, 0 60px 160px rgb(0 0 0 / .8), 0 0 140px rgb(203 242 107 / .1)" }}>
    <div style={{ position: "relative", width: "100%", height: "100%", borderRadius: 52, overflow: "hidden", background: c.bg }}>{children}
      <div style={{ position: "absolute", left: "50%", top: 14, width: 120, height: 34, marginLeft: -60, borderRadius: 20, background: "#000" }} />
    </div>
  </div>;
}

function Link({ t, from, to, compact }: { t: number; from: number; to: number; compact: boolean }) {
  const show = ramp(t, from, from + 0.6) * (1 - ramp(t, to, to + 0.5));
  if (show <= 0) return null;
  const draw = ramp(t, from + 0.2, from + 1.4, SNAP);
  const w = 560;
  return <div style={{ position: "absolute", left: 110, top: 860, width: w, opacity: show, padding: "22px 26px", borderRadius: 24, background: "rgb(15 16 17 / .72)", border: `1px solid ${c.border}`, backdropFilter: "blur(12px)", display: compact ? "block" : "none" }}>
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
      <div style={{ textAlign: "center", color: c.fg }}><Smartphone size={34} /><div style={{ ...sans(16, c.mutedFg), marginTop: 6 }}>You · out</div></div>
      <svg width="300" height="40" style={{ overflow: "visible" }}>
        <line x1="0" y1="20" x2={300 * draw} y2="20" stroke={c.lime} strokeWidth="3" strokeDasharray="10 8" strokeDashoffset={-t * 30} />
        {[0, 1, 2].map(k => { const p = ((t * 0.7 + k / 3) % 1); return draw >= 1 && <circle key={k} cx={k % 2 ? 300 * (1 - p) : 300 * p} cy="20" r="5" fill={k % 2 ? c.ai : c.lime} />; })}
      </svg>
      <div style={{ textAlign: "center", color: c.fg }}><Laptop size={34} /><div style={{ ...sans(16, c.mutedFg), marginTop: 6 }}>Your computer · home</div></div>
    </div>
    <div style={{ ...mono(15, c.lime), textAlign: "center", marginTop: 12, letterSpacing: "0.1em" }}>PRIVATE NETWORK · TAILSCALE</div>
  </div>;
}

const lineHeight = (id: LineId) => { const line = LINES[id] as { text: string; show?: string }; return 40 + Math.ceil((line.show ?? line.text).length / 33) * 54; };

function Feed({ t }: { t: number }) {
  const show = ramp(t, CALL.q1 - 0.6, CALL.q1) * (1 - ramp(t, CALL.map - 0.4, CALL.map + 0.2));
  if (show <= 0) return null;
  const started = FEED.filter(turn => t >= turn.at - 0.3);
  const heights = FEED.map(turn => lineHeight(turn.id) + (turn.tag ? 30 : 0));
  let y = 0;
  const tops = FEED.map((_, i) => { const top = y; y += heights[i] + 26; return top; });
  const last = started.length - 1;
  const target = last < 0 ? 0 : Math.max(0, tops[last] + heights[last] - 700);
  const prev = last < 1 ? 0 : Math.max(0, tops[last - 1] + heights[last - 1] - 700);
  const scroll = last < 0 ? 0 : lerp(prev, target, ramp(t, FEED[last].at - 0.3, FEED[last].at + 0.4, SNAP));
  return <div style={{ position: "absolute", left: 110, top: 150, width: 960, height: 820, overflow: "hidden", opacity: show, maskImage: "linear-gradient(transparent, black 12%, black 100%)", WebkitMaskImage: "linear-gradient(transparent, black 12%, black 100%)" }}>
    <div style={{ position: "absolute", left: 0, right: 0, top: 90 - scroll }}>
      {FEED.map((turn, i) => {
        if (t < turn.at - 0.3) return null;
        const p = pop(t, turn.at - 0.3, 0.5);
        const current = i === last;
        const you = turn.who === "you";
        return <div key={turn.id} style={{ position: "absolute", top: tops[i], left: you ? 0 : 60, right: you ? 60 : 0, opacity: clamp(p * 2) * (current ? 1 : 0.42), transform: `translateY(${(1 - p) * 40}px)` }}>
          <div style={{ display: "flex", alignItems: "center", gap: 14, marginBottom: 8 }}>
            <span style={{ ...mono(22, you ? c.ai : c.lime), letterSpacing: "0.16em" }}>{you ? "YOU" : "MONEO"}</span>
            {turn.tag && <span style={{ padding: "3px 12px", borderRadius: 8, background: you ? "#231f3a" : "#1c2410", ...mono(17, you ? c.ai : c.lime) }}>{turn.tag}</span>}
          </div>
          <div style={{ fontFamily: font.display, fontWeight: 600, fontSize: 50, lineHeight: 1.08, letterSpacing: "-0.03em" }}>
            <Spoken id={turn.id} at={turn.at} dim={0.2} accent={you ? /groceries|subscriptions|Japan/ : /€|track|April|first|groceries/} accentColor={you ? c.ai : c.lime} />
          </div>
        </div>;
      })}
    </div>
  </div>;
}

function HomeAtNight({ t }: { t: number }) {
  const p = ramp(t, CALL.map + 0.6, CALL.map + 2.4, SNAP);
  const draw = ramp(t, CALL.map + 1.4, CALL.map + 3.6, SNAP);
  const pathD = "M 520 640 C 800 380, 1100 380, 1360 560";
  return <AbsoluteFill style={{ opacity: p }}>
    <svg width="1920" height="1080" style={{ position: "absolute", inset: 0, overflow: "visible" }}>
      <path d={pathD} fill="none" stroke={c.lime} strokeWidth="4" strokeDasharray="14 12" pathLength={1000} style={{ strokeDasharray: `${draw * 1000} 1000` }} opacity={0.9} />
      {draw >= 1 && Array.from({ length: 6 }, (_, k) => {
        const q = (t * 0.45 + k / 6) % 1;
        const dir = k % 2 ? 1 - q : q;
        const x = (1 - dir) ** 3 * 520 + 3 * (1 - dir) ** 2 * dir * 800 + 3 * (1 - dir) * dir ** 2 * 1100 + dir ** 3 * 1360;
        const y = (1 - dir) ** 3 * 640 + 3 * (1 - dir) ** 2 * dir * 380 + 3 * (1 - dir) * dir ** 2 * 380 + dir ** 3 * 560;
        return <circle key={k} cx={x} cy={y} r="8" fill={k % 2 ? c.ai : c.lime} style={{ filter: `drop-shadow(0 0 10px ${k % 2 ? c.ai : c.lime})` }} />;
      })}
      <g transform="translate(1360 380)" fill="none" stroke={c.fg} strokeWidth="4" strokeLinejoin="round" opacity={ramp(t, CALL.map + 1, CALL.map + 2)}>
        <path d="M 0 140 L 180 0 L 360 140 L 360 380 L 0 380 Z" pathLength={1} strokeDasharray={1} strokeDashoffset={1 - ramp(t, CALL.map + 1, CALL.map + 2.6, SNAP)} />
        <rect x="110" y="190" width="140" height="110" rx="8" fill="rgb(255 207 138 / .22)" stroke="#ffcf8a" />
      </g>
    </svg>
    <div style={{ position: "absolute", left: 1470, top: 586, color: c.lime, opacity: ramp(t, CALL.map + 2, CALL.map + 2.6) }}><Laptop size={120} strokeWidth={1.4} /></div>
    <div style={{ position: "absolute", left: 1300, top: 790, width: 480, textAlign: "center", ...sans(28, c.fg, 600), opacity: ramp(t, CALL.map + 2.2, CALL.map + 2.8) }}>Your computer, at home<div style={{ ...mono(18, c.subtle), marginTop: 8 }}>where your data lives</div></div>
    <div style={{ position: "absolute", left: 740, top: 340, ...mono(20, c.lime), letterSpacing: "0.14em", opacity: ramp(t, CALL.map + 3, CALL.map + 3.6), transform: "rotate(-6deg)" }}>YOUR PRIVATE NETWORK</div>
  </AbsoluteFill>;
}

export function Call() {
  const t = useB();
  const rise = ramp(t, 0.2, 1.6);
  const talking = ramp(t, CALL.q1 - 1, CALL.q1);
  const pull = ramp(t, CALL.map, CALL.map + 1.2, SNAP);
  const sway = Math.sin(t * 0.9) * 6 * (1 - pull);
  const phoneX = lerp(1220, 280, pull), phoneY = lerp(60, 100, pull) + Math.sin(t * 1.3) * 6 * (1 - pull);
  const phoneScale = lerp(1, 0.72, pull);
  const out = ramp(t, CALL.out, CALL.out + 1, IN);
  const voTop = CALL.vo;
  return <AbsoluteFill style={{ background: c.ink, overflow: "hidden", opacity: 1 - out, transform: `scale(${1 + out * 0.2})`, filter: out > 0 ? `blur(${out * 24}px)` : undefined }}>
    <Street t={t} dim={Math.max(talking * 0.85 * (1 - pull), pull * 0.6)} />
    <div style={{ position: "absolute", left: 110, top: 90, opacity: ramp(t, 0.1, 0.6) * (1 - ramp(t, CALL.q1 - 1.4, CALL.q1 - 0.6)), width: 900 }}>
      <div style={{ ...mono(24, c.lime), letterSpacing: "0.16em" }}>20:42 · KREUZBERG</div>
      <div style={{ fontFamily: font.display, fontWeight: 700, fontSize: 104, lineHeight: 1.02, letterSpacing: "-0.055em", color: c.fg, marginTop: 18 }}><Spoken id="callIntro" at={CALL.intro} accent={/call/} dim={0.12} /></div>
    </div>
    <Link t={t} from={CALL.ring[0]} to={CALL.q1 + 4} compact />
    <Feed t={t} />
    <HomeAtNight t={t} />
    <div style={{ position: "absolute", left: phoneX, top: phoneY, transformOrigin: "50% 0", transform: `translateY(${(1 - rise) * 900}px) rotate(${sway * 0.3 - 3 * (1 - talking) * (1 - pull)}deg) scale(${phoneScale})` }}>
      <PhoneShell><PhoneScreen t={t} /></PhoneShell>
      {t >= CALL.tap - 0.6 && t < CALL.tap + 0.6 && <div style={{ position: "absolute", left: PHONE.w / 2 - 22, top: 700, width: 44, height: 44, borderRadius: 22, background: "rgb(255 255 255 / .35)", opacity: ramp(t, CALL.tap - 0.6, CALL.tap - 0.3) * (1 - ramp(t, CALL.tap + 0.2, CALL.tap + 0.6)), transform: `scale(${1 - 0.3 * ramp(t, CALL.tap - 0.15, CALL.tap)})` }} />}
      <Ripple at={CALL.tap} x={PHONE.w / 2} y={722} />
      <Ripple at={CALL.hangup} x={PHONE.w / 2 + 57} y={880} color={c.danger} />
    </div>
    <div style={{ position: "absolute", left: 0, right: 0, bottom: 34, textAlign: "center", opacity: ramp(t, voTop - 0.3, voTop) * (1 - ramp(t, CALL.out - 0.4, CALL.out)) }}>
      <div style={{ ...mono(24, c.lime), letterSpacing: "0.16em", marginBottom: 14 }}>VOICE CALLS · PHONE ACCESS</div>
      <div style={{ fontFamily: font.display, fontWeight: 600, fontSize: 54, letterSpacing: "-0.035em", padding: "0 240px" }}><Spoken id="callVo" at={CALL.vo} /></div>
    </div>
    <AbsoluteFill style={{ background: c.lime, opacity: 0.25 * (1 - ramp(t, CALL.connect, CALL.connect + 0.4, LINEAR)) * (t >= CALL.connect ? 1 : 0), pointerEvents: "none" }} />
  </AbsoluteFill>;
}
