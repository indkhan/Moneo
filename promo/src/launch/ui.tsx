import type { CSSProperties, ReactNode } from "react";
import { ArrowLeftRight, Bell, CreditCard, LayoutGrid, Phone, Repeat, Search, SlidersHorizontal, Sparkles, Target, TrendingUp } from "lucide-react";
import { c, font } from "./theme";

const NAV = [
  { icon: LayoutGrid, label: "Overview" }, { icon: ArrowLeftRight, label: "Transactions" }, { icon: CreditCard, label: "Accounts" },
  { icon: Repeat, label: "Recurring" }, { icon: Target, label: "Plan" }, { icon: TrendingUp, label: "Wealth" },
  { icon: Sparkles, label: "AI" }, { icon: SlidersHorizontal, label: "Settings" },
];

export function Sidebar({ active = "Overview", style }: { active?: string; style?: CSSProperties }) {
  return <div style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 116, borderRight: `1px solid ${c.border}`, background: c.bg, display: "flex", flexDirection: "column", alignItems: "center", paddingTop: 24, gap: 6, ...style }}>
    <div style={{ width: 54, height: 54, borderRadius: 27, background: c.lime, display: "grid", placeItems: "center", fontFamily: font.display, fontWeight: 700, fontSize: 34, color: c.bg, marginBottom: 18 }}><span style={{ marginTop: -6 }}>m</span></div>
    {NAV.map(({ icon: Icon, label }) => <div key={label} style={{ width: 90, padding: "12px 0", borderRadius: 18, background: label === active ? c.muted : "transparent", display: "flex", flexDirection: "column", alignItems: "center", gap: 6, color: label === active ? c.fg : c.mutedFg, fontFamily: font.sans, fontSize: 15 }}>
      <Icon size={24} strokeWidth={1.6} />{label}
    </div>)}
  </div>;
}

export function TopBar({ style }: { style?: CSSProperties }) {
  return <div style={{ position: "absolute", left: 116, right: 0, top: 0, height: 100, borderBottom: `1px solid ${c.border}`, display: "flex", alignItems: "center", padding: "0 40px", gap: 16, ...style }}>
    <div style={{ width: 780, height: 58, borderRadius: 29, border: `1px solid ${c.border}`, background: "#131416", display: "flex", alignItems: "center", gap: 14, padding: "0 22px", color: c.subtle, fontFamily: font.sans, fontSize: 21 }}>
      <Search size={22} />Search pages, accounts or ask Moneo…
      <span style={{ marginLeft: "auto", fontFamily: font.mono, fontSize: 16, border: `1px solid ${c.border}`, borderRadius: 8, padding: "3px 8px" }}>Ctrl K</span>
    </div>
    <div style={{ marginLeft: "auto", height: 58, padding: "0 24px", borderRadius: 29, border: `1px solid ${c.border}`, display: "flex", alignItems: "center", gap: 10, color: c.ai, fontFamily: font.sans, fontSize: 21, fontWeight: 500 }}><Sparkles size={22} />Ask</div>
    <div style={{ width: 58, height: 58, borderRadius: 29, border: `1px solid ${c.border}`, display: "grid", placeItems: "center", color: c.fg }}><Bell size={22} /></div>
  </div>;
}

export function CallButton({ style }: { style?: CSSProperties }) {
  return <div style={{ display: "inline-flex", alignItems: "center", gap: 12, height: 62, padding: "0 30px", borderRadius: 31, background: c.lime, color: c.bg, fontFamily: font.sans, fontWeight: 600, fontSize: 22, ...style }}><Phone size={22} />Call Moneo</div>;
}

export function Card({ title, right, style, children }: { title?: string; right?: ReactNode; style?: CSSProperties; children?: ReactNode }) {
  return <div style={{ position: "absolute", background: c.card, border: `1px solid ${c.border}`, borderRadius: 30, padding: "30px 36px", boxSizing: "border-box", overflow: "hidden", ...style }}>
    {title && <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontFamily: font.sans, fontWeight: 600, fontSize: 24, color: c.fg, marginBottom: 22 }}>{title}{right}</div>}
    {children}
  </div>;
}

export function linePath(values: number[], width: number, height: number, upto = 1) {
  const min = Math.min(...values), max = Math.max(...values);
  const count = Math.max(2, Math.round(values.length * upto));
  const points = values.slice(0, count).map((value, i) => [(i / (values.length - 1)) * width, height - ((value - min) / (max - min)) * height] as const);
  const d = points.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  const last = points[points.length - 1];
  return { d, area: `${d} L${last[0].toFixed(1)} ${height} L0 ${height} Z`, head: last };
}

export function Bar({ p, color = c.lime, track = "#25272c", height = 10, style }: { p: number; color?: string; track?: string; height?: number; style?: CSSProperties }) {
  return <div style={{ height, borderRadius: height, background: track, overflow: "hidden", ...style }}>
    <div style={{ height: "100%", width: `${Math.min(1, p) * 100}%`, borderRadius: height, background: color }} />
  </div>;
}

export const mono = (size: number, color: string = c.fg): CSSProperties => ({ fontFamily: font.mono, fontSize: size, color, fontVariantNumeric: "tabular-nums" });
export const sans = (size: number, color: string = c.fg, weight = 400): CSSProperties => ({ fontFamily: font.sans, fontSize: size, color, fontWeight: weight });
