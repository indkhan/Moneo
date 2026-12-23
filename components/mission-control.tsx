"use client";

import { useRef, useState, useTransition, type ReactNode } from "react";
import { usePolling } from "@/lib/use-polling";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronRight, LoaderCircle, Play, Square } from "lucide-react";
import { ghostButton, outlineButton, primaryButton } from "@/components/form-styles";
import { Empty, PageHeader, quietAction, Section } from "@/components/ui/page";
import { displayFormat } from "@/lib/display-format";
import { AGENT_IDS, AGENTS, type AgentId, type ProposalKind } from "@/lib/ai/agent-team";
import type { AgentProposalView, AgentRunView, AgentTaskView } from "@/lib/ai/agent-state";
import { formatMoney } from "@/lib/finance/format";
import { decideAgentProposals, undoAutoOrganization } from "@/lib/ai/agent-actions";
import { AskAbout } from "./ask-about";
import { TeamFlow } from "./team-flow";

const ACTIVE = new Set(["queued", "running"]);
const BULK_LIMIT = 100;
const GROUP_PREVIEW = 5;
const KIND_LABELS: Record<ProposalKind, string> = { budget: "Limits", recurring: "Bills", finding: "Odd charges", categorize: "Sorted" };
const RESULT: Partial<Record<string, string>> = { applying: "Saving", accepted: "Accepted", rejected: "Dismissed", failed: "Failed" };
const TRIGGER: Record<string, string> = { import: "Import", sync: "Bank sync", backlog: "Unsorted payments" };
const RUN: Record<string, string> = { queued: "Waiting", running: "Working", completed: "Done", failed: "Failed", canceled: "Stopped" };

function duration(task: AgentTaskView) {
  if (!task.started_at) return "";
  const ms = (task.finished_at ? Date.parse(task.finished_at) : Date.now()) - Date.parse(task.started_at);
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
}

function AgentLog({ task, wrote }: { task: AgentTaskView; wrote?: string | null }) {
  const events = task.events.filter(event => event.type !== "step" || event.text !== "Done");
  return <details className="group border-t border-border first:border-0"><summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 text-sm [&::-webkit-details-marker]:hidden">
    <span className="w-40 shrink-0 font-medium">{AGENTS[task.agent].name}</span><span className="min-w-0 flex-1 truncate text-muted-foreground">{task.summary ?? task.step}</span>
    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{task.status === "done" ? duration(task) : ""}</span><ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden="true" /></summary>
    <div className="pb-4 text-[13px] text-muted-foreground">{(wrote || task.summary) && <p className="max-w-[720px] whitespace-pre-line text-foreground">{wrote || task.summary}</p>}<ol className="mt-1 space-y-1">{events.map((event, index) => <li key={`${event.at}-${index}`} className="break-words">{event.text}</li>)}</ol></div>
  </details>;
}

function EvidenceView({ proposal, locale, summary }: { proposal: AgentProposalView; locale: string; summary?: ReactNode }) {
  const { facts, transactions, links } = proposal.evidence;
  return <details className="text-xs">
    <summary className={`${summary ? "" : `${quietAction} -ml-2`} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}>{summary ?? <>Why<span className="sr-only"> for {proposal.title}</span></>}</summary>
    <div className="mt-2 space-y-2 pb-2">
      {facts.length > 0 && <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">{facts.map(fact => <div key={fact.label} className="contents"><dt className="text-muted-foreground">{fact.label}</dt><dd className="min-w-0 break-words font-mono">{fact.value}</dd></div>)}</dl>}
      {transactions.length > 0 && <ul className="divide-y divide-border">{transactions.map(row => <li key={row.id}><Link href={`/money/transactions?transaction=${row.id}`} className="flex flex-wrap gap-x-3 py-1 hover:underline">
        <span className="shrink-0 font-mono text-muted-foreground">{row.date}</span><span className="min-w-0 flex-1 basis-40 break-words">{row.description}</span><span className="shrink-0 font-mono">{formatMoney(row.amountMinor, row.currency, locale)}</span></Link></li>)}</ul>}
      {links.length > 0 && <p className="flex flex-wrap gap-3">{links.map(link => <Link key={link.href + link.label} href={link.href} className="underline">{link.label}</Link>)}</p>}
    </div>
  </details>;
}

export function MissionControl({ initial, locale, timeZone }: { initial: AgentRunView; locale: string; timeZone: string }) {
  const [run, setRun] = useState(initial);
  const [notice, setNotice] = useState("");
  const [undoNotice, setUndoNotice] = useState("");
  const [pending, startTransition] = useTransition();
  const [lost, setLost] = useState(false);
  const [controlling, setControlling] = useState<"cancel" | "resume" | null>(null);
  const [expanded, setExpanded] = useState<ProposalKind[]>([]);
  const router = useRouter();
  const active = ACTIVE.has(run.status);

  async function refresh() {
    const response = await fetch(`/api/agents/runs/${run.id}`, { cache: "no-store" });
    if (response.ok) setRun(await response.json());
  }
  const failures = useRef(0);
  usePolling(async signal => {
    try {
      const response = await fetch(`/api/agents/runs/${initial.id}`, { cache: "no-store", signal });
      if (!response.ok) throw new Error();
      const next = await response.json();
      if (!signal.aborted) { setRun(next); failures.current = 0; setLost(false); }
    } catch { failures.current += 1; if (failures.current >= 3 && !signal.aborted) setLost(true); }
  }, 1200, active);

  async function control(action: "cancel" | "resume") {
    if (controlling) return;
    setNotice(""); setControlling(action);
    try {
      const response = await fetch(`/api/agents/runs/${run.id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) setNotice(body.error ?? "That did not work. Try again.");
      await refresh();
    } catch { setNotice("Could not reach Moneo. Check your connection and try again."); }
    finally { setControlling(null); }
  }

  function undoDecision(id: string) {
    setUndoNotice("");
    startTransition(async () => {
      try {
        const { undone, skipped } = await undoAutoOrganization(id);
        setUndoNotice(`${undone} ${undone === 1 ? "row" : "rows"} restored${skipped ? `; ${skipped} changed since and kept` : ""}.`);
        router.refresh();
      } catch (cause) { setUndoNotice(cause instanceof Error ? cause.message : "Could not undo"); }
    });
  }

  function decide(ids: string[], decision: "accept" | "reject") {
    if (!ids.length) return;
    setNotice("");
    startTransition(async () => {
      try {
        const outcomes = await decideAgentProposals(ids, decision);
        const failed = outcomes.filter(outcome => outcome.status === "failed");
        setNotice(failed.length ? `${failed.length} could not be applied: ${failed[0].error}` : `${outcomes.filter(outcome => outcome.status !== "unchanged").length} ${decision === "accept" ? "accepted" : "dismissed"}`);
        await refresh();
        router.refresh();
      } catch (cause) { setNotice(cause instanceof Error ? cause.message : "Could not save decisions"); }
    });
  }

  const byAgent = new Map(run.tasks.map(task => [task.agent, task]));
  const decided = run.proposals.filter(item => item.result?.auto), manual = run.proposals.filter(item => !item.result?.auto);
  const open = manual.filter(item => item.status === "proposed" || item.status === "failed");
  const kinds = (Object.keys(KIND_LABELS) as ProposalKind[]).filter(kind => manual.some(item => item.kind === kind));
  const limits = open.filter(item => item.kind === "budget"), elsewhere = open.length - limits.length;
  const finishedTasks = run.tasks.filter(task => ["done", "failed", "skipped", "canceled"].includes(task.status)).length;
  const { dateTime } = displayFormat(locale, timeZone);
  const calls = run.model_calls ? `${run.model_calls} AI ${run.model_calls === 1 ? "call" : "calls"}` : "";
  const undoOf = (item: AgentProposalView) => <button type="button" disabled={pending} onClick={() => undoDecision(item.id)} className={quietAction}>Undo</button>;

  return <>
    <PageHeader path="/ai/agents" back={{ label: "Agents", href: "/ai/agents" }} title={dateTime(run.created_at)} meta={<span className={run.status === "failed" ? "text-danger" : ""}>{[RUN[run.status], TRIGGER[run.trigger] ?? "Started by you", calls].filter(Boolean).join(" · ")}</span>}
      actions={<>{active && <button type="button" disabled={!!controlling} onClick={() => void control("cancel")} className={outlineButton}><Square className="size-3.5" aria-hidden="true" />{controlling === "cancel" ? "Stopping…" : "Stop"}</button>}
        {(run.status === "canceled" || run.status === "failed") && <button type="button" disabled={!!controlling} onClick={() => void control("resume")} className={primaryButton}><Play className="size-3.5" aria-hidden="true" />{controlling === "resume" ? "Resuming…" : "Resume"}</button>}
        {elsewhere > 0 && !active && <Link href="/inbox" className={primaryButton}>{elsewhere} in Inbox</Link>}</>} />
    <p role="status" className="sr-only">Run {run.status}. {finishedTasks} of {run.tasks.length} agents finished. {open.length} open {open.length === 1 ? "decision" : "decisions"}.</p>
    <div className="space-y-10">
      {lost && active && <p role="alert" className="text-sm text-warning">Lost contact. Still trying…</p>}
      {run.error && <p role="alert" className="text-sm text-danger">{run.error}</p>}
      {run.tasks.length ? <TeamFlow statuses={Object.fromEntries(run.tasks.map(task => [task.agent, task.status]))} finished={run.status === "completed"} open={open.length} /> : active && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><LoaderCircle className="size-4 animate-spin" aria-hidden="true" />Planning…</p>}
      {notice && <p role="status" className="text-sm">{notice}</p>}
      {kinds.map(kind => {
        const items = manual.filter(item => item.kind === kind).sort((a, b) => Number(b.status === "proposed") - Number(a.status === "proposed")), shown = expanded.includes(kind) ? items : items.slice(0, GROUP_PREVIEW);
        const ready = kind === "budget" && !active ? limits.slice(0, BULK_LIMIT).map(item => item.id) : [];
        return <Section key={kind} title={KIND_LABELS[kind]} action={ready.length > 1 && <span className="flex"><button type="button" disabled={pending} onClick={() => decide(ready, "reject")} className={quietAction}>Dismiss all</button><button type="button" disabled={pending} onClick={() => decide(ready, "accept")} className={`${quietAction} font-medium text-foreground`}>Accept all {ready.length}</button></span>}>
          <ul className="divide-y divide-border">{shown.map(item => <li key={item.id} className={`py-3 ${item.status === "rejected" ? "opacity-55" : ""}`}>
            <div className="flex items-start gap-3"><div className="min-w-0 flex-1"><p className="text-sm font-medium">{item.title}</p><p className="mt-0.5 text-[13px] text-muted-foreground text-pretty">{item.detail}</p>
              {item.notes.map(note => <p key={note} className="mt-0.5 text-[13px] text-warning">{note}</p>)}{item.result?.error && item.status === "failed" && <p className="mt-0.5 text-[13px] text-danger">{item.result.error}</p>}</div>
              {kind === "budget" && !active && (item.status === "proposed" || item.status === "failed") ? <div className="flex shrink-0 gap-1.5">
                <button type="button" disabled={pending} onClick={() => decide([item.id], "reject")} aria-label={`Dismiss ${item.title}`} className={ghostButton}>Dismiss</button>
                <button type="button" disabled={pending} onClick={() => decide([item.id], "accept")} aria-label={`Accept ${item.title}`} className={outlineButton}>Accept</button></div>
                : <span className="shrink-0 text-xs text-muted-foreground">{item.status === "proposed" || item.result?.movedToHome ? "In Inbox" : RESULT[item.status] ?? item.status}</span>}</div>
            <div className="flex flex-wrap items-start gap-1"><EvidenceView proposal={item} locale={locale} />
              {item.status === "accepted" && item.result?.href && <Link href={item.result.href} title={item.result.undo} className={quietAction}>Open</Link>}
              <AskAbout label="Ask" question={`The ${AGENTS[item.agent as AgentId]?.name ?? "agent"} proposed “${item.title}”. Check the underlying transactions and tell me whether I should accept it.`} about={{ kind: "agent_proposal", id: item.id, label: item.title.slice(0, 80) }} className={quietAction} /></div>
          </li>)}</ul>
          {shown.length < items.length && <button type="button" onClick={() => setExpanded(current => [...current, kind])} className={quietAction}>Show all {items.length}</button>}
        </Section>;
      })}
      {decided.length > 0 && <Section title="Sorted for you"><ul className="divide-y divide-border">{decided.map(item => <li key={item.id} className="relative"><EvidenceView proposal={item} locale={locale} summary={<span className="block truncate py-3 pr-32 text-sm font-medium" title={item.detail}>{item.title}</span>} />
        {item.result?.href && <span className="absolute right-0 top-1.5 flex"><Link href={item.result.href} className={quietAction}>Open</Link>{undoOf(item)}</span>}</li>)}</ul>
        {undoNotice && <p role="status" className="mt-2 text-sm">{undoNotice}</p>}</Section>}
      {!run.proposals.length && !active && <Empty>Nothing new</Empty>}
      {run.tasks.length > 0 && <Section title="What each agent did">{AGENT_IDS.map(agent => byAgent.get(agent)).filter((task): task is AgentTaskView => !!task).map(task => <AgentLog key={task.agent} task={task} wrote={task.agent === "writer" ? run.briefing : null} />)}</Section>}
    </div>
  </>;
}
