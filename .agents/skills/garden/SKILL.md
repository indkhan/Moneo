---
name: garden
description: Tend the codebase so the next agent copies good code. Find what keeps going wrong or keeps being rewritten (repeated fixes, copied helpers, lint suppressions, dead code, stale guides), remove it everywhere and add the check that stops it growing back. Use when asked to "garden", "clean up", "weed" or "reduce slop", after a stretch of many merged changes, or when an instruction file has grown.
---

# Garden

Agents treat the code they find as precedent. One workaround becomes the house style within days, so the work is to pull the weed and close the gap it grew in. One correction from the owner is skill `review-to-rule`; this is the sweep.

## Look

Collect evidence before changing anything. A weed is something you find at least twice.

- **Fixed again:** `git log --since="1 month" --format=%s` for reverts and for several fixes in one area, the open review comments, and the issue "Nightly browser suite is failing".
- **Written again:** helpers that several files define for themselves.
  `git grep -hoE "^(async )?(const|function) [a-zA-Z]+ ?(= ?(async )?\(|\()" -- app components lib workflows | sort | uniq -c | sort -rn | head -40`
- **Waved through:** `git grep -nE "eslint-disable|@ts-expect-error"`. Each is a rule that is wrong or a design that fights it.
- **Dead:** `npm run check:unused`, dependencies nothing needs, tests that would pass with the feature broken.
- **Two ways:** two components, clients or formats for one job, or an old way kept "for now".
- **Prose:** a rule in an `AGENTS.md`, a skill or a system prompt that code could enforce, or that no longer matches the code.

## Weed

Take the one that costs most, and finish it before the next.

1. Say the rule in one sentence. If you cannot say what goes wrong without it, leave it.
2. Choose the one way that stays. Move every caller to it and delete the others.
3. Make the old way fail, in this order: a design that cannot express it, a type, a lint rule with a fix and a message that names what to use instead, a test. `moneo/one-abs-minor` in `eslint.config.mjs` is a small example.
4. Put the old line back and watch the check reject it.
5. Delete the prose the check replaced.

One weed is one commit, and the app behaves the same before and after. If it does not, that is a bug fix: give it its own commit and say so.

## Hand over

`npm run check` passes. Report what was pulled, what now stops it, and what you left standing with its count. Lines of code should go down.

Leave these for the owner to decide: removing a feature, changing what the app promises (AGENTS.md), and anything that touches stored data.
