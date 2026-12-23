import { Columns, Page, PageHeader, Section } from "@/components/ui/page";
import { parseUsageWindow } from "@/lib/ai/usage";
import { logFilterSchema } from "@/lib/logs/store";
import { SetupChecks } from "../setup-secrets";
import { AiUsage, UsagePeriod } from "./ai-usage";
import { AppBuild, BackendStatus, Connections, RecentJobs, ScheduledSummaries } from "./health";
import { Logs } from "./logs";

export const metadata = { title: "Diagnostics" };

export default async function DiagnosticsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const params = await searchParams, usageWindow = parseUsageWindow(params.usage);
  const logFilter = logFilterSchema.parse({ level: params.level, area: params.area, window: params.window, q: params.q || undefined });
  return <Page>
    <PageHeader path="/settings" title="Diagnostics" back={{ label: "Settings", href: "/settings#data" }} meta={<AppBuild />} />
    <div className="grid grid-cols-1 gap-12">
      <Section id="health" title="Health">
        <Columns>
          <BackendStatus><SetupChecks /></BackendStatus>
          <Connections />
          <RecentJobs />
          <ScheduledSummaries />
        </Columns>
      </Section>
      <Section id="usage" title="AI usage" action={<UsagePeriod window={usageWindow} />}><AiUsage window={usageWindow} /></Section>
      <Section id="logs" title="Logs"><Logs filter={logFilter} /></Section>
    </div>
  </Page>;
}
