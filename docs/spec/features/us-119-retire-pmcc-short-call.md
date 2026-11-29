# US-119: Retire the PMCC short call — record expiration or close early

<!-- generated:from us-119 -->

## Summary

A PMCC's short call can now end in either of the two ways that leave the LEAPS alone. The detail
page offers two header actions next to `Roll Short Call →`:

- **`Record Expiration →`** shows once the open short's expiration has passed. It records the
  short expiring worthless, and its date is always the contract's own expiration.
- **`Close Short Early →`** shows while a short is open, before or after its expiration. It records
  a buyback with a cost to close, a fill date and fees.

Each opens a right-hand sheet that previews what the cycle netted. Confirming writes one terminal
leg (`SHORT_CALL_EXPIRED` or `SHORT_CALL_CLOSE`) and one US-103 cost-basis snapshot
(`PMCC_SHORT_EXPIRED` or `PMCC_SHORT_CLOSED`) in one transaction. The sheet then shows a success
state that points at selling the next short call, which is US-115's sheet.

The `positions` row is not touched, and the phase stays `PMCC_OPEN` with only the LEAPS open. The
header badge reads `LEAPS open · no short call`, and `Sell Short Call →` comes back. There is **no
`PMCC_LEAPS_ONLY` phase**: coverage is read from the open legs. Before this story nothing recorded
the end of a cycle, so this is the production path to the LEAPS-only state that US-115 sells from.

The trader sees this behaviour today:

- **Only a buyback moves the basis.** An expiry is a leg with no cash, so the basis stays where it
  was and the cycle's credit moves from open to realized. A buyback is a short-side debit:
  `$16.35 → $16.90` for a $0.55 buyback of cycle 5.
- **A buyback above the credit is allowed.** It is shown as a losing cycle in the loss colour, with
  no percentage, and confirm stays enabled.
- **The closing-price advisory never blocks.** The expiration sheet reads the underlying's close on
  the expiration day. A close at or above the strike turns the trader toward recording an
  assignment.
- **The sheets, the success state and US-109's timeline agree on a cycle's net.** All three
  compute it with one shared fold, `src/main/core/pmcc-cycle.ts`.
- **US-106's alerts close on the production path.** The terminal leg makes the short no longer
  current, so the next alert run resolves it. This closes US-106's accepted gap.
- **A classic wheel is unchanged.** US-8's `Close CC Early →` and US-9's `Record Expiration →` work
  as before.

**No migration.** The leg roles and trigger events already existed (US-101 / US-103).

Story: Linear OPT-25 / US-119 (there is no story file). Builds on US-101, US-103, US-104, US-106,
US-109 and US-115.

## Acceptance criteria

The scenarios come from Linear OPT-25. The fixtures are two cut-off variants of US-109's XYZ
Background:

- **`atCycle8Open`** — valuation 2027-07-19, basis $8.50, effective share cost $93.50, with cycle 8
  ($112.00 · 2027-07-16, sold at $2.40) open.
- **`atCycle5Open`** — valuation 2027-04-02, basis $16.35, effective share cost $96.35, with cycle 5
  (sold 2027-03-15, expiring 2027-04-16) open.

`e2e/pmcc-retire-short-call.spec.ts` has one test per scenario and outline row: 18 tests across
12 scenarios.

1. **Record the short call expiring worthless.** At 2027-07-19, `Record Expiration →`, then
   `Confirm Expiration`, then `Done`. Cycle 8 ends `Expired worthless` on 2027-07-16 with `Net
credit`. `Realized net credits` reads `+$14.00 / share (+$1,400.00)`, `Open cycle credit` reads
   `—` and `Cost basis / share` stays `$8.50`. The badge reads `LEAPS open · no short call`, and the
   header shows `Sell Short Call →` with neither retire action.
2. **The expiration sheet shows what the cycle netted.** The sheet shows `$112.00 · 2027-07-16 ·
sold at $2.40 · 24 days held`, then `Cycle 8 net +$2.40 / share (+$240.00) · 100% of max`. The
   coverage card reads `$85.00 · 2028-01-21 · 186 DTE`. There is no textbox and no date picker, and
   the date is shown as text.
3. **Record Expiration is offered only once the expiration has passed.** At 2027-07-15 there is no
   `record-pmcc-expiration-btn`, and `Close Short Early →` is visible.
4. **An in-the-money expiration is turned toward assignment.** With a 2027-07-16 close of $114.30, a
   warning reads `XYZ closed at $114.30 on 2027-07-16, at or above the $112.00 strike — this call
may have been assigned. Check with your broker; if it was, record an assignment instead.`
   `Confirm Expiration` stays enabled. With no close available, the muted line `Confirm with your
broker that this call was not assigned` shows instead, with no warning.
5. **Buy the short call back early.** At 2027-04-02 a cost of $0.55 filled on 2027-04-02 succeeds
   with `+$1.65 / share (+$165.00) · 75.0% of max captured · 18 days held`. Cycle 5 ends `Closed
early` with a `−$0.55` buyback row, `Cost basis / share` reads `$16.90` and the badge reads
   `LEAPS open · no short call`.
6. **The close-early sheet previews the net before confirming.** Typing 0.55 shows `Cycle net +$1.65
/ share · 75.0% of max captured`, `Cost basis after: $16.90 / share (from $16.35)` and
   `Effective share cost after: $96.90 (from $96.35)`. No leg is recorded yet.
7. **A buyback above the credit is shown as a losing cycle.** Typing 3.10 shows `Cycle net −$0.90 /
share (−$90.00)` in the loss colour with no `% of` figure. The note reads `Buying back above the
credit collected — this cycle nets a loss`, and `Confirm Close` stays enabled.
8. **Outline: Reject invalid close-early input.** There are 4 rows, and Confirm is disabled on each:
   - cost $0.00 → `Cost to close must be greater than zero`
   - fill 2027-03-14 → `Fill date cannot be before the short call was sold (2027-03-15)`
   - fill 2027-04-17 → `Fill date cannot be after the expiration (2027-04-16)`
   - fill 2027-04-03 → `Fill date cannot be in the future`
9. **Reject either action when no short call is open.** On a LEAPS-only PMCC, direct calls to both
   channels return `This PMCC has no open short call to retire.`, and the leg and snapshot counts
   are unchanged.
10. **A failed save leaves the cycle open.** A storage failure on `Confirm Close` shows `Could not
record the close. Your entries are preserved. Try again.`, and the cost input still holds 0.55.
    After a reload, cycle 5 is still open, the basis is still $16.35 and there is no
    `SHORT_CALL_CLOSE` leg.
11. **The success state points at the next cycle.** There are 3 cases. After an expiration it shows
    an `Expired worthless` badge and the cycle net; after a buyback, a `Closed early` badge and the
    net. Both offer `Sell the next short call →` and `Done`. `Sell the next short call →` closes this
    sheet and opens US-115's `Sell Short Call` dialog.
12. **The wheel is unchanged.** At `CC_OPEN`, `Close CC Early →` opens US-8's sheet and `Record
Expiration →` follows US-9. No PMCC button, `% of max` label, cycle figure or coverage label
    appears.

The OPT-25 comments also require that recording through the real UI resolves US-106's alerts.
US-106's S6 in `e2e/pmcc-assignment-risk-alert.spec.ts` now buys the short back through `Close
Short Early →` (cost $0.10) instead of calling `_test:pmcc-record-leg-event`. The next evaluation
resolves `PMCC_ASSIGNMENT_RISK`.

Recorded deviations from the story text:

- **AC 6's effective share cost** is `$96.90 (from $96.35)`, not the story's `$101.90 (from
$101.35)`. On 2027-04-02 the open LEAPS is the $80.00 · 2027-09-17; the $85.00 LEAPS only arrives
  with the 2027-07-09 roll.
- **AC 4's wording** says "at or above … may have been assigned", not "closed above … likely
  assigned". The original is false at a close of exactly the strike, and only the broker knows
  whether the call was assigned.
- **The LEAPS-only phase** the story names is not added.
- **"Today"** is the Eastern day of the handler's clock.

## What was built

### Terminal legs

One map in `src/main/schemas.ts`, `PMCC_SHORT_RETIREMENT`, gives each outcome its leg role, action
and snapshot trigger:

| Outcome   | Leg role             | Action   | Snapshot trigger     |
| --------- | -------------------- | -------- | -------------------- |
| `EXPIRED` | `SHORT_CALL_EXPIRED` | `EXPIRE` | `PMCC_SHORT_EXPIRED` |
| `CLOSED`  | `SHORT_CALL_CLOSE`   | `BUY`    | `PMCC_SHORT_CLOSED`  |

Both legs copy the open short's strike, expiration and contracts, with `instrument_type = 'CALL'`
and no `roll_chain_id`. There is no partial buyback.

| Field                  | `SHORT_CALL_EXPIRED`   | `SHORT_CALL_CLOSE`           |
| ---------------------- | ---------------------- | ---------------------------- |
| `premium_per_contract` | `'0.0000'`             | the cost to close, 4 dp      |
| `fill_price`           | `NULL`                 | the cost to close, 4 dp      |
| `fill_date`            | the short's expiration | the entered fill date        |
| `fees`                 | `'0.0000'`             | the entered fees (default 0) |
| snapshot `eventDate`   | the short's expiration | the fill date                |

The expiry has the same shape as the wheel's `CC_EXPIRED` marker leg. A leg's `fill_date` is the
day the short was retired, which is the fill-date floor US-115 and US-120 read. Through US-103's
contribution map the legs read as:

```text
EXPIRE → { side: SHORT, cashPerShare: 0,     fees: 0 }     basis unchanged
BUY    → { side: SHORT, cashPerShare: +cost, fees }        basis += cost + fees ÷ shares
```

### Engines and shared rules

`expirePmccShort` and `closePmccShortEarly` in `src/main/core/lifecycle.ts` are pure. Each returns
`{ phase: 'PMCC_OPEN', openShort }` or throws the first broken rule as `ValidationError(field, code,
message)`. Both are generic over the short-call terms, so the service gets its own leg back non-null.
The expiry's accepted `fillDate` is typed as the contract's expiration.

| #   | Rule                              | Engine | field                    | code                          |
| --- | --------------------------------- | ------ | ------------------------ | ----------------------------- |
| 1   | phase is not `PMCC_OPEN`          | both   | `__phase__`              | `invalid_phase`               |
| 2   | no short call is open             | both   | `__root__`               | `no_open_short_call`          |
| 3   | today is not after the expiration | expire | `expiration`             | `too_early`                   |
| 3   | cost to close ≤ 0                 | close  | `costToClosePerContract` | `must_be_positive`            |
| 4   | fees < 0                          | close  | `fees`                   | `must_be_non_negative`        |
| 5a  | fill before the short was sold    | close  | `fillDate`               | `close_date_before_open`      |
| 5b  | fill after the expiration         | close  | `fillDate`               | `close_date_after_expiration` |
| 5c  | fill after today                  | close  | `fillDate`               | `cannot_be_future`            |

`pmccShortCloseIssues({ openShort, fillDate, today })` in `src/main/core/pmcc-rules.ts` returns
rules 5a–5c in that order. The engine throws the first one, and the form's `superRefine` reports
them per field, so the form and the engine produce identical text. The expiration rule must win
over the future rule: the AC rejects 2027-04-17 with the expiration message, although that date is
also after the 2027-04-02 valuation date. The messages name the bound's date, because the trader
cannot see the sale date while typing. A cost above the cycle's credit is accepted.

The same file holds the constants `NO_OPEN_SHORT_TO_RETIRE`, `FEES_NOT_NEGATIVE` (`Fees cannot be
negative.`, shared with US-120) and `expirationNotPassedMessage(date)`. `PmccShortCloseField` is
keyed off the rules' own input type, because `lifecycle.ts` imports `pmcc-rules.ts` and the reverse
import would be a cycle.

### The cycle fold

`src/main/core/pmcc-cycle.ts` is a new pure module. It owns the per-cycle arithmetic that US-109's
timeline used to compute inline in a private `netDollars`:

- `cycleNet(contributions, shares)` and its one-step form `extendCycleNet(net, contribution,
shares)`;
- `cycleDaysHeld(openedOn, endedOn)`;
- `percentOfMaxCaptured(net, max)`;
- `findOpenCycle(timeline, openShort)`, which returns the `OPEN` or `UNRECORDED` cycle whose current
  contract is the open short, so an ended cycle can never be retired twice;
- `retireCycle(...)`, which returns a `PmccRetiredCycle`: number, outcome, net per share and
  total, `percentOfMax`, `rollCount`, `daysHeld` and `endedOn`.

```text
netTotal     = −Σ contributionDollars(c)          (positive = credit)
netPerShare  = netTotal ÷ shares
max          = the cycle's netTotal before retirement (opening credit ± roll nets)
retired      = extendCycleNet(cycle, terminal contribution)
percentOfMax = retired.netTotal ÷ max × 100        (4 dp; null when max ≤ 0 or retired < 0)
daysHeld     = cycleDaysHeld(cycle.openedOn, endedOn)
```

`buildPmccTimeline` calls `cycleNet` and `cycleDaysHeld`. The two services call `retireCycle` for
their result and log line, and the renderer's preview calls the same `retireCycle` with the
projected buyback. The preview extends the open cycle's `netTotal`, which is already exact 4-dp
dollars, so it needs no contribution list on the wire. The module lives in `src/main/core/`, not
`src/shared/`, because it depends on `costbasis.ts`; the renderer already imports pure core
engines.

The percentage appears only in the retire sheets, never in US-109's timeline drawers.

### Services

`expirePmccShortPosition` and `closePmccShortEarlyPosition` are in
`src/main/services/expire-pmcc-short-position.ts` and `close-pmcc-short-early-position.ts`. Each
takes `(db, positionId, payload, { today })`. The handler passes `today = etDateOf(getCurrentDate())`,
the same Eastern day `positions:get` uses, and an omitted close `fillDate` defaults to it. Money is
converted with `money4`.

The shared write path is `src/main/services/pmcc-short-retire-record.ts`:

1. `loadPmccRollContext` reads the open legs, and the engine runs inside `logPmccRollRejection`.
   The helper names were kept, although they now serve retirements too.
2. `retireShort(outcome, openShort, terms, now)` builds the retirement once, with its terminal leg
   from `PMCC_SHORT_RETIREMENT`.
3. `retiredCycleFor(db, { openLegs, retirement, today })` builds the **pre-write** timeline
   (`getPositionDetail` at `today`), picks `findOpenCycle` and calls `retireCycle`. Computing it
   before the write avoids a second full fold. It returns `null` when no timeline cycle holds the
   open short; the sheet then shows `—` for the cycle figures.
4. `recordPmccShortRetirement(db, retirement)` runs `insertLegRow` and `appendPmccSnapshot` inside
   one `db.transaction`, so a failed snapshot rolls the leg back too.

Neither service writes the `positions` row.

### Closing-price advisory

`fetchStockClose(provider, ticker, date)` in `src/main/services/market-data.ts` calls the existing
`getStockDailyBars` for one day and returns that bar's close at 4 dp. No bar, an unconfigured
provider or a provider error all return `null`: the error is logged at WARN and never thrown. The
provider port is not widened. The expiration sheet asks for the expiration day's close, which is
why `Record Expiration →` waits until that day is over.

`pmccCloseAdvisory({ ticker, strike, expiration, close })` has three outcomes:

- **close ≥ strike** — a gold `AlertBox variant="warning"`: `XYZ closed at $114.30 on 2027-07-16,
at or above the $112.00 strike — this call may have been assigned. …`;
- **close < strike** — a muted line: `XYZ closed at $104.20 on 2027-07-16 — below the $112.00
strike. Confirm with your broker that this call was not assigned.`;
- **no close** — a muted `Confirm with your broker that this call was not assigned`.

None of them disables Confirm. There is no near-strike band.

### Renderer

- **Entry points.** `PositionDetailActions` shows `Close Short Early →`
  (`close-pmcc-short-early-btn`) for a PMCC with an open short, and `Record Expiration →`
  (`record-pmcc-expiration-btn`) when also `isShortExpirationPassed(expiration, valuationDate)`. The
  header, both sheets' `today` and the fill-date default all read `pmccTimeline.valuationDate`.
  `WHEELBASE_FAKE_NOW` pins only the main process, so a renderer clock would reject the ACs' 2027
  fills as "in the future".
- **Sheet state.** `src/renderer/src/pages/usePmccSheets.ts` adds the `pmccExpire` and `pmccClose`
  slots to the page's one sheet slot, so at most one PMCC sheet is open. A retire sheet keeps the
  context it opened with (`pmccRetireContext`: open short, LEAPS, ledger, `findOpenCycle`'s cycle,
  `today`), so its success view stays up after the refetched position no longer holds the short.
  `Sell the next short call →` switches the slot to US-115's `pmccSellShort`.
- **Badge.** The detail header's `PhaseBadge` reads `pmccCoverageLabel` from
  `src/renderer/src/lib/pmcc-coverage.ts`, shared with the positions-list card and US-115. Without
  it the badge would still read `PHASE_LABEL.PMCC_OPEN` and the AC's `LEAPS open · no short call`
  would be false.
- **Expiration sheet.** `PmccExpirationSheet` is a confirmation, not a form: it has no inputs and
  no React Hook Form instance, and `Confirm Expiration` runs `useExpirePmccShort` with `{
positionId }`. It shows `PmccCoverageContextCard`, the `This cycle · N` card and the Net card from
  `PmccExpirationCards.tsx`, and the advisory through `useStockClose`. A failed save shows `Could
not record the expiration. Try again.`.
- **Close-early sheet.** `ClosePmccShortEarlySheet` holds `ClosePmccShortEarlyForm`, an RHF +
  `zodResolver` form over `closePmccShortSchema(context)` in
  `src/renderer/src/schemas/close-pmcc-short.ts`. `useClosePmccShortEarlyForm` defaults the fill
  date to `today` and fees to `0.00`, in `onChange` mode. `useWatch` drives `PmccRetireNetCard`
  through `closeEarlyPreview`, which calls only `retireCycle` and `pmccBasisAfter`. Server field
  errors route through `useRollSheetSubmit`. A storage failure maps to `Could not record the close.
Your entries are preserved. Try again.`.
- **Success.** `PmccRetireSuccess` renders the service's `cycle` with no refetch, so it equals the
  preview, and offers `Sell the next short call →` and `Done`.
- **Copy.** Every line lives in `src/renderer/src/lib/pmcc-retire-copy.ts`, and signs use U+2212.
  The percentage is whole (`100% of max`) on the expiration sheet and one decimal (`75.0% of max
captured`) on the close-early sheet, as the ACs show.
- **Rolled and losing cycles.** On an unrolled cycle the label is `of max` / `of max captured`. On
  a rolled cycle (`rollCount > 0`) the same figure is labelled `of cycle net credit` / `of cycle net
credit captured`. A losing cycle shows only the loss. On a rolled cycle the expiration card shows
  the expiring contract (the `ROLL_TO` sale) plus `opened 2026-10-23 · rolled 1× · cycle net +$1.20
/ share`; the close-early card shows the current short leg, whose fill date is the close's lower
  bound.
- **Accessibility.** `src/renderer/src/lib/field-error-id.ts` gives each field's error an id that
  the input and the date picker's trigger name in `aria-describedby`.
- **Cache.** Both mutation hooks invalidate the position, the positions list and the alert queries,
  so US-106's no-short alert clears from the management queue.

### Logging

- INFO `pmcc_short_expired` with `positionId`, `ticker`, `cycleNumber`, `netPerShare` and
  `netTotal`.
- INFO `pmcc_short_closed_early`, which adds `costToClosePerShare` and `percentOfMax`.
- INFO `pmcc_short_expire_rejected` / `pmcc_short_close_rejected` with `field` and `code`.
- WARN `market_data_stock_close_failed` with ticker and date.
- DEBUG the payloads, the computed close net and the transaction checkpoints
  (`pmcc_short_retire_leg_inserted`, `pmcc_short_retire_snapshot_appended`).

### E2e

`e2e/pmcc-retire-short-call.spec.ts` drives the two cut-off fixtures through
`e2e/pmcc-retire-helpers.ts` and `VARIANTS` in `e2e/pmcc-timeline-helpers.ts`. The closing price
comes from the fake provider's bar series (`WHEELBASE_FAKE_IV_SERIES` / `_test:iv-series-set`). The
storage failure installs a SQL `RAISE(ABORT)` trigger on the snapshot table, not the `chmod` the
plan described, so a pass proves the leg was rolled back. US-106's harness runs on the real clock
with an unexpired short, so its S6 reaches the production path through a buyback rather than an
expiration.

### Worked figures

| Case                    | Fixture        | Basis after | Effective after | Cycle net       | % of max | Days |
| ----------------------- | -------------- | ----------- | --------------- | --------------- | -------- | ---- |
| Expire cycle 8          | `atCycle8Open` | `8.5000`    | `93.5000`       | +2.40 (+240.00) | 100      | 24   |
| Buy back cycle 5 @ 0.55 | `atCycle5Open` | `16.9000`   | `96.9000`       | +1.65 (+165.00) | 75.0     | 18   |
| Buy back cycle 5 @ 3.10 | `atCycle5Open` | `19.4500`   | `99.4500`       | −0.90 (−90.00)  | none     | 18   |

Cycle 5's net before the buyback is +$2.20, so $1.65 ÷ $2.20 = 75%.

### Deliberate limits

- **Out of scope:** assignment (US-111), partial buybacks, broker-detected expiration, and
  editing or reversing a recorded retirement. No story owns voiding an expiration that later turns
  out to be an assignment, so the advisory sends the trader to the broker first.
- **US-118's action map is not built.** The new actions sit where US-101's header puts PMCC
  actions.
- **`positions:expire-cc` (US-9) keeps `localToday()`.** Only the new PMCC channels use the injected
  clock.
- **Still open:** open question 7, the failed-expiration message, shipped as an assumption pending
  product-owner confirmation.

## Architecture decisions

Recorded in this story:

- **Coverage is derived from the open legs, and `PMCC_OPEN` stays the only open PMCC phase.**
  Every reader already took coverage from the replayed legs, and `rollPmccLeaps` already ran on a
  LEAPS-only `PMCC_OPEN`. A second phase would have to be kept in step with the legs by every writer
  (US-104, US-111, US-115, US-119, US-120), would break `requirePmccOpenPhase` in both roll engines,
  and cannot say "1 of 3 covered". This supersedes the `PMCC_LEAPS_ONLY` reservation in
  [pmcc-phase-and-leg-role-names](../architecture/02-adrs/pmcc-phase-and-leg-role-names.md), as
  US-115 also recorded.
- **The terminal legs reuse `SHORT_CALL_EXPIRED` (EXPIRE) and `SHORT_CALL_CLOSE` (BUY).** Every
  reader already understands them: `currentShortCallLeg` treats both as closing, the ledger gives
  `EXPIRE` zero cash and `BUY` a short-side debit, and US-109 folds them into `SHORT_END` rows. New
  role names and overloading `CC_EXPIRED` / `CC_CLOSE` were rejected. `fill_date` is the retirement
  day, not the day it was recorded. See
  [event-marker-legs](../architecture/02-adrs/event-marker-legs.md) and
  [pmcc-contributions-by-role-and-action](../architecture/02-adrs/pmcc-contributions-by-role-and-action.md).
- **One cycle fold in `src/main/core/pmcc-cycle.ts`, consumed by the timeline, the services and
  the sheets.** A hand-computed renderer preview would be the second copy the story forbids, and
  shipping the contributions in `PmccCycle` would widen US-109's wire shape. `src/shared/` was
  rejected because it would import from `src/main/core`. See
  [client-side-pnl-preview](../architecture/02-adrs/client-side-pnl-preview.md).
- **The service result carries the retired cycle, from the same fold as the preview.** The success
  state needs no refetch and cannot flash stale figures, and the INFO log carries the net.
- **Dates are judged at the Eastern day of the injected clock.** The handler computes `today`; the
  renderer reads `pmccTimeline.valuationDate`. The header, the sheet and the service must agree, or
  a valid entry is rejected only after the round-trip.
- **`Record Expiration →` appears strictly after the expiration date.** Exercise is decided after
  the expiration-day close, and the daily-bar call must not be asked for an incomplete bar.
  `Close Short Early →` stays after the expiration, unlike the mockup, so a forgotten buyback can be
  back-filled; its fill date is capped at the expiration. See
  [action-buttons-phase-gated](../architecture/02-adrs/action-buttons-phase-gated.md).
- **Close-early rules are one pure list shared by the engine and the form.** This extends
  [pmcc-validation-pure-engine-mirrored-by-form-schema](../architecture/02-adrs/pmcc-validation-pure-engine-mirrored-by-form-schema.md).
  Reusing US-104's roll messages was rejected because their text differs from this story's AC.
- **The closing-price advisory reads one daily bar through a new read-only channel.** A past
  day's close is a market fact, so it belongs on `MarketDataProvider`; the live quote is the wrong
  price once the day has passed, and a lookup inside `positions:get` would add a provider call to
  every detail load. "At or above" catches a call pinned at the strike. See
  [daily-bars-on-market-data-provider](../architecture/02-adrs/daily-bars-on-market-data-provider.md)
  and [soft-client-side-warnings](../architecture/02-adrs/soft-client-side-warnings.md).
- **`% of max` keeps max = the cycle's net credit before retirement.** A rolled cycle labels it
  `of cycle net credit`, and a losing cycle shows no percentage. Switching the label on `rollCount`
  keeps every AC literal, since cycles 5 and 8 are unrolled. This differs from the wheel's
  [pct-of-max-formula](../architecture/02-adrs/pct-of-max-formula.md), which divides by one
  contract's premium.
- **The header actions stay in `PositionDetailActions`, and the badge reads coverage, not the
  phase.** Building US-118's action map now was rejected as out of scope.
- **`Sell Short Call →` and its sheet belong to US-115.** This story only points at them, using
  US-115's names (`sell-pmcc-short-btn`, `handleSellPmccShort`) so whichever landed first could
  create the plumbing without a conflict.
- **The expiration sheet is a confirmation, not a form.** An RHF form with no fields would be
  ceremony; the close-early sheet is a full form. See
  [react-hook-form-zod](../architecture/02-adrs/react-hook-form-zod.md).
- **Alert closure stays ledger-driven.** `evaluate-alerts.ts` is unchanged, and a date-based
  "expired ⇒ closed" rule was forbidden. US-106's S6 moves off the test hook to the production
  path. See
  [pmcc-alerts-select-current-short-by-ledger-replay](../architecture/02-adrs/pmcc-alerts-select-current-short-by-ledger-replay.md)
  and [dev-only-pmcc-leg-event-ipc](../architecture/02-adrs/dev-only-pmcc-leg-event-ipc.md).
- **Payload money is a number named like US-104's.** `costToClosePerContract` is the per-share
  price, matching the roll payload so `useRollSheetSubmit` routes errors to the same input. Bounds
  stay in the engine, so a bypassed request gets the AC's text. See
  [zod-payload-validation](../architecture/02-adrs/zod-payload-validation.md).
- **The storage-failure e2e uses a SQLite trigger**, not the planned `chmod`. See
  [storage-failure-e2e-via-sqlite-trigger](../architecture/02-adrs/storage-failure-e2e-via-sqlite-trigger.md).

Existing decisions this story builds on:

- [pmcc-snapshot-single-writer-in-caller-transaction](../architecture/02-adrs/pmcc-snapshot-single-writer-in-caller-transaction.md).
- [append-only-cost-basis-snapshots](../architecture/02-adrs/append-only-cost-basis-snapshots.md).
- [pure-pmcc-ledger-engine](../architecture/02-adrs/pure-pmcc-ledger-engine.md).
- [standalone-service-per-operation](../architecture/02-adrs/standalone-service-per-operation.md).
- [sheet-component-pattern](../architecture/02-adrs/sheet-component-pattern.md).
- [tanstack-query-mutation-hooks](../architecture/02-adrs/tanstack-query-mutation-hooks.md).
- [ipc-envelope-contract](../architecture/02-adrs/ipc-envelope-contract.md).
- [market-data-provider-interface](../architecture/02-adrs/market-data-provider-interface.md).

See [domain/wheel-lifecycle](../domain/wheel-lifecycle.md),
[domain/cost-basis](../domain/cost-basis.md), [domain/market-data](../domain/market-data.md) and
[domain/alerts](../domain/alerts.md) for the rules in context.

## Contracts touched

- **`positions:expire-pmcc-short` (new).** The payload is `ExpirePmccShortPayloadSchema`: `{
positionId }` only, because the date is fixed to the contract. Success returns
  `RetirePmccShortResult<'EXPIRED'>`:
  - `position`, with phase `PMCC_OPEN`;
  - `leg`, the `SHORT_CALL_EXPIRED` / `EXPIRE` row;
  - `snapshot`, the `PMCC_SHORT_EXPIRED` row with `finalPnl: null`;
  - `ledger`, a `PmccLedgerWithStrike` with the basis unchanged;
  - `cycle`, a `PmccRetiredCycle<'EXPIRED'>` or `null`.

  Errors are Zod's `positionId` issue, `not_found`, `no_active_leg`, `invalid_phase` (also for a
  wheel position), `no_open_short_call`, `expiration` / `too_early` (`Cannot record expiration until
after the expiration date (2027-07-16)`) and `internal_error`.

- **`positions:close-pmcc-short` (new).** The payload is `ClosePmccShortPayloadSchema`:
  `positionId`, `costToClosePerContract` (a number), `fillDate?` (defaults to `today`) and `fees?`
  (defaults to 0). Success returns `RetirePmccShortResult<'CLOSED'>` with the `SHORT_CALL_CLOSE` /
  `BUY` leg, the `PMCC_SHORT_CLOSED` snapshot, the ledger and a `PmccRetiredCycle<'CLOSED'>` or
  `null`. Errors are Zod issues, then `not_found`, `no_active_leg`, `invalid_phase`,
  `no_open_short_call` and engine rules 3–5c above, then `internal_error`.

  Both channels are registered through `registerParsedPositionHandler` and make one service call.
  Only the first failure is returned, and nothing is written on any error. The preload exposes them
  as `expirePmccShort` and `closePmccShortEarly`, with adapters in `api/positions.ts`.

- **`market-data:stock-close` (new, read-only).** The payload is `GetStockClosePayloadSchema`: `{
ticker, date }`. Success is `{ ok: true, close: string | null }`. Errors are `ticker` /
  `too_small` or `too_big`, `date` / `invalid_format` and `internal_error`. The renderer treats any
  `ok: false` as `close: null`. It is exposed as `marketData.stockClose`, with the adapter
  `getStockClose` and the hook `useStockClose`. It is not part of either write path.

- **Schema.** No migration and no new enum value. There are new row conventions on `legs` (the
  first production `SHORT_CALL_EXPIRED` and `SHORT_CALL_CLOSE` writers) and on
  `cost_basis_snapshots` (the first `PMCC_SHORT_EXPIRED` and `PMCC_SHORT_CLOSED` writers).
  `positions` is untouched. See [schema/tables](../schema/tables.md).

See [contracts/ipc-handlers](../contracts/ipc-handlers.md) and
[contracts/zod-schemas](../contracts/zod-schemas.md).

## Source files

- **Core:**
  - `src/main/core/pmcc-cycle.ts` (new: the cycle fold)
  - `src/main/core/pmcc-timeline.ts` (folds through `pmcc-cycle.ts`; `netDollars` deleted)
  - `src/main/core/pmcc-rules.ts` (`pmccShortCloseIssues`, `NO_OPEN_SHORT_TO_RETIRE`,
    `FEES_NOT_NEGATIVE`, `expirationNotPassedMessage`)
  - `src/main/core/lifecycle.ts` (`expirePmccShort`, `closePmccShortEarly`)
  - `src/main/core/test-fixtures/arbitraries.ts`
- **Schemas and IPC:** `src/main/schemas.ts` (payload schemas, `RetirePmccShortResult<O>`,
  `PMCC_SHORT_RETIREMENT`), `src/main/ipc/positions.ts`, `src/main/ipc/market-data.ts`
- **Services:**
  - `src/main/services/pmcc-short-retire-record.ts` (new)
  - `src/main/services/expire-pmcc-short-position.ts` (new)
  - `src/main/services/close-pmcc-short-early-position.ts` (new)
  - `src/main/services/market-data.ts` (`fetchStockClose`)
  - `src/main/services/test-fixtures/pmcc-legs.ts` (cut-off XYZ fixtures)
  - Reused unchanged: `src/main/services/pmcc-ledger.ts`, `src/main/services/pmcc-roll-record.ts`,
    `src/main/services/leg-rows.ts`, `src/main/integrations/market-data-provider.ts`
- **Preload:** `src/preload/index.ts`, `src/preload/index.d.ts`
- **Renderer:**
  - `src/renderer/src/api/positions.ts`, `src/renderer/src/api/market-data.ts`
  - `src/renderer/src/components/PmccExpirationSheet.tsx`, `PmccExpirationCards.tsx`,
    `ClosePmccShortEarlySheet.tsx`, `ClosePmccShortEarlyForm.tsx`, `PmccRetireNetCard.tsx`,
    `PmccCoverageContextCard.tsx`, `PmccRetireSuccess.tsx`, `PositionDetailActions.tsx`
  - `src/renderer/src/hooks/useClosePmccShortEarlyForm.ts`, `useClosePmccShortEarly.ts`,
    `useExpirePmccShort.ts`, `useStockClose.ts`
  - `src/renderer/src/lib/pmcc-retire.ts`, `pmcc-retire-copy.ts`, `pmcc-coverage.ts`,
    `pmcc-roll.ts` (`pmccBasisAfter`), `pmcc-card-display.ts`, `field-error-id.ts`
  - `src/renderer/src/schemas/close-pmcc-short.ts`
  - `src/renderer/src/pages/usePmccSheets.ts`, `usePositionDetailSheets.ts`,
    `PositionDetailPage.tsx`
- **E2E:**
  - `e2e/pmcc-retire-short-call.spec.ts`, which covers all 12 scenarios in 18 tests
  - `e2e/pmcc-retire-helpers.ts`, `e2e/pmcc-timeline-helpers.ts`
  - `e2e/pmcc-assignment-risk-alert.spec.ts` (US-106's S6 on the production path)

Sources: [extract: us-119](../.extracts/us-119.md), `plans/us-119/`.

Related stories:

- [us-101](./us-101-open-pmcc-position.md): the leg roles, the PMCC header and the
  engine-mirrored-by-form pattern.
- [us-103](./us-103-pmcc-cost-basis.md): the ledger, the contribution map and `appendPmccSnapshot`.
- [us-104](./us-104-roll-pmcc-short-call.md): the roll service pattern, the payload naming and
  `useRollSheetSubmit`.
- [us-106](./us-106-pmcc-assignment-risk-alert.md): its accepted gap (an expired short stays
  current) is closed here, and its S6 now runs on the production path.
- [us-115](./us-115-sell-subsequent-pmcc-short-call.md): the next step after a retirement, and the
  shared `pmccCoverageLabel`.
- [us-8](./us-8-close-cc-early.md) and [us-9](./us-9-expire-cc.md): the wheel flows that stay
  unchanged.
- US-109 (timeline, whose cycle arithmetic moved into `pmcc-cycle.ts`), US-111 (assignment), US-118
  (action map) and US-120 (fees message, fill-date floor) have no feature page yet.

<!-- /generated -->

<!-- Hand-written notes below this line are preserved across regeneration. -->
