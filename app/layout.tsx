import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Suspense } from "react";
import { AppShell, type ShellData } from "@/components/app-shell";
import { SyncOnOpen } from "@/components/sync-on-open";
import { ServiceWorker } from "@/components/service-worker";
import { ClientErrorReporter } from "@/components/client-error-reporter";
import { PendingCallRecords } from "@/components/pending-call-records";
import { cookies } from "next/headers";
import { ThemePreference } from "@/components/theme-preference";
import { hasSupabase } from "@/lib/env";
import { requireWorkspace } from "@/lib/auth";
import { STANDALONE_KINDS } from "@/lib/ai/open-proposals";

const sans = Geist({ subsets: ["latin"], variable: "--font-geist" });
const mono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono" });
const display = Bricolage_Grotesque({ subsets: ["latin"], variable: "--font-bricolage", axes: ["opsz"] });

export const metadata: Metadata = {
  title: { default: "Moneo — Personal Finance Workspace", template: "%s — Moneo" },
  description: "Understand your money, plan decisions, and build reusable financial tools with AI.",
  applicationName: "Moneo",
  appleWebApp: { capable: true, title: "Moneo", statusBarStyle: "default" },
  icons: { icon: "/icon-192.png", apple: "/apple-touch-icon.png" },
  other: { "apple-mobile-web-app-capable": "yes" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [{ media: "(prefers-color-scheme: light)", color: "#f4f3ee" }, { media: "(prefers-color-scheme: dark)", color: "#08090a" }],
};

type Theme = "light" | "dark" | "system";

const themeStaysAtFallbackWithoutWorkspace = () => undefined;

async function WorkspaceTheme({ fallback }: { fallback: Theme }) {
  let theme = fallback;
  try { theme = (await requireWorkspace()).settings.theme; } catch { themeStaysAtFallbackWithoutWorkspace(); }
  return <ThemePreference preference={theme} />;
}

async function CallRecordSync() {
  let workspaceId: string;
  try { workspaceId = (await requireWorkspace()).workspace.id; } catch { return null; }
  return <PendingCallRecords workspaceId={workspaceId} />;
}

async function loadShellData(): Promise<ShellData> {
  try {
    const { supabase, workspace } = await requireWorkspace();
    const [accounts, recurring, reviews, jobs, attentionImports, failedJobs, openProposals] = await Promise.all([
      supabase.from("accounts").select("id, name").eq("workspace_id", workspace.id).is("archived_at", null).order("name").limit(200),
      supabase.from("agent_proposals").select("id", { count: "exact", head: true }).eq("workspace_id", workspace.id).is("run_id", null).eq("kind", "recurring_edit").in("status", ["proposed", "failed"]),
      supabase.from("organization_reviews").select("id", { count: "exact", head: true }).eq("workspace_id", workspace.id).eq("status", "pending"),
      supabase.from("background_jobs").select("id", { count: "exact", head: true }).eq("workspace_id", workspace.id).in("status", ["queued", "running"]),
      supabase.from("imports").select("id", { count: "exact", head: true }).eq("workspace_id", workspace.id).neq("status", "undone").or("and(status.eq.failed,attention_dismissed_at.is.null),and(status.eq.completed,review_rows.gt.0),and(status.eq.completed,classification_review_rows.gt.0)"),
      supabase.from("background_jobs").select("id", { count: "exact", head: true }).eq("workspace_id", workspace.id).eq("kind", "financial_review").eq("status", "failed").is("attention_dismissed_at", null),
      supabase.from("agent_proposals").select("id", { count: "exact", head: true }).eq("workspace_id", workspace.id).is("run_id", null).in("kind", STANDALONE_KINDS).in("status", ["proposed", "failed"]),
    ]);
    const attentionCount = (attentionImports.count ?? 0) + (failedJobs.count ?? 0) + (openProposals.count ?? 0);
    return {
      accounts: accounts.data ?? [],
      counts: {
        "/money/recurring": recurring.count ?? 0,
        "/money/organization": reviews.count ?? 0,
        "/ai/activity": jobs.count ?? 0,
        "/ai/activity?filter=attention": attentionCount,
      },
    };
  } catch { return null; }
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const cookieTheme = (await cookies()).get("moneo-theme")?.value;
  const theme: Theme = cookieTheme === "light" || cookieTheme === "dark" ? cookieTheme : "system";
  return (
    <html lang="en" data-theme={theme} className={`${sans.variable} ${mono.variable} ${display.variable}`} suppressHydrationWarning>
      <body className="min-h-screen bg-background font-sans text-foreground antialiased">
        {hasSupabase() ? <Suspense fallback={<ThemePreference preference={theme} />}><WorkspaceTheme fallback={theme} /></Suspense> : <ThemePreference preference={theme} />}
        {hasSupabase() && <SyncOnOpen />}
        {hasSupabase() && <ClientErrorReporter />}
        {hasSupabase() && <Suspense fallback={null}><CallRecordSync /></Suspense>}
        <ServiceWorker />
        <AppShell shell={hasSupabase() ? loadShellData() : Promise.resolve(null)}>{children}</AppShell>
      </body>
    </html>
  );
}
