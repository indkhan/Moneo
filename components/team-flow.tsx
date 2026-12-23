import { Check, X } from "lucide-react";
import { AGENTS, WAVES, type AgentId } from "@/lib/ai/agent-team";
import { cn } from "@/lib/utils";

const LABEL: Record<string, string> = { running: "Working", done: "Done", failed: "Failed", skipped: "Not needed", canceled: "Stopped", pending: "Waiting" };
const SHORT: Record<AgentId, string> = { lead: "Plan", categorizer: "Sort payments", recurring: "Find bills", anomaly: "Spot odd charges", budget: "Suggest limits", forecaster: "Look ahead", writer: "Write it up" };

function Step({ name, title, status }: { name: string; title: string; status?: string }) {
  return <li data-status={status ?? "idle"} title={title} className={cn("flex min-h-9 items-center gap-2 whitespace-nowrap rounded-lg bg-muted px-3 text-[13px] transition-opacity duration-500",
    status === "running" && "bg-lime text-[#14161a]", status === "pending" && "text-muted-foreground", (status === "skipped" || status === "canceled") && "text-muted-foreground opacity-50 line-through")}>
    {status === "done" && <Check className="size-3.5 text-success" aria-hidden="true" />}{status === "failed" && <X className="size-3.5 text-danger" aria-hidden="true" />}
    {status === "running" && <span className="size-1.5 rounded-full bg-current motion-safe:animate-pulse" aria-hidden="true" />}{name}{status && <span className="sr-only">: {LABEL[status] ?? status}</span>}</li>;
}

export function TeamFlow({ statuses, finished, open = 0 }: { statuses?: Partial<Record<AgentId, string>>; finished?: boolean; open?: number }) {
  const of = (agent: AgentId) => statuses ? statuses[agent] ?? "pending" : undefined;
  const first = WAVES[0] ?? [], planned = !statuses ? undefined : finished || first.some(agent => of(agent) !== "pending") ? "done" : of("lead") === "failed" ? "failed" : "running";
  const decided = statuses ? !finished ? "pending" : open ? "running" : "done" : undefined;
  const columns = [[{ agent: "lead" as AgentId, status: planned }], ...WAVES.map(wave => wave.map(agent => ({ agent, status: of(agent) })))];
  return <section aria-label="How a check works" className="-mx-5 overflow-x-auto px-5 pb-1 sm:mx-0 sm:px-0"><ol className="flex w-max items-center">
    {columns.map((column, index) => <li key={index} className="flex items-center">{index > 0 && <span aria-hidden="true" className="h-px w-5 bg-input lg:w-7" />}
      <ul className="grid gap-1.5">{column.map(({ agent, status }) => <Step key={agent} name={SHORT[agent]} title={`${AGENTS[agent].name}: ${AGENTS[agent].role}`} status={status} />)}</ul></li>)}
    <li className="flex items-center"><span aria-hidden="true" className="h-px w-5 bg-input lg:w-7" /><ul><Step name="You decide" title="Anything unsure waits in your Inbox" status={decided} /></ul></li>
  </ol></section>;
}
