import { AbsoluteFill } from "remotion";
import { Download, MousePointerClick, PartyPopper } from "lucide-react";
import { Ambient, Burst, Check, GridFloor, Letters, Logo, Shockwave, Spinner, WhipIn } from "../fx";
import { c, clamp, font, IN, lerp, LINEAR, pop, ramp, seeded, SNAP, useB } from "../theme";
import { END, INSTALL } from "../timeline";
import { mono, sans } from "../ui";

const STEPS = [
  { icon: Download, word: "Download.", sub: "Moneo-Setup-0.5.0-x64.exe" },
  { icon: MousePointerClick, word: "Open.", sub: "It sets up its own private database" },
  { icon: PartyPopper, word: "Done.", sub: "Import a statement or connect your bank" },
];
const LOG = ["Starting the local database", "Applying database migrations", "Creating your workspace", "Ready at localhost:47300"];
const NOS = ["No Docker.", "No terminal.", "No account."];

export function Install() {
  const t = useB();
  const [b0, b1] = INSTALL.bar;
  const bar = ramp(t, b0, b1, x => x < 0.8 ? x * 0.9 / 0.8 : 0.9 + (x - 0.8) * 0.5);
  const out = ramp(t, INSTALL.out, INSTALL.out + 0.6, IN);
  return <WhipIn beats={0.6}>
    <AbsoluteFill style={{ background: c.bg, overflow: "hidden", transform: `translateX(${out * -1800}px)`, filter: out > 0 ? `blur(${out * 30}px)` : undefined }}>
      <Ambient lime={0.1} ai={0.08} />
      <div style={{ position: "absolute", left: 110, right: 110, top: 110, display: "flex", gap: 28 }}>
        {STEPS.map(({ icon: Icon, word, sub }, i) => {
          const p = pop(t, INSTALL.steps[i], 0.6);
          return <div key={word} style={{ flex: 1, padding: "34px 38px", borderRadius: 32, background: c.card, border: `1px solid ${i === 2 && t > b1 ? "#3b4a1e" : c.border}`, opacity: clamp(p * 2), transform: `translateY(${(1 - p) * 80}px)` }}>
            <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
              <span style={{ width: 60, height: 60, borderRadius: 18, background: "#1c2410", display: "grid", placeItems: "center", color: c.lime }}><Icon size={30} /></span>
              <span style={mono(20, c.subtle)}>0{i + 1}</span>
            </div>
            <div style={{ fontFamily: font.display, fontWeight: 700, fontSize: 92, letterSpacing: "-0.05em", color: i === 2 ? c.lime : c.fg, marginTop: 22 }}>{word}</div>
            <div style={{ ...sans(24, c.mutedFg), marginTop: 6 }}>{sub}</div>
          </div>;
        })}
      </div>
      <div style={{ position: "absolute", left: 110, top: 560, width: 900, padding: "34px 40px", borderRadius: 30, background: "#121315", border: `1px solid ${c.border}`, opacity: ramp(t, b0 - 0.3, b0 + 0.2), transform: `translateY(${(1 - ramp(t, b0 - 0.3, b0 + 0.4)) * 60}px)` }}>
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <Logo size={44} glow={0} />
          <span style={sans(28, c.fg, 600)}>Setting up Moneo</span>
          <span style={{ marginLeft: "auto", ...mono(24, c.lime) }}>{Math.round(bar * 100)}%</span>
        </div>
        <div style={{ height: 12, borderRadius: 6, background: "#25272c", marginTop: 24, overflow: "hidden" }}><div style={{ width: `${bar * 100}%`, height: "100%", background: c.lime, boxShadow: `0 0 20px ${c.lime}` }} /></div>
        <div style={{ marginTop: 24 }}>
          {LOG.map((line, i) => {
            const start = b0 + 0.2 + i * 0.85, done = start + 0.75;
            if (t < start) return null;
            return <div key={line} style={{ display: "flex", alignItems: "center", gap: 14, height: 44, ...mono(21, t >= done ? c.fg : c.mutedFg) }}>
              {t >= done ? <Check size={24} p={ramp(t, done, done + 0.3)} /> : <Spinner size={24} color={c.lime} />}{line}
            </div>;
          })}
        </div>
      </div>
      <div style={{ position: "absolute", left: 1090, top: 580 }}>
        {NOS.map((no, i) => {
          const p = ramp(t, INSTALL.lines[i], INSTALL.lines[i] + 0.4, SNAP);
          return <div key={no} style={{ position: "relative", fontFamily: font.display, fontWeight: 700, fontSize: 104, lineHeight: 1.08, letterSpacing: "-0.05em", color: c.fg, opacity: p, transform: `translateX(${(1 - p) * 120}px)` }}>{no}</div>;
        })}
        <div style={{ ...sans(28, c.mutedFg), marginTop: 26, maxWidth: 700, lineHeight: 1.4, opacity: ramp(t, INSTALL.lines[2] + 0.6, INSTALL.lines[2] + 1.2) }}>Sign in with your <b style={{ color: c.fg }}>ChatGPT</b> or <b style={{ color: c.fg }}>Claude</b> plan, or paste an API key. Or skip AI entirely.</div>
      </div>
    </AbsoluteFill>
  </WhipIn>;
}

const DUST = (() => { const random = seeded(77); return Array.from({ length: 80 }, () => ({ x: random() * 1920, y: random() * 1080, s: 1 + random() * 3, v: 0.2 + random() * 0.8 })); })();

export function End() {
  const t = useB();
  const fade = ramp(t, 21.5, 24, LINEAR);
  return <AbsoluteFill style={{ background: c.ink, overflow: "hidden" }}>
    <AbsoluteFill style={{ background: `radial-gradient(circle at 50% 30%, rgb(203 242 107 / ${0.16 * ramp(t, 0, 1)}), transparent 50%)` }} />
    <GridFloor opacity={0.45} speed={0.15} color="rgb(203 242 107 / .06)" />
    {DUST.map((d, i) => <div key={i} style={{ position: "absolute", left: d.x, top: (d.y - t * d.v * 30 + 2000) % 1080, width: d.s, height: d.s, borderRadius: "50%", background: c.lime, opacity: 0.35 * ramp(t, 0.5, 2) }} />)}
    <Shockwave at={0} y={250} rings={3} size={1300} />
    <Burst at={0} y={250} count={110} spread={1000} seed={13} />
    <div style={{ position: "absolute", left: 960 - 110, top: 140, transform: `scale(${lerp(1.6, 1, ramp(t, 0, 1.4, SNAP))})` }}><Logo size={220} draw={ramp(t, END.logo, END.logo + 1.3, SNAP)} glow={0.9} /></div>
    <div style={{ position: "absolute", left: 0, right: 0, top: 380, textAlign: "center", fontFamily: font.display, fontWeight: 700, fontSize: 210, lineHeight: 1, letterSpacing: "-0.06em", color: c.fg }}><Letters text="Moneo" at={END.word} step={0.07} beats={0.8} rise={90} blur={24} /></div>
    <div style={{ position: "absolute", left: 0, right: 0, top: 620, textAlign: "center", fontFamily: font.display, fontWeight: 500, fontSize: 62, letterSpacing: "-0.03em", color: c.mutedFg }}>
      <Letters text="Your money. " at={END.tagline} step={0.03} rise={24} blur={10} /><Letters text="On your computer." at={END.tagline2} step={0.03} rise={24} blur={10} style={{ color: c.lime }} />
    </div>
    <div style={{ position: "absolute", left: 0, right: 0, top: 760, display: "flex", justifyContent: "center", opacity: ramp(t, END.cta, END.cta + 0.2), transform: `scale(${lerp(0.6, 1, pop(t, END.cta, 0.7))})` }}>
      <div style={{ display: "flex", alignItems: "center", gap: 18, padding: "26px 46px", borderRadius: 22, background: c.lime, boxShadow: `0 0 ${50 + Math.sin(t * 3) * 20}px rgb(203 242 107 / .45)` }}>
        <Download size={40} color={c.bg} /><span style={{ ...sans(40, c.bg, 600) }}>Download free</span><span style={{ ...mono(34, c.bg), opacity: 0.75 }}>indkhan.github.io/Moneo</span>
      </div>
    </div>
    <div style={{ position: "absolute", left: 0, right: 0, top: 905, textAlign: "center", ...mono(24, c.subtle), letterSpacing: "0.08em", opacity: ramp(t, END.footer, END.footer + 0.6) }}>v0.5.0 · WINDOWS · MACOS · LINUX · OPEN SOURCE, MIT</div>
    <div style={{ position: "absolute", left: 0, right: 0, bottom: 34, textAlign: "center", ...sans(19, "#5f605b"), opacity: ramp(t, END.footer + 1, END.footer + 2) }}>Sample data, not a real person's finances. Voice calls need an OpenAI API key. Data leaves your computer only for services you connect.</div>
    <AbsoluteFill style={{ background: "#000", opacity: fade }} />
    <AbsoluteFill style={{ background: "#fff", opacity: 0.9 * (1 - ramp(t, 0, 0.2, LINEAR)) }} />
  </AbsoluteFill>;
}
