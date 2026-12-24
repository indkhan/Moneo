import type { ComponentProps } from "react";
import { ghostButton } from "@/components/form-styles";
import { SafeForm } from "@/components/safe-form";
import { CategoryTile } from "@/components/ui/category";
import { Drawer } from "@/components/ui/drawer";
import { InBase } from "@/components/ui/in-base";
import { listRow } from "@/components/ui/page";
import { displayFormat } from "@/lib/display-format";
import type { RateBook } from "@/lib/finance/fx";
import { carriedDebtPayments, currentOn, type WealthItem } from "@/lib/finance/wealth";
import { cn } from "@/lib/utils";
import { removeWealthItemSafely } from "./actions";
import { WealthForm } from "./form";

export type FormChoices = Omit<ComponentProps<typeof WealthForm>, "kind" | "item">;

export function gainOf(item: WealthItem) {
  if (item.cost_basis_minor === null) return null;
  const cost = BigInt(item.cost_basis_minor), minor = BigInt(item.amount_minor) - cost;
  return { minor, percent: cost > 0n ? Number(minor * 10000n / cost) / 100 : null };
}
export const gainTone = (minor: bigint) => minor > 0n ? "text-success" : minor < 0n ? "text-danger" : "text-muted-foreground";
export const percentText = (value: number | null, locale: string) => value === null ? "" : `${value > 0 ? "+" : ""}${value.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;

function repayments(item: WealthItem, today: string) {
  if (item.kind !== "debt" || !item.next_payment_on || !item.annual_rate_text || !item.monthly_payment_minor || BigInt(item.monthly_payment_minor) <= 0n) return [];
  try {
    return carriedDebtPayments({ principalMinor: BigInt(item.amount_minor), annualRate: item.annual_rate_text, monthlyPaymentMinor: BigInt(item.monthly_payment_minor), nextPaymentOn: item.next_payment_on, asOf: item.as_of }, today, 365);
  } catch { return null; }
}

export function WealthItemRow({ item, choices, book }: { item: WealthItem; choices: FormChoices; book: RateBook }) {
  const locale = choices.locale ?? "en", { money, date } = displayFormat(locale), gain = gainOf(item), payments = repayments(item, choices.today);
  const note = [item.linked_account_id ? "Inside an account" : item.as_of > choices.today ? `Counts from ${date(item.as_of)}` : currentOn(item, choices.today) ? "" : `Valued ${date(item.as_of)}`,
    item.kind === "holding" && item.unit_price_text ? `${item.quantity_text} × ${item.unit_price_text}` : "", item.kind === "debt" && BigInt(item.monthly_payment_minor ?? "0") > 0n ? `${money(item.monthly_payment_minor ?? "0", item.currency_code)} a month` : ""].filter(Boolean).join(" · ");
  return <li><Drawer key={item.version} title={item.name} hash={`item-${item.id}`} triggerClassName={`${listRow} w-[calc(100%+1.25rem)] text-left`} trigger={<><CategoryTile name={item.kind === "debt" ? "loan" : item.kind === "holding" ? "investment" : item.name} />
    <span className="min-w-0 flex-1"><span className="block truncate font-medium">{item.name}</span>{note && <span className="block truncate text-xs text-muted-foreground">{note}</span>}</span>
    <span className="shrink-0 text-right"><InBase minor={BigInt(item.amount_minor)} currency={item.currency_code} book={book} date={choices.today} locale={locale} />{gain && <span className={cn("block text-xs", gainTone(gain.minor))}>{gain.minor > 0n ? "+" : ""}{money(gain.minor, item.currency_code)} {percentText(gain.percent, locale)}</span>}</span></>}>
    {payments === null && <p className="mb-4 text-sm text-warning">The repayment date has passed. Update it to see what is left.</p>}
    {!!payments?.length && <table className="mb-6 w-full text-[13px]"><thead><tr className="text-left text-muted-foreground"><th className="pb-1 font-normal">Next</th><th className="pb-1 text-right font-normal">Payment</th><th className="pb-1 text-right font-normal">Interest</th><th className="pb-1 text-right font-normal">Left</th></tr></thead>
      <tbody>{payments.slice(0, 3).map(payment => <tr key={payment.date}><th scope="row" className="py-1 text-left font-normal">{date(payment.date)}</th>{[payment.paymentMinor, payment.interestMinor, payment.remainingMinor].map((minor, at) => <td key={at} className="py-1 text-right">{money(minor, item.currency_code)}</td>)}</tr>)}</tbody></table>}
    <WealthForm kind={item.kind} item={item} {...choices} />
    <SafeForm action={removeWealthItemSafely} className="mt-4"><input type="hidden" name="id" value={item.id} /><input type="hidden" name="version" value={item.version} /><input type="hidden" name="requestId" value={crypto.randomUUID()} /><button aria-label={`Remove ${item.name}`} className={`${ghostButton} -ml-3 text-danger`}>Remove</button></SafeForm>
  </Drawer></li>;
}
