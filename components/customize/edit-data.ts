"use client";

import { useCallback, useEffect, useState } from "react";
import type { Version } from "@/lib/customize/store";

type EditData = { versions: Version[]; cards: { section: string; title: string }[]; categories: string[] };
let known: EditData | null = null;
const showsWhatItKnew = () => undefined;

export function useEditData(refreshOn?: number) {
  const [data, setData] = useState(known);
  const reload = useCallback(() => {
    void fetch("/api/customize?edit", { cache: "no-store" }).then(async response => { if (response.ok) { known = await response.json() as EditData; setData(known); } }).catch(showsWhatItKnew);
  }, []);
  useEffect(reload, [reload, refreshOn]);
  return { data, reload };
}
