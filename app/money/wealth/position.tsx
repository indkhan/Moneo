import { ScalableHoldingDetail } from "@/components/scalable-holding-detail";
import { ScalablePositionNews } from "@/components/scalable-position-news";
import { ValueHistory } from "@/components/scalable-value-history";
import { Inspector } from "@/components/ui/inspector";
import { requireWorkspace } from "@/lib/auth";
import { displayFormat } from "@/lib/display-format";
import type { WealthItem } from "@/lib/finance/wealth";
import { loadHolding } from "@/lib/scalable/holding";
import type { ValueHistoryView } from "@/lib/scalable/value-history";

export async function PositionPanel({ isin, item }: { isin: string | null; item: WealthItem | null }) {
  const { supabase, workspace } = await requireWorkspace();
  if (!item) return <Inspector label="Position" closeHref="/money/wealth"><p role="alert" className="text-sm">This position isn’t in your portfolio.</p></Inspector>;
  const { money } = displayFormat(workspace.locale, workspace.timezone), view = await loadHolding(supabase, workspace, item.id);
  return <Inspector label={item.name} closeHref="/money/wealth">
    <h2 className="text-lg font-semibold tracking-[-0.02em]">{item.name}</h2>
    <p className="mt-2"><span className="display-figure text-[34px]">{money(item.amount_minor, item.currency_code)}</span></p>
    <div className="mt-6 space-y-8">{view && <ScalableHoldingDetail view={view} />}{isin && <ScalablePositionNews isin={isin} />}</div>
  </Inspector>;
}

export function PortfolioPanel({ view, total }: { view: ValueHistoryView; total: string }) {
  return <Inspector label="Portfolio value" closeHref="/money/wealth">
    <h2 className="text-lg font-semibold tracking-[-0.02em]">Portfolio value</h2>
    <p className="mb-6 mt-2"><span className="display-figure text-[34px]">{total}</span></p>
    <ValueHistory view={view} label="Portfolio value by day" />
  </Inspector>;
}
