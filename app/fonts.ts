import { Figtree, Hanken_Grotesk, Inter, JetBrains_Mono, Source_Serif_4 } from "next/font/google";

const hanken = Hanken_Grotesk({ subsets: ["latin"], variable: "--font-hanken" });
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", preload: false });
const figtree = Figtree({ subsets: ["latin"], variable: "--font-figtree", preload: false });
const serif = Source_Serif_4({ subsets: ["latin"], variable: "--font-serif-text", preload: false });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-mono-text", preload: false });

export const fontVariables = [hanken, inter, figtree, serif, mono].map(font => font.variable).join(" ");
