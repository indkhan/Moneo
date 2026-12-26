"use client";

import { SETTINGS_SECTIONS } from "@/components/settings-sections";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Suspense, use, useRef, useState, useSyncExternalStore } from "react";
import { Menu, Paintbrush, Plus, Search, type LucideIcon } from "lucide-react";
import { AiPanel } from "@/components/ai-panel";
import { ASK_EVENT, type AskSeed } from "@/components/ask-about";
import type { Command } from "@/components/command-palette";
import { Modal } from "@/components/modal";
import { CustomizeNotice } from "@/components/customize/notice";
import { useCustomize } from "@/components/customize/provider";
import { IntentLink } from "@/components/intent-link";
import { activeItem, activity, allItems, ask, inbox, navIcon, plan, sectionOf, sections, settings, today, type NavItem } from "@/components/nav-items";
import { ownPageHref } from "@/lib/customize/document";
import { resolveNav, type NavRow } from "@/lib/customize/layout";
import { isTab, navEntry } from "@/lib/navigation";
import { UpdatePill, useAppUpdate } from "@/components/update-pill";
import { cn } from "@/lib/utils";
import { isDraftCardPreview } from "@/lib/draft-preview";
import type { ShellBalances, ShellData } from "@/lib/shell-data";
import { useWindowEvent } from "@/lib/use-window-event";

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

const shortcuts = [
  { keys: ["Ctrl/⌘", "K"], label: "Search and actions" },
  { keys: ["?"], label: "Keyboard shortcuts" },
  ...allItems.flatMap(item => item.go ? [{ keys: ["G", item.go.toUpperCase()], label: item.label }] : []),
];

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
