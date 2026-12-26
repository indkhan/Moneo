export const CATALOG_CACHE_FILE = "catalog-cache.json";

export const CATALOG_SQL = `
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
