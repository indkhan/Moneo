import { cookies } from "next/headers";
import { UPDATE_CHECKS_COOKIE } from "@/lib/app-update";
import { Suspense } from "react";
import Link from "next/link";
import { InsightSettings } from "./ai-access";
import { requireWorkspace } from "@/lib/auth";
import { AiModelSettings, GeneralSettings, InsightSwitches, VoiceSettings } from "./form";
import { SettingsAutosave } from "./form";
import { ResetData } from "./form";
import { AiAccess } from "./ai-access";
import { antigravityAccount } from "@/lib/ai/antigravity";
import { chatgptStatus } from "@/lib/ai/chatgpt";
import { claudeAccount } from "@/lib/ai/claude";
import type { PlanAccount, PlanSource } from "@/lib/ai/plans";
import { serviceKeyStatus } from "@/lib/service-keys";
import { SetupSecrets } from "@/app/settings/diagnostics/health";
import { PhoneAccessSection } from "./ai-access";
import { outlineButton } from "@/components/form-styles";
import { Page, PageHeader } from "@/components/ui/page";
import { Group, Row } from "./rows";
import { ConnectionsSection } from "./ai-access";
import { SETTINGS_SECTIONS } from "@/components/form-styles";

export const metadata = { title: "Settings" };


type SearchParams = { chatgpt?: string } & Partial<Record<PlanSource, string>>;

export default async function SettingsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const [context, query, jar, status, keys, claude, antigravity] = await Promise.all([
    requireWorkspace(), searchParams, cookies(), chatgptStatus(), serviceKeyStatus(), claudeAccount(), antigravityAccount(),
  ]);
  const { workspace, settings } = context;
  const updateChecks = jar.get(UPDATE_CHECKS_COOKIE)?.value === "1";
  const plans: Record<PlanSource, PlanAccount> = {
    claude: { ...claude, detail: claude.plan },
    antigravity: { installed: antigravity.installed, signedIn: antigravity.signedIn, email: antigravity.email, problem: antigravity.problem, detail: null },
  };
  const connections = {
    openai: status.signedIn || Boolean(keys.openai_api_key.source),
    claude: claude.signedIn,
    antigravity: antigravity.signedIn ? antigravity.models : null,
    openrouter: Boolean(keys.openrouter_api_key.source),
  };
  return <Page>
    <PageHeader path="/settings" />
    <div className="grid gap-x-14 gap-y-6 lg:grid-cols-[9rem_minmax(0,46rem)]">
      <nav aria-label="Settings sections" className="min-w-0 max-lg:-mx-5 max-lg:overflow-x-auto max-lg:px-5 lg:sticky lg:top-[calc(var(--sheet-top)+1.5rem)] lg:self-start">
        <ul className="flex gap-1 max-lg:w-max lg:-ml-2.5 lg:flex-col">{SETTINGS_SECTIONS.map(([id, label]) => <li key={id}><a href={`#${id}`} className="flex min-h-9 items-center rounded-lg px-2.5 text-sm text-muted-foreground hover:bg-muted hover:text-foreground lg:min-h-8">{label}</a></li>)}</ul>
      </nav>
      <div className="min-w-0 space-y-12">
        <SetupSecrets />
        <SettingsAutosave>
          <GeneralSettings updateChecks={updateChecks} settings={settings} currency={workspace.display_currency} timeZones={[...new Set(["UTC", ...Intl.supportedValuesOf("timeZone")])]} />
          <AiAccess status={status} keys={keys} plans={plans} message={query.chatgpt} planMessages={query} />
          <AiModelSettings settings={settings} aiSource={status.source} connections={connections} />
          <VoiceSettings settings={settings} ready={Boolean(keys.openai_api_key.source)} />
          <InsightSwitches settings={settings}><InsightSettings /></InsightSwitches>
        </SettingsAutosave>
        <ConnectionsSection />
        <Suspense fallback={<Group id="phone" title="Phone"><Row label="Phone and tablet" detail="Checking…" /></Group>}><PhoneAccessSection /></Suspense>
        <Group id="data" title="Data">
          <Row label="Banks and Scalable" control={<Link href="/money/accounts#connected" className={outlineButton}>Accounts</Link>} />
          <Row label="Diagnostics" detail="AI usage, jobs and logs" control={<Link href="/settings/diagnostics" className={outlineButton}>Open</Link>} />
          <ResetData />
        </Group>
      </div>
    </div>
  </Page>;
}
