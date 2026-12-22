import { CalendarRange, ChartPie, CircleCheck, Inbox, Landmark, ReceiptText, Settings2, Sparkle, type LucideIcon } from "lucide-react";

export type NavItem = { label: string; href: string; go?: string; keywords?: string };
export type NavSection = NavItem & { id: string; icon: LucideIcon; tabs?: NavItem[] };

const activityTabs: NavItem[] = [
  { label: "Transactions", href: "/money/transactions", go: "t", keywords: "activity ledger payments" },
  { label: "Rules", href: "/money/organization", go: "o", keywords: "organization categories merchants tags rules" },
  { label: "AI labels", href: "/money/organize", keywords: "organizer auto categories payees" },
  { label: "Compare", href: "/money/investigations", keywords: "investigations periods difference" },
  { label: "Import", href: "/import", go: "i", keywords: "upload csv xlsx pdf statement" },
];
const planTabs: NavItem[] = [
  { label: "Forecast", href: "/plan", go: "p", keywords: "projection scenarios what if cash" },
  { label: "Bills", href: "/money/recurring", go: "r", keywords: "recurring subscriptions income salary" },
  { label: "Goals", href: "/plan/goals", keywords: "savings targets reserve" },
];
const wealthTabs: NavItem[] = [
  { label: "Wealth", href: "/money/wealth", go: "w", keywords: "net worth investments assets debts loans" },
  { label: "Accounts", href: "/money/accounts", go: "a", keywords: "banks balances connections sync scalable" },
  { label: "Currency", href: "/plan/currency", keywords: "exchange rates fx display" },
];
const askTabs: NavItem[] = [
  { label: "Ask", href: "/ai", go: "c", keywords: "chat ai assistant question" },
  { label: "Library", href: "/ai/artifacts", go: "l", keywords: "artifacts reports tools saved" },
  { label: "Agents", href: "/ai/agents", go: "m", keywords: "team mission reviews" },
  { label: "Log", href: "/ai/activity", keywords: "activity log history jobs" },
];

export const today: NavSection = { id: "today", label: "Today", href: "/", icon: CircleCheck, go: "h", keywords: "home overview dashboard" };
export const inbox: NavSection = { id: "inbox", label: "Inbox", href: "/inbox", icon: Inbox, go: "n", keywords: "needs attention notifications review waiting" };
export const activity: NavSection = { id: "activity", label: "Activity", href: "/money/transactions", icon: ReceiptText, tabs: activityTabs };
export const spending: NavSection = { id: "spending", label: "Spending", href: "/plan/spending", icon: ChartPie, go: "b", keywords: "budgets limits categories" };
export const plan: NavSection = { id: "plan", label: "Plan", href: "/plan", icon: CalendarRange, tabs: planTabs };
export const wealth: NavSection = { id: "wealth", label: "Wealth", href: "/money/wealth", icon: Landmark, tabs: wealthTabs };
export const ask: NavSection = { id: "ask", label: "Ask", href: "/ai", icon: Sparkle, tabs: askTabs };
export const settings: NavSection = { id: "settings", label: "Settings", href: "/settings", icon: Settings2, go: "s" };

export const sections: NavSection[] = [today, inbox, activity, spending, plan, wealth, ask];
export const allItems: NavItem[] = [...sections, settings].flatMap(section => section.tabs ?? [section]);

export function activeItem(pathname: string): NavItem | undefined {
  return allItems.filter(item => pathname === item.href || (item.href !== "/" && pathname.startsWith(`${item.href}/`)))
    .sort((a, b) => b.href.length - a.href.length)[0];
}

export const sectionOf = (item?: NavItem) => item && [...sections, settings].find(section => section === item || section.tabs?.includes(item));
