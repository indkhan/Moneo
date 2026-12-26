"use client";

import { SETTINGS_SECTIONS } from "./form-styles";
import dynamic from "next/dynamic";
import Link, { useLinkStatus } from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Suspense, use, useRef, useState, useSyncExternalStore, type ReactNode, useEffect, type RefObject, type ComponentProps, useCallback, startTransition, useActionState } from "react";
import { Menu, Paintbrush, Plus, Search, type LucideIcon, MessageCircleQuestion, ChevronDown, Banknote, BookOpen, CalendarRange, ChartPie, CircleCheck, Coins, Compass, Flag, Gem, GitCompareArrows, Heart, House, Inbox, Landmark, LayoutGrid, Library, LineChart, ListChecks, Plane, ReceiptText, Repeat2, ScrollText, Settings2, Sparkle, Star, Tags, Target, Upload, Wallet, X, Eye, EyeOff, ArrowUpCircle } from "lucide-react";
import { AiPanel } from "./ai-panel";
import type { Command } from "./command-palette";
import { Modal } from "./modal";
import { CustomizeNotice, useCustomize } from "@/components/customize/provider";
import { ownPageHref, resolveNav, type NavRow, ownPageOf, type OwnPage, type PageIcon, ownPageId } from "@/lib/customize/layout";
import { isTab, navEntry, NAVIGATION, type NavEntry, type NavGroupId } from "@/lib/navigation";
import { cn, isDraftCardPreview } from "@/lib/utils";
import type { ShellBalances, ShellData } from "@/lib/attention";
import { useWindowEvent, usePolling, useDelay, useTimeout, useAppEvent } from "@/lib/use-polling";
import { CLIENT_LOG_PATH, describeError, reportClientError } from "@/lib/client-log";
import type { CallRecordEventDetail } from "@/lib/ai/voice-call-controller";
import type { SafeState } from "@/lib/safe-action";
import type { UpdateDialog } from "./update-dialog";
import type { AppUpdate } from "@/lib/app-update";

const noChanges = () => () => {};
const isApple = () => /mac|iphone|ipad/i.test(navigator.userAgent);
const NavEditor = dynamic(() => import("@/components/customize/nav-editor").then(module => module.NavEditor), { ssr: false });
const CommandPalette = dynamic(() => import("@/components/command-palette").then(module => module.CommandPalette), { ssr: false });
const ShortcutHelp = dynamic(() => import("@/components/command-palette").then(module => module.ShortcutHelp), { ssr: false });
type NavLink = { id: string; label: string; href: string; icon: LucideIcon };
const plainPath = (href: string) => href.split("?")[0];
const subscribeScroll = (onChange: () => void) => { window.addEventListener("scroll", onChange, { passive: true }); return () => window.removeEventListener("scroll", onChange); };
const pastTitle = () => window.scrollY > 48 ? document.querySelector<HTMLElement>("main h1")?.innerText.trim() || " " : "";
const isTyping = (target: EventTarget | null) => target instanceof HTMLElement
  && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || !!target.closest("dialog[open]"));
type MaybePromise<T> = T | Promise<T>;
const isPromise = <T,>(value: MaybePromise<T>): value is Promise<T> =>
  value !== null && typeof value === "object" && "then" in value && typeof value.then === "function";
function CountBadge({ shell, href, dot, className }: { shell: ShellData; href: string; dot?: boolean; className?: string }) {
  const count = shell?.counts[href] ?? 0;
  if (!count) return null;
  if (dot) return <span className={cn("absolute size-2 rounded-full bg-lime", className)}><span className="sr-only">, {count} waiting</span></span>;
  return <span className="min-w-5 rounded-full bg-lime px-1.5 text-center text-[11.5px] font-semibold leading-5">
    <span aria-hidden="true">{count > 99 ? "99+" : count}</span><span className="sr-only">, {count} waiting</span>
  </span>;
}
function DeferredCount({ shell, ...props }: { shell: Promise<ShellData>; href: string; dot?: boolean; className?: string }) {
  return <CountBadge shell={use(shell)} {...props} />;
}
function Count({ shell, href, dot, className }: { shell: MaybePromise<ShellData>; href: string; dot?: boolean; className?: string }) {
  if (isPromise(shell)) return <Suspense fallback={null}><DeferredCount shell={shell} href={href} dot={dot} className={className} /></Suspense>;
  return <CountBadge shell={shell} href={href} dot={dot} className={className} />;
}
function SideLink({ item, active, shell }: { item: NavLink; active: boolean; shell: MaybePromise<ShellData> }) {
  const Icon = item.icon;
  return <IntentLink href={item.href} data-part="nav-item" aria-current={active ? "page" : undefined}
    className={cn("flex h-8.5 items-center gap-2.5 rounded-lg px-2.5 text-[13.5px] font-medium transition-colors",
      "has-data-opening:bg-background has-data-opening:text-foreground",
      active ? "bg-background text-foreground shadow-[0_1px_2px_rgb(20_22_26/0.08)] group-has-data-opening/nav:not-has-data-opening:bg-transparent" : "text-muted-foreground hover:bg-foreground/5 hover:text-foreground")}>
    <Icon className="size-[17px] shrink-0" strokeWidth={active ? 2.1 : 1.8} aria-hidden="true" /><span className="mr-auto truncate">{item.label}</span>
    <Count shell={shell} href={navEntry(item.id)?.href ?? item.href} />
  </IntentLink>;
}
function SideBalancesList({ balances }: { balances: ShellBalances }) {
  if (!balances) return null;
  const row = "flex min-h-7.5 items-center justify-between gap-3 rounded-lg px-2.5 text-[13px] text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground";
  return <ul>
    {balances.accounts.map(account => <li key={account.id}><Link href={`/money/transactions?account=${account.id}`} prefetch={false} className={row}>
      <span className="min-w-0 truncate">{account.name}</span><span className="shrink-0 text-foreground">{account.amount ?? "—"}</span></Link></li>)}
    {balances.investments && <li><Link href="/money/wealth" prefetch={false} className={row}><span className="min-w-0 truncate">Investments</span><span className="shrink-0 text-foreground">{balances.investments}</span></Link></li>}
  </ul>;
}
function DeferredSideBalances({ balances }: { balances: Promise<ShellBalances> }) {
  return <SideBalancesList balances={use(balances)} />;
}
function SideBalances({ balances }: { balances: MaybePromise<ShellBalances> }) {
  if (isPromise(balances)) return <Suspense fallback={null}><DeferredSideBalances balances={balances} /></Suspense>;
  return <SideBalancesList balances={balances} />;
}
function MenuLink({ item, active, shell, onNavigate }: { item: Pick<NavItem, "href" | "label">; active: boolean; shell: MaybePromise<ShellData>; onNavigate: () => void }) {
  return <IntentLink href={item.href} onClick={onNavigate} aria-current={active ? "page" : undefined}
    className={cn("flex min-h-12 items-center gap-3 px-4 text-[15px] active:bg-muted", active && "font-semibold")}>
    <span className="mr-auto min-w-0 truncate">{item.label}</span>
    <Count shell={shell} href={item.href} />
  </IntentLink>;
}
function ShellCommandPalette({ shell, baseCommands, open, onClose, onAsk, onSearch, onAccount }: {
  shell: MaybePromise<ShellData>;
  baseCommands: Command[];
  open: boolean;
  onClose: () => void;
  onAsk: (question: string) => void;
  onSearch: (text: string) => void;
  onAccount: (id: string) => void;
}) {
  const resolved = isPromise(shell) ? use(shell) : shell;
  const commands: Command[] = [
    ...baseCommands,
    ...(resolved?.accounts ?? []).map(account => ({ id: `account:${account.id}`, label: account.name, group: "Accounts", keywords: "account transactions", run: () => onAccount(account.id) })),
  ];
  return <CommandPalette commands={commands} open={open} onClose={onClose} onAsk={onAsk} onSearch={onSearch} />;
}
export function AppShell({ children, shell, balances }: { children: React.ReactNode; shell: MaybePromise<ShellData>; balances: MaybePromise<ShellBalances> }) {
  const pathname = usePathname();
  const router = useRouter();
  const [palette, setPalette] = useState(false);
  const [help, setHelp] = useState(false);
  const [menu, setMenu] = useState(false);
  const [updateOpen, setUpdateOpen] = useState(false);
  const bare = pathname === "/setup" || isDraftCardPreview(pathname);
  const { update, setUpdate, UpdateDialog } = useAppUpdate(!bare);
  const current = activeItem(pathname);
  const section = sectionOf(current);
  const { document: customization, editing, safe, setEditing, openPanel, change } = useCustomize();
  const rows = resolveNav(customization), nameOf = (item: NavItem) => customization.nav.labels?.[item.id] ?? item.label;
  const link = (row: NavRow): NavLink => ({ ...row, icon: navIcon(row.id, customization.own) });
  const visible = rows.filter(row => !row.hidden).map(link), hidden = rows.filter(row => row.hidden).map(link);
  const lit = visible.find(row => plainPath(row.href) === pathname && !sections.some(item => item.id === row.id))?.id ?? visible.find(row => row.id === current?.id)?.id ?? section?.id;
  const rearranged = !!(customization.nav.order || customization.nav.hidden?.some(id => !isTab(id)));
  const tabs = (rearranged ? visible.filter(row => row.id !== "inbox").slice(0, 4) : [today, activity, ask, plan].map(item => rows.find(row => row.id === item.id)).filter(row => row !== undefined).map(link));

  const pressedG = useRef(0);
  useWindowEvent("keydown", event => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") { event.preventDefault(); setPalette(open => !open); return; }
    if (event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented || isTyping(event.target)) return;
    if (event.key === "?") { setHelp(true); return; }
    const key = event.key.toLowerCase();
    if (Date.now() - pressedG.current < 1000) {
      pressedG.current = 0;
      const item = allItems.find(item => item.go === key);
      if (item) { event.preventDefault(); router.push(item.href); }
    } else if (key === "g") pressedG.current = Date.now();
  });
  const apple = useSyncExternalStore(noChanges, isApple, () => false);
  const scrolledTitle = useSyncExternalStore(subscribeScroll, pastTitle, () => "");
  const scrolled = scrolledTitle !== "";

  if (bare) return <div className="min-h-screen bg-background">{children}</div>;

  const commands: Command[] = palette ? [
    { id: "add-transaction", label: "Add a transaction", group: "Actions", keywords: "new expense income manual", run: () => router.push("/money/transactions?add=1#add-transaction") },
    { id: "import", label: "Import a statement", group: "Actions", keywords: "upload csv xlsx file", run: () => router.push("/import") },
    { id: "add-account", label: "Add an account", group: "Actions", keywords: "new bank wallet cash", run: () => router.push("/money/accounts#add-account") },
    { id: "set-limit", label: "Set a spending limit", group: "Actions", keywords: "budget plan", run: () => router.push("/plan/spending") },
    { id: "new-chat", label: "New chat", group: "Actions", keywords: "ask ai conversation assistant", run: () => router.push("/ai?conversation=new") },
    { id: "call", label: "Call Moneo", group: "Actions", keywords: "voice talk microphone", run: () => router.push("/ai?conversation=new&call=1") },
    ...safe ? [] : [{ id: "customize", label: "Customize", group: "Actions", keywords: "edit layout look theme colors font sidebar design personalize", run: () => setEditing(true) },
      { id: "customize-look", label: "Change the look", group: "Actions", keywords: "customize theme dark light colors font", run: () => openPanel("look") },
      { id: "customize-new-page", label: "New page", group: "Actions", keywords: "customize add own page dashboard", run: () => openPanel("add") },
      { id: "customize-reset", label: "Reset the look and layout", group: "Actions", keywords: "customize default standard undo", run: () => change([{ op: "reset", what: "all" }], { say: "Back to the standard app" }) }],
    { id: "safe-view", label: safe ? "Leave safe view" : "Safe view", group: "Actions", keywords: "customize broken reset standard", run: () => window.location.assign(safe ? "/safe?off" : "/safe") },
    { id: "reset-home-layout", label: "Reset Today layout", group: "Actions", keywords: "home dashboard cards sizes default undo", run: () => router.push("/?layout=reset") },
    { id: "shortcuts", label: "Keyboard shortcuts", group: "Actions", hint: "?", run: () => setHelp(true) },
    ...customization.own.map(page => ({ id: `own:${page.id}`, label: page.title, group: "Pages", run: () => router.push(ownPageHref(page.id)) })),
    ...allItems.map(item => ({ id: item.href, label: nameOf(item), group: "Pages", keywords: [sectionOf(item)?.label, item.label, item.keywords].filter(Boolean).join(" "),
      hint: item.go && `G ${item.go.toUpperCase()}`, run: () => router.push(item.href) })),
    ...SETTINGS_SECTIONS.map(([id, label]) => ({ id: `settings:${id}`, label: `Settings: ${label}`, group: "Settings", keywords: "preferences", run: () => router.push(`/settings#${id}`) })),
    { id: "settings:diagnostics", label: "Diagnostics", group: "Settings", keywords: "ai usage tokens health jobs status", run: () => router.push("/settings/diagnostics") },
  ] : [];
  const paletteProps = { open: palette, onClose: () => setPalette(false), onAsk: (question: string) => window.dispatchEvent(new CustomEvent<AskSeed>(ASK_EVENT, { detail: { question } })),
    onSearch: (text: string) => router.push(`/money/transactions?q=${encodeURIComponent(text)}`),
    onAccount: (id: string) => router.push(`/money/transactions?account=${encodeURIComponent(id)}`) };

  const chat = pathname === "/ai";
  const fullHeight = chat || /^\/ai\/library\/[^/]+$/.test(pathname);
  const barButton = "relative flex size-11 items-center justify-center rounded-full active:bg-muted";
  const tab = "flex h-14 flex-col items-center justify-center gap-1 text-[10.5px] font-medium";
  return <div className={cn("min-h-screen", fullHeight && "h-dvh overflow-hidden")}>
    <a href="#main-content" className="sr-only z-50 rounded bg-card p-3 text-sm underline focus:not-sr-only focus:fixed focus:left-3 focus:top-3">Skip to content</a>
    <div aria-hidden="true" className="fixed inset-0 -z-10 bg-background lg:bottom-2 lg:top-(--sheet-top) lg:left-59 lg:right-2 lg:rounded-2xl" />
    <div aria-hidden="true" className="sheet-frame pointer-events-none fixed bottom-2 left-59 right-2 top-(--sheet-top) z-[25] hidden rounded-2xl border border-border lg:block lg:[html[data-ai-panel]_&]:right-114" />
    <div aria-hidden="true" className="drag-window fixed inset-x-0 top-0 z-[26] h-(--titlebar)" />
    <nav aria-label="Main" data-part="sidebar" className="group/nav fixed inset-y-0 left-0 z-30 hidden w-59 flex-col bg-ground px-3 pb-3 pt-[max(1rem,min(env(titlebar-area-x,0px),2.5rem))] lg:flex">
      <div className="drag-window mb-3 flex h-8 items-center gap-1.5 pl-2.5">
        <Link href="/" prefetch={false} aria-label="Moneo home" className="mr-auto flex items-center gap-2 text-[15px] font-bold tracking-[-0.03em]"><span className="grid size-6 place-items-center rounded-[7px] bg-lime text-[14px] font-extrabold leading-none" aria-hidden="true">m</span>Moneo</Link>
        <span className={cn(chat && "hidden")}><AiPanel /></span>
      </div>
      <button type="button" onClick={() => setPalette(true)} aria-label="Search or ask Moneo" className="mb-3 flex h-8.5 items-center gap-2.5 rounded-lg border border-input/70 px-2.5 text-[13.5px] text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground">
        <Search className="size-4 shrink-0" strokeWidth={1.9} aria-hidden="true" /><span className="mr-auto">Search</span><span aria-hidden="true" className="text-[11.5px] text-subtle">{apple ? "⌘K" : "Ctrl K"}</span>
      </button>
      {editing ? <NavEditor /> : <div className="grid gap-0.5">{visible.map(item => <SideLink key={item.id} item={item} active={lit === item.id} shell={shell} />)}
        {hidden.length > 0 && <details className="group/more"><summary className="flex h-8 cursor-pointer list-none items-center rounded-lg px-2.5 text-[12.5px] text-subtle hover:text-foreground">More</summary>{hidden.map(item => <SideLink key={item.id} item={item} active={lit === item.id} shell={shell} />)}</details>}</div>}
      <div className="mt-5 flex items-center justify-between pl-2.5 pr-1">
        <Link href="/money/accounts" prefetch={false} className="text-xs font-medium text-subtle hover:text-foreground">Accounts</Link>
        <Link href="/money/accounts#add-account" prefetch={false} aria-label="Add an account" className="grid size-6 place-items-center rounded-md text-subtle hover:bg-foreground/5 hover:text-foreground"><Plus className="size-3.5" aria-hidden="true" /></Link>
      </div>
      <div className="scroll-fade -mb-1 min-h-0 flex-1 overflow-y-auto pb-2 pt-1"><SideBalances balances={balances} /></div>
      {update && <div className="py-2"><UpdatePill update={update} onClick={() => setUpdateOpen(true)} /></div>}
      {!safe && <button type="button" aria-pressed={editing} onClick={() => setEditing(!editing)} className={cn("mb-0.5 flex h-8.5 items-center gap-2.5 rounded-lg px-2.5 text-[13.5px] font-medium transition-colors", editing ? "bg-foreground text-background" : "text-muted-foreground hover:bg-foreground/5 hover:text-foreground")}><Paintbrush className="size-[17px] shrink-0" strokeWidth={1.8} aria-hidden="true" />Customize</button>}
      <SideLink item={settings} active={section === settings} shell={shell} />
    </nav>
    <div className={cn("min-w-0", !chat && "max-lg:pb-[calc(3.5rem+env(safe-area-inset-bottom))]", "lg:pl-59 lg:pr-2 lg:pb-2 lg:pt-(--sheet-top) lg:[html[data-ai-panel]_&]:pr-114", fullHeight && "flex h-full flex-col")}>
      {!chat && <header className={cn("sticky top-0 z-20 shrink-0 border-b pt-[var(--top-inset)] transition-colors lg:hidden", scrolled ? "border-border bg-background/85 backdrop-blur-xl" : "border-transparent bg-background")}>
        <div className="flex h-12 items-center gap-1 pl-5 pr-2">
          <p aria-hidden="true" className={cn("min-w-0 flex-1 truncate text-[17px] font-semibold tracking-tight transition-opacity", scrolled ? "opacity-100" : "opacity-0")}>{scrolledTitle.trim() || (current && nameOf(current))}</p>
          <UpdatePill update={update} onClick={() => setUpdateOpen(true)} />
          <button type="button" onClick={() => setPalette(true)} aria-label="Search or ask Moneo" className={barButton}><Search className="size-[21px]" strokeWidth={1.8} aria-hidden="true" /></button>
          <IntentLink href={inbox.href} aria-label={inbox.label} className={barButton}><inbox.icon className="size-[21px]" strokeWidth={1.8} aria-hidden="true" /><Count shell={shell} href={inbox.href} dot className="right-2 top-2 ring-2 ring-background" /></IntentLink>
        </div>
      </header>}
      <div id="main-content" tabIndex={-1} className={cn("outline-none", fullHeight && "relative min-h-0 flex-1 overflow-hidden lg:rounded-2xl")}><CustomizeNotice />{children}</div>
    </div>
    {!chat && !editing && <nav aria-label="Main mobile" data-part="tabs" className="fixed inset-x-0 bottom-0 z-30 grid select-none auto-cols-fr grid-flow-col border-t border-border bg-background/90 pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] backdrop-blur-xl lg:hidden">
      {tabs.map(item => <IntentLink key={item.id} href={item.href} aria-current={lit === item.id ? "page" : undefined} className={cn(tab, "min-w-0", lit === item.id ? "text-foreground" : "text-muted-foreground")}>
        <item.icon className="size-[22px]" strokeWidth={lit === item.id ? 2.2 : 1.7} aria-hidden="true" /><span className="max-w-full truncate px-1">{item.label}</span>
      </IntentLink>)}
      <button type="button" onClick={() => setMenu(true)} aria-haspopup="dialog" className={cn(tab, lit && !tabs.some(item => item.id === lit) ? "text-foreground" : "text-muted-foreground")}><Menu className="size-[22px]" strokeWidth={1.7} aria-hidden="true" />More</button>
    </nav>}
    <Modal open={menu} onClose={() => setMenu(false)} label="Navigation" className="inset-x-0 bottom-0 top-auto w-full lg:hidden">
      <nav aria-label="All pages" className="max-h-[85dvh] w-full space-y-3 overflow-y-auto rounded-t-[24px] bg-ground px-4 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))]">
        {[rows.filter(row => row.kind === "own" || !sections.find(item => item.id === row.id)?.tabs), ...sections.flatMap(item => item.tabs ? [item.tabs.map(tab => ({ ...tab, label: nameOf(tab) }))] : []), [settings]].map(group => <div key={group[0]?.href} className="divide-y divide-border overflow-hidden rounded-2xl bg-background">
          {group.map(item => <MenuLink key={item.href} item={item} active={plainPath(item.href) === (current?.href ?? pathname)} shell={shell} onNavigate={() => setMenu(false)} />)}
        </div>)}
        {!safe && <button type="button" onClick={() => { setMenu(false); setEditing(true); }} className="flex min-h-12 w-full items-center gap-3 rounded-2xl bg-background px-4 text-[15px] active:bg-muted"><Paintbrush className="size-5" strokeWidth={1.8} aria-hidden="true" />Customize</button>}
      </nav>
    </Modal>
    {palette && <Suspense fallback={null}><ShellCommandPalette shell={shell} baseCommands={commands} {...paletteProps} /></Suspense>}
    {updateOpen && update && UpdateDialog && <UpdateDialog update={update} onUpdate={setUpdate} onClose={() => setUpdateOpen(false)} />}
    {help && <ShortcutHelp open={help} onClose={() => setHelp(false)} shortcuts={shortcuts} />}
  </div>;
}

export type AskSeed = { question: string; about?: { kind: string; id?: string; label: string }; send?: boolean };
export const ASK_EVENT = "moneo-ask";
export function AskAbout({ question, about, label = "Ask about this", className, icon }: Required<Pick<AskSeed, "question" | "about">> & { label?: string; className?: string; icon?: ReactNode }) {
  return <button type="button" title={icon ? label : undefined} aria-label={`${label}: ${about.label}`} onClick={() => window.dispatchEvent(new CustomEvent<AskSeed>(ASK_EVENT, { detail: { question, about } }))}
    className={className ?? "inline-flex items-center gap-1 text-xs font-medium text-brand hover:underline"}>
    {icon ?? <><MessageCircleQuestion className="size-3.5" aria-hidden="true" />{label}</>}
  </button>;
}

export function AutoRefresh({ everyMs = 5000 }: { everyMs?: number }) {
  const router = useRouter();
  usePolling(() => router.refresh(), everyMs, true);
  return null;
}

const ownApi = (input: RequestInfo | URL) => {
  const url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
  return url.origin === window.location.origin && url.pathname.startsWith("/api/") && url.pathname !== CLIENT_LOG_PATH ? url.pathname : null;
};
export function ClientErrorReporter() {
  useEffect(() => {
    const onError = (event: ErrorEvent) => {
      const { message, details } = describeError(event.error ?? event.message);
      reportClientError({ kind: "error", message, details: { ...details, source: event.filename, line: event.lineno, column: event.colno } });
    };
    const onRejection = (event: PromiseRejectionEvent) => reportClientError({ kind: "unhandledrejection", ...describeError(event.reason) });
    const original = window.fetch;
    window.fetch = async (input, init) => {
      const path = ownApi(input);
      try {
        const response = await original(input, init);
        if (path && response.status >= 500) reportClientError({ kind: "fetch", message: `${init?.method ?? "GET"} ${path} returned ${response.status}`, details: { status: response.status } });
        return response;
      } catch (error) {
        if (path && !(error instanceof DOMException && error.name === "AbortError")) reportClientError({ kind: "fetch", message: `${init?.method ?? "GET"} ${path} failed`, details: describeError(error).details });
        throw error;
      }
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.fetch = original;
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);
  return null;
}

export function useDismissDetails(ref: RefObject<HTMLDetailsElement | null>) {
  useWindowEvent("pointerdown", event => {
    if (ref.current?.open && !ref.current.contains(event.target as Node)) ref.current.open = false;
  });
  useWindowEvent("keydown", event => {
    const details = ref.current;
    if (!details?.open || event.key !== "Escape" || event.defaultPrevented || details.querySelector("details[open]")) return;
    event.preventDefault();
    details.open = false;
    if (details.contains(document.activeElement)) details.querySelector("summary")?.focus();
  });
}
export function DetailsMenu({ label, summary, className = "relative", summaryClassName, panelClassName, children }: { label?: string; summary: ReactNode; className?: string; summaryClassName: string; panelClassName: string; children: ReactNode }) {
  const menu = useRef<HTMLDetailsElement>(null);
  useDismissDetails(menu);
  return <details ref={menu} className={className} onToggle={event => { if (event.currentTarget.open) event.currentTarget.lastElementChild?.scrollIntoView({ block: "nearest" }); }}>
    <summary aria-label={label} className={`cursor-pointer list-none [&::-webkit-details-marker]:hidden ${summaryClassName}`}>{summary}</summary>
    <div onClick={event => { if ((event.target as HTMLElement).closest("a, button")) menu.current?.removeAttribute("open"); }} className={panelClassName}>{children}</div>
  </details>;
}
export function BarMenu({ label, summary, children }: { label?: string; summary: ReactNode; children: ReactNode }) {
  return <DetailsMenu label={label} summary={<>{summary}<ChevronDown className="size-3.5 text-muted-foreground" aria-hidden="true" /></>}
    summaryClassName="inline-flex min-h-8 items-center gap-1 rounded-lg px-2 py-1 hover:bg-muted"
    panelClassName="absolute right-0 top-full z-20 mt-1 grid min-w-44 gap-0.5 rounded-lg border border-border bg-card p-1 text-xs shadow-lg">{children}</DetailsMenu>;
}

const KEEP_FOR_MS = 10_000;
const script = `(() => {
  const waiting = new Set();
  const live = button => Object.keys(button).some(key => key.startsWith("__reactProps"));
  addEventListener("click", event => {
    const button = event.target instanceof Element && event.target.closest("button[type=button]");
    if (!button || waiting.has(button) || live(button)) return;
    let heard = false;
    const hear = () => { heard = live(button); };
    const until = Date.now() + ${KEEP_FOR_MS};
    const settle = () => {
      if (!heard && live(button)) button.click();
      if (!heard && button.isConnected && Date.now() < until) return requestAnimationFrame(settle);
      button.removeEventListener("click", hear);
      waiting.delete(button);
    };
    waiting.add(button);
    button.addEventListener("click", hear);
    requestAnimationFrame(settle);
  }, true);
})()`;
export function EarlyClicks() {
  return <script dangerouslySetInnerHTML={{ __html: script }} />;
}

export function FocusOnOpen({ label }: { label: string }) {
  const here = useRef<HTMLDivElement>(null);
  useEffect(() => { here.current?.focus(); }, []);
  return <div ref={here} tabIndex={-1} aria-label={label} className="outline-none" />;
}

function Opening() {
  return useLinkStatus().pending ? <span hidden data-opening="" /> : null;
}
export function IntentLink({ children, onPointerEnter, onPointerLeave, onFocus, onBlur, onTouchStart, ...props }: ComponentProps<typeof Link>) {
  const [intent, setIntent] = useState(false);
  const [later, cancelLater] = useDelay();
  const current = props["aria-current"] === "page";
  const show = () => { if (!current) setIntent(true); };
  const hide = () => { cancelLater(); setIntent(false); };
  return <Link {...props} prefetch={intent ? true : false}
    onPointerEnter={event => { onPointerEnter?.(event); later(show, 60); }}
    onPointerLeave={event => { onPointerLeave?.(event); hide(); }}
    onFocus={event => { onFocus?.(event); show(); }}
    onBlur={event => { onBlur?.(event); hide(); }}
    onTouchStart={event => { onTouchStart?.(event); show(); }}>{children}<Opening /></Link>;
}

export type NavItem = NavEntry;
type NavSection = NavItem & { icon: LucideIcon; tabs?: NavItem[] };
const GROUP_ICONS: Record<NavGroupId, LucideIcon> = { today: CircleCheck, inbox: Inbox, activity: ReceiptText, spending: ChartPie, plan: CalendarRange, wealth: Landmark, ask: Sparkle, settings: Settings2 };
const TAB_ICONS: Record<string, LucideIcon> = { rules: ListChecks, labels: Tags, compare: GitCompareArrows, import: Upload, bills: Repeat2, goals: Target, accounts: Wallet, currency: Coins, library: Library, log: ScrollText };
export const PAGE_ICONS: Record<PageIcon, LucideIcon> = { grid: LayoutGrid, star: Star, heart: Heart, house: House, chart: LineChart, wallet: Wallet, cash: Banknote, plane: Plane, flag: Flag, target: Target, gem: Gem, compass: Compass, book: BookOpen };
const groups: NavSection[] = NAVIGATION.map(group => ({ ...group, tabs: "tabs" in group ? [...group.tabs] : undefined, icon: GROUP_ICONS[group.id] }));
const group = (id: NavGroupId) => groups[NAVIGATION.findIndex(item => item.id === id)] as NavSection;
const today = group("today"), inbox = group("inbox"), activity = group("activity"), plan = group("plan"), ask = group("ask"), settings = group("settings");
const spending = group("spending"), wealth = group("wealth");
const sections: NavSection[] = [today, inbox, activity, spending, plan, wealth, ask];
const allItems: NavItem[] = groups.flatMap(section => section.tabs ?? [section]);
const shortcuts = [
  { keys: ["Ctrl/⌘", "K"], label: "Search and actions" },
  { keys: ["?"], label: "Keyboard shortcuts" },
  ...allItems.flatMap(item => item.go ? [{ keys: ["G", item.go.toUpperCase()], label: item.label }] : []),
];
export function navIcon(id: string, own: readonly OwnPage[]): LucideIcon {
  const page = ownPageOf(id);
  if (page) return PAGE_ICONS[own.find(item => item.id === page)?.icon ?? "grid"];
  return groups.find(section => section.id === id)?.icon ?? TAB_ICONS[id] ?? LayoutGrid;
}
export function activeItem(pathname: string): NavItem | undefined {
  return allItems.filter(item => pathname === item.href || (item.href !== "/" && pathname.startsWith(`${item.href}/`)))
    .sort((a, b) => b.href.length - a.href.length)[0];
}
const sectionOf = (item?: NavItem) => item && groups.find(section => section === item || section.tabs?.includes(item));

const RETRY_MS = 30_000, MAX_RETRIES = 5, SAVED_SHOW_MS = 8_000;
export function PendingCallRecords({ workspaceId }: { workspaceId: string }) {
  const [pending, setPending] = useState(0);
  const [saved, setSaved] = useState(false);
  const [failures, setFailures] = useState<string[]>([]);
  const [retries, setRetries] = useState(0);
  const flushing = useRef(false);

  const flush = useCallback(async () => {
    if (flushing.current) return;
    flushing.current = true;
    try {
      const { flushQueue, indexedDbStore, postCallRecord } = await import("@/lib/ai/voice-call-controller");
      const result = await flushQueue(indexedDbStore, postCallRecord, workspaceId);
      setPending(result.pending);
      if (result.saved) setSaved(true);
      if (result.failures.length) setFailures(current => [...current, ...result.failures]);
      setRetries(current => result.offline && result.pending ? current + 1 : 0);
    } catch (cause) {
      setFailures(current => [...current, cause instanceof Error ? cause.message : "Moneo could not save a call record kept in this browser."]);
    } finally { flushing.current = false; }
  }, [workspaceId]);

  useTimeout(() => void flush(), 2_000, workspaceId);
  useWindowEvent("online", () => { setRetries(0); void flush(); });
  useAppEvent<CallRecordEventDetail>("moneo:call-record", detail => {
    if (detail.kind === "queued") setPending(current => current + 1);
    else setFailures(current => [...current, detail.message]);
  });

  useTimeout(() => void flush(), pending > 0 && retries > 0 && retries <= MAX_RETRIES ? RETRY_MS : null, retries);
  useTimeout(() => setSaved(false), saved ? SAVED_SHOW_MS : null);

  if (!pending && !saved && !failures.length) return null;
  return <div role="status" className="fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] left-4 z-50 flex w-[calc(100%-2rem)] max-w-sm flex-col gap-2 lg:bottom-6 lg:left-auto lg:right-6">
    {pending > 0 && <p className="rounded-xl border border-border bg-card px-4 py-3 text-sm shadow-lg">Your call is kept on this device and will be saved when you&apos;re back online.</p>}
    {saved && !pending && <p className="rounded-xl border border-border bg-card px-4 py-3 text-sm shadow-lg">Your call was saved.</p>}
    {failures.map((message, index) => <div key={`${index}-${message}`} className="flex items-start gap-1 rounded-xl border border-danger/30 bg-danger-soft py-1 pl-4 pr-1 text-sm text-danger shadow-lg">
      <p className="min-w-0 flex-1 py-2">{message}</p>
      <button type="button" aria-label="Dismiss" onClick={() => setFailures(current => current.filter((_, at) => at !== index))} className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg hover:opacity-80"><X className="size-4" aria-hidden /></button>
    </div>)}
  </div>;
}

export function RefreshPage() {
  const router = useRouter();
  useEffect(() => { router.refresh(); }, [router]);
  return null;
}

export const SAVED_EVENT = "moneo-saved";
export function SafeForm({ action, className, children }: { action: (state: SafeState, form: FormData) => Promise<SafeState>; className?: string; children: ReactNode }) {
  const [state, submit, pending] = useActionState(action, {});
  const form = useRef<HTMLFormElement>(null);
  const wasPending = useRef(false);
  useEffect(() => {
    if (wasPending.current && !pending && !state.error) {
      form.current?.reset();
      form.current?.dispatchEvent(new CustomEvent(SAVED_EVENT, { bubbles: true }));
    }
    wasPending.current = pending;
  }, [pending, state.error]);
  return <form ref={form} className={className} action={submit} onSubmit={event => {
    event.preventDefault();
    const data = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
    startTransition(() => submit(data));
  }}>
    <fieldset disabled={pending} className="contents">{children}</fieldset>
    {state.error && <p role="alert" className="basis-full text-sm text-danger sm:col-span-full">{state.error}</p>}
  </form>;
}

const pageWorksWithoutOfflineSupport = () => undefined;
export function ServiceWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !window.isSecureContext || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(pageWorksWithoutOfflineSupport);
  }, []);
  return null;
}

export async function syncIfVisible(refresh: () => void, failed: () => void = () => {}) {
  if (document.visibilityState !== "visible") return;
  const response = await fetch("/api/sync/open", { method: "POST" }).catch(() => null);
  if (!response?.ok) return failed();
  if ((await response.json()).refresh) refresh();
}
const SHOW_MS = 10_000;
export function SyncOnOpen() {
  const router = useRouter();
  const [failed, setFailed] = useState(false);
  const preview = isDraftCardPreview(usePathname());
  useTimeout(() => setFailed(false), failed ? SHOW_MS : null);
  useTimeout(() => { if (!preview) void syncIfVisible(router.refresh, () => setFailed(true)); }, preview ? null : 1_500);
  useEffect(() => {
    if (preview) return;
    const sync = () => void syncIfVisible(router.refresh, () => setFailed(true));
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, [router, preview]);
  if (!failed) return null;
  return <p role="status" className="fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] right-4 z-50 max-w-sm rounded-xl border border-border bg-card px-4 py-3 text-sm shadow-lg lg:bottom-6 lg:right-6">Moneo couldn&apos;t check for new numbers, so these are the last saved ones.</p>;
}

function previewTheme() {
  if (!isDraftCardPreview(location.pathname)) return null;
  const theme = new URLSearchParams(location.search).get("theme");
  return theme === "light" || theme === "dark" ? theme : null;
}
export function ThemePreference({ preference: usual }: { preference: "light" | "dark" | "system" }) {
  const { look } = useCustomize().document, { appearance } = look, preference = appearance ?? usual;
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const forced = previewTheme();
    const apply = () => {
      document.documentElement.dataset.theme = forced ?? (preference === "system" ? media.matches ? "dark" : "light" : preference);
      for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) meta.content = getComputedStyle(document.body).backgroundColor;
    };
    document.documentElement.dataset.themeChoice = preference;
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [preference, look]);
  return null;
}

export function PageTitle({ path, title, back }: { path: string; title?: string; back?: { label: string; href: string } }) {
  const { document: customization, editing, change } = useCustomize(), { labels = {}, hidden = [] } = customization.nav;
  const [naming, setNaming] = useState(false);
  const current = activeItem(path), section = sectionOf(current), own = customization.own.find(page => path === `/p/${page.id}`);
  const tabs = !title && !back ? section?.tabs?.filter(tab => editing || tab === current || !hidden.includes(tab.id)) : undefined;
  const id = own ? ownPageId(own.id) : !title && !back && section !== settings ? current?.id : undefined;
  const text = own?.title ?? title ?? (current && (labels[current.id] ?? current.label));
  const rename = (name: string) => { setNaming(false); if (id && name.trim() !== text) change([{ op: "nav", rename: { [id]: name.trim() || null } }]); };
  const heading = editing && id ? naming
    ? <input autoFocus defaultValue={text} maxLength={40} aria-label="Page name" size={Math.max(8, (text?.length ?? 0) + 2)} onFocus={event => event.target.select()} onBlur={event => rename(event.target.value)}
        onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); if (event.key === "Escape") { event.preventDefault(); setNaming(false); } }} className="page-title -mx-1.5 max-w-full rounded-md bg-muted px-1.5 outline-none ring-1 ring-input" />
    : <button type="button" onClick={() => setNaming(true)} aria-label={`Rename ${text}`} title="Rename" className="page-title -mx-1.5 rounded-md px-1.5 outline-1 outline-dashed outline-input transition-colors hover:bg-muted">{text}</button>
    : text;
  if (!tabs || tabs.length < 2) return <h1 data-part="page-title" className="page-title min-w-0 break-words">{back && <><IntentLink href={back.href} className="text-muted-foreground/60 transition-colors hover:text-foreground">{back.label}</IntentLink><span aria-hidden="true" className="mx-2 font-normal text-muted-foreground/40">/</span></>}{heading}</h1>;
  return <ScrollToCurrent label={section && (labels[section.id] ?? section.label)} className="-ml-5 min-w-0 grow basis-52 overflow-x-auto py-1 pl-5 sm:-ml-2 sm:pl-2"><ul className="flex w-max items-baseline gap-5">
    {tabs.map(tab => { const off = hidden.includes(tab.id), name = labels[tab.id] ?? tab.label; return <li key={tab.href} className="flex items-center gap-1">
      {tab === current ? <h1 data-part="page-title" className="page-title"><span aria-current="page">{heading}</span></h1>
        : <IntentLink href={tab.href} className={cn("page-title text-muted-foreground/60 transition-colors hover:text-foreground", off && "line-through decoration-1")}>{name}</IntentLink>}
      {editing && isTab(tab.id) && !naming && <button type="button" aria-label={off ? `Show ${name}` : `Hide ${name}`} title={off ? "Show" : "Hide"} onClick={() => change([{ op: "nav", [off ? "show" : "hide"]: [tab.id] }], off ? undefined : { say: `Hid ${name}` })} className="grid size-6 place-items-center rounded-md text-subtle hover:bg-muted hover:text-foreground max-lg:size-9">{off ? <EyeOff className="size-3.5" aria-hidden="true" /> : <Eye className="size-3.5" aria-hidden="true" />}</button>}</li>; })}
  </ul></ScrollToCurrent>;
}

function ScrollToCurrent({ label, className, children }: { label?: string; className: string; children: ReactNode }) {
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    const current = nav.current?.querySelector<HTMLElement>("[aria-current]");
    if (nav.current && current) nav.current.scrollLeft = current.offsetLeft - nav.current.offsetLeft - 20;
  });
  return <nav ref={nav} aria-label={label} className={className}>{children}</nav>;
}

export type ToastMessage = { key: number; text: string; error?: boolean; undo?: () => void };
export function Toast({ message, onDone }: { message: ToastMessage | null; onDone: () => void }) {
  useTimeout(onDone, message ? 7000 : null, message?.key);
  if (!message) return null;
  return <div role={message.error ? "alert" : "status"} className="fixed bottom-shelf mb-6 left-1/2 z-50 flex min-h-11 max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-3 rounded-full bg-foreground py-1.5 pl-5 pr-2 text-[13.5px] text-background shadow-xl max-lg:bottom-[calc(5rem+env(safe-area-inset-bottom))] [html[data-customizing]_&]:bottom-33 max-lg:[html[data-customizing]_&]:bottom-[calc(12rem+env(safe-area-inset-bottom))] motion-safe:animate-[toast-in_0.2s_ease-out]">
    <span className="min-w-0 truncate py-1 pr-3">{message.text}</span>
    {message.undo && <button type="button" onClick={message.undo} className="rounded-full bg-background/15 px-3 py-1.5 font-medium hover:bg-background/25">Undo</button>}
  </div>;
}

const WHILE_UPDATING_MS = 1_000, OTHERWISE_MS = 60 * 60_000;
const dialogCannotLoadSoNoPillShows = () => undefined;
function useAppUpdate(active: boolean) {
  const [update, setUpdate] = useState<AppUpdate | null>(null);
  const [Dialog, setDialog] = useState<typeof UpdateDialog>();
  const [ready, setReady] = useState(false);
  useTimeout(() => setReady(true), active && !ready ? 3_000 : null);
  const working = update?.kind === "desktop" && (update.state === "downloading" || update.state === "installing");
  usePolling(async signal => {
    const response = await fetch("/api/app-update", { signal });
    if (!response.ok) return;
    const next = ((await response.json()) as { update: AppUpdate | null }).update;
    setUpdate(next);
    if (next) void import("@/components/update-dialog").then(module => setDialog(() => module.UpdateDialog), dialogCannotLoadSoNoPillShows);
  }, working ? WHILE_UPDATING_MS : OTHERWISE_MS, active && ready, { immediate: true });
  return { update: Dialog ? update : null, setUpdate, UpdateDialog: Dialog };
}
function UpdatePill({ update, onClick }: { update: AppUpdate | null; onClick: () => void }) {
  if (!update) return null;
  return <button type="button" onClick={onClick} aria-haspopup="dialog" title={`Moneo ${update.latest} is available`}
    className="flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-lime px-3 text-[13px] font-semibold text-[#0f1011] hover:opacity-90">
    <ArrowUpCircle className="size-4" strokeWidth={1.8} aria-hidden="true" />Update
  </button>;
}

export function useBusy() {
  const [busy, setBusy] = useState(false);
  const start = (work: () => Promise<void>) => {
    setBusy(true);
    work().finally(() => setBusy(false));
  };
  return [busy, start] as const;
}
