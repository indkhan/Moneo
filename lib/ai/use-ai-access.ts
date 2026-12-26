"use client";

import { useEffect, useState } from "react";

const aiStaysHiddenWhileStatusIsUnknown = () => undefined;

export type AiAccessState = { ai: boolean; voice: boolean; models: string[]; chatModel: string | null; artifactModel: string | null };

let cached: AiAccessState | null = null;
let pending: Promise<AiAccessState | null> | null = null;
const readers = new Set<(access: AiAccessState | null) => void>();

function requestAccess() {
  return fetch("/api/ai/status", { cache: "no-store" })
    .then(response => response.ok ? response.json() : null)
    .then((body): AiAccessState | null => {
      const parsed = body && typeof body.ai === "boolean" && typeof body.voice === "boolean" ? { ai: body.ai, voice: body.voice,
        models: Array.isArray(body.models) ? body.models.filter((model: unknown): model is string => typeof model === "string") : [], chatModel: typeof body.chatModel === "string" ? body.chatModel : null, artifactModel: typeof body.artifactModel === "string" ? body.artifactModel : null } : null;
      if (parsed) cached = parsed;
      return parsed;
    });
}

function readAccess() {
  pending ??= requestAccess().finally(() => { pending = null; });
  return pending;
}

export async function refreshAiAccess() {
  const access = await requestAccess();
  if (access) for (const reader of readers) reader(access);
}

export function useAiAccess() {
  const [access, setAccess] = useState<AiAccessState | null>(() => cached);
  useEffect(() => {
    readers.add(setAccess);
    readAccess()
      .then(access => { if (readers.has(setAccess)) setAccess(access); })
      .catch(aiStaysHiddenWhileStatusIsUnknown);
    return () => { readers.delete(setAccess); };
  }, []);
  return access;
}
