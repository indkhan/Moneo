import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireWorkspace } from "@/lib/auth";
import { sortWithNewAi } from "@/lib/organize/pass";
import { AI_SOURCES, chatgptStatus, setAiSource, signOut, startSignIn, type AiSource } from "@/lib/ai/chatgpt";
import { SignInError } from "@/lib/ai/cli-sign-in";
import { isPlanSource, PLAN_SOURCES, PLANS, type PlanAccount, type PlanSource } from "@/lib/ai/plans";
import { appPort, appUrl } from "@/lib/env";
import { connectOnComputer, fromRemoteDevice } from "@/lib/remote-device";
import { control, ghostButton, outlineButton, primaryButton } from "@/components/form-styles";
import { Group, Row } from "./rows";
import type { ServiceKeyStatus, serviceKeyStatus } from "@/lib/service-keys";
import { AiKeyForm, ConnectAgent, ConnectionRow, InsightsForm, PhoneAccessCard } from "./form";
import { displayFormat } from "@/lib/display-format";
import type { Access } from "@/lib/mcp/access";
import { resourceUrl, serverOrigin } from "@/lib/mcp/server";
import { defaultInsightPreferences, insightPreferencesSchema } from "@/lib/finance/insights";
import { phoneAccess, type PhoneAccess } from "@/lib/phone-access";
import { isDesktop } from "@/lib/desktop-bridge";

async function signInWithChatGPT() {
  "use server";
  await requireWorkspace();
  if (fromRemoteDevice(await headers())) redirect(`/settings?chatgpt=${encodeURIComponent(connectOnComputer("ChatGPT sign-in"))}#ai-access`);
  redirect(await startSignIn(appPort()));
}
async function signOutOfChatGPT() {
  "use server";
  await requireWorkspace();
  await signOut();
  revalidatePath("/settings");
}
async function chooseSource(form: FormData) {
  "use server";
  const { workspace } = await requireWorkspace();
  const source = form.get("source");
  if (AI_SOURCES.includes(source as AiSource)) { await setAiSource(source as AiSource); await sortWithNewAi(workspace.id); }
  revalidatePath("/settings");
}
const planBack = (source: PlanSource, message: string) => redirect(`/settings?${source}=${encodeURIComponent(message)}#ai-access`);
const planOf = (form: FormData) => { const source = form.get("plan"); if (!isPlanSource(source)) throw new Error("Unknown plan"); return source; };
async function signInWithPlan(form: FormData) {
  "use server";
  await requireWorkspace();
  const source = planOf(form), plan = PLANS[source];
  if (fromRemoteDevice(await headers())) planBack(source, connectOnComputer(`${plan.name} sign-in`));
  if ((await plan.available()).signedIn) planBack(source, await planSignedInMessage(source));
  const started = await plan.start().catch(error => ({ error: error instanceof SignInError ? error.message : `${plan.name} sign-in could not start. Try again.` }));
  if (started.error) planBack(source, started.error);
  revalidatePath("/settings");
}
async function finishPlanSignIn(form: FormData) {
  "use server";
  await requireWorkspace();
  const source = planOf(form), plan = PLANS[source];
  try { plan.submit(String(form.get("code") ?? "")); }
  catch (error) { planBack(source, error instanceof SignInError ? error.message : `${plan.name} sign-in failed. Try again.`); }
  for (let waited = 0; waited < 20_000 && plan.state().running; waited += 250) await new Promise(resolve => setTimeout(resolve, 250));
  planBack(source, await planSignedInMessage(source));
}
async function checkPlan(form: FormData) {
  "use server";
  await requireWorkspace();
  const source = planOf(form);
  PLANS[source].forget();
  planBack(source, await planSignedInMessage(source));
}
async function planSignedInMessage(source: PlanSource) {
  const plan = PLANS[source];
  const failed = plan.state().error;
  const account = await plan.available();
  if (!account.signedIn) return failed ?? account.problem ?? `${plan.name} sign-in isn't finished yet. Finish it in the browser, or paste the code it shows.`;
  plan.cancel();
  await plan.setConnected(true);
  await setAiSource(source);
  await sortWithNewAi((await requireWorkspace()).workspace.id);
  return "connected";
}
async function cancelPlan(form: FormData) {
  "use server";
  await requireWorkspace();
  PLANS[planOf(form)].cancel();
  revalidatePath("/settings");
}
async function disconnectPlan(form: FormData) {
  "use server";
  await requireWorkspace();
  const source = planOf(form);
  await PLANS[source].setConnected(false);
  const status = await chatgptStatus();
  if (status.source === source) await setAiSource(status.signedIn ? "chatgpt" : "api_key");
  revalidatePath("/settings");
}
function KeyRow({ name, label, detail, status, badge, action, children }: { name: string; label: string; detail: string; status: ServiceKeyStatus; badge: React.ReactNode; action?: React.ReactNode; children: React.ReactNode }) {
  return <details className="group py-2.5" id={name}><summary className="flex min-h-10 cursor-pointer list-none flex-wrap items-center justify-between gap-3 [&::-webkit-details-marker]:hidden">
    <span><span className="flex items-center gap-2 text-sm">{label}{badge}</span><span className="block text-[13px] text-muted-foreground">{status.source ? `Ends in ${status.hint}${status.source === "env" ? ", from .env" : ""}` : detail}</span></span>
    <span className="flex items-center gap-2">{action}<span className={outlineButton}>{status.source ? "Change" : "Add"}</span></span></summary>{children}</details>;
}
function PlanRow({ source, account, active, use }: { source: PlanSource; account: PlanAccount; active: boolean; use: React.ReactNode }) {
  const plan = PLANS[source], signingIn = plan.state();
  const which = <input type="hidden" name="plan" value={source} />;
  const inUse = active && <span className="rounded-full bg-lime px-2 py-px text-xs font-medium text-[#14161a]">In use</span>;
  const detail = account.signedIn ? [account.email ?? "Signed in", account.detail].filter(Boolean).join(" · ") : account.installed ? account.problem ?? plan.offer : plan.installUrl ? "Not installed" : account.problem;
  return <Row label={<span className="flex items-center gap-2">{plan.label}{inUse}</span>} detail={detail}
    control={signingIn.running ? <form action={cancelPlan}>{which}<button className={ghostButton}>Cancel</button></form>
      : account.signedIn ? <><form action={disconnectPlan}>{which}<button aria-label={`Disconnect ${plan.name}`} className={ghostButton}>Disconnect</button></form>{use}</>
      : account.installed ? <form action={signInWithPlan}>{which}<button aria-label={`Sign in with ${plan.name}`} className={outlineButton}>Sign in</button></form>
      : plan.installUrl && <a href={plan.installUrl} target="_blank" rel="noreferrer" aria-label={`Install ${plan.name}`} className={outlineButton}>Install</a>}>
    {signingIn.running && <div className="my-2 flex flex-wrap items-center gap-2">
      <form action={finishPlanSignIn} className="flex min-w-60 flex-1 gap-2">{which}<input name="code" required autoComplete="off" spellCheck={false} aria-label={`Code from the ${plan.name} sign-in page`} placeholder="Paste the code from the browser" className={`${control} flex-1`} /><button className={outlineButton}>Continue</button></form>
      <form action={checkPlan}>{which}<button className={primaryButton}>I&apos;ve signed in</button></form>
      {signingIn.url && <a href={signingIn.url} target="_blank" rel="noreferrer" className={ghostButton}>Open again</a>}</div>}
    {signingIn.error && !signingIn.running && <p role="alert" className="mt-1 text-sm text-danger">{signingIn.error}</p>}
  </Row>;
}
export function AiAccess({ status, keys, plans, message, planMessages }: {
  status: Awaited<ReturnType<typeof chatgptStatus>>;
  keys: Awaited<ReturnType<typeof serviceKeyStatus>>;
  plans: Record<PlanSource, PlanAccount>;
  message?: string;
  planMessages: Partial<Record<PlanSource, string>>;
}) {
  const hasKey = Boolean(keys.openai_api_key.source), hasOpenRouter = Boolean(keys.openrouter_api_key.source);
  const planSource = isPlanSource(status.source) ? status.source : null;
  const active: AiSource | null = planSource ? (plans[planSource].signedIn ? planSource : null)
    : status.signedIn && (status.source === "chatgpt" || !hasKey) ? "chatgpt" : hasKey ? "api_key" : null;
  const inUse = <span className="rounded-full bg-lime px-2 py-px text-xs font-medium text-[#14161a]">In use</span>;
  const use = (source: AiSource, label: string) => active !== source && <form action={chooseSource}><input type="hidden" name="source" value={source} /><button aria-label={label} className={primaryButton}>Use</button></form>;
  const shown = message ?? PLAN_SOURCES.map(source => planMessages[source]).find(Boolean);
  return <Group id="ai-access" title="AI">
    {shown && <p role="status" className="py-3 text-sm">{shown === "connected" ? "Signed in" : shown}</p>}
    {planSource && !plans[planSource].signedIn && <p role="note" className="py-3 text-sm text-warning">{PLANS[planSource].name} is signed out, so AI is off. Sign in again or pick another.</p>}
    <Row label={<span className="flex items-center gap-2">ChatGPT plan{active === "chatgpt" && inUse}</span>} detail={status.signedIn ? status.email ?? "Signed in" : "Go, Plus or Pro"}
      control={status.signedIn ? <><form action={signOutOfChatGPT}><button aria-label="Sign out of ChatGPT" className={ghostButton}>Sign out</button></form>{use("chatgpt", "Use ChatGPT plan")}</> : <form action={signInWithChatGPT}><button aria-label="Sign in with ChatGPT" className={outlineButton}>Sign in</button></form>} />
    {PLAN_SOURCES.map(source => <PlanRow key={source} source={source} account={plans[source]} active={active === source} use={use(source, `Use ${PLANS[source].label}`)} />)}
    <KeyRow name="openai-key" label="OpenAI key" detail="Also runs voice" status={keys.openai_api_key} badge={active === "api_key" && inUse} action={hasKey && (status.signedIn || PLAN_SOURCES.some(source => plans[source].signedIn)) && use("api_key", "Use API key")}><AiKeyForm name="openai_api_key" label="OpenAI API key" placeholder="sk-…" status={keys.openai_api_key} link="https://platform.openai.com/api-keys" /></KeyRow>
    <KeyRow name="openrouter-key" label="OpenRouter key" detail="Any other model" status={keys.openrouter_api_key} badge={null}><AiKeyForm name="openrouter_api_key" label="OpenRouter API key" placeholder="sk-or-…" status={keys.openrouter_api_key} link="https://openrouter.ai/keys" /></KeyRow>
    {hasOpenRouter && !hasKey && <p role="note" className="py-3 text-[13px] text-muted-foreground">Voice needs an OpenAI key.</p>}
  </Group>;
}

export async function ConnectionsSection() {
  const [{ supabase, workspace }, requestHeaders] = await Promise.all([requireWorkspace(), headers()]);
  const url = resourceUrl(serverOrigin(requestHeaders) ?? appUrl());
  const { data, error } = await supabase.from("mcp_connections").select("id, name, access, last_used_at").eq("workspace_id", workspace.id).is("revoked_at", null).order("created_at", { ascending: false });
  const { date } = displayFormat(workspace.locale, workspace.timezone);
  return <Group id="agents" title="Agents">
    <Row label="Connect your own agent" detail="Claude, Codex or anything that speaks MCP" control={<ConnectAgent url={url} />} />
    {error && <Row label={<span role="alert" className="text-danger">Your connections could not be loaded</span>} />}
    {data?.map(row => <ConnectionRow key={row.id} id={row.id} name={row.name} access={row.access as Access} used={row.last_used_at ? `Used ${date(row.last_used_at)}` : "Not used yet"} />)}
  </Group>;
}

export async function InsightSettings() {
  const { supabase, workspace } = await requireWorkspace();
  const [preferences, dismissed] = await Promise.all([
    supabase.from("insight_preferences").select("important_only,minimum_change_minor::text,currency_code,upcoming_days,max_items").eq("workspace_id", workspace.id).maybeSingle(),
    supabase.from("insight_dismissals").select("evidence_key", { count: "exact", head: true }).eq("workspace_id", workspace.id),
  ]);
  if (preferences.error || dismissed.error) return <p role="alert" className="py-3 text-sm text-danger">These could not be loaded.</p>;
  const parsed = insightPreferencesSchema.safeParse(preferences.data ?? defaultInsightPreferences(workspace.display_currency));
  if (!parsed.success) return <p role="alert" className="py-3 text-sm text-danger">These could not be read.</p>;
  return <InsightsForm preferences={parsed.data} dismissedCount={dismissed.count ?? 0} locale={workspace.locale} />;
}

export async function PhoneAccessSection() {
  const status: PhoneAccess = await phoneAccess().catch(() => ({ state: "off" }));
  return <PhoneAccessCard desktop={isDesktop()} initial={status.state === "on" || (status.state === "disconnected" && status.forwarding) ? status : { state: "off" }} />;
}
