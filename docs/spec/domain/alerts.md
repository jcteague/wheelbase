# Management Alerts

<!-- generated:from us-50,us-51,us-52,us-53-54-55,us-56,us-59,us-62,us-70,us-106,us-107,us-123 -->

## Overview

Management alerts are the queue of "something needs your attention" signals the
app raises against active positions. A scheduled job evaluates every active
CSP/CC wheel position — and, since US-106, every active PMCC (since US-107, every
PMCC whose LEAPS is open) — against a set of built-in rules and persists the results in the
`alerts` table, where each alert is deduplicated per `(position, rule)`, updated
in place while its condition holds, and resolved (never deleted) once the
condition clears. The evaluation engine is a pure function; persistence,
scheduling, market-data fetching, and logging live in the service and
main-process layers around it.

US-50 establishes this backbone with two DTE rules — `EXPIRATION_IMMINENT` (the
active option leg has `0 ≤ DTE ≤ 5`) and `MANAGEMENT_WINDOW` (6 ≤ DTE ≤ the
management-window threshold, default 21). The engine and table are built
open/closed so additional Classic Wheel rules and the renderer-facing queue
(US-51) attach without schema or control-flow changes.

US-53/54/55 land the first three Classic Wheel rules on top of that backbone:
`MANAGEMENT_WINDOW` now spans US-50 (engine implementation) plus US-53 (AC-driven
verification), while `PROFIT_TARGET` (US-54) and `STRIKE_PROXIMITY` (US-55) are
newly shipped — they are no longer "later" rules. Because the latter two need
live prices, `evaluateAlerts` became **async** with an injected market-data
provider dependency: the service pre-fetches live option mids and underlying
prices at the boundary and passes plain values into the still-pure engine.

US-56 adds `EARNINGS_PROXIMITY`: a medium-urgency, phase-agnostic rule that fires
when a position's next earnings event is within 10 calendar days and on/before
the active leg's expiration. It brings a new earnings-date feed — a standalone
Finnhub integration (free tier, per-ticker calendar query) consumed by
`evaluateAlerts` as a **third** concurrent degradeable boundary fetch. No schema,
IPC, or renderer change was needed; the US-51 queue displays the new rule code
transparently. US-70 later moved that feed's cache from an in-module 12 h TTL into
the persisted [`earnings_date`](../schema/tables.md#earnings_date) table and widened
its result to a four-state lookup; the alert rule's behaviour and its 30-day horizon
are unchanged.

US-51 adds the read/display half: a `listManagementQueue` read path that enriches
the persisted open alerts with their position's `ticker` and `phase` and sorts
them by urgency for the dashboard "management queue". No engine or schema work is
required — it consumes the US-50 table as-is, and new rule codes flow through it
transparently.

US-52 formalizes `EXPIRATION_IMMINENT` as its own high-urgency rule and pins down
its contract: it fires only inside the final five days (`0 ≤ DTE ≤ 5`) on active
short option legs, its threshold is a fixed built-in (independent of the
configurable management window), and it stays mutually exclusive with
`MANAGEMENT_WINDOW`. The behavior already existed in the US-50 registry, so US-52
required no new migration, IPC channel, or renderer contract — the work was
regression hardening (direct core/service/e2e coverage) around the existing rule.

US-59 adds a `Dismiss` action on open queue alerts: dismissing transitions a row
to `status = 'dismissed'` with a `dismissed_at` timestamp and hides it from the
open queue, while making the evaluation job's upsert logic dismissal-aware so a
still-true condition doesn't silently re-open it. Once the condition genuinely
clears, the dismissed row retires to `resolved` (preserving `dismissed_at`); if
it later returns, a fresh open row is created with a new `triggered_at` — the
same resolve→refire lifecycle already established for open alerts.

US-62 adds `COVERED_CALL_BREACH`: the covered-call counterpart to
`STRIKE_PROXIMITY`. It fires medium-urgency when a `CC_OPEN` position's underlying
trades **at or above** its short-call strike (the call is in the money), reporting
the percent distance above the strike so the trader can decide whether to roll
up-and-out or accept the shares being called away. It reuses the `strike` and
`currentUnderlyingPrice` inputs the market-data rules already carry, needs no
schema/IPC/renderer change, and co-fires independently of the DTE rules.

US-106 adds `PMCC_ASSIGNMENT_RISK` and, with it, makes PMCC positions evaluable for
the first time. The evaluated leg is the PMCC's **current short call**, chosen by
replaying the position's leg ledger (`currentShortCallLeg`) — never the LEAPS. The
rule is a one-sided floor: it opens once the underlying is within 2% **below** the
short strike and stays open at any price at or above it, because a PMCC has no
shares to deliver and the time to roll up-and-out is on the way up. The generic
short-leg rules (`EXPIRATION_IMMINENT`, `MANAGEMENT_WINDOW`, `PROFIT_TARGET`,
`EARNINGS_PROXIMITY`) ride along on that short; the wheel-only rules stay
phase-gated. The management queue shows a `PMCC · short call` badge in place of
the phase badge on PMCC rows. No schema, migration, or production IPC change. See
[US-106](../features/us-106-pmcc-assignment-risk-alert.md) and
[pmcc-alerts-select-current-short-by-ledger-replay](../architecture/02-adrs/pmcc-alerts-select-current-short-by-ledger-replay.md).

US-107 adds `PMCC_LEAPS_ROLL_WINDOW`, the first rule that reads the PMCC's **LEAPS**:
a medium-urgency alert while the LEAPS has `0 ≤ DTE ≤ 60`, whether or not a short
call is open, so the routine LEAPS roll is not missed. To support it, every rule now
declares the leg it reads (`short` or `leaps`); a rule whose leg is absent is
_inapplicable_ — neither a match nor a skip — so a LEAPS-only PMCC's stale short-leg
alerts resolve instead of being held open. PMCC selection widens from "current short
call open" to "LEAPS open" (via `pmccOpenLegs`), with the short-leg fields null when
no short is open; the LEAPS is never quoted. The queue item gains an additive
`ruleCode`, and the PMCC badge becomes leg-aware (`PMCC · LEAPS` / `PMCC · short
call`). No schema or migration change. See
[US-107](../features/us-107-pmcc-leaps-roll-window-alert.md) and
[alert-rules-declare-their-leg](../architecture/02-adrs/alert-rules-declare-their-leg.md).

US-123 adds `NO_SHORT_OPEN`, a second LEAPS-leg rule: a medium-urgency alert on every
active PMCC whose LEAPS is open with no short call open (`No short call open — the XYZ
$80.00 LEAPS is uncovered.`). It reads the recorded open legs through US-107's path, so
it opens whatever emptied the short (expiry, buyback, assignment with the LEAPS kept)
and resolves when a new short is sold or the PMCC closes. The rule→leg mapping moves
from a per-rule field to the exported `RULE_LEG` table, which the queue badge now reads
(`PMCC · LEAPS` for this row). The management queue lists only alerts of active
positions, and every alert open and resolve is logged at INFO. The positions list
orders such a PMCC as DTE 0 independently of the alert (see
[US-123](../features/us-123-pmcc-no-short-call-alert.md)). No schema or migration change.

<!-- /generated -->

<!-- generated:from us-50,us-52,us-53-54-55,us-56,us-57-58,us-62,us-106,us-107,us-123 -->

## Built-in rules

Each rule is a pure predicate over one leg of the position (plus, for the
market-data rules, the pre-fetched live prices, and for the earnings rule, the
pre-fetched next-earnings date). Every rule declares that leg (US-107): all rules
but one read the **short** leg — the active CSP/CC leg, or a PMCC's current short
call (US-106) — so "any open short leg" below covers CSP, CC, and the PMCC short
call. `PMCC_LEAPS_ROLL_WINDOW` and `NO_SHORT_OPEN` (US-123) read the PMCC's **LEAPS**.
A rule whose leg is not open on the position is inapplicable: no match and no skip.

| Rule code                | Urgency | Applies to                                  | Triggers when                                                                                                     | Summary template                                                                                                                                                                     | Quick action      |
| ------------------------ | ------- | ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------- |
| `EXPIRATION_IMMINENT`    | high    | any open short leg (CSP / CC)               | active leg `0 ≤ dte ≤ 5`                                                                                          | `Expires in {dte} days at ${strike} strike`                                                                                                                                          | `Review position` |
| `MANAGEMENT_WINDOW`      | medium  | any open short leg (CSP / CC)               | active leg `6 ≤ dte ≤ managementWindowDte` (resolved: per-position override → saved global default → built-in 21) | `{dte} DTE remaining — review for roll or close`                                                                                                                                     | `Review position` |
| `PROFIT_TARGET`          | low     | any open short leg (CSP / CC)               | captured profit `% ≥ target` (resolved: per-position override → saved global default → built-in 50%)              | `{pct}% of max profit captured — consider closing`                                                                                                                                   | `Review position` |
| `STRIKE_PROXIMITY`       | medium  | CSP only (`CSP_OPEN`)                       | `proximityPct = \|price − strike\| / strike × 100 ≤ 1`                                                            | `Stock is {pct}% {above\|below} the ${strike} put strike`                                                                                                                            | `Review position` |
| `EARNINGS_PROXIMITY`     | medium  | any open short leg (CSP / CC)               | `0 ≤ daysToEarnings ≤ 10` **and** `daysToEarnings ≤ dte`                                                          | `Earnings {today\|in 1 day\|in {N} days} before your {YYYY-MM-DD} expiration`                                                                                                        | `Review position` |
| `COVERED_CALL_BREACH`    | medium  | CC only (`CC_OPEN`)                         | `price ≥ strike` (the short call is at/in the money)                                                              | `Stock is {pct}% above the ${strike} call strike — shares may be called away`                                                                                                        | `Review position` |
| `PMCC_ASSIGNMENT_RISK`   | medium  | PMCC only (`PMCC_OPEN`), current short call | unrounded signed `(strike − price) / strike × 100 ≤ 2` (no upper bound)                                           | `Stock is {pct}% below the ${strike} short-call strike — approaching assignment` / `Stock is {pct}% above the ${strike} short-call strike — in the money, LEAPS would have to cover` | `Review position` |
| `PMCC_LEAPS_ROLL_WINDOW` | medium  | PMCC only (`PMCC_OPEN`), the LEAPS          | `0 ≤ leapsDte ≤ 60`                                                                                               | `LEAPS expires {today\|in 1 day\|in {N} days} at ${strike} strike — review for roll or close`                                                                                        | `Review position` |
| `NO_SHORT_OPEN`          | medium  | PMCC only (`PMCC_OPEN`), the LEAPS          | no short call open in the recorded legs (`instrumentType = null`)                                                 | `No short call open — the {ticker} ${strike} LEAPS is uncovered.`                                                                                                                    | `Review position` |

`{strike}` is formatted to two decimals with a leading `$` via `decimal.js`
(`new Decimal(strike).toFixed(2)`); `{pct}` is formatted to one decimal. The two
DTE rules use mutually-exclusive DTE ranges, so `EXPIRATION_IMMINENT` takes
precedence inside 5 DTE without a post-filter and the same leg never produces both
alerts — at 6 DTE the imminent rule does **not** fire and `MANAGEMENT_WINDOW`
fires instead. `EXPIRATION_IMMINENT`'s `0 ≤ dte ≤ 5` bound is a fixed built-in
threshold (`EXPIRATION_IMMINENT_MAX_DTE = 5` in `src/main/core/alerts.ts`),
deliberately independent of the configurable `managementWindowDte`; a leg with
`dte === null` skips with reason `missing_dte` rather than matching. DTE is
computed by the shared `computeDte` helper (`src/main/core/dte.ts`) so queue
messaging stays consistent with the positions list.

`PROFIT_TARGET` captured-percent is `computeUnrealizedPnl`'s `pnlPercent` compared
against the resolved target: a per-position override wins if set, else the saved
global default (editable on the Settings page, US-57), else the hardcoded 50%
fallback (see [Configurable thresholds — resolution precedence](#configurable-thresholds--resolution-precedence)
below). It co-fires with the DTE rules — a position can hold an open
`PROFIT_TARGET` and an open `EXPIRATION_IMMINENT` at once (distinct rule codes →
distinct rows).

`STRIKE_PROXIMITY` is CSP-only and direction-aware: the summary states whether the
underlying is `above` or `below` the put strike (by `price >= strike`), and the
below-strike case appends `" — now in the money"` because that is the genuine
assignment-risk direction. Covered-call breach is the separate `COVERED_CALL_BREACH`
rule (US-62), so `CC_OPEN` positions produce no `STRIKE_PROXIMITY` match and no skip.

`COVERED_CALL_BREACH` is CC-only and the covered-call counterpart to
`STRIKE_PROXIMITY`: it fires when `price ≥ strike` (a one-sided trigger, versus
proximity's two-sided band), so the alert appears the moment the short call reaches
at-the-money (0.0% above) and stays open while it is in the money. The percent-above
reuses the shared `proximityPercent` helper — because the rule only fires at
`price ≥ strike`, the absolute gap equals the signed percent-above, so no separate
signed helper is needed. It co-fires with the DTE rules — a covered call can be both
breached and inside the expiration window at once. A `CC_OPEN` position with an
absent live price skips with `missing_underlying_price` (the open alert is kept
open, not resolved). The engine input for both price-vs-strike rules is the shared
`PriceVsStrikeInput` slice (`'strike' | 'currentUnderlyingPrice'`), which
`StrikeProximityInput` and `CoveredCallBreachInput` alias.

`EARNINGS_PROXIMITY` is phase-agnostic (gap risk applies to CSPs and CCs alike)
and co-fires with every other rule — no cross-rule suppression. Its
`daysToEarnings` is computed at the service boundary via the shared `computeDte`
against the next-earnings date, so `daysToEarnings ≤ dte` is equivalent to
"earnings on or before expiration" using one date-math code path. A recent-past
event yields negative `daysToEarnings`, so the predicate returns false and any
open alert resolves on the next run. The 10-day bound is the fixed built-in
`EARNINGS_PROXIMITY_MAX_DAYS = 10` (`src/main/core/alerts.ts`). The summary
adapts to the day count — `Earnings today …` at 0, `Earnings in 1 day …` at 1,
plural `Earnings in {N} days …` otherwise (post-review fix; the original
always-plural template rendered "Earnings in 1 days" at the most urgent moment).

`PMCC_ASSIGNMENT_RISK` (US-106) matches only `PMCC_OPEN`; every other phase gets
neither a match nor a skip. Its threshold is the fixed built-in
`PMCC_ASSIGNMENT_RISK_MAX_PERCENT_BELOW = 2` (`src/main/core/alerts.ts`) — not
configurable. The predicate uses the **signed, unrounded** Decimal distance, so a
deep-in-the-money call (negative distance) stays matched and a price such as
107.7999 against a $110 strike — which _displays_ as "2.0% below" — stays outside
the band. The summary shows the rounded magnitude via the shared
`proximityPercent` and the direction via `priceDirection` (shared with
`STRIKE_PROXIMITY`; at-the-money reads "0.0% above"). Unlike `STRIKE_PROXIMITY`'s
two-sided band, this is a floor with no ceiling: a stock running through the strike
keeps the alert open. It co-fires with the generic rules — a 4-DTE PMCC short can
hold a HIGH `EXPIRATION_IMMINENT` and a MED `PMCC_ASSIGNMENT_RISK` at once — while
`STRIKE_PROXIMITY` and `COVERED_CALL_BREACH` never fire on a PMCC.

`PMCC_LEAPS_ROLL_WINDOW` (US-107) reads separate engine inputs, `leapsDte` and
`leapsStrike`; the existing `dte` / `strike` / `expiration` / `instrumentType` keep
meaning the short leg, so no short-leg rule can read the LEAPS and the LEAPS rule
cannot read the short. Its 60-day bound is the fixed built-in
`PMCC_LEAPS_ROLL_WINDOW_MAX_DTE = 60` — inclusive, not configurable, no escalation
tier. The `≥ 0` lower bound mirrors `EXPIRATION_IMMINENT`, so an expired LEAPS nobody
recorded stops matching and resolves. The day phrase comes from `inDays`, shared with
`EARNINGS_PROXIMITY`'s summary. It fires on a LEAPS-only PMCC as well as one with a
short open, and co-fires independently with the short-leg rules: on a PMCC with a
2-DTE short and a 30-DTE LEAPS, a HIGH `EXPIRATION_IMMINENT` names the short's strike
and a MED `PMCC_LEAPS_ROLL_WINDOW` names the LEAPS strike, each as its own row.

`NO_SHORT_OPEN` (US-123) tests `!LEG_PRESENT.short(input)`: the same "short present"
definition that gates the short-leg rules, so it never fires together with them. It
skips with `missing_strike` only when no short is open and `leapsStrike` is
non-numeric, so a PMCC with a short open never gains a `NO_SHORT_OPEN` skip. Its
summary names the ticker, the one field US-123 added to `AlertEvaluationInput`
(`NoShortOpenInput = Pick<…, 'ticker' | 'leapsStrike'>`). A short whose expiration has
passed without a recorded expiry, close or assignment still counts as open: no
`NO_SHORT_OPEN`. On a PMCC with no short and a LEAPS inside 60 DTE, both LEAPS rules
fire as separate MED rows.

**Leg applicability (US-107, US-123).** Each rule code maps to the leg it reads in the
exported, exhaustive `RULE_LEG: Readonly<Record<RuleCode, RuleLeg>>` (US-123 moved it
there from a per-rule `leg` field, so the renderer can read it too), and
`evaluatePosition` filters `RULES` through `LEG_PRESENT[RULE_LEG[rule.code]]` before
computing skips and matches:

```text
short present ⇔ instrumentType ≠ null      (always true for a wheel row; false on a LEAPS-only PMCC)
leaps present ⇔ phase = 'PMCC_OPEN'
```

So on a LEAPS-only PMCC every short-leg rule — including `PMCC_ASSIGNMENT_RISK`,
whose `priceVsStrikeMissingData('PMCC_OPEN')` guard would otherwise skip with
`missing_strike` — is inapplicable, and on a wheel position the LEAPS rule is. LEAPS
presence is keyed on the phase rather than on `leapsDte`, so a PMCC whose LEAPS
expiration is unreadable still _skips_ (keeping its alert) instead of resolving it.
See [alert-rules-declare-their-leg](../architecture/02-adrs/alert-rules-declare-their-leg.md).

<!-- /generated -->

<!-- generated:from us-57-58 -->

## Configurable thresholds — resolution precedence

`MANAGEMENT_WINDOW`'s DTE threshold and `PROFIT_TARGET`'s percent threshold are
each resolved through the same three-tier precedence: a **per-position
override** (non-null) wins; else the **saved global default**; else the
**hardcoded constant** as a final fallback that only applies before any global
default has ever been saved.

- **Per-position override** — `positions.profit_target_percent` (existing,
  migration 005) and the new nullable `positions.management_window_dte_override`
  (migration `010_add_management_window_dte_override.sql`) share identical
  semantics: `NULL` = inherit, non-null = override. Edited from the
  position-detail "Effective Alert Logic" panel via the
  `positions:save-alert-overrides` IPC channel
  (`src/main/services/save-position-alert-overrides.ts`); passing `null` for
  both fields clears them back to inheriting.
- **Saved global default** — two `app_settings` rows,
  `alert_default_profit_target_percent` and
  `alert_default_management_window_dte`, read/written via `getAlertDefaults` /
  `saveAlertDefaults` (`src/main/services/alert-defaults.ts`). Edited on the
  Settings page; absence of a row means no default has been saved yet.
- **Hardcoded constant** — `DEFAULT_PROFIT_TARGET_PERCENT = 50`
  (`src/main/core/profit-target.ts`) and `DEFAULT_MANAGEMENT_WINDOW_DTE = 21`
  (`src/main/core/alerts.ts`). This tier is reached only when no global default
  has ever been saved.

One resolution rule, three call sites. Both helpers are the same shape —
`override === null ? default : override` — and are reused identically by:

1. The alert engine — `evaluatePosition` computes a single `ResolvedThresholds`
   up front via `resolveProfitTarget` and `resolveManagementWindowDte`
   (`src/main/core/alerts.ts`), and the rules read the resolved values rather
   than re-resolving.
2. The renderer's positions-list `TARGET` badge — `PositionCard.tsx`'s
   `deriveRowDisplay` calls `resolveProfitTarget` with the same per-position
   override and the batch's global default.
3. The position-detail "Effective Alert Logic" panel, which resolves and
   displays the same effective thresholds a position is currently subject to.

Validation bounds are identical across both storage tiers and enforced
server-side (`ValidationError`, no partial writes) by both the global-defaults
service and the per-position-overrides service, mirrored client-side via Zod:
profit target `1–99`, management window `6–45` DTE.

The scheduler wiring in `src/main/index.ts` calls `getAlertDefaults(db)` fresh
on every `alert-evaluation` tick before `evaluateAlerts`, so a newly saved
global default takes effect on the next scheduled run without a restart.

**Isolation guarantee:** saving global defaults never touches `positions` rows,
and saving a per-position override never touches `app_settings` — verified by
an e2e test for each direction.

<!-- /generated -->

<!-- generated:from us-50,us-59,us-106,us-107,us-123 -->

## Alert lifecycle

A single alert row moves through these states (rows are never deleted — the
table is an audit trail):

- **(none) → open** — a rule matches a position for the first time;
  `triggered_at = last_evaluated_at = now`, `status = 'open'`.
- **open → open** — the rule still matches on a later run; the existing row is
  updated in place. `triggered_at` is preserved; `last_evaluated_at`, `summary`,
  `urgency`, and `quick_action` are refreshed. No duplicate row is created (the
  partial unique index enforces this).
- **open → resolved** — the rule no longer matches (condition cleared, leg
  closed/expired, or rolled to a longer DTE). `status = 'resolved'`,
  `resolved_at = now`; the row drops out of open-queue reads but is retained.
- **resolved → (new) open** — if the rule fires again later, a fresh open row is
  inserted; the prior resolved row stays intact (distinct `triggered_at`
  history).
- **open → dismissed** (US-59) — the trader dismisses an open alert via
  `alerts:dismiss`. `status = 'dismissed'`, `dismissed_at = now`,
  `updated_at = now`; `triggered_at` is untouched. The row drops out of the
  open queue immediately.
- **dismissed → dismissed (blocked re-open)** (US-59) — while a dismissed row
  exists for a key, `upsertOpenAlert` finds it and returns `'suppressed'`
  instead of inserting or updating — a still-true condition never silently
  reappears.
- **dismissed → resolved** (US-59) — the same per-run "genuinely evaluated,
  didn't match" signal that resolves open alerts (see below) also retires a
  dismissed row: `status = 'resolved'`, `resolved_at = now`, `dismissed_at`
  preserved. Once no `open` or `dismissed` row remains for the key, the next
  match creates a brand-new open row with a fresh `triggered_at`.
- **Illegal: dismissing a non-`open` row** (US-59) — rejected with
  `AlertError('NOT_OPEN', 'Only open alerts can be dismissed')`; dismissing a
  nonexistent `alertId` is rejected with `AlertError('NOT_FOUND', ...)`. The
  `NOT_OPEN` message covers both an already-`resolved` and an
  already-`dismissed` row identically.

Resolution is **global**: on each run the persist phase marks every currently
open alert whose `(position_id, rule_code)` key is absent from this run's
**keep-open** set as resolved — including alerts for positions that are no longer
evaluable (closed, or now lacking an active option leg). A position-scoped
resolution would leak open alerts for closed positions. The keep-open set is the
union of this run's matched keys **and** the keys of rules skipped for missing
data: a skipped rule was never evaluated, so treating it as cleared would resolve
then reopen the alert with a fresh `triggered_at` on a transient snapshot gap
(e.g. a single absent option mid → `missing_option_mark`). US-59's
`clearStaleDismissals` reuses this exact keep-open set for dismissed rows, so
"condition cleared" means precisely the same thing for a dismissed alert as it
already does for an open one.

A position that drops out of the evaluable set resolves the same way. For a PMCC
that means: once replay finds **no open LEAPS**, the position is excluded and its
prior alerts resolve. A PMCC whose short call has closed (expired, closed, or
assigned leg recorded) but whose LEAPS is still open stays evaluable (US-107); its
short-leg rules are then _inapplicable_ — they produce no key — so the short's
`EXPIRATION_IMMINENT` / `PMCC_ASSIGNMENT_RISK` rows resolve while the LEAPS rule keeps
evaluating. Rolling the short to a strike outside the band resolves
`PMCC_ASSIGNMENT_RISK`, and rolling the LEAPS past 60 DTE resolves
`PMCC_LEAPS_ROLL_WINDOW`, on the next run. Inapplicable differs from skipped: an
unreadable LEAPS expiration skips with `missing_leaps_dte`, so that alert keeps its
previous summary. The same moment the short-leg rows resolve, `NO_SHORT_OPEN` opens
(US-123); selling a new short resolves it, and a sale clears a dismissed one, so the
next uncovered stretch fires again (a sale and its expiry recorded with no run in
between leave the dismissal in place, the existing US-59 behaviour).

`upsertOpenAlert` logs INFO `alert_opened` `{ positionId, ruleCode, urgency, alertId }`
when it inserts a row, and `resolveStaleRows` logs INFO `alert_resolved`
`{ alertId, positionId, ruleCode, from }` for each row it resolves (US-123).

A position whose selection or evaluation **fails** this run is _held_: its state is
unknown, not confirmed closed. The service collects such ids in `heldPositionIds` —
a PMCC whose leg history cannot be read or replayed, every PMCC candidate when the
bulk leg read fails, and any row whose `evaluatePosition` throws — and passes them to
`resolveAlertsNotIn` / `clearStaleDismissals` as `AlertsToKeep.positionIds`, so every
alert of a held position is kept as-is.

<!-- /generated -->

<!-- generated:from us-53-54-55,us-56,us-62,us-70,us-106,us-107 -->

## Skip reasons & missing-data handling

A rule that cannot evaluate because a required input is absent records a
`SkippedRule { ruleCode, reason }` instead of matching or throwing; the service
logs each skip at DEBUG (`alert_rule_skipped`). US-50 shipped this for DTE; the
market-data rules generalized it from a single `requiresDte` boolean into a
per-rule `missingData` function that returns a reason string (or `null` to
proceed). Each rule owns its own guard, so one rule's missing input never
suppresses another's alert. The reason strings and the rule each guards:

| Reason string                 | Rule guarded                                                                                | Fires when                                                                                                                    |
| ----------------------------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `missing_dte`                 | `EXPIRATION_IMMINENT`, `MANAGEMENT_WINDOW`, `EARNINGS_PROXIMITY`                            | `dte` is null (expiration unknown or unparseable — `computeDte` returns null, never NaN)                                      |
| `missing_option_mark`         | `PROFIT_TARGET`                                                                             | entry premium, contracts, or the live option mid is absent                                                                    |
| `invalid_profit_target_input` | `PROFIT_TARGET`                                                                             | premium is non-positive or contracts is not a positive integer (would throw the P&L math)                                     |
| `missing_underlying_price`    | `STRIKE_PROXIMITY`, `COVERED_CALL_BREACH`, `PMCC_ASSIGNMENT_RISK`                           | position is in the rule's phase (`CSP_OPEN` / `CC_OPEN` / `PMCC_OPEN`) and the live underlying price is absent or non-numeric |
| `missing_strike`              | `STRIKE_PROXIMITY`, `COVERED_CALL_BREACH`, `PMCC_ASSIGNMENT_RISK`, `PMCC_LEAPS_ROLL_WINDOW` | position is in the rule's phase and the leg strike is non-numeric (for the LEAPS rule, `leapsStrike`)                         |
| `missing_leaps_dte`           | `PMCC_LEAPS_ROLL_WINDOW`                                                                    | `leapsDte` is null on a PMCC (LEAPS expiration unreadable — `computeDte` returns null)                                        |
| `missing_expiration`          | `EARNINGS_PROXIMITY`                                                                        | `expiration` is null while `dte` is not — the summary interpolates it, so it is guarded                                       |
| `missing_earnings_date`       | `EARNINGS_PROXIMITY`                                                                        | `daysToEarnings` is null (no event in the fetch window, feed failed, or unparseable date)                                     |

`invalid_profit_target_input` came from the post-review hardening pass: without it
a stored non-positive premium/contracts would make `computeUnrealizedPnl` throw
and cost the whole position its alerts. The guard rejects those inputs cleanly so
the position's other rules (notably the DTE rules) still evaluate.

`missing_earnings_date` deliberately does **not** distinguish "no event in the
window" from "feed failed" — the US-56 AC treats both uniformly as a skip, and a
flat `null → skip` matches every existing rule input. The earnings fetch window's
7-day lookback exists so a just-passed event still produces a (negative)
`daysToEarnings` and resolves the open alert rather than freezing it on a skip.

The three price-vs-strike rules share one guard factory,
`priceVsStrikeMissingData(phase)`; outside its phase a rule returns neither a skip
nor a match. US-106 added no new reason: a PMCC with a missing quote records
`missing_underlying_price` (logged as DEBUG `alert_rule_skipped`), and the open
`PMCC_ASSIGNMENT_RISK` alert keeps its previous summary. (`missing_strike` predates
US-106 and is listed here for completeness.)

US-107 adds `missing_leaps_dte`: a PMCC whose LEAPS expiration cannot be read keeps
its open `PMCC_LEAPS_ROLL_WINDOW` alert unchanged and logs DEBUG `alert_rule_skipped`
with that reason. The LEAPS rule's `missing_strike` guard only stops `formatStrike`
rendering a fake `$0.00`. **A skip is not the same as an inapplicable rule:** a rule
whose leg is absent (US-107 leg applicability) is filtered out before the guards run,
so it records no skip and its prior alert resolves. That is why a LEAPS-only PMCC
records no `missing_dte` / `missing_strike` / `missing_option_mark` skips from the
short-leg rules.

<!-- /generated -->

<!-- generated:from us-53-54-55,us-56,us-62,us-70,us-106,us-107 -->

## Evaluable-position selection, live market-data enrichment & failure isolation

### Selecting evaluable positions

Wheel positions are selected by the existing `EVALUABLE_QUERY` with the shared
`activeLegSubquery()` (`src/main/services/active-leg-sql.ts`), deliberately left
unchanged by US-106 — it also serves `get-position.ts` and `list-positions.ts`,
and broadening it would populate PMCC's intentionally null legacy `activeLeg`.
PMCCs are selected separately in `evaluate-alerts.ts`: `PMCC_CANDIDATE_QUERY`
picks ACTIVE PMCC positions in `PMCC_OPEN`, their legs are bulk-loaded with
`readLegsByPosition`, and `pmccOpenLegs` (`src/main/services/pmcc-ledger.ts`)
replays each history to find the open LEAPS and the current short — handling paired
rolls on both sides and clearing expired/closed/assigned shorts. US-106 called
`currentShortCallLeg` here and excluded a PMCC with no short; US-107 widened it so a
PMCC is evaluable whenever its **LEAPS** is open. Each result maps onto one
`EvaluableRow`: the short-leg fields (strike, expiration, premium, contracts,
`instrumentType: 'CALL'`) come from the short, or are all `null` — with
`instrumentType: null` — when no short is open; the new `leapsStrike` /
`leapsExpiration` come from the LEAPS. No LEAPS excludes the position. The wheel
`EVALUABLE_QUERY` selects `NULL` for the two LEAPS columns. `occSymbolForRow` returns
`null` when `instrumentType` is null, so only a short's OCC symbol is ever requested
and a LEAPS-only PMCC requests none; the LEAPS is never quoted. `toEvaluationInput`
adds `leapsDte = computeDte(leapsExpiration, now)` and `leapsStrike`. This is the
module-private `loadPmccEvaluableRows({ db, heldIds, logger })`. See
[pmcc-alerts-select-current-short-by-ledger-replay](../architecture/02-adrs/pmcc-alerts-select-current-short-by-ledger-replay.md)
and its US-107 amendment.

Closure follows **recorded leg events, not dates**. Known gap accepted at ship
time: no production path yet writes `SHORT_CALL_EXPIRED`, `SHORT_CALL_CLOSE`, or
`SHORT_CALL_ASSIGNED` (only the dev-only `_test:pmcc-record-leg-event` hook does),
so a PMCC short past its expiration date remains the current short and
`PMCC_ASSIGNMENT_RISK` keeps firing while the stock is above its strike. US-119
(OPT-25, expiration/close) and US-111 (OPT-19, assignment) close the gap by
writing the closing leg; the alert service needs no change.

### Live market-data enrichment

`PROFIT_TARGET` needs the live option mid, `STRIKE_PROXIMITY` and
`COVERED_CALL_BREACH` need the live underlying price, and `EARNINGS_PROXIMITY`
needs the next earnings date, but the engine must stay pure — so the service
(`evaluate-alerts.ts`) enriches at the boundary and passes plain values
(`currentOptionMid`, `currentUnderlyingPrice`, `daysToEarnings`, `expiration`)
into the engine. Per run, the compute phase builds each evaluable leg's OCC
symbol once, then issues one batched `fetchStockQuotes` for the distinct
tickers, one batched `fetchOptionSnapshots` for the distinct OCC symbols, and
one batched earnings read for the distinct tickers (`getEarnings`, the
`earnings_date` read-through store, injectable via the `FetchEarnings` seam).
All three fetches run
**concurrently** under `Promise.all`, and each is wrapped (`fetchOrDegrade`) so
that on failure it **degrades to empty** rather than rejecting — DTE rules,
which need no market data, always evaluate. OCC-symbol building is non-throwing:
a leg that cannot form a valid symbol yields `null` (that leg's `PROFIT_TARGET`
skips) without aborting the batch.

The alert path reads earnings through the persisted
[`earnings_date`](../schema/tables.md#earnings_date) store
(`src/main/services/earnings-dates.ts`), which reaches the Finnhub feed
(`src/main/integrations/finnhub-earnings.ts`) only when the stored row cannot answer.
US-56 keeps its 30-day horizon; what changed in US-70 is where the answer comes from, not
how far ahead the rule looks. The store refreshes a passed or near-term date on a 12-hour
interval and a distant one weekly, which is what keeps the 60 s evaluation cadence off the
free tier's 60 calls/minute now that the feed no longer caches successes itself. The feed
remains isolated per ticker. Its own log events: `earnings_fetch_no_api_key` (WARN, once per
process — missing key returns an empty record so the rule skips everywhere),
`earnings_fetch_failed` (WARN, with a code such as `auth_failed`,
`rate_limited`, `network_error`, or `unknown`), and
`earnings_no_event_in_window` (DEBUG — empty calendar for a ticker, cached as
null).

The guiding invariant, established by the post-review hardening pass: **one bad
leg, one bad position, or a whole-provider outage must never suppress healthy
positions' alerts** — especially the high-urgency DTE rules. The failure paths and
their log events:

- `alert_evaluation_stock_quotes_unavailable` (WARN) — the stock-quote feed threw;
  underlying prices degrade to empty, so CSP `STRIKE_PROXIMITY` and CC
  `COVERED_CALL_BREACH` skip but DTE rules still fire.
- `alert_evaluation_option_snapshots_unavailable` (WARN) — the option-snapshot feed
  threw; option mids degrade to empty, so `PROFIT_TARGET` skips but DTE rules still
  fire.
- `alert_evaluation_earnings_unavailable` (WARN) — the earnings feed threw;
  earnings dates degrade to empty, so `EARNINGS_PROXIMITY` skips
  (`missing_earnings_date`) but every other rule still fires.
- `alert_evaluation_occ_symbol_invalid` (WARN) — one leg's ticker/strike/expiration
  can't form an OCC symbol; that leg gets `currentOptionMid = null` and its DTE
  rules still fire.
- `alert_rule_skipped` (DEBUG) — a rule skipped for one of the missing-data reasons
  above.
- `alert_evaluation_failed` (ERROR) — a single position threw mid-compute; caught
  per-position so the persist phase still runs for the rest (unchanged US-50
  behavior). US-106 reuses the same event for PMCC selection failures: a single
  replay that throws (e.g. `groupRollChains` parsing bad Decimal data) logs with
  the `positionId` and holds that candidate; a failed bulk leg-history read
  logs the `positionIds` and holds every PMCC candidate while wheel rows
  continue. Held ids (`heldPositionIds`, which also collects any row whose
  `evaluatePosition` throws) reach resolution as `AlertsToKeep.positionIds`, so
  every alert of a held position is kept (see [Alert lifecycle](#alert-lifecycle));
  no new skip reason or response field is introduced. See
  [alert-evaluation-failure-isolation](../architecture/02-adrs/alert-evaluation-failure-isolation.md).

<!-- /generated -->

<!-- generated:from us-50,us-51,us-53-54-55,us-56,us-59,us-62,us-70,us-106,us-107 -->

## Key decisions

### Pure engine returns matches and skips

- **Decision:** `evaluatePosition` is a pure function returning
  `{ matches, skipped }`; a rule that can't evaluate (missing input) records a
  `SkippedRule { ruleCode, reason }` instead of throwing, and the service logs
  skips at DEBUG.
- **Why:** Keeps `src/main/core/` side-effect-free and stops one rule's missing
  data from aborting evaluation of the rest.
- **Driven by:** [us-50](../features/us-50-alert-engine.md) ·
  [alert-engine-pure-matches-skips](../architecture/02-adrs/alert-engine-pure-matches-skips.md)

### Rules as an ordered open/closed registry

- **Decision:** Rules live in a `RULES: RuleDefinition[]` registry; evaluation is
  a generic two-filter pass. Precedence is expressed by exclusive DTE ranges, not
  ordering-dependent early returns.
- **Why:** Later rules append to the array without touching evaluation logic or
  re-reasoning about precedence.
- **Driven by:** [us-50](../features/us-50-alert-engine.md) ·
  [alert-rule-registry](../architecture/02-adrs/alert-rule-registry.md)

### Partial unique index on open status

- **Decision:** `UNIQUE (position_id, rule_code) WHERE status = 'open'`
  guarantees at most one open alert per (position, rule) while allowing any number
  of historical resolved/dismissed rows.
- **Why:** Re-evaluation must update in place, resolution must never delete, and a
  later re-firing must create a new open row — full uniqueness would block that.
- **Driven by:** [us-50](../features/us-50-alert-engine.md) ·
  [alerts-partial-unique-open](../architecture/02-adrs/alerts-partial-unique-open.md)

### Compute, then persist atomically

- **Decision:** Compute all matches/skips outside any transaction (per-position
  `try/catch`), then upsert + resolve inside one `db.transaction`.
- **Why:** No partial writes if a single position errors; the write set is atomic.
- **Driven by:** [us-50](../features/us-50-alert-engine.md) ·
  [alert-compute-then-persist](../architecture/02-adrs/alert-compute-then-persist.md)

### Reuse the polling scheduler

- **Decision:** One `alert-evaluation` job on the shared US-46 scheduler with an
  interval cadence (60 s open / 5 min extended / parked when closed); not
  broker-gated.
- **Why:** Alerts must reflect intraday state on the polling cadence; the DTE
  rules need no broker credentials.
- **Driven by:** [us-50](../features/us-50-alert-engine.md) ·
  [alert-evaluation-job-cadence](../architecture/02-adrs/alert-evaluation-job-cadence.md)

### Dedicated enriched, sorted management-queue read path

- **Decision:** A new `listManagementQueue(db)` joins open `alerts` to
  `positions` to attach `ticker` and `phase`, sorts by urgency tier
  (high → medium → low) then `triggered_at` ASC, and projects into a
  purpose-built `ManagementQueueItem` view-model — rather than reusing or
  extending the `listOpenAlerts` primitive.
- **Why:** The queue UI needs fields the `alerts` row lacks and an ordering the
  raw primitive doesn't provide; a separate function keeps `listOpenAlerts`'
  contract (relied on by US-50 evaluation tests) stable and keeps "raw open
  alerts" distinct from "display queue".
- **Driven by:** [us-51](../features/us-51-management-queue-dashboard.md) ·
  [management-queue-read-path](../architecture/02-adrs/management-queue-read-path.md)

### Pre-fetch live marks in the service; keep the rule engine pure

- **Decision:** The service batches live option mids and underlying prices at the
  boundary and passes them into the engine as plain strings; the `RULES`
  predicates never call a provider.
- **Why:** Preserves the `src/main/core/` no-I/O rule and keeps predicates
  unit-testable with literal inputs, exactly like the DTE rules; batching keeps one
  provider round-trip per data type per run.
- **Driven by:** [US-53/54/55](../features/us-53-54-55-market-data-alert-rules.md) ·
  [alert-engine-pure-matches-skips](../architecture/02-adrs/alert-engine-pure-matches-skips.md) ·
  [pure-core-engines](../architecture/02-adrs/pure-core-engines.md)

### `evaluateAlerts` becomes async with an injected provider

- **Decision:** `evaluateAlerts` returns `Promise<EvaluateAlertsResult>` and
  accepts an injected `MarketDataProvider` (defaulted from the factory). The
  compute phase awaits the two batched fetches, then runs the existing synchronous
  per-position loop; the persist phase (`db.transaction`) is unchanged.
- **Why:** The provider API is async-only. All awaits stay in the compute phase, so
  no write happens until every fetch and pure evaluation completes — the US-50
  compute-then-persist atomicity ADR still holds.
- **Driven by:** [US-53/54/55](../features/us-53-54-55-market-data-alert-rules.md) ·
  [alert-compute-then-persist](../architecture/02-adrs/alert-compute-then-persist.md)

### Generalize the missing-data skip to a per-rule reason

- **Decision:** Replace the `requiresDte` boolean on `RuleDefinition` with an
  optional `missingData(input) → string | null` that returns a per-rule skip
  reason; `evaluatePosition` records a `SkippedRule` when it is non-null.
- **Why:** The market-data rules need reasons beyond DTE (`missing_option_mark`,
  `missing_underlying_price`, `invalid_profit_target_input`); a single reason
  function keeps each rule self-contained and supplies the DEBUG log string
  directly.
- **Driven by:** [US-53/54/55](../features/us-53-54-55-market-data-alert-rules.md) ·
  [alert-rule-registry](../architecture/02-adrs/alert-rule-registry.md) ·
  [alert-engine-pure-matches-skips](../architecture/02-adrs/alert-engine-pure-matches-skips.md)

### `STRIKE_PROXIMITY` is CSP-only and direction-aware

- **Decision:** The rule matches only when `phase === 'CSP_OPEN'`; the summary
  states whether the underlying is above or below the put strike, and the
  below-strike case appends "— now in the money". `CC_OPEN` produces no match and
  no skip.
- **Why:** Matches the US-55 ACs — below-strike is the genuine assignment-risk case;
  covered-call breach is the separate `COVERED_CALL_BREACH` rule (US-62).
- **Driven by:** [US-53/54/55](../features/us-53-54-55-market-data-alert-rules.md)

### `COVERED_CALL_BREACH` is CC-only, one-sided, and shares the price-vs-strike slice

- **Decision:** A new medium-urgency rule matching only when `phase === 'CC_OPEN'`
  and `price ≥ strike`; the summary reports the percent above the strike and warns
  the shares may be called away. It reuses the shared `proximityPercent` helper and
  the `PriceVsStrikeInput` slice (`StrikeProximityInput` and `CoveredCallBreachInput`
  alias it), skips with `missing_underlying_price` on an absent price, and co-fires
  with the DTE rules.
- **Why:** Breach is the covered-call counterpart to US-55's CSP proximity, but a
  one-sided `price ≥ strike` trigger rather than a two-sided band — extending
  `STRIKE_PROXIMITY` was rejected for that reason. The absolute-value
  `proximityPercent` equals the signed percent-above once `price ≥ strike`, so no
  new signed helper was needed. PMCC short-call-against-LEAPS assignment is a
  distinct concern, later shipped as `PMCC_ASSIGNMENT_RISK` (US-106).
- **Driven by:** [us-62](../features/us-62-covered-call-breach-alert.md) ·
  [alert-rule-registry](../architecture/02-adrs/alert-rule-registry.md)

### `PROFIT_TARGET` and `STRIKE_PROXIMITY` co-fire with the DTE rules

- **Decision:** The market-data rules are independent of the DTE rules — a position
  may hold an open `PROFIT_TARGET` and an open `EXPIRATION_IMMINENT` at once
  (distinct rule codes → distinct rows). Only `EXPIRATION_IMMINENT` ↔
  `MANAGEMENT_WINDOW` remain mutually exclusive via their DTE windows.
- **Why:** The rules describe orthogonal conditions (opportunity vs. time vs.
  assignment risk); no AC asks to suppress one for another, and hiding an
  actionable profit-taking or assignment signal behind a DTE alert would lose
  information.
- **Driven by:** [US-53/54/55](../features/us-53-54-55-market-data-alert-rules.md) ·
  [alert-rule-registry](../architecture/02-adrs/alert-rule-registry.md)

### Earnings dates come from a standalone Finnhub integration, not `MarketDataProvider`

- **Decision:** `fetchNextEarnings(tickers, { lookaheadDays })` lives in its own module
  (`src/main/integrations/finnhub-earnings.ts`, key loader
  `finnhub-credentials.ts`); it is **not** a `MarketDataProvider` method and not
  in the market-data factory. Finnhub's free earnings-calendar endpoint is the
  source (Massive's earnings data is a paid add-on; Alpaca has none).
- **Why:** `MarketDataProvider` is the Massive vendor seam — adding a method the
  primary vendor can't serve would force every provider (including the fake) to
  fake it. The Barchart IVR scraper (US-43) is the precedent for a
  vendor-specific auxiliary feed in its own module.
- **Driven by:** [us-56](../features/us-56-earnings-proximity-alert.md)

### Earnings data is a per-run boundary fetch, cached in SQLite

> **Superseded by [us-70](../features/us-70-earnings-in-window-warning.md).** The original
> US-56 decision was "no SQLite table and no scheduled collector job", with a
> module-level 12 h TTL cache absorbing the 60 s cadence. US-70 moved the cache into the
> [`earnings_date`](../schema/tables.md#earnings_date) table (migration 013).

- **Decision:** `evaluateAlerts` still pre-fetches earnings dates as a third concurrent
  `fetchOrDegrade` at the boundary, and there is still no scheduled collector job — but the
  fetch now goes through the `earnings_date` read-through store rather than an in-memory
  cache. Only per-ticker **failure** backoff remains in memory.
- **Why the original call was reasonable:** earnings proximity needs only the _next_ date,
  not history (which is what justifies the IVR snapshot table), and an uncached fetch would
  cost ~4k Finnhub calls per market day.
- **Why it changed:** a process-local cache dies on every restart, which for a desktop app
  is the common case — so the effective hit rate was far below what a 12 h TTL suggests.
  The screener (US-70) needed the same dates on a deeper horizon, and the watchlist's
  `post_earnings_only` condition needs to know whether a ticker has already reported, which
  is unanswerable from a cache that does not survive a restart. See
  [earnings-persisted-per-ticker](../architecture/02-adrs/earnings-persisted-per-ticker.md).
- **Driven by:** [us-56](../features/us-56-earnings-proximity-alert.md),
  [us-70](../features/us-70-earnings-in-window-warning.md)

### Dismissal reuses the open/resolved state machine rather than a parallel "cleared" concept

- **Decision:** A dismissed alert retires to `resolved` (not a new terminal
  state) once its rule's key drops out of the same per-run `keepOpenKeys` set
  that resolves open alerts; a still-true condition can't silently reopen
  because `upsertOpenAlert` checks for a blocking dismissed row first
  (partial unique index `idx_alerts_dismissed_unique`) and returns
  `'suppressed'` instead of inserting.
- **Why:** One state machine, one shared "did the condition clear" signal for
  open and dismissed rows alike; a rule skipped for missing data is never
  treated as cleared for either.
- **Driven by:** [us-59](../features/us-59-dismiss-alert.md) ·
  [alert-resolution-global](../architecture/02-adrs/alert-resolution-global.md) ·
  [alerts-partial-unique-open](../architecture/02-adrs/alerts-partial-unique-open.md)

### Engine input carries precomputed `daysToEarnings` plus raw `expiration`

- **Decision:** `AlertEvaluationInput` gains `daysToEarnings: number | null`
  (computed at the boundary via the shared `computeDte`) and
  `expiration: string | null` (raw leg expiration for the summary template); the
  predicate is `daysToEarnings >= 0 && daysToEarnings <= 10 && daysToEarnings <= dte`.
  A narrow `EarningsProximityInput` Pick-slice types the summary helper.
- **Why:** The pure engine has no `now`, so day-count math happens at the
  boundary exactly as `dte` does; comparing two `computeDte` results is
  equivalent to `earningsDate <= expirationDate` on one date-math code path (no
  ISO-string comparisons, per the date-handling standard).
- **Driven by:** [us-56](../features/us-56-earnings-proximity-alert.md) ·
  [alert-engine-pure-matches-skips](../architecture/02-adrs/alert-engine-pure-matches-skips.md)

### `PMCC_ASSIGNMENT_RISK` is a one-sided floor on the signed, unrounded distance

- **Decision:** One new medium-urgency registry entry, `PMCC_OPEN` only, firing when
  the unrounded signed `(strike − price) / strike × 100 ≤ 2`; reuses
  `priceVsStrikeMissingData`, `proximityPercent`, `formatStrike`, and the Review
  position action. The threshold is fixed, not configurable; urgency does not
  escalate with DTE.
- **Why:** A PMCC has no shares to deliver — assignment forces exercising or selling
  the LEAPS and ends the position — so the warning belongs on the way up. A
  two-sided band (US-55's CSP rule) would resolve the alert as the stock ran through
  the strike, and an absolute-distance predicate would clear a deep-ITM call;
  predicating on the unrounded value stops display rounding from admitting a price
  just outside the band.
- **Driven by:** [us-106](../features/us-106-pmcc-assignment-risk-alert.md) ·
  [alert-rule-registry](../architecture/02-adrs/alert-rule-registry.md)

### PMCCs are evaluated through their current short call, chosen by ledger replay

> **Widened by [us-107](../features/us-107-pmcc-leaps-roll-window-alert.md).** A PMCC
> is now evaluable whenever its LEAPS is open, via `pmccOpenLegs`; see the US-107
> decision below. The ledger-replay approach and untouched wheel SQL still stand.

- **Decision:** Leave the wheel `EVALUABLE_QUERY` / `activeLegSubquery()` untouched;
  select `PMCC_OPEN` candidates separately, bulk-load their legs, and resolve the
  short with the existing `currentShortCallLeg` replay. The generic short-leg rules
  ride along on that short; the wheel-only rules stay phase-gated.
- **Why:** `PMCC_OPEN` alone does not prove a short exists; picking the newest CALL
  or ROLL_TO in SQL could select the LEAPS or resurrect a closed short, and
  reimplementing replay in SQL would duplicate established behaviour. Broadening the
  shared subquery would leak into `get-position` / `list-positions`. The story
  explicitly requires the generic rules to apply to the PMCC short.
- **Driven by:** [us-106](../features/us-106-pmcc-assignment-risk-alert.md) ·
  [pmcc-alerts-select-current-short-by-ledger-replay](../architecture/02-adrs/pmcc-alerts-select-current-short-by-ledger-replay.md)

### A PMCC replay failure keeps its alerts open; a null short resolves them

- **Decision:** Track failed PMCC candidate ids, log `alert_evaluation_failed`, and
  add their existing open/dismissed keys to the keep-open set; a bulk history-read
  failure marks every PMCC candidate failed while wheel rows proceed. A successful
  replay that returns null excludes the position and resolves normally.
- **Why:** Replay parses Decimal data and can throw before the per-position loop; a
  failed position is unknown, not confirmed closed, so resolving its alerts would
  churn them with fresh `triggered_at` values on a transient error.
- **Driven by:** [us-106](../features/us-106-pmcc-assignment-risk-alert.md) ·
  [alert-evaluation-failure-isolation](../architecture/02-adrs/alert-evaluation-failure-isolation.md) ·
  [alert-resolution-global](../architecture/02-adrs/alert-resolution-global.md)

### The queue badge branches on phase, not rule code

> **Superseded in part by [us-107](../features/us-107-pmcc-leaps-roll-window-alert.md).**
> The PMCC branch still keys on phase, but the label now reads the rule code; see
> "Leg-aware PMCC badge" below.

- **Decision:** `ManagementQueueRow` shows a `PMCC · short call` label in the PMCC
  phase colour when `item.phase === 'PMCC_OPEN'` (US-106's `PhaseBadge` `label`
  override) and the ordinary phase label for wheel rows; no `strategyType` field or
  new storage was added.
- **Why:** `phase` already identifies the strategy and is already in the queue item.
  A strategy component hierarchy was judged unnecessary.
- **Driven by:** [us-106](../features/us-106-pmcc-assignment-risk-alert.md)

### Rules declare the leg they read; an absent leg makes a rule inapplicable

- **Decision:** `RuleDefinition` gains a required `leg: 'short' | 'leaps'`;
  `evaluatePosition` filters `RULES` through `LEG_PRESENT` (`short` ⇔
  `instrumentType ≠ null`, `leaps` ⇔ `PMCC_OPEN`) before computing skips and matches.
  Every pre-existing rule is `short`; `PMCC_LEAPS_ROLL_WINDOW` is `leaps`.
- **Why:** On a LEAPS-only PMCC the short-leg rules would otherwise skip for missing
  data, and the keep-open set would hold the expired short's `EXPIRATION_IMMINENT` and
  `PMCC_ASSIGNMENT_RISK` open forever. One table makes "neither rule reads the other's
  leg" a registry property; a required field makes forgetting it a compile error.
  A per-rule null check (five copies) and a new LEAPS-only phase were rejected.
- **Driven by:** [us-107](../features/us-107-pmcc-leaps-roll-window-alert.md) ·
  [alert-rules-declare-their-leg](../architecture/02-adrs/alert-rules-declare-their-leg.md)
- **Amended by US-123:** the per-rule `leg` field became the exported
  `RULE_LEG: Readonly<Record<RuleCode, RuleLeg>>`, which keeps the compile-time guarantee
  and lets the queue badge read the registry's own table.

### `PMCC_LEAPS_ROLL_WINDOW` reads separate LEAPS inputs over a fixed 0–60 window

- **Decision:** One new medium-urgency registry entry, `leg: 'leaps'`, firing when
  `0 ≤ leapsDte ≤ 60`; new `leapsDte` / `leapsStrike` engine inputs; skip
  `missing_leaps_dte` on a null DTE; summary shares the extracted `inDays` phrase.
- **Why:** Separate inputs leave every short-leg rule untouched; feeding the LEAPS
  through `dte` / `strike` would trip the DTE rules on it. Inclusive 60 matches how
  every rule fires at its named number. A configurable threshold, 90/60/45
  escalation, and the renderer's 90-day decay window were out of scope or a
  different purpose.
- **Driven by:** [us-107](../features/us-107-pmcc-leaps-roll-window-alert.md) ·
  [alert-rule-registry](../architecture/02-adrs/alert-rule-registry.md)

### A PMCC is evaluable whenever its LEAPS is open

- **Decision:** `loadPmccEvaluableRows` calls `pmccOpenLegs` instead of
  `currentShortCallLeg`; no LEAPS excludes the position; the short-leg fields are null
  when no short is open, and `occSymbolForRow` requests no snapshot for a null
  `instrumentType`.
- **Why:** A LEAPS-only PMCC is the most exposed case — no short-call rule brings it
  into the queue. `pmccOpenLegs` already replays both sides, including LEAPS rolls.
  Extending `activeLegSubquery` was rejected again for US-106's reasons.
- **Driven by:** [us-107](../features/us-107-pmcc-leaps-roll-window-alert.md) ·
  [pmcc-alerts-select-current-short-by-ledger-replay](../architecture/02-adrs/pmcc-alerts-select-current-short-by-ledger-replay.md)

### Leg-aware PMCC badge, carried by `ruleCode` on the queue item

- **Decision:** `ManagementQueueItem` gains `ruleCode: RuleCode`; on `PMCC_OPEN` rows
  the badge label is `PMCC · LEAPS` for `PMCC_LEAPS_ROLL_WINDOW` and
  `PMCC · short call` otherwise. Tint, dot and the 150px column are unchanged.
- **Why:** A user decision: a phase-only label would call the LEAPS row "short call",
  and the queue item had no other way to tell the rows apart. Parsing the summary was
  rejected as brittle; the mockup's plain `PMCC` would drop the short-call label.
- **Driven by:** [us-107](../features/us-107-pmcc-leaps-roll-window-alert.md) ·
  [management-queue-read-path](../architecture/02-adrs/management-queue-read-path.md)

### `NO_SHORT_OPEN` is a LEAPS-leg rule whose test is "the short leg is absent"

- **Decision:** One medium-urgency registry entry on the `leaps` leg, testing
  `!LEG_PRESENT.short(input)` over the recorded open legs; summary
  `No short call open — the {ticker} {strike} LEAPS is uncovered.`; `ticker` added to
  the engine input; an expired-but-unrecorded short still counts as open.
- **Why:** The predicate is on open legs, not on the event that emptied them, and one
  definition of "short absent" makes it mutually exclusive with the short-leg rules. A
  third leg kind, a `hasShortOpen` field, and a short-DTE < 0 gate were rejected.
- **Driven by:** [us-123](../features/us-123-pmcc-no-short-call-alert.md)

### The management queue lists only alerts of active positions

- **Decision:** `listManagementQueue` filters `p.status = 'ACTIVE'`. The rows of a
  closed position are still resolved by the next evaluation run.
- **Why:** A close (US-120, call-away, CSP/CC close, US-111 closing settlement) does
  not resolve alerts, and the job parks while the market is closed, so a closed
  position's row could linger overnight. One read-path predicate covers every close
  path for every strategy.
- **Driven by:** [us-123](../features/us-123-pmcc-no-short-call-alert.md) ·
  [management-queue-read-path](../architecture/02-adrs/management-queue-read-path.md)

<!-- /generated -->

<!-- generated:from us-50,us-59 -->

## Schema

The `alerts` table (migration `009_create_alerts.sql`) persists every alert with
`triggered_at` / `last_evaluated_at` / `resolved_at` timestamps and a
`status` of `open` | `resolved` | `dismissed`. Two indexes: the partial unique
`idx_alerts_open_unique` and `idx_alerts_status_urgency` for the open-queue read
path. Migration `011_add_alerts_dismissal.sql` (US-59) adds a `dismissed_at TEXT`
column (nullable, set once, never cleared) and a second partial unique index,
`idx_alerts_dismissed_unique`, mirroring `idx_alerts_open_unique` for the
`dismissed` status. See [Tables](../schema/tables.md) and
[Migrations](../schema/migrations.md) for full column detail.

<!-- /generated -->

<!-- generated:from us-51,us-106,us-107,us-123 -->

## Management-queue read path

`listManagementQueue(db)` (`src/main/services/alerts.ts`) is the display-side
read over the US-50 store. It joins each open `alerts` row to its `positions` row
to add `ticker` and the current `phase`, keeps only rows whose position is `ACTIVE`
(US-123), orders by urgency tier
(high → medium → low) then `triggered_at` ASC, and maps the result into a
`ManagementQueueItem[]` (defined in `src/main/schemas.ts`). It is exposed over the
`alerts:list` IPC channel (`src/main/ipc/alerts.ts`) and read in the renderer via
`src/renderer/src/api/alerts.ts`.

`ManagementQueueItem` is a purpose-built view-model — not the persisted
`AlertRecord`. It carries only `alertId`, `positionId`, `ticker`, `phase`,
`ruleCode` (US-107), `urgency`, `summary`, `quickAction`, and `triggeredAt`,
deliberately excluding the
audit fields (`lastEvaluatedAt`, `resolvedAt`, `createdAt`, `updatedAt`,
`status`) that the queue never displays. `alertId` serves as the stable React key
(one row per open alert in US-51 scope). An empty result is valid and drives the
dashboard's empty state.

New rule codes and phases flow through unchanged: US-106's `PMCC_ASSIGNMENT_RISK`
rows needed no read-path, IPC (`alerts:list` / `alerts:dismiss`), or persistence
change, and dismissal, dedupe, and clear/refire are rule-neutral. US-107 added the
one field the renderer could not do without: `ruleCode`, selected as `a.rule_code`
and typed as the core `RuleCode` union (additive; ordering unchanged). On the
renderer, `ManagementQueueRow` (`src/renderer/src/components/ManagementQueueRow.tsx`)
passes a `label` to `PhaseBadge` when `phase === 'PMCC_OPEN'` — `PMCC · LEAPS` for a
LEAPS-leg row (`PMCC_LEAPS_ROLL_WINDOW`, `NO_SHORT_OPEN`), `PMCC · short call` for every
other PMCC row, read from `RULE_LEG` since US-123 — keeping
the PMCC phase colour and the 150px badge column; wheel rows show the phase label.
The component imports `RULE_LEG` from `src/main/core/alerts.ts` (US-123). The preload global
`ManagementQueueItem` (`src/preload/index.d.ts`) is an alias of the schema type
(US-106), so `phase` is typed as `WheelPhase` and `ruleCode` as `RuleCode` with no
preload edit, and the PMCC branch is type-checked.

<!-- /generated -->

<!-- generated:from us-50,us-51,us-52,us-53-54-55,us-56,us-57-58,us-59,us-62,us-70,us-106,us-107,us-123 -->

## Driven by

- [US-50 — Scheduled alert-rule evaluation engine](../features/us-50-alert-engine.md)
- [US-51 — Management queue dashboard](../features/us-51-management-queue-dashboard.md)
- [US-52 — Expiration-imminent alert](../features/us-52-expiration-imminent-alert.md)
- [US-53/54/55 — Live market-data alert rules](../features/us-53-54-55-market-data-alert-rules.md)
- [US-56 — Earnings-proximity alert](../features/us-56-earnings-proximity-alert.md)
- [US-57/58 — Configurable alert thresholds](../features/us-57-58-configurable-alert-thresholds.md)
- [US-59 — Dismiss an alert with a record of the dismissal](../features/us-59-dismiss-alert.md)
- [US-62 — Covered-call breach alert](../features/us-62-covered-call-breach-alert.md)
- [US-70 — Earnings-in-window warning](../features/us-70-earnings-in-window-warning.md)
- [US-106 — PMCC assignment-risk alert](../features/us-106-pmcc-assignment-risk-alert.md)
- [US-107 — PMCC LEAPS roll-window alert](../features/us-107-pmcc-leaps-roll-window-alert.md)
- [US-123 — Flag a PMCC with no open short call](../features/us-123-pmcc-no-short-call-alert.md)

<!-- /generated -->

<!-- Hand-written sections live below — do not touch -->
