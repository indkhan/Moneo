import { widgetCard } from "@/components/widget-style";
import { WidgetFrame } from "@/components/widget-frame";
import { Skeleton } from "@/components/skeleton";

export const card = widgetCard;

export function SectionFallback({ title, chart }: { title: string; chart?: number }) {
  return <WidgetFrame title={title} loading>
    {chart ? <Skeleton className="mt-4 rounded-lg" style={{ height: chart }} /> : <div className="mt-4 space-y-2.5"><Skeleton className="h-3.5 w-3/4" /><Skeleton className="h-3.5 w-1/2" /></div>}
  </WidgetFrame>;
}
