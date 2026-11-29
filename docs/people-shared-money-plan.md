# People and shared money: build spec

The full, ticket-ready spec for [issue #354](https://github.com/indkhan/Moneo/issues/354). The picture version is [people-deep-dive.html](people-deep-dive.html). Each numbered part below becomes one ticket. Each ticket says what it builds, how every piece behaves, its edge cases, how to tell it's done, and its tests.

The UI says "owes you", "you owe" and "paid back". The words *claim*, *settlement* and *credit* are for code only.

## 0. Decisions and principles (apply to every ticket)

| # | Decision |
|---|---|
| D1 | Spending counts in the month it happened. A friend's share is never the owner's spending. A payback is never income. |
| D2 | The AI settles a payback by itself only when the match is **certain**: the person is resolved by a payment reference, an IBAN or a confirmed alias, exactly one set of open lines adds up to the amount, and the currency is the same. Otherwise the payback goes to To check. |
| D3 | A split the owner states in chat or voice, naming the exact purchase and the people, applies directly. |
| D4 | The old IOU feature is removed with no backfill. |
| D5 | Everything ships in one PR, built as the tickets below, one commit or more per ticket. |
| D6 | Least interruption: no pop-ups in the middle of a flow. Questions go to one To check list. Silent actions carry "✓ AI" and one-tap Undo. |
| D7 | Every write is an event with undo. Source rows never change. Money is integer minor units with an explicit currency. |
| D8 | Deterministic bookkeeping writes that skip cards are listed in AGENTS.md as one class (ticket 13). |

### Thresholds (one place in code: `lib/finance/people-rules.ts`)

| Name | Value | Used by |
|---|---|---|
| `PAYBACK_WINDOW_DAYS` | 60 | "Pays back a purchase" ranking |
| `REFUND_WINDOW_DAYS` | 90 | merchant refund matching |
| `PENDING_SPLIT_DAYS` | 10 | pending split intent expiry |
| `FX_TOLERANCE` | 2% or €1 equivalent, whichever is smaller | small FX difference closes itself |
| `AGE_NUDGES` | 14 and 28 days | briefing line about an old debt |
| `ALWAYS_SPLIT_AFTER` | 2 accepted suggestions for the same merchant and group | offering "Always split" |
| `SPLIT_LINES_MAX` | 20 (existing cap) | the split editor |
| `GROUPS_MAX` | 50 | saved groups |

---

## 1. Data model and locked rules

**Builds:** migration, `lib/schema.ts`, `npm run db:types`, RPCs, undo.

### Tables
| Table | Columns (besides `id`, `workspace_id`, `created_at`, `version`) |
|---|---|
| `people` | `name` (1–100 chars), `merged_into` (nullable, a `people.id`), `archived_at` |
| `person_aliases` | `person_id`, `kind` (`name` \| `iban` \| `wallet`), `value` (normalized: NFD, no marks, lower case, single spaces; IBAN without spaces, upper case), `confirmed` boolean, `source_event_id`. Unique on (`workspace_id`, `kind`, `value`) where confirmed. |
| `people_groups` | `name`, `default_split` jsonb: `{ "mode": "even" }`, `{ "mode": "percent", "shares": { personId: bps } }` or `{ "mode": "amount", "shares": { personId: minor } }`. Me is implicit and takes the rest. |
| `people_group_members` | `group_id`, `person_id`, `ordinal` |
| `claims` | `person_id`, `direction` (`owes_me` \| `i_owe`), `amount_minor` > 0, `currency_code`, `occurred_on` (date it happened), `category_id` (what it was for), `source` (`share` \| `stated` \| `recurring` \| `credit` \| `refund`), `transaction_id` + `split_line_id` (for `share`), `chat_message_id` / `voice_call_id` (for `stated` from chat or voice), `series_id` + `occurrence_on` (for `recurring`), `expected_on` (nullable), `note` (≤ 500), `created_by` (`owner` \| `ai`), `undone_at` |
| `settlements` | `claim_id`, `amount_minor` > 0 (in the claim's currency), `method` (`bank` \| `cash` \| `offset` \| `credit` \| `forgive` \| `outside`), `payer_person_id`, `transaction_id` (for `bank` and `cash`), `paid_minor` + `paid_currency` + `rate_id` (when the payment currency differs), `offset_claim_id` (for `offset`), `by` (`owner` \| `ai`), `reason` (for AI: the rule that matched), `undone_at` |
| `receipt_items` | `transaction_id`, `document_id`, `ordinal`, `label`, `amount_minor`, `person_id` (null = Me), `category_id` |
| `split_intents` | `pending_transaction_id`, `lines` jsonb (the same shape the split RPC takes), `expires_on` |
| `people_rules` | `kind` (`always_split` \| `not_repayment` \| `keep_link`), `match` jsonb (merchant id, identity id, IBAN, or link key), `group_id` or `split` jsonb, `created_by` |
| `payment_references` | `person_id`, `code` (`MON-` + 3 characters from `23456789ABCDEFGHJKMNPQRSTUVWXYZ`), `claim_ids` uuid[], `created_at`, `used_at` |

`transaction_splits` gains `person_id` (nullable = Me) and `share_kind` (`mine` \| `shared`), with a check that `shared` ⇔ `person_id` is not null, and `category_id` is null when `shared`.

`transactions.kind` gains `repayment`.

### RPCs (security definer, `owns_workspace`, version checks, `for update` in id order)
| RPC | Does | Refuses when |
|---|---|---|
| `split_transaction_people(tx, version, lines, request_id)` | Replaces the active split set; creates or updates `share` claims for `shared` lines | Lines don't add up exactly; more than 20 lines; a shared line has a category |
| `settle_claims(payment_tx, version, allocations[], leftover, request_id, by, reason)` | Writes settlements; sets the payment's kind to `repayment` when fully allocated, or splits it into a `repayment` part and a leftover part | The sum for the payment exceeds the payment; the sum for any claim exceeds what's open; a currency differs and there's no rate |
| `state_claim(person, direction, amount, currency, occurred_on, category, source_ref)` | Creates a `stated` claim; for `i_owe`, also adds a dated spending line (ticket 2) | Amount ≤ 0; date in the future |
| `forgive_claim(claim, amount)` | A `forgive` settlement plus a dated spending line | More than is open |
| `offset_claims(claim_a, claim_b, amount)` | Two `offset` settlements | The two claims don't belong to the same person in opposite directions; more than is open on either side |
| `merge_people(from, into)` / `undo_merge` | Moves aliases, claims and groups; keeps an "as X" label | Merging into itself, or into an archived person |
| `undo_people_event(event_id)` | Generic undo | A later event depends on it: the response names that event, so the UI can offer to undo both |

### Rules
- **Undoing a split that has settlements:** every settled amount becomes a `credit` claim (`i_owe`, same person) and the bank payment stays `repayment`. Nothing disappears.
- **Undoing a settlement:** the claim reopens, and the payment's kind goes back to its previous kind.
- **Reset all data** deletes every table above (`app/settings/actions.ts`).
- **Desktop:** plain SQL with no new extensions, run after the pre-upgrade backup.

**Done when:** every RPC refuses its bad cases with a readable message, and every write has an undo.

**Tests (live):**
- two concurrent `settle_claims` calls can't over-settle;
- undoing a split with settlements leaves credit;
- merge, then undo the merge, restores the aliases;
- reset removes people.

---

## 2. Totals: every report understands shares

**Builds:** `expenditure.ts`, `spending-plans.ts`, `dashboard-spending.ts`, the forecast, `net-worth*.ts`, recurring, review and investigation, `data_query`, the artifact data.

| Posting | Spending | Income | Net worth |
|---|---|---|---|
| A split line `mine` | yes, in its category, on the purchase date | — | through the bank balance |
| A split line `shared` | **no** | — | through the bank balance |
| A transaction of kind `repayment` | no | **no** | through the bank balance |
| A forgive line | yes, on the claim date, in the claim's category or Gifts | — | — |
| A stated `i_owe` line | yes, on the claim date, in the claim's category | — | — |
| An open `owes_me` claim | — | — | **+ receivable** |
| An open `i_owe` claim | — | — | **− debt** |

- Relax the parent check in `expenditure.ts:52` to allow `{ordinary, shared}`, `{ordinary, shared, refund}` and `{repayment, ordinary}` (a part-settled payment).
- **Budget rollover** recalculates when a past month changes. The budget row shows a marker naming the cause: "−€29 · split with Ali", "+€29 · forgave Ali", "−€10 · refund". A payback never changes a budget.
- **Forecast:** open claims show as "€58 owed to you", separate from headroom. Only claims with an `expected_on` date count, on that date.
- **Net worth** (Home, Wealth, chat) shows "includes €137 owed to you · €12 you owe" under the total.

**Done when:** spending, budgets, the Home Spending card, forecast, net worth and chat totals agree for the Baraka example (spending €29, income €0, receivable €58 until it's paid back).

**Tests (against `reportExpenditure` and the net worth function):**
- a payback is never income;
- a shared line is never spending;
- forgive moves the share into spending in the claim month;
- a stated "I owe" counts once;
- a mixed parent never throws;
- a receivable counts once in net worth.

---

## 3. The Split editor (people, groups, receipt, pending)

**Builds:** `app/money/transactions/split-editor.tsx` (rewritten), the drawer section "Who was this for?", groups management.

### Layout (mobile first, light and dark)
1. A header with the total, e.g. "€87.00", and the purchase name.
2. A chip row: groups and people sorted by how often they're used at this merchant, then overall; "+ Add person" opens type-ahead over people and aliases, and Enter on a new name creates the person.
3. Rows:
   - **Me (the rest)** is always first and can't be removed. Its amount updates live, with a short highlight when it changes.
   - Each person row has an avatar initial, a name and an amount input.
   - Tapping Me's category opens "Divide my part by category", which adds Me lines with a category each.
4. Mode buttons: **Evenly** (the default), **By %** and **By receipt**.
5. A summary line: "You €29 · Ali owes €29 · Sara owes €29". **Save**.

### Behaviour
- **Defaults:** when the merchant has an `always_split` rule or the last split at this merchant used a group, that group is preselected, evenly. Otherwise only Me. The Me category defaults to the transaction's category.
- **Evenly:** `floor(total / n)` each, and the remainder in cents goes to Me.
- **By %:** stored in basis points; amounts are worked out the same way, and the rounding remainder goes to Me.
- **Amounts:** typing a person's amount changes only Me. If Me would go negative, Save is disabled with the message "More than the total".
- **By receipt:** pick a document already attached to this transaction, attach a photo or PDF, or reuse one from chat. Extraction runs through `lib/ai/documents/extract.ts`, and the result is shown for confirmation.
  - Tapping an item cycles Me → each chosen person.
  - Tax, discount and tip lines are spread pro rata by each person's item total, in minor units, using largest remainder; leftover cents go to Me.
  - If the extracted total ≠ the transaction amount, the difference shows as an "Unmatched €x" line that goes to Me.
  - `receipt_items` keeps the per-item assignment; split lines are the totals per person and category.
- **Save** calls `split_transaction_people`. It's an owner action: no card, but an Undo toast in place and an entry in the correction history.
- **After saving**, each person row shows its status: "open", "€10 of €29 paid back", "paid back Nov 22 ✓ ↗".
- **Re-editing** a split that already has paybacks: the RPC keeps a paid-back amount on the same person when possible. If a person is removed or reduced below what they already paid, the extra becomes credit, and the editor warns before saving: "Ali already paid back €29 · that becomes money you owe him".
- **Pending transactions** use the same editor. Saving stores a `split_intent`, and the person rows show "starts when the purchase books".
- **"Every month?"** shows inline after saving when the transaction belongs to a recurring series (ticket 8).
- **Groups:** created from the chip row ("Save as group") or in People (ticket 6). Editing a group never changes past splits.

### Refunds on a shared purchase
- The refund-link checks allow a parent with an active split.
- **Merchant refund:** it's divided by the split's share percentages by default (largest remainder). The drawer offers "Change who gets it".
- For each person's part:
  - if their share is still open, the claim shrinks (a `forgive`-free reduction event);
  - if they already paid it back, an `i_owe` claim with source `refund` is created.

**Done when:** the Baraka split takes 1 tap with a remembered group; receipt splitting works with discounts; refunds and paid-back shares are handled.

**Tests:**
- even, percent and receipt splits always add up exactly, and rounding goes to Me;
- re-editing below a paid-back amount creates credit;
- a refund on a split purchase is divided correctly.

---

## 4. Pending → booked

- When the importer or bank sync books a row that replaces a pending one, the code finds the importer's replacement path in `lib/import/match.ts` and `lib/import/batch.ts`, then re-points the `split_intent` (or any claims) to the booked row in the same database transaction, before the pending row is deleted. It then applies the split.
- If the booked amount differs: the people rows keep their amounts and Me absorbs the difference. If Me would go negative, the split goes to To check: "Baraka booked at €80, the split was for €87".
- If nothing books by `expires_on`, the intent is dropped and logged ("✓ AI · dropped split, purchase never booked").

**Tests:**
- the intent moves on booking;
- an amount change goes to Me;
- the intent expires;
- a delete of the pending row never fails because of foreign keys.

---

## 5. "Pays back…" and "Pays what I owe"

**Builds:** a drawer section on incoming payments (and on outgoing payments to a person), and `lib/finance/payback-match.ts`, which is pure and tested.

### Who it's from (in this order)
1. A payment reference `MON-xxx` in the description or remittance info.
2. An IBAN alias (from the raw bank context).
3. A confirmed name alias (normalized counterparty name).
4. Otherwise, a suggestion: an unconfirmed alias, or a fuzzy first and last name match. **Never certain.**

### Which lines (for the person found)
- Open lines in the same currency, oldest first.
- **Exact fit search, in this order:**
  1. the lines the payment reference names;
  2. one line equal to the amount;
  3. the oldest-first prefix that adds up to the amount;
  4. the whole open balance (both directions, net).
- More than one different fitting set → not certain.

### What the drawer shows
- **Certain** (D2): already settled by the AI. Shows "Paid back Baraka and Lidl · ✓ AI · Undo".
- **Not certain:** "From Ali?" (tap to change the person) plus a checklist of Ali's open lines, ticked oldest first up to the amount.
  - Owner controls: tick or untick a line, change an amount, "+ Someone else's" (lines of other people: the payer stays Ali), "Include what I owe Ali" (netting).
  - **Confirm** calls `settle_claims` and confirms the alias.
- **Leftover** (only when the ticked total < the payment): **Keep as money Ali gave me extra** (an `i_owe` credit) · **Income** · **Gift** · **Not a repayment** (adds a `not_repayment` rule for this IBAN or name).
- **No open lines:** "Pays back a purchase" lists up to 5 ranked earlier outgoing purchases. Picking one opens the split editor prefilled (Ali = the payment amount) and settles in the same save.
- **Ranking**, highest score first:
  - +3: the amount equals total ÷ n for n = 2…6, within 1 cent;
  - +2: the merchant is one this person has shared before;
  - +2: the category is in a shared type (groceries, restaurants, travel, rent, utilities, entertainment);
  - +1: within 14 days.

  Only purchases larger than the payment and within `PAYBACK_WINDOW_DAYS` qualify. Searching by description, merchant or category stays available as a fallback.
- **The reverse:** on an outgoing payment to a known person, "Pays what I owe Jonas" works the same way over `i_owe` lines. The payment becomes `repayment`, never spending.
- **Currency:** a payment in another currency converts with the existing FX evidence. A difference within `FX_TOLERANCE` closes by itself; a larger one goes to To check with "count it as settled" or "leave open".

**Done when:** these all work with the expected taps:

| Case | Taps |
|---|---|
| Exact reference or IBAN match | 0 |
| Fuzzy name | 1 |
| No lines, ranked purchase | 2 |
| Ali paying for Sara | 2 |
| Netting | 2 |

**Tests (`payback-match`):**
- the reference beats a name match;
- two Alis are never certain;
- two fitting sets are never certain;
- across currencies is never certain;
- the oldest-first prefix fits;
- the ranking puts the ÷3 Baraka first.

---

## 6. People on Wealth

**Builds:** a People section on `app/money/wealth/page.tsx` replacing the Lent/Owed groups, a person drawer (`?person=`), reminders, merge and groups.

- **List:** one row per person, sorted by |net| × age of the oldest open line. Each row shows:
  - the avatar initial;
  - "Ali owes you" or "You owe Jonas";
  - the net amount (credits included);
  - a quiet age tag, or "reminded Nov 26";
  - **Settle** and **Remind** (Remind only when the person owes you).

  Filters: Open (default), Settled, All. Groups have their own small row list.
- **Drawer (the statement):** lines newest first, each with a date, a title, its source and the amount. Paid-back lines go under "Paid back".

  | Source | Line |
  |---|---|
  | share | "Baraka · €29 of €87 ↗" opens the transaction drawer |
  | stated (chat) | "you said in chat: '…' ↗" opens that chat message |
  | stated (voice) | "said on a call ↗" opens the call record |
  | stated (cash gap) | "Cash · from your cash count ↗" opens the cash account |
  | recurring | "Rent · half of €900 ↗" opens the series |
  | credit | "Ali overpaid on Nov 24 ↗" |
  | refund | "Baraka refund · his part ↗" |

  Each settlement line shows its method (bank ↗, cash, offset, forgave, outside), "✓ AI" when it applies, and Undo.
- **Actions:**
  - **Settle** opens a sheet with the person's open lines ticked; you pick how (a bank payment from a ranked list, Cash, Offset with what I owe, Paid elsewhere, Forgive).
  - **Settle all** settles everything both ways in one step.
  - **Lend / I owe** opens a small form (amount, currency, date, what for, from which account or cash) and creates a `stated` claim. When the account is cash, it also adds the cash entry.
  - **Copy reminder** (ticket 7).
  - **Merge with…** opens type-ahead, then a preview of what moves, then confirm; Undo merge stays available.
  - **Archive** is only allowed when the person's balance is 0.

**Done when:** every line opens its source, and every action has an undo.

**Tests:**
- the net amount includes credits;
- the sort order;
- archiving is refused with an open balance.

---

## 7. Reminders and payment references

- **Copy reminder** builds this text, translated to the workspace locale:

  > "Hi Ali, you owe me €79: Baraka (20 Nov) €29, cash (22 Nov) €50. IBAN DE.. · reference MON-7K2"

- It also shows an EPC (SEPA) QR code with BCD version 002, the owner's name, IBAN, amount and the reference as remittance text. The owner picks the receiving account once; it's remembered per currency, and only accounts with an IBAN can be picked.
- It creates a `payment_references` row naming the claims. Copying again reuses the open reference unless the lines changed.
- It records `reminded_at` on the person. The briefing and Home never suggest a reminder within 7 days of the last one.
- **Matching:** a payment whose description contains the code is a certain match for exactly those claims (ticket 5). It then sets `used_at`.

**Tests:**
- the code alphabet has no ambiguous characters;
- the QR payload matches the EPC069-12 format;
- the reference match settles exactly the named lines.

---

## 8. Recurring shared bills, trips and households

- **A share template on a series:** set from the series page or from "Every month?" after a split. It stores the person split like a group.
- **Each matched occurrence** (`recurring_series_transactions`) gets the split applied by the template. It's the owner's rule, so it's labelled "from your rent rule" and undoable per occurrence.
- **Expected paybacks:** for each occurrence, the person's claim gets `expected_on` = the occurrence date + the person's usual delay (the median of their past paybacks, default 3 days). The forecast counts it on that date.
- **Changing the template** applies from the next occurrence. "Also fix past months" is an explicit option.
- **Trips and households:**
  - In the transaction drawer, or by tagging an `event_name`, the owner links a group to an event.
  - New purchases with that event get the group's split prefilled and applied: the owner's rule, labelled "from Barcelona trip".
  - Existing ones get it on "Apply to the N purchases already in this trip".
  - At the end of the trip, the event view shows each person's net and **Settle everything**.
- **Always-split rules from patterns:** after `ALWAYS_SPLIT_AFTER` accepted suggestions, the next suggestion card adds "Always split Baraka with Flatmates" with "also the N past ones" unticked by default.

**Tests:**
- a template applies to a new occurrence;
- the expected date is the median delay;
- the trip split applies to a new tagged purchase;
- a past fix needs the explicit option.

---

## 9. Cash gap

**Builds:** the cash account form on Accounts, replacing the booked/as-of form for `type = 'cash'`.

1. "How much cash do you have now?" asks for one amount, and the date is today.
2. If the amount equals the expected balance, it's saved with no question.
3. Otherwise a sheet: "Last time €120 → now €40. €80 went somewhere." The answers are ordered by likelihood:
   - **Spent**, with the category guessed from the median category of the last 90 days of cash spending, or Uncategorized. One tap saves a manual cash transaction.
   - **Gave or lent to…** opens person type-ahead and creates a `stated` `owes_me` claim plus the cash entry.
   - **Paid back by…** (when cash went *up*) opens the person's lines and makes a `cash` settlement.
   - **Deposited**, shown only when no bank deposit of that amount in the last 7 days was matched automatically; picks a deposit.
   - **Split it:** the amounts can be divided across several answers.
   - **Don't know** makes a cash transaction "Unexplained cash", which counts as spending and shows in insights when it is over 10% of the month's cash spending.
4. When cash went **up** with no answer, the default is "Paid back by…" if someone owes cash; otherwise "Got cash from somewhere", entered as income.

The ATM `cash_withdrawal` card stays as it is.

**Tests:**
- the gap splits into answers that add up exactly;
- "lent" creates both the claim and the cash entry;
- an equal amount asks nothing.

---

## 10. The AI bookkeeper

- **Auto-settle** (D2): runs after each import, bank sync and payment. It writes `settle_claims` with `by = 'ai'` and `reason`, which the activity log shows: "reference MON-7K2", "IBAN DE89…, exact €49".
- **Share suggestions:** for a purchase at a merchant split with the same group at least twice, the organizer puts a suggestion in To check: "Split Baraka with Flatmates?" with ✓. An `always_split` rule applies directly instead.
- **Payback suggestions** that aren't certain go to To check (ticket 5's drawer data).
- **Merchant refunds:** an incoming payment from a merchant (merchant id, or an identity match) with exactly one earlier charge from the same merchant within `REFUND_WINDOW_DAYS` and no smaller than the refund is linked as a refund by itself (✓ AI). More than one candidate goes to To check.
- **Aliases** are learned when the owner confirms a payback. No card.
- **Chat and voice tools:**

  | Tool | Kind | Does |
  |---|---|---|
  | `people_list` | read | balances, lines with sources, paybacks, groups |
  | `people_sharePropose` | write | split a named transaction, or state a claim. Applies directly (D3) when the transaction id is resolved exactly and every person is resolved; otherwise a card. |
  | `people_settlePropose` | write | always a card, unless D2 holds |
  | `people_reminder` | read | returns the reminder text and reference |

  They replace `iou_propose`, `iou_findRepayments` and the IOU part of `wealth_list`. The system prompt gains no sentences (`lib/ai/provider.test.ts` budget).
- **Artifacts** get read access to people, lines and paybacks through `artifact-data`.

**Tests:**
- auto-settle never fires on ambiguity;
- a named split applies directly, and an ambiguous one makes a card;
- a merchant refund with two candidates is not linked.

---

## 11. The To check list and the Link checker

### To check
A view in `/ai/activity` ("To check" tab), plus the count on the Home People card and in the palette.

- **Items** are `agent_proposals` with `status = 'proposed'` of these kinds: `payback`, `share`, `link_check`, `fx_difference`, `refund_candidates`, `pending_split_conflict`, `recurring_match`.
- **Grouped** by person, then by transaction. Each item has one primary answer (✓) and "Other…". On mobile it's a swipe stack: right = ✓, left = dismiss, which is remembered as a `keep_link` or `not_repayment` rule where that applies.
- **Briefing:** at most one line per day: "3 things to check", only when the count went up since the last briefing.

### Link checker
A new agent in `lib/ai/agent-team.ts`. It runs after each import, bank sync and Scalable sync.

| Check | Action |
|---|---|
| A linked row re-sent with the same amount and a new id | Re-point silently, logged |
| A linked row changed amount or vanished | To check: Unlink / Keep |
| A transfer pair drifted, or a better row appeared | To check |
| A refund or payback in another currency with no rate | To check |
| An "own account" IBAN later paid by an outsider | To check |
| The same purchase split twice, or a duplicate that is also linked | To check |
| A recurring occurrence matched to the wrong payment | To check, once per series |

- Keep adds a `keep_link` rule, so the same link is never asked about again.
- It replaces `repaymentFindings` in `net-worth-checks.ts`.

**Tests:**
- each check fires once and never repeats after Keep;
- the silent re-point keeps the paybacks.

---

## 12. Home card, palette, briefing

- **Home widget `people`** (`lib/finance/dashboard.ts`, snapped sizes from #325):
  - **Small:** "Owed to you €137 · You owe €12".
  - **Medium:** adds the top 3 people with amount and age tag, and a "2 to check" chip.
  - **Large:** adds recent activity, last 3 lines ("Ali paid back €29 · Baraka · ✓ AI · Undo"), and Remind per person (hidden within 7 days of the last reminder).
  - **Empty:** "Split a purchase to track who owes you" → the ledger.
  - Tapping opens the person drawer.
- **Palette:** "People: {name}" (one per person), "Split a purchase" (opens the ledger with the most recent uncategorized purchase), "Lend money", "To check".
- **Briefing:** at most one people line:
  - "Ali has owed you €79 for 2 weeks" (at 14 or 28 days, never the same line twice);
  - or "You paid €240 for others this month, €180 is back";
  - plus the weekly "AI settled 4 paybacks, €212".
- `npm run feature-map` regenerates `FEATURES.md`.

---

## 13. Removal, rules and docs

- **Remove:**
  - the "Lent to X / Owed to X" wealth items and `parseIouName` (`lib/finance/wealth.ts`, `net-worth-source.ts`);
  - `iou_repayments`;
  - the `iou_create` and `iou_settle` proposal kinds;
  - `lib/finance/iou.ts` and `lib/ai/iou-*`;
  - the chat tools `iou_propose` and `iou_findRepayments`;
  - the cash reconciliation form;
  - their tests.

  Drop the tables in the migration; there's no backfill.
- **AGENTS.md:** replace "Two AI writes skip cards" with **"Deterministic bookkeeping writes"**, marked AI, logged and undoable. It lists:
  - the organizer;
  - `transactions_setCategory`;
  - auto-settle;
  - named splits from chat and voice;
  - certain merchant-refund links;
  - refunds divided on shared purchases;
  - small FX closes;
  - re-sync re-points;
  - dropped pending splits;
  - owner rules (always split, recurring templates, trips).

  Add a row to "Rules and what enforces them": a test that walks every write path and checks it writes an undoable event.
- **README:** a People and shared money section. **Docs:** keep this file and the deep dive in step with what's built.
- **The PR:** screenshots (light, dark and mobile) of the Split editor, the payback drawer, People, the Home card sizes, the cash gap and To check; the Speed section.

## Browser journey (one spec)

1. Split Baraka €87 evenly with Ali and Sara.
2. Ali's €29 arrives with reference `MON-…` and is settled by the AI.
3. Ali's line shows paid back, and the Home card shows €29 owed.
4. Sara's €29 arrives with only her name in the description, so it waits in To check; one tap confirms it and teaches the alias.
5. Undo Ali's payback: it's open again.
6. Reset all data: People is empty.
