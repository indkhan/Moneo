"use client";

import { useEffect, useState } from "react";
import { control } from "@/components/form-styles";
import { Row, rowControl } from "./rows";

type Models = { configured: false } | { configured: true; models: { id: string; name: string }[]; error?: string };

export function SpeechOpenRouter({ initial, hidden, onChange }: { initial: string | null; hidden: boolean; onChange: () => void }) {
  const [models, setModels] = useState<Models | null>(null);
  const [loadError, setLoadError] = useState("");
  const [value, setValue] = useState(initial ?? "");
  useEffect(() => {
    if (hidden || models) return;
    fetch("/api/voice/openrouter-models", { cache: "no-store" })
      .then(response => response.ok ? response.json() as Promise<Models> : Promise.reject(new Error("Model list unavailable")))
      .then(setModels, () => setLoadError("The model list could not be loaded."));
  }, [hidden, models]);
  const listed = models?.configured ? models.models : [];
  const problem = loadError || (models && !models.configured ? "Add an OpenRouter key first." : models?.configured && (models.error || (listed.length === 0 && "No models take audio right now."))) || "";
  return <div hidden={hidden}>
    <input type="hidden" name="speech_openrouter_model" value={value} />
    <Row label="OpenRouter model" htmlFor="speech-openrouter-model" detail={problem ? <span role="status" className="text-warning">{problem}</span> : !value && models ? "Uses OpenAI until you choose" : undefined}
      control={<select id="speech-openrouter-model" className={`${control} ${rowControl}`} value={value} disabled={!listed.length && !value} onChange={event => { setValue(event.target.value); onChange(); }}>
        <option value="">{models || loadError ? "Choose a model" : "Loading…"}</option>
        {value && !listed.some(model => model.id === value) && <option value={value}>{value}</option>}
        {listed.map(model => <option key={model.id} value={model.id}>{model.name}</option>)}
      </select>} />
  </div>;
}
