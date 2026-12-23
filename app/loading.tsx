import { Skeleton } from "@/components/skeleton";
import { Page } from "@/components/ui/page";

export default function Loading() {
  return <Page><div role="status"><span className="sr-only">Loading…</span>
    <Skeleton className="h-7 w-40" />
    <div className="mt-10 flex gap-10"><Skeleton className="h-14 w-40" /><Skeleton className="h-14 w-40 max-sm:hidden" /></div>
    <div className="mt-10 grid gap-14 lg:grid-cols-2"><Skeleton className="h-72" /><Skeleton className="h-72" /></div>
  </div></Page>;
}
