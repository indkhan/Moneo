import postgres from "postgres";

export type Identity = { role: "service_role" } | { role: "authenticated"; userId: string };

type Pool = ReturnType<typeof postgres>;
type Column = { name: string; type: string };
type Relation = { columns: Map<string, string>; primaryKey: string[]; uniqueKeys: string[][] };
type ForeignKey = { from: string; fromColumns: string[]; to: string; toColumns: string[] };
type Routine = { args: Column[]; required: number; set: boolean; result: "void" | "scalar" | "row"; columns: Map<string, string>; timeout: string | null };
type Catalog = { relations: Map<string, Relation>; foreignKeys: ForeignKey[]; routines: Map<string, Routine[]> };
type Engine = { pools: Map<string, Pool>; catalogs: Map<string, Promise<Catalog>> };

const shared = globalThis as typeof globalThis & { __moneoEngine?: Engine };
const engine = (shared.__moneoEngine ??= { pools: new Map(), catalogs: new Map() });

const POOL_LIMITS = {
  authenticated: { max: 3, idle_timeout: 300 },
  service_role: { max: 2, idle_timeout: 8 },
  system: { max: 1, idle_timeout: 5 },
} as const;
const OPEN_IDENTITIES = 4;
const STATEMENT_TIMEOUT = { authenticated: 8_000, service_role: 60_000 };

function claimsOf(identity: Identity) {
  return JSON.stringify(identity.role === "authenticated" ? { role: identity.role, sub: identity.userId, aud: "authenticated" } : { role: identity.role });
}

function pool(url: string, identity: Identity | null): Pool {
  const key = `${url} ${identity ? claimsOf(identity) : "system"}`;
  const known = engine.pools.get(key);
  if (known) { engine.pools.delete(key); engine.pools.set(key, known); return known; }
  const limits = POOL_LIMITS[identity ? identity.role : "system"];
  const settings = { TimeZone: "UTC", search_path: "public,extensions", ...(identity && { role: identity.role, "request.jwt.claims": claimsOf(identity), statement_timeout: STATEMENT_TIMEOUT[identity.role], lock_timeout: 8_000 }) };
  const created = postgres(url, { ...limits, connect_timeout: 10, onnotice: () => {}, connection: settings });
  engine.pools.set(key, created);
  const [oldest] = engine.pools.size > OPEN_IDENTITIES ? engine.pools : [];
  if (oldest) { engine.pools.delete(oldest[0]); void oldest[1].end(); }
  return created;
}

export const systemSql = (url: string) => pool(url, null);

const CATALOG = `
with relations as (
  select c.oid, c.relname as name,
    (select json_agg(json_build_array(a.attname, quote_ident(n.nspname) || '.' || quote_ident(t.typname)) order by a.attnum)
      from pg_attribute a join pg_type t on t.oid = a.atttypid join pg_namespace n on n.oid = t.typnamespace
      where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped) as columns,
    (select json_agg(json_build_array(k.contype, (select json_agg(a.attname order by u.i) from unnest(k.conkey) with ordinality u(n, i) join pg_attribute a on a.attrelid = c.oid and a.attnum = u.n)))
      from pg_constraint k where k.conrelid = c.oid and k.contype in ('p', 'u')) as keys
  from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm', 'p')
), foreign_keys as (
  select f.name as "from", t.name as "to",
    (select json_agg(a.attname order by u.i) from unnest(k.conkey) with ordinality u(n, i) join pg_attribute a on a.attrelid = k.conrelid and a.attnum = u.n) as "fromColumns",
    (select json_agg(a.attname order by u.i) from unnest(k.confkey) with ordinality u(n, i) join pg_attribute a on a.attrelid = k.confrelid and a.attnum = u.n) as "toColumns"
  from pg_constraint k join relations f on f.oid = k.conrelid join relations t on t.oid = k.confrelid where k.contype = 'f'
), routines as (
  select p.proname as name, p.proretset as set, p.pronargs - p.pronargdefaults as required, p.prorettype = 'void'::regtype as void,
    (select split_part(setting, '=', 2) from unnest(p.proconfig) setting where setting like 'statement_timeout=%') as timeout,
    coalesce((select json_agg(json_build_array(coalesce(p.proargnames[u.i], ''), quote_ident(n.nspname) || '.' || quote_ident(t.typname)) order by u.i)
      from unnest(p.proargtypes::oid[]) with ordinality u(oid, i) join pg_type t on t.oid = u.oid join pg_namespace n on n.oid = t.typnamespace), '[]') as args,
    coalesce(
      (select json_agg(json_build_array(p.proargnames[u.i], quote_ident(n.nspname) || '.' || quote_ident(t.typname)) order by u.i)
        from unnest(p.proallargtypes) with ordinality u(oid, i) join pg_type t on t.oid = u.oid join pg_namespace n on n.oid = t.typnamespace where p.proargmodes[u.i] in ('o', 'b', 't')),
      (select r.columns from pg_type t join relations r on r.oid = t.typrelid where t.oid = p.prorettype and t.typrelid <> 0)) as columns
  from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.prorettype <> 'trigger'::regtype
)
select json_build_object('relations', (select json_agg(relations) from relations), 'foreignKeys', (select json_agg(foreign_keys) from foreign_keys), 'routines', (select json_agg(routines) from routines))::text as catalog`;

type RawCatalog = {
  relations: { name: string; columns: [string, string][] | null; keys: ["p" | "u", string[]][] | null }[];
  foreignKeys: ForeignKey[] | null;
  routines: { name: string; set: boolean; required: number; void: boolean; timeout: string | null; args: [string, string][]; columns: [string, string][] | null }[] | null;
};

async function readCatalog(url: string): Promise<Catalog> {
  const [row] = await systemSql(url).unsafe<{ catalog: string }[]>(CATALOG);
  const raw = JSON.parse(row?.catalog ?? "{}") as RawCatalog;
  const relations = new Map(raw.relations.map(({ name, columns, keys }) => [name, {
    columns: new Map(columns ?? []),
    primaryKey: keys?.find(([kind]) => kind === "p")?.[1] ?? [],
    uniqueKeys: (keys ?? []).map(([, names]) => names),
  }]));
  const routines = new Map<string, Routine[]>();
  for (const { name, set, required, void: nothing, timeout, args, columns } of raw.routines ?? []) {
    const routine: Routine = { args: args.map(([arg, type]) => ({ name: arg, type })), required, set, result: nothing ? "void" : columns ? "row" : "scalar", columns: new Map(columns ?? []), timeout };
    routines.set(name, [...(routines.get(name) ?? []), routine]);
  }
  return { relations, foreignKeys: raw.foreignKeys ?? [], routines };
}

function catalog(url: string, refresh = false): Promise<Catalog> {
  const known = refresh ? undefined : engine.catalogs.get(url);
  if (known) return known;
  const loading = readCatalog(url);
  engine.catalogs.set(url, loading);
  loading.catch(() => engine.catalogs.delete(url));
  return loading;
}

class RequestError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code; }
}
class UnknownName extends RequestError {}

const ident = (name: string) => `"${name.replaceAll("\"", "\"\"")}"`;

class Params {
  readonly values: string[] = [];
  text(value: string) { return `$${this.values.push(value)}::text`; }
}

function splitTop(source: string, separator = ","): string[] {
  const parts: string[] = [];
  let depth = 0, quoted = false, start = 0;
  for (let at = 0; at < source.length; at++) {
    const char = source[at];
    if (quoted) { if (char === "\\") at++; else if (char === "\"") quoted = false; }
    else if (char === "\"") quoted = true;
    else if (char === "(" || char === "{") depth++;
    else if (char === ")" || char === "}") depth--;
    else if (char === separator && !depth) { parts.push(source.slice(start, at)); start = at + 1; }
  }
  return [...parts, source.slice(start)].map(part => part.trim()).filter(Boolean);
}

const unquote = (value: string) => /^".*"$/s.test(value) ? value.slice(1, -1).replace(/\\(.)/gs, "$1") : value;
const arrayLiteral = (values: string[]) => `{${values.map(value => `"${value.replace(/["\\]/g, "\\$&")}"`).join(",")}}`;

type Field = { kind: "column"; name: string; path: string[]; cast: string | null; alias: string | null };
type Embed = { kind: "embed"; target: string; hint: string | null; inner: boolean; alias: string | null; items: Item[] };
type Item = Field | Embed;

function parseField(source: string): Omit<Field, "kind" | "alias"> {
  const [reference = "", cast] = source.split("::");
  const [name = "", ...path] = reference.split(/(->>|->)/);
  return { name: unquote(name), path, cast: cast ?? null };
}

function parseSelect(source: string): Item[] {
  return splitTop(source).map(part => {
    const open = part.indexOf("(");
    const named = /^("[^"]+"|[\w$ ]+):(?!:)/.exec(open < 0 ? part : part.slice(0, open));
    const alias = named?.[1] ? unquote(named[1]) : null;
    const rest = named ? part.slice(named[0].length) : part;
    if (open < 0) return { kind: "column", alias, ...parseField(rest) };
    const [target = "", ...hints] = rest.slice(0, rest.indexOf("(")).split("!");
    return { kind: "embed", alias, target, inner: hints.includes("inner"), hint: hints.find(hint => hint !== "inner" && hint !== "left") ?? null, items: parseSelect(rest.slice(rest.indexOf("(") + 1, rest.lastIndexOf(")"))) };
  });
}

type Source = { alias: string; columns: Map<string, string>; label: string };

function columnSql(source: Source, field: { name: string; path: string[] }): { sql: string; type: string } {
  const type = source.columns.get(field.name);
  if (!type) throw new UnknownName(400, "42703", `column ${source.label}.${field.name} does not exist`);
  let sql = `${source.alias}.${ident(field.name)}`;
  for (let at = 0; at < field.path.length; at += 2) {
    const key = field.path[at + 1] ?? "";
    sql += `${field.path[at]}${/^-?\d+$/.test(key) ? key : `'${key.replaceAll("'", "''")}'`}`;
  }
  if (!field.path.length) return { sql, type };
  return { sql: `(${sql})`, type: field.path.at(-2) === "->>" ? "pg_catalog.text" : "pg_catalog.jsonb" };
}

const COMPARE: Record<string, string> = { eq: "=", neq: "<>", gt: ">", gte: ">=", lt: "<", lte: "<=", cs: "@>", cd: "<@", ov: "&&" };
const IS = new Set(["null", "not_null", "true", "false", "unknown"]);

function condition(source: Source, column: string, expression: string, params: Params): string {
  if (expression.startsWith("not.")) return `not (${condition(source, column, expression.slice(4), params)})`;
  const dot = expression.indexOf(".");
  const operator = expression.slice(0, dot), value = expression.slice(dot + 1);
  const { sql, type } = columnSql(source, parseField(column));
  const compare = COMPARE[operator];
  if (compare) return `${sql} ${compare} ${params.text(value)}::${type}`;
  if (operator === "like" || operator === "ilike") return `${sql} ${operator} ${params.text(value)}`;
  if (operator === "in") {
    const values = splitTop(value.slice(1, -1)).map(unquote);
    const dotAt = type.indexOf(".");
    return `${sql} = any(${params.text(arrayLiteral(values))}::${type.slice(0, dotAt)}.${arrayType(type.slice(dotAt + 1))})`;
  }
  if (operator === "is" && IS.has(value.toLowerCase())) return `${sql} is ${value.toLowerCase().replace("_", " ")}`;
  throw new RequestError(400, "PGRST100", `failed to parse filter (${expression})`);
}

const arrayType = (name: string) => name.startsWith("\"") ? `"_${name.slice(1)}` : `_${name}`;

function logic(source: Source, kind: "and" | "or", list: string, params: Params): string {
  const parts = splitTop(list).map(part => {
    const group = /^(not\.)?(and|or)\((.*)\)$/s.exec(part);
    if (group) return `${group[1] ? "not " : ""}${logic(source, group[2] as "and" | "or", group[3] ?? "", params)}`;
    const dot = part.indexOf(".");
    const expression = part.slice(dot + 1), operatorEnd = expression.replace(/^not\./, "").indexOf(".") + (expression.startsWith("not.") ? 4 : 0);
    const value = expression.slice(operatorEnd + 1);
    return condition(source, part.slice(0, dot), `${expression.slice(0, operatorEnd)}.${unquote(value)}`, params);
  });
  return `(${parts.join(` ${kind} `)})`;
}

type Shape = { filters: [string, string][]; logic: ["and" | "or", string][]; order: string | null; limit: string | null; offset: string | null; nested: Map<string, Shape> };
const RESERVED = new Set(["select", "columns", "on_conflict"]);
const emptyShape = (): Shape => ({ filters: [], logic: [], order: null, limit: null, offset: null, nested: new Map() });

function readShape(query: URLSearchParams): Shape {
  const root = emptyShape();
  for (const [key, value] of query) {
    if (RESERVED.has(key)) continue;
    const path = key.includes("->") ? [key] : key.split(".");
    const last = path.pop() ?? "";
    let shape = root;
    for (const step of path) {
      const next = shape.nested.get(step) ?? emptyShape();
      shape.nested.set(step, next);
      shape = next;
    }
    if (last === "or" || last === "and") shape.logic.push([last, value]);
    else if (last === "order") shape.order = value;
    else if (last === "limit") shape.limit = value;
    else if (last === "offset") shape.offset = value;
    else shape.filters.push([last, value]);
  }
  return root;
}

const conditions = (source: Source, shape: Shape, params: Params) => [
  ...shape.filters.map(([column, expression]) => condition(source, column, expression, params)),
  ...shape.logic.map(([kind, list]) => logic(source, kind, list.slice(1, -1), params)),
];

function orderSql(source: Source, order: string | null) {
  if (!order) return "";
  return ` order by ${splitTop(order).map(term => {
    const [, column = "", modifiers = ""] = /^(.*?)((?:\.(?:asc|desc|nullsfirst|nullslast))*)$/.exec(term) ?? [];
    return `${columnSql(source, parseField(column)).sql}${modifiers.includes(".desc") ? " desc" : ""}${modifiers.includes(".nullsfirst") ? " nulls first" : modifiers.includes(".nullslast") ? " nulls last" : ""}`;
  }).join(", ")}`;
}

const whole = (value: string | null, word: string) => value === null ? "" : ` ${word} ${Math.max(0, Math.trunc(Number(value)) || 0)}`;
const pageSql = (shape: Shape) => `${whole(shape.limit, "limit")}${whole(shape.offset, "offset")}`;
const whereSql = (parts: string[]) => parts.length ? ` where ${parts.join(" and ")}` : "";

function relate(known: Catalog, parent: string, embed: Embed) {
  const matches = known.foreignKeys.flatMap(key => {
    const hinted = !embed.hint || key.fromColumns.includes(embed.hint);
    return [
      ...(hinted && key.from === parent && key.to === embed.target ? [{ mine: key.fromColumns, theirs: key.toColumns, many: false }] : []),
      ...(hinted && key.to === parent && key.from === embed.target ? [{ mine: key.toColumns, theirs: key.fromColumns, many: !isUnique(known, key) }] : []),
    ];
  });
  const [match] = matches;
  if (!match) throw new UnknownName(400, "PGRST200", `Could not find a relationship between '${parent}' and '${embed.target}'`);
  if (matches.length > 1) throw new RequestError(300, "PGRST201", `Could not embed because more than one relationship was found for '${parent}' and '${embed.target}'`);
  return match;
}

const isUnique = (known: Catalog, key: ForeignKey) => Boolean(known.relations.get(key.from)?.uniqueKeys.some(names => names.length === key.fromColumns.length && names.every(name => key.fromColumns.includes(name))));

type Built = { fields: string[]; joins: string[]; countJoins: string[]; where: string[] };

function build(known: Catalog, source: Source, relation: string | null, items: Item[], shape: Shape, params: Params, next: () => string): Built {
  const built: Built = { fields: [], joins: [], countJoins: [], where: conditions(source, shape, params) };
  for (const item of items) {
    if (item.kind === "column") {
      if (item.name === "*") { built.fields.push(...[...source.columns.keys()].map(name => `${source.alias}.${ident(name)}`)); continue; }
      const { sql } = columnSql(source, item);
      if (item.cast && !/^\w+$/.test(item.cast)) throw new RequestError(400, "PGRST100", `failed to parse select parameter (${item.cast})`);
      built.fields.push(`${sql}${item.cast ? `::${item.cast}` : ""} as ${ident(item.alias ?? item.path.at(-1) ?? item.name)}`);
      continue;
    }
    const target = known.relations.get(item.target);
    if (!relation || !target) throw new UnknownName(400, "PGRST200", `Could not find a relationship between '${relation}' and '${item.target}'`);
    const link = relate(known, relation, item);
    const alias = next(), joined = next(), name = item.alias ?? item.target;
    const child: Source = { alias, columns: target.columns, label: item.target };
    const childShape = shape.nested.get(name) ?? shape.nested.get(item.target) ?? emptyShape();
    const inside = build(known, child, item.target, item.items, childShape, params, next);
    const on = link.mine.map((column, at) => `${alias}.${ident(link.theirs[at] ?? "")} = ${source.alias}.${ident(column)}`);
    const rows = `select ${inside.fields.join(", ")} from public.${ident(item.target)} ${alias}${inside.joins.join("")}${whereSql([...on, ...inside.where])}`;
    if (link.many) {
      const join = ` left join lateral (select json_agg(r) as v from (${rows}${orderSql(child, childShape.order)}${pageSql(childShape)}) r) ${joined} on true`;
      built.joins.push(join);
      if (item.inner) {
        built.countJoins.push(join);
        built.where.push(`${joined}.v is not null`);
      }
      built.fields.push(`coalesce(${joined}.v, '[]') as ${ident(name)}`);
    } else {
      const join = ` ${item.inner ? "inner" : "left"} join lateral (${rows}) ${joined} on true`;
      built.joins.push(join);
      if (item.inner) built.countJoins.push(join);
      built.fields.push(`row_to_json(${joined}.*) as ${ident(name)}`);
    }
  }
  return built;
}

const counter = () => { let at = 0; return () => `t${at++}`; };
const selected = (query: URLSearchParams) => parseSelect(query.get("select") || "*");

type Plan = { sql: string; params: Params; outcome: "rows" | "none" | "value"; created?: boolean; timeout?: string | null };

function readPlan(known: Catalog, relation: string, query: URLSearchParams, counted: boolean, headOnly: boolean): Plan {
  const params = new Params(), next = counter(), shape = readShape(query);
  const source: Source = { alias: next(), columns: relationOf(known, relation).columns, label: relation };
  const { fields, joins, countJoins, where } = build(known, source, relation, selected(query), shape, params, next);
  const body = ` from public.${ident(relation)} ${source.alias}${joins.join("")}${whereSql(where)}`;
  const countBody = ` from public.${ident(relation)} ${source.alias}${countJoins.join("")}${whereSql(where)}`;
  if (counted && !headOnly && shape.limit !== null) {
    const limit = Math.max(0, Math.trunc(Number(shape.limit)) || 0);
    const offset = shape.offset === null ? 0 : Math.max(0, Math.trunc(Number(shape.offset)) || 0);
    return {
      sql: `with page as (select ${fields.join(", ")}${body}${orderSql(source, shape.order)}${pageSql(shape)}) `
        + `select (select coalesce(json_agg(r), '[]')::text from page r) as body, `
        + `case when (select count(*) from page) < ${limit} and (${offset} = 0 or (select count(*) from page) > 0) `
        + `then ((select count(*) from page) + ${offset})::text else (select count(*)${countBody})::text end as total`,
      params, outcome: "rows",
    };
  }
  const rows = headOnly ? "null" : `(select coalesce(json_agg(r), '[]')::text from (select ${fields.join(", ")}${body}${orderSql(source, shape.order)}${pageSql(shape)}) r)`;
  return { sql: `select ${rows} as body, ${counted ? `(select count(*)${countBody})::text` : "null"} as total`, params, outcome: "rows" };
}

function relationOf(known: Catalog, name: string): Relation {
  const relation = known.relations.get(name);
  if (!relation) throw new UnknownName(404, "PGRST205", `Could not find the table 'public.${name}' in the schema cache`);
  return relation;
}

function returned(known: Catalog, relation: string, query: URLSearchParams, params: Params, next: () => string) {
  const items = selected(query);
  const alias = next();
  const source: Source = { alias, columns: relationOf(known, relation).columns, label: relation };
  const built = build(known, source, relation, items, emptyShape(), params, next);
  const needed = new Set<string>();
  for (const item of items) {
    if (item.kind === "embed") relate(known, relation, item).mine.forEach(column => needed.add(column));
    else if (item.name === "*") source.columns.forEach((_, name) => needed.add(name));
    else needed.add(item.name);
  }
  return {
    returning: ` returning ${[...needed].map(name => `${ident(relation)}.${ident(name)}`).join(", ")}`,
    rows: `(select coalesce(json_agg(r), '[]')::text from (select ${built.fields.join(", ")} from changed ${alias}${built.joins.join("")}${whereSql(built.where)}) r)`,
  };
}

function writePlan(known: Catalog, relation: string, method: string, query: URLSearchParams, prefer: string, body: string, counted: boolean): Plan {
  const params = new Params(), next = counter();
  const { columns, primaryKey } = relationOf(known, relation);
  const wanted = prefer.includes("return=representation");
  const table = `public.${ident(relation)}`;
  let statement: string;
  if (method === "POST") {
    const parsed = JSON.parse(body) as Record<string, unknown> | Record<string, unknown>[];
    const rows = Array.isArray(parsed) ? parsed : [parsed];
    const names = query.has("columns") ? splitTop(query.get("columns") ?? "").map(unquote) : Object.keys(rows[0] ?? {});
    if (!rows.length) return { sql: "select '[]' as body, null as total", params, outcome: wanted ? "rows" : "none", created: true };
    checkColumns(relation, columns, names);
    const list = names.map(ident).join(", ");
    statement = names.length
      ? `insert into ${table} (${list}) select ${list} from json_populate_recordset(null::${table}, ${params.text(JSON.stringify(rows))}::json)`
      : `insert into ${table} default values`;
    const resolution = /resolution=(merge|ignore)-duplicates/.exec(prefer)?.[1];
    if (resolution) {
      const target = query.has("on_conflict") ? splitTop(query.get("on_conflict") ?? "").map(unquote) : primaryKey;
      statement += ` on conflict (${target.map(ident).join(", ")}) ${resolution === "ignore" ? "do nothing" : `do update set ${names.map(name => `${ident(name)} = excluded.${ident(name)}`).join(", ")}`}`;
    }
  } else {
    const source: Source = { alias: ident(relation), columns, label: relation };
    const where = conditions(source, readShape(query), params);
    if (!where.length) throw new RequestError(400, "21000", `${method === "PATCH" ? "UPDATE" : "DELETE"} requires a WHERE clause`);
    if (method === "DELETE") statement = `delete from ${table}${whereSql(where)}`;
    else {
      const names = Object.keys(JSON.parse(body) as Record<string, unknown>);
      checkColumns(relation, columns, names);
      if (!names.length) return { sql: "select '[]' as body, '0' as total", params, outcome: wanted ? "rows" : "none" };
      statement = `update ${table} set ${names.map(name => `${ident(name)} = b.${ident(name)}`).join(", ")} from (select * from json_populate_record(null::${table}, ${params.text(body)}::json)) b${whereSql(where)}`;
    }
  }
  const created = method === "POST";
  if (!wanted) return { sql: counted ? `with changed as (${statement} returning 1) select null as body, (select count(*) from changed)::text as total` : statement, params, outcome: "none", created };
  const { returning, rows } = returned(known, relation, query, params, next);
  return { sql: `with changed as (${statement}${returning}) select ${rows} as body, ${counted ? "(select count(*) from changed)::text" : "null"} as total`, params, outcome: "rows", created };
}

function checkColumns(relation: string, columns: Map<string, string>, names: string[]) {
  const unknown = names.find(name => !columns.has(name));
  if (unknown !== undefined) throw new UnknownName(400, "PGRST204", `Could not find the '${unknown}' column of '${relation}' in the schema cache`);
}

function chooseRoutine(known: Catalog, name: string, names: string[]): Routine {
  const candidates = (known.routines.get(name) ?? []).filter(routine => {
    const accepted = new Set(routine.args.map(arg => arg.name));
    return names.every(arg => accepted.has(arg)) && routine.args.slice(0, routine.required).every(arg => names.includes(arg.name));
  });
  const [routine] = candidates;
  if (!routine) throw new UnknownName(404, "PGRST202", `Could not find the function public.${name}(${names.join(", ")}) in the schema cache`);
  if (candidates.length > 1) throw new RequestError(300, "PGRST203", `Could not choose the best candidate function between: ${name}`);
  return routine;
}

function callPlan(known: Catalog, name: string, query: URLSearchParams, body: string, counted: boolean, headOnly: boolean): Plan {
  const given = JSON.parse(body || "{}") as Record<string, unknown>;
  const names = Object.keys(given);
  const routine = chooseRoutine(known, name, names);
  const params = new Params(), next = counter();
  const used = routine.args.filter(arg => names.includes(arg.name));
  const input = used.length ? `json_to_record(${params.text(JSON.stringify(given))}::json) as a(${used.map(arg => `${ident(arg.name)} ${arg.type}`).join(", ")}), lateral ` : "";
  const call = `public.${ident(name)}(${used.map(arg => `${ident(arg.name)} => a.${ident(arg.name)}`).join(", ")})`;
  if (routine.result === "void") return { sql: `select 'null' as body, null as total from ${input}${call} v`, params, outcome: "none" };
  if (routine.result === "scalar") {
    const value = routine.set ? "coalesce(json_agg(v.v), '[]')::text" : "coalesce(json_agg(v.v) -> 0, 'null')::text";
    return { sql: `select ${value} as body, null as total from ${input}${call} v(v)`, params, outcome: "value" };
  }
  const shape = readShape(query);
  const source: Source = { alias: next(), columns: routine.columns, label: name };
  const { fields, where } = build(known, source, null, selected(query), shape, params, next);
  const from = ` from ${input}${call} ${source.alias}${whereSql(where)}`;
  if (!routine.set) return { sql: `select coalesce(json_agg(r) -> 0, 'null')::text as body, null as total from (select ${fields.join(", ")}${from}) r`, params, outcome: "value" };
  const rows = headOnly ? "null" : `(select coalesce(json_agg(r), '[]')::text from (select ${fields.join(", ")}${from}${orderSql(source, shape.order)}${pageSql(shape)}) r)`;
  return { sql: `select ${rows} as body, ${counted ? `(select count(*)${from})::text` : "null"} as total`, params, outcome: "rows" };
}

const STATUS: [RegExp, number][] = [
  [/^PT(\d{3})$/, 0], [/^42501$/, 403], [/^(42883|42P01)$/, 404], [/^(23503|23505)$/, 409], [/^(0L|0P|28)/, 403], [/^25006$/, 405], [/^21000$/, 400],
  [/^(09|40|53|54|55|57|58|F0|HV|XX|2[5D]|38|39|3B)/, 500], [/^08/, 503],
];

function statusOf(code: string) {
  for (const [pattern, status] of STATUS) {
    const match = pattern.exec(code);
    if (match) return status || Number(match[1]);
  }
  return 400;
}

const failure = (status: number, code: string, message: string, details: string | null, hint: string | null) => Response.json({ code, message, details, hint }, { status });

type Row = { body: string | null; total: string | null };

function answer(plan: Plan, row: Row | undefined, request: { single: boolean; head: boolean }): Response {
  const headers = new Headers({ "content-type": "application/json; charset=utf-8" });
  if (row?.total != null) headers.set("content-range", `*/${row.total}`);
  if (plan.outcome === "none") return new Response(null, { status: plan.created ? 201 : 204, headers });
  if (request.head) return new Response(null, { status: 200, headers });
  let body = row?.body ?? "null";
  if (request.single && plan.outcome === "rows") {
    const rows = JSON.parse(body) as unknown[];
    if (rows.length !== 1) return failure(406, "PGRST116", "Cannot coerce the result to a single JSON object", `The result contains ${rows.length} rows`, null);
    body = body.replace(/^\s*\[/, "").replace(/\]\s*$/, "");
  }
  return new Response(body, { status: plan.created ? 201 : 200, headers });
}

const timeoutOf = (known: Catalog, name: string) => known.routines.get(name)?.find(routine => routine.timeout)?.timeout ?? null;

const isDatabaseError = (error: unknown): error is postgres.PostgresError => error instanceof Error && "severity_local" in error;

async function execute(url: string, identity: Identity, plan: Plan, signal: AbortSignal | null | undefined) {
  signal?.throwIfAborted();
  const sql = pool(url, identity);
  if (plan.timeout) return sql.begin(async tx => {
    await tx`select set_config('statement_timeout', ${plan.timeout ?? ""}, true)`;
    return tx.unsafe<Row[]>(plan.sql, plan.params.values);
  });
  const query = sql.unsafe<Row[]>(plan.sql, plan.params.values, { prepare: true });
  const cancel = () => query.cancel();
  signal?.addEventListener("abort", cancel, { once: true });
  try { return await query; }
  catch (error) { signal?.throwIfAborted(); throw error; }
  finally { signal?.removeEventListener("abort", cancel); }
}

export function databaseFetch(url: string, identity: Identity): typeof fetch {
  return async (input, init) => {
    const address = new URL(input instanceof Request ? input.url : String(input));
    const method = init?.method ?? "GET";
    const headers = new Headers(init?.headers);
    const prefer = headers.get("prefer") ?? "";
    const request = { head: method === "HEAD", single: headers.get("accept")?.includes("vnd.pgrst.object") ?? false };
    const counted = /count=(exact|planned|estimated)/.test(prefer);
    const [name = "", routine] = address.pathname.replace(/^.*\/rest\/v1\//, "").split("/").map(decodeURIComponent);
    const body = typeof init?.body === "string" ? init.body : "";
    const plan = (known: Catalog): Plan => routine ? { ...callPlan(known, routine, address.searchParams, method === "POST" ? body : JSON.stringify(Object.fromEntries(address.searchParams)), counted, request.head), timeout: timeoutOf(known, routine) }
      : method === "GET" || request.head ? readPlan(known, name, address.searchParams, counted, request.head)
      : writePlan(known, name, method, address.searchParams, prefer, body, counted);
    try {
      let planned: Plan;
      try { planned = plan(await catalog(url)); }
      catch (error) {
        if (!(error instanceof UnknownName)) throw error;
        planned = plan(await catalog(url, true));
      }
      const [row] = await execute(url, identity, planned, init?.signal);
      return answer(planned, row, request);
    } catch (error) {
      if (error instanceof RequestError) return failure(error.status, error.code, error.message, null, null);
      if (isDatabaseError(error)) return failure(statusOf(error.code), error.code, error.message, error.detail ?? null, error.hint ?? null);
      throw error;
    }
  };
}
