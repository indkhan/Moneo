import { ArrowLeftRight, Check, ChevronRight, CircleAlert, FileText, Landmark, LoaderCircle, Repeat2, Shapes, Undo2, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { AutoRefresh } from "@/components/auto-refresh";
import { outlineButton, primaryButton } from "@/components/form-styles";
import { Questions } from "@/components/questions";
import { Figure, Figures } from "@/components/ui/figure";
import { Empty, listRow, Page, PageHeader, quietAction, Section } from "@/components/ui/page";
import { loadArrival } from "@/lib/attention";
import { requireWorkspace } from "@/lib/auth";
import { displayFormat } from "@/lib/display-format";
import { loadQuestions } from "@/lib/questions";
import { BankAgain } from "./bank-again";

export const metadata = { title: "What came in" };

const paramsSchema = z.object({ from: z.enum(["bank", "file"]), id: z.uuid() });
const MOST_QUESTIONS = 5;
const plural = (count: number, one: string) => `${count.toLocaleString("en")} ${one}${count === 1 ? "" : "s"}`;

function Found({ icon: Icon, label, detail, value, href }: { icon: LucideIcon; label: string; detail?: string; value?: string; href: string }) {
  return <li><Link href={href} className={listRow}>
    <span className="grid size-8 shrink-0 place-items-center rounded-[9px] bg-muted text-muted-foreground"><Icon className="size-4" aria-hidden="true" /></span>
    <span className="min-w-0 flex-1"><span className="block truncate font-medium">{label}</span>{detail && <span className="block truncate text-[13px] text-muted-foreground">{detail}</span>}</span>
    {value && <span className="shrink-0">{value}</span>}<ChevronRight className="size-4 shrink-0 text-subtle" aria-hidden="true" /></Link></li>;
}

export default async function ArrivalPage({ params }: { params: Promise<{ from: string; id: string }> }) {
  const parsed = paramsSchema.safeParse(await params);
  if (!parsed.success) notFound();
  let context: Awaited<ReturnType<typeof requireWorkspace>>;
  try { context = await requireWorkspace(); } catch { redirect("/setup"); }
  const { from, id } = parsed.data, { locale, timezone } = context.workspace, arrival = await loadArrival(context, from, id);
  if (!arrival) notFound();
  const { accounts, connection, counts, waiting, working } = arrival, { money, month, monthYear } = displayFormat(locale, timezone);
  const questions = working ? [] : await loadQuestions(context, { accounts: arrival.accountIds, ...(connection ? { connectionId: connection.id } : {}) });
  const totals = new Map<string, bigint>();
  for (const account of accounts) if (account.balance !== null) totals.set(account.currency, (totals.get(account.currency) ?? 0n) + BigInt(account.balance));
  const failed = waiting.filter(account => account.state === "failed"), asks = waiting.some(account => account.state === "asks"), stopped = connection?.signedOut || failed.length > 0 || !!arrival.failed, ready = !working && !stopped && !asks;
  const onlyAccount = accounts.length === 1 ? `&account=${accounts[0]?.id}` : "", left = counts.to_sort - counts.sorted;

  return <Page>
    <PageHeader path="/money/accounts" title={arrival.name} back={from === "bank" ? { label: "Accounts", href: "/money/accounts" } : { label: "Import", href: "/import" }} actions={<>{from === "file" && !working && <Link href={`/import/${id}/review`} className={arrival.toCheck ? primaryButton : outlineButton}>{arrival.toCheck ? `Check ${plural(arrival.toCheck, "row")}` : "Rows"}</Link>}{ready && <Link href="/" className={primaryButton}>Done</Link>}</>} />
    {working && <AutoRefresh everyMs={1500} />}
    <div className="max-w-[860px] space-y-10">
      <div className="space-y-7">
        <p role="status" className="flex items-center gap-2.5 text-[15px] font-medium">
          {working ? <><LoaderCircle className="size-5 animate-spin text-muted-foreground" aria-hidden="true" />{working === "reading" ? "Reading your payments…" : "Sorting your payments…"}</>
            : ready ? <><span className="grid size-6 place-items-center rounded-full bg-lime text-[#14161a]"><Check className="size-3.5" strokeWidth={3} aria-hidden="true" /></span>Ready</>
            : stopped ? <><CircleAlert className="size-5 text-warning" aria-hidden="true" />{connection?.signedOut ? "Signed out" : arrival.failed ?? `${failed.map(account => account.name).join(", ")} did not answer`}</> : "One question first"}
          {!working && connection && (connection.signedOut || failed.length > 0) && <BankAgain connection={connection} />}
        </p>
        {accounts.length > 0 && <Figures>
          {[...totals].map(([currency, minor], index) => <Figure key={currency} label={index ? currency : accounts.length === 1 ? "Balance" : "Together"} value={money(minor, currency)} highlight={!index} />)}
          {counts.month && counts.flow.filter(flow => flow.earned !== "0" || flow.spent !== "0").slice(0, 1).map(flow => <FlowFigures key={flow.currency} earned={money(flow.earned, flow.currency)} spent={money(flow.spent, flow.currency)} month={month(counts.month ?? "")} />)}
        </Figures>}
      </div>
      <Questions questions={questions} locale={locale} most={MOST_QUESTIONS} />
      {accounts.length > 0 && <Section title="What came in"><ul>
        {accounts.map(account => <Found key={account.id} icon={Landmark} label={account.name} detail={`${plural(account.payments, "payment")}${account.since ? ` since ${monthYear(account.since)}` : ""}`} value={account.balance === null ? undefined : money(account.balance, account.currency)} href={`/money/transactions?account=${account.id}`} />)}
        {counts.moves.map(move => <Found key={`${move.one}${move.other}${move.currency}`} icon={ArrowLeftRight} label={move.names.join(" ↔ ")} detail={plural(move.count, "transfer")} value={money(move.minor, move.currency)} href={`/money/transactions?kind=transfer&account=${move.one}`} />)}
        {counts.moved_elsewhere > 0 && <Found icon={ArrowLeftRight} label="Your accounts elsewhere" detail={plural(counts.moved_elsewhere, "transfer")} href={`/money/transactions?kind=transfer${onlyAccount}`} />}
        {counts.in_both > 0 && <Found icon={FileText} label={from === "bank" ? "Already here from your file" : "Already here from your bank"} detail={`${plural(counts.in_both, "payment")}, kept once`} href={`/money/transactions?${onlyAccount.slice(1)}`} />}
        {counts.back.map(back => <Found key={back.currency} icon={Undo2} label="Came back" detail={plural(back.count, "payment")} value={money(back.minor, back.currency)} href={`/money/transactions?kind=refund${onlyAccount}`} />)}
        {counts.regular > 0 && <Found icon={Repeat2} label="Regular payments" detail={plural(counts.regular, "schedule")} href="/money/recurring" />}
        {counts.to_sort > 0 && <Found icon={Shapes} label="Categorized" detail={left ? `${left} left` : undefined} value={`${counts.sorted} of ${counts.to_sort}`} href={left ? `/money/transactions?category=none${onlyAccount}` : `/money/transactions?group=category${onlyAccount}`} />}
      </ul>{!working && !arrival.ai && left > 0 && <Link href="/settings#ai-access" className={`${quietAction} mt-1 -ml-2`}>Let AI sort the rest<ChevronRight className="size-3.5" aria-hidden="true" /></Link>}</Section>}
      {!working && !accounts.length && !questions.length && !stopped && <Empty>Nothing came in.</Empty>}
    </div>
  </Page>;
}

function FlowFigures({ earned, spent, month }: { earned: string; spent: string; month: string }) {
  return <><Figure label={`Earned in ${month}`} value={earned} /><Figure label={`Spent in ${month}`} value={spent} /></>;
}
