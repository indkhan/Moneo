import { AbsoluteFill } from "remotion";
import { Ambient, Chip, Odometer, WhipOut } from "../fx";
import { SpokenCaption } from "../voice";
import { ACCOUNTS, BUDGETS, COMING_UP, DEBTS, INVESTMENTS, MONTH_DELTA, NET_WORTH, SERIES } from "../data";
import { c, clamp, font, lerp, LINEAR, money, ramp, SNAP, useB } from "../theme";
import { NETWORTH } from "../timeline";
import { Bar, CallButton, Card, linePath, mono, sans, Sidebar, TopBar } from "../ui";

const CARD = { left: 156, top: 262, width: 1110, height: 590 };
const CHART = { w: 1030, h: 200 };

function NetWorthCard({ t, chrome }: { t: number; chrome: number }) {
  const count = ramp(t, NETWORTH.count[0], NETWORTH.count[1], SNAP);
  const draw = ramp(t, NETWORTH.chart[0], NETWORTH.chart[1], x => 1 - Math.pow(1 - x, 2.2));
  const { d, area, head } = linePath(SERIES, CHART.w, CHART.h, Math.max(0.002, draw));
  const delta = ramp(t, NETWORTH.delta, NETWORTH.delta + 0.6);
  return <div style={{ position: "absolute", ...CARD, borderRadius: 30, background: `rgb(22 23 26 / ${chrome})`, border: `1px solid rgb(36 38 42 / ${chrome})`, boxSizing: "border-box", padding: "34px 40px" }}>
    <div style={{ display: "flex", alignItems: "center", gap: 16, opacity: ramp(t, 0.4, 1) }}>
      <span style={sans(24, c.fg, 600)}>Net worth</span>
      <Chip color={c.mutedFg} style={{ fontSize: 17, padding: "4px 14px" }}>traced · 6 accounts · 41 valuations</Chip>
      <Chip color={c.mutedFg} style={{ marginLeft: "auto", fontSize: 17, padding: "4px 14px" }}>EUR</Chip>
    </div>
    <div style={{ display: "flex", alignItems: "flex-end", gap: 26, marginTop: 22, height: 120 }}>
      <Odometer value={Math.round(NET_WORTH * count)} size={118} />
      <div style={{ ...mono(23, c.lime), marginBottom: 14, opacity: delta, transform: `translateX(${(1 - delta) * -30}px)`, whiteSpace: "nowrap" }}>+{money(MONTH_DELTA)} this month · +1.9%</div>
    </div>
    <div style={{ ...mono(18, c.subtle), marginTop: 10, opacity: delta }}>+€1,412.30 money in and out · −€207.64 investments · 0 newly added</div>
    <svg width={CHART.w} height={CHART.h + 20} style={{ position: "absolute", left: 40, top: 262, overflow: "visible" }}>
      <defs>
        <linearGradient id="nwfill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor={c.lime} stopOpacity="0.28" /><stop offset="1" stopColor={c.lime} stopOpacity="0" /></linearGradient>
        <filter id="nwglow"><feGaussianBlur stdDeviation="6" /></filter>
      </defs>
      <path d={area} fill="url(#nwfill)" />
      <path d={d} fill="none" stroke={c.lime} strokeWidth="7" opacity="0.5" filter="url(#nwglow)" />
      <path d={d} fill="none" stroke={c.lime} strokeWidth="3" strokeLinejoin="round" />
      {draw < 1 && draw > 0.01 && <circle cx={head[0]} cy={head[1]} r="9" fill={c.lime} style={{ filter: `drop-shadow(0 0 14px ${c.lime})` }} />}
      {draw >= 1 && <circle cx={head[0]} cy={head[1]} r={7 + Math.sin(t * 6) * 2} fill={c.lime} />}
    </svg>
    <div style={{ position: "absolute", left: 40, right: 40, top: 488, display: "flex", justifyContent: "space-between", ...mono(17, c.subtle), opacity: draw }}>
      <span>Dec 2025</span><span>Jun 2026</span><span>Nov 2026</span>
    </div>
    <div style={{ position: "absolute", left: 40, right: 40, top: 528, display: "flex", gap: 0, opacity: chrome }}>
      {["Accounts", "Investments & assets", "Debts"].map(label => <div key={label} style={{ flex: 1 }}>
        <span style={sans(17, c.mutedFg)}>{label}</span>
      </div>)}
    </div>
    <div style={{ position: "absolute", left: 40, right: 40, top: 552, display: "flex", opacity: chrome }}>
      {[ACCOUNTS, INVESTMENTS, -DEBTS].map(minor => <div key={minor} style={{ flex: 1, ...mono(22) }}>{money(minor)}</div>)}
    </div>
  </div>;
}

function Budgets({ t, at }: { t: number; at: number }) {
  return <Card title="Budgets" right={<span style={{ ...sans(18, c.lime), textDecoration: "underline" }}>Manage</span>} style={{ left: 1296, top: 262, width: 588, height: 590 }}>
    {BUDGETS.map((budget, i) => {
      const p = ramp(t, at + 0.3 + i * 0.15, at + 1.6 + i * 0.15);
      const over = budget.spent > budget.limit;
      return <div key={budget.name} style={{ marginBottom: 18 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
          <span style={sans(21, c.fg, 500)}>{budget.name}</span>
          <span style={mono(17, over ? c.danger : c.fg)}>{money(Math.round(budget.spent * p))} / {money(budget.limit)}</span>
        </div>
        <Bar p={(budget.spent / budget.limit) * p} color={over ? c.danger : c.lime} height={7} style={{ marginTop: 9 }} />
        <div style={{ ...sans(16, over ? c.danger : c.subtle), marginTop: 6 }}>{over ? "€6.35 over · 2 days left" : budget.name === "Groceries" ? "€87.53 left for 2 days" : "On track"}</div>
      </div>;
    })}
  </Card>;
}

function ComingUp() {
  return <Card title="Coming up" right={<span style={mono(17, c.subtle)}>€1,705.98 · 7 days</span>} style={{ left: 1296, top: 878, width: 588, height: 420 }}>
    {COMING_UP.map(item => <div key={item.name} style={{ display: "flex", alignItems: "center", gap: 18, padding: "10px 0", borderBottom: `1px solid ${c.border}` }}>
      <div style={{ width: 52, height: 52, borderRadius: 12, border: `1px solid ${c.border}`, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center" }}>
        <span style={mono(11, c.subtle)}>{item.month}</span><span style={sans(20, c.fg, 600)}>{item.day}</span>
      </div>
      <div style={{ flex: 1 }}><div style={sans(20, c.fg, 500)}>{item.name}</div><div style={sans(15, c.subtle)}>{item.sub}</div></div>
      <span style={mono(19)}>{money(item.amount)}</span>
    </div>)}
  </Card>;
}

function Lower() {
  return <>
    <Card title="Eating out" right={<span style={sans(19, c.lime)}>Open</span>} style={{ left: 156, top: 878, width: 540, height: 300 }}>
      <div style={{ fontFamily: font.display, fontWeight: 600, fontSize: 54, color: c.fg, letterSpacing: "-0.04em" }}>€138.90 <span style={sans(20, c.subtle)}>of €180.00</span></div>
      <Bar p={0.77} height={9} style={{ marginTop: 16 }} />
    </Card>
    <Card title="Japan in April" right={<span style={sans(19, c.lime)}>Plan</span>} style={{ left: 722, top: 878, width: 544, height: 300 }}>
      <div style={{ fontFamily: font.display, fontWeight: 600, fontSize: 54, color: c.fg, letterSpacing: "-0.04em" }}>€3,180 <span style={sans(20, c.subtle)}>of €4,500</span></div>
      <div style={{ display: "flex", gap: 6, marginTop: 18 }}>{Array.from({ length: 10 }, (_, i) => <div key={i} style={{ flex: 1, height: 9, borderRadius: 5, background: i < 7 ? c.lime : "#25272c" }} />)}</div>
    </Card>
  </>;
}

export function NetWorth() {
  const t = useB();
  const iris = ramp(t, 0, 1.1, x => x * x);
  const build = ramp(t, NETWORTH.build, NETWORTH.build + 1.6, SNAP);
  const heroScale = lerp(1.42, 1, build), heroX = lerp(960 - (CARD.left + CARD.width / 2), 0, build), heroY = lerp(560 - (CARD.top + CARD.height / 2), 0, build);
  const fly = (offset: number) => ramp(t, NETWORTH.build + 0.4 + offset, NETWORTH.build + 1.6 + offset);
  const orbit = ramp(t, NETWORTH.build + 1.2, NETWORTH.out, LINEAR);
  const explode = ramp(t, NETWORTH.build + 5, NETWORTH.build + 7.5) * (1 - ramp(t, NETWORTH.out - 3.5, NETWORTH.out - 1.5));
  const camera = `perspective(2200px) translateY(${lerp(0, 60, orbit)}px) rotateX(${lerp(0, 22, ramp(t, NETWORTH.build + 1.2, NETWORTH.build + 6))}deg) rotateY(${lerp(0, -18, ramp(t, NETWORTH.build + 1.2, NETWORTH.build + 7))}deg) rotateZ(${lerp(0, 4, orbit)}deg) scale(${lerp(1, 0.86, ramp(t, NETWORTH.build + 1.2, NETWORTH.build + 7))})`;
  const layer = (z: number, offset: number, from: [number, number] = [0, 120]) => ({ transform: `translate3d(${(1 - fly(offset)) * from[0]}px, ${(1 - fly(offset)) * from[1]}px, ${z * explode}px)`, opacity: fly(offset), transformStyle: "preserve-3d" as const });
  return <WhipOut at={NETWORTH.out} beats={0.8}>
    <AbsoluteFill style={{ background: c.bg }}>
      <Ambient lime={0.08} ai={0.1} />
      <AbsoluteFill style={{ transform: camera, transformStyle: "preserve-3d", transformOrigin: "50% 45%" }}>
        <div style={{ position: "absolute", inset: 0, ...layer(-140, 0, [-200, 0]) }}><Sidebar /></div>
        <div style={{ position: "absolute", inset: 0, ...layer(-60, 0.1, [0, -100]) }}><TopBar /></div>
        <div style={{ position: "absolute", left: 156, top: 128, ...layer(40, 0.15, [0, 60]) }}>
          <div style={mono(17, c.subtle)}>SUNDAY · 29 NOVEMBER 2026</div>
          <div style={{ fontFamily: font.display, fontWeight: 600, fontSize: 64, color: c.fg, letterSpacing: "-0.045em", marginTop: 4 }}>Overview</div>
        </div>
        <div style={{ position: "absolute", right: 36, top: 150, ...layer(120, 0.25, [200, 0]) }}><CallButton /></div>
        <div style={{ position: "absolute", inset: 0, transformStyle: "preserve-3d", transform: `translate3d(${heroX}px, ${heroY}px, ${90 * explode}px) scale(${heroScale})`, transformOrigin: `${CARD.left + CARD.width / 2}px ${CARD.top + CARD.height / 2}px` }}>
          <NetWorthCard t={t} chrome={build} />
        </div>
        <div style={{ position: "absolute", inset: 0, ...layer(200, 0.2, [300, 0]) }}><Budgets t={t} at={NETWORTH.build + 0.4} /></div>
        <div style={{ position: "absolute", inset: 0, ...layer(150, 0.35, [300, 200]) }}><ComingUp /></div>
        <div style={{ position: "absolute", inset: 0, ...layer(60, 0.45, [0, 300]) }}><Lower /></div>
      </AbsoluteFill>
      <AbsoluteFill style={{ background: "linear-gradient(90deg, rgb(8 9 10 / .97), rgb(8 9 10 / .9) 42%, transparent 68%)", opacity: ramp(t, NETWORTH.caption - 0.5, NETWORTH.caption + 0.5) * (1 - ramp(t, NETWORTH.out - 1.5, NETWORTH.out - 0.5)) }} />
      <SpokenCaption id="nwVo" at={NETWORTH.vo} from={NETWORTH.caption} until={NETWORTH.out - 0.6} kicker="Overview" y={640} size={88} width={900} accent={/number|cent/} />
      <AbsoluteFill style={{ background: c.lime, maskImage: `radial-gradient(circle at 50% 50%, transparent ${iris * 140}%, black ${iris * 140 + 1}%)`, WebkitMaskImage: `radial-gradient(circle at 50% 50%, transparent ${iris * 140}%, black ${iris * 140 + 1}%)`, opacity: clamp(1 - iris * 1.2 + 0.2) }} />
    </AbsoluteFill>
  </WhipOut>;
}
