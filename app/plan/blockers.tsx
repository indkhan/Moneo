import Link from "next/link";
import { outlineButton } from "@/components/form-styles";
import { missingInputAccount } from "@/lib/finance/calculations";
import { describeMissingInputs } from "@/lib/finance/format";

export type Blocker = { key: string; text: string; action: string; href: string };

const RATES = { action: "Add rate", href: "/plan/currency#add-rate" };
const WEALTH = { action: "Review wealth", href: "/money/wealth" };

function accountProblem(key: string, id: string) {
  const balance = { href: `/money/accounts#account-${id}` };
  if (/^(available-)?balance:/.test(key)) {
    const reason = key.split(":").slice(2).join(":");
    if (reason === "ambiguous") return { rank: 0, reason: "its balance sources disagree. Review which one is right.", action: "Review balance", ...balance };
    if (!reason || reason === "missing") return { rank: 1, reason: "needs a current balance.", action: "Add balance", ...balance };
    if (reason === "stale") return { rank: 2, reason: "has an out-of-date balance.", action: "Update balance", ...balance };
    return { rank: 1, reason: "its balance could not be confirmed.", action: "Review balance", ...balance };
  }
  if (key.startsWith("debt") || key.startsWith("fx:debt")) return { rank: 3, reason: "a debt paid from it needs complete repayment terms.", ...WEALTH };
  return { rank: 4, reason: "needs an exchange rate.", ...RATES };
}

function generalFix(key: string) {
  if (key === "accounts") return { action: "Add account", href: "/money/accounts" };
  if (/^(rate|currency|fx):/.test(key)) return RATES;
  if (/^(valuation|debt):/.test(key)) return WEALTH;
  if (key.startsWith("occurrence:")) return { action: "Review bills", href: "/money/recurring" };
  if (key.includes("spending account")) return { action: "Open forecast settings", href: "#forecast-preferences" };
  return { action: "Review bills", href: "/money/recurring" };
}

export function forecastBlockers(keys: string[], accounts: { id: string }[], names: Map<string, string>): Blocker[] {
  const known = new Set(accounts.map(account => account.id));
  const byAccount = new Map<string, ReturnType<typeof accountProblem>>();
  const general = new Map<string, Blocker>();
  for (const raw of new Set(keys)) {
    const key = raw.replace(/ for .+$/, "");
    const id = missingInputAccount(key);
    if (id && known.has(id)) {
      const problem = accountProblem(key, id), current = byAccount.get(id);
      if (!current || problem.rank < current.rank) byAccount.set(id, problem);
    } else {
      const [text] = describeMissingInputs([raw], names);
      if (!general.has(text)) general.set(text, { key: raw, text: key === "accounts" ? "Add an account to start a forecast." : text, ...generalFix(key) });
    }
  }
  return [...[...byAccount].map(([id, { reason, action, href }]) => ({ key: id, text: `${names.get(id) ?? "An account"}: ${reason}`, action, href })), ...general.values()];
}

export function ForecastBlockers({ blockers, unavailable }: { blockers: Blocker[]; unavailable: boolean }) {
  return <section aria-label="Missing" role={unavailable ? "alert" : undefined} className="text-sm">
    {unavailable && <h2 className="mb-1 text-[15px] font-semibold">The forecast needs a few things first</h2>}
    <ul className="divide-y divide-border">{blockers.map(blocker => <li key={blocker.key} className="flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2">
      <span>{blocker.text}</span><Link href={blocker.href} className={outlineButton}>{blocker.action}</Link></li>)}</ul>
  </section>;
}
