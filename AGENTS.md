# AGENTS.md

Moneo is an open-source personal-finance app you run on your own computer. One owner imports statements or syncs a bank, tracks accounts and wealth, plans spending, and asks about their money in chat, artifacts and voice calls.

Moneo ships two ways from this one codebase: the desktop app (`desktop/`, Electron, what most owners install) and the source installation (`npm run setup` + Docker). Every change must work in both.

Stack: Next.js 16 + React 19 + TypeScript. The backend is Postgres and a folder of files, nothing else: Postgres in Docker for the source installation (`docker-compose.yml`), as a bundled native process in the desktop app (`desktop/src/backend/`). The app talks to it in-process: `lib/db/engine.ts` answers the supabase-js query API with SQL as the right database role, so row-level security applies to every query. Drizzle schema, Workflow (local world) for durable jobs, Vitest and Playwright, and the Vercel AI SDK, paid by the owner's ChatGPT plan or an API key.

These are defaults. The developer's instructions override them; if a rule conflicts with the task, say so and ask.

## Non-negotiables

- **Local-first.** Everything listens on `127.0.0.1`; optional phone access is Tailscale forwarding to it (`lib/phone-access.ts`). Data leaves the machine only for services the owner set up (AI provider, Enable Banking, Scalable). Besides its own release check, Moneo reads one public file unasked: the European Central Bank's exchange rates, only when more than one currency is in use, with nothing about the owner in the request, and with a switch to turn it off (`lib/exchange-rates.ts`). New features must work fully offline from the cloud except those calls.
- **One owner, no accounts.** Whoever reaches Moneo on this computer or the owner's Tailscale devices is the owner (`lib/session.ts`); `proxy.ts` refuses every other address and cross-site writes. There is no sign-up or sign-in screen. Private access from the owner's own Tailscale devices needs no login; anything public must add one first.
- **Financial truth comes from code and data, never from AI guesses.** Money is integer minor units (`bigint`) with an explicit currency. The AI explains and proposes; every write it suggests is a card the owner accepts, except the writes below.
- **Three AI writes skip cards.** The organizer applies high- and medium-confidence category and merchant labels itself, marked as AI (`organized_by = 'ai'`), listed with every other AI decision and undoable; they never become owner rules or owner corrections. The chat tool `transactions_setCategory` sets the category the owner named for the exact transaction they named, audited and undoable. The chat tool `shared_split` splits a booked transaction with people only when that transaction was pinned in the owner's authenticated request context and every person and amount resolves exactly, audited and undoable from the transaction; in a voice call it prepares a draft and `shared_split_confirm` applies it only on explicit confirmation of the exact names, amounts, version and draft read back. Every other write by Moneo's own AI is a card. Chat and voice never allocate a payback: it stays pending in Needs attention until the owner confirms it there.
- **Asking to change the app's look applies at once.** Theme, sidebar, page sections and the owner's own pages (`lib/customize/`) change without a card, are kept as versions and can be undone. They never touch financial data, and sections that carry a safety question can move but not hide.
- **Agents over MCP do what the owner allowed.** Each connection has one access level: Read, Read and suggest (every write is an Inbox card) or Read and write (writes apply at once, because the owner chose that). Direct writes use the app's own functions with versions and request ids, and are recorded in `mcp_activity` with their undo. No level can place or cancel a Scalable order, allocate a payback or read a data scope the owner turned off for AI.
- **History is kept.** Preserve source records, corrections, history and undo when changing financial data flows.
- **Open source.** No secrets, private statements or personal data in the repo (`npm run check:privacy` runs before tests and lint).

## How to work

1. **Think before coding.** State your assumptions. If a request has more than one reading, name them and ask instead of picking silently. If a simpler approach exists, say so.
2. **Simplicity first.** Write the least code that solves the problem: no speculative features, options or single-use abstractions. Prefer existing utilities and dependencies, and Zod for validating user and external input. Would a senior engineer call it overcomplicated? Then simplify.
3. **Surgical changes.** Touch only what the task needs and match the nearby style. Remove what your own change made unused; mention unrelated dead code instead of deleting it.
4. **Never write a comment.** Put the meaning in a name, a type, a test or a lint rule; if a comment would defend a workaround, fix the cause instead. `npm run lint` rejects comments (`moneo/no-comments` in `eslint.config.mjs`) except tool directives such as `eslint-disable-next-line <rule> -- reason`.
5. **Corrections become checks.** When a review correction could recur, enforce it with a lint rule, a type or a test whose error message says what to do instead. Add a line here only when it needs human judgment.
6. **Fix the class, not the case.** Trace a failure to the first place the system went wrong and fix it there, so every similar case is fixed with it. A guard, a retry, a swallowed error or a special case at the place it showed up hides the fault. When the assistant in the app cannot do something, give it the tool, data or scope it lacks; never add a sentence to its system prompt (`lib/ai/provider.ts`, `lib/ai/voice-*`) that names one request, keyword or example.
7. **Goal-driven.** Turn the task into checks you can run, then loop until they pass. A bug fix starts by reproducing the failure; see Tests for when that becomes a kept test. Purely visual changes get before/after screenshots instead (skill `verify-ui`).

## Safety

- Never run tests or experiments against the owner's backend (`.env`, Docker project `moneo`, app on port 3000). Tests use the separate test backend below, as its QA user or disposable users they create and remove.
- Never delete the `moneo` Docker volumes (`docker compose down -v`) or drop its database: that is the owner's financial history. The test backend is disposable: `docker compose -p moneo-qa down -v` then `npm run setup -- --qa` starts it fresh.
- Never change `JWT_SECRET`, `POSTGRES_PASSWORD` or `BANK_TOKEN_ENCRYPTION_KEY` in an existing `.env`; keys, sessions and stored bank and ChatGPT tokens stop working.
- Never commit `.env*` (except `.env.example`), `.data/`, `e2e/.auth.json` or `.qa/`.
- Only kill processes you started, or ones you verified by port and working directory. Never kill by name.
- Real AI, bank and Scalable calls cost money or count against limits (PSD2 allows about 4 background bank fetches a day). Mock them in tests unless the task is to check the real service.

## Hit every surface

Before calling a feature done, check where else it shows up:

- `FEATURES.md` (generated by `npm run feature-map`) lists every page, chat tool, voice route, widget, palette command, background job and undo path; find the feature's other entry points there.
- Pages and their mobile layout, light and dark.
- Agent tools over MCP: a chat read tool added to `lib/ai/read-tools.ts` reaches MCP by itself, unless an area already covers it (`COVERED_BY_AREAS` in `lib/mcp/tools.ts`); a new write needs a tool in `lib/mcp/areas/`.
- Chat tools and the system prompt in `lib/ai/provider.ts`, artifacts, and the voice call (`lib/ai/voice-*`).
- Home widgets and the command palette.
- Background jobs (`lib/scheduler.ts`, `workflows/`) and imports from files, banks and Scalable.
- The desktop app: see Desktop app below.
- The reverse path: undo, reset all data, reconnect, disconnect.
- Docs: `README.md` for anything the owner sets up or runs, the landing page in `docs/` when a headline feature or install step changes, `.env.example` for new variables. Deferred work goes in GitHub issues.

## Commands

Use npm (`package-lock.json` is authoritative).

- Install: `npm ci`
- Backend: `npm run setup` (writes `.env` secrets, starts Docker, applies migrations, creates the owner; safe to rerun)
- Dev: `npm run dev` (http://localhost:3000)
- Feature map: `npm run feature-map` regenerates `FEATURES.md`
- Unit: `npm test` · Lint: `npm run lint` · Build: `npm run build` · Bundle budget: `npm run check:bundle` (after a build)
- Database: `npm run test:db` (needs the backend from `npm run setup`) · `npm run db:types` regenerates `lib/database.types.ts` after a migration (needs the test backend)
- E2E: `npm run test:e2e` (see `e2e/README.md`)
- Desktop: `node scripts/desktop/fetch-backend.mjs --platform <win-x64|mac-arm64|mac-x64|linux-x64>` once, then `npm run desktop:build`, `npm run desktop:dev`, `npm run desktop:dist` and `npm run desktop:smoke` (drives the packaged app)
- Desktop release: push a `v*` tag matching `desktop/package.json`, then publish the drafted release (`desktop/README.md` → Releasing). Never tag or publish unasked.

## Test backend

Everything that needs a database or a running app is tested against `moneo-qa`, never the owner's setup:

- **Backend:** Docker project `moneo-qa` (port 54522), secrets in the git-ignored `.env.qa` (one shared copy in `~/.moneo/qa.env`, so every worktree uses the same stack). Create, upgrade or copy it into a new worktree with `npm run setup -- --qa`; then `npm run qa:auth` creates the QA user and saves `e2e/.auth.json`.
- **App:** `npm run qa:server` runs this checkout on http://localhost:3100 against `.env.qa`, building into `.next-qa` (`QA_PORT=<port>` for another port), with bank access off and a placeholder AI key that every provider rejects, so nothing costs money. `npm run test:e2e` starts it on its own and refuses to run against any server that would sign tests in as the owner.
- **Screenshots:** `npm run qa:shots -- <label> home money/transactions` saves each page in light, dark and mobile to `.qa/shots/<label>/` and fails on a console error or a failed request (skill `verify-ui`).
- **Reset:** `npm run qa:reset` empties the QA workspace. Each spec should still set up the state it needs rather than rely on what earlier runs left behind.
- `npm run test:db` and the `supabase/tests/*.mjs` scripts read `.env.qa` only.
- A nightly run (`npm run qa:nightly`, see `e2e/README.md`) runs every spec twice and keeps the issue "Nightly browser suite is failing" up to date; fix what it lists before adding new specs.

## Desktop app

The Electron app (`desktop/README.md`, `desktop/src/backend/README.md`) runs the same Next.js server as a standalone build next to its own Postgres. There is no Docker, Node.js, terminal or `.env` on the owner's machine, so:

- **Settings the owner needs go in the app**, not in `.env`. `desktop:build` unsets every `NEXT_PUBLIC_*` and fails if a local address is baked in; desktop-only behaviour reads `MONEO_DESKTOP_*` at runtime.
- **Migrations run on the owner's existing database** at the next start, after an automatic `pre-upgrade` backup (`desktop/src/backend/migrations.ts`). They must work without the extensions the bundle lacks: supautils, pg_graphql, pg_net, pg_cron, pgsodium/vault, pg_stat_statements, realtime, and uuid-ossp on Windows.
- **The app lives on `http://localhost:47300`** (or the port saved in `shell.json`), not 3000. Get addresses from the request or from `appUrl()`, `loopbackUrl()` and `appPort()` in `lib/env.ts`; lint rejects a hard-coded 3000.
- **Sign-ins open in the system browser** and return through the loopback callbacks; the result reaches the window through `lib/desktop-bridge.ts` and `desktop/src/bridge.ts`. The window opens only Moneo's own pages and allows only the microphone and copying.
- **Files the server reads at runtime** by a dynamic path need `/*turbopackIgnore: true*/`, or the standalone build traces source files and `desktop:build` fails.
- **A new backend service, native module or data folder** must be added to `fetch-backend.mjs`, the start order, backup and restore, and the packaged files in `electron-builder.config.cjs`.
- **Keep the security fuses** (RunAsNode, `NODE_OPTIONS` and `--inspect` off; asar integrity on); `desktop:smoke` reads them back.
- Never test against the owner's installed app or its user-data folder; set `MONEO_DESKTOP_HOME` to a scratch folder.

The Desktop workflow builds and smoke-tests every platform on pull requests that touch `desktop/`, `scripts/desktop/`, `next.config.ts`, `package*.json` or `supabase/migrations/`.

## Project map

- `app/` — App Router pages, route handlers, server actions
- `components/` — shared UI
- `lib/finance/` — deterministic financial logic
- `lib/ai/` — models, chat tools, ChatGPT sign-in (`chatgpt.ts`), voice
- `lib/mcp/` — the MCP server for the owner's own agents: one module per area in `areas/`, sign-in and tokens, access levels, activity and undo; served at `/api/mcp`
- `lib/db/` — the in-process database and file layer behind every client
- `lib/bank/`, `lib/scalable/` — Enable Banking and Scalable Capital
- `lib/schema.ts` + `supabase/migrations/` — database schema
- `workflows/` — durable background jobs; `lib/scheduler.ts` runs the daily ones
- `docker-compose.yml`, `docker/`, `scripts/setup.mjs` — the self-hosted backend
- `e2e/` — Playwright flows; `supabase/tests/` — SQL regressions
- `desktop/` — the Electron app (`src/` main process, `src/backend/` native backend, `setup/` status window, `bootstrap/` first-run SQL); `scripts/desktop/` builds, packages and smoke-tests it; `.github/workflows/desktop.yml` runs that and drafts releases
- `docs/` — the GitHub Pages landing page (https://indkhan.github.io/Moneo/); its download button reads the latest published release

Imports go one way: `app/` → `components/` → `lib/` and `workflows/`. `lib/finance/` never imports `lib/ai/`, and Electron stays in `desktop/src`. Lint enforces all of it (`moneo/import-boundaries`); code that two layers need lives in the lower one.

## Rules and what enforces them

When a correction could recur, enforce it (skill `review-to-rule`) and add a row here. A rule with nothing in the right-hand column is only a hope.

| Rule | Enforced by |
| --- | --- |
| No comments, except exact tool directives | `moneo/no-comments` (lint, autofix) |
| `app/` → `components/` → `lib/`, `workflows/`; `lib/finance` never imports `lib/ai`; Electron only in `desktop/`; no app code in `desktop/src` | `moneo/import-boundaries` (lint) |
| The modules every page loads (`lib/auth`, `lib/settings`, `lib/safe-action`, `lib/env`) never import `lib/ai` | `moneo/import-boundaries` (lint) |
| `lib/finance` never imports `lib/auth` or `lib/settings`: callers resolve owner, settings, scopes and clock and pass plain inputs; setting types and AI scope names live in `lib/workspace-settings` | `moneo/import-boundaries` (lint) |
| Dates use the owner's time zone from Settings (detected from their device, saved on first load); no function assumes one | required `timeZone` parameters (compiler); `no-restricted-syntax` (lint) |
| No hard-coded port 3000 or app address outside `lib/env.ts` | `no-restricted-syntax` (lint) |
| Application code reads configuration through the typed Zod accessors in `lib/env.ts`, never `process.env` (only `NODE_ENV`, which Next inlines, is allowed). `scripts/`, `desktop/`, `e2e/`, `next.config.ts`, `instrumentation.ts` (needs the literal `NEXT_RUNTIME`) and tests read it directly | `moneo/no-process-env` (lint), `lib/env.test.ts` |
| Client code never calls `setTimeout` or `setInterval`; repeat with `usePolling`/`useNow` (`lib/use-polling.ts`, `lib/use-now.ts`), delay with `useTimeout`/`useDelay` (`lib/use-timeout.ts`) | `no-restricted-syntax` (lint, `app/` and `components/`) |
| Tests never wait on a real timer, skip from inside a test, read migration text, or touch port 3000 | `no-restricted-syntax` (lint) |
| AI read tools get a `ReadonlyDb` (`FinanceContext`, `ReadonlyWorkspace`): `select` only, and `rpc` only for names in its read-only list; writes go through card application (`lib/ai/agent-apply.ts`) or the organizer | `ReadonlyDb` in `lib/database.ts` (typecheck); `lib/database.test.ts` |
| One way to make a database client: `serviceDb()` for background work, `ownerDb()` for the owner (their pages and a verified MCP connection); both run on `lib/db/client.ts` | `no-restricted-imports` (lint) |
| Secret-bearing server modules (`lib/service-db.ts`, `lib/service-keys.ts`, `lib/bank/server.ts`, `lib/scalable/server.ts`) can't reach a client bundle | `import "server-only"` (Next build fails on a client import; Vitest aliases it to an empty module) |
| `/api/mcp` answers only at Moneo's own address, with a token stored as a hash, and never on the owner's browser session (`proxy.ts` skips it) | `app/api/mcp/access.test.ts`, `app/api/mcp/route.live.test.ts` (`npm run test:db`) |
| An MCP tool lists only for the access level and data scopes that allow it; a trade tool is always a `cardTool`; no tool confirms a payback or changes data sharing, models or keys; a description names only tools that exist | `mayUse` in `lib/mcp/registry.ts`, `app/api/mcp/access.test.ts` |
| Every scheduled route checks the cron secret, through `cronRoute()` | `lib/cron.test.ts` walks every route; `no-restricted-properties` (lint) |
| Nothing in `app/`, `components/`, `lib/` or `workflows/` ignores a failure without naming what handles it; no floating or misused promises; switches over unions list every case | `no-restricted-syntax`, `@typescript-eslint/no-floating-promises`, `no-misused-promises`, `switch-exhaustiveness-check` (lint) |
| No `eslint-disable` that suppresses nothing | `reportUnusedDisableDirectives` (lint) |
| Every code path returns; overrides are marked; no switch fall-through | `tsconfig.json` |
| Indexed access (`array[i]`, `record[key]`) is checked and never silenced with `!` in the folders listed in `tsconfig.indexed.json` (so far `lib/bank` and `lib/finance`, tests included). To migrate the next folder: add `<folder>/**/*.ts` to `include` there (list its tests under `exclude` if they are left for a second step), fix its errors with an early return, a default, Zod at the boundary or `defined()` in tests, and run `npm run typecheck`; `npm run lint` forbids `!` in the same folders | `npm run typecheck` (`scripts/typecheck-indexed.mjs`), `@typescript-eslint/no-non-null-assertion` for the same files (lint) |
| `SafeForm` is spaced with `gap`, never `space-x`/`space-y`: its `display: contents` fieldset swallows them | `moneo/safe-form-gap` (lint) |
| A stored preference this version cannot read never blocks sign-in | `lib/settings.test.ts` |
| The assistant's system prompt does not grow by special cases | budget in `lib/ai/provider.test.ts` |
| `lib/database.types.ts` is generated from the migrations; the typed clients (`serviceDb()`, `ownerDb()`, `Db`) check every query against it | `npm run db:types` and the CI job `database`, which fails when the file differs from a fresh generation |
| `lib/schema.ts` matches the migrated database; app and database agree on currency minor units; SQL conflicts are never raised as `40001` | `lib/schema.live.test.ts` (`npm run test:db`, CI job `database`) |
| No secrets, statements or personal data in the repo | `npm run check:privacy` (runs before test and lint) |
| `FEATURES.md` matches the registered pages, chat tools, widgets, palette, cron routes and workflows; a cron route `lib/scheduler.ts` never runs fails | `npm run check:features` (runs before lint, so CI); fix with `npm run feature-map` |
| A page's JavaScript stays within its size budget | `npm run check:bundle` |
| A test file runs in 10 seconds or less | CI, "Slowest test files" |
| Tests pass in any order, sharing one loaded app | `isolate: false` and `sequence.shuffle` in `vitest.config.mts`, reset in `vitest.setup.ts` |

## Sign-in callbacks and addresses

Each outside service sends the browser back to a different address. Keep these in mind before changing ports, hosts or remote access:

- **Sign in with ChatGPT** (`lib/ai/chatgpt.ts`): OpenAI only accepts the loopback `http://127.0.0.1:<PORT>/api/ai/chatgpt/callback`, so sign-in happens on the computer running Moneo. Tokens are stored there, so chat works from any device afterwards.
- **Enable Banking** (`lib/bank/return-listener.ts`): production apps need an `https://` redirect registered in the Enable Banking app. Moneo uses `https://localhost:3443/api/bank/callback` (a local listener with a cert from `npm run setup`), which forwards to `NEXT_PUBLIC_APP_URL`.
- **Scalable Capital** (`lib/scalable/server.ts`): dynamic client registration with `NEXT_PUBLIC_APP_URL/api/scalable/callback`. `localhost` registers freely; other hosts need Scalable's allowlist (it rejects `*.ts.net`).
- **Desktop app**: the same callbacks on the app's own port (47300 by default) instead of 3000.
- **Phone and tablet** (`*.ts.net` through Tailscale Serve): the laptop's addresses above never change. The three logins refuse to start from a remote device (`lib/remote-device.ts`) and say to use the computer; everything else, including sync, works from there.
- **Voice** (dictation and calls) runs only on the owner's OpenAI API key. Without one the microphone is hidden and Call asks for the key (`lib/ai/voice-access.ts`). It needs a secure context (https or localhost) for the microphone.

## Database changes

Add a new ordered migration in `supabase/migrations/`, keep `lib/schema.ts` aligned and run `npm run db:types`. Never rewrite an applied migration. `npm run setup` applies pending ones and records them in `supabase_migrations.schema_migrations`. For other Supabase CLI commands use `npx supabase ... --db-url "$DATABASE_URL"` (from `.env`).

## Tests

A test earns its place by failing when real behaviour breaks. Before writing one, name the bug it would catch.

- **Write tests for** money math, imports and undo, auth, RLS and AI scopes, concurrency, and bugs that actually happened (name the PR or issue).
- **Don't write tests that** assert UI copy or labels, grep source or migration files, mirror the implementation, or need more than about three `vi.mock`s to run. Test the `lib/` function instead.
- Check each test against two imagined edits. Break the behaviour (a wrong value, a skipped or doubled effect): the test must fail. Restructure the internals without changing any result: the test must still pass. Rewrite or delete a test that misses either. Take the expected value from the requirement, never from a run of the code, and never assert on data the test built itself.
- One test per behaviour. Don't add a test per requirement or per audit finding; if an existing test covers the failure, extend it.
- `npm test` must pass with no `.env`, no Docker and no network. Anything that needs the database is a `*.live.test.ts`.
- Use fake timers or controlled promises, never real waits. Mock AI, bank and Scalable; real calls are opt-in only.
- Test files share one loaded app (`isolate: false`) and run in random order. `vitest.setup.ts` puts back timers, env, globals, spies, loaded modules and `process.env` after each file; anything else a test changes (a fixture object, a file, a module's own state) it resets in `beforeEach`. A test never relies on what an earlier test left behind. For a module that keeps state, take a fresh copy per test with `vi.resetModules()` and `await import()`. A failure seen only in some orders is such a leak: rerun with the printed seed (`--sequence.seed=<n>`) and fix it.
- Browser specs are for whole user journeys, not single links or labels. Add a spec only when no existing journey can take the check.
- When you remove a feature, remove its tests. Never delete or skip a failing test just to get green: fix the cause, or ask.
- If a pointless test lands, find out why the agent wrote it and fix the guidance here.

Run the smallest relevant test while iterating. Before finishing, run `npm test`, `npm run lint` and `npm run typecheck`; add `npm run build` for app, config or build changes, and Playwright for changed user flows. CI runs the same checks on every pull request, and `npm run test:db` against a fresh test backend.

## Commits and pull requests

- Break the work into steps and commit each one; a big task is several commits.
- Write commit messages in plain language: what changed and why.
- Deferred work gets their issue created on github.
- Stacked PRs: before merging a PR that another open PR is based on, change the dependent PR's base to `main`; deleting the merged branch otherwise closes it.
- Every PR that changes code has a **Speed** section: how long the app takes to open and how long the changed action takes, before and after (skill `measure-speed`). If something got slower, the change caused it: fix it before opening the PR, or say why it cannot be faster and ask. Docs-only PRs write "No runtime change".
- A PR that changes what the owner sees embeds its screenshots and recordings in the description (skill `verify-ui`). A path to a local folder is not enough.
- Long agent prompts and plans don't get committed; if guidance must persist, put the rule in AGENTS.md.
- suggest edits in agents.md if there was something that is changed or needs to be there in agents.md but only suggest when it is actually needed dont suggest just for suggesting.(only for prs)

## Context

Read only what the task needs: `.env.example` for environment names, `e2e/README.md` for browser tests, `supabase/tests/README.md` for SQL checks.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
