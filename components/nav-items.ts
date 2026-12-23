import { Banknote, BookOpen, Bot, CalendarRange, ChartPie, CircleCheck, Coins, Compass, Flag, Gem, GitCompareArrows, Heart, House, Inbox, Landmark, LayoutGrid, Library, LineChart, ListChecks, Plane, ReceiptText, Repeat2, ScrollText, Settings2, Sparkle, Star, Tags, Target, Upload, Wallet, type LucideIcon } from "lucide-react";
import { ownPageOf, type OwnPage, type PageIcon } from "@/lib/customize/document";
import { NAVIGATION, type NavEntry, type NavGroupId } from "@/lib/navigation";

export type NavItem = NavEntry;
export type NavSection = NavItem & { icon: LucideIcon; tabs?: NavItem[] };

const GROUP_ICONS: Record<NavGroupId, LucideIcon> = { today: CircleCheck, inbox: Inbox, activity: ReceiptText, spending: ChartPie, plan: CalendarRange, wealth: Landmark, ask: Sparkle, settings: Settings2 };
const TAB_ICONS: Record<string, LucideIcon> = { rules: ListChecks, labels: Tags, compare: GitCompareArrows, import: Upload, bills: Repeat2, goals: Target, accounts: Wallet, currency: Coins, library: Library, agents: Bot, log: ScrollText };
export const PAGE_ICONS: Record<PageIcon, LucideIcon> = { grid: LayoutGrid, star: Star, heart: Heart, house: House, chart: LineChart, wallet: Wallet, cash: Banknote, plane: Plane, flag: Flag, target: Target, gem: Gem, compass: Compass, book: BookOpen };

const groups: NavSection[] = NAVIGATION.map(group => ({ ...group, tabs: "tabs" in group ? [...group.tabs] : undefined, icon: GROUP_ICONS[group.id] }));
const group = (id: NavGroupId) => groups[NAVIGATION.findIndex(item => item.id === id)] as NavSection;
export const today = group("today"), inbox = group("inbox"), activity = group("activity"), plan = group("plan"), ask = group("ask"), settings = group("settings");

const spending = group("spending"), wealth = group("wealth");
export const sections: NavSection[] = [today, inbox, activity, spending, plan, wealth, ask];
export const allItems: NavItem[] = groups.flatMap(section => section.tabs ?? [section]);
export function navIcon(id: string, own: readonly OwnPage[]): LucideIcon {
  const page = ownPageOf(id);
  if (page) return PAGE_ICONS[own.find(item => item.id === page)?.icon ?? "grid"];
  return groups.find(section => section.id === id)?.icon ?? TAB_ICONS[id] ?? LayoutGrid;
}

export function activeItem(pathname: string): NavItem | undefined {
  return allItems.filter(item => pathname === item.href || (item.href !== "/" && pathname.startsWith(`${item.href}/`)))
    .sort((a, b) => b.href.length - a.href.length)[0];
}

export const sectionOf = (item?: NavItem) => item && groups.find(section => section === item || section.tabs?.includes(item));
