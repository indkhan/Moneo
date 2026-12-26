import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireWorkspace } from "@/lib/auth";
import { sortWithNewAi } from "@/lib/organize/pass";
import { chatgptStatus, setAiSource, signOut, startSignIn, type AiSource } from "@/lib/ai/chatgpt";
import { availableClaudeAccount, cancelClaudeSignIn, claudeAccount, claudeSignInState, ClaudeError, forgetClaudeAccount, setClaudeConnected, startClaudeSignIn, submitClaudeCode } from "@/lib/ai/claude";
import { appPort, appUrl } from "@/lib/env";
import { connectOnComputer, fromRemoteDevice } from "@/lib/remote-device";
import { control, ghostButton, outlineButton, primaryButton } from "@/components/ui/page";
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
  if (source === "chatgpt" || source === "claude" || source === "api_key") { await setAiSource(source satisfies AiSource); await sortWithNewAi(workspace.id); }
  revalidatePath("/settings");
}
const claudeBack = (message: string) => redirect(`/settings?claude=${encodeURIComponent(message)}#ai-access`);
async function signInWithClaude() {
  "use server";
  await requireWorkspace();
  if (fromRemoteDevice(await headers())) claudeBack(connectOnComputer("Claude sign-in"));
  if ((await availableClaudeAccount()).signedIn) claudeBack(await claudeSignedInMessage());
  const started = await startClaudeSignIn().catch(error => ({ error: error instanceof ClaudeError ? error.message : "Claude sign-in could not start. Try again." }));
  if (started.error) claudeBack(started.error);
  revalidatePath("/settings");
}
async function finishClaudeSignIn(form: FormData) {
  "use server";
  await requireWorkspace();
  try { submitClaudeCode(String(form.get("code") ?? "")); }
  catch (error) { claudeBack(error instanceof ClaudeError ? error.message : "Claude sign-in failed. Try again."); }
  for (let waited = 0; waited < 20_000 && claudeSignInState().running; waited += 250) await new Promise(resolve => setTimeout(resolve, 250));
  claudeBack(await claudeSignedInMessage());
}
async function checkClaude() {
  "use server";
  await requireWorkspace();
  forgetClaudeAccount();
  claudeBack(await claudeSignedInMessage());
}
async function claudeSignedInMessage() {
  const failed = claudeSignInState().error;
  const account = await availableClaudeAccount();
  if (!account.signedIn) return failed ?? account.problem ?? "Claude sign-in isn't finished yet. Finish it in the browser, or paste the code it shows.";
  cancelClaudeSignIn();
  await setClaudeConnected(true);
  await setAiSource("claude");
  await sortWithNewAi((await requireWorkspace()).workspace.id);
  return "connected";
}
async function cancelClaude() {
  "use server";
  await requireWorkspace();
  cancelClaudeSignIn();
  revalidatePath("/settings");
}
async function stopUsingClaude() {
  "use server";
  await requireWorkspace();
  await setClaudeConnected(false);
  const status = await chatgptStatus();
  if (status.source === "claude") await setAiSource(status.signedIn ? "chatgpt" : "api_key");
  revalidatePath("/settings");
}
function KeyRow({ name, label, detail, status, badge, action, children }: { name: string; label: string; detail: string; status: ServiceKeyStatus; badge: React.ReactNode; action?: React.ReactNode; children: React.ReactNode }) {
  return <details className="group py-2.5" id={name}><summary className="flex min-h-10 cursor-pointer list-none flex-wrap items-center justify-between gap-3 [&::-webkit-details-marker]:hidden">
    <span><span className="flex items-center gap-2 text-sm">{label}{badge}</span><span className="block text-[13px] text-muted-foreground">{status.source ? `Ends in ${status.hint}${status.source === "env" ? ", from .env" : ""}` : detail}</span></span>
    <span className="flex items-center gap-2">{action}<span className={outlineButton}>{status.source ? "Change" : "Add"}</span></span></summary>{children}</details>;
}
export function AiAccess({ status, keys, claude, message, claudeMessage }: {
  status: Awaited<ReturnType<typeof chatgptStatus>>;
  keys: Awaited<ReturnType<typeof serviceKeyStatus>>;
  claude: Awaited<ReturnType<typeof claudeAccount>>;
  message?: string;
  claudeMessage?: string;
}) {
  const signingIn = claudeSignInState();
  const hasKey = Boolean(keys.openai_api_key.source), hasOpenRouter = Boolean(keys.openrouter_api_key.source);
  const active: AiSource | null = status.source === "claude" ? (claude.signedIn ? "claude" : null)
    : status.signedIn && (status.source === "chatgpt" || !hasKey) ? "chatgpt" : hasKey ? "api_key" : null;
  const inUse = <span className="rounded-full bg-lime px-2 py-px text-xs font-medium text-[#14161a]">In use</span>;
  const use = (source: AiSource, label: string) => active !== source && <form action={chooseSource}><input type="hidden" name="source" value={source} /><button aria-label={label} className={primaryButton}>Use</button></form>;
  const signedInAs = (email?: string | null, extra?: string | null) => [email ?? "Signed in", extra].filter(Boolean).join(" · ");
  return <Group id="ai-access" title="AI">
    {(message || claudeMessage) && <p role="status" className="py-3 text-sm">{message === "connected" || claudeMessage === "connected" ? "Signed in" : message ?? claudeMessage}</p>}
    {status.source === "claude" && !claude.signedIn && <p role="note" className="py-3 text-sm text-warning">Claude is signed out, so AI is off. Sign in again or pick another.</p>}
    <Row label={<span className="flex items-center gap-2">ChatGPT plan{active === "chatgpt" && inUse}</span>} detail={status.signedIn ? signedInAs(status.email) : "Go, Plus or Pro"}
      control={status.signedIn ? <><form action={signOutOfChatGPT}><button aria-label="Sign out of ChatGPT" className={ghostButton}>Sign out</button></form>{use("chatgpt", "Use ChatGPT plan")}</> : <form action={signInWithChatGPT}><button aria-label="Sign in with ChatGPT" className={outlineButton}>Sign in</button></form>} />
    <Row label={<span className="flex items-center gap-2">Claude plan{active === "claude" && inUse}</span>} detail={claude.signedIn ? signedInAs(claude.email, claude.plan) : claude.installed ? "Pro, Max, Team or Enterprise" : claude.problem}
      control={signingIn.running ? <form action={cancelClaude}><button className={ghostButton}>Cancel</button></form> : claude.signedIn ? <><form action={stopUsingClaude}><button aria-label="Disconnect Claude" className={ghostButton}>Disconnect</button></form>{use("claude", "Use Claude plan")}</>
        : claude.installed && <form action={signInWithClaude}><button aria-label="Sign in with Claude" className={outlineButton}>Sign in</button></form>}>
      {signingIn.running && <div className="my-2 flex flex-wrap items-center gap-2">
        <form action={finishClaudeSignIn} className="flex min-w-60 flex-1 gap-2"><input name="code" required autoComplete="off" spellCheck={false} aria-label="Code from the Claude sign-in page" placeholder="Paste the code from the browser" className={`${control} flex-1`} /><button className={outlineButton}>Continue</button></form>
        <form action={checkClaude}><button className={primaryButton}>I&apos;ve signed in</button></form>
        {signingIn.url && <a href={signingIn.url} target="_blank" rel="noreferrer" className={ghostButton}>Open again</a>}</div>}
      {signingIn.error && !signingIn.running && <p role="alert" className="mt-1 text-sm text-danger">{signingIn.error}</p>}
    </Row>
    <KeyRow name="openai-key" label="OpenAI key" detail="Also runs voice" status={keys.openai_api_key} badge={active === "api_key" && inUse} action={hasKey && (status.signedIn || claude.signedIn) && use("api_key", "Use API key")}><AiKeyForm name="openai_api_key" label="OpenAI API key" placeholder="sk-…" status={keys.openai_api_key} link="https://platform.openai.com/api-keys" /></KeyRow>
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
