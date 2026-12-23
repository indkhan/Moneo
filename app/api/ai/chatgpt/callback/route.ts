import { NextResponse } from "next/server";
import { requireWorkspace } from "@/lib/auth";
import { ChatGPTError, finishSignIn } from "@/lib/ai/chatgpt";
import { sortWithNewAi } from "@/lib/organize/start-pass";
import { getEnv } from "@/lib/env";
import { connectionReturn } from "@/lib/desktop-bridge";

export async function GET(request: Request) {
  const back = (result: string) => connectionReturn(getEnv().NEXT_PUBLIC_APP_URL, `/settings?chatgpt=${encodeURIComponent(result)}#ai-access`);
  let context: Awaited<ReturnType<typeof requireWorkspace>>;
  try { context = await requireWorkspace(); } catch { return NextResponse.redirect(new URL("/setup", request.url), 303); }
  try {
    await finishSignIn(new URL(request.url).searchParams);
    await sortWithNewAi(context.workspace.id);
    return back("connected");
  } catch (error) {
    return back(error instanceof ChatGPTError ? error.message : "ChatGPT sign-in failed. Try again.");
  }
}
