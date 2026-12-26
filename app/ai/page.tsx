import Link from "next/link";
import { ConversationSelection } from "@/lib/ai/selected-conversation";
import { cookies } from "next/headers";
import { loadConversationHistory } from "@/lib/ai/conversation-history";
import { redirect } from "next/navigation";
import { calendarDate } from "@/lib/finance/calendar";
import { requireWorkspace } from "@/lib/auth";
import { outlineButton } from "@/components/form-styles";
import { Empty, Page, PageHeader } from "@/components/ui/page";
import { ChatWorkspace } from "@/components/chat-workspace";

export const metadata = { title: "Ask" };

export default async function AiPage({ searchParams }: { searchParams: Promise<{ conversation?: string; threadsBefore?: string; messagesBefore?: string }> }) {
  const paramsPromise = searchParams;
  const cookiesPromise = cookies();
  let context: Awaited<ReturnType<typeof requireWorkspace>>;
  try { context = await requireWorkspace(); } catch (cause) {
    if (cause instanceof Error && cause.message === "Unauthorized") redirect("/setup");
    return <Page><PageHeader path="/ai" /><Empty action={<Link className={outlineButton} href="/ai">Try again</Link>}><span role="alert">Moneo could not load.</span></Empty></Page>;
  }
  const { supabase, workspace, settings } = context;
  const [params, jar] = await Promise.all([paramsPromise, cookiesPromise]);
  const selectionKey = `moneo-conversation-${workspace.id}`;
  const requested = params.conversation ?? jar.get(selectionKey)?.value;
  let history: Awaited<ReturnType<typeof loadConversationHistory>>;
  try { history = await loadConversationHistory(supabase, workspace.id, requested, params.threadsBefore, params.messagesBefore); }
  catch (cause) { return <Page><ConversationSelection selectionKey={selectionKey} id={requested ?? "new"} /><PageHeader path="/ai" /><Empty action={<Link className={outlineButton} href="/ai?conversation=new">New chat</Link>}><span role="alert">{cause instanceof Error ? cause.message : "This chat could not be loaded."}</span></Empty></Page>; }
  const reads = settings.ai_data_scopes.map(scope => scope.replaceAll("_", " ")).join(", ");
  return <ChatWorkspace initial={history} newConversationId={crypto.randomUUID()} selectionKey={selectionKey} timezone={workspace.timezone} locale={workspace.locale}
    today={calendarDate(new Date(), workspace.timezone)} reads={reads} />;
}
