"use client";

import dynamic from "next/dynamic";

import { useThemeColors } from "./chart-theme";

export { useThemeColors };

export const ReactECharts = dynamic(() => import("./echarts-lean"), { ssr: false });
if (typeof window !== "undefined") void import("./echarts-lean");
