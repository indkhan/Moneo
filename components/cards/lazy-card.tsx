"use client";

import dynamic from "next/dynamic";

export const CardView = dynamic(() => import("./card-view").then(module => module.CardView));
export const CardFrame = dynamic(() => import("@/components/widget-frame").then(module => module.WidgetFrame));
