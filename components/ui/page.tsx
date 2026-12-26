import { type ReactNode, type CSSProperties } from "react";
import { cn } from "@/lib/utils";
import { formatMoney } from "@/lib/finance/format";
import { ArrowLeftRight, Baby, Banknote, BookOpen, BusFront, Car, CircleDashed, Clapperboard, Coffee, Dices, Dumbbell, Gift, HandCoins, HeartPulse, House, Landmark, PawPrint, Percent, Plane, Repeat2, Shapes, Shield, Shirt, ShoppingBag, ShoppingBasket, Smartphone, TrendingUp, Utensils, Wallet, Zap, type LucideIcon, X } from "lucide-react";
import { categorySlug, categoryStyle, type CategoryIcon } from "@/lib/category-style";
import type { RateBook } from "@/lib/finance/fx";
import Link from "next/link";
import { FocusOnOpen, PageTitle } from "@/components/app-shell";
import type { Delta } from "@/lib/scalable/portfolio";

export function Page({ children, className, width = "max-w-[1180px]" }: { children: ReactNode; className?: string; width?: string }) {
  return <main data-part="page" className={cn("mx-auto w-full px-5 pb-16 pt-3 sm:px-8 lg:px-10 lg:pt-9 lg:[html:not([data-ai-panel]):has([data-inspector])_&]:mr-112 lg:[html:not([data-ai-panel]):has([data-inspector])_&]:w-auto", width, className)}>{children}</main>;
}
export function PageHeader({ path, title, back, actions, meta }: { path: string; title?: string; back?: { label: string; href: string }; actions?: ReactNode; meta?: ReactNode }) {
  return <header className="mb-6 flex min-h-9 flex-wrap items-center gap-x-6 gap-y-3 lg:mb-8">
    <PageTitle path={path} title={title} back={back} />
    {meta && <div className="text-sm text-muted-foreground">{meta}</div>}
    {actions && <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div>}
  </header>;
}
export function Section({ title, action, children, className, id }: { title: string; action?: ReactNode; children: ReactNode; className?: string; id?: string }) {
  return <section aria-label={title} id={id} className={cn("min-w-0 scroll-mt-6", className)}>
    <div className="mb-2 flex min-h-8 items-center justify-between gap-3"><h2 data-part="section-title" className="text-[15px] font-semibold tracking-[-0.015em]">{title}</h2>{action && <div className="-mr-2">{action}</div>}</div>
    {children}
  </section>;
}
export const quietAction = "inline-flex min-h-8 items-center gap-1 rounded-md px-2 text-[13px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground";
export const listRow = "-mx-2.5 flex min-h-12 items-center gap-3 rounded-lg px-2.5 py-1.5 text-sm transition-colors hover:bg-muted/70";
export function Columns({ children }: { children: ReactNode }) {
  return <div className="grid gap-x-14 gap-y-10 lg:grid-cols-2">{children}</div>;
}
export function Empty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return <div className="flex flex-col items-start gap-3 rounded-xl border border-dashed border-input px-5 py-6 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between"><p>{children}</p>{action}</div>;
}

export function Amount({ minor, currency, locale, plain, className }: { minor: bigint | string; currency: string; locale?: string; plain?: boolean; className?: string }) {
  const incoming = !plain && BigInt(minor) > 0n;
  return <span className={cn("shrink-0 whitespace-nowrap", incoming && "text-success", className)}>{incoming ? "+" : ""}{formatMoney(minor, currency, locale)}</span>;
}

const ICONS: Record<CategoryIcon, LucideIcon> = {
  groceries: ShoppingBasket, dining: Utensils, coffee: Coffee, home: House, utilities: Zap, phone: Smartphone, transport: BusFront, car: Car, travel: Plane,
  health: HeartPulse, sport: Dumbbell, shopping: ShoppingBag, clothes: Shirt, subscriptions: Repeat2, entertainment: Clapperboard, insurance: Shield, fees: Percent,
  income: Banknote, investments: TrendingUp, transfer: ArrowLeftRight, education: BookOpen, gifts: Gift, pets: PawPrint, family: Baby, taxes: Landmark,
  loan: HandCoins, cash: Wallet, bet: Dices, other: Shapes, none: CircleDashed,
};
export const hue = (name: string | null | undefined) => ({ "--hue": name ? `var(--cat-${categorySlug(name)}, ${categoryStyle(name).hue})` : categoryStyle(name).hue }) as CSSProperties;
export function CategoryTile({ name, className }: { name: string | null | undefined; className?: string }) {
  const Icon = ICONS[categoryStyle(name).icon];
  return <span aria-hidden="true" data-part="tile" style={hue(name)} className={cn("grid size-8 shrink-0 place-items-center rounded-[9px]", name ? "hue-tile hue-text" : "border border-dashed border-input text-muted-foreground", className)}><Icon className="size-4" strokeWidth={2} /></span>;
}

export const decisionCard = "my-3 rounded-xl border border-border bg-card p-4 text-sm in-data-flat:my-0 in-data-flat:rounded-none in-data-flat:border-0 in-data-flat:bg-transparent in-data-flat:px-0 in-data-flat:py-3";
export const decisionBody = "flex flex-wrap items-start gap-x-4 gap-y-3";
export const evidenceSummary = "mt-1 w-fit cursor-pointer text-[13px] text-muted-foreground hover:text-foreground";
export const evidenceLink = "flex max-w-lg gap-3 py-1 text-[13px] text-muted-foreground hover:text-foreground";

export function DirectionToggle({ defaultValue = "out", labels = ["Money out", "Money in"], className }: { defaultValue?: "out" | "in"; labels?: [string, string]; className?: string }) {
  return <fieldset className={`grid grid-cols-2 gap-1 rounded-lg bg-muted p-1 ${className ?? ""}`}><legend className="sr-only">Direction</legend>
    {(["out", "in"] as const).map((value, index) => <label key={value} className="relative grid h-9 cursor-pointer place-items-center rounded-md text-sm text-muted-foreground has-checked:bg-card has-checked:font-medium has-checked:text-foreground has-checked:shadow-sm has-focus-visible:outline-2">
      <input type="radio" name="direction" value={value} defaultChecked={value === defaultValue} className="absolute inset-0 cursor-pointer opacity-0" />{labels[index]}</label>)}
  </fieldset>;
}

export function Figures({ children }: { children: ReactNode }) {
  return <dl className="flex flex-wrap gap-x-10 gap-y-5">{children}</dl>;
}
export function Figure({ label, value, note, highlight, tone, size = "large" }: { label: ReactNode; value: ReactNode; note?: ReactNode; highlight?: boolean; tone?: string; size?: "large" | "small" }) {
  return <div className="min-w-0"><dt className="text-[13px] font-medium text-muted-foreground">{label}</dt>
    <dd className="mt-1.5"><span data-part="figure" className={cn("display-figure", size === "large" ? "text-[30px] sm:text-[36px]" : "text-2xl", highlight && "highlighter", tone)}>{value}</span>
      {note && <span className="mt-1.5 block text-[13px] text-muted-foreground">{note}</span>}</dd></div>;
}

export function InBase({ minor, currency, book, date, locale }: { minor: bigint; currency: string; book: RateBook; date: string; locale: string }) {
  const converted = currency === book.currency ? null : book.convert(minor, currency, date);
  return <span className="shrink-0 text-right tabular-nums">{formatMoney(minor, currency, locale)}{converted !== null && <span className="block text-xs text-muted-foreground">≈ {formatMoney(converted, book.currency, locale)}</span>}</span>;
}

const inspectorPanel = "fixed inset-0 z-40 overflow-y-auto bg-background lg:bottom-2 lg:top-(--sheet-top) lg:left-auto lg:right-2 lg:w-110 lg:rounded-2xl lg:border lg:border-border lg:bg-card lg:shadow-[0_12px_48px_-12px_rgb(0_0_0/0.25)]";
export const iconButton = "grid size-9 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground lg:size-8";
export function Inspector({ label, closeHref, actions, children }: { label: string; closeHref: string; actions?: ReactNode; children: ReactNode }) {
  return <aside aria-label={label} data-inspector className={inspectorPanel}>
    <FocusOnOpen label={label} />
    <div className="sticky top-0 z-10 flex items-center justify-end gap-1 bg-inherit px-3 pt-[max(0.75rem,var(--top-inset))]">{actions}
      <Link href={closeHref} scroll={false} aria-label="Close" title="Esc" className={iconButton}><X className="size-4.5" aria-hidden="true" /></Link></div>
    <div className="px-6 pb-10">{children}</div>
  </aside>;
}

export function MessagePage({ title, children, actions }: { title: string; children?: ReactNode; actions: ReactNode }) {
  return <main className="mx-auto flex min-h-[70dvh] w-full max-w-lg flex-col items-start justify-center px-6 py-16">
    <h1 className="display-figure text-[34px] leading-tight">{title}</h1>
    {children && <div className="mt-2 text-muted-foreground">{children}</div>}
    <div className="mt-6 flex flex-wrap items-center gap-2">{actions}</div>
  </main>;
}

export function Ring({ share, className = "size-8", tone = "stroke-foreground" }: { share: number; className?: string; tone?: string }) {
  const around = 2 * Math.PI * 15;
  return <svg aria-hidden="true" viewBox="0 0 36 36" className={`shrink-0 -rotate-90 ${className}`}><circle cx="18" cy="18" r="15" fill="none" strokeWidth="4.5" className="stroke-muted" />
    {share > 0 && <circle cx="18" cy="18" r="15" fill="none" strokeWidth="4.5" strokeLinecap="round" className={tone} strokeDasharray={`${around * share / 100} ${around}`} />}</svg>;
}

export const TONE = { up: "text-success", down: "text-danger", flat: "text-muted-foreground" };
export function DeltaText({ delta }: { delta: Delta | null }) {
  return delta ? <span className={`block text-xs ${TONE[delta.direction]}`}>{delta.amount}{delta.percent ? ` ${delta.percent}` : ""}</span> : null;
}

const focus = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand";
const buttonBase = `inline-flex min-h-10 lg:min-h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg text-[13.5px] font-medium disabled:opacity-50 ${focus}`;
export const control = `h-10 min-w-0 lg:h-9 rounded-lg border border-input bg-card px-3 text-sm text-foreground disabled:opacity-60 ${focus}`;
export const textarea = `min-w-0 rounded-lg border border-input bg-card px-3 py-2 text-sm text-foreground ${focus}`;
export const amountControl = `${control} text-right font-mono tabular-nums`;
export const fieldLabel = "grid min-w-0 content-start gap-1 text-xs text-muted-foreground";
export const primaryButton = `${buttonBase} bg-primary px-4 text-primary-foreground hover:opacity-90`;
export const outlineButton = `${buttonBase} border border-input px-3 hover:bg-muted`;
export const ghostButton = `${buttonBase} px-3 text-muted-foreground hover:bg-muted hover:text-foreground`;
export const quietLink = `text-sm text-muted-foreground underline-offset-2 hover:text-foreground hover:underline ${focus}`;
export const chip = (active: boolean) => `relative inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-full border px-3.5 text-[13px] lg:min-h-8 font-medium has-focus-visible:outline-2 has-focus-visible:outline-brand ${focus} ${active ? "border-foreground bg-foreground text-background" : "border-input hover:bg-muted"}`;
export const chipInput = "absolute inset-0 size-full cursor-pointer appearance-none rounded-full opacity-0 disabled:cursor-not-allowed";

export const segmentedGroup = "inline-flex rounded-lg border border-border p-0.5";
export const segment = (on: boolean) => `inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs disabled:opacity-60 ${on ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground"}`;

export const SETTINGS_SECTIONS = [["general", "General"], ["ai-access", "AI"], ["voice", "Voice"], ["insights", "Insights"], ["agents", "Agents"], ["phone", "Phone"], ["data", "Data"]] as const;

export function Skeleton({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return <div aria-hidden="true" className={cn("rounded-md bg-muted motion-safe:animate-pulse", className)} style={style} />;
}

export const widgetCard = "min-w-0 rounded-xl border border-border bg-card p-6 sm:p-7";

export const CHART_COLORS = ["var(--color-brand)", "var(--color-chart-out)", "var(--color-chart-input)", "var(--color-chart-output)", "var(--color-warning)", "var(--color-success)", "var(--color-danger)", "var(--color-muted-foreground)"];
export function ChartTooltip({ values, label, note, style }: { values: { text: string; color?: string }[]; label?: string; note?: ReactNode; style?: CSSProperties }) {
  return <div role="status" className="pointer-events-none absolute z-10 rounded-lg border border-border bg-card px-3 py-2 shadow-lg" style={style}>
    {values.map((value, index) => <p key={index} className="flex items-center gap-1.5 whitespace-nowrap font-mono text-sm font-semibold">
      {value.color && <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ background: value.color }} />}{value.text}</p>)}
    {label && <p className="whitespace-nowrap text-[11px] text-muted-foreground">{label}</p>}
    {note}
  </div>;
}
