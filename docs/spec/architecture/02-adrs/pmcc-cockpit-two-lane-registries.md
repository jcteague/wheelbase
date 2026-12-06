# ADR: The PMCC cockpit is two ordered lane registries in a pure core engine

<!-- generated:from us-118 -->

## Decision

`src/main/core/pmcc-cockpit.ts` gives a PMCC's detail hero two independent lanes, the SHORT CALL
and the LEAPS. It has no DB, broker or logger imports.

- **Vocabulary.**
  - `SHORT_LANE_STATUSES` and `LEAPS_LANE_STATUSES` are `as const` tuples, and the status types are
    indexed from them.
  - `PmccLaneStatus` adds `CLOSED`, which only `CLOSED_LANE` produces, never a live engine.
  - `LaneVerdict<S>` is `{ status, tone, reason }`, with `LaneTone = red | gold | green | muted`.
  - `shortLaneStatus` returns `LaneVerdict<ShortLaneStatus>`, so a LEAPS status cannot appear in
    the short lane.
- **Registries.** `SHORT_LANE_RULES` and `LEAPS_LANE_RULES` are ordered arrays built with
  `defineLaneRule({ status, match, tone, reason })`. `match` returns a typed match object or
  `null`, and `tone` and `reason` take only that match, as US-108's `defineAction` does. A lane's
  verdict is the first rule that fires. HOLD and HEALTHY always fire.
- **Short precedence:** NO SHORT CALL (no short open) › BELOW BREAKEVEN › ASSIGNMENT RISK (red
  through the strike, gold within 2% below, red once expired at or above) › EXPIRED · RECORD IT ›
  TAKE PROFIT › EXPIRING › MANAGEMENT WINDOW › HOLD.
- **LEAPS precedence:** BROKEN › DELTA DECAYING › ROLL WINDOW › HEALTHY.
- **Every threshold is imported from its owner:**
  - from `alerts.ts`: `isPmccAssignmentRisk`, `priceDirection`, `percentBelowStrike`,
    `isExpirationImminent` (0..5), `isInManagementWindow` (6..window) and `isInLeapsRollWindow`
    (0..60);
  - from `pmcc-card.ts`: `pmccBreakeven`, `pmccMaxIfCalled` and `LEAPS_DELTA_FLOOR`, plus the
    newly exported `isShortBelowBreakeven`, `isLeapsDeltaBelowFloor` and `shortCapturedPercent`;
  - from `profit-target.ts`: the newly exported `isProfitTargetReached`. The `PROFIT_TARGET`
    alert rule and the card's `shortTrailing` call it too.

  `isLeapsBroken` (a known price ≤ the LEAPS strike) is the only new predicate.

- **An expired short is read from the stock.** Once `dte < 0` (valuation date after the
  expiration), only three rules can fire: BELOW BREAKEVEN with the stock through the strike, red
  ASSIGNMENT RISK (`… record the assignment`) and EXPIRED · RECORD IT (`… record the expiration`,
  or `… record the expiration or the assignment` with no stock quote).
- **Hero tint.** `worseTone(a, b)` (red › gold › green › muted) gives the hero's tint.
  `currentUncoveredDays(timeline)` feeds NO SHORT CALL.

## Context / Why

- **Two lanes, not one verdict.** A PMCC's two legs fail independently. A short can be at
  assignment risk while the LEAPS is healthy. The story's point is that the page says so plainly,
  rather than ranking both into one signal as US-108's card does.
- **The registry shape** is the one the alert `RULES` and the card's `PMCC_SIGNALS` already use:
  ordered, first match wins, no if/return chains. The typed match keeps every reason total, and
  the order is property-tested (the verdict is always the first rule whose `match` is non-null).
- **Nothing is redefined.** The lanes, the card and the alerts share predicates, so the three
  surfaces cannot disagree about a threshold. Exporting the card's private bodies was the only
  way to reference them.
- **EXPIRING is ≤ 5 DTE, not the story's ≤ 7.** That is the cut the alert and the card already use.
  The 21-day management window already covers "start deciding". MANAGEMENT WINDOW is a short-lane
  status so the lane never reads HOLD where the card shows the window.
- **After the expiration the contract no longer exists.** Its quote and captured percent mean
  nothing, and which side of the strike the stock closed on decides expiry versus assignment. With
  no stock quote the lane says it cannot tell.
- **BROKEN at the strike.** At exactly the LEAPS strike the LEAPS has no intrinsic value, so
  `price ≤ strike` is the failure state.
- **Pure core** makes the lanes mutation-tested, and an alert (US-123) can reuse them.

## Alternatives considered

- **Extend `evaluatePmccSignals`.** Rejected: it ranks across both legs into one lane.
- **Derive status in the renderer.** Rejected: not mutation-tested, and the card had already
  shown copy drifting.
- **A 7-day EXPIRING cut.** Rejected: it would be a new threshold that disagrees with the card and
  the alert.

## Consequences

- `derivePmccCockpit` (`src/renderer/src/lib/pmcc-cockpit-display.ts`) only joins and formats.
  Statuses, tones and reasons all come from this engine.
- Percent copy goes through `src/shared/percent-text.ts` (`minusPct1`, 1 dp half up, no `−0.0%`)
  and money through `src/shared/money-text.ts`, so core reasons and renderer text format one way.
  Values are compared unrounded and printed at 1 dp, so a figure next to a threshold can display on
  the other side.
- A LEAPS past its own expiration (DTE < 0) falls to HEALTHY or BROKEN until a story gives it a
  status.

## Sources

- [extract: us-118](../../.extracts/us-118.md)
- [feature: us-118-pmcc-detail-cockpit](../../features/us-118-pmcc-detail-cockpit.md)
<!-- /generated -->
