"use client";

import dynamic from "next/dynamic";
import type { HomeGridProps } from "./home-grid";

const Grid = dynamic(() => import("./home-grid").then(module => module.HomeGrid));

export function LazyHomeGrid(props: HomeGridProps) {
  return <Grid {...props} />;
}
