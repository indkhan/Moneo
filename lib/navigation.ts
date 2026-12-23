export type NavEntry = { id: string; label: string; href: string; go?: string; keywords?: string };
export type NavGroup = NavEntry & { tabs?: NavEntry[] };

export const NAVIGATION = [
  { id: "today", label: "Today", href: "/", go: "h", keywords: "home overview dashboard" },
  { id: "inbox", label: "Inbox", href: "/inbox", go: "n", keywords: "needs attention notifications review waiting" },
  { id: "activity", label: "Activity", href: "/money/transactions", tabs: [
    { id: "transactions", label: "Transactions", href: "/money/transactions", go: "t", keywords: "activity ledger payments" },
    { id: "rules", label: "Rules", href: "/money/organization", go: "o", keywords: "organization categories merchants tags rules" },
    { id: "labels", label: "AI labels", href: "/money/organize", keywords: "organizer auto categories payees" },
    { id: "compare", label: "Compare", href: "/money/investigations", keywords: "investigations periods difference" },
    { id: "import", label: "Import", href: "/import", go: "i", keywords: "upload csv xlsx statement" },
  ] },
  { id: "spending", label: "Spending", href: "/plan/spending", go: "b", keywords: "budgets limits categories" },
  { id: "plan", label: "Plan", href: "/plan", tabs: [
    { id: "forecast", label: "Forecast", href: "/plan", go: "p", keywords: "projection scenarios what if cash" },
    { id: "bills", label: "Bills", href: "/money/recurring", go: "r", keywords: "recurring subscriptions income salary" },
    { id: "goals", label: "Goals", href: "/plan/goals", keywords: "savings targets reserve" },
  ] },
  { id: "wealth", label: "Wealth", href: "/money/wealth", tabs: [
    { id: "net-worth", label: "Wealth", href: "/money/wealth", go: "w", keywords: "net worth investments assets debts loans" },
    { id: "accounts", label: "Accounts", href: "/money/accounts", go: "a", keywords: "banks balances connections sync scalable" },
    { id: "people", label: "People", href: "/money/people", go: "f", keywords: "friends split shared loans owe lent borrowed paid back" },
    { id: "currency", label: "Currency", href: "/plan/currency", keywords: "exchange rates fx display" },
  ] },
  { id: "ask", label: "Ask", href: "/ai", tabs: [
    { id: "chat", label: "Ask", href: "/ai", go: "c", keywords: "chat ai assistant question" },
    { id: "library", label: "Library", href: "/ai/artifacts", go: "l", keywords: "artifacts reports tools saved" },
    { id: "agents", label: "Agents", href: "/ai/agents", go: "m", keywords: "team mission reviews" },
    { id: "log", label: "Log", href: "/ai/activity", keywords: "activity log history jobs" },
  ] },
  { id: "settings", label: "Settings", href: "/settings", go: "s" },
] as const satisfies readonly NavGroup[];

export type NavGroupId = (typeof NAVIGATION)[number]["id"];
const groups: readonly NavGroup[] = NAVIGATION;
export const SIDEBAR_IDS = groups.map(group => group.id).filter(id => id !== "settings");
export const PINNABLE = groups.flatMap(group => (group.tabs ?? []).filter(tab => tab.href !== group.href));
export const isTab = (id: string) => PINNABLE.some(tab => tab.id === id);
export const namedEntry = (id: string): NavEntry | undefined => groups.find(group => group.id === id) ?? groups.flatMap(group => group.tabs ?? []).find(tab => tab.id === id);
export const navEntry = (id: string): NavEntry | undefined => groups.find(group => group.id === id) ?? PINNABLE.find(tab => tab.id === id);
