# Moneo

A personal-finance app one owner runs on their own computer: statements and bank sync in, accounts, wealth, plans and answers out. It ships twice from this one codebase, and every change must work in both: the **desktop app** (`desktop/`, Electron, what most owners install) and the **source installation** (`npm run setup`, Docker). The backend is Postgres and a folder of files, nothing else.

These are defaults. The developer's word overrides them; when a rule fights the task, say so before breaking it.

## What Moneo promises

- **Local.** Everything listens on `127.0.0.1`; the phone reaches it through the owner's own Tailscale (`lib/phone-access.ts`). Data leaves only for services the owner set up. The two exceptions carry nothing about the owner: the release check and the European Central Bank's public rates (`lib/exchange-rates.ts`, with a switch). Everything else works offline.
- **One owner, no accounts.** Whoever reaches Moneo from this computer or the owner's Tailscale devices is the owner. Anything public must add a login first.
- **Financial truth comes from code and data, never from AI.** Money is `bigint` minor units with a currency. AI explains and proposes; what it may write without a card is listed in `lib/ai/AGENTS.md`, and nothing gets added to that list without the owner.
- **History is kept.** Source records, corrections and undo survive every change to a money flow. Every way in has a way out.
- **Fast.** A page opens at once and no change makes it slower.
- **Open source.** No secrets, statements or personal data in the repo, in commits or in screenshots.

## How to hurt the owner

1. **Touching their data.** `.env`, port 3000, port 47300, the Docker project `moneo` and the installed app's user-data folder are real and in use. Tests and experiments use the QA backend (`e2e/AGENTS.md`) or a scratch `MONEO_DESKTOP_HOME`. Never delete the `moneo` volumes, and never change `JWT_SECRET`, `POSTGRES_PASSWORD` or `BANK_TOKEN_ENCRYPTION_KEY` in an existing `.env`: stored logins stop working.
2. **Killing by name.** Stop only a process you started, or one whose port and folder you checked.
3. **Spending their money.** Real AI, bank and Scalable calls cost money or count against limits. Mock them unless the task is to check the real service.

## How to work

- Name your assumptions. If a request reads two ways, ask; if there is a simpler way, say so.
- Write the least code that solves it. Touch only what the task needs, and remove what your change left unused.
- **Fix the class, not the case.** Go to the first place it went wrong. A guard, a retry or a special case where it showed up hides the fault.
- **Every weed becomes a rule.** The next agent copies what it finds, so existing code is the strongest instruction here. When something goes wrong twice, make it impossible: a better design, a type, a lint rule or a test, in that order (skill `review-to-rule`). Prose, here or in a system prompt, is the last resort.
- **Leave one way to do each thing.** Before writing a helper, look for it. When you add a better way, move every caller and delete the old one in the same change.
- No comments. Put the meaning in a name, a type or a test.

## Hit every surface

The usual defect is a change that works where you looked and is missing elsewhere. `FEATURES.md` (generated) lists every page, chat tool, voice route, widget, palette command, job and undo. Check:

- The page on desktop and phone, light and dark, with no data and with a lot.
- Chat, voice, artifacts and the agents over MCP: a write needs its tool in `lib/mcp/areas/`; a read tool in `lib/ai/read-tools.ts` reaches MCP by itself.
- Today's cards, the command palette, and what the owner can rearrange (`lib/customize/registry.ts`).
- Imports from files, banks and Scalable, and the background jobs.
- The reverse: undo, remove, reconnect, reset all data.
- The desktop app: a setting goes in the app, never in `.env`.
- `README.md` and `docs/index.html` when setup or a headline feature changes.

## Prove it

- `npm run check` runs lint, types, dead code, guides and unit tests side by side and prints only what failed. A check's message says what to do instead; follow it rather than disabling it.
- Add `npm run test:db` for a migration or a query, `npm run build` and `npm run check:bundle` for config or dependencies, and the matching `e2e/` journey for a changed flow.
- Anything the owner sees: drive it in the QA app and look at the pictures (skill `verify-ui`).

### Tests

- A test earns its place by failing when real behaviour breaks. Write them for money math, imports, undo, access, concurrency and bugs that happened. Zero new tests is a fine answer.
- Try two imagined edits: break the behaviour and it must fail; restructure the code and it must still pass. Expected values come from the requirement, never from a run of the code.
- Never assert copy, read source or migration text, or mock more than about three modules. Extend an existing test or browser journey before adding one.
- `npm test` passes with no `.env`, Docker or network; what needs the database is a `*.live.test.ts`. Files share one loaded app and run in random order: reset what you change in `beforeEach`.
- Never delete or skip a failing test to get green.

## Commits and pull requests

- Commit each step, in plain language: what changed and why. Deferred work becomes a GitHub issue; plans and research notes stay out of the repo.
- A PR says the problem, the fix and the proof. It embeds before and after pictures of what the owner sees (skill `verify-ui`) and has a **Speed** section (skill `measure-speed`; docs-only PRs write "No runtime change").
- Before merging a PR that another one is based on, point the other at `main`.
- Never tag or publish a release unasked.

## Read before you work in

| Area | Guide |
| --- | --- |
| Pages, components, styles | `app/AGENTS.md` |
| Assistant, chat tools, voice, MCP | `lib/ai/AGENTS.md` |
| Banks, Scalable, sign-ins, ports, phone | `lib/bank/AGENTS.md` |
| Schema, migrations, queries | `supabase/AGENTS.md` |
| QA backend, browser tests | `e2e/AGENTS.md` |
| Desktop app | `desktop/AGENTS.md` |

Keeping this healthy is a job of its own: skill `garden`.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
