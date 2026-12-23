import type { Metadata, Viewport } from "next";
import "./globals.css";
import { Suspense } from "react";
import { CustomizeProvider } from "@/components/customize/provider";
import { AppShell } from "@/components/app-shell";
import { SyncOnOpen } from "@/components/sync-on-open";
import { ServiceWorker } from "@/components/service-worker";
import { ClientErrorReporter } from "@/components/client-error-reporter";
import { PendingCallRecords } from "@/components/pending-call-records";
import { cookies } from "next/headers";
import { ThemePreference } from "@/components/theme-preference";
import { hasSupabase } from "@/lib/env";
import { requireWorkspace } from "@/lib/auth";
import { STOCK_STATE } from "@/lib/customize/document";
import { loadCustomization } from "@/lib/customize/store";
import { loadShellBalances, loadShellData } from "@/lib/shell-data";
import { fontVariables } from "./fonts";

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

async function WorkspaceTheme({ fallback, chosen }: { fallback: Theme; chosen?: Theme }) {
  let theme = fallback;
  try { theme = (await requireWorkspace()).settings.theme; } catch { themeStaysAtFallbackWithoutWorkspace(); }
  return <ThemePreference preference={chosen ?? theme} />;
}

async function CallRecordSync() {
  let workspaceId: string;
  try { workspaceId = (await requireWorkspace()).workspace.id; } catch { return null; }
  return <PendingCallRecords workspaceId={workspaceId} />;
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const [jar, customization] = await Promise.all([cookies(), hasSupabase() ? loadCustomization() : STOCK_STATE]);
  const cookieTheme = jar.get("moneo-theme")?.value, { appearance } = customization.document.look;
  const theme: Theme = appearance ?? (cookieTheme === "light" || cookieTheme === "dark" ? cookieTheme : "system");
  return (
    <html lang="en" data-theme={theme} className={fontVariables} suppressHydrationWarning>
      <body className="min-h-screen font-sans text-foreground antialiased">
        {hasSupabase() ? <Suspense fallback={<ThemePreference preference={theme} />}><WorkspaceTheme fallback={theme} chosen={appearance} /></Suspense> : <ThemePreference preference={theme} />}
        {hasSupabase() && <SyncOnOpen />}
        {hasSupabase() && <ClientErrorReporter />}
        {hasSupabase() && <Suspense fallback={null}><CallRecordSync /></Suspense>}
        <ServiceWorker />
        <CustomizeProvider initial={customization}><AppShell shell={hasSupabase() ? loadShellData() : Promise.resolve(null)} balances={hasSupabase() ? loadShellBalances() : Promise.resolve(null)}>{children}</AppShell></CustomizeProvider>
      </body>
    </html>
  );
}
