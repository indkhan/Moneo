import type { z } from "zod";
import type { linkTarget } from "./tree";

export type LinkTarget = z.infer<typeof linkTarget>;

const PAGES: Record<LinkTarget["page"], string> = { transactions: "/money/transactions", budgets: "/plan/spending", recurring: "/money/recurring",
  goals: "/plan/goals", accounts: "/money/accounts", wealth: "/money/wealth", plan: "/plan", forecast: "/plan", library: "/ai/library", artifacts: "/ai/library" };

export function linkHref({ page, ...filters }: LinkTarget) {
  const query = new URLSearchParams(Object.entries(filters).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
  return `${PAGES[page]}${page === "transactions" && query.size ? `?${query}` : ""}`;
}
