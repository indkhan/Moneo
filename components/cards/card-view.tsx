"use client";

import { createContext, createElement, Fragment, useContext, useEffect, useMemo, useRef, useState, useTransition, type ComponentProps, type ReactNode } from "react";
import Link from "next/link";
import { formatCompactMoney, formatMoney } from "@/lib/finance/format";
import type { CardNode } from "@/lib/cards/sandbox";
import type { LocalControl, ParamState } from "@/lib/cards/params";
import type { LocalRun } from "@/lib/cards/local";
import { linkHref, type LinkTarget } from "@/lib/cards/links";
import { minorDigits } from "@/lib/finance/fx";
import { useHydrated } from "@/lib/use-hydrated";
import { canFold, foldRows, LIST_FOOTER, type ListMode } from "@/lib/cards/fit";
import { listRowHeight } from "@/lib/cards/kit-size";
import { cardParts } from "@/lib/cards/parts";
import { ACCENTS, isChartType, type WidgetCustom } from "@/lib/widget-custom";
import { WidgetFrame, WidgetFullView, WidgetNote } from "@/components/widget-frame";
import { useWidgetSlot } from "@/components/widget-slot";
import type { CustomizeOptions } from "@/components/widget-customize";
import { Figure } from "@/components/figure";
import { segment, segmentedGroup } from "@/components/segmented";
import { CardChart, type CardChartProps } from "./card-chart";
import { FitBox, useFitBudget } from "./fit-box";

type Live = { params: ParamState[]; setParam: (name: string, value: string) => void; busy: boolean; locale?: string; look?: WidgetCustom };
const LiveCard = createContext<Live>({ params: [], setParam: () => {}, busy: false });

function Money({ minor, currency, signed, compact, className, style }: { minor: string | number; currency: string; signed?: boolean; compact?: boolean; className?: string; style?: React.CSSProperties }) {
  const { locale } = useContext(LiveCard);
  const value = BigInt(minor);
  let text: string;
  try {
    text = compact ? formatCompactMoney(value, currency, locale) : formatMoney(value, currency, locale);
  } catch { text = `${value} ${currency}`; }
  return <span className={`tabular-nums ${className ?? ""}`} style={style}>{signed && value > 0n ? "+" : ""}{text}</span>;
}

function LocalizedChart(props: CardChartProps) {
  const { locale, look } = useContext(LiveCard);
  const { chartHeight } = useFitBudget();
  const chosen = isChartType(props.type) ? look : undefined;
  const accent = chosen?.accent && ACCENTS[chosen.accent];
  const series = accent ? props.series.map((item, index) => index ? item : { ...item, color: accent }) : props.series;
  return <CardChart {...props} type={chosen?.chart ?? props.type} series={series} locale={locale} height={chartHeight ?? props.height} />;
}

const humanize = (id: string) => { const words = id.replace(/[-_]+/g, " ").replace(/([a-z])([A-Z0-9])/g, "$1 $2").trim(); return words.charAt(0).toUpperCase() + words.slice(1); };
const KIT_NAMES: Record<string, string> = { "kit:Chart": "Chart", "kit:List": "List", "kit:Stat": "Figure", "kit:Progress": "Progress", "kit:Param": "Controls", "kit:Tabs": "Tabs" };
function kitName(nodes: CardNode[]): string | undefined {
  for (const node of nodes) {
    if (typeof node === "string") continue;
    const label = (node.props as { label?: unknown }).label;
    if (node.type.startsWith("kit:") && typeof label === "string" && label.trim()) return label.trim().slice(0, 40);
    const named = KIT_NAMES[node.type] ?? kitName(node.children);
    if (named) return named;
  }
  return undefined;
}
function hasSwitchableChart(node: CardNode): boolean {
  if (typeof node === "string") return false;
  if (node.type === "kit:Chart" && isChartType(node.props.type)) return true;
  const tabs = node.type === "kit:Tabs" ? (node.props.tabs as { content: CardNode }[]).map(tab => tab.content) : [];
  return [...node.children, ...tabs].some(hasSwitchableChart);
}
function customizable(tree: CardNode | null) {
  if (!tree) return { ids: [], parts: [], charts: false };
  const { parts, legacy } = cardParts(tree);
  const shown = legacy ? [] : parts.map(part => ({ id: part.id, label: part.label ?? kitName(part.children) ?? humanize(part.id) }));
  return { ids: shown.map(part => part.id), parts: shown, charts: hasSwitchableChart(tree) };
}

type Look = { className?: string; style?: React.CSSProperties };
type Amount = { minor?: string | number; currency?: string; value?: string };

function amountText({ minor, currency, value }: Amount, locale?: string, signed?: boolean) {
  if (minor === undefined || !currency) return value ?? "";
  const amount = BigInt(minor);
  try { return `${signed && amount > 0n ? "+" : ""}${formatMoney(amount, currency, locale)}`; } catch { return `${amount} ${currency}`; }
}
function figureParts({ minor, currency, value }: Amount, locale?: string) {
  if (minor === undefined || !currency) return { compact: value ?? "", digits: 0 };
  try { return { compact: formatCompactMoney(BigInt(minor), currency, locale), digits: minorDigits(currency) }; } catch { return { compact: `${minor} ${currency}`, digits: 0 }; }
}
const toneClass = (sign: number) => sign > 0 ? "text-success" : sign < 0 ? "text-danger" : "text-muted-foreground";

function Stat({ label, tone, change, note, className, style, ...amount }: Amount & Look & { label?: string; tone?: "positive" | "negative"; change?: { minor?: string | number; currency?: string; percent?: number }; note?: string }) {
  const { locale } = useContext(LiveCard);
  const figure = amountText(amount, locale);
  const moved = change?.minor !== undefined && change.currency ? amountText({ minor: change.minor, currency: change.currency }, locale, true) : null;
  const percent = change?.percent !== undefined ? `${change.percent > 0 ? "+" : ""}${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(change.percent)}%` : null;
  const sign = change ? Math.sign(change.minor !== undefined ? Number(change.minor) : change.percent ?? 0) : 0;
  return <div className={`@container min-w-0 ${className ?? ""}`} style={style}>
    {label && <p className="eyebrow truncate text-muted-foreground">{label}</p>}
    <Figure value={figure} {...figureParts(amount, locale)} className={`display-figure mt-1 ${tone === "positive" ? "text-success" : tone === "negative" ? "text-danger" : ""}`}
      style={{ fontSize: `min(48px, calc(100cqi / ${Math.max(figure.length, 5) * 0.6}))` }} />
    {(moved || percent || note) && <p className="mt-1.5 truncate text-xs text-muted-foreground">
      {(moved || percent) && <span className={`font-mono tabular-nums ${toneClass(sign)}`}>{[moved, percent && (moved ? `(${percent})` : percent)].filter(Boolean).join(" ")}</span>}
      {note && <span>{moved || percent ? " · " : ""}{note}</span>}
    </p>}
  </div>;
}

type ListRow = Amount & { label: string; sub?: string; signed?: boolean; share?: number; color?: string; to?: LinkTarget };
const MORE = { feed: "Latest", breakdown: "Top" } as const;

function ListLine({ row, label, muted, height, locale }: { row: ListRow; label: string; muted?: boolean; height: number; locale?: string }) {
  const content = <>
    <div className="flex min-w-0 items-baseline justify-between gap-3">
      <span className="flex min-w-0 items-center gap-2">
        {row.color && <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ background: row.color }} />}
        <span className="min-w-0"><span className={`block truncate text-sm ${muted ? "text-muted-foreground" : ""} ${row.to ? "group-hover:underline" : ""}`}>{label}</span>{row.sub && <span className="block truncate text-xs text-muted-foreground">{row.sub}</span>}</span>
      </span>
      <span className={`shrink-0 text-sm tabular-nums ${row.signed && row.minor !== undefined ? toneClass(Math.sign(Number(row.minor))) : ""}`}>{amountText(row, locale, row.signed)}</span>
    </div>
    {row.share !== undefined && <div aria-hidden="true" className="mt-1 h-1 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full" style={{ width: `${row.share * 100}%`, background: muted ? "var(--color-chart-out)" : row.color ?? "var(--color-brand)" }} /></div>}
  </>;
  return <li className={row.share === undefined ? "border-b border-border last:border-b-0" : ""} style={{ height }}>
    {row.to ? <Link href={linkHref(row.to)} className="group -mx-2 flex h-full flex-col justify-center rounded-md px-2 hover:bg-muted">{content}</Link>
      : <div className="flex h-full flex-col justify-center">{content}</div>}
  </li>;
}

function List({ node, rows, mode, empty, className, style }: Look & { node: object; rows: ListRow[]; mode?: ListMode; empty?: string }) {
  const { locale } = useContext(LiveCard);
  const budget = useFitBudget();
  if (!rows.length) return <WidgetNote kind="empty" className={className}>{empty ?? "Nothing to show yet."}</WidgetNote>;
  const fits = Math.min(rows.length, budget.rows(node) ?? rows.length), cut = fits < rows.length;
  const folded = cut && mode === "breakdown" && canFold(rows) ? foldRows(rows, fits) : null;
  const shown = folded?.rows ?? rows.slice(0, fits), height = listRowHeight(rows);
  const more = `${mode ? MORE[mode] : "Showing"} ${fits} of ${rows.length}`;
  const footer = { height: LIST_FOOTER, lineHeight: `${LIST_FOOTER}px` };
  return <div data-fit-list={budget.index(node)} data-shown={shown.length} data-total={rows.length} data-folded={folded?.other?.count} className={`min-w-0 ${className ?? ""}`} style={style}>
    <ul>
      {shown.map((row, index) => <ListLine key={index} row={row} label={row.label} height={height} locale={locale} />)}
      {folded?.other && <ListLine row={{ label: "", minor: folded.other.minor.toString(), currency: folded.other.currency, share: folded.other.share, signed: rows.some(row => row.signed) }} label={`Other (${folded.other.count})`} muted height={height} locale={locale} />}
    </ul>
    {cut && !folded && (budget.open ? <button type="button" onClick={budget.open} className="block max-w-full truncate text-xs text-muted-foreground hover:text-foreground hover:underline" style={footer}>{more} →</button>
      : <p className="truncate text-xs text-muted-foreground" style={footer}>{more}</p>)}
  </div>;
}

function Progress({ label, current, target, text, color, className, style }: Look & { label?: string; current: number; target: number; text?: string; color?: string }) {
  const share = Math.min(1, Math.max(0, current / target));
  return <div className={`min-w-0 ${className ?? ""}`} style={style}>
    {(label || text) && <div className="mb-1.5 flex items-baseline justify-between gap-3 text-sm"><span className="truncate">{label}</span>{text && <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">{text}</span>}</div>}
    <div role="progressbar" aria-label={label} aria-valuenow={Math.round(share * 100)} aria-valuemin={0} aria-valuemax={100} className="h-2 overflow-hidden rounded-full bg-muted">
      <div className="h-full rounded-full" style={{ width: `${share * 100}%`, background: color ?? "var(--color-brand)" }} />
    </div>
  </div>;
}

function Columns({ ratio, className, style, children }: Look & { ratio?: number[]; children: ReactNode }) {
  const count = Array.isArray(children) ? children.length : 1;
  return <div className={`grid h-full gap-6 ${className ?? ""}`} style={{ gridTemplateColumns: (ratio ?? Array.from({ length: count }, () => 1)).map(part => `minmax(0, ${part}fr)`).join(" "), ...style }}>{children}</div>;
}

function Tabs({ tabs, className, style, scope }: { tabs: { label: string; content: CardNode }[]; className?: string; style?: React.CSSProperties; scope: string }) {
  const [open, setOpen] = useState(0);
  return <div className={className} style={style}>
    <div role="tablist" className={`mb-2 ${segmentedGroup}`}>{tabs.map((tab, index) => <button key={tab.label} type="button" role="tab" aria-selected={open === index}
      onClick={() => setOpen(index)} className={segment(open === index)}>{tab.label}</button>)}</div>
    {tabs.map((tab, index) => <div key={tab.label} role="tabpanel" hidden={open !== index}>{render(tab.content, scope)}</div>)}
  </div>;
}

function controlValue(control: Extract<LocalControl, { kind: "number" }>, value: number, locale?: string) {
  try {
    if (control.format === "money" && control.currency) return formatMoney(BigInt(Math.round(value)), control.currency, locale);
    return new Intl.NumberFormat(locale, { maximumFractionDigits: 6 }).format(value) + (control.format === "percent" ? "%" : "");
  } catch { return String(value); }
}

function LocalParam({ param, control, className, style }: { param: ParamState; control: LocalControl; className?: string; style?: React.CSSProperties }) {
  const { setParam, busy, locale } = useContext(LiveCard);
  if (control.kind === "toggle") {
    const on = param.value === "true";
    return <button type="button" role="switch" aria-checked={on} disabled={busy} onClick={() => setParam(param.name, String(!on))}
      className={`group inline-flex min-w-0 items-center gap-2 text-xs text-muted-foreground disabled:opacity-60 ${className ?? ""}`} style={style}>
      <span className="relative h-4 w-7 shrink-0 rounded-full bg-muted ring-1 ring-border transition-colors group-aria-checked:bg-brand group-aria-checked:ring-brand">
        <span className="absolute top-0.5 left-0.5 size-3 rounded-full bg-card shadow-sm transition-transform group-aria-checked:translate-x-3" /></span>
      <span className="truncate">{control.label}</span>
    </button>;
  }
  const value = Number(param.value);
  return <label className={`flex min-w-0 items-center gap-2 text-xs ${className ?? ""}`} style={style}>
    <span className="max-w-[40%] shrink-0 truncate text-muted-foreground">{control.label}</span>
    <input type="range" min={control.min} max={control.max} step={control.step} value={value} disabled={busy} aria-valuetext={controlValue(control, value, locale)}
      onChange={event => setParam(param.name, event.target.value)} className="h-4 min-w-0 flex-1 cursor-pointer accent-brand disabled:opacity-60" />
    <span className="shrink-0 text-right tabular-nums text-foreground">{controlValue(control, value, locale)}</span>
  </label>;
}

function Param({ name, variant, className, style }: { name: string; variant?: "pills" | "select"; className?: string; style?: React.CSSProperties }) {
  const { params, setParam, busy } = useContext(LiveCard);
  const param = params.find(item => item.name === name);
  if (!param) return null;
  if (param.control) return <LocalParam param={param} control={param.control} className={className} style={style} />;
  if (variant === "select" || param.options.length > 5) return <select aria-label={name} value={param.value} disabled={busy} onChange={event => setParam(name, event.target.value)}
    className={`h-7 rounded-lg border border-border bg-card px-2 text-xs ${className ?? ""}`} style={style}>{param.options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select>;
  return <div role="group" aria-label={name} className={`w-fit ${segmentedGroup} ${className ?? ""}`} style={style}>{param.options.map(option => <button key={option.value} type="button" aria-pressed={param.value === option.value}
    disabled={busy} onClick={() => setParam(name, option.value)} className={segment(param.value === option.value)}>{option.label}</button>)}</div>;
}

function render(node: CardNode, scope: string, key?: number): ReactNode {
  if (typeof node === "string") return node;
  const children = node.children.map((child, index) => render(child, scope, index));
  if (node.type === "#fragment") return <Fragment key={key}>{children}</Fragment>;
  const props = node.props;
  switch (node.type) {
    case "kit:Money": return <Money key={key} {...(props as ComponentProps<typeof Money>)} />;
    case "kit:Chart": return <LocalizedChart key={key} {...(props as CardChartProps)} />;
    case "kit:Stat": return <Stat key={key} {...(props as ComponentProps<typeof Stat>)} />;
    case "kit:List": return <List key={key} node={node} {...(props as Omit<ComponentProps<typeof List>, "node">)} />;
    case "kit:Progress": return <Progress key={key} {...(props as ComponentProps<typeof Progress>)} />;
    case "kit:Columns": return <Columns key={key} {...(props as Omit<ComponentProps<typeof Columns>, "children">)}>{children}</Columns>;
    case "kit:Tabs": return <Tabs key={key} {...(props as ComponentProps<typeof Tabs>)} scope={scope} />;
    case "kit:Param": return <Param key={key} {...(props as ComponentProps<typeof Param>)} />;
    case "kit:Link": { const { to, ...rest } = node.props as { to: LinkTarget }; return <Link key={key} href={linkHref(to)} {...rest} className={`hover:underline ${(rest as { className?: string }).className ?? ""}`}>{children}</Link>; }
    case "kit:Style": return <style key={key}>{(node.props as { css: string }).css}</style>;
    default: return createElement(node.type, { key, ...(node.props as object) }, ...(children.length ? children : []));
  }
}

export type CardViewProps = { cardId: string; title: string; tree: CardNode | null; error?: string | null; params: ParamState[]; local?: LocalRun | null; scope: string; version?: number; ask?: string; locale?: string; declared?: readonly string[] };

export function CardView({ cardId, title, tree: initialTree, error: initialError, params: initialParams, local: initialLocal = null, scope, version, ask, locale, declared = [] }: CardViewProps) {
  const [view, setView] = useState({ tree: initialTree, error: initialError ?? null, params: initialParams, local: initialLocal });
  const [busy, start] = useTransition();
  const [full, setFull] = useState(false);
  const hydrated = useHydrated();
  const [seen, setSeen] = useState(initialTree);
  if (seen !== initialTree) { setSeen(initialTree); setView({ tree: initialTree, error: initialError ?? null, params: initialParams, local: initialLocal }); }
  const request = useRef(0);
  useEffect(() => () => { request.current++; }, []);
  function load(values: ParamState[]) {
    const ticket = ++request.current;
    const query = new URLSearchParams(version ? { v: String(version) } : {});
    for (const param of values) query.set(`p.${param.name}`, param.value);
    start(async () => {
      const response = await fetch(`/api/cards/${cardId}?${query}`, { cache: "no-store" });
      const body = await response.json().catch(() => ({ error: "Could not load the card" }));
      if (ticket !== request.current) return;
      setView(current => response.ok ? { tree: body.tree, error: body.error ?? null, params: body.params, local: body.local ?? null } : { ...current, error: body.error ?? "Could not load the card" });
    });
  }
  const next = useRef<{ local: LocalRun; params: ParamState[] } | null>(null);
  const rerunning = useRef(false);
  async function rerun(local: LocalRun, params: ParamState[]) {
    next.current = { local, params };
    if (rerunning.current) return;
    rerunning.current = true;
    const { rerunCard } = await import("@/lib/cards/local");
    const take = () => { const job = next.current; next.current = null; return job; };
    for (let job = take(); job; job = take()) {
      const ticket = request.current;
      const shown = await rerunCard(job.local, job.params, scope).then(tree => ({ tree, error: null }),
        (cause: unknown) => ({ tree: null, error: `This card could not be shown: ${cause instanceof Error ? cause.message : "unknown error"}` }));
      if (ticket === request.current) setView(current => ({ ...current, ...shown }));
    }
    rerunning.current = false;
  }
  function setParam(name: string, value: string) {
    const params = view.params.map(param => param.name === name ? { ...param, value } : param);
    if (!view.params.find(param => param.name === name)?.control || !view.local) return load(params);
    setView(current => ({ ...current, params }));
    void rerun(view.local, params);
  }
  const slot = useWidgetSlot();
  const { ids, parts, charts } = useMemo(() => customizable(view.tree), [view.tree]);
  const known = [...new Set([...declared, ...ids])].join(" "), knowParts = slot?.knowParts;
  useEffect(() => { if (view.tree) knowParts?.(known ? known.split(" ") : []); }, [known, knowParts, view.tree]);
  const custom = slot?.custom;
  const options: CustomizeOptions = { parts, charts, custom };
  const live = { params: view.params, setParam, busy: busy || !hydrated, locale, look: custom };
  const draw = (node: CardNode, key: number) => render(node, scope, key);
  return <WidgetFrame title={title} onOpen={() => setFull(true)} ask={ask} ai busy={busy} fitted customize={options}>
    <div data-card={scope} className="relative isolate mt-3 min-h-0 flex-1 overflow-clip [contain:layout_paint_style]">
      <LiveCard.Provider value={live}>
        {view.tree ? <FitBox tree={view.tree} render={draw} onOpen={() => setFull(true)} choices={custom?.parts} /> : null}
      </LiveCard.Provider>
      {view.error && <WidgetNote kind="error">{view.error}</WidgetNote>}
    </div>
    {full && <WidgetFullView title={title} onClose={() => setFull(false)}>
      <div data-card={scope} className="relative isolate [contain:layout_paint_style]">
        <LiveCard.Provider value={live}>{view.tree ? <FitBox tree={view.tree} render={draw} full choices={custom?.parts} /> : null}</LiveCard.Provider>
        {view.error && <WidgetNote kind="error">{view.error}</WidgetNote>}
      </div>
    </WidgetFullView>}
  </WidgetFrame>;
}
