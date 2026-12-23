import { ArrowRight, Check, FileUp, Landmark } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { ghostButton, outlineButton } from "@/components/form-styles";
import type { FirstRun } from "@/lib/first-run";
import { StartAgentRun } from "./ai/agents/start-run";
import { SkipAiSetup } from "./skip-ai-setup";

const WAYS = [
  { href: "/money/accounts?connect=bank#connected", icon: Landmark, title: "Connect a bank", detail: "Keeps itself up to date. 10 minutes, once." },
  { href: "/import", icon: FileUp, title: "Import a statement", detail: "A CSV or Excel file from your bank." },
] as const;

function Step({ done, title, children }: { done?: boolean; title: string; children?: ReactNode }) {
  return <li className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-2 py-2 text-sm">
    <span aria-hidden={!done} className={`grid size-5 shrink-0 place-items-center rounded-full ${done ? "bg-foreground text-background" : "border border-input"}`}>{done && <Check className="size-3" aria-label="Done" />}</span>
    <span className={`min-w-0 flex-1 ${done ? "text-muted-foreground" : "font-medium"}`}>{title}</span>{children}
  </li>;
}

export function FirstSteps({ steps: { ai, money, agents } }: { steps: FirstRun }) {
  const rows = <ul className="divide-y divide-border">
    <Step done={ai !== "todo"} title={ai === "on" ? "AI is on" : ai === "skipped" ? "AI is off" : "Turn on AI to ask questions and sort payments"}>
      {ai === "todo" && <span className="flex items-center gap-1"><SkipAiSetup /><Link href="/settings#ai-access" className={outlineButton}>Turn on</Link></span>}
      {ai === "skipped" && <Link href="/settings#ai-access" className={ghostButton}>Turn on</Link>}
    </Step>
    {agents && <Step done={agents.done} title={agents.done ? "Everything is sorted" : "Sort payments, find bills and suggest limits"}>
      {agents.done ? <Link href="/ai/agents" className={ghostButton}>See</Link> : ai === "on" && <StartAgentRun label="Run" className={`${outlineButton} gap-2`} />}
    </Step>}
  </ul>;
  if (money) return <section aria-label="Get started">{rows}</section>;
  return <section aria-label="Get started" className="mx-auto max-w-3xl pt-[6vh]">
    <h2 className="display-figure max-w-[18ch] text-[clamp(2.5rem,6vw,4rem)] leading-[1.02]">All your money, <span className="highlighter whitespace-nowrap">in one place.</span></h2>
    <ul className="mt-12 grid gap-3 sm:grid-cols-2">{WAYS.map(({ href, icon: Icon, title, detail }) => <li key={href}>
      <Link href={href} className="group flex h-full min-h-44 flex-col justify-between rounded-2xl bg-muted p-5 transition-colors hover:bg-foreground hover:text-background">
        <span className="flex items-start justify-between"><Icon className="size-6" strokeWidth={1.6} aria-hidden="true" /><ArrowRight className="size-5 opacity-40 transition group-hover:translate-x-1 group-hover:opacity-100" aria-hidden="true" /></span>
        <span><span className="block text-lg font-semibold tracking-[-0.02em]">{title}</span><span className="mt-0.5 block text-sm opacity-70">{detail}</span></span></Link></li>)}</ul>
    <p className="mt-3 text-sm text-muted-foreground"><Link href="/money/accounts" className="underline-offset-4 hover:text-foreground hover:underline">Or add an account by hand</Link></p>
    <div className="mt-10">{rows}</div>
  </section>;
}
