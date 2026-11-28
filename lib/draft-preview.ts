import type { PreviewGrid } from "@/lib/home-pack";

export type PreviewTheme = "light" | "dark";
export type PreviewCells = { w: number; h: number | "smallest"; grid: PreviewGrid };

export const draftPagePath = (artifactId: string, token: string, theme: PreviewTheme) => `/ai/artifacts/${artifactId}/draft?d=${token}&theme=${theme}`;
export const draftCardPath = (artifactId: string, token: string, { w, h, grid }: PreviewCells, theme: PreviewTheme) =>
  `/ai/artifacts/${artifactId}/draft-card?${new URLSearchParams({ d: token, w: String(w), h: String(h), grid, theme })}`;

export const isDraftCardPreview = (pathname: string) => /^\/ai\/artifacts\/[^/]+\/draft-card$/.test(pathname);
