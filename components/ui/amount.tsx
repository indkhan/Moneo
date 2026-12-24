import { cn } from "@/lib/utils";
import { formatMoney } from "@/lib/finance/format";

export function Amount({ minor, currency, locale, plain, className }: { minor: bigint | string; currency: string; locale?: string; plain?: boolean; className?: string }) {
  const incoming = !plain && BigInt(minor) > 0n;
  return <span className={cn("shrink-0 whitespace-nowrap", incoming && "text-success", className)}>{incoming ? "+" : ""}{formatMoney(minor, currency, locale)}</span>;
}
