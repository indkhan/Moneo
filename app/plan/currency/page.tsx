import { ChevronRight, Plus } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { CurrencySelect } from "@/components/currency-select";
import { PageSections } from "@/components/customize/page-sections";
import { fieldLabel, outlineButton, primaryButton } from "@/components/form-styles";
import { SafeForm } from "@/components/safe-form";
import { Drawer } from "@/components/ui/drawer";
import { Figure, Figures } from "@/components/ui/figure";
import { Empty, Page, PageHeader, quietAction, Section } from "@/components/ui/page";
import { requireWorkspace } from "@/lib/auth";
import { displayFormat } from "@/lib/display-format";
import { calendarDate } from "@/lib/finance/calendar";
import { supportedCurrencies } from "@/lib/finance/fx";
import { addFxRateSafely, setDisplayCurrencySafely } from "./actions";
import { RateFields } from "./rate-fields";

export const metadata = { title: "Currency" };

const RATE_LIMIT = 100, ALL_RATES_LIMIT = 1000;
const code = (value?: string) => /^[A-Z]{3}$/.test(value ?? "") && supportedCurrencies().includes(value!) ? value : undefined;

type Params = { from?: string; to?: string; rates?: string };

export default async function CurrencyPage({ searchParams }: { searchParams?: Promise<Params> } = {}) {
  let context: Awaited<ReturnType<typeof requireWorkspace>>;
  try {
    context = await requireWorkspace();
  } catch {
    redirect("/setup");
  }
  const { supabase, workspace } = context;
  const params = (await searchParams) ?? {};
  const limit = params.rates === "all" ? ALL_RATES_LIMIT : RATE_LIMIT;
  const [{ data: accounts, error: accountsError }, { data: rates, error: ratesError }] = await Promise.all([
    supabase.from("accounts").select("id, name, currency_code").eq("workspace_id", workspace.id).order("name"),
    supabase.from("fx_rates")
      .select("from_currency, to_currency, rate_text, rate_date, source")
      .eq("workspace_id", workspace.id)
      .order("rate_date", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(limit),
  ]);
  if (accountsError || ratesError) throw new Error("Currency data could not be loaded");
  const display = workspace.display_currency;
  const today = calendarDate(new Date(), workspace.timezone);
  const foreign = [...new Set((accounts ?? []).map(account => account.currency_code))].filter(currency => currency !== display).sort();
  const unlisted = foreign.filter(currency => !rates?.some(rate => (rate.from_currency === currency && rate.to_currency === display) || (rate.to_currency === currency && rate.from_currency === display)));
  const older = rates?.length === limit ? await Promise.all(unlisted.map(currency => supabase.from("fx_rates").select("rate_date").eq("workspace_id", workspace.id)
    .or(`and(from_currency.eq.${currency},to_currency.eq.${display}),and(from_currency.eq.${display},to_currency.eq.${currency})`).limit(1))) : [];
  if (older.some(check => check.error)) throw new Error("Currency data could not be loaded");
  const missing = unlisted.filter((_, index) => !older[index]?.data?.length);
  const to = code(params.to) ?? display;
  const from = code(params.from) ?? foreign[0] ?? (to === "USD" ? "EUR" : "USD");
  const pairs = new Map<string, NonNullable<typeof rates>>();
  for (const rate of rates ?? []) { const pair = `${rate.from_currency} to ${rate.to_currency}`; pairs.set(pair, [...(pairs.get(pair) ?? []), rate]); }

  const usedBy = (pair: string) => (accounts ?? []).filter(account => account.currency_code !== display && pair.split(" to ").includes(account.currency_code)).map(account => account.name).join(", ");
  const { date } = displayFormat(workspace.locale);
  const addRate = <Drawer key={`${from}:${to}:${params.from ?? ""}`} title="Exchange rate" trigger={<><Plus className="size-4" aria-hidden="true" />Rate</>} triggerLabel="Add an exchange rate" triggerClassName={outlineButton} hash="add-rate" initiallyOpen={!!params.from}>
    <SafeForm action={addFxRateSafely}><RateFields from={from} to={to} today={today} locale={workspace.locale} /></SafeForm></Drawer>;

  return <Page>
    <PageHeader path="/plan/currency" actions={addRate} />
    <div className="max-w-[860px]"><PageSections page="currency" context={context} sections={{
      shown: <div><Figures><Figure label="Everything shown in" value={display} highlight note={new Intl.DisplayNames(workspace.locale, { type: "currency" }).of(display)} /></Figures>
        <Drawer key={display} title="Shown in" trigger="Change" triggerLabel="Change the display currency" triggerClassName={`${quietAction} -ml-2 mt-2`}><SafeForm action={setDisplayCurrencySafely} className="grid gap-4"><label className={fieldLabel}>Currency<CurrencySelect name="currency" label="Display currency" defaultValue={display} locale={workspace.locale} className="w-full" /></label><button className={primaryButton}>Save</button></SafeForm></Drawer></div>,
      rates: <>{(missing.length > 0 || pairs.size > 0) && <Section title="Rates"><ul className="divide-y divide-border">
        {missing.map(currency => <li key={currency} className="flex min-h-14 items-center justify-between gap-3 text-sm"><span><span className="font-medium">{currency} to {display}</span><span className="block text-xs text-warning">No rate, so {usedBy(currency)} can’t be converted</span></span><Link href={`/plan/currency?from=${currency}&to=${display}#add-rate`} className={outlineButton}>Add</Link></li>)}
        {[...pairs].map(([pair, rows]) => { const [latest] = rows; return latest && <li key={pair}><details className="group"><summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 text-sm"><span className="min-w-0 flex-1"><span className="font-medium">{pair}</span>{usedBy(pair) && <span className="block truncate text-xs text-muted-foreground">{usedBy(pair)}</span>}</span>
          <span className="text-right">{latest.rate_text}<span className="block text-xs text-muted-foreground">{date(String(latest.rate_date).slice(0, 10))}</span></span><ChevronRight className="size-4 text-subtle transition-transform group-open:rotate-90" aria-hidden="true" /></summary>
          <ul className="pb-3 text-[13px] text-muted-foreground">{rows.map((rate, index) => <li key={`${rate.rate_date}-${index}`} className="flex justify-between gap-3 py-1 pr-7"><span>{date(String(rate.rate_date).slice(0, 10))} · {rate.source}</span><span>{rate.rate_text}</span></li>)}</ul></details></li>; })}</ul>
        {rates?.length === RATE_LIMIT && <Link href="/plan/currency?rates=all" className={`${quietAction} -ml-2 mt-2`}>Older rates</Link>}</Section>}
      {!foreign.length && !pairs.size && <Empty>All your accounts are in {display}. No rates needed.</Empty>}</>,
    }} /></div>
  </Page>;
}
