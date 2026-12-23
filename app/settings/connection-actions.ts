"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireWorkspace } from "@/lib/auth";
import { ACCESS_LEVELS, TOKEN_LIFETIMES, type TokenLifetime } from "@/lib/mcp/access";
import { trustedOrigin } from "@/lib/mcp/address";
import { createPersonalToken, revokeConnection, setConnectionAccess } from "@/lib/mcp/tokens";
import { safely, type SafeState } from "@/lib/safe-action";

export type NewTokenState = SafeState & { token?: string };

const lifetimes = Object.keys(TOKEN_LIFETIMES) as [TokenLifetime, ...TokenLifetime[]];

async function ownWorkspace() {
  if (!trustedOrigin(await headers(), { sameOriginOnly: true })) throw new Error("Open Moneo at its own address to change connections");
  return (await requireWorkspace()).workspace.id;
}

export async function createToken(_previous: NewTokenState, form: FormData): Promise<NewTokenState> {
  let token: string | undefined;
  const state = await safely(form, async data => {
    const input = z.object({ name: z.string().trim().min(1, "Give it a name").max(80), access: z.enum(ACCESS_LEVELS), lifetime: z.enum(lifetimes) }).parse(Object.fromEntries(data));
    token = await createPersonalToken(await ownWorkspace(), input.name, input.access, input.lifetime);
    revalidatePath("/settings");
  });
  return { ...state, token };
}

export async function changeAccess(_previous: SafeState, form: FormData): Promise<SafeState> {
  return safely(form, async data => {
    const input = z.object({ id: z.uuid(), access: z.enum(ACCESS_LEVELS) }).parse(Object.fromEntries(data));
    await setConnectionAccess(input.id, await ownWorkspace(), input.access);
    revalidatePath("/settings");
  });
}

export async function revoke(_previous: SafeState, form: FormData): Promise<SafeState> {
  return safely(form, async data => {
    await revokeConnection(z.uuid().parse(data.get("id")), await ownWorkspace());
    revalidatePath("/settings");
  });
}
