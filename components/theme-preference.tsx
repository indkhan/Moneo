"use client";

import { useEffect } from "react";
import { useCustomize } from "@/components/customize/provider";
import { isDraftCardPreview } from "@/lib/draft-preview";

function previewTheme() {
  if (!isDraftCardPreview(location.pathname)) return null;
  const theme = new URLSearchParams(location.search).get("theme");
  return theme === "light" || theme === "dark" ? theme : null;
}

export function ThemePreference({ preference: usual }: { preference: "light" | "dark" | "system" }) {
  const { appearance } = useCustomize().document.look, preference = appearance ?? usual;
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const forced = previewTheme();
    const apply = () => { document.documentElement.dataset.theme = forced ?? (preference === "system" ? media.matches ? "dark" : "light" : preference); };
    document.documentElement.dataset.themeChoice = preference;
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [preference]);
  return null;
}
