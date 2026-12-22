import type { Metadata, Viewport } from "next";
import { Hanken_Grotesk } from "next/font/google";
import "./globals.css";
import { Suspense } from "react";
import { AppShell } from "@/components/app-shell";
import { SyncOnOpen } from "@/components/sync-on-open";
import { ServiceWorker } from "@/components/service-worker";
import { ClientErrorReporter } from "@/components/client-error-reporter";
import { PendingCallRecords } from "@/components/pending-call-records";
import { cookies } from "next/headers";
import { ThemePreference } from "@/components/theme-preference";
import { hasSupabase } from "@/lib/env";
import { requireWorkspace } from "@/lib/auth";
import { loadShellBalances, loadShellData } from "@/lib/shell-data";

const sans = Hanken_Grotesk({ subsets: ["latin"], variable: "--font-hanken" });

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
  themeColor: [{ media: "(prefers-color-scheme: light)", color: "#eceef0" }, { media: "(prefers-color-scheme: dark)", color: "#0b0c0d" }],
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

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const cookieTheme = (await cookies()).get("moneo-theme")?.value;
  const theme: Theme = cookieTheme === "light" || cookieTheme === "dark" ? cookieTheme : "system";
  return (
    <html lang="en" data-theme={theme} className={sans.variable} suppressHydrationWarning>
      <body className="min-h-screen font-sans text-foreground antialiased">
        {hasSupabase() ? <Suspense fallback={<ThemePreference preference={theme} />}><WorkspaceTheme fallback={theme} /></Suspense> : <ThemePreference preference={theme} />}
        {hasSupabase() && <SyncOnOpen />}
        {hasSupabase() && <ClientErrorReporter />}
        {hasSupabase() && <Suspense fallback={null}><CallRecordSync /></Suspense>}
        <ServiceWorker />
        <AppShell shell={hasSupabase() ? loadShellData() : Promise.resolve(null)} balances={hasSupabase() ? loadShellBalances() : Promise.resolve(null)}>{children}</AppShell>
      </body>
    </html>
  );
}
