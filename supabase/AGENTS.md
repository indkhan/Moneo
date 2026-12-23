# Database

- A change is a new file in `supabase/migrations/`, then `lib/schema.ts`, then `npm run db:types`. Never edit a migration that has been released.
- It runs on the owner's real history at their next start, after an automatic backup. Write it for a database with years of rows and odd data.
- The desktop database has no supautils, pg_graphql, pg_net, pg_cron, pgsodium, vault, pg_stat_statements or realtime, and no uuid-ossp on Windows.
- Name tables with their schema (`public.x`) in views and functions: the tests replay migrations in a renamed one.
- The app is its own database client (`lib/db/engine.ts`): it answers the supabase-js query API with SQL as the right role, so row-level security holds for every query. `ownerDb()` is the owner; `serviceDb()` is background work and must filter by workspace itself.
- Never raise a conflict as `40001`; that code means "retry me".
- `npm run test:db` replays every migration and runs `supabase/tests/` against the QA backend.
