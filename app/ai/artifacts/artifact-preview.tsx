import { ArtifactThumbnail } from "@/components/artifact-frame";

export function ArtifactPreview({ id, title, hasPage, building }: { id: string; title: string; hasPage: boolean; building: boolean }) {
  if (hasPage) return <ArtifactThumbnail src={`/ai/artifacts/${id}/frame`} title={title} />;
  return <div className="flex aspect-[8/5] items-center justify-center bg-background p-6 text-sm text-muted-foreground">
    <p role="status">{building ? "Building…" : "Not finished"}</p>
  </div>;
}
