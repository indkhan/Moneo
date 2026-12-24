---
name: garden
description: Weed the codebase so the next agent copies good code, and make each weed impossible to grow back. Use when asked to "garden", "clean up" or "reduce slop", when the owner corrects a mistake or says "always" or "never", when the same fix is needed twice, or after many merged changes.
---

# Garden

A weed is anything found twice. Look with evidence:

- Fixed again: `git log --since="1 month" --format=%s`, reverts, review comments, the issue "Nightly browser suite is failing".
- Written again: `git grep -hoE "^(export )?(async )?(const|function) [a-zA-Z]+ ?(= ?(async )?\(|\()" -- app components lib workflows | sort | uniq -c | sort -rn | head -40`
- Waved through: `eslint-disable`, `@ts-expect-error`, and the counts in `eslint-suppressions.json`, which only go down.
- Dead: `npm run check:unused`, and tests that pass with the feature broken.
- Text: every guide, skill and system prompt line. Restates the code: delete it. Can be checked: make it a check, then delete it. A judgment no tool can make: keep it short.

Then, for the one that costs most:

1. Choose the one way that stays, move every caller and delete the rest. Compare the copies first: where they differ, one of them is a bug.
2. Make the old way fail, as high as possible: a design that cannot express it, a type, a lint rule whose message names what to use, a property test (`lib/property-check.ts`).
3. Put the old line back and watch it fail.
4. One weed, one commit. A change in behaviour is a bug fix and says so.

For a flow with states (import, bank connect, orders, paybacks), list the states and transitions from the code, look for a path that breaks a rule, and replay it as a test.
