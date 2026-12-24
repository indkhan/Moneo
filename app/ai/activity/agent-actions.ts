"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireWorkspace } from "@/lib/auth";
import { undoActivity } from "@/lib/mcp/run";
import { safely, type SafeState } from "@/lib/safe-action";

export async function undoAgentChange(_previous: SafeState, form: FormData): Promise<SafeState> {
  return safely(form, async data => {
    await undoActivity(await requireWorkspace(), z.uuid().parse(data.get("id")));
    revalidatePath("/", "layout");
  });
}
