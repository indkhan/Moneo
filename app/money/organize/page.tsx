import type { SupabaseClient } from "@supabase/supabase-js";
import Link from "next/link";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireWorkspace } from "@/lib/auth";
import { SOURCES, type Source, loadAiCreated, loadDecisions, loadMemory, loadNames, loadRecentAnswers, loadRunGroups } from "@/lib/organize/surfaces";
import { RecentlyAnswered } from "./answered";
import { outlineButton } from "@/components/form-styles";
import { Drawer } from "@/components/ui/drawer";
import { Page, PageHeader } from "@/components/ui/page";
import { segment, segmentedGroup } from "@/components/segmented";
import { Decided, Runs } from "./decided";
import { Memory } from "./memory";

export const metadata = { title: "AI labels" };

const TABS = ["decided", "memory"] as const;
const count = (value: string | string[] | undefined) => { const parsed = z.coerce.number().int().min(0).max(100000).safeParse(Array.isArray(value) ? value[0] : value); return parsed.success && value !== undefined ? parsed.data : null; };
const plural = (value: number, one: string, many: string) => `${value} ${value === 1 ? one : many}`;

export default async function OrganizePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  let context: Awaited<ReturnType<typeof requireWorkspace>>;
  try { context = await requireWorkspace(); } catch { redirect("/setup"); }
  const { supabase, workspace } = context;
  const params = await searchParams;
  const tab = TABS.find(item => item === params.tab) ?? "decided";
  const source = SOURCES.find(item => item === params.source);
  const page = count(params.page) ?? 0;
  const names = await loadNames(supabase, workspace.id);
  const flash = { undone: count(params.undone), skipped: count(params.skipped), confirmed: count(params.confirmed),
    answer: count(params.undoneAnswer), saved: count(params.saved), removed: count(params.removed) };
  const message = flash.undone !== null ? `Undid ${plural(flash.undone, "label", "labels")}${flash.skipped ? `, kept ${flash.skipped} you changed since` : ""}.`
    : flash.confirmed !== null ? `Kept ${plural(flash.confirmed, "label", "labels")} as yours.`
    : flash.answer !== null ? "Undone."
    : flash.saved !== null ? "Saved." : flash.removed !== null ? "Forgotten." : null;
  const groups = tab === "decided" ? await loadRunGroups(supabase, workspace.id) : [];
  return <Page>
    <PageHeader path="/money/organize" actions={<>
      {groups.length > 0 && <Drawer trigger="Undo a run" triggerClassName={outlineButton} title="Undo a run"><Runs groups={groups} locale={workspace.locale} timezone={workspace.timezone} /></Drawer>}
      <nav aria-label="Organizer views" className={segmentedGroup}>{[["decided", "Labels"], ["memory", "Payees"]].map(([value, label]) => <Link key={value} href={`/money/organize?tab=${value}`} aria-current={tab === value ? "page" : undefined} className={`${segment(tab === value)} min-h-8`}>{label}</Link>)}</nav></>} />
    {message && <p role="status" className="mb-5 rounded-lg bg-muted px-3 py-2 text-sm">{message}</p>}
    {tab === "decided" && <DecidedTab db={supabase} workspace={workspace} names={names} source={source} page={page} />}
    {tab === "memory" && <MemoryTab db={supabase} workspace={workspace} names={names} />}
  </Page>;
}

type Tab = { db: SupabaseClient; workspace: { id: string; locale: string; timezone: string }; names: Awaited<ReturnType<typeof loadNames>> };

async function DecidedTab({ db, workspace, names, source, page }: Tab & { source?: Source; page: number }) {
  const decided = await loadDecisions(db, workspace.id, { source, page });
  return <Decided decisions={decided.decisions} total={decided.total} source={source} page={page} categories={names.categories} merchants={names.merchants} locale={workspace.locale} timezone={workspace.timezone} />;
}

async function MemoryTab({ db, workspace, names }: Tab) {
  const [entries, created, answered] = await Promise.all([loadMemory(db, workspace.id), loadAiCreated(db, workspace.id), loadRecentAnswers(db, workspace.id)]);
  return <div className="grid grid-cols-1 gap-10"><RecentlyAnswered answered={answered} />
    <Memory entries={entries} categories={names.categoryList} merchants={names.merchantList} aiCategories={created.categories} aiMerchants={created.merchants} /></div>;
}
