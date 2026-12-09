# US-123 — Research and decisions

Planning only; checked against `main` (`f23d799`, US-120 merged) on 2026-12-04. Requirements
live in [OPT-29 / US-123](https://linear.app/optionswheel/issue/OPT-29/us-123-flag-a-pmcc-with-no-open-short-call-action-queue-alert-and-top)
(no comments on the issue). The story was written on 2026-10-08, before US-107's PMCC
evaluation path, US-115, US-119 and US-120 shipped; this file reconciles it with `main`.
No unresolved research questions remain; product decisions with a chosen default are under
[Open Questions](#open-questions).

## Starting point: what `main` already provides

| Story assumption (Linear, Oct)                                                                                     | What `main` has                                                                                                                                                                                                                                                                                                                                                                                                                                     | Consequence for US-123                                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "`EVALUABLE_QUERY` only selects `CSP_OPEN`/`CC_OPEN`"; whichever of US-107/US-123 lands first builds the PMCC path | **US-107 built it** (Done). `loadPmccEvaluableRows({ db, heldIds, logger })` in `src/main/services/evaluate-alerts.ts` selects every `status = 'ACTIVE' AND strategy_type = 'PMCC' AND phase = 'PMCC_OPEN'` position, replays `pmccOpenLegs(legs)` and emits one `EvaluableRow` with the short-leg fields **null and `instrumentType: null`** when no short is open, plus `leapsStrike` / `leapsExpiration`. Per-candidate `try/catch` + `heldIds`. | Reused unchanged. The no-short state is already on the engine input as `phase === 'PMCC_OPEN' && instrumentType === null`. The service only passes `ticker` through (ADR 3) and logs (ADR 9).                                           |
| "Short-leg wheel rules are _inapplicable_ (not skipped) on a LEAPS-only PMCC"                                      | Done by US-107: `RuleLeg = 'short' \| 'leaps'`, `LEG_PRESENT` (`short` ⇔ `instrumentType !== null`, `leaps` ⇔ `phase === 'PMCC_OPEN'`), `RuleDefinition.leg`, `evaluatePosition` filters `RULES` to applicable rules first. ADR `alert-rules-declare-their-leg`.                                                                                                                                                                                    | The new rule is a `leaps`-leg rule. Its leg table becomes exported so the queue badge reads it (ADR 6).                                                                                                                                 |
| Dismissal keyed `(position_id, rule_code)`; dismissal cleared once the rule stops matching                         | `upsertOpenAlert` returns `suppressed` for a dismissed key; the match still enters `keepOpenKeys`; `clearStaleDismissals` resolves a dismissed row whose key is not kept. Partial unique indexes on open / dismissed.                                                                                                                                                                                                                               | No change, no migration. AC "dismissed stays dismissed until a short is sold, then can fire again" holds as long as an evaluation runs between the sale and the next retirement (OQ 6).                                                 |
| `orderDte` for a PMCC with `short === null` returns the LEAPS DTE                                                  | `src/main/core/position-order.ts`: `orderDte(item) = item.pmcc ? pmccNextDecisionDte(item.pmcc.legs) : item.dte`. `pmccNextDecisionDte` (nearest SHORT, else nearest LONG) is **also** the US-108 card's `"{n}d to next decision"` subline (`src/renderer/src/lib/pmcc-card-display.ts`).                                                                                                                                                           | Change `orderDte`, **not** `pmccNextDecisionDte`, so the card keeps showing the LEAPS DTE (AC "the row still shows the LEAPS DTE") (ADR 5).                                                                                             |
| "A no-short row now reads `$80.00 / No short open`" (US-105)                                                       | US-108's card replaced that row. A no-short PMCC card shows its `L` leg block with the LEAPS DTE and the state line `LEAPS open · no short call` (`pmccCoverageLabel`, `src/renderer/src/lib/pmcc-coverage.ts`). The text "No short open" no longer appears in the list.                                                                                                                                                                            | The ordering e2e asserts the LEAPS leg DTE and `LEAPS open · no short call`, the shipped wording of "No short open".                                                                                                                    |
| "`ManagementQueueRow` casts `phase` for the `PhaseBadge`"                                                          | No cast. US-106/US-107 pass `label={item.phase === 'PMCC_OPEN' ? pmccBadgeLabel(item.ruleCode) : undefined}`; `pmccBadgeLabel` is `'PMCC · LEAPS'` only for `PMCC_LEAPS_ROLL_WINDOW`, else `'PMCC · short call'`. `ManagementQueueItem.ruleCode` exists (US-107).                                                                                                                                                                                   | Without a change a `NO_SHORT_OPEN` row would read **`PMCC · short call`** — wrong, there is no short. ADR 6.                                                                                                                            |
| A closed PMCC is excluded from evaluation                                                                          | US-120: closing writes `LEAPS_CLOSE`, sets `phase = 'PMCC_CLOSED'`, `status = 'CLOSED'`. `PMCC_CANDIDATE_QUERY` filters `ACTIVE` + `PMCC_OPEN`, so the next run resolves every alert of the position. `pmccOpenLegs` still returns the last-held LEAPS after a close (US-120 ADR), so a closed PMCC's list `pmcc.legs` is `[LONG]` with no SHORT.                                                                                                   | Two gaps: (a) close does not run an evaluation, and `listManagementQueue` does not filter by position status, so the alert stays in the queue until the next run (ADR 7); (b) a closed PMCC's legs look "no short" to the sort (ADR 5). |
| Empty-state copy "All active wheels…"                                                                              | `src/renderer/src/components/ManagementQueue.tsx`: "All active wheels are outside the management window and below their alert thresholds." Not asserted by any e2e (they wait on "No positions need attention right now").                                                                                                                                                                                                                          | Reword to "positions" (ADR 8, OQ 3).                                                                                                                                                                                                    |
| Alert job clock                                                                                                    | `src/main/index.ts` registers the job with `now: fakeClock?.now()`; `positions:list` values DTE with `new Date()` (`toListItems(db, rows, new Date())`).                                                                                                                                                                                                                                                                                            | e2e uses run-day-relative dates with the real clock (closed session), as US-106/107 do; service tests pin `now`.                                                                                                                        |

### Existing tests this story must change (they assert "nothing open" on a LEAPS-only PMCC)

Adding a rule that fires on every LEAPS-only PMCC breaks five assertions that were true
before. Each keeps its original intent (the **short-leg** rules resolve) and gains a
positive control for `NO_SHORT_OPEN`:

| File                                             | Test                                                                                              | Assertion that breaks                                                                 |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `src/main/services/evaluate-alerts-pmcc.test.ts` | US-106 `excludes a PMCC whose short call was closed by %s and resolves its prior alerts` (3 rows) | `rowsFor(db, PMCC_ID).every((r) => r.status === 'resolved')`                          |
| `src/main/services/evaluate-alerts-pmcc.test.ts` | US-107 S4 `keeps the LEAPS alert once the short expires…`                                         | `openRowsFor(db, PMCC_ID)` equals only the LEAPS row                                  |
| `src/main/core/alerts.property.test.ts`          | `evaluates no rule but PMCC_LEAPS_ROLL_WINDOW on a PMCC with no short call…`                      | `codes.filter((c) => c !== LEAPS_RULE)` is `[]`                                       |
| `src/main/core/alerts.test.ts`                   | `evaluates only the LEAPS rule when the PMCC has no short call: one LEAPS match, no skips`        | exactly one match                                                                     |
| `e2e/pmcc-assignment-risk-alert.spec.ts`         | `A PMCC with no open short call is not evaluated`                                                 | every XYZ alert `resolved`; `expectNoLeapsReference` (the new summary names `$80.00`) |
| `e2e/pmcc-leaps-roll-window-alert.spec.ts`       | `A PMCC with only the LEAPS open is still evaluated for this rule`                                | the LEAPS row is the only open XYZ alert                                              |
| `src/main/core/position-order.test.ts`           | `orders a PMCC with only its LEAPS open by the LEAPS DTE, ahead of held shares`                   | expected order `MSFT, AAPL, XYZ, SHARES` becomes `XYZ, MSFT, AAPL, SHARES`            |

## Options-expert review

Applied `.claude/skills/options-expert/SKILL.md` (with `docs/options-expert/interview-and-edge-cases.md`
§ PMCC-Specific Failures) to the story and to the question put by the coordinator.

**Expert take.** A LEAPS with no short against it is a long call, full stop: full delta,
full theta, no income offsetting the decay. Practitioners treat it as "inventory waiting to
be put to work" — the next decision is always _sell the next short_ (or _close_), and it is
due now, not when the LEAPS nears its roll window. Surfacing it at the top of the list and
as a MED queue item matches how traders triage: income/opportunity, not a risk event. That
confirms the story's urgency and the "always DTE 0" sort.

**Question: does an expired-but-unrecorded short call count as "no short open"?**
_Expert view: no — keep the predicate on recorded open legs._

- After the expiration date the contract's fate is decided (expired worthless, or exercised
  against the trader if it closed in the money), but the journal does not know which until
  US-119's `Record Expiration →` (or US-111's assignment flow) records it. The required
  decision is "record what happened", not "sell the next short".
- Calling it "uncovered" would be wrong in the dangerous case: a short that closed ITM may
  have been **assigned** — the trader is short 100 shares, which is the opposite of an idle
  LEAPS. The summary "the LEAPS is uncovered" would mislead exactly when it matters most.
- US-119 established the convention "replay of recorded legs, never the calendar"
  (`pmccOpenLegs`); the alert and the sort both read `pmccOpenLegs`, so they agree with the
  detail header and the card.
- **Sort:** no change needed. The unrecorded short's DTE is negative, and the list already
  orders by it, so the row sorts **ahead of** every DTE-0 row, including no-short PMCCs.
  That is the right place: it is more urgent than an idle LEAPS.
- **Alert:** this story raises nothing for it (no `NO_SHORT_OPEN`, and `EXPIRATION_IMMINENT`
  stops at `dte >= 0`). A "short call expired — record the outcome" alert is a good
  follow-up story (OQ 4). Once the trader records the expiry, `NO_SHORT_OPEN` fires on the
  next run.

**Other expert notes carried into the plan.**

- **Tie at 0.** A short expiring today (DTE 0) and an idle LEAPS tie. Expiration day carries
  pin/assignment risk and is the more urgent of the two, but the story says "as if its DTE
  were 0"; the sort stays stable with no tie-breaker (OQ 7).
- **Expired LEAPS** (LEAPS DTE < 0, not recorded). `NO_SHORT_OPEN` still fires. Reconciling
  an expired LEAPS is out of scope (US-107 said the same); the alert prompting a review is
  harmless there.
- **Deliberate holds** (earnings, low IV). Dismissal is the only mute, as the story says;
  the sort ignores dismissal by design. Validate with traders whether a "holding through
  earnings" mute is wanted (story's deferred question).
- **Partial coverage** (2 LEAPS, 1 short) is _not_ "no short": a short is open. Out of scope.

## Architecture Decisions

### ADR: Reuse US-107's PMCC evaluation path unchanged

- **Decision:** No selection change. `NO_SHORT_OPEN` reads the existing `EvaluableRow`
  produced by `loadPmccEvaluableRows`: a PMCC with an open LEAPS and no open short already
  arrives as `phase: 'PMCC_OPEN'`, `instrumentType: null`, `leapsStrike: long.strike`.
  Per-candidate isolation, the `heldIds` keep-open set and the "no LEAPS → not evaluable"
  rule all apply as shipped.
- **Why:** The story's "whichever lands first builds it" clause: US-107 landed first
  (ADR `pmcc-alerts-select-current-short-by-ledger-replay`, US-107 amendment). Its
  `pmccOpenLegs` replay is the same source the list and the detail use, so the alert, the
  sort and the card cannot disagree on whether a short is open.
- **Alternatives considered:** A second PMCC query for LEAPS-only positions (duplicates
  US-107's path). Extending `activeLegSubquery` (rejected by US-106; it feeds
  `positions:get` / `positions:list`, where a PMCC's `activeLeg` is deliberately null).

### ADR: `NO_SHORT_OPEN` is a LEAPS-leg rule whose test is "the short leg is absent"

- **Decision:** Append to `RuleCode` and `RULES` in `src/main/core/alerts.ts`:
  `code: 'NO_SHORT_OPEN'`, `urgency: 'medium'`, leg `leaps` (present iff `PMCC_OPEN`),
  `test: (input) => !LEG_PRESENT.short(input)`, summary helper
  `noShortOpenSummary(input: NoShortOpenInput)` →
  `` `No short call open — the ${input.ticker} ${formatStrike(input.leapsStrike)} LEAPS is uncovered.` ``.
  `missingData` returns `MISSING_STRIKE` only when the short is absent **and** `leapsStrike`
  is not numeric (`isNumeric`); with a short open it returns `null`. Quick action is the
  registry default `Review position`, which already navigates to `#/positions/<id>`.
- **Why:** The predicate is on open legs, not on the event that emptied them (expiry,
  buyback, assignment, US-111's "cover and keep"), so US-111 needs no change here. "Short
  absent" has one definition — `LEG_PRESENT.short` — shared with the short-leg rules'
  applicability, so `NO_SHORT_OPEN` and the short-leg rules are mutually exclusive by
  construction. Guarding the strike skip on short-absence keeps US-107's property "LEAPS
  fields never change a short-leg evaluation" true: a PMCC with a short open and a null
  `leapsStrike` must not gain a `NO_SHORT_OPEN` skip. The strike guard exists, like US-107's,
  so `formatStrike` never prints `$0.00`.
- **Alternatives considered:** A third leg kind (`leapsOnly`, present iff PMCC with no
  short) — declarative, but widens `RuleLeg` and `LEG_PRESENT` for one rule and makes the
  rule's `test` a constant `true`. A `hasShortOpen: boolean` engine field (redundant with
  `instrumentType`; the story says not to widen the input for the predicate). Gating on
  short DTE < 0 for an expired-unrecorded short (rejected by the expert review above).

### ADR: `ticker` is the one field added to `AlertEvaluationInput`

- **Decision:** Add `ticker: string` to `AlertEvaluationInput`; `toEvaluationInput` sets
  `ticker: row.ticker`. `NoShortOpenInput = Pick<AlertEvaluationInput, 'ticker' | 'leapsStrike'>`.
  The test builders (`makeInput` in `alerts.test.ts`, `input()` in `alerts.property.test.ts`)
  default `ticker: 'XYZ'`.
- **Why:** The AC fixes the summary literally ("No short call open — the XYZ $80.00 LEAPS
  is uncovered."), and the engine input has no ticker. The predicate needs nothing new;
  only the summary does. The technical note "do not widen `AlertEvaluationInput`" predates
  US-107, which already widened it with `leapsDte` / `leapsStrike`; one plain string is
  the smallest change that keeps the AC's wording. Flagged as OQ 1.
- **Alternatives considered:** Drop the ticker from the summary ("No short call open — the
  $80.00 LEAPS is uncovered."): no input change, consistent with every other summary (none
  repeats the ticker the row already shows), but contradicts the AC literal. Have the
  service compose the summary (moves rule copy out of the pure registry).

### ADR: The predicate is recorded open legs; an expired-but-unrecorded short is still open

- **Decision:** Neither the alert nor the sort consults the calendar for the short leg. A
  short whose expiration has passed with no `SHORT_CALL_EXPIRED` / `SHORT_CALL_CLOSE` /
  `SHORT_CALL_ASSIGNED` leg is open: `instrumentType: 'CALL'` (no `NO_SHORT_OPEN`), and
  the list orders it by its own negative DTE.
- **Why:** Options-expert review above. Matches US-119's "replay of recorded legs, never the
  calendar" and every other reader of `pmccOpenLegs`.
- **Alternatives considered:** Treat `shortDte < 0` as no short (misleading "uncovered"
  when the short may have been assigned; the sort would _lower_ the row from negative DTE
  to 0).

### ADR: An active PMCC with no open short orders as DTE 0; `pmccNextDecisionDte` is unchanged

- **Decision:** In `src/main/core/position-order.ts`, add `export const NO_SHORT_ORDER_DTE = 0`
  and a required `status: WheelStatus` on `PositionOrderInput`. `orderDte(item)` returns
  `NO_SHORT_ORDER_DTE` when `item.pmcc` is set, `item.status === 'ACTIVE'` and
  `item.pmcc.legs` holds no `SHORT` leg; otherwise it is unchanged
  (`pmccNextDecisionDte(legs)` for a PMCC, `item.dte` for a wheel). `pmccNextDecisionDte`
  itself is untouched. The engine knows nothing of alerts, so dismissal cannot move the row.
  `listPositions` and the renderer's `insertPositionListItem` already pass full
  `PositionListItem`s, which carry `status`.
- **Why:** AC: "ordered as if its DTE were 0 … the row still shows the LEAPS DTE";
  "sorting does not depend on the alert's state". `pmccNextDecisionDte` also drives the
  card's `"{n}d to next decision"` subline, so changing it would print `0d`. The status gate
  is needed because a closed PMCC's legs read `[LONG]` after US-120 (US-120 kept
  `pmccOpenLegs` returning the sold LEAPS), so without it every closed PMCC would float to
  the top of the Closed section. `status` is required, not optional, so no caller can
  silently omit it and turn a closed PMCC into an idle one.
- **Alternatives considered:** Change `pmccNextDecisionDte` (breaks the card subline).
  Gate on `phase === 'PMCC_OPEN'` (a PMCC row's phase is `PmccListPhase`, possibly an
  unknown future phase; `status` is the list page's own Active/Closed split). Return
  `-Infinity` or sort no-short rows in a separate band (story says "as if 0", tie with
  DTE-0 rows is acceptable).

### ADR: Export the rule→leg table; the queue badge reads it

- **Decision:** Replace the per-rule `leg` field on `RuleDefinition` with an exported
  exhaustive `RULE_LEG: Readonly<Record<RuleCode, RuleLeg>>` (and export `type RuleLeg`).
  `evaluatePosition` filters on `LEG_PRESENT[RULE_LEG[rule.code]](input)`. `NO_SHORT_OPEN`
  and `PMCC_LEAPS_ROLL_WINDOW` map to `leaps`; every other code to `short`. In
  `ManagementQueueRow.tsx`, `PMCC_LEG_LABEL: Record<RuleLeg, string>` and the badge label is
  `PMCC_LEG_LABEL[RULE_LEG[item.ruleCode]]` for a `PMCC_OPEN` row, so a `NO_SHORT_OPEN` row
  reads `PMCC · LEAPS`.
- **Why:** Without a change the row would read `PMCC · short call` for a position that has
  no short. The renderer already imports values from `src/main/core/alerts.ts`
  (`isNumeric`, `strikeProximitySummary`, `resolveManagementWindowDte`), so it can read the
  registry's own table instead of a second literal list that drifts with the next LEAPS
  rule. A `Record<RuleCode, RuleLeg>` keeps US-107's guarantee (a rule without a leg fails
  to compile) and extends it to every persisted code. The renderer's literal compare
  `ruleCode === 'PMCC_LEAPS_ROLL_WINDOW'` goes away.
- **Alternatives considered:** Add `|| ruleCode === 'NO_SHORT_OPEN'` to `pmccBadgeLabel`
  (second copy of the registry). Keep `leg` on `RuleDefinition` and derive the map with
  `Object.fromEntries` (needs a cast). A dedicated `PMCC · no short` label (OQ 5).

### ADR: The Management Queue lists only alerts of active positions

- **Decision:** `listManagementQueue` (`src/main/services/alerts.ts`) adds
  `AND p.status = 'ACTIVE'` to its `WHERE`. The alert rows themselves are still resolved by
  the next evaluation run (closed positions are not evaluable), unchanged.
- **Why:** AC "When the trader closes the PMCC by selling the LEAPS / Then the NO_SHORT_OPEN
  alert … no longer appears in the queue" has no evaluation step, and nothing on the close
  path resolves alerts: US-120's `useClosePmccPosition` only invalidates the queue query,
  whose SQL joins positions without a status filter. One predicate in the read path makes
  "a closed position carries no queue items" true for every close (US-120, wheel call-away
  and CSP/CC closes, US-111's closing settlements) without touching any write service.
  Contract: `contracts/alerts-list.md`.
- **Alternatives considered:** Resolve the position's open/dismissed alerts inside the
  close transaction (touches US-120's service, and every future close path, including
  US-111's, must remember to do it). Run `evaluateAlerts` after a close (async market-data
  fetch on a write path). Leave it to the next scheduled run (the job parks while the
  market is closed, so the row could linger overnight). Flagged as OQ 2 because the filter
  also applies to wheels.

### ADR: Empty-state copy says "positions"

- **Decision:** `ManagementQueue.tsx` empty state second line becomes
  "All active positions are outside the management window and below their alert thresholds."
  The heading "No positions need attention right now" is unchanged.
- **Why:** The queue now carries PMCC rules, one of which (`NO_SHORT_OPEN`) is not a
  threshold on a wheel. "wheels" is wrong for a PMCC-only book. Smallest wording change;
  no e2e asserts the old line (they wait on the heading).
- **Alternatives considered:** A sentence naming PMCC coverage ("…and every PMCC has a
  short call open") — longer, and dismissed no-short alerts also leave the queue empty.
  OQ 3.

### ADR: INFO on every alert open and resolve, emitted by the persistence primitives

- **Decision:** In `src/main/services/alerts.ts`, `upsertOpenAlert` logs
  `logger.info({ positionId, ruleCode, urgency, alertId }, 'alert_opened')` on insert
  (replacing the DEBUG `alert_inserted`), and `resolveStaleRows` logs
  `logger.info({ alertId, positionId, ruleCode, from: fromStatus }, 'alert_resolved')` per
  resolved row (the count stays DEBUG). In `evaluate-alerts.ts`, `loadPmccEvaluableRows`
  logs DEBUG `pmcc_alert_legs_selected` `{ positionId, leapsLegId, shortLegId }` (short id
  `null` when no short is open). No logging in `src/main/core/`.
- **Why:** Story: "INFO when the rule opens or resolves for a position; DEBUG for the
  evaluation inputs." Logging it generically at the one place rows open and resolve covers
  `NO_SHORT_OPEN` without a rule-specific branch in the service, and gives every rule the
  same business event. No test or e2e reads `alert_inserted` (checked). The DEBUG line is
  the PMCC input the rule reads; wheel inputs already show in `alert_rule_skipped` /
  `alert_evaluation_targets_loaded`.
- **Alternatives considered:** A `NO_SHORT_OPEN`-only INFO in `evaluateAlerts` (needs the
  resolved rows back from `resolveAlertsNotIn`, changing its return type and 39 call sites
  in `alerts.test.ts`). Leave logging as is (fails the story's logging note).

## Open Questions

None block planning. Each has a chosen default the plan builds; John can overturn any of
them before or during implementation.

1. **Summary wording vs "do not widen the input".** The AC's summary names the ticker; the
   engine input has none. _Default:_ add `ticker: string` to `AlertEvaluationInput` and keep
   the AC literal (ADR 3). _Alternative:_ drop "XYZ" from the summary and leave the input
   alone — then the AC text and e2e literal change to
   "No short call open — the $80.00 LEAPS is uncovered."
2. **Queue hides closed positions' alerts for every strategy.** _Default:_ yes,
   `listManagementQueue` filters `p.status = 'ACTIVE'` (ADR 7). This also removes a closed
   wheel's stale rows from the queue immediately instead of at the next run.
3. **Empty-state copy.** _Default:_ "All active positions are outside the management window
   and below their alert thresholds." (ADR 8). The mockups (`us-51`, `epic-09-*`) keep the
   old line; they are design history, not changed here.
4. **Expired-but-unrecorded short call.** _Default (expert):_ not "no short open"; no
   `NO_SHORT_OPEN`, sorted by its own negative DTE (already ahead of DTE 0). Suggest a
   follow-up story for a "short call expired — record the outcome" alert; today such a
   position raises no queue item.
5. **Queue badge for `NO_SHORT_OPEN`.** _Default:_ `PMCC · LEAPS` (the leg the rule reads,
   from `RULE_LEG`). _Alternative:_ a third label, e.g. `PMCC · no short`.
6. **Dismissal re-arm needs an evaluation between the sale and the next retirement.** If the
   trader records a new short _and_ its expiry with no evaluation run in between (e.g. a
   back-fill while the market is closed), the old dismissal is never cleared and the new
   no-short state stays suppressed. _Default:_ accept the existing US-59 behaviour, as the
   story says ("use the existing behaviour"); in live use the job runs every minute during
   market hours and a short lives days to weeks.
7. **Tie with a DTE-0 option.** _Default:_ no tie-breaker; the stable sort keeps SQL order
   between an idle LEAPS and a short expiring today. The expert would put the expiring
   short first.
8. **Card subline.** The no-short card keeps `"{LEAPS DTE}d to next decision"` while it sorts
   as DTE 0. _Default:_ unchanged (AC: "the row still shows the LEAPS DTE"); US-118's cockpit
   owns the detail-page "next decision" wording.

## Cross-story notes

- **US-111 (short-call assignment, planned in parallel).** The predicate reads
  `pmccOpenLegs`; nothing here depends on which event emptied the short. Two requirements on
  US-111: (a) any **new** leg role that ends a short must be added to
  `SHORT_CALL_CLOSING_ROLES` in `src/main/services/pmcc-ledger.ts` (or recorded as
  `SHORT_CALL_ASSIGNED`), or the alert and the sort will keep treating the short as open;
  (b) settlements that close the PMCC must set `status = 'CLOSED'` (as US-120 does), which
  removes it from evaluation and, with ADR 7, from the queue at once. "Cover and keep"
  leaves the LEAPS open with no short, so `NO_SHORT_OPEN` fires on the next run with no
  US-111 change.
- **US-118 (PMCC detail cockpit, planned in parallel).** Its NO SHORT CALL lane is a
  separate live derivation and does not read this alert. If US-118 maps queue rule codes to
  cockpit lanes, `NO_SHORT_OPEN` is a new `RuleCode` to handle (or ignore, like
  `WHEEL_LANES` does for `PMCC_*`). Files both stories may touch: `ManagementQueueRow.tsx`
  (if US-118 reuses the PMCC badge) and `src/main/core/alerts.ts` (if US-118 reads
  `RULE_LEG`).
- **Spec drift to fix with `/update-spec us-123`:** `docs/spec/contracts/ipc-handlers.md`
  (positions:list order note), `docs/spec/domain/alerts.md` (new rule, `RULE_LEG`, queue
  filter, INFO events), ADR `alert-rules-declare-their-leg` (leg moves from a field to
  `RULE_LEG`), `docs/spec/architecture/02-adrs/management-queue-read-path.md` (status filter).

## Sources checked

- Linear OPT-29 (story, technical notes, relations); no comments.
- `plans/us-106/`, `plans/us-107/`, `plans/us-119/`, `plans/us-120/`.
- `mockups/epic-09-pmcc-alerts.mdx` (queue row and badge conventions; no US-123 screen),
  `mockups/us-107-pmcc-leaps-dte-alert.mdx`, `mockups/us-51-management-queue-dashboard.mdx`.
- `src/main/core/{alerts,position-order,types}.ts`, `alerts.test.ts`,
  `alerts.property.test.ts`, `position-order.test.ts`, `position-order.property.test.ts`.
- `src/main/services/{evaluate-alerts,alerts,pmcc-ledger,list-positions,list-positions-pmcc,close-pmcc-position}.ts`,
  `evaluate-alerts-pmcc.test.ts`; `src/main/index.ts` (alert job, fake clock);
  `src/main/pmcc-phase.ts`; `src/main/schemas.ts` (`PositionListItemBase`, `PmccListItem`).
- `src/renderer/src/components/{ManagementQueue,ManagementQueueRow,PhaseBadge,PositionsGrid}.tsx`,
  `src/renderer/src/lib/{position-list-items,pmcc-card-display,pmcc-coverage,card-actions}.ts`,
  `src/renderer/src/pages/PositionsListPage.tsx`, `src/renderer/src/hooks/useClosePmccPosition.ts`.
- `e2e/{alert-helpers,pmcc-alert-helpers,pmcc-ledger-helpers,pmcc-sell-short-helpers,position-card-helpers,pmcc-card-readers}.ts`,
  `e2e/{pmcc-assignment-risk-alert,pmcc-leaps-roll-window-alert,management-queue}.spec.ts`.
- Spec: `docs/spec/domain/alerts.md`, `docs/spec/contracts/ipc-handlers.md`,
  `docs/spec/architecture/02-adrs/{alert-rules-declare-their-leg,alert-evaluation-job-cadence,management-queue-read-path}.md`.
- Options expert: `.claude/skills/options-expert/SKILL.md`,
  `docs/options-expert/interview-and-edge-cases.md`.
