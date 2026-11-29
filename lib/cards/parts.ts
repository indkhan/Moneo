import type { Priority } from "./fit";
import type { CardNode } from "./sandbox";

export type CardPart = { id: string; label?: string; priority: Priority; grow?: boolean; side?: boolean; min?: number; max?: number; children: CardNode[] };
export const LEGACY_PART = "card";
const DECLARED_PART = /\bh\(\s*Kit\.Part\s*,\s*\{[^{}]*?\bid:\s*(["'])([A-Za-z][\w-]*)\1\s*[,}]/g;

export const declaredParts = (compiled: string) => [...new Set([...compiled.matchAll(DECLARED_PART)].flatMap(match => match[2] ? [match[2]] : []))];

export const topLevel = (tree: CardNode) => typeof tree !== "string" && tree.type === "#fragment" ? tree.children : [tree];
export const isPart = (node: CardNode): node is Exclude<CardNode, string> => typeof node !== "string" && node.type === "kit:Part";
export const isLoose = (node: CardNode) => typeof node === "string" ? !node.trim() : node.type === "kit:Style";

export function cardParts(tree: CardNode): { parts: CardPart[]; loose: CardNode[]; legacy: boolean } {
  const top = topLevel(tree), parts = top.filter(isPart);
  if (!parts.length) return { parts: [{ id: LEGACY_PART, priority: "always", grow: true, children: [tree] }], loose: [], legacy: true };
  return { parts: parts.map(part => ({ ...(part.props as Omit<CardPart, "children">), children: part.children })), loose: top.filter(node => !isPart(node) && typeof node !== "string"), legacy: false };
}
