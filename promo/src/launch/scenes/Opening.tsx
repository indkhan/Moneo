import { AbsoluteFill } from "remotion";
import { Burst, Flash, GridFloor, Letters, Logo, Shockwave, Typed } from "../fx";
import { c, clamp, font, IN, lerp, LINEAR, OUT, pop, ramp, seeded, shake, SNAP, useB } from "../theme";
import { HOOK, REVEAL } from "../timeline";

const SLAM_WORDS = ["In a bank app.", "In a broker.", "In a spreadsheet.", "On someone else's server."];

const WINDOWS = (() => {
  const random = seeded(11);
  const titles = ["N26 · Sign in", "kontoauszug_okt.csv", "Budget 2026.xlsx", "Broker · Portfolio", "Receipts", "Sparkasse Online", "PayPal activity", "cloud-sync: uploading…", "Steuer_2025.pdf", "Splitwise", "Tagesgeld", "Crypto exchange", "Insurance portal", "Kreditkarte.pdf", "Savings plan", "Expenses (copy 3).xlsx"];
  return Array.from({ length: 28 }, (_, i) => ({
    title: titles[i % titles.length], x: (random() - 0.5) * 1700, y: (random() - 0.5) * 860, z: -random() * 900,
    rx: (random() - 0.5) * 30, ry: (random() - 0.5) * 40, w: 300 + random() * 220, h: 190 + random() * 160, at: HOOK.windowsFrom + Math.pow(i / 28, 0.7) * 3.2,
    rows: 2 + Math.floor(random() * 4), accent: random() > 0.75,
  }));
})();

function ChaosWindow({ w, t }: { w: (typeof WINDOWS)[number]; t: number }) {
  const p = pop(t, w.at, 0.5);
  const implode = ramp(t, HOOK.implode, HOOK.implode + 0.5, IN);
  const x = lerp(w.x, 0, implode), y = lerp(w.y, 0, implode);
  return <div style={{
    position: "absolute", left: 960 + x - w.w / 2, top: 540 + y - w.h / 2, width: w.w, height: w.h,
    transform: `translateZ(${w.z}px) rotateX(${w.rx}deg) rotateY(${w.ry + implode * 180}deg) scale(${p * (1 - implode)})`,
    opacity: clamp(p * 2) * (1 - implode * 0.5), background: "#18191c", border: "1px solid #2c2e33", borderRadius: 14, overflow: "hidden",
    boxShadow: "0 30px 80px rgb(0 0 0 / .6)", filter: `blur(${implode * 12}px)`,
  }}>
    <div style={{ height: 36, background: "#202226", display: "flex", alignItems: "center", gap: 7, padding: "0 12px" }}>
      {["#ff5f57", "#febc2e", "#28c840"].map(color => <span key={color} style={{ width: 11, height: 11, borderRadius: "50%", background: color, opacity: 0.8 }} />)}
      <span style={{ marginLeft: 10, fontFamily: font.mono, fontSize: 15, color: "#8d8f96", whiteSpace: "nowrap", overflow: "hidden" }}>{w.title}</span>
    </div>
    <div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 10 }}>
      {Array.from({ length: w.rows }, (_, r) => <div key={r} style={{ height: 12, width: `${50 + ((r * 37) % 45)}%`, borderRadius: 6, background: w.accent && r === 0 ? "#ff7a6b55" : "#2a2c31" }} />)}
    </div>
  </div>;
}

export function Hook() {
  const t = useB();
  const [sx, sy] = shake(t, HOOK.slams[3], 18);
  const typing = t < HOOK.slams[0];
  const slam = HOOK.slams.findLastIndex(b => t >= b);
  const chaos = t >= HOOK.windowsFrom && t < HOOK.implode + 0.6;
  const collapse = ramp(t, HOOK.implode, HOOK.implode + 0.5, IN);
  return <AbsoluteFill style={{ background: c.ink }}>
    <GridFloor opacity={0.35 * (1 - collapse)} speed={0.6} />
    {typing && <AbsoluteFill style={{ display: "grid", placeItems: "center" }}>
      <div style={{ fontFamily: font.mono, fontSize: 76, color: c.fg, letterSpacing: "-0.02em" }}>
        <span style={{ color: c.lime }}>{"› "}</span><Typed text="Where does your money live?" from={HOOK.typeFrom} to={HOOK.typeTo} reserve />
      </div>
    </AbsoluteFill>}
    {slam >= 0 && t < HOOK.windowsFrom + 0.6 && <AbsoluteFill style={{ display: "grid", placeItems: "center", transform: `translate(${sx}px, ${sy}px)` }}>
      {SLAM_WORDS.map((word, i) => {
        if (i > slam) return null;
        const age = t - HOOK.slams[i];
        const current = i === slam;
        const out = ramp(t, HOOK.windowsFrom, HOOK.windowsFrom + 0.6);
        return <div key={i} style={{
          position: "absolute", fontFamily: font.display, fontWeight: 700, letterSpacing: "-0.05em", whiteSpace: "nowrap",
          fontSize: current ? lerp(1.25, 1, ramp(age, 0, 1)) * Math.min(210, 3300 / word.length) : 80, color: i === 3 ? c.danger : c.fg,
          transform: current ? `scale(${1 + 0.4 * (1 - ramp(age, 0, 0.25))})` : `translateY(${(i - slam) * 130 - 40}px)`,
          opacity: (current ? 1 : 0.18) * (1 - out), filter: current ? `blur(${(1 - ramp(age, 0, 0.2)) * 20}px)` : "blur(2px)",
        }}>{word}</div>;
      })}
    </AbsoluteFill>}
    {chaos && <AbsoluteFill style={{ perspective: 1400, transformStyle: "preserve-3d", transform: `rotateZ(${Math.sin(t * 2) * 1.5}deg) scale(${1 + ramp(t, HOOK.windowsFrom, HOOK.implode, LINEAR) * 0.15})` }}>
      {WINDOWS.map((w, i) => t >= w.at && <ChaosWindow key={i} w={w} t={t} />)}
    </AbsoluteFill>}
    {t >= HOOK.implode + 0.4 && t < HOOK.implode + 1.2 && <AbsoluteFill style={{ display: "grid", placeItems: "center" }}>
      <div style={{ width: 14, height: 14, borderRadius: "50%", background: c.lime, boxShadow: `0 0 60px 20px ${c.lime}`, transform: `scale(${1 - ramp(t, HOOK.implode + 0.6, HOOK.implode + 1.1)})` }} />
    </AbsoluteFill>}
    {t >= HOOK.question && <AbsoluteFill style={{ display: "grid", placeItems: "center" }}>
      <div style={{ fontFamily: font.display, fontWeight: 500, fontSize: 110, color: c.fg, letterSpacing: "-0.045em", opacity: 1 - ramp(t, 15.3, 15.9), transform: `scale(${lerp(1, 1.08, ramp(t, HOOK.question, 16, LINEAR))})` }}>
        <Letters text="What if it lived " at={HOOK.question} step={0.035} />
        <Letters text="with you?" at={HOOK.question + 0.8} step={0.05} style={{ color: c.lime }} />
      </div>
    </AbsoluteFill>}
    <Flash at={HOOK.slams[3]} beats={0.25} color={c.danger} max={0.25} />
  </AbsoluteFill>;
}

export function Reveal() {
  const t = useB();
  const [sx, sy] = shake(t, 0, 22, 1.2);
  const dive = ramp(t, REVEAL.dive, REVEAL.end, x => x * x * x * x);
  const scale = lerp(1, 60, dive);
  const drift = lerp(1.06, 1, ramp(t, 0, REVEAL.dive, LINEAR));
  return <AbsoluteFill style={{ background: c.ink, overflow: "hidden" }}>
    <AbsoluteFill style={{ background: `radial-gradient(circle at 50% 46%, rgb(203 242 107 / ${0.22 * ramp(t, 0, 0.4)}) 0%, transparent 45%)` }} />
    <GridFloor opacity={0.5 * ramp(t, 0.5, 3)} speed={0.25} color="rgb(203 242 107 / .07)" />
    <Shockwave at={0} y={430} rings={4} size={1600} />
    <Burst at={0} y={430} count={140} spread={1100} />
    <AbsoluteFill style={{ transform: `translate(${sx}px, ${sy}px) scale(${scale * drift})`, transformOrigin: "887px 440px" }}>
      <div style={{ position: "absolute", left: 960 - 130, top: 300, opacity: ramp(t, 0, 0.1) }}>
        <Logo size={260} draw={ramp(t, 0.05, 1.6, SNAP)} glow={0.9 - 0.4 * ramp(t, 1, 3)} />
      </div>
      <div style={{ position: "absolute", left: 0, right: 0, top: 600, textAlign: "center", fontFamily: font.display, fontWeight: 700, fontSize: 190, letterSpacing: "-0.055em", color: c.fg, lineHeight: 1 }}>
        <Letters text="Moneo" at={REVEAL.word} step={0.08} beats={0.8} rise={90} blur={24} />
      </div>
      <div style={{ position: "absolute", left: 0, right: 0, top: 830, textAlign: "center", fontFamily: font.sans, fontSize: 46, color: c.mutedFg, letterSpacing: "-0.01em" }}>
        <Letters text="Personal finance that runs on your own computer." at={REVEAL.tagline} step={0.018} beats={0.5} rise={20} blur={10} />
      </div>
      <div style={{ position: "absolute", left: 0, right: 0, top: 940, display: "flex", justifyContent: "center", opacity: ramp(t, REVEAL.chip, REVEAL.chip + 0.3), transform: `scale(${lerp(0.6, 1, pop(t, REVEAL.chip))})` }}>
        <span style={{ display: "inline-flex", gap: 14, alignItems: "center", padding: "10px 26px 10px 10px", borderRadius: 999, border: `1px solid ${c.border}`, fontFamily: font.sans, fontSize: 28, color: c.fg, background: "rgb(22 23 26 / .8)" }}>
          <span style={{ background: c.lime, color: c.bg, padding: "4px 16px", borderRadius: 999, fontWeight: 600, fontSize: 24 }}>v0.5.0</span>Out now · Windows, macOS, Linux
        </span>
      </div>
    </AbsoluteFill>
    <AbsoluteFill style={{ background: c.lime, opacity: ramp(t, REVEAL.end - 0.7, REVEAL.end - 0.1, LINEAR) }} />
    <Flash at={0} beats={0.5} color={c.lime} max={0.9} />
    <AbsoluteFill style={{ background: "#fff", opacity: (1 - ramp(t, 0, 0.12, OUT)) * 0.9 }} />
  </AbsoluteFill>;
}
