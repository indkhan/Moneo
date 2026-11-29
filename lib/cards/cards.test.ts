import { describe, expect, it } from "vitest";
import { compileCard, runCard } from "./sandbox";
import { SIZE_PROP_GONE } from "./engine";
import { CardTreeError, sanitizeTree, scopeCss } from "./tree";
import { cardParts, declaredParts } from "./parts";
import { resolveParams } from "./params";
import { PRESETS, checkPresetBindings, presetSource } from "./presets";
import { checkCard } from "./render";
import { rowCoverage } from "./coverage";
import { format as chartValue } from "@/components/cards/card-chart";

const render = async (source: string, data: unknown = {}, params: Record<string, string> = {}) =>
  sanitizeTree(await runCard(compileCard(source), { data, params }), { scope: "c1" });

describe("card sandbox", { timeout: 20_000 }, () => {
  it("runs user-requested money calculations in the generated card code", async () => {
    const tree = await render(`export default function Card({ data }) {
      const total = data.rows.reduce((sum, row) => sum + BigInt(row.amount_minor), 0n);
      return <Kit.Money minor={total.toString()} currency="EUR" />;
    }`, { rows: [{ amount_minor: "9007199254740993" }, { amount_minor: "7" }] });
    expect(tree).toEqual({ type: "kit:Money", props: { minor: "9007199254741000", currency: "EUR" }, children: [] });
  });
  it("runs a card's React in QuickJS and returns plain elements, Kit names included", async () => {
    const tree = await render(`export default function Card({ data }) {
      const Row = ({ label }: { label: string }) => <li>{label}</li>;
      return <div className="x"><ul>{data.rows.map((row: any) => <Row key={row} label={row} />)}</ul><Kit.Money minor="1250" currency="EUR" /></div>;
    }`, { rows: ["a", "b"] });
    expect(tree).toEqual({ type: "div", props: { className: "x" }, children: [
      { type: "ul", props: {}, children: [{ type: "li", props: {}, children: ["a"] }, { type: "li", props: {}, children: ["b"] }] },
      { type: "kit:Money", props: { minor: "1250", currency: "EUR" }, children: [] },
    ] });
  });

  it("gives a card no way out: no imports, no host globals, and a runaway loop is stopped", async () => {
    await expect(runCard(compileCard(`import fs from "fs"; export default () => <p>{String(fs)}</p>;`), { data: {}, params: {}, size: "M" })).rejects.toThrow("cannot import");
    const globals = await render(`export default () => <p>{[typeof process, typeof fetch, typeof globalThis.require, typeof setTimeout].join(",")}</p>;`);
    expect(globals).toEqual({ type: "p", props: {}, children: ["undefined,undefined,function,undefined"] });
    await expect(runCard(compileCard(`export default () => { for (;;) {} };`), { data: {}, params: {}, size: "M" })).rejects.toThrow();
  });

  it("reports a card that does not export a component", async () => {
    await expect(runCard(compileCard(`const x = 1;`), { data: {}, params: {}, size: "M" })).rejects.toThrow("default function");
  });
});

describe("card tree checks", () => {
  const tree = (type: string, props: Record<string, unknown> = {}, children: unknown[] = []) => ({ type, props, children });
  it("refuses elements and attributes that could run code or load anything", () => {
    for (const bad of [tree("script"), tree("iframe"), tree("img", { src: "x" }), tree("a", { href: "https://x" }), tree("use", { href: "#a" }), tree("foreignObject"),
      tree("div", { onClick: "x" }), tree("div", { dangerouslySetInnerHTML: { __html: "<b>" } }), tree("div", { style: { background: "url(https://evil/?d=1)" } }),
      tree("rect", { fill: "url(https://evil)" }), tree("div", { style: { background: String.raw`u\72l(https://evil/?d=1)` } }), tree("rect", { fill: String.raw`\75rl(https://evil)` }),
      tree("div", { style: { background: 'image-set("https://evil/a.png" 1x)' } }), tree("kit:Unknown"), tree("kit:Chart", { type: "line", series: [{ name: "a", values: [1] }], tooltip: { formatter: "<img>" } }),
      tree("kit:Link", { to: { page: "https://evil" } }), tree("kit:Money", { minor: "1.5", currency: "EUR" })])
      expect(() => sanitizeTree(bad, { scope: "c1" }), JSON.stringify(bad)).toThrow(CardTreeError);
  });

  it("namespaces ids and their url(#id) references, and checks Kit tab panels too", () => {
    const checked = sanitizeTree(tree("svg", {}, [tree("defs", {}, [tree("linearGradient", { id: "g" })]), tree("rect", { fill: "url(#g)", width: 10 })]), { scope: "c1" });
    expect(JSON.stringify(checked)).toContain('"id":"c1-g"');
    expect(JSON.stringify(checked)).toContain('"fill":"url(#c1-g)"');
    expect(() => sanitizeTree(tree("kit:Tabs", { tabs: [{ label: "a", content: tree("script") }, { label: "b", content: "x" }] }), { scope: "c1" })).toThrow(CardTreeError);
  });

  it("checks what Kit.Columns holds, and refuses a block amount the app could not format", () => {
    expect(() => sanitizeTree(tree("kit:Columns", {}, [tree("div"), tree("script")]), { scope: "c1" })).toThrow(CardTreeError);
    for (const bad of [tree("kit:Stat", { minor: "100" }), tree("kit:Stat", { label: "Empty" }), tree("kit:Stat", { value: "1", change: { minor: "5" } }),
      tree("kit:List", { rows: [{ label: "Rent", minor: "-35500" }] }), tree("kit:List", { rows: [{ label: "Rent", value: "x", minor: "1", currency: "EUR" }] })])
      expect(() => sanitizeTree(bad, { scope: "c1" }), JSON.stringify(bad)).toThrow(CardTreeError);
    const columns = sanitizeTree(tree("kit:Columns", { ratio: [2, 1] }, [tree("kit:Stat", { minor: "164072", currency: "EUR", change: { percent: -38.4 } }),
      tree("kit:List", { rows: [{ label: "Cash", minor: "75557", currency: "EUR", share: 0.46 }] })]), { scope: "c1" });
    expect(typeof columns !== "string" && columns.children.map(child => typeof child === "string" ? child : child.type)).toEqual(["kit:Stat", "kit:List"]);
  });

  it("lets list rows and chart series link only to the app's own pages", () => {
    const groceries = { page: "transactions", category: "none", from: "2026-11-01", to: "2026-11-30" };
    for (const to of [{ page: "https://evil" }, { page: "transactions", href: "https://evil" }])
      for (const bad of [tree("kit:List", { rows: [{ label: "Food", value: "1", to }] }), tree("kit:Chart", { type: "bar", series: [{ name: "Food", values: [1], to }] })])
        expect(() => sanitizeTree(bad, { scope: "c1" }), JSON.stringify(bad)).toThrow(CardTreeError);
    const list = sanitizeTree(tree("kit:List", { rows: [{ label: "Food", minor: "-4000", currency: "EUR", to: groceries }] }), { scope: "c1" });
    const chart = sanitizeTree(tree("kit:Chart", { type: "bar", labels: ["Nov"], series: [{ name: "Food", values: [40], to: groceries }] }), { scope: "c1" });
    expect(typeof list !== "string" && (list.props.rows as { to: unknown }[])[0].to).toEqual(groceries);
    expect(typeof chart !== "string" && (chart.props.series as { to: unknown }[])[0].to).toEqual(groceries);
  });

  it("knows every part a card declares, including one a switch hides now, so the owner's pin on it survives", async () => {
    const source = `export default function Card({ params }) {
      return <>
        <Kit.Part id="total" priority="always"><p>Total</p></Kit.Part>
        {params.detail && <Kit.Part label="Detail" id='detail'><p>Detail</p></Kit.Part>}
        {[1, 2].map(index => <Kit.Part key={index} id={"row" + index}><p>Row</p></Kit.Part>)}
      </>;
    }`;
    const shown = cardParts(await render(source, {}, {})).parts.map(part => part.id);
    expect(shown).not.toContain("detail");
    expect(declaredParts(compileCard(source))).toEqual(["total", "detail"]);
  });

  it("takes Kit.Part only at the top of a card, so every part the fit engine sees is one it can show or hide", () => {
    const part = (id: string, props: Record<string, unknown> = {}, children: unknown[] = [tree("p", {}, ["x"])]) => tree("kit:Part", { id, ...props }, children);
    for (const bad of [tree("div", {}, [part("a")]), part("a", {}, [part("b")]), tree("#fragment", {}, [part("a"), tree("p")]), tree("#fragment", {}, [part("a"), part("a")]),
      part("a", { min: 80 }), part("a", { grow: true, min: 200, max: 100 }), part("a", { priority: "sometimes" }), part("a", { label: " " }), part("a", { label: "x".repeat(41) }), tree("kit:List", { rows: [], mode: "top" }),
      tree("kit:Tabs", { tabs: [{ label: "a", content: part("x") }, { label: "b", content: "y" }] })])
      expect(() => sanitizeTree(bad, { scope: "c1" }), JSON.stringify(bad)).toThrow(CardTreeError);
    const checked = sanitizeTree(tree("#fragment", {}, [tree("kit:Style", { css: "p{}" }), part("head", { priority: "always" }), " ", part("chart", { label: "Spending chart", grow: true, min: 80, side: true })]), { scope: "c1" });
    expect(cardParts(checked).parts.map(({ id, label, priority, grow }) => ({ id, label, priority, grow }))).toEqual([{ id: "head", label: undefined, priority: "always", grow: undefined }, { id: "chart", label: "Spending chart", priority: "room", grow: true }]);
    const legacy = sanitizeTree(tree("div", {}, ["old card"]), { scope: "c1" });
    expect(cardParts(legacy).parts).toEqual([{ id: "card", priority: "always", grow: true, children: [legacy] }]);
  });

  it("scopes card CSS to the card, renames keyframes and drops anything that loads or escapes", () => {
    const css = scopeCss(String.raw`body{color:red} .hero{animation:pop 1s} @keyframes pop{from{opacity:0}} @import "x.css"; .bg{background:url(https://evil)} .e{background:u\72l("https://evil/e")} .f{background:\75rl("https://evil/f")} .g{background:image-set("https://evil/g" 1x)} @font-face{src:url(x)} p::after{content:"</style><script>"}`, "c1");
    expect(css).toContain('[data-card="c1"]{color:red}');
    expect(css).toContain('[data-card="c1"] .hero{animation:c1-pop 1s}');
    expect(css).toContain("@keyframes c1-pop");
    expect(css).not.toMatch(/@import|url\(|@font-face|<\/|evil/);
  });
});

describe("card params", () => {
  it("only ever uses a declared option, falling back to the default", () => {
    const declared = [{ kind: "choice" as const, name: "pick", options: [{ value: "a", label: "A" }, { value: "b", label: "B" }], default: "a" },
      { kind: "month" as const, name: "month", months: 3, default: "current" as const }, { kind: "period" as const, name: "range", options: ["30d" as const, "ytd" as const], default: "30d" as const }];
    const picked = resolveParams(declared, { pick: "b", month: "2026-09", range: "ytd" }, "2026-11-04");
    expect(picked.resolved).toEqual({ values: { pick: "b", month: "2026-09", range: "ytd" }, ranges: { month: { from: "2026-09-01", to: "2026-09-30" }, range: { from: "2026-01-01", to: "2026-11-04" } } });
    const forged = resolveParams(declared, { pick: "c", month: "2020-01", range: "999d" }, "2026-11-04");
    expect(forged.resolved.values).toEqual({ pick: "a", month: "2026-11", range: "30d" });
    expect(forged.resolved.ranges.month).toEqual({ from: "2026-11-01", to: "2026-11-04" });
    expect(forged.state[1].options.map(option => option.value)).toEqual(["2026-09", "2026-10", "2026-11"]);
    const lastMonth = resolveParams([{ kind: "month", name: "month", months: 12, default: "previous" }], {}, "2026-11-04");
    expect(lastMonth.resolved.ranges.month).toEqual({ from: "2026-10-01", to: "2026-10-31" });
  });
});

describe("presets", () => {
  it("each preset is our own code that renders a clean tree of parts from data paths", async () => {
    const data = { month: { spent_formatted: "€1,240.00" }, cats: { rows: [{ name: "Food", total_formatted: "€400", total_minor: "40000", target_minor: "50000" }] } };
    const configs = {
      stat: { label: "Spent", value: "month.spent_formatted" },
      stat_row: { items: [{ label: "Spent", value: "month.spent_formatted" }, { label: "Again", value: "month.spent_formatted" }] },
      bar_list: { rows: "cats.rows", label: "name", value: "total_formatted", amount: "total_minor" },
      trend: { rows: "cats.rows", label: "name", amount: "total_minor" },
      progress: { rows: "cats.rows", label: "name", current: "total_minor", target: "target_minor" },
      list: { rows: "cats.rows", primary: "name", trailing: "total_formatted" },
    };
    for (const name of Object.keys(PRESETS) as (keyof typeof PRESETS)[]) {
      const tree = await render(presetSource(name, configs[name]), data);
      expect(JSON.stringify(tree), name).toMatch(/€1,240\.00|Food/);
      expect(cardParts(tree).legacy, `${name} is built from Kit.Part, so Home can fit it`).toBe(false);
    }
    expect(() => presetSource("stat", { label: "x", value: "a;b" })).toThrow();
  });

  it("refuses preset settings that show cents as text or point at nothing, as a live run did", () => {
    const data = { cats: { groups: [{ dimensions: { categoryName: "Housing" }, currentMinor: "135000", currentFormatted: "EUR 1350.00" }] }, empty: { groups: [] } };
    expect(checkPresetBindings("bar_list", { rows: "cats.groups", label: "dimensions.categoryName", value: "currentMinor", amount: "current_minor" }, data)).toEqual([
      "value: currentMinor is in minor units (cents); use its Formatted / _formatted field", "amount: no row has current_minor", "amount: current_minor is not a number in the rows"]);
    expect(checkPresetBindings("bar_list", { rows: "cats.groups", label: "dimensions.categoryName", value: "currentFormatted", amount: "currentMinor" }, data)).toEqual([]);
    expect(checkPresetBindings("stat", { label: "x", value: "cats.totalMinor" }, data)).toEqual(["cats.totalMinor is in minor units (cents); show its Formatted / _formatted field instead"]);
    expect(checkPresetBindings("list", { rows: "nope.rows", primary: "a", trailing: "b" }, data)).toEqual(["rows: nope.rows is not in the data"]);
    expect(checkPresetBindings("bar_list", { rows: "empty.groups", label: "x", value: "y", amount: "z" }, data)).toEqual([]);
  });

  it("charts minor units as money: 40000 cents shows as 400 euros, not 40,000", async () => {
    const tree = await render(presetSource("trend", { rows: "cats.rows", label: "name", amount: "total_minor", currency: "EUR" }), { cats: { rows: [{ name: "Oct", total_minor: "40000" }] } });
    expect(JSON.stringify(tree)).toContain('"minor":true');
    expect(chartValue(40000, "EUR", true)).toBe("EUR 400.00");
    expect(chartValue(400, "EUR")).toBe("EUR 400.00");
    expect(chartValue(-123456, "KWD", true)).toBe("-KWD 123.456");
    expect(chartValue(12345, "JPY", true)).toBe("JPY 12345");
  });

  it("every preset shows its declared controls, and a card that hides one is refused", async () => {
    const month = [{ kind: "month" as const, name: "month", months: 12, default: "current" as const }];
    const context = { settings: { timezone: "UTC" }, workspace: { locale: "en" } } as never;
    for (const name of Object.keys(PRESETS) as (keyof typeof PRESETS)[]) {
      const config = { stat: { label: "x", value: "a" }, stat_row: { items: [{ label: "a", value: "a" }, { label: "b", value: "b" }] }, bar_list: { rows: "r", label: "l", value: "v", amount: "a" },
        trend: { rows: "r", label: "l", amount: "a" }, progress: { rows: "r", label: "l", current: "c", target: "t" }, list: { rows: "r", primary: "p", trailing: "t" } }[name];
      const tree = await render(presetSource(name, config), {}, { month: "2026-11" });
      expect(JSON.stringify(tree), name).toContain('"type":"kit:Param","props":{"name":"month"}');
    }
    expect((await checkCard(presetSource("stat", { label: "x", value: "a" }), [], month, context)).errors).toEqual([]);
    const hidden = await checkCard(`export const suggested = { w: 4, h: 3, why: "small" };
export default function Card() { return <p>no control</p>; }`, [], month, context);
    expect(hidden.errors).toEqual(['Declared params without a <Kit.Param name="…" /> control: month']);
  });

  it("refuses an edited card that still branches on the old size prop, so it is never saved without the size it reads", async () => {
    const context = { settings: { timezone: "UTC" }, workspace: { locale: "en" } } as never;
    const suggested = `export const suggested = { w: 4, h: 3, why: "small" };
`;
    const old = await checkCard(`${suggested}export default function Card({ data, size }) { return <p>{size === "S" ? "small" : "large"}</p>; }`, [], [], context);
    expect(old.errors).toEqual([expect.stringContaining(SIZE_PROP_GONE)]);
    const spread = await checkCard(`${suggested}const Inner = ({ data }) => <p>ok</p>;
export default function Card(props) { return <Inner {...props} />; }`, [], [], context);
    expect(spread.errors).toEqual([]);
  });

  it("counts the data rows a card's code leaves out before Kit.List can fit them, whether or not it says so", async () => {
    const holdings = { positions: { items: ["Apple Inc.", "Microsoft", "Nvidia", "Alphabet", "Amazon", "Tesla", "Meta", "ASML", "SAP"].map((name, index) => ({ name, value_minor: String(1000 * (index + 1)) })) } };
    const sliced = await render(`export default function Card({ data }) {
      return <ul>{data.positions.items.slice(0, 3).map(item => <li>{item.name}</li>)}</ul>;
    }`, holdings);
    expect(rowCoverage(holdings, sliced)).toEqual(["The card's code passes only 3 of 9 positions.items to what it draws, with nothing saying the rest are left out, so how many fit at each size is not known for the rest"]);
    const said = await render(`export default function Card({ data }) {
      return <ul>{data.positions.items.slice(0, 2).map(item => <li>{item.name}</li>)}<li>+7 more</li></ul>;
    }`, holdings);
    expect(rowCoverage(holdings, said)).toEqual([`The card's code passes only 2 of 9 positions.items to what it draws and says "+N more", so how many fit at each size is not known for the rest`]);
    const listed = await render(`export default function Card({ data }) {
      return <Kit.List rows={data.positions.items.map(item => ({ label: item.name, minor: item.value_minor, currency: "EUR" }))} />;
    }`, holdings);
    expect(rowCoverage(holdings, listed)).toEqual([]);
  });
});
