import { AbsoluteFill } from "remotion";
import { ArrowUp, Mic as MicIcon, Paperclip } from "lucide-react";
import { Ambient, Burst, Check, Cursor, Flash, Letters, Ripple, Sparkle, Spinner, Typed, Words, WhipIn, WhipOut } from "../fx";
import { Spoken, SpokenCaption } from "../voice";
import { c, clamp, font, lerp, LINEAR, pop, ramp, shake, SNAP, useB } from "../theme";
import { ASK } from "../timeline";
import { mono, sans } from "../ui";

const COL = { left: 360, width: 1200 };
const BASE = 210;
const Q1 = "Did Jonas ever pay me back for the concert tickets?";
const Q2 = "Buy 4 shares of my All-World ETF.";
const ANSWER = "Not yet. On 14 Sep you paid €178.40 to Eventim for two tickets. Jonas's half is €89.20, and nothing has come in from him since.";
const TOOLS = ["transactions_search", "iou_findRepayments", "finance_detail"];

const Y = { q1: 0, label1: 130, tools: 178, answer: 240, card: 400, q2: 740, label2: 860, order: 908 };

function scrollAt(t: number) {
  return lerp(0, -130, ramp(t, ASK.answer[0], ASK.card + 0.5)) + lerp(0, -560, ramp(t, ASK.send2, ASK.order + 0.4, SNAP));
}

function Bubble({ text, at }: { text: string; at: number }) {
  const t = useB();
  const p = pop(t, at, 0.5);
  return <div style={{ display: "flex", justifyContent: "flex-end", opacity: clamp(p * 2), transform: `translateY(${(1 - p) * 120}px) scale(${lerp(0.9, 1, p)})`, transformOrigin: "100% 100%" }}>
    <div style={{ padding: "22px 30px", borderRadius: 26, background: "#26282d", ...sans(30, c.fg) }}>{text}</div>
  </div>;
}

function MoneoLabel({ at }: { at: number }) {
  const t = useB();
  return <div style={{ display: "flex", alignItems: "center", gap: 12, opacity: ramp(t, at, at + 0.3), ...sans(24, c.ai, 500) }}><Sparkle size={24} />Moneo</div>;
}

function ProposalCard({ t }: { t: number }) {
  const p = pop(t, ASK.card, 0.7);
  const done = ramp(t, ASK.click + 0.05, ASK.click + 0.45);
  const press = ramp(t, ASK.click - 0.1, ASK.click) * (1 - ramp(t, ASK.click, ASK.click + 0.2));
  return <div style={{ opacity: clamp(p * 2), transform: `translateY(${(1 - p) * 140}px) rotateX(${(1 - p) * 30}deg)`, transformOrigin: "50% 100%" }}>
    <div style={{ position: "relative", borderRadius: 28, border: `1px solid ${done ? c.lime : c.aiBorder}`, background: done ? "#1a2012" : c.aiSoft, padding: "34px 36px", boxShadow: done ? `0 0 0 1px ${c.lime}, 0 0 90px rgb(203 242 107 / ${0.35 * (1 - ramp(t, ASK.click + 0.5, ASK.click + 3))})` : "0 30px 80px rgb(0 0 0 / .5)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
        <span style={sans(32, c.fg, 600)}>Jonas owes you €89.20</span>
        <span style={{ marginLeft: "auto", ...mono(18, c.ai), opacity: 1 - done }}>iou_propose</span>
      </div>
      <div style={{ ...sans(23, c.mutedFg), marginTop: 12, lineHeight: 1.45 }}>Half of 2 tickets at Eventim, €178.40 on 14 Sep 2026. Counts in your net worth until he pays you back.</div>
      <div style={{ ...sans(21, c.subtle), marginTop: 12 }}>▸ Show the transaction</div>
      <div style={{ display: "flex", gap: 14, marginTop: 24, height: 58 }}>
        {done < 1 && <>
          <div style={{ padding: "0 30px", borderRadius: 16, background: c.lime, color: c.bg, display: "grid", placeItems: "center", ...sans(24, c.bg, 600), transform: `scale(${1 - press * 0.12})`, opacity: 1 - done }}>Add</div>
          <div style={{ padding: "0 26px", borderRadius: 16, border: `1px solid ${c.border}`, display: "grid", placeItems: "center", ...sans(24, c.fg), opacity: 1 - done }}>Dismiss</div>
        </>}
        {done > 0 && <div style={{ display: "flex", alignItems: "center", gap: 14, ...sans(25, c.lime, 600), position: done < 1 ? "absolute" : "static", opacity: done }}><Check size={34} p={done} />Added to Wealth · money owed to you<span style={{ ...sans(20, c.subtle), marginLeft: 12 }}>Undo</span></div>}
      </div>
    </div>
  </div>;
}

function OrderCard({ t }: { t: number }) {
  const p = pop(t, ASK.order, 0.7);
  const left = Math.max(0, 299 - Math.floor((t - ASK.order) * 0.5 * 1));
  return <div style={{ opacity: clamp(p * 2), transform: `translateY(${(1 - p) * 140}px) rotateX(${(1 - p) * 30}deg)`, transformOrigin: "50% 100%" }}>
    <div style={{ borderRadius: 28, border: `1px solid ${c.aiBorder}`, background: c.aiSoft, padding: "30px 36px", boxShadow: "0 30px 80px rgb(0 0 0 / .5)" }}>
      <div style={{ display: "flex", alignItems: "center" }}>
        <span style={{ padding: "6px 16px", borderRadius: 10, background: "#232d12", ...sans(20, c.lime, 600) }}>Buy · market</span>
        <span style={{ marginLeft: "auto", ...mono(20, c.mutedFg) }}>Valid for {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}</span>
      </div>
      <div style={{ ...sans(32, c.fg, 600), marginTop: 18 }}>Vanguard FTSE All-World</div>
      <div style={{ ...mono(19, c.subtle), marginTop: 6 }}>IE00BK5BQT80 · gettex</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", marginTop: 24 }}>
        {[["Shares", "4"], ["Price", "€138.42"], ["Estimated total", "€553.68"], ["Order cost", "€0.99"]].map(([label, value], i) => {
          const q = ramp(t, ASK.order + 0.3 + i * 0.12, ASK.order + 0.8 + i * 0.12);
          return <div key={label} style={{ opacity: q, transform: `translateY(${(1 - q) * 20}px)` }}><div style={sans(19, c.mutedFg)}>{label}</div><div style={{ ...mono(28), marginTop: 6 }}>{value}</div></div>;
        })}
      </div>
      <div style={{ ...sans(18, c.subtle), marginTop: 16 }}>Bid €138.31 · ask €138.42 · quoted by Scalable Capital just now</div>
      <div style={{ display: "flex", gap: 14, marginTop: 22, alignItems: "center" }}>
        <div style={{ padding: "14px 30px", borderRadius: 16, background: c.lime, ...sans(24, c.bg, 600), boxShadow: `0 0 ${20 + Math.sin(t * 5) * 14}px rgb(203 242 107 / .5)` }}>Buy</div>
        <div style={{ padding: "14px 26px", borderRadius: 16, border: `1px solid ${c.border}`, ...sans(24, c.fg) }}>Dismiss</div>
        <span style={{ ...sans(22, c.lime), textDecoration: "underline", marginLeft: 8 }}>Open in Scalable</span>
      </div>
    </div>
  </div>;
}

function Composer({ t }: { t: number }) {
  const typing1 = t >= ASK.type[0] && t < ASK.send;
  const typing2 = t >= ASK.type2[0] - 0.3 && t < ASK.send2;
  const send = (t >= ASK.send - 0.1 && t < ASK.send + 0.25) || (t >= ASK.send2 - 0.1 && t < ASK.send2 + 0.25);
  const live = typing1 || typing2;
  return <div style={{ position: "absolute", left: COL.left, width: COL.width, top: 900, height: 140, borderRadius: 30, border: `1px solid ${live ? c.aiBorder : c.border}`, background: "#141518", boxSizing: "border-box", padding: "24px 30px", boxShadow: live ? "0 0 80px rgb(184 166 255 / .15), 0 -40px 80px rgb(15 16 17 / .9)" : "0 -40px 80px rgb(15 16 17 / .9)" }}>
    <div style={{ ...sans(27, live ? c.fg : c.subtle) }}>
      {typing1 ? <Typed text={Q1} from={ASK.type[0]} to={ASK.type[1]} /> : typing2 ? <Typed text={Q2} from={ASK.type2[0]} to={ASK.type2[1]} /> : "Ask anything about your money"}
    </div>
    <div style={{ position: "absolute", left: 30, bottom: 20, color: c.subtle }}><Paperclip size={24} /></div>
    <div style={{ position: "absolute", right: 96, bottom: 24, color: c.subtle }}><MicIcon size={24} /></div>
    <div style={{ position: "absolute", right: 20, bottom: 14, width: 58, height: 58, borderRadius: 29, background: send || live ? c.lime : "#3a4a1c", display: "grid", placeItems: "center", color: c.bg, transform: `scale(${send ? 0.88 : 1})` }}><ArrowUp size={26} /></div>
  </div>;
}

export function Ask() {
  const t = useB();
  const scroll = scrollAt(t);
  const title = ramp(t, 0, 0.5) * (1 - ramp(t, 1.3, 1.9, SNAP));
  const chatIn = ramp(t, 1.4, 2.2);
  const [sx, sy] = shake(t, ASK.click, 8, 0.5);
  const addX = COL.left + 36 + 50, addY = BASE + Y.card + scroll + 34 + 32 + 12 + 66 + 30 + 12 + 26 + 24 + 29 - 62;
  const cursorP = ramp(t, ASK.cursor, ASK.click - 0.15, SNAP);
  const cursorX = lerp(1720, addX, cursorP), cursorY = lerp(1060, addY, cursorP);
  const tilt = lerp(5, -5, ramp(t, 2, 26, LINEAR));
  const shift = ramp(t, ASK.vo - 0.5, ASK.vo + 0.3, SNAP) * (1 - ramp(t, ASK.type2[0] - 1.2, ASK.type2[0] - 0.2, SNAP)) + ramp(t, ASK.vo2 - 0.5, ASK.vo2 + 0.3, SNAP) * (1 - ramp(t, ASK.out - 0.5, ASK.out + 0.5, SNAP));
  return <WhipOut at={ASK.out} dir={-1} beats={0.8}>
    <WhipIn beats={0.7}>
      <AbsoluteFill style={{ background: c.bg, overflow: "hidden" }}>
        <Ambient lime={0.05} ai={0.16} />
        <AbsoluteFill style={{ display: "grid", placeItems: "center", opacity: title, transform: `scale(${lerp(1.3, 1, ramp(t, 0, 0.8))})` }}>
          <div style={{ display: "flex", alignItems: "center", gap: 50, fontFamily: font.display, fontWeight: 700, fontSize: 380, letterSpacing: "-0.06em", color: c.fg }}>
            <Sparkle size={250} color={c.ai} /><Letters text="Ask." at={0} step={0.06} beats={0.5} rise={120} />
          </div>
        </AbsoluteFill>
        <AbsoluteFill style={{ opacity: chatIn, transform: `perspective(2400px) rotateY(${tilt - shift * 10}deg) translate(${sx + shift * 430}px, ${sy}px) scale(${lerp(1.1, 1, chatIn) * (1 - shift * 0.12)})`, transformStyle: "preserve-3d" }}>
          <div style={{ position: "absolute", left: 0, right: 0, top: 0, height: 110, borderBottom: `1px solid ${c.border}`, display: "flex", alignItems: "center", gap: 10, padding: "0 60px", zIndex: 3, background: c.bg }}>
            {["Ask", "Agents", "Artifacts", "Activity log"].map((tab, i) => <span key={tab} style={{ padding: "10px 22px", borderRadius: 14, background: i === 0 ? c.fg : "transparent", ...sans(22, i === 0 ? c.bg : c.mutedFg, 500) }}>{tab}</span>)}
            <span style={{ marginLeft: "auto", ...sans(26, c.fg, 600) }}>Concert tickets with Jonas</span>
          </div>
          <div style={{ position: "absolute", left: COL.left, width: COL.width, top: BASE + scroll }}>
            <div style={{ position: "absolute", top: Y.q1, width: "100%" }}>{t >= ASK.send && <Bubble text={Q1} at={ASK.send} />}</div>
            <div style={{ position: "absolute", top: Y.label1 }}><MoneoLabel at={ASK.tools[0] - 0.4} /></div>
            <div style={{ position: "absolute", top: Y.tools, display: "flex", gap: 12 }}>
              {TOOLS.map((tool, i) => {
                const p = pop(t, ASK.tools[i], 0.4);
                const done = ramp(t, ASK.toolsDone[i], ASK.toolsDone[i] + 0.3);
                return t >= ASK.tools[i] && <span key={tool} style={{ display: "inline-flex", alignItems: "center", gap: 10, padding: "8px 16px 8px 12px", borderRadius: 12, border: `1px solid ${done ? "#3b4a1e" : c.aiBorder}`, background: done ? "#161c0e" : c.aiSoft, ...mono(19, done ? c.lime : c.ai), transform: `scale(${lerp(0.6, 1, p)})`, opacity: clamp(p * 2) }}>
                  {done > 0 ? <Check size={22} p={done} /> : <Spinner size={22} />}{tool}
                </span>;
              })}
            </div>
            <div style={{ position: "absolute", top: Y.answer, width: "100%", ...sans(31, c.fg), lineHeight: 1.5 }}>
              {t >= ASK.answer[0] && <Words text={ANSWER} at={ASK.answer[0]} step={(ASK.answer[1] - ASK.answer[0]) / ANSWER.split(" ").length} beats={0.3} highlight={word => /€|Not|Eventim/.test(word) ? { fontWeight: 700, color: word.includes("€") ? c.lime : c.fg } : undefined} />}
            </div>
            <div style={{ position: "absolute", top: Y.card, width: "100%" }}>{t >= ASK.card && <ProposalCard t={t} />}</div>
            <div style={{ position: "absolute", top: Y.q2, width: "100%" }}>{t >= ASK.send2 && <Bubble text={Q2} at={ASK.send2} />}</div>
            <div style={{ position: "absolute", top: Y.label2 }}>{t >= ASK.order - 0.6 && <MoneoLabel at={ASK.order - 0.6} />}</div>
            <div style={{ position: "absolute", top: Y.order, width: "100%" }}>{t >= ASK.order && <OrderCard t={t} />}</div>
          </div>
          <Composer t={t} />
          {t >= ASK.cursor && t < ASK.type2[0] && <Cursor x={cursorX} y={cursorY} press={ramp(t, ASK.click - 0.1, ASK.click) * (1 - ramp(t, ASK.click, ASK.click + 0.2))} />}
          <Ripple at={ASK.click} x={addX + 10} y={addY + 6} />
          <Burst at={ASK.click} x={addX + 10} y={addY + 6} count={50} spread={320} seed={9} />
        </AbsoluteFill>
        <Toast t={t} />
        <AbsoluteFill style={{ background: "linear-gradient(90deg, rgb(8 9 10 / .92), rgb(8 9 10 / .5) 45%, transparent 70%)", opacity: (ramp(t, ASK.vo - 0.4, ASK.vo + 0.4) * (1 - ramp(t, ASK.type2[0] - 1.2, ASK.type2[0] - 0.4))) + ramp(t, ASK.vo2 - 0.4, ASK.vo2 + 0.4) * (1 - ramp(t, ASK.out - 0.3, ASK.out + 0.3)) }} />
        <SpokenCaption id="askVo" at={ASK.vo} until={ASK.type2[0] - 1.2} kicker="Ask" y={340} size={96} width={760} accent={/records|decide/} />
        <div style={{ position: "absolute", left: 0, right: 0, top: 128, textAlign: "center", fontFamily: font.display, fontWeight: 600, fontSize: 44, letterSpacing: "-0.03em", opacity: ramp(t, ASK.intro - 0.2, ASK.intro + 0.2) * (1 - ramp(t, ASK.tools[0], ASK.tools[0] + 0.5)), zIndex: 5 }}><Spoken id="askIntro" at={ASK.intro} accent={/plain|words/} /></div>
        <SpokenCaption id="askBuyVo" at={ASK.vo2} until={ASK.out - 0.3} kicker="Scalable Capital" y={300} size={92} width={760} accent={/tap/} />
        <Flash at={ASK.click} beats={0.25} color={c.lime} max={0.18} />
      </AbsoluteFill>
    </WhipIn>
  </WhipOut>;
}

function Toast({ t }: { t: number }) {
  if (t < ASK.toast || t > ASK.type2[0]) return null;
  const p = pop(t, ASK.toast, 0.6) * (1 - ramp(t, ASK.vo + 2, ASK.vo + 2.6));
  const roll = ramp(t, ASK.toast + 0.5, ASK.toast + 1.6);
  const value = 6_384_721 + Math.round(8_920 * roll);
  return <div style={{ position: "absolute", right: 60, top: 140, width: 520, padding: "24px 28px", borderRadius: 24, background: "#17190f", border: `1px solid #3b4a1e`, boxShadow: "0 30px 80px rgb(0 0 0 / .6)", opacity: clamp(p * 2), transform: `translateX(${(1 - p) * 200}px)` }}>
    <div style={mono(17, c.lime)}>NET WORTH UPDATED</div>
    <div style={{ display: "flex", alignItems: "baseline", gap: 14, marginTop: 8 }}>
      <span style={{ fontFamily: font.display, fontWeight: 600, fontSize: 48, color: c.fg, letterSpacing: "-0.04em" }}>€{(value / 100).toLocaleString("en-IE", { minimumFractionDigits: 2 })}</span>
      <span style={mono(22, c.lime)}>+€89.20</span>
    </div>
  </div>;
}
