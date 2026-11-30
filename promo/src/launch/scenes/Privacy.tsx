import { AbsoluteFill } from "remotion";
import { Logo } from "../fx";
import { Spoken } from "../voice";
import { c, clamp, font, IN, lerp, LINEAR, pop, ramp, shake, SNAP, useB } from "../theme";
import { PRIVACY } from "../timeline";
import { mono, sans } from "../ui";

const CX = 960, CY = 520, R = 360;
const CHIPS = ["N26 · €2,931.44", "Rent −€1,140.00", "Salary +€3,412.80", "REWE −€38.17", "All-World · 182.4 shares", "Japan · 71%", "Lieferando −€24.90", "Tax refund +€570.40"];
const THREATS = [{ label: "cloud sync", x: 260, y: 250 }, { label: "trackers", x: 1680, y: 270 }, { label: "data brokers", x: 1640, y: 880 }];
const ALLOWED = [{ label: "Your AI provider", x: 250, y: 600 }, { label: "Your bank · optional", x: 520, y: 960 }, { label: "Scalable Capital · optional", x: 1640, y: 560 }];
const STAMPS = ["No account.", "No sign-up.", "No Moneo server.", "Open source."];

function edge(x: number, y: number) {
  const a = Math.atan2(y - CY, x - CX);
  return [CX + Math.cos(a) * R, CY + Math.sin(a) * R] as const;
}

function Laptop({ t }: { t: number }) {
  const draw = ramp(t, PRIVACY.laptop, PRIVACY.laptop + 1.5, SNAP);
  return <svg width="1920" height="1080" style={{ position: "absolute", inset: 0 }}>
    <g fill="none" stroke={c.fg} strokeWidth="4" strokeLinejoin="round" strokeLinecap="round">
      <rect x={CX - 170} y={CY - 120} width="340" height="215" rx="16" pathLength={1} strokeDasharray={1} strokeDashoffset={1 - draw} />
      <path d={`M${CX - 220} ${CY + 125} L${CX + 220} ${CY + 125} L${CX + 190} ${CY + 98} L${CX - 190} ${CY + 98} Z`} pathLength={1} strokeDasharray={1} strokeDashoffset={1 - ramp(t, PRIVACY.laptop + 0.5, PRIVACY.laptop + 1.8)} />
    </g>
    <circle cx={CX} cy={CY} r={R} fill="rgb(203 242 107 / .03)" stroke={c.lime} strokeWidth="2.5" strokeDasharray="4 12" pathLength={1000} style={{ strokeDasharray: `${ramp(t, PRIVACY.laptop + 0.4, PRIVACY.laptop + 2.4) * 1000} 1000` }} transform={`rotate(${-90 + t * 4} ${CX} ${CY})`} />
  </svg>;
}

function Orbit({ t }: { t: number }) {
  const show = ramp(t, PRIVACY.laptop + 1.2, PRIVACY.laptop + 2.4);
  return <>{CHIPS.map((chip, i) => {
    const a = (i / CHIPS.length) * Math.PI * 2 + t * 0.22;
    const depth = (Math.sin(a) + 1) / 2;
    const x = CX + Math.cos(a) * 290, y = CY + Math.sin(a) * 235;
    return <div key={chip} style={{ position: "absolute", left: x, top: y, transform: `translate(-50%, -50%) scale(${lerp(0.7, 1.05, depth)})`, zIndex: depth > 0.5 ? 3 : 1, opacity: show * lerp(0.35, 1, depth), padding: "7px 14px", borderRadius: 10, background: "#16180f", border: "1px solid #3b4a1e", whiteSpace: "nowrap", ...mono(21, c.lime) }}>{chip}</div>;
  })}</>;
}

function Threats({ t }: { t: number }) {
  const fade = 1 - ramp(t, PRIVACY.allowed - 0.4, PRIVACY.allowed + 0.2);
  if (t < PRIVACY.threats || fade <= 0) return null;
  return <>
    <svg width="1920" height="1080" style={{ position: "absolute", inset: 0, opacity: fade }}>
      {THREATS.map((threat, i) => {
        const [ex, ey] = edge(threat.x, threat.y);
        const p = ramp(t, PRIVACY.threats + i * 0.3, PRIVACY.blocks[i], IN);
        const hit = ramp(t, PRIVACY.blocks[i], PRIVACY.blocks[i] + 0.8);
        return <g key={i}>
          <line x1={threat.x} y1={threat.y} x2={lerp(threat.x, ex, p)} y2={lerp(threat.y, ey, p)} stroke={c.danger} strokeWidth="3" strokeDasharray="8 10" opacity={1 - hit * 0.7} />
          {hit > 0 && <circle cx={ex} cy={ey} r={lerp(8, 70, hit)} fill="none" stroke={c.danger} strokeWidth={4 * (1 - hit)} />}
          {hit > 0 && <g transform={`translate(${ex} ${ey}) scale(${lerp(1.8, 1, Math.min(1, hit * 3))})`} opacity={1 - ramp(t, PRIVACY.allowed - 1, PRIVACY.allowed)}><path d="M-14 -14 L14 14 M14 -14 L-14 14" stroke={c.danger} strokeWidth="6" strokeLinecap="round" /></g>}
        </g>;
      })}
    </svg>
    {THREATS.map((threat, i) => <div key={i} style={{ position: "absolute", left: threat.x, top: threat.y, transform: "translate(-50%, -50%)", opacity: fade * ramp(t, PRIVACY.threats + i * 0.3, PRIVACY.threats + i * 0.3 + 0.4), padding: "12px 22px", borderRadius: 16, border: "1px solid #4a2a26", background: "#1d1312", ...sans(24, c.danger, 500) }}>{threat.label}</div>)}
  </>;
}

function Allowed({ t }: { t: number }) {
  if (t < PRIVACY.allowed) return null;
  return <>
    <svg width="1920" height="1080" style={{ position: "absolute", inset: 0 }}>
      {ALLOWED.map((node, i) => {
        const [ex, ey] = edge(node.x, node.y);
        const p = ramp(t, PRIVACY.allowed + i * 0.3, PRIVACY.allowed + 0.9 + i * 0.3);
        return <line key={i} x1={ex} y1={ey} x2={lerp(ex, node.x, p)} y2={lerp(ey, node.y, p)} stroke={c.lime} strokeWidth="3" strokeDasharray="14 10" strokeDashoffset={-t * 40} />;
      })}
    </svg>
    {ALLOWED.map((node, i) => {
      const p = pop(t, PRIVACY.allowed + 0.7 + i * 0.3, 0.5);
      return <div key={i} style={{ position: "absolute", left: node.x, top: node.y, transform: `translate(-50%, -50%) scale(${lerp(0.6, 1, p)})`, opacity: clamp(p * 2), padding: "12px 22px", borderRadius: 16, border: "1px solid #3b4a1e", background: "#151a0d", ...sans(24, c.lime, 500), whiteSpace: "nowrap" }}>{node.label}</div>;
    })}
    <div style={{ position: "absolute", left: 0, right: 0, top: 960, textAlign: "center", ...mono(26, c.mutedFg), letterSpacing: "0.14em", opacity: ramp(t, PRIVACY.allowed + 1.4, PRIVACY.allowed + 2) }}>ONLY WHAT YOU CONNECT</div>
  </>;
}

function Stamps({ t }: { t: number }) {
  const last = PRIVACY.stamps.findLastIndex(b => t >= b);
  if (last < 0) return null;
  const [sx, sy] = shake(t, PRIVACY.stamps[last], 16, 0.5);
  return <AbsoluteFill style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", transform: `translate(${sx}px, ${sy}px) scale(${lerp(1, 1.08, ramp(t, PRIVACY.together, PRIVACY.riser[1], LINEAR))})` }}>
    {STAMPS.map((stamp, i) => {
      if (i > last) return null;
      const p = ramp(t, PRIVACY.stamps[i], PRIVACY.stamps[i] + 0.35, SNAP);
      return <div key={stamp} style={{ display: "flex", alignItems: "center", gap: 30, fontFamily: font.display, fontWeight: 700, fontSize: 150, lineHeight: 1.05, letterSpacing: "-0.055em", color: i === 3 ? c.lime : c.fg, transform: `scale(${lerp(2.2, 1, p)})`, opacity: p, filter: `blur(${(1 - p) * 20}px)` }}>
        {stamp}{i === 3 && <span style={{ ...mono(34, c.bg), background: c.lime, borderRadius: 14, padding: "8px 18px", letterSpacing: 0 }}>MIT</span>}
      </div>;
    })}
  </AbsoluteFill>;
}

export function Privacy() {
  const t = useB();
  const diagram = 1 - ramp(t, PRIVACY.stamps[0] - 0.4, PRIVACY.stamps[0] + 0.3);
  const riser = ramp(t, PRIVACY.riser[0], PRIVACY.riser[1], x => x * x);
  const strobe = t > PRIVACY.riser[0] + 2 ? (Math.floor(t * 4) % 2 ? 0.08 : 0) * riser : 0;
  return <AbsoluteFill style={{ background: c.ink, overflow: "hidden" }}>
    <AbsoluteFill style={{ background: `radial-gradient(circle at 50% 48%, rgb(203 242 107 / ${0.08 * ramp(t, PRIVACY.laptop, PRIVACY.laptop + 2)}), transparent 45%)` }} />
    {t < PRIVACY.laptop + 0.3 && <AbsoluteFill style={{ display: "grid", placeItems: "center", opacity: 1 - ramp(t, PRIVACY.laptop - 0.5, PRIVACY.laptop) }}>
      <div style={{ ...sans(64, c.mutedFg, 500), fontFamily: font.display, letterSpacing: "-0.03em" }}><Spoken id="privIntro" at={PRIVACY.intro} /></div>
    </AbsoluteFill>}
    {diagram > 0 && <AbsoluteFill style={{ opacity: diagram, transform: `scale(${lerp(0.85, 1, diagram)})`, filter: diagram < 1 ? `blur(${(1 - diagram) * 14}px)` : undefined }}>
      <Laptop t={t} />
      <div style={{ position: "absolute", left: CX - 50, top: CY - 62, opacity: ramp(t, PRIVACY.laptop + 1.2, PRIVACY.laptop + 1.8) }}><Logo size={100} glow={0.8} /></div>
      <Orbit t={t} />
      <div style={{ position: "absolute", left: 0, right: 0, top: CY + R + 24, textAlign: "center", ...mono(24, c.lime), letterSpacing: "0.1em", opacity: ramp(t, PRIVACY.laptop + 1.8, PRIVACY.laptop + 2.4) * (1 - ramp(t, PRIVACY.allowed, PRIVACY.allowed + 0.5)) }}>127.0.0.1 · EVERYTHING LIVES HERE</div>
      <Threats t={t} />
      <Allowed t={t} />
      <div style={{ position: "absolute", left: 200, right: 200, top: 46, textAlign: "center", fontFamily: font.display, fontWeight: 600, fontSize: 50, letterSpacing: "-0.03em", opacity: ramp(t, PRIVACY.vo - 0.3, PRIVACY.vo) }}><Spoken id="privBody" at={PRIVACY.vo} accent={/computer|connect/} /></div>
    </AbsoluteFill>}
    <AbsoluteFill style={{ transform: `scale(${lerp(1, 0.5, riser)}) rotate(${riser * riser * 12}deg)`, opacity: 1 - ramp(t, PRIVACY.riser[1] - 0.6, PRIVACY.riser[1], IN), filter: riser > 0.3 ? `blur(${(riser - 0.3) * 20}px)` : undefined }}>
      <Stamps t={t} />
    </AbsoluteFill>
    <AbsoluteFill style={{ background: "#fff", opacity: strobe + ramp(t, PRIVACY.riser[1] - 0.25, PRIVACY.riser[1], IN) }} />
  </AbsoluteFill>;
}
