import { ChevronRight, Plus } from "lucide-react";
import { redirect } from "next/navigation";
import { CurrencySelect } from "@/components/currency-select";
import { PageSections } from "@/components/customize/page-sections";
import { fieldLabel, outlineButton, primaryButton } from "@/components/form-styles";
import { SafeForm } from "@/components/safe-form";
import { Drawer } from "@/components/ui/drawer";
import { Figure, Figures } from "@/components/ui/figure";
import { Page, PageHeader, quietAction, Section } from "@/components/ui/page";
import { requireWorkspace } from "@/lib/auth";
import { displayFormat } from "@/lib/display-format";
import { calendarDate } from "@/lib/finance/calendar";
import { OFFICIAL_RATE_SOURCE, rateBook, supportedCurrencies, type Quote } from "@/lib/finance/fx";
import { loadRates } from "@/lib/finance/rates";
import { addFxRateSafely, setDisplayCurrencySafely } from "./actions";
import { DailyToggle } from "./daily-toggle";
import { MissingRates } from "./missing-rates";
import { RateFields } from "./rate-fields";

export const metadata = { title: "Currency" };

const OWN_RATES = 100;
const code = (value?: string) => value && supportedCurrencies().includes(value) ? value : undefined;
const perUnit = ({ numerator, denominator }: Quote) => Number((Number(numerator) / Number(denominator)).toPrecision(5));

type Params = { from?: string; to?: string };

export default async function CurrencyPage({ searchParams }: { searchParams?: Promise<Params> } = {}) {
  let context: Awaited<ReturnType<typeof requireWorkspace>>;
  try { context = await requireWorkspace(); } catch { redirect("/setup"); }
  const { supabase, workspace, settings } = context, { display_currency: display, locale } = workspace;
  const params = (await searchParams) ?? {}, today = calendarDate(new Date(), workspace.timezone);
  const [used, rates, own] = await Promise.all([
    supabase.rpc("currencies_in_use", { p_workspace_id: workspace.id }),
    loadRates(supabase, workspace.id, display, { from: today, to: today }),
    supabase.from("fx_rates").select("id, from_currency, to_currency, rate_text, rate_date, source").eq("workspace_id", workspace.id).neq("source", OFFICIAL_RATE_SOURCE).order("rate_date", { ascending: false }).limit(OWN_RATES),
  ]);
  if (used.error) throw used.error;
  if (own.error) throw own.error;
  const book = rateBook(rates, display), foreign = used.data.map(row => row.currency_code).filter(currency => currency !== display);
  const quotes = foreign.flatMap(currency => { const quote = book.quote(currency, today); return quote ? [{ currency, quote }] : []; });
  const missing = foreign.filter(currency => !book.quote(currency, today));
  const { date } = displayFormat(locale), nameOf = new Intl.DisplayNames(locale, { type: "currency" });
  const to = code(params.to) ?? display, from = code(params.from) ?? missing[0] ?? foreign[0] ?? (to === "USD" ? "EUR" : "USD");

  return <Page>
    <PageHeader path="/plan/currency" actions={<Drawer key={`${from}:${to}:${params.from ?? ""}`} title="Exchange rate" trigger={<><Plus className="size-4" aria-hidden="true" />Rate</>} triggerLabel="Add an exchange rate" triggerClassName={outlineButton} hash="add-rate" initiallyOpen={!!params.from}>
      <SafeForm action={addFxRateSafely}><RateFields from={from} to={to} today={today} locale={locale} /></SafeForm></Drawer>} />
    <div className="max-w-[860px]"><PageSections page="currency" context={context} sections={{
      shown: <div><Figures><Figure label="Everything shown in" value={display} highlight note={nameOf.of(display)} /></Figures>
        <Drawer key={display} title="Shown in" trigger="Change" triggerLabel="Change the display currency" triggerClassName={`${quietAction} -ml-2 mt-2`}><SafeForm action={setDisplayCurrencySafely} className="grid gap-4"><label className={fieldLabel}>Currency<CurrencySelect name="currency" label="Display currency" defaultValue={display} locale={locale} className="w-full" /></label><button className={primaryButton}>Save</button></SafeForm></Drawer></div>,
      rates: <Section title="Rates">
        <MissingRates currencies={missing} to={display} className="mb-4" />
        {quotes.length > 0 && <ul className="mb-6 divide-y divide-border">{quotes.map(({ currency, quote }) => <li key={currency} className="flex min-h-14 items-center gap-3 text-sm">
          <span className="min-w-0 flex-1"><span className="font-medium">1 {currency}</span><span className="block truncate text-xs text-muted-foreground">{nameOf.of(currency)}</span></span>
          <span className="text-right">{perUnit(quote).toLocaleString(locale, { maximumSignificantDigits: 5 })} {display}<span className="block text-xs text-muted-foreground">{date(quote.date)} · {quote.source}</span></span></li>)}</ul>}
        <DailyToggle daily={settings.exchange_rates === "daily"} />
        {own.data.length > 0 && <details className="group mt-6 text-sm"><summary className="flex w-fit cursor-pointer list-none items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground">Added by you {own.data.length === OWN_RATES ? `${OWN_RATES}+` : own.data.length}<ChevronRight className="size-3.5 transition-transform group-open:rotate-90" aria-hidden="true" /></summary>
          <ul className="mt-2 text-[13px] text-muted-foreground">{own.data.map(rate => <li key={rate.id} className="flex justify-between gap-3 py-1"><span>{date(rate.rate_date)} · {rate.source}</span><span>1 {rate.from_currency} = {rate.rate_text} {rate.to_currency}</span></li>)}</ul></details>}
      </Section>,
    }} /></div>
  </Page>;
}
