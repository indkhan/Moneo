"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { requireWorkspace } from "@/lib/auth";
import { psuFrom } from "@/lib/bank/enable-banking";
import { answerQuestion, undoAnswer, type AnswerUndo } from "@/lib/questions";
import { readableError } from "@/lib/readable-error";

export async function answer(key: string, value: string): Promise<{ undo: AnswerUndo; applied: number } | { error: string }> {
  try {
    const answered = await answerQuestion(await requireWorkspace(), key, value, psuFrom({ headers: await headers() }));
    revalidatePath("/", "layout");
    return answered;
  } catch (error) { return { error: readableError(error) }; }
}

export async function takeBack(undo: AnswerUndo): Promise<{ error?: string }> {
  try {
    await undoAnswer(await requireWorkspace(), undo);
    revalidatePath("/", "layout");
    return {};
  } catch (error) { return { error: readableError(error) }; }
}
