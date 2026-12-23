# Moneo Desktop native backend

One process: PostgreSQL, on `127.0.0.1`, started and stopped by `index.ts`. The app's server talks to it
directly (`lib/db/`), and files are ordinary files in `files/`. The binaries come from
`node scripts/desktop/fetch-backend.mjs` (pinned versions and SHA-256 in that script) and land in
`desktop/.build/` (in a package, `resources/`).

## Home folder

| Path | What |
| --- | --- |
| `config.json` (0600) | generated secrets, preferred database port, setup state |
| `postgres/` | the cluster (`initdb -U supabase_admin`, UTF8, ICU en-US, scram-sha-256) |
| `files/` | imported statements, chat attachments and log audio, as `<kind>/<workspace>/<file>` |
| `data/`, `workflow/` | `MONEO_DATA_DIR`, `WORKFLOW_LOCAL_DATA_DIR` for the app |
| `backups/<time>-<reason>/` | `database.dump` (pg_dump -Fc), `files/`, `config.json`, `manifest.json` |
| `logs/` | `backend.log`, `postgres/` |

## After a crash or force-quit

`pg_ctl` starts Postgres outside the app's process tree, so it keeps running. At the next start, a
`postmaster.pid` whose PID is alive and is a `postgres` executable from this bundle (or one whose command
line names this data folder) is stopped with `pg_ctl stop -m fast`; any other PID there means the file is
stale and it is deleted.

## Start order

1. Postgres (`initdb` on first run, otherwise the recovery above), via `pg_ctl`.
2. First run only: `desktop/bootstrap/*.sql` as `supabase_admin`, then the passwords.
3. Refuses to go on if the database has a migration newer than the bundled ones. With pending migrations
   (or another bundled Postgres) on an existing database: an automatic `pre-upgrade` backup (the newest 5
   automatic backups are kept).
4. `supabase/migrations` exactly like `scripts/setup.mjs` (same `supabase_migrations.schema_migrations`, one
   transaction per file), then the owner's row in `auth.users` if it is missing.
5. Once, after updating from a Moneo that ran a file server: `storage/` becomes `files/` (`stored-files.ts`).

The app's Next server does not wait for this: `startBackend` hands over its environment (`onEnv`) once the
port is chosen, before step 1, so the server boots alongside. It holds its background work (Workflow
recovery, the scheduler, the bank return listener) until the main process posts `moneo:backend-ready`
after step 5 (`instrumentation-node.ts`). Each step's duration is in `logs/backend.log`.

## Differences from the Docker database

- **No supautils, pg_graphql, pg_net, pg_cron, pgsodium/vault, pg_stat_statements, realtime.** Moneo does not
  call these extensions. **uuid-ossp** is created only where the bundled PostgreSQL has it (not on Windows).
- **supautils' policy grants.** In the image, supautils lets `postgres` create and drop policies and triggers on
  `auth.*`/`storage.*` tables it does not own, which older migrations need. During Moneo's own migrations only,
  `postgres` is granted `supabase_auth_admin` and `supabase_storage_admin` (`inherit true, set false`); the grant
  is revoked right after, and at every start in case a crash interrupted it. `postgres` otherwise keeps the
  image's attributes: `NOSUPERUSER BYPASSRLS`.
- **MSVC runtime on Windows.** `vcruntime140.dll`, `vcruntime140_1.dll` and `msvcp140.dll` ship app-local in
  `postgres/bin`, taken from Microsoft's signed VC_redist.x64 14.44.35211.0 and pinned by SHA-256 in
  `fetch-backend.mjs`, so no vc_redist install is needed.
- Postgres settings follow the image where they change results (`timezone = UTC`, `extra_float_digits = 0`,
  `row_security = on`, english text search); `jit = off`, no replication, logs rotate daily for a week.
