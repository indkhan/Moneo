import type { Place } from "./document";

type SectionOption = { label: string; many?: true; choices: readonly (readonly [string, string])[]; standard: string | readonly string[] };
export type SectionInfo = { label: string; place?: Place; close?: true; keep?: true; options?: Record<string, SectionOption> };
export type PageInfo = { label: string; href: string; sections: Record<string, SectionInfo> };

const rows = (standard: string, ...choices: string[]): SectionOption => ({ label: "Rows", choices: choices.map(value => [value, value] as const), standard });

const PAGES = {
  today: { label: "Today", href: "/", sections: {
    money: { label: "Your money", options: {
      figure: { label: "Show", choices: [["cash", "Cash"], ["worth", "Net worth"], ["free", "Free"]], standard: "cash" },
      period: { label: "Period", choices: [["31", "1M"], ["92", "3M"], ["183", "6M"], ["366", "1Y"]], standard: "92" },
    } },
    waiting: { label: "Waiting for you", keep: true, close: true },
    month: { label: "This month", place: "left" },
    bills: { label: "Coming up", place: "right", options: { rows: rows("6", "3", "6", "10") } },
    briefing: { label: "Heads-up" },
    latest: { label: "Latest", place: "left", options: { rows: rows("6", "3", "6", "10", "15") } },
    goals: { label: "Goals", place: "right" },
    pinned: { label: "Pinned" },
  } },
  inbox: { label: "Inbox", href: "/inbox", sections: {
    questions: { label: "Questions", keep: true },
    paybacks: { label: "Paid back?", keep: true },
    needs: { label: "Needs you", keep: true },
    proposals: { label: "Suggestions", keep: true },
    findings: { label: "Findings", keep: true },
    categorize: { label: "To categorise", keep: true },
  } },
  transactions: { label: "Transactions", href: "/money/transactions", sections: {
    flow: { label: "Money in and out" },
    ledger: { label: "Transactions", keep: true, close: true, options: {
      group: { label: "Group by", choices: [["day", "Day"], ["month", "Month"], ["category", "Category"], ["merchant", "Merchant"]], standard: "day" },
      columns: { label: "Show", many: true, choices: [["category", "Category"], ["account", "Account"]], standard: ["category", "account"] },
    } },
    edits: { label: "Recent edits", keep: true },
  } },
  spending: { label: "Spending", href: "/plan/spending", sections: {
    months: { label: "Money in and out" },
    pace: { label: "Day by day" },
    categories: { label: "Categories", place: "left" },
    merchants: { label: "Where it went", place: "right", options: { rows: rows("8", "5", "8", "15") } },
    sources: { label: "Where it came from", place: "right" },
    edits: { label: "Limit changes" },
  } },
  forecast: { label: "Forecast", href: "/plan", sections: {
    outlook: { label: "Outlook" },
    problems: { label: "What is missing", keep: true, close: true },
    changes: { label: "What if", keep: true, place: "left" },
    upcoming: { label: "Coming up", place: "left", options: { rows: rows("12", "6", "12", "20") } },
    accounts: { label: "Free by account", place: "right" },
    people: { label: "Not counted", place: "right" },
    days: { label: "Every day" },
    edits: { label: "What-if changes" },
  } },
  bills: { label: "Bills", href: "/money/recurring", sections: {
    totals: { label: "Per month" },
    review: { label: "Suggestions" },
    bills: { label: "Bills", place: "left" },
    income: { label: "Income", place: "right" },
    once: { label: "One-off", place: "right" },
    detected: { label: "Found in your payments", place: "right" },
    ended: { label: "Paused and ended", place: "right" },
    edits: { label: "Bill changes" },
  } },
  goals: { label: "Goals", href: "/plan/goals", sections: {
    active: { label: "Goals" },
    inactive: { label: "Not active" },
    edits: { label: "Goal changes" },
  } },
  wealth: { label: "Wealth", href: "/money/wealth", sections: {
    worth: { label: "Net worth" },
    problems: { label: "What is missing", keep: true, close: true },
    investments: { label: "Investments", place: "left" },
    cash: { label: "Cash", place: "right" },
    people: { label: "People", place: "right" },
    things: { label: "Things you own", place: "right" },
    debts: { label: "Debts", place: "right" },
    edits: { label: "Wealth changes", keep: true },
  } },
  accounts: { label: "Accounts", href: "/money/accounts", sections: {
    totals: { label: "In your accounts" },
    connected: { label: "Connected", keep: true },
    kept: { label: "Kept by you" },
    more: { label: "Transfers, archive and history" },
  } },
  people: { label: "People", href: "/money/people", sections: {
    totals: { label: "Owed" },
    paybacks: { label: "Paid back?", keep: true },
    people: { label: "People", keep: true, place: "left" },
    shared: { label: "You paid", place: "right" },
  } },
  currency: { label: "Currency", href: "/plan/currency", sections: {
    shown: { label: "Shown in" },
    rates: { label: "Rates" },
  } },
} as const satisfies Record<string, PageInfo>;

export type PageId = keyof typeof PAGES;
export type SectionId<Page extends PageId> = keyof (typeof PAGES)[Page]["sections"] & string;
const pages: Record<string, PageInfo> = PAGES;
export const pageInfo = (page: string): PageInfo | undefined => Object.hasOwn(pages, page) ? pages[page] : undefined;
export const pageIds = Object.keys(pages);
export const sectionInfo = (page: string, section: string): SectionInfo | undefined => {
  const sections = pageInfo(page)?.sections;
  return sections && Object.hasOwn(sections, section) ? sections[section] : undefined;
};

export function pageOfPath(path: string): string | null {
  const pathname = path.split(/[?#]/)[0] || "/";
  const own = /^\/p\/([a-z0-9-]+)$/.exec(pathname)?.[1];
  if (own) return `own:${own}`;
  return pageIds.find(id => pages[id]?.href === pathname) ?? null;
}
