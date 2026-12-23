import { Check } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { DismissAttention } from "@/app/ai/activity/dismiss-button";
import { PaybackReview } from "@/app/money/shared-expenses/payback-review";
import { loadPaybackRates } from "@/app/money/shared-expenses/payback-rates";
import { dedupePaybackReviews } from "@/app/money/shared-expenses/share-view";
import { outlineButton } from "@/components/form-styles";
import { PageSections } from "@/components/customize/page-sections";
import { Questions } from "@/components/questions";
import { RecurringDetection } from "@/components/recurring-detection";
import { Page, PageHeader, Section } from "@/components/ui/page";
import { loadReview, loadWaitingCards } from "@/lib/ai/inbox-cards";
import { loadAttention } from "@/lib/attention";
import { requireWorkspace } from "@/lib/auth";
import { listLoanRepayments, listPersonLines, listSharedExpensePeople, listSharedPaybackAllocations, listSharedPaybackReviews } from "@/lib/finance/shared-expenses";
import { loadQuestions } from "@/lib/questions";
import { loadUncategorizedGroups } from "./actions";
import { Categorize } from "./categorize";
import { Findings } from "./findings";
import { Proposals } from "./proposals";

export const metadata = { title: "Inbox" };

type Context = Awaited<ReturnType<typeof requireWorkspace>>;
const failed = () => "failed" as const;
const NOTHING_LEFT: Awaited<ReturnType<typeof loadUncategorizedGroups>> = { groups: [], total: 0, categories: [] };

export default async function InboxPage() {
  let context: Context;
  try { context = await requireWorkspace(); } catch { redirect("/setup"); }
  return <Page>
    <PageHeader path="/inbox" />
    <Inbox context={context} />
    <Suspense fallback={null}><RecurringDetection supabase={context.supabase} workspace={context.workspace} /></Suspense>
  </Page>;
}

async function loadPaybacks({ supabase, workspace }: Context) {
  const reviews = dedupePaybackReviews(await listSharedPaybackReviews(supabase, workspace.id, { openOnly: true }));
  if (!reviews.length) return null;
  const [people, shares, allocations] = await Promise.all([listSharedExpensePeople(supabase, workspace.id), listPersonLines(supabase, workspace.id),
    reviews.some(review => review.status === "needs_fix") ? Promise.all([listSharedPaybackAllocations(supabase, workspace.id), listLoanRepayments(supabase, workspace.id)]).then(links => links.flat()) : []]);
  const rates = await Promise.all(reviews.map(review => loadPaybackRates(supabase, workspace.id, review, shares)));
  return { reviews: reviews.map((review, index) => ({ review, rates: rates[index] ?? [] })), people, shares, allocations };
}

async function Inbox({ context }: { context: Context }) {
  const { supabase, workspace } = context, { id, locale } = workspace;
  const [review, cards, paybacks, attention, questions, prepared] = await Promise.all([
    loadReview(supabase, id), loadWaitingCards(supabase, id), loadPaybacks(context).catch(failed), loadAttention(supabase, id).catch(failed), loadQuestions(context).catch(failed),
    supabase.from("organization_reviews").select("id, selection, rule_key, merchant_name").eq("workspace_id", id).eq("status", "pending").order("created_at", { ascending: false }).limit(20),
  ]);
  const proposals = cards?.filter(card => card.kind !== "own_transfer"), groups = review?.uncategorized ? await loadUncategorizedGroups().catch(failed) : null;
  const incomplete = !review || !proposals || groups === "failed" || paybacks === "failed" || attention === "failed" || questions === "failed" || prepared.error;
  const rules = prepared.data ?? [];
  const empty = !incomplete && !groups?.groups.length && !review.findings.length && !proposals.length && !paybacks && !attention.length && !rules.length && !questions.length;
  const allClear = <div className="grid place-items-center gap-4 group-has-[[data-review]]:hidden pb-24 pt-[16vh] text-center"><span className="grid size-14 place-items-center rounded-full bg-lime"><Check className="size-6" strokeWidth={2.5} aria-hidden="true" /></span><p className="text-lg font-semibold tracking-[-0.02em]">All clear</p></div>;
  return <div className="group max-w-[860px]">
    {empty && allClear}
    {incomplete && <p role="alert" className="mb-11 text-sm text-danger">Some of this could not load. <Link href="/inbox" className="underline">Try again</Link></p>}
    <PageSections page="inbox" context={context} sections={{
      questions: questions !== "failed" && <Questions questions={questions} locale={locale} />,
      paybacks: paybacks && paybacks !== "failed" && <Section title="Paid back?"><div className="divide-y divide-border">{paybacks.reviews.map(({ review: item, rates }) => <div key={`${item.paymentId}:${item.paymentVersion}`} className="py-5 first:pt-2">
      <PaybackReview review={item} rates={rates} people={paybacks.people} shares={paybacks.shares} allocations={paybacks.allocations.filter(allocation => allocation.paymentId === item.paymentId)} locale={locale} /></div>)}</div></Section>,
      needs: attention !== "failed" && (attention.length > 0 || rules.length > 0) && <Section title="Needs you"><ul className="divide-y divide-border">
      {attention.map(item => <li key={item.key} className="flex min-h-14 items-center gap-2 py-2 text-sm"><p className="min-w-0 flex-1 truncate"><span className="font-medium">{item.title}</span>{item.detail && <span className="ml-2 text-muted-foreground">{item.detail}</span>}</p>
        <Link href={item.href} className={`${outlineButton} lg:min-h-8`}>{item.action}</Link>{item.dismissible && <DismissAttention kind={item.kind} id={item.id} />}</li>)}
      {rules.map(rule => <li key={rule.id} className="flex min-h-14 items-center gap-2 py-2 text-sm"><p className="min-w-0 flex-1 truncate"><span className="font-medium">{rule.merchant_name ?? rule.rule_key ?? "Prepared change"}</span><span className="ml-2 text-muted-foreground">{Array.isArray(rule.selection) ? rule.selection.length : 0} to relabel</span></p>
        <Link href={`/money/organization?review=${rule.id}`} className={`${outlineButton} lg:min-h-8`}>Check</Link></li>)}
    </ul></Section>,
      proposals: proposals && <Proposals proposals={proposals} locale={locale} />,
      findings: review && <Findings findings={review.findings} locale={locale} />,
      categorize: groups !== "failed" && <Categorize initial={groups ?? NOTHING_LEFT} locale={locale} />,
    }} />
  </div>;
}
