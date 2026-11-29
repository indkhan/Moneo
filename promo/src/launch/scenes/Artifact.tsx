import { AbsoluteFill } from "remotion";
import { ArrowUp, Mic, Paperclip, Pin } from "lucide-react";
import { Ambient, Burst, Caption, Flash, GridFloor, Letters, Shockwave, Sparkle, Spinner, Typed } from "../fx";
import { NOVEMBER } from "../data";
import { c, clamp, font, IN, lerp, LINEAR, money, pop, ramp, shake, SNAP, useB } from "../theme";
import { ARTIFACT } from "../timeline";
import { Bar, mono, sans } from "../ui";

const PROMPT = "Make a page that tells the story of my November. Make it beautiful.";

const CODE: [string, string][] = [
  ["k", "<section class=\"hero\">"], ["s", "  <p class=\"eyebrow\">Monthly money story</p>"], ["s", "  <h1 id=\"kept\"></h1>"], ["k", "</section>"],
  ["k", "<div class=\"kpis\" data-grid=\"3\"></div>"], ["k", "<figure id=\"donut\"></figure>"], ["k", "<div id=\"calendar\" class=\"heat\"></div>"],
  ["c", ""], ["k", "<script type=\"module\">"],
  ["v", "const { cashflow, spending, days, merchants } = window.MONEO_DATA;"],
  ["v", "const kept = BigInt(cashflow.net_minor);"],
  ["v", "const rate = Number((kept * 1000n) / BigInt(cashflow.in_minor)) / 10;"],
  ["f", "kept.textContent = `You kept ${money(kept, cashflow.currency)}.`;"],
  ["f", "kpi(\"Money in\", cashflow.in_minor);"], ["f", "kpi(\"Money out\", cashflow.out_minor);"], ["f", "kpi(\"Saving rate\", `${rate}%`);"],
  ["c", ""],
  ["v", "const total = spending.categories.reduce((sum, row) => sum + BigInt(row.out_minor), 0n);"],
  ["f", "donut(spending.categories, { inner: 0.64, sweep: 900, total });"],
  ["k", "for (const day of days.items) {"],
  ["f", "  cell(day.date).style.setProperty(\"--heat\", heat(day.out_minor));"],
  ["k", "}"],
  ["f", "merchants.items.slice(0, 5).forEach(row => bar(row, merchants.max_minor));"],
  ["k", "</script>"],
  ["c", ""], ["s", ".hero h1 { font: 700 9rem/0.9 var(--display); letter-spacing: -0.05em }"],
  ["s", ".hero h1 em { background: linear-gradient(90deg, var(--lime), var(--ai)) }"],
  ["s", ".heat { --cell: 64px; display: grid; grid-template-columns: repeat(7, var(--cell)) }"],
  ["s", "#donut path { transition: stroke-dashoffset 900ms var(--ease-out) }"],
];
const TONE: Record<string, string> = { k: "#b8a6ff", s: "#7ee0c3", v: "#eeece6", f: "#cbf26b", c: "#85867f" };

const BLUEPRINT = [
  { x: 0, y: 0, w: 900, h: 150, label: "hero · kept this month" },
  { x: 0, y: 175, w: 290, h: 110, label: "kpi" }, { x: 305, y: 175, w: 290, h: 110, label: "kpi" }, { x: 610, y: 175, w: 290, h: 110, label: "kpi" },
  { x: 0, y: 310, w: 420, h: 300, label: "donut · 13 categories" }, { x: 445, y: 310, w: 455, h: 300, label: "legend · bars" },
  { x: 0, y: 635, w: 500, h: 200, label: "calendar · 30 days" }, { x: 525, y: 635, w: 375, h: 200, label: "merchants · top 5" },
];

function CodeStream({ t }: { t: number }) {
  const p = ramp(t, ARTIFACT.build[0], ARTIFACT.build[1] - 0.4, LINEAR);
  const chars = CODE.reduce((sum, [, line]) => sum + line.length + 6, 0);
  let budget = p * chars;
  const lines = CODE.map(([tone, line]) => { const shown = Math.max(0, Math.min(line.length, Math.floor(budget))); budget -= line.length + 6; return [tone, line.slice(0, shown), budget > -6] as const; });
  const visible = lines.filter(([, , started]) => started).length;
  const scroll = Math.max(0, visible - 20) * 36;
  return <div style={{ position: "absolute", left: 70, top: 150, width: 800, height: 820, borderRadius: 24, background: "#0b0c0d", border: `1px solid ${c.border}`, overflow: "hidden", boxShadow: "0 40px 120px rgb(0 0 0 / .6)" }}>
    <div style={{ height: 52, display: "flex", alignItems: "center", gap: 12, padding: "0 20px", borderBottom: `1px solid ${c.border}`, ...mono(17, c.subtle) }}>
      <Spinner size={20} color={c.lime} /> write_page · november-story.html
      <span style={{ marginLeft: "auto", color: c.lime }}>{Math.round(p * 100)}%</span>
    </div>
    <div style={{ padding: "18px 22px", transform: `translateY(${-scroll}px)` }}>
      {lines.map(([tone, text, started], i) => started && <div key={i} style={{ display: "flex", gap: 18, height: 36, alignItems: "center", ...mono(17, TONE[tone]), whiteSpace: "pre" }}>
        <span style={{ color: "#4a4c52", width: 26, textAlign: "right" }}>{i + 1}</span>{text}
      </div>)}
    </div>
  </div>;
}

function Blueprint({ t }: { t: number }) {
  const [a, b] = ARTIFACT.build;
  return <div style={{ position: "absolute", left: 930, top: 150, width: 900, height: 840 }}>
    <div style={{ position: "absolute", left: 0, top: -40, ...mono(17, c.lime), letterSpacing: "0.14em" }}>LAYOUT · READING cashflow, investigate, transactions</div>
    {BLUEPRINT.map((box, i) => {
      const p = ramp(t, a + 0.3 + i * 0.38, a + 1 + i * 0.38);
      const fill = ramp(t, ARTIFACT.reveal - 0.2, ARTIFACT.reveal);
      return <div key={i} style={{ position: "absolute", left: box.x, top: box.y, width: box.w, height: box.h }}>
        <svg width={box.w} height={box.h} style={{ position: "absolute", inset: 0, overflow: "visible" }}>
          <rect x="1" y="1" width={box.w - 2} height={box.h - 2} rx="16" fill={`rgb(203 242 107 / ${0.05 * p + fill * 0.2})`} stroke={c.lime} strokeWidth="2" strokeDasharray="10 8" pathLength={1000} strokeDashoffset={0} style={{ strokeDasharray: `${p * 1000} 1000` }} />
        </svg>
        <span style={{ position: "absolute", left: 16, top: 12, ...mono(15, c.lime), opacity: ramp(t, a + 0.7 + i * 0.38, a + 1 + i * 0.38) }}>{box.label}</span>
        {i === 4 && p > 0.5 && <svg width="200" height="200" viewBox="0 0 200 200" style={{ position: "absolute", left: 110, top: 60, opacity: 0.6 }}><circle cx="100" cy="100" r="80" fill="none" stroke={c.lime} strokeWidth="2" strokeDasharray="6 8" /></svg>}
      </div>;
    })}
  </div>;
}

function Donut({ t, at, size }: { t: number; at: number; size: number }) {
  const total = NOVEMBER.categories.reduce((sum, row) => sum + row.minor, 0);
  const r = size / 2 - 40, circ = 2 * Math.PI * r;
  let offset = 0;
  const sweep = ramp(t, at, at + 2.4, SNAP);
  return <svg width={size} height={size} style={{ transform: `rotate(${-90 + (1 - sweep) * -120}deg)` }}>
    {NOVEMBER.categories.map(row => {
      const length = (row.minor / total) * circ;
      const start = offset; offset += length;
      const visible = clamp((sweep * circ - start) / length) * length;
      return <circle key={row.name} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={row.color} strokeWidth={row.name === "Rent" ? 58 : 66} strokeDasharray={`${Math.max(0, visible - 4)} ${circ}`} strokeDashoffset={-start} />;
    })}
  </svg>;
}

function Page({ t }: { t: number }) {
  const at = ARTIFACT.reveal;
  const kpis = [["Money in", money(NOVEMBER.in)], ["Money out", money(NOVEMBER.out)], ["Saving rate", "28.9%"]];
  const max = Math.max(...NOVEMBER.daily);
  return <div style={{ width: 1700, height: 1620, borderRadius: 40, background: "linear-gradient(160deg, #15161a, #101113 50%, #141219)", border: `1px solid ${c.border}`, position: "relative", overflow: "hidden", boxShadow: "0 80px 200px rgb(0 0 0 / .7)" }}>
    <div style={{ position: "absolute", width: 1100, height: 1100, right: -300, top: -500, background: "radial-gradient(circle, rgb(184 166 255 / .18), transparent 60%)" }} />
    <div style={{ position: "absolute", width: 1000, height: 1000, left: -400, top: 400, background: "radial-gradient(circle, rgb(203 242 107 / .1), transparent 60%)" }} />
    <div style={{ position: "absolute", left: 90, top: 80, right: 90 }}>
      <div style={{ ...mono(22, c.ai), letterSpacing: "0.18em" }}>MONTHLY MONEY STORY · NOVEMBER 2026</div>
      <div style={{ fontFamily: font.display, fontWeight: 700, fontSize: 150, lineHeight: 0.95, letterSpacing: "-0.055em", color: c.fg, marginTop: 24 }}>
        <Letters text="You kept " at={at + 0.1} step={0.03} rise={80} />
        <span style={{ background: "linear-gradient(90deg, #cbf26b, #b8a6ff)", WebkitBackgroundClip: "text", backgroundClip: "text", color: "transparent", display: "inline-block", opacity: ramp(t, at + 0.4, at + 0.8), transform: `translateY(${(1 - ramp(t, at + 0.4, at + 1)) * 80}px)` }}>€{(Math.round(NOVEMBER.kept * ramp(t, at + 0.4, at + 2.2, SNAP)) / 100).toLocaleString("en-IE", { minimumFractionDigits: 2 })}</span>.
      </div>
      <div style={{ ...sans(32, c.mutedFg), marginTop: 26, maxWidth: 1250, lineHeight: 1.4, opacity: ramp(t, at + 1, at + 1.6) }}>Your best month since June. The big one was <b style={{ color: c.fg }}>Lufthansa, €412.00</b> — flights for Japan, already earmarked.</div>
      <div style={{ display: "flex", gap: 24, marginTop: 44 }}>
        {kpis.map(([label, value], i) => {
          const p = pop(t, at + 1.2 + i * 0.2, 0.6);
          return <div key={label} style={{ flex: 1, padding: "28px 32px", borderRadius: 26, background: i === 2 ? "rgb(203 242 107 / .1)" : "rgb(255 255 255 / .03)", border: `1px solid ${i === 2 ? "#3b4a1e" : c.border}`, opacity: clamp(p * 2), transform: `translateY(${(1 - p) * 40}px)` }}>
            <div style={{ ...mono(18, c.subtle), letterSpacing: "0.1em" }}>{label.toUpperCase()}</div>
            <div style={{ fontFamily: font.display, fontWeight: 600, fontSize: 62, letterSpacing: "-0.04em", color: i === 2 ? c.lime : c.fg, marginTop: 8 }}>{value}</div>
          </div>;
        })}
      </div>
    </div>
    <div style={{ position: "absolute", left: 90, top: 640, width: 520, height: 520 }}>
      <Donut t={t} at={at + 1.6} size={520} />
      <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", textAlign: "center" }}>
        <div><div style={{ fontFamily: font.display, fontWeight: 600, fontSize: 56, color: c.fg, letterSpacing: "-0.04em" }}>{money(NOVEMBER.out)}</div><div style={sans(22, c.subtle)}>spent in 13 categories</div></div>
      </div>
    </div>
    <div style={{ position: "absolute", left: 700, top: 660, right: 90 }}>
      <div style={{ ...sans(30, c.fg, 600), marginBottom: 20 }}>Where it went</div>
      {NOVEMBER.categories.slice(0, 7).map((row, i) => {
        const p = ramp(t, at + 2 + i * 0.12, at + 3 + i * 0.12);
        return <div key={row.name} style={{ display: "flex", alignItems: "center", gap: 20, height: 62 }}>
          <span style={{ width: 14, height: 14, borderRadius: 7, background: row.color }} />
          <span style={{ width: 200, ...sans(25, c.fg) }}>{row.name}</span>
          <Bar p={(row.minor / 114_000) * p} color={row.color} height={14} style={{ flex: 1 }} />
          <span style={{ width: 170, textAlign: "right", ...mono(23) }}>{money(Math.round(row.minor * p))}</span>
        </div>;
      })}
    </div>
    <div style={{ position: "absolute", left: 90, top: 1215 }}>
      <div style={{ ...sans(30, c.fg, 600), marginBottom: 18 }}>Every day of November</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 66px)", gap: 8 }}>
        {Array.from({ length: 35 }, (_, cell) => {
          const day = cell - 6;
          if (day < 0 || day >= 30) return <div key={cell} />;
          const lit = ramp(t, at + 3 + day * 0.05, at + 3.4 + day * 0.05);
          const heat = Math.sqrt(NOVEMBER.daily[day] / max);
          return <div key={cell} style={{ width: 66, height: 46, borderRadius: 10, background: `rgb(${lerp(40, 184, heat)} ${lerp(42, 166, heat)} ${lerp(48, 255, heat)} / ${0.25 + 0.75 * lit})`, transform: `scale(${lerp(0.4, 1, lit)})`, boxShadow: heat > 0.9 && lit > 0.9 ? "0 0 24px rgb(184 166 255 / .8)" : undefined, display: "grid", placeItems: "center", ...mono(13, heat > 0.6 ? c.bg : c.subtle) }}>{day + 1}</div>;
        })}
      </div>
    </div>
    <div style={{ position: "absolute", left: 720, top: 1215, right: 90 }}>
      <div style={{ ...sans(30, c.fg, 600), marginBottom: 18 }}>Top merchants</div>
      {NOVEMBER.merchants.map((row, i) => {
        const p = ramp(t, at + 3.4 + i * 0.15, at + 4.2 + i * 0.15);
        return <div key={row.name} style={{ display: "flex", alignItems: "center", gap: 18, height: 60, borderBottom: `1px solid ${c.border}`, opacity: clamp(p * 2), transform: `translateX(${(1 - p) * 60}px)` }}>
          <span style={{ width: 36, ...mono(20, c.subtle) }}>{i + 1}</span>
          <span style={{ flex: 1, ...sans(26, c.fg, 500) }}>{row.name}</span>
          <span style={mono(20, c.subtle)}>{row.count}×</span>
          <span style={{ width: 160, textAlign: "right", ...mono(24) }}>{money(row.minor)}</span>
        </div>;
      })}
    </div>
  </div>;
}

function MiniCard({ title, value, sub, accent = c.fg, children }: { title: string; value: string; sub: string; accent?: string; children?: React.ReactNode }) {
  return <div style={{ width: "100%", height: "100%", boxSizing: "border-box", borderRadius: 30, background: c.card, border: `1px solid ${c.border}`, padding: "28px 32px", position: "relative", overflow: "hidden" }}>
    <div style={sans(22, c.mutedFg, 500)}>{title}</div>
    <div style={{ fontFamily: font.display, fontWeight: 600, fontSize: 58, letterSpacing: "-0.04em", color: accent, marginTop: 10 }}>{value}</div>
    <div style={{ ...sans(19, c.subtle), marginTop: 6 }}>{sub}</div>
    {children}
  </div>;
}

const SLOTS = [
  { x: 140, y: 170, w: 760, h: 330, kind: "nw" }, { x: 930, y: 170, w: 420, h: 330, kind: "budget" }, { x: 1380, y: 170, w: 400, h: 330, kind: "japan" },
  { x: 140, y: 530, w: 520, h: 380, kind: "target" }, { x: 690, y: 530, w: 520, h: 380, kind: "coming" }, { x: 1240, y: 530, w: 540, h: 380, kind: "cash" },
];

function HomeGrid({ t, landed }: { t: number; landed: number }) {
  return <>
    {SLOTS.map((slot, i) => {
      if (slot.kind === "target") return <div key={i} style={{ position: "absolute", left: slot.x, top: slot.y, width: slot.w, height: slot.h, borderRadius: 30, border: `2px dashed rgb(203 242 107 / ${0.5 * (1 - landed)})` }} />;
      const p = ramp(t, ARTIFACT.pin + 0.2 + i * 0.08, ARTIFACT.pin + 0.9 + i * 0.08);
      const push = landed > 0 && landed < 1 ? Math.sin(landed * Math.PI) * 12 : 0;
      return <div key={i} style={{ position: "absolute", left: slot.x, top: slot.y, width: slot.w, height: slot.h, opacity: p, transform: `translateY(${(1 - p) * 60}px) scale(${1 - push / 400})` }}>
        {slot.kind === "nw" && <MiniCard title="Net worth" value="€63,936.41" sub="+€1,293.86 this month · +2.1%" />}
        {slot.kind === "budget" && <MiniCard title="Groceries" value="€312.47" sub="of €400.00 · 2 days left"><Bar p={0.78} height={10} style={{ marginTop: 24 }} /></MiniCard>}
        {slot.kind === "japan" && <MiniCard title="Japan in April" value="71%" sub="€3,180 of €4,500" accent={c.lime} />}
        {slot.kind === "coming" && <MiniCard title="Coming up" value="€1,705.98" sub="Rent, savings plan, Spotify, Vodafone" />}
        {slot.kind === "cash" && <MiniCard title="Cash flow · 6 months" value="+€6,912" sub="kept since June"><div style={{ display: "flex", alignItems: "flex-end", gap: 14, height: 120, marginTop: 20 }}>{[0.82, 0.9, 0.86, 0.95, 0.88, 1].map((h, j) => <div key={j} style={{ flex: 1, display: "flex", gap: 4, alignItems: "flex-end", height: "100%" }}><div style={{ flex: 1, height: `${h * 100}%`, background: c.lime, borderRadius: 6 }} /><div style={{ flex: 1, height: `${h * 70}%`, background: c.chartOut, borderRadius: 6 }} /></div>)}</div></MiniCard>}
      </div>;
    })}
  </>;
}

function StoryCard() {
  return <div style={{ width: 520, height: 380, boxSizing: "border-box", borderRadius: 30, background: "linear-gradient(160deg, #1b1c22, #15161a)", border: `1px solid ${c.aiBorder}`, padding: "28px 32px", position: "relative", overflow: "hidden" }}>
    <div style={{ display: "flex", alignItems: "center", gap: 10, ...sans(22, c.ai, 500) }}><Sparkle size={20} />November story</div>
    <div style={{ fontFamily: font.display, fontWeight: 700, fontSize: 70, letterSpacing: "-0.05em", marginTop: 10, background: "linear-gradient(90deg, #cbf26b, #b8a6ff)", WebkitBackgroundClip: "text", backgroundClip: "text", color: "transparent" }}>€1,204.66</div>
    <div style={sans(20, c.subtle)}>kept · 28.9% of what came in</div>
    <div style={{ display: "flex", height: 18, borderRadius: 9, overflow: "hidden", marginTop: 34, gap: 3 }}>{NOVEMBER.categories.map(row => <div key={row.name} style={{ flex: row.minor, background: row.color }} />)}</div>
    <div style={{ display: "flex", justifyContent: "space-between", marginTop: 16, ...mono(17, c.subtle) }}><span>Rent €1,140</span><span>Travel €412</span><span>Groceries €312</span></div>
  </div>;
}

export function Artifact() {
  const t = useB();
  const title = ramp(t, 0, 0.4) * (1 - ramp(t, 1.5, 1.95, SNAP));
  const prompt = ramp(t, 1.7, 2.3) * (1 - ramp(t, ARTIFACT.build[0] - 0.2, ARTIFACT.build[0] + 0.3, IN));
  const building = t >= ARTIFACT.build[0] - 0.2 && t < ARTIFACT.reveal + 0.3;
  const reveal = t >= ARTIFACT.reveal;
  const [sx, sy] = shake(t, ARTIFACT.reveal, 20, 0.9);
  const tour = ARTIFACT.tour;
  const panY = lerp(0, -560, ramp(t, tour[0] + 2.4, tour[0] + 4.2, SNAP)) + lerp(0, -560, ramp(t, tour[0] + 5.2, tour[0] + 6.6, SNAP));
  const zoomOut = ramp(t, tour[1] - 1.2, tour[1] + 0.2, SNAP);
  const pin = ramp(t, ARTIFACT.pin + 0.3, ARTIFACT.land, SNAP);
  const landed = ramp(t, ARTIFACT.land, ARTIFACT.land + 0.8);
  const pageScale = lerp(lerp(1.02, 0.56, zoomOut), 0.31, pin);
  const pageX = lerp(960, 140 + 260, pin), pageY = lerp(lerp(lerp(560 + 810 - 470, 540, zoomOut) + panY * (1 - zoomOut), 540, zoomOut), 530 + 190, pin);
  const pageRot = `perspective(2400px) rotateX(${lerp(0, 14, zoomOut) * (1 - pin)}deg) rotateY(${lerp(0, -16, zoomOut) * (1 - pin)}deg)`;
  const home = ramp(t, ARTIFACT.pin, ARTIFACT.pin + 0.8);
  const outP = ramp(t, ARTIFACT.out, 28, IN);
  return <AbsoluteFill style={{ background: c.bg, overflow: "hidden" }}>
    <Ambient lime={0.06} ai={0.14} />
    {t < 2 && <AbsoluteFill style={{ display: "grid", placeItems: "center", opacity: title }}>
      <div style={{ fontFamily: font.display, fontWeight: 700, fontSize: 260, letterSpacing: "-0.06em", color: c.fg, position: "relative" }}>
        <span style={{ position: "absolute", left: 6, top: 0, color: "#ff3b6b", opacity: 0.6, mixBlendMode: "screen", transform: `translateX(${Math.sin(t * 40) * 8 * (1 - ramp(t, 0, 1))}px)` }}>Build anything.</span>
        <span style={{ position: "absolute", left: -6, top: 0, color: "#3bd0ff", opacity: 0.6, mixBlendMode: "screen", transform: `translateX(${Math.cos(t * 37) * 8 * (1 - ramp(t, 0, 1))}px)` }}>Build anything.</span>
        <span style={{ position: "relative" }}><Letters text="Build " at={0} step={0.05} beats={0.4} /><Letters text="anything." at={0.3} step={0.05} beats={0.4} style={{ color: c.lime }} /></span>
      </div>
    </AbsoluteFill>}
    {prompt > 0 && <AbsoluteFill style={{ display: "grid", placeItems: "center", opacity: prompt, transform: `scale(${lerp(0.94, 1, prompt)}) translateY(${ramp(t, ARTIFACT.build[0] - 0.2, ARTIFACT.build[0] + 0.3) * -200}px)` }}>
      <div style={{ width: 1300 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 14, ...sans(28, c.ai, 500), marginBottom: 22 }}><Sparkle size={28} />New artifact</div>
        <div style={{ borderRadius: 32, border: `1px solid ${c.aiBorder}`, background: "#141518", padding: "34px 38px 90px", position: "relative", boxShadow: "0 0 120px rgb(184 166 255 / .12)" }}>
          <div style={{ ...sans(42, c.fg), lineHeight: 1.35 }}><Typed text={PROMPT} from={ARTIFACT.type[0]} to={ARTIFACT.type[1]} /></div>
          <div style={{ position: "absolute", left: 36, bottom: 26, color: c.subtle }}><Paperclip size={28} /></div>
          <div style={{ position: "absolute", right: 110, bottom: 30, color: c.subtle }}><Mic size={28} /></div>
          <div style={{ position: "absolute", right: 28, bottom: 18, width: 64, height: 64, borderRadius: 32, background: t > ARTIFACT.type[1] ? c.lime : "#3a4a1c", display: "grid", placeItems: "center", color: c.bg }}><ArrowUp size={30} /></div>
        </div>
      </div>
    </AbsoluteFill>}
    {building && <AbsoluteFill style={{ opacity: ramp(t, ARTIFACT.build[0], ARTIFACT.build[0] + 0.4) * (1 - ramp(t, ARTIFACT.reveal, ARTIFACT.reveal + 0.3)) }}>
      <GridFloor opacity={0.6} speed={2} color="rgb(203 242 107 / .08)" />
      <CodeStream t={t} />
      <Blueprint t={t} />
    </AbsoluteFill>}
    {reveal && <AbsoluteFill style={{ transform: `translate(${sx}px, ${sy}px) scale(${1 - outP * 0.3})`, opacity: 1 - outP, filter: outP > 0 ? `blur(${outP * 20}px)` : undefined }}>
      <AbsoluteFill style={{ opacity: home, transform: `perspective(2400px) rotateX(${lerp(8, 0, landed)}deg) scale(${lerp(1.06, 1, home)})` }}>
        <div style={{ position: "absolute", left: 140, top: 70, display: "flex", alignItems: "center", gap: 18, ...sans(40, c.fg, 600), fontFamily: font.display, letterSpacing: "-0.03em" }}>Overview<span style={{ ...sans(20, c.subtle), fontFamily: font.mono, letterSpacing: 0 }}>· your Home</span></div>
        <HomeGrid t={t} landed={landed} />
      </AbsoluteFill>
      <div style={{ position: "absolute", left: pageX, top: pageY, transform: `translate(-50%, -50%) ${pageRot} scale(${pageScale})`, transformOrigin: "50% 50%" }}>
        <div style={{ position: "relative", opacity: 1 - ramp(pin, 0.75, 0.95, LINEAR) }}><Page t={t} /></div>
        <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", opacity: ramp(pin, 0.7, 0.95, LINEAR) }}><div style={{ transform: `scale(${1 / 0.31})` }}><StoryCard /></div></div>
      </div>
      {t >= ARTIFACT.pin - 1 && t < ARTIFACT.pin + 0.6 && <div style={{ position: "absolute", right: 120, top: 70, display: "flex", alignItems: "center", gap: 12, padding: "16px 28px", borderRadius: 18, background: c.lime, ...sans(26, c.bg, 600), opacity: ramp(t, ARTIFACT.pin - 1, ARTIFACT.pin - 0.6) * (1 - ramp(t, ARTIFACT.pin + 0.2, ARTIFACT.pin + 0.6)), transform: `scale(${1 - 0.1 * ramp(t, ARTIFACT.pin - 0.1, ARTIFACT.pin) * (1 - ramp(t, ARTIFACT.pin, ARTIFACT.pin + 0.2))})` }}><Pin size={24} />Add to Home</div>}
      <Shockwave at={ARTIFACT.land} x={400} y={720} rings={3} size={700} />
      <Burst at={ARTIFACT.land} x={400} y={720} count={60} spread={500} seed={21} />
      <AbsoluteFill style={{ background: "linear-gradient(0deg, rgb(8 9 10 / .95), transparent 45%)", opacity: ramp(t, ARTIFACT.caption - 0.4, ARTIFACT.caption + 0.4) }} />
      <Caption at={ARTIFACT.caption} until={24} kicker="Artifacts" text="Pinned to Home. Live with your numbers." y={900} size={74} />
      <Caption at={24.2} until={ARTIFACT.out} kicker="Sandboxed" text="No internet access. Your data stays put." y={900} size={74} />
    </AbsoluteFill>}
    <Flash at={ARTIFACT.reveal} beats={0.5} color="#fff" max={0.85} />
  </AbsoluteFill>;
}
