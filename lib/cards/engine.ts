import { newQuickJSWASMModuleFromVariant, shouldInterruptAfterDeadline, type QuickJSWASMModule } from "quickjs-emscripten-core";
import releaseSync from "@jitl/quickjs-wasmfile-release-sync";

export type CardNode = string | { type: string; props: Record<string, unknown>; children: CardNode[] };

const PRELUDE = `
const Fragment = "#fragment";
function flat(list, out) {
  for (const child of list) {
    if (Array.isArray(child)) flat(child, out);
    else if (child === null || child === undefined || child === false || child === true) continue;
    else if (typeof child === "object") out.push(child);
    else out.push(String(child));
  }
  return out;
}
function h(type, props, ...children) {
  const kids = flat(children, []);
  if (typeof type === "function") return type(Object.assign({}, props, { children: kids }));
  return { type: String(type), props: props || {}, children: kids };
}
const Kit = new Proxy({}, { get: (_, name) => "kit:" + String(name) });
const exports = {}; const module = { exports };
function require(name) { throw new Error("Cards cannot import modules (" + name + "); use Kit components."); }
`;

let quickjs: Promise<QuickJSWASMModule> | undefined;
const engine = () => quickjs ??= newQuickJSWASMModuleFromVariant(releaseSync);

const DEADLINE_MS = 1000;
const MEMORY_BYTES = 64 * 1024 * 1024;

export type CardProps = { data: unknown; params: Record<string, string | number | boolean>; size?: string };

async function evaluate(compiled: string, body: string): Promise<unknown> {
  const runtime = (await engine()).newRuntime();
  runtime.setMemoryLimit(MEMORY_BYTES);
  runtime.setMaxStackSize(1024 * 1024);
  runtime.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + DEADLINE_MS));
  const vm = runtime.newContext();
  try {
    const result = vm.evalCode(`${PRELUDE}
${compiled}
;(function () {
${body}
})()`, "card.js");
    if (result.error) {
      const error = vm.dump(result.error);
      result.error.dispose();
      throw new Error(`Card failed: ${typeof error === "object" && error ? (error.message ?? JSON.stringify(error)) : String(error)}`);
    }
    const json = vm.getString(result.value);
    result.value.dispose();
    return JSON.parse(json);
  } finally {
    vm.dispose();
    runtime.dispose();
  }
}

export const SIZE_PROP_GONE = "The card reads the size prop, which no longer exists: build the whole widget once with Kit.Part priorities and let Today fit it, and drop every size branch";

export async function runCard(compiled: string, props: CardProps, { sizeless = false } = {}): Promise<CardNode> {
  const input = JSON.stringify(JSON.stringify(props));
  return await evaluate(compiled, `const Card = module.exports.default || exports.default;
      if (typeof Card !== "function") throw new Error("The card must export a default function");
      ${sizeless ? `const props = Object.assign(JSON.parse(${input}), { children: [] });
      Object.defineProperty(props, "size", { enumerable: false, get() { throw new Error(${JSON.stringify(SIZE_PROP_GONE)}); } });
      return JSON.stringify(Card(props));` : `return JSON.stringify(h(Card, JSON.parse(${input})));`}`) as CardNode;
}

export async function cardExport(compiled: string, name: string): Promise<unknown> {
  return evaluate(compiled, `const value = exports[${JSON.stringify(name)}] ?? module.exports[${JSON.stringify(name)}];
      return JSON.stringify(value === undefined ? null : value);`);
}
