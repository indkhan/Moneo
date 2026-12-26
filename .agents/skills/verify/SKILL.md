---
name: verify
description: Prove a Moneo change by driving the real QA app and measuring it, and put the pictures and numbers in the pull request. Use after a change to anything the owner sees or waits for, when asked "show me it works", "add screenshots" or "is it faster", and before opening a PR.
---

# Verify in the running app

1. `npm run setup -- --qa`, `npm run qa:auth` (the session lasts an hour), then `npm run qa:server` in the background. If port 3100 is taken, another checkout owns it: use `QA_PORT` and `E2E_BASE_URL`.
2. `npm run qa:shots -- after home money/transactions` photographs pages in light, dark and on a phone into `.qa/shots/after/` and fails on any console error. Shoot `before` from a worktree of the base.
3. A flow: extend the journey in `e2e/` that covers it. `npx playwright test e2e/<spec> --workers=1 --trace on --video on`.
4. Look at every picture yourself, with no data and with a lot. Check what was written and what undo restores.
5. Speed: run both checkouts with `npm run qa:server -- --production` on two ports, then `node scripts/perf-pages.mjs 5 before=http://localhost:3102 after=http://localhost:3101`. More than 10% and 50 ms slower, or more JS on a page, is a regression to fix. The desktop app: package both checkouts (`npm run desktop:build`, then `npm run desktop:dist -- --dir`) and run `npm run desktop:perf -- <Moneo-QA.exe>` on each; it reports first open, open again, memory and every tab.
6. In the PR: before and after side by side, then a **Speed** table. Pictures show QA data only and live on their own orphan branch `pr-assets/<pr>`.
