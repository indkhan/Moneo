import Link from "next/link";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { primaryButton } from "@/components/form-styles";
import { MessagePage } from "@/components/ui/message-page";
import { requireWorkspace } from "@/lib/auth";
import { isDesktopRuntime } from "@/lib/env";

const signInFailureShowsTheSetupHelpBelow = () => undefined;

export default async function Login() {
  await connection();
  let recovered = false;
  try { await requireWorkspace(); recovered = true; } catch { signInFailureShowsTheSetupHelpBelow(); }
  if (recovered) redirect("/");
  return <MessagePage title="Moneo couldn’t open your data" actions={<Link href="/" className={primaryButton}>Try again</Link>}>
    {isDesktopRuntime() ? "Quit Moneo from the system tray or menu bar and open it again." : <>In the Moneo folder, run <code className="rounded bg-muted px-1.5 py-0.5 font-code text-sm text-foreground">npm run setup</code> and restart.</>}
  </MessagePage>;
}
