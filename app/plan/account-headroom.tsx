import Link from "next/link";
import { AlertTriangle, ArrowRight } from "lucide-react";
import { control, fieldLabel, outlineButton } from "@/components/form-styles";
import { Figure } from "@/components/ui/figure";
import { Inspector } from "@/components/ui/inspector";
import { displayFormat } from "@/lib/display-format";
import { accountLiquidity, forecastDaily, withInternalFunding, type ForecastInput } from "@/lib/finance/calculations";
import { forecastInput } from "@/lib/finance/tools";
import { positiveMinor } from "./ui";

export type LiquidityParams = { horizon?: string; scenario?: string; account?: string; fundingFrom?: string; fundingDate?: string; funding?: string };

export function planLiquidity(input: ForecastInput, params: LiquidityParams) {
  let appliedInput = input;
  let fundingError: string | null = null;
  let fundingMinor: string | null = null;
  if (params.fundingFrom || params.fundingDate || params.funding) {
    fundingMinor = positiveMinor(params.funding ?? "", input.currencyCode);
    const parsed = forecastInput.safeParse({ funding: [{ fromAccountId: params.fundingFrom, toAccountId: params.account,
      date: params.fundingDate, amountMinor: fundingMinor ?? undefined, currencyCode: input.currencyCode }] });
    if (!parsed.success) fundingError = "Choose two different liquid accounts, a date within the horizon, and a positive amount.";
    else try { appliedInput = withInternalFunding(input, parsed.data.funding!.map(item => ({ ...item, amountMinor: BigInt(item.amountMinor) }))); }
    catch (error) { fundingError = error instanceof Error ? error.message : "Invalid funding"; }
  }
  return { liquidity: accountLiquidity(appliedInput), forecast: forecastDaily(appliedInput), fundingError, fundingMinor };
}

export function AccountPanel({ input, params, names, locale, today, result, closeHref, balance }: {
  input: ForecastInput; params: LiquidityParams & { account: string }; names: Map<string, string>; locale: string; today: string; result: ReturnType<typeof planLiquidity>; closeHref: string; balance?: string;
}) {
  const { liquidity, fundingError } = result;
  if (liquidity.status === "unavailable") return null;
  const { money, dayMonth, longDate } = displayFormat(locale), code = input.currencyCode;
  const account = liquidity.accounts.find(item => item.accountId === params.account), source = input.accounts.find(item => item.id === params.account);
  const name = names.get(params.account) ?? "Account";
  if (!account || !source) return <Inspector label="Account" closeHref={closeHref}><p role="alert" className="text-sm">This account is not part of the forecast.</p></Inspector>;
  const others = input.accounts.filter(item => item.id !== params.account);
  const applied = !!(params.fundingFrom || params.fundingDate || params.funding) && !fundingError;
  const lines: [string, bigint][] = [["Lowest balance", account.amountMinor + account.protectedMinor], ["Set aside for goals", -(source.reservedMinor ?? 0n)], ["Minimum balance", -(source.minimumMinor ?? 0n)], ["Safety buffer", -(source.safetyBufferMinor ?? 0n)]];
  return <Inspector label={name} closeHref={closeHref}>
    <h2 className="text-xl font-semibold tracking-[-0.02em]">{name}</h2>
    {balance && <p className="mt-1 text-[13px] text-muted-foreground">{balance}</p>}
    <dl className="mt-6"><Figure label="Free to spend from here" value={money(account.spendableMinor, code)} highlight note={`Tightest on ${longDate(account.spendingLimitingDate)}`} /></dl>
    {account.shortfallMinor > 0n && <p role="alert" className="mt-5 flex gap-2.5 rounded-xl bg-danger-soft px-4 py-3 text-sm text-danger"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />{name} is short {money(account.shortfallMinor, code)} from {dayMonth(account.firstShortfallDate ?? account.limitingDate)}.</p>}
    <dl className="mt-6 divide-y divide-border text-sm">{lines.filter(([, minor], index) => index === 0 || minor !== 0n).map(([label, minor]) => <div key={label} className="flex justify-between gap-4 py-2.5"><dt className="text-muted-foreground">{label}</dt><dd>{money(minor, code)}</dd></div>)}
      {account.spendableMinor < account.amountMinor && <div className="flex justify-between gap-4 py-2.5"><dt className="text-muted-foreground">Needed by other accounts</dt><dd>{money(account.spendableMinor - account.amountMinor, code)}</dd></div>}</dl>
    {account.supportingEvents.length > 0 && <><h3 className="mb-1 mt-7 text-[15px] font-semibold">Before then</h3>
      <ul className="text-sm">{account.supportingEvents.map((event, index) => <li key={index} className="flex min-h-10 items-center gap-3"><span className="w-14 shrink-0 text-[13px] text-muted-foreground">{dayMonth(event.date)}</span><span className="min-w-0 flex-1 truncate">{event.name ?? "Planned"}</span><span>{money(event.conservativeMinor ?? event.expectedMinor, code)}</span></li>)}</ul></>}
    {others.length > 0 && <form method="get" id="account-headroom" className="mt-8 grid grid-cols-2 gap-3"><h3 className="col-span-2 text-[15px] font-semibold">Try a transfer in</h3>
      <input type="hidden" name="horizon" value={params.horizon ?? input.horizonDays} />{params.scenario && <input type="hidden" name="scenario" value={params.scenario} />}<input type="hidden" name="account" value={params.account} />
      <label className={`${fieldLabel} col-span-2`}>From<select name="fundingFrom" required defaultValue={params.fundingFrom ?? others[0]?.id} className={control}>{others.map(item => <option key={item.id} value={item.id}>{names.get(item.id) ?? item.id}</option>)}</select></label>
      <label className={fieldLabel}>Amount ({code})<input name="funding" required inputMode="decimal" placeholder="0.00" defaultValue={params.funding ?? ""} className={control} /></label>
      <label className={fieldLabel}>On<input type="date" name="fundingDate" required defaultValue={params.fundingDate ?? today} className={control} /></label>
      {fundingError && <p role="alert" className="col-span-2 text-sm text-danger">{fundingError}</p>}
      <div className="col-span-2 flex items-center gap-3"><button className={outlineButton}>Try it</button>{applied && <Link href={closeHref} scroll={false} className="text-[13px] text-muted-foreground hover:text-foreground">Clear</Link>}</div>
      {applied && <p role="status" className="col-span-2 flex items-center gap-1.5 text-[13px] text-muted-foreground">Trying {money(result.fundingMinor ?? "0", code)}: {names.get(params.fundingFrom ?? "")}<ArrowRight className="size-3.5" aria-label="to" />{name}</p>}
    </form>}
  </Inspector>;
}
