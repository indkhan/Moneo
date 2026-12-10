# People and shared money: build spec

The full, ticket-ready spec for [issue #354](https://github.com/indkhan/Moneo/issues/354). The picture version is [people-deep-dive.html](people-deep-dive.html). This PR is docs only; the build follows in three stacked PRs (section 10).

The UI says "owes you", "you owe" and "paid back". The words *claim*, *settlement* and *credit* are for code only.

## What changed from the previous version of this spec

Independent audit rounds checked the earlier design against the code and the design was reworked. The audits disputed no part of the overall shape below; each round found smaller problems where the plan met existing code, and those fixes are folded in here. A final re-audit of this version is still to run before implementation starts.

- **One running balance per person and currency**, instead of a claim per purchase that payments are allocated to. Partial payments, overpayments, netting, a third person paying, and a refund after a payback are then plain arithmetic on lines, not allocation edge cases.
- **Old IOUs are migrated, not deleted.** Deleting them would change past spending and net worth. Rows whose totals change are listed once (section 8).
- **Groups, receipt itemisation, trip close-out and pending-split intents are deferred** to follow-up issues. Monthly bills use "Same as last time" and an always-split template at the merchant.
- **One `/inbox`** page replaces the separate asking surfaces (section 6).
- **Automatic paybacks need a payment reference code, or an IBAN the owner switched on for a remembered sender.** A name plus a matching amount is never enough on its own.
- **Build order is three stacked PRs**, not one PR.

---

## 0. Decisions and principles (apply to every ticket)

| # | Decision |
|---|---|
| D1 | Spending counts in the month it happened. A friend's share is never the owner's spending. A payback is never income. |
| D2 | Each person has one running balance per currency: the sum of their split lines and entries. There are no per-purchase claims and no "which purchase did this payment cover" allocation. Person lines are never spending or income. |
| D3 | A split stated in chat or voice applies directly only under the strict gate in section 7 (server-pinned transaction, exact people). Anything else is a card. |
| D4 | The old IOU feature is migrated into people with history kept (section 8). Nothing is silently dropped. |
| D5 | Implementation ships as three stacked PRs (section 10), one commit per slice. |
| D6 | Least interruption: no pop-ups in the middle of a flow. Everything the app needs to ask goes to one `/inbox`. Silent actions carry "✓ Auto" or "✓ AI" and one-tap Undo. |
| D7 | Every write is an event with undo. Source rows never change. Money is integer minor units with an explicit currency. |
| D8 | Writes that skip cards are listed in AGENTS.md as one class and each is covered by a test that it writes one undoable event: the organizer, `transactions_setCategory`, the gated chat/voice split, the deterministic payback worker, split templates, and owner rules. |

---

## 1. Data model and locked rules

**Builds:** migration, `lib/schema.ts`, `npm run db:types`, RPCs, views, undo.

### Tables and columns

Only three new tables. Everything else reuses what exists: split sets, `correction_events`, identities and owner memory.

| Table | Columns (besides `id`, `workspace_id`, `created_at`, `version`) |
|---|---|
| `people` (new) | `name` (1–100 chars, unique case-insensitively among active people in a workspace), `reference_code` (`MON-` + 8 unambiguous characters, generated in the database, unique per workspace, matched case-insensitively as a whole token), `migrated_from_item_id` (nullable, unique), `archived_at` (only when every balance is zero) |
| `person_entries` (new) | Money no account saw: someone paid for me, a debt forgiven, an FX convert pair, a migrated opening balance. `person_id`, signed `amount_minor`, `currency_code`, `occurred_on`, optional `category_id`, `origin`, `request_id`, `undone_at`, optional `note` |
| `review_dispositions` (new, or reuse `insight_dismissals`) | `subject_key`, `until`. Holds only "Later" snoozes and shown-once items. During PR A, check whether `insight_dismissals` can hold these without an evidence hash; if it can, reuse it and drop this table. There is no per-person reminder pause in this release. |

Existing tables gain:

- `organize_identities.person_id` (nullable): set only by the owner through "Remember this sender as Ali". Allowed on `person`, `merchant` and `processor` identities; never on `own_account` or `internal`.
- `organize_identities.auto_link` (boolean, default off, never on `processor` identities): "Apply paybacks from this account automatically", per remembered sender, switchable in the person drawer.
- `organize_memory.split_template` (jsonb): modes Even or % (basis points); Me always takes the remainder. Amount mode is manual-only (section 3). `confirm_organize_memory` accepts a template-only row.
- `transaction_splits.person_id` (nullable = Me). A person line has no category.

`resolve_organize_identities` gains one guard: a row that carries an IBAN never resolves through `counterparty_name` to an identity that has a `person_id` or a split template, unless that IBAN is already one of its aliases. Such an identity never takes a new IBAN from a name-only match. (Otherwise a stranger with the same name could be linked to the wrong person.)

### Sign convention for person entries (one place, tested)

`amount_minor` is signed in the owner's direction: **positive means the person owes the owner more; negative means the person owes less, or the owner owes the person.** The balance effect is always the signed amount. Whether an entry also appears as spending is decided by its origin, encoded once in a single `personEntryPosting` mapping and tested per origin:

| Origin | Signed amount | Spending posting |
|---|---|---|
| `forgive` | −X (receivable down) | Spending X on the entry date, in the entry category (default: the latest share's category, or Gifts for a loan) |
| `paid_for_me` | −X (owner now owes the payer) | Spending X in the entry category if one is chosen |
| `stated` (lend / I owe, recorded by hand, chat or voice) | +X lend, −X I owe | Spending only if a category is chosen |
| `fx_convert` (one leg of a pair) | ∓X in its currency | None (transfer-like) |
| `opening` (IOU migration) | ±X | None (transfer-like; history effects are flagged in section 8) |

### Views and helpers

- `person_balances`: per person and currency, the sum of split lines and entries. This is the only balance.
- `effective_transactions` gains `person_id` and `source` (`transaction` | `entry`). **A person line is presented with `kind = 'transfer'` plus its `person_id`**, following the existing precedent in `dashboard-spending.ts` that rewrites IOU payouts to `kind: "transfer"`. Almost every reader types `kind` as a plain string and excludes only transfers, so an un-updated reader — including AI `data_query` SQL written against `kind <> 'transfer'` — stays correct instead of silently counting a friend's share as spending. New code that must tell person lines from own transfers uses `person_id`/`source`, and the line-level kind is typed as an exhaustive `EffectiveKind` union at the Zod/row boundary (`expenditurePosting`, `SpendingPlanTransaction`) so the compiler audits new readers. Categorised entries appear as a branch with nullable `account_id`: spending origins keep their posting kind (section 1 table), the rest are transfer-like. Typed callers of the nullable `account_id` are updated.
- `transaction_category_ledger` excludes person lines (it has no kind filter today — without this, person lines leak into category totals).
- `transaction_ledger`: `transactions` plus a `cash_flow_only` flag (the row is a transfer, or every active line is a person line). `scopeLedger` uses it whenever a direction is set.
- `organize_backlog`: rows with no active split set that are not person-linked identities without owner memory. Backlog counts read it (PostgREST cannot filter the raw queue the way the counts need).
- `countsAsCashFlowOnly(kind)` = transfer or person line; it replaces the hard-coded `kind === 'transfer'` checks found by grep. The SQL readers of `kind = 'transfer'` are audited once in PR A.

### RPCs (security definer, `owns_workspace`, version checks, `for update` in id order)

| RPC | Does | Refuses when |
|---|---|---|
| `split_transaction` (extended) | Replaces the active split set. Accepts 1–20 lines when at least one is a person line. Resolves `source_transfer` when it adds a person line; refuses every other review reason. Takes `p_actor` from the service-role worker, otherwise `auth.uid()`. | Lines don't add up exactly; a person line has a category; the parent already has a linked refund ("Undo the refund link, split, then link it again") |
| `link_shared_refund(refund_tx, version)` | Links a refund to a split original and splits the refund itself proportionally over the original's lines, in one call with one undo. Each line has a cumulative cap across refunds. | The refund would exceed what the original's lines can absorb |
| `chat_split_transaction` | The gated direct split from section 7; writes one audited, undoable `correction_events` row. | Any gate in section 7 fails (the caller then offers a card instead) |
| `apply_person_links(workspace, items)` | The worker in section 4. Service-role, idempotent by request id, records the workspace owner as actor with `correction_events.origin = 'auto'`. | Per-row guards in section 4; a refused row simply does not link |
| `undo_transaction_splits` / `undo_transaction_link` (extended) | Undoing a shared refund's link also undoes its split set, shown in the drawer as one "Undo refund link". `undo_transaction_splits` refuses a shared refund's split set, and refuses the original while a shared refund is linked to it. | As named |

`correction_events.origin` gains both `'auto'` and `'migration'` (its check constraint today allows only `'owner'` and `'ai'`), with Activity labels and undo lists updated for both.

Ordering inside `split_transaction` matters: the split guard raises on any change to `review_reasons` while a split set is active, so resolving `source_transfer` must happen **before** the split set is inserted, and the current "no review reasons at all" condition is rewritten, not just loosened.

`guard_split_transaction` allows `link_shared_refund` through a transaction-local flag, as `moneo.link_edit` does today.

### Undo behaviour (no special cases)

- Undo a split after a payback: the lines are gone, the payback line remains, and the balance simply flips — "you owe Ali". Nothing is reclassified and nothing disappears.
- Undo a payback: the balance goes back up by the same arithmetic. The worker skips any row that has an undone person split set, so it never redoes what the owner undid.
- Linking a row to a person (by hand, by the worker, from the inbox, or from chat) resolves its `source_transfer` review reason in the same write. This matters for CSV imports, where every transfer row is flagged `source_transfer` today: without it, every CSV payback would be asked about twice.
- **Reset all data** deletes `people` **before** `wealth_items` (the `migrated_from_item_id` foreign key), plus `person_entries`, `review_dispositions`, and the four `organize_*` tables (identities, identity_aliases, memory, questions).

**Desktop:** plain SQL with no new extensions, run after the pre-upgrade backup. Names are matched with `normalize(…, NFD)` plus `regexp_replace` stripping combining marks — there is no `unaccent` extension and Postgres regex has no `\p{}` classes (section 8).

**Done when:** every RPC refuses its bad cases with a readable message, and every write has an undo.

**Tests (live):**
- two concurrent `split_transaction` calls on one purchase can't both win;
- undoing a split after a payback flips the balance and the payback stays a person line, never spending;
- undoing a shared refund link undoes its split set in one step; undoing the original's splits is refused while the refund is linked;
- splitting an already-refunded purchase is refused with the message above;
- a person-line split resolves `source_transfer` and refuses every other review reason;
- reset removes people, entries and dispositions.

---

## 2. Totals: every report understands people

**Builds:** `expenditure.ts`, `spending-plans.ts`, `dashboard-spending.ts`, the forecast, `net-worth*.ts`, recurring, review and investigation readers, `data_query`, the artifact data.

| Posting | Spending | Income | Net worth |
|---|---|---|---|
| A split line `mine` | yes, in its category, on the purchase date | — | through the bank balance |
| A person line | **no** | — | through the bank balance; the owed amount also counts once as a receivable (below) |
| A linked payback | no | **no** | through the bank balance |
| A `forgive` / categorised entry | yes, on the entry date, in its category | — | — |
| An open person balance | — | — | **+ receivable** if the person owes the owner, **− debt** if the owner owes the person |

- `expenditure.ts` allows `{ordinary | refund, person}` parents. Cash-flow-only kinds are excluded without setting `incomplete`. Entries without an account drop out of account-filtered views, labelled "Not from an account" — on purpose, not by accident.
- **Fail-safe presentation** (section 1): person lines reach old readers as `kind = 'transfer'`, so a reader missed in PR A cannot count them as spending. PR A still updates the known readers: `source-coverage.ts`, `calculations.ts`, `tools.ts`, `investigation.ts`, `chart-data.ts`, and the raw-`transactions` readers that must skip person-line parents (`review-loader.ts`, `home-review.ts`, `home-review-actions.ts`, `transaction-proposals.ts`, `cash-proposals.ts`, `similar.ts`, `insights.ts` unusual activity). The anomaly check in `agent-runtime.ts` excludes person-line rows.
- **Refund readers use the refund line's own category first**, falling back to the original's: `review-loader.ts`, `review.ts`, `insights/panel.tsx`, `spending-plans.ts`. (Split originals carry a null/parent category, so preferring the original's drops the refund line's category today — one of the bugs this design removes.)
- `coveredRows` and its SQL helper compare money fields, not `version`: splitting a purchase bumps versions, and with splits now common, version comparison would invalidate reviewed balances constantly.
- **Net worth** adds person balances as a `people` part (dated balance) in `netWorthSeries`, `currentNetWorth`, `convertedNetWorth` and `readNetWorth`. They are not counted as investing (`monthSplit` needs no new case), and Wealth history is built from events excluding migrated items (section 8), so an old IOU counts exactly once on every date.
- **Forecast** shows "€58 owed to you" separately and never as usable cash. There are no expected dates for paybacks in this release.
- Duplicate matching and recurring detection keep using **gross bank postings**; a linked payback shows as "from Ali" and pure paybacks are removed from recurring-income suggestions. Budgets recalculate when a past month changes (a later split, a forgive, a refund) — no cause markers in this release.
- `owner-brief.ts` reads `person_balances` (at most one people line, section 5).
- **`data_query`:** gains `people`, `person_entries` and `person_balances`; `moneo_query.effective_transactions` gains the person lines presented as in section 1 (`kind = 'transfer'` + `person_id` + `source`, so AI SQL filtering `kind <> 'transfer'` stays correct), `moneo_query.wealth_items` excludes migrated items; the `transactions` description tells the AI to use `effective_transactions` for income and spending. Chat expenditure and artifacts can never double-count old loans this way.
- Home Spending, budgets, forecast, net worth and chat totals agree for the Baraka example (spending €29, income €0, Ali and Sara each owe €29 until paid back).

**Tests:**
- a payback is never income, on any surface;
- a person line is never spending, including through a reader that only excludes `kind = 'transfer'` (the fail-safe test);
- forgive moves a share into spending in the forgive month; undoing it moves it back;
- a categorised `paid_for_me` entry counts once as spending, and paying that person back does not count again;
- a mixed parent never throws;
- a receivable counts once in net worth on every historical date (section 8);
- refund readers report the refund line's category;
- a reviewed balance survives an unrelated split (the `coveredRows` fix).

---

## 3. The Split editor and manual person money

**Builds:** `app/money/transactions/split-editor.tsx` (extended), the drawer section "Money with a person".

### Layout (mobile first, light and dark)
1. A header with the total, e.g. "€87.00", and the purchase name.
2. A chip row: people this merchant was split with most recently, then overall; "+ Add person" opens type-ahead over people, and Enter on a new name creates the person.
3. Rows:
   - **Me (the rest)** is always first and can't be removed. Its amount updates live.
   - Each person row has an avatar initial, a name and an amount input.
4. Mode buttons: **Evenly** (the default), **By amount** and **By %**.
5. A summary line: "You €29 · Ali owes €29 · Sara owes €29". **Save**.

### Behaviour
- **Defaults:** "Same as last time" (the last split at this merchant) is offered as a chip; when the merchant has an always-split template (section 6), it is preselected. Otherwise only Me. The Me category defaults to the transaction's category.
- **Evenly:** `floor(total / n)` each, and the remainder in cents goes to Me.
- **By %:** stored in basis points; amounts worked out the same way, rounding remainder to Me.
- **By amount:** typing a person's amount changes only Me. If Me would go negative, Save is disabled with "More than the total".
- **Save** calls `split_transaction`. It's an owner action: no card, but an Undo toast in place and an entry in the correction history. Re-editing a split after paybacks is plain arithmetic on the balance — no credit claims, no warnings, nothing to restructure.
- **"Always split here"** saves an Even or % template to `organize_memory` (section 6). **"Remember this sender as …"** sets `organize_identities.person_id` (section 4).
- **Deferred:** receipt itemisation, named groups, pending-split intents. Bank sync fetches booked rows only, so a split is saved after the purchase books; there is no pending carry-over to expire or re-point.

### Money with a person (the other drawer action)
On any transaction, "Money with a person" records the whole amount or a split line against a person: "Jonas paid for this dinner" (a `paid_for_me` entry, or a person line on your own card purchase), "I lent Ali €50 cash", "Ali paid me back". Cash uses a manual transaction on the cash account split with a person line; without a cash account it is a `person_entries` row.

### Refunds on a shared purchase
- The drawer offers the refund link on a split original. `link_shared_refund` divides the refund over the original's lines by share (largest remainder), with a cumulative per-line cap, counted in the month the refund arrives, one undo for link + split.
- Because balances are arithmetic, a refund arriving after Ali already paid back simply flips part of his balance to "you owe Ali" — no special case.
- Splitting a purchase that already has a linked refund is refused (section 1).

**Done when:** the Baraka split takes seconds with "Same as last time"; a cash lend, a paid-for-me dinner and a shared refund all balance.

**Tests:**
- even, percent and amount splits always add up exactly, rounding to Me;
- Me can never go negative;
- a shared refund divides correctly and its cumulative cap refuses a second refund past the cap;
- a refund after a payback flips the balance and appears once in spending (the refund month).

---

## 4. Linking paybacks: manual, suggested, automatic

**Builds:** the drawer payback section, `apply_person_links`, and a re-run of the worker after splits.

### Manual
In the drawer on an incoming payment, "Money with a person" → pick the person. The payment becomes a person line against that person's balance. Done in one tap; Undo reopens the balance. The same works in reverse on an outgoing payment to a person.

### Suggested (inbox Classify)
A payment whose sender identity is linked to a person (`organize_identities.person_id`, any identity kind) and that person has a balance in the row's currency in the matching direction waits in **Classify**, grouped by sender, with a one-tap "Ali paying back?" answer. Answering links the row and resolves `source_transfer`. A name plus a matching amount alone never gets further than this suggestion.

### Automatic (✓ Auto, undoable)
A payment links itself only when both *who* and *that it is a payback* are certain:

- **Triggers** (either):
  - the person's `reference_code` (`MON-XXXXXXXX`) appears as a whole token in the description; or
  - the row's own raw counterparty IBAN equals an `iban` alias of an identity with `person_id` set **and** `auto_link` switched on by the owner. A name-only identity match never triggers this (the `resolve_organize_identities` guard, section 1), and processor identities never carry `auto_link`.
- **Guards:** the row is posted and its only review reason, if any, is `source_transfer`; same currency; the direction reduces the person's balance; the amount is no more than the open balance **at apply time** (not on the payment date — a friend paying at dinner by instant transfer usually beats the 1–3 day card posting, and the balance must be checked when the link is actually written); the person row is locked while linking; a code and an IBAN pointing at different people send the row to the inbox instead; no undone person split set exists on the row.
- **Never:** name + amount matching, automatic FX closes, or linking above the open balance. An overpayment is a manual link (the balance flips).

### The worker
- `apply_person_links(workspace, items)` runs inside `linkOwnTransfersStep`, which already runs for every file import and bank sync. Pipeline order: **identity → own transfers → paybacks → split templates**, then the organizer (section 6). Manual links happen in the drawer/inbox/chat and never pass through the worker.
- It is idempotent by request id. A row the owner unlinked (undone person split set) is never re-linked.
- `linkOwnTransfersStep` wraps each step in its own try/catch: a failing paybacks or templates step must not block the other, and a failed step lands in **inbox Fix** rather than only in the logs.
- **Re-runs:** after the owner splits a purchase or changes a person link, and for still-unlinked rows when the inbox loads. Without this, a payback imported before the split existed would never auto-link later, and the owner would be asked anyway — the nagging this design exists to remove.
- There is no automatic "refunds" pipeline step: no such step exists today. Merchant refund links stay a drawer action (`link_shared_refund`, section 3).

**Done when:** the reference-code and trusted-IBAN cases link with "✓ Auto" and Undo in Activity; the dinner-instant-transfer case links once the split is saved; a same-name stranger never links.

**Tests:**
- reference code as a substring of a longer token never matches; case-insensitive whole-token does;
- a name-only sender match never auto-links, even with `auto_link` on;
- an IBAN alias learned from a name match after the rule was confirmed never auto-links;
- amount above the apply-time balance never auto-links; a payment dated before the split links after the split is saved;
- code and IBAN disagreeing goes to the inbox, linked to neither;
- the worker never re-links a row whose person split set was undone;
- a CSV payback linked by hand loses its `source_transfer` flag and is not asked about twice.

---

## 5. People page, Wealth, Home, cash count, reminders

**Builds:** `/money/people`, the person drawer, the Wealth section, the Home widget, Accounts "Count cash", palette entries, briefing line.

### People page and person drawer
- **List:** one row per person with a balance, sorted by balance size. Each row shows the avatar initial, "Ali owes you" / "You owe Jonas", the per-currency amounts, and **Settle** / **Remind** (Remind only when the person owes you). Filters: Open (default), Settled, All. Tapping opens the drawer.
- **Drawer (the statement):** one running balance per currency, lines newest first, each with a date, a title and a source link:

  | Source | Line |
  |---|---|
  | split share | "Baraka · €29 of €87 ↗" opens the transaction drawer |
  | payback | "Paid back · bank ↗ · ✓ Auto · Undo" |
  | entry | "You said in chat: '…' ↗" / "said on a call ↗" / "cash count ↗" opens that source |
  | forgive | "Forgave Ali · Gifts" |

  Entries with no account are shown as "Not from an account". Every line opens its source (`sourceHref` maps entry lines to `/money/people?person=…&entry=…`).
- **Actions:**
  - **Settle:** record money received, cash, or an offset against what the owner owes the same person, in one sheet. Because the balance is arithmetic, settle needs no line picking.
  - **Lend / I owe:** amount, currency, date, optional category, from which account or cash (section 3).
  - **Forgive:** an entry dated today (editable). Its category defaults to the latest share's category, or Gifts for a loan. Undo puts the balance back; spending moves months with it.
  - **Convert (FX):** balances stay per currency. An inbox "Convert" writes an entry pair at the rate shown, so a balance held in two currencies can be closed deliberately. Never automatic.
  - **Copy reminder:** text plus an EPC069-12 SEPA QR code (EUR only) using Settings → Payment details (owner name and IBAN, prefilled from `own_account_identifiers`, one remembered receiving account per currency), with the person's `reference_code` as the remittance — so the reply matches section 4 by code, not by guessing. No reminder pause in this release; copying again is always allowed.
  - **Auto-link toggle:** per remembered IBAN of that person (section 4).
  - **Archive:** only when every balance is zero. **Merge** is deferred to a follow-up issue.

### Wealth, Home, palette, briefing
- **Wealth** replaces "Lent to … / Owed to …" with **"Owed to you"** and **"You owe"**, reading `person_balances`; net worth shows "includes €137 owed to you · €12 you owe" under the total.
- **Home:** the asking surfaces collapse into one compact **"Needs you"** bar (section 6) linking to `/inbox`. A `people` widget (small and medium sizes only) shows "Owed to you €137 · You owe €12" and the top people; tapping opens the person drawer.
- **Palette:** "People: {name}", "Split a purchase", "Lend / I owe", "Inbox".
- **Briefing:** at most one people line when a balance is old or large. No repeated nudges.

### Count cash
On a cash account (and from chat through the existing balance proposal):

1. "How much cash do you have now?" — the owner types one amount; expected, counted and the difference are shown.
2. The difference is explained with one card:
   - **"Spent on …"** — a manual cash transaction for the difference in a category;
   - **"Someone has it"** — the same transaction with a person line;
   - **"Just correct the balance"** — the existing `balance_set` snapshot.

The first two make expected equal counted with no snapshot. No new table, no `adjustment` kind: a corrected balance is a snapshot, and an unexplained gap the owner won't explain is simply corrected, never counted as spending or income.

**Done when:** every statement line opens its source; settle/lend/forgive/convert/reminder/archive all undo; the cash count balances with each of the three answers.

**Tests:**
- archive is refused with an open balance;
- a reminder QR payload matches EPC069-12 and carries the person's reference code;
- `auto_link` is off by default and cannot be switched on for a processor identity;
- each cash-count answer leaves expected = counted, and "Just correct" writes only a snapshot;
- reset empties People completely.

---

## 6. One inbox, and categorization fixed

**Builds:** `/inbox` (`lib/inbox/load.ts`, derived on read, plus count queries for the nav badge), the import pipeline order, organizer changes, redirects.

### The pipeline (after every import and bank sync)
Identity resolution → own-account transfers → **paybacks** (section 4) → **split templates** → the organizer (agent team). The deterministic steps run inside `linkOwnTransfersStep`; each step has its own try/catch and failures land in inbox Fix (section 4).

### The organizer
- It skips rows that already have an active split set.
- It skips rows whose identity is linked to a person, unless owner memory exists for that identity and the row is not a candidate payback. A friend's payback is therefore never labelled "income" by the AI.
- Owner memory beats legacy `organization_rules`. **Behaviour change, called out:** dropping the `organize_questions` exclusion re-admits rows the owner once dismissed for AI labelling. That is intended — the organizer no longer asks questions — but those rows re-enter the backlog once.

### "Always" rules, in one place
- "Always" (a category memory or a split template) saves **only** to `organize_memory`. A row that doesn't fit its merchant's template becomes a Fix item instead of being silently mis-split.
- `organization_rules` stop being created: every `apply_organization_review` caller passes `p_save_rule = false` (`transactions/actions.ts`, `organization/actions.ts`, `agent-apply.ts`, `home-review-actions.ts`). `save_organization_rule` stays so existing rules keep toggling. Migrating existing rules is a follow-up issue.
- `/money/organization` folds into `/money/organize` ("What Moneo learned") and redirects there, along with its stale links (including `app/import/page.tsx` and `app/money/investigations/page.tsx`). Its nav badge moves to `/inbox`.

### `/inbox`
Derived on read from existing state — no inbox table. Three groups:

- **Fix:** broken links, a cash gap not yet explained, a failed pipeline step, a template misfit, an IOU migration change list (section 8).
- **Classify:** uncategorized rows grouped by sender identity. A payment from a linked person asks "Ali paying back?" before any category question.
- **Decide:** pending AI cards (`agent_proposals`).

Tap buttons answer; a swipe means **Later** only (a `review_dispositions` row). One shared loader drives the page and the nav badge, so the count and the page can never disagree.

It replaces WaitingForYou, IouReview, HomeOrganize and UncategorizedSheet. `/notifications` and the Activity attention filter redirect to `/inbox`; **Activity** becomes history only (every auto/AI write listed with Undo). Home's "Needs you" bar (section 5) is the only home surface.

### Link checker
Deterministic queries in the pipeline replace `repaymentFindings`: a linked row re-sent with the same amount re-points silently and is logged; a linked row that changed amount or vanished, a drifted transfer pair, or a duplicate that is also linked becomes a Fix item. There is no new AI agent for this.

**Done when:** after an import, a friend's CSV payback is a single Classify tap (or already linked), a salary from an employer-person still organizes normally, and no screen outside `/inbox` asks the owner anything.

**Tests:**
- the organizer never labels a person-linked payback as income or a category;
- a template misfit row lands in Fix and is not split;
- with `p_save_rule = false` everywhere, no new `organization_rules` row is created, and toggling an existing rule still works;
- the inbox badge count equals the number of items the page shows, for the same workspace state;
- answering in the drawer removes the row from Classify; a "Later" disposition reappears after its `until`.

---

## 7. Chat, voice, artifacts

### Chat and voice tools

| Tool | Kind | Does |
|---|---|---|
| `people_list` | read | balances per currency, statement lines with sources |
| `people_reminder` | read | composes the reminder text (+ QR payload data) for a person |
| `inbox_list` | read | the current Fix / Classify / Decide items, so chat answers "what do I need to do?" from the same loader as the page |
| `transactions_split` | write | the gated direct split below, or a `people_split` card |
| `people_record` | write | always a card: lend / I owe / forgive / settle recorded from chat |

They replace `iou_propose`, `iou_findRepayments` and the IOU part of `wealth_list`. The system prompt gains no sentences (the `lib/ai/provider.test.ts` budget holds).

### The gated direct split (the one card-less chat/voice write)
`transactions_split` applies directly through `chat_split_transaction` only when **all** of these hold:

- the transaction id is the one pinned in **server-side request context** (chat opened from that transaction, or the purchase on screen during the call) — never an id from tool arguments, since the model chooses names and amounts from free text and voice transcription;
- every name is an exact, case-insensitive match to an active person;
- the shares are Even, or amounts that sum exactly to the total.

It writes one audited, undoable `correction_events` row, and the result shows an **Undo** affordance on screen and in the voice reply. Anything else returns a `people_split` card for the owner to accept; voice never accepts cards — it reads the card back and says it is on screen.

### Artifacts and data
Artifacts and `data_query` read `people`, `person_entries` and `person_balances` (section 2). There is no separate people reporting path to drift from the app's numbers.

**Done when:** "split this with Ali and Sara" from the transaction's own chat splits it with Undo; the same sentence from anywhere else, or with a misspelled name, arrives as a card.

**Tests:**
- a direct split with a tool-argument id that differs from the pinned id is refused and becomes a card;
- an ambiguous name, a % split, or amounts that don't sum become cards, in chat and in voice;
- `people_list` totals equal the People page for the same state.

---

## 8. Old IOU migration

**Builds:** one plain-SQL migration (runs at desktop upgrade after the automatic `pre-upgrade` backup), reader cut-overs, parity tests.

- Each IOU wealth item becomes a person, with `migrated_from_item_id` set. **Removed items — including fully repaid ones (`removed_at` set) — migrate as archived people**, so their payouts and repayments don't reappear as ordinary spending and income once the old hiding code is gone.
- Payouts are matched by a SQL port of `loanPayouts`: exact amount and currency, ±10 days, and a whole word of the person's full or first name after lowercasing and stripping accents with `normalize(…, NFD)` + `regexp_replace` (Postgres regex has no `\p{}` classes and there is no `unaccent`). The first match per item wins and becomes a person split line.
- `iou_repayments` and accepted `iou_settle` proposals are grouped per transaction into one split set: the person lines plus a remainder line carrying the parent's category (a partial repayment keeps its un-repaid remainder as spending, exactly as the split rules require).
- These cases cannot become split sets and go to the **opening entry** instead, and are listed once in a single inbox Fix item: a null `transaction_id`; a transaction that already has an active split; not `ordinary`; not posted; other review reasons; a linked transfer or refund.
- The opening entry equals the item's **current** `amount_minor` minus the net of the migrated lines, dated at the item's first `as_of`. (`apply_iou_repayment` lowers `amount_minor` with every repayment, so the current value already nets repayments off — using the original value would double-count them. An item whose value was edited in Wealth collapses its edited history into this one opening entry; that rewrites those items' net-worth history and is flagged like any other changed row.)
- Each migrated row bumps `version` and writes `correction_events` with `origin = 'migration'`.

### Wealth cut-over (no new column on `wealth_items`)
Adding a column to `wealth_items` would break every existing Wealth undo (`wealth_record` snapshots the whole row and undo compares it). So the link lives only on `people.migrated_from_item_id`, and:

- `loadWealthItems`, `loadWealthEvents` and `moneo_query.wealth_items` exclude migrated item ids (filtering items alone is not enough: history is built from events);
- a trigger refuses updates to migrated items, so Wealth edit, undo and repayment can never touch them;
- `monthSplit` needs no new case; person balances enter net worth as the `people` part from section 2.

### Parity, honestly
Exact parity is not attainable, and the spec doesn't pretend otherwise. Today's surfaces disagree with each other: dashboard spending, insights, home review, organize and the agent runtime hide IOU payouts (via `loadLoanPayoutIds`), while budgets and chat expenditure still count them. So:

- The migration flags, in `correction_events`, each row whose spending or income changes on each surface: payouts a surface used to count, card-less repayments that used to count as income, and remainders of partial repayments.
- One inbox Fix item lists the flagged rows once (a `review_dispositions` subject), so the owner sees exactly what moved and when.
- **Parity tests are per surface:** new figure = that surface's old figure ± its flagged delta, asserted exactly; today's net worth, spending and dashboard spending, and on every history date an IOU counts once; the SQL payout matcher and JS `loanPayouts` agree on shared fixtures, including accented and non-Latin names.

### Removed
Pending `iou_create` / `iou_settle` proposals are expired; the `iou_*` kinds, `iou_propose`, `iou_findRepayments`, `proposeRepayments` and `loadLoanPayoutIds` with its callers are deleted; execute on `apply_iou_repayment` is revoked. `iou_repayments` and its `moneo_query` view are kept **read-only for one release**; dropping them (view first, then table, or the migration fails) is a follow-up once parity has held in the wild.

**Done when:** an owner with old IOUs upgrades, sees their people with the same balances (plus at most one Fix item explaining changed rows), and no total anywhere counts an old loan twice or zero times.

**Tests:**
- the migration on a fixture workspace: balances preserved, opening entries equal the formula above, fully-repaid items archived at zero;
- per-surface parity (above), including history dates;
- SQL/JS matcher agreement fixtures (accents, non-Latin names, two-word names, ±10 day boundary);
- Wealth edit/undo/repayment on a migrated item is refused by the trigger;
- `data_query` counts migrated loans exactly once.

---

## 9. Not in this release

Deferred to follow-up GitHub issues, deliberately:

- receipt itemisation, named groups, trip close-out, statement export;
- merging two people, reminder pausing, spoken "yes" confirmation for voice cards;
- budget cause markers, the Large Home widget size, expected payback dates in the forecast;
- migrating legacy `organization_rules`, dropping `iou_repayments`.

## 10. Build order: three stacked PRs, one commit per slice

- **PR A — model:** (1) schema, extended split/refund RPCs, views, fail-safe presentation and every reader, net worth and `data_query`; (2) the IOU migration, flagged-rows item, parity tests, reset; (3) manual flows — drawer, split editor, People pages, Wealth, cash count.
- **PR B — inbox:** (4) `/inbox`, pipeline order, organizer changes, the `p_save_rule` stop, redirects, retiring the old asking surfaces.
- **PR C — automation and AI:** (5) `apply_person_links`, reference codes, remembered sender + `auto_link`, split templates, reminder + QR; (6) the gated chat/voice split and cards, Home widget, palette, briefing, docs, AGENTS.md.

Each slice lands with its tests (sections above). Desktop upgrade safety (plain SQL after the pre-upgrade backup) is part of PR A slice 2, and slice 3 is verified in light, dark and mobile before PR B starts.

## Browser journey (one spec)

1. Split Baraka €87 evenly with Ali and Sara from the drawer.
2. Ali's €29 arrives with his `MON-…` reference: linked automatically, "✓ Auto", one-tap Undo in Activity. His balance is €0; spending stays €29.
3. Sara's €29 arrives with only her name: it waits in **Classify** ("Sara paying back?"); one tap links it. A same-name stranger's payment is *not* linked by this path.
4. A €29 Baraka refund arrives and is linked to the split purchase: divided over the lines in one undo; both balances flip by their shares.
5. Cash count: counted €40 against €120 expected — "Someone has it" to Ali balances cash and puts Ali back in debt we can see.
6. Undo the refund link, then reset all data: People is empty and old IOU items are gone from Wealth.
