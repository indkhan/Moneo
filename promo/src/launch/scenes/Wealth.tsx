import { AbsoluteFill } from "remotion";
import { Ambient, Letters, Odometer, WhipIn } from "../fx";
import { GOALS, HOLDINGS, INVESTMENTS } from "../data";
import { c, clamp, font, IN, lerp, money, pop, ramp, SNAP, useB } from "../theme";
import { WEALTH } from "../timeline";
import { mono, sans } from "../ui";

const PERIODS = [["1 week", "+€312.88"], ["1 month", "+€1,018.40"], ["This year", "+€6,204.17"], ["All time", "+€7,075.57"]];

function Title({ t, at, kicker, lines }: { t: number; at: number; kicker: string; lines: string[] }) {
  return <div style={{ position: "absolute", left: 110, top: 260, width: 660 }}>
    <div style={{ ...mono(26, c.lime), letterSpacing: "0.16em", opacity: ramp(t, at, at + 0.4) }}>{kicker}</div>
    <div style={{ fontFamily: font.display, fontWeight: 700, fontSize: 112, lineHeight: 0.98, letterSpacing: "-0.055em", color: c.fg, marginTop: 20 }}>
      {lines.map((line, i) => <div key={i}><Letters text={line} at={at + 0.1 + i * 0.3} step={0.04} style={i === lines.length - 1 ? { color: c.lime } : undefined} /></div>)}
    </div>
  </div>;
}

function Holdings({ t }: { t: number }) {
  const at = WEALTH.holdings;
  const count = ramp(t, at + 0.2, at + 2.6, SNAP);
  return <div style={{ width: 1080, height: 900, borderRadius: 36, background: c.card, border: `1px solid ${c.border}`, padding: "40px 46px", boxSizing: "border-box", boxShadow: "0 60px 160px rgb(0 0 0 / .6)" }}>
    <div style={sans(24, c.mutedFg, 500)}>Investments & assets</div>
    <div style={{ marginTop: 10 }}><Odometer value={Math.round(INVESTMENTS * count)} size={96} /></div>
    <div style={{ display: "flex", gap: 12, marginTop: 22 }}>
      {PERIODS.map(([label, value], i) => {
        const p = pop(t, at + 1 + i * 0.12, 0.5);
        return <div key={label} style={{ padding: "12px 18px", borderRadius: 16, border: `1px solid ${c.border}`, opacity: clamp(p * 2), transform: `scale(${lerp(0.7, 1, p)})` }}>
          <div style={sans(16, c.mutedFg)}>{label}</div><div style={{ ...mono(21, c.lime), marginTop: 4 }}>{value}</div>
        </div>;
      })}
    </div>
    <div style={{ display: "flex", height: 22, borderRadius: 11, overflow: "hidden", gap: 3, marginTop: 34 }}>
      {HOLDINGS.map((row, i) => <div key={row.name} style={{ flex: row.minor * ramp(t, at + 1.4 + i * 0.12, at + 2.4 + i * 0.12, SNAP) + 0.0001, background: row.color }} />)}
    </div>
    <div style={{ display: "flex", gap: 22, marginTop: 14, ...sans(17, c.mutedFg) }}>
      {HOLDINGS.map(row => <span key={row.name} style={{ display: "inline-flex", alignItems: "center", gap: 8 }}><span style={{ width: 10, height: 10, borderRadius: 5, background: row.color }} />{row.name.split(" ").slice(0, 2).join(" ")} {(row.minor / INVESTMENTS * 100).toFixed(1)}%</span>)}
    </div>
    <div style={{ marginTop: 26, borderRadius: 22, border: `1px solid ${c.border}`, overflow: "hidden" }}>
      {HOLDINGS.map((row, i) => {
        const p = ramp(t, at + 2 + i * 0.18, at + 2.8 + i * 0.18);
        return <div key={row.name} style={{ display: "flex", alignItems: "center", padding: "16px 24px", borderTop: i ? `1px solid ${c.border}` : undefined, opacity: p, transform: `translateX(${(1 - p) * 80}px)` }}>
          <div style={{ flex: 1 }}><div style={sans(24, c.fg, 500)}>{row.name}</div><div style={{ ...sans(17, c.subtle), marginTop: 2 }}>{row.sub}</div></div>
          <div style={{ textAlign: "right" }}>
            <div style={mono(24)}>{money(Math.round(row.minor * p))}</div>
            {row.gain !== 0 && <div style={{ ...mono(17, row.gain > 0 ? c.lime : c.danger), marginTop: 2 }}>{row.gain > 0 ? "+" : ""}{money(row.gain)} {row.gain > 0 ? "+" : ""}{row.pct}%</div>}
          </div>
        </div>;
      })}
    </div>
  </div>;
}

function Goals({ t }: { t: number }) {
  const at = WEALTH.plan;
  return <div style={{ width: 1080, display: "flex", flexDirection: "column", gap: 22 }}>
    {GOALS.map((goal, i) => {
      const p = pop(t, at + 0.4 + i * 0.25, 0.7);
      const fill = ramp(t, at + 0.9 + i * 0.25, at + 2.6 + i * 0.25, SNAP);
      const pct = goal.saved / goal.target;
      const done = pct >= 1;
      return <div key={goal.name} style={{ padding: "32px 40px", borderRadius: 32, background: c.card, border: `1px solid ${done && fill > 0.95 ? "#3b4a1e" : c.border}`, opacity: clamp(p * 2), transform: `translateX(${(1 - p) * 200}px) rotateY(${(1 - p) * -20}deg)`, boxShadow: "0 40px 120px rgb(0 0 0 / .5)" }}>
        <div style={{ display: "flex", alignItems: "baseline" }}>
          <span style={sans(30, c.fg, 600)}>{goal.name}</span>
          <span style={{ marginLeft: "auto", ...mono(20, done ? c.lime : c.mutedFg) }}>{goal.eta}</span>
        </div>
        <div style={{ display: "flex", alignItems: "baseline", gap: 14, marginTop: 10 }}>
          <span style={{ fontFamily: font.display, fontWeight: 600, fontSize: 64, letterSpacing: "-0.04em", color: c.fg }}>{money(Math.round(goal.saved * fill)).replace(".00", "")}</span>
          <span style={mono(22, c.subtle)}>of {money(goal.target).replace(".00", "")} · {goal.plan}</span>
        </div>
        <div style={{ display: "flex", gap: 8, marginTop: 18 }}>
          {Array.from({ length: 20 }, (_, s) => {
            const on = (s + 1) / 20 <= pct * fill + 0.001;
            return <div key={s} style={{ flex: 1, height: 14, borderRadius: 7, background: on ? c.lime : "#25272c", boxShadow: on && fill < 1 ? `0 0 14px ${c.lime}` : undefined }} />;
          })}
        </div>
      </div>;
    })}
  </div>;
}

export function Wealth() {
  const t = useB();
  const flip = ramp(t, WEALTH.plan - 0.4, WEALTH.plan + 0.4, SNAP);
  const out = ramp(t, WEALTH.out, 16, IN);
  const drift = lerp(-6, 6, ramp(t, 0, 16, x => x));
  return <WhipIn beats={0.6} dir={-1}>
    <AbsoluteFill style={{ background: c.bg, overflow: "hidden", opacity: 1 - out, transform: `scale(${1 - out * 0.15})` }}>
      <Ambient lime={0.12} ai={0.06} />
      <div style={{ opacity: 1 - flip }}><Title t={t} at={0} kicker="WEALTH" lines={["Watch it", "grow."]} /></div>
      {t >= WEALTH.plan - 0.2 && <Title t={t} at={WEALTH.plan} kicker="PLAN" lines={["Know when", "you'll", "get there."]} />}
      <AbsoluteFill style={{ perspective: 2400 }}>
        <div style={{ position: "absolute", left: 810, top: 90, transform: `rotateY(${drift + flip * 90}deg)`, transformOrigin: "0 50%", opacity: 1 - ramp(flip, 0.5, 0.6), transformStyle: "preserve-3d" }}><Holdings t={t} /></div>
        {t >= WEALTH.plan - 0.4 && <div style={{ position: "absolute", left: 810, top: 160, transform: `rotateY(${drift + (1 - flip) * -90}deg)`, transformOrigin: "100% 50%", opacity: ramp(flip, 0.4, 0.5) }}><Goals t={t} /></div>}
      </AbsoluteFill>
    </AbsoluteFill>
  </WhipIn>;
}
