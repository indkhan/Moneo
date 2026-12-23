import { Suspense } from "react";
import { Skeleton } from "@/components/skeleton";
import { Columns, Page, PageHeader, Section } from "@/components/ui/page";
import { parseUsageWindow } from "@/lib/ai/usage";
import { logFilterSchema } from "@/lib/logs/store";
import { SetupChecks } from "../setup-secrets";
import { AiUsage, UsagePeriod } from "./ai-usage";
import { AppBuild, BackendStatus, Connections, RecentJobs, ScheduledSummaries } from "./health";
import { Logs } from "./logs";

export const metadata = { title: "Diagnostics" };

const waiting = <Skeleton className="h-40" />;

export default async function DiagnosticsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const params = await searchParams, usageWindow = parseUsageWindow(params.usage);
  const logFilter = logFilterSchema.parse({ level: params.level, area: params.area, window: params.window, q: params.q || undefined });
  return <Page>
    <PageHeader path="/settings" title="Diagnostics" back={{ label: "Settings", href: "/settings#data" }} meta={<AppBuild />} />
    <div className="grid grid-cols-1 gap-12">
      <Section id="health" title="Health">
        <Columns>
          <Suspense fallback={waiting}><BackendStatus><SetupChecks /></BackendStatus></Suspense>
          <Suspense fallback={waiting}><Connections /></Suspense>
          <Suspense fallback={waiting}><RecentJobs /></Suspense>
          <Suspense fallback={waiting}><ScheduledSummaries /></Suspense>
        </Columns>
      </Section>
      <Section id="usage" title="AI usage" action={<UsagePeriod window={usageWindow} />}><Suspense fallback={<Skeleton className="h-80" />}><AiUsage window={usageWindow} /></Suspense></Section>
      <Section id="logs" title="Logs"><Suspense fallback={<Skeleton className="h-80" />}><Logs filter={logFilter} /></Suspense></Section>
    </div>
  </Page>;
}
