# US-127 — Refuse a covered-call roll dated before the call it replaces — Tasks

## How to Use

- Check off tasks as they complete: change `[ ]` to `[x]`
- Tasks within each area run **sequentially**: Red → Green → Refactor
- Areas in the same layer run **in parallel** — dispatch separate agents for each
- Cross-area dependencies are noted inline; do not start a task until its dependency is checked off
- **Sequencing with US-128 (OPT-33): build US-127 after US-128 lands.** US-128 gives
  `rollCcPosition` its `{ today }` option (fed by `easternToday()` in the handler) and adds the
  renderer's `marketToday()`. The plan is written against current `main`; each area below carries
  a **US-128 delta** note saying what changes when US-128 is already merged. If US-127 lands first
  instead, follow the plan as written, and US-128 will later convert this story's e2e date offsets
  to literals. Details: `research.md` § Sequencing with US-128.
- Story source: Linear [OPT-32](https://linear.app/optionswheel/issue/OPT-32) (`US-127`). There is
  no story file and no mockup.

Reference documents: `plan.md` (areas + AC audit), `research.md` (ADRs, sequencing table),
`data-model.md` (§ 2 rule order, § 5 every test literal, Type Design), `contracts/positions-roll-cc.md`,
`quickstart.md`.

---

## Layer 1 — Shared rule (no dependencies)

> This area can start immediately.

### Area 1 — Shared fill-date window rule

- [x] **[Red]** Write failing tests — `src/main/core/fill-date-window.test.ts`, `src/main/core/fill-date-window.property.test.ts`
  - Test cases (`ccRollFillDateIssues`, `openLeg { fillDate: '2027-03-22', expiration: '2027-04-16' }`, `today '2027-04-19'`):
    - fill `2027-03-21` → `[{ field: 'fillDate', code: 'close_date_before_open', message: 'Fill date cannot be before the call being rolled was sold (2027-03-22)' }]`
    - fill `2027-03-22` → `[]`; fill `2027-03-23` → `[]` (at and after the floor)
    - fill `2027-04-15` → `[]`; fill `2027-04-16` → `[]`; fill `2027-04-17` → `[{ field: 'fillDate', code: 'close_date_after_expiration', message: 'Fill date cannot be after the call being rolled expired (2027-04-16)' }]` (at the ceiling)
    - today `2027-04-01`: fill `2027-04-01` → `[]`; fill `2027-04-02` → `[{ field: 'fillDate', code: 'cannot_be_future', message: 'Fill date cannot be in the future' }]`
    - order: today `2027-04-01`, fill `2027-04-19` → first issue `close_date_after_expiration`, second `cannot_be_future`
    - `fillDateWindowIssues` with a stub wording (`beforeOpen: (d) => \`B ${d}\``, `afterExpiration: (d) => \`A ${d}\``) → messages are the wording's, codes unchanged
  - Property cases — `fill-date-window.property.test.ts`:
    - **oracle:** `openLeg` from `orderedDays`, `fillDate` and `today` from `isoDay`; `fillDateWindowIssues(...).length === 0` iff `openLeg.fillDate <= fillDate && fillDate <= openLeg.expiration && fillDate <= today` (string comparison as the independent formula)
    - **invariant:** every issue's `field` is `'fillDate'`; when the fill is after the expiration, the first issue's code is `close_date_after_expiration` whatever `today` is
  - Regression guard: the existing `pmccShortCloseIssues` example and property tests in `pmcc-rules.test.ts` / `pmcc-rules.property.test.ts` must keep passing unchanged (messages `Fill date cannot be before the short call was sold (…)` / `Fill date cannot be after the expiration (…)`)
  - Run `pnpm test src/main/core/fill-date-window` — all new tests must fail (module missing)
- [x] **[Green]** Implement — `src/main/core/fill-date-window.ts`, `src/main/core/pmcc-rules.ts` _(depends on: Area 1 Red ✓)_
  - New module exports `OpenLegDates`, `FillDateWindowInput`, `FillDateWindowWording`, `FillDateWindowCode`, `FillDateIssue` exactly as data-model.md § Type Design
  - Move `CLOSE_FILL_DATE_IN_FUTURE` here verbatim
  - `fillDateWindowIssues(input, wording)` returns the three issues in order (before-open → after-expiration → future) by filtering an ordered rule list — no if/return chain
  - `ccRollFillDateIssues(input) = fillDateWindowIssues(input, CC_ROLL_WORDING)` with the story's two messages
  - `pmcc-rules.ts`: `pmccShortCloseIssues({ openShort, fillDate, today })` delegates to `fillDateWindowIssues({ openLeg: openShort, fillDate, today }, PMCC_SHORT_CLOSE_WORDING)`; import `CLOSE_FILL_DATE_IN_FUTURE` from the new module (US-120's LEAPS close keeps using it)
  - Update the `CLOSE_FILL_DATE_IN_FUTURE` import path in `src/main/core/pmcc-rules.test.ts` and `src/renderer/src/schemas/close-pmcc.test.ts` (import path only)
  - Run `pnpm test src/main/core/fill-date-window src/main/core/pmcc-rules src/renderer/src/schemas/close-pmcc` — all tests must pass
- [x] **[Refactor]** `/refactor` — `src/main/core/fill-date-window.ts`, `src/main/core/pmcc-rules.ts` _(depends on: Area 1 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Consider: `PmccShortCloseInput` as `Omit<FillDateWindowInput, 'openLeg'> & { openShort: … }` only if it removes code; module header comment lists both callers
  - Do **not** route `pmccShortRollIssues` through the new rule (behaviour change to US-104; see research.md)
  - Run `pnpm test && pnpm lint && pnpm typecheck`

---

## Layer 2 — Engine + roll sheet (depends on Layer 1)

> These areas run in parallel with each other **after** Area 1 Green is complete.

### Area 2 — `rollCc` judges the open call and the fill date

**Requires:** Area 1 Green ✓

- [x] **[Red]** Write failing tests — `src/main/core/lifecycle.test.ts`, `src/main/core/lifecycle.property.test.ts` _(depends on: Area 1 Green ✓)_
  - Test cases (`describe('rollCc')`, a `validRoll(overrides)` builder: `currentPhase 'CC_OPEN'`, `openCall { strike: '182.0000', expiration: '2027-04-16', fillDate: '2027-03-22' }`, `newStrike '185.0000'`, `newExpiration '2027-05-21'`, `fillDate '2027-03-22'`, `referenceDate '2027-04-19'`, money `'1.0000'` / `'2.8000'`):
    - fill `2027-03-19` → throws `ValidationError` `{ field: 'fillDate', code: 'close_date_before_open', message: 'Fill date cannot be before the call being rolled was sold (2027-03-22)' }`
    - fill `2027-04-19` → `{ field: 'fillDate', code: 'close_date_after_expiration', message: 'Fill date cannot be after the call being rolled expired (2027-04-16)' }`
    - referenceDate `2027-04-01`, fill `2027-04-02` → `{ field: 'fillDate', code: 'cannot_be_future', message: 'Fill date cannot be in the future' }`
    - fill `2027-03-22` and fill `2027-04-16` → `{ phase: 'CC_OPEN' }`
    - `openCall: null` in `CC_OPEN` → `{ field: '__root__', code: 'no_open_covered_call', message: 'No open covered call on this position' }`
    - `currentPhase 'CSP_OPEN'` with `openCall: null` → still `__phase__` / `invalid_phase` (phase leads)
    - order: fill `2027-03-19` **and** cost to close `'0'` → the fill-date error, not `must_be_positive`
    - existing `rollCc` cases (`must_be_on_or_after_current`, `no_change`, money) rewritten onto the builder with their literals unchanged
  - Property cases — `lifecycle.property.test.ts`:
    - update the existing **no-change guard** property to the `openCall` shape (fill date and reference date fixed inside the window)
    - **guard:** otherwise-valid inputs, `orderedDays(3)` → `[openedOn, expiration, today]`; `rollCc` accepts iff `openedOn <= fillDate <= expiration && fillDate <= today` — oracle is the string comparison, not `fillDateWindowIssues`
  - Run `pnpm test src/main/core/lifecycle` — all new tests must fail
- [x] **[Green]** Implement — `src/main/core/lifecycle.ts` _(depends on: Area 2 Red ✓)_
  - `OpenCoveredCallTerms = OpenLegDates & { readonly strike: string }`
  - `RollCcInput { currentPhase; openCall: OpenCoveredCallTerms | null; fillDate; referenceDate; newStrike; newExpiration; costToClosePerContract; newPremiumPerContract }` (replaces `currentStrike` / `currentExpiration`)
  - `rollCc` order: `requireCcOpenPhase` → `openCall === null` throws `ValidationError('__root__', 'no_open_covered_call', NO_OPEN_COVERED_CALL_MESSAGE)` → first `ccRollFillDateIssues({ openLeg: openCall, fillDate, today: referenceDate })` thrown via `throwIssue` → existing expiration / no-change / money rules reading `openCall.strike` and `openCall.expiration`
  - Run `pnpm test src/main/core/lifecycle` — all tests must pass (callers in `roll-cc-position.ts` will not typecheck until Area 3 Green)
- [x] **[Refactor]** `/refactor` — `src/main/core/lifecycle.ts` _(depends on: Area 2 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Consider: update `rollCc`'s doc comment with the rule order; confirm `throwIssue` accepts `FillDateIssue` without a cast
  - Run `pnpm test && pnpm lint && pnpm typecheck` (typecheck is expected to flag `roll-cc-position.ts` until Area 3 Green; everything else must be clean)

### Area 4 — Roll Covered Call sheet runs the rule and shows refusals

**Requires:** Area 1 Green ✓

- [x] **[Red]** Write failing tests — `src/renderer/src/components/RollCcSheet.test.tsx`, `src/renderer/src/components/RollCcForm.test.tsx` _(depends on: Area 1 Green ✓)_
  - Props: `expiration '2027-04-16'`, `ccOpenFillDate '2027-03-22'`, `today '2027-04-19'`; query by role/label
  - Test cases:
    - picking Fill Date `2027-03-19` shows `Fill date cannot be before the call being rolled was sold (2027-03-22)` beside the Fill Date field **without submitting**, and `getByRole('button', { name: 'Confirm Roll' })` is disabled
    - then picking `2027-03-22` clears the message and enables Confirm Roll (positive control)
    - picking `2027-04-19` shows `Fill date cannot be after the call being rolled expired (2027-04-16)`
    - with `today '2027-04-01'`, picking `2027-04-02` shows `Fill date cannot be in the future`
    - blank Fill Date, `today '2027-04-19'`, every other field valid: submitting shows the after-expiry message and does not call `window.api.rollCc`
    - blank Fill Date, `today '2027-04-10'`: submits with `fillDate` omitted (`undefined`)
    - server refusal `{ ok: false, errors: [{ field: 'fillDate', code: 'cannot_be_future', message: 'Fill date cannot be in the future' }] }` → message appears on the Fill Date field
    - server refusal `{ field: '__phase__', …, message: 'No open covered call on this position' }` → message appears in an alert
    - existing schema tests (empty / earlier new expiration, zero cost, zero premium) still pass
  - Run `pnpm test src/renderer/src/components/RollCc` — all new tests must fail
- [x] **[Green]** Implement — `src/renderer/src/components/RollCcSheet.tsx`, `src/renderer/src/components/RollCcForm.tsx` _(depends on: Area 4 Red ✓)_
  - `makeRollCcSchema({ currentExpiration, openCall, today }: RollCcSchemaContext)` keeps its field rules and adds `.superRefine`: `const judged = values.fill_date ? decidedDate(values.fill_date) : today`; if decided, add the first `ccRollFillDateIssues({ openLeg: openCall, fillDate: judged, today })` issue on path `['fill_date']`
  - `RollCcSheetProps` gains `ccOpenFillDate: string` and `today?: string` (default `newYorkToday()`, as `ClosePmccSheet`); build the schema with `useMemo`; `useForm({ mode: 'onChange', resolver, … })`
  - `mutate(payload, { onError: (e) => applyIpcFieldErrors(e, setError, { target: fieldTargetFrom({ fillDate: 'fill_date', newExpiration: 'new_expiration', newStrike: 'new_strike', costToClosePerContract: 'cost_to_close', newPremiumPerContract: 'new_premium' }), saveMessage: 'Could not record the roll. Your entries are preserved. Try again.', showUnplacedMessages: true }) })`
  - `RollCcForm`: Fill Date `Field` gets `error={errors.fill_date?.message}` and the `DatePicker` `hasError`; render `errors.root?.save?.message` in `<AlertBox variant="error">`; Confirm Roll `disabled={rollType === 'No Change' || Boolean(errors.fill_date)}`. Tailwind / `wb-*` only
  - **US-128 delta:** default `today` to US-128's `marketToday()` instead of `newYorkToday()`
  - Run `pnpm test src/renderer/src/components/RollCc` — all tests must pass
- [x] **[Refactor]** `/refactor` — `src/renderer/src/components/RollCcSheet.tsx`, `src/renderer/src/components/RollCcForm.tsx` _(depends on: Area 4 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Consider: if `makeRollCcSchema` grows past the sheet's concerns, move it to `src/renderer/src/schemas/roll-cc.ts` beside `close-pmcc-short.ts`
  - Run `pnpm test && pnpm lint && pnpm typecheck` (`PositionDetailPage.tsx` may fail typecheck on the new required `ccOpenFillDate` prop until Area 5 Green)

---

## Layer 3 — Service + detail page (depends on Layer 2)

> These areas run in parallel with each other **after** their Layer 2 dependency is complete.

### Area 3 — Payload, service and handler

**Requires:** Area 2 Green ✓

- [x] **[Red]** Write failing tests — `src/main/schemas.test.ts` (or wherever roll payloads are tested), `src/main/services/roll-cc-position.test.ts`, `src/main/ipc/positions.test.ts` _(depends on: Area 2 Green ✓)_
  - Schema:
    - `RollCcPayloadSchema.safeParse({ …valid, fillDate: '3/19/2027' })` fails on `fillDate` with `Must be a valid date (YYYY-MM-DD)`
    - `fillDate` omitted parses
    - `RollCspPayloadSchema` still accepts `'3/19/2027'` (unchanged contract)
  - Service — new `describe('[US-127] fill-date window')` on `recordAaplWheelThroughCcOpen` (`cspOpen 2027-03-01 10:00`, `assign 2027-03-19 16:30`, `ccOpen 2027-03-22 10:00`), fake `Date`, `today '2027-04-19'`, system time advanced before each roll:
    - roll to $185 · 2027-05-21 filled `2027-03-19` → throws `fillDate` / `close_date_before_open` / `…was sold (2027-03-22)`; leg count and snapshot count unchanged; `getPosition(...).activeLeg.strike === '182.0000'`
    - same-day roll `2027-03-22`, 1.00 / 2.80 → `costBasisSnapshot.basisPerShare === '172.4000'`; active leg strike `'185.0000'`, role `ROLL_TO`
    - first roll `2027-03-25`, then $187.50 · 2027-06-18 filled `2027-03-24` → `…was sold (2027-03-25)`
    - two rolls on `2027-03-22` (1.00 / 2.80, then 2.90 / 3.40) → both succeed; active leg strike `'187.5000'`
    - fill `2027-04-19` → `close_date_after_expiration` / `…expired (2027-04-16)`; active leg strike `'182.0000'`
    - expiration-day roll `2027-04-16`, 0.40 / 2.80 → basis `'171.8000'`; active leg strike `'185.0000'`
    - `today '2027-04-01'`, fill `2027-04-02` → `cannot_be_future`
    - blank fill date with `today '2027-04-19'` → refused `close_date_after_expiration` (blank is judged as today)
    - blank fill date with `today '2027-04-10'` → recorded with both legs' `fillDate === '2027-04-10'`
    - after a same-day roll, `closeCoveredCallPosition` closes the $185.00 · 2027-05-21 call (CC_CLOSE leg strike/expiration)
    - a refused roll logs INFO `cc_roll_rejected` with `{ positionId, field: 'fillDate', code: 'close_date_before_open' }` (spy on `logger.info`)
    - existing cases (`invalid_phase` for CSP_OPEN, `no_active_leg` for HOLDING_SHARES, `not_found`) keep their codes
  - Handler: `positions:roll-cc` calls `rollCcPosition` with `(db, id, parsedPayload, { today: '<pinned Eastern day>' })` under a pinned `getCurrentDate`
  - Existing callers of `rollCcPosition` in tests — `record-call-away-position.test.ts`, `close-covered-call-position.test.ts`, `cost-basis-chain.test.ts`, `snapshot-order-wheel.test.ts` — add `{ today }` equal to the Eastern day of the instant each already pins
  - **US-128 delta:** seed with injected `today` instead of fake timers, but still advance the clock between same-day writes (the active leg tie-breaks on `created_at`); the handler test and the existing-caller updates already exist — keep only the open-call / fill-date cases
  - Run `pnpm test src/main/schemas src/main/services/roll-cc-position src/main/ipc/positions` — all new tests must fail
- [x] **[Green]** Implement — `src/main/schemas.ts`, `src/main/services/roll-cc-position.ts`, `src/main/ipc/positions.ts` _(depends on: Area 3 Red ✓)_
  - `RollCcPayloadSchema = RollPayloadBaseSchema.extend({ fillDate: IsoDateSchema.optional() })`; `RollCcPayload` stays `z.infer`
  - `rollCcPosition(db, positionId, payload, { today }: { today: string })`: `fillDate = payload.fillDate ?? today`; keep the `not_found` / `no_active_leg` guards; `openCall = openCoveredCallLeg(positionDetail.activeLeg)`; call `rollCc({ currentPhase, openCall, fillDate, referenceDate: today, newStrike, newExpiration, … })` inside `logPmccRollRejection(positionId, 'cc_roll_rejected', …)` (or equivalent); write legs from `openCall.strike` / `openCall.expiration` / `openCall.contracts`
  - DEBUG `roll_cc_position_inputs` gains `today` and `openCallFillDate`
  - Handler: `(db, id, payload) => rollCcPosition(db, id, payload, { today: easternToday() })`, same shape as the PMCC handlers
  - **US-128 delta:** `rollCcPosition` already takes `{ today }` and the handler already passes `easternToday()` — only thread `today` into `rollCc` and add the open-call lookup
  - Run `pnpm test src/main/schemas src/main/services src/main/ipc/positions` — all tests must pass
- [x] **[Refactor]** `/refactor` — `src/main/services/roll-cc-position.ts`, `src/main/schemas.ts`, `src/main/ipc/positions.ts` _(depends on: Area 3 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Consider: rename `logPmccRollRejection` → `logRollRejection` only if mechanical across its five callers — otherwise leave and note
  - Remove the `localToday` import from `roll-cc-position.ts` (orphaned by this change)
  - Run `pnpm test && pnpm lint && pnpm typecheck`

### Area 5 — Detail page passes the open call and today

**Requires:** Area 4 Green ✓

- [x] **[Red]** Write failing tests — `src/renderer/src/pages/PositionDetailPage.test.tsx` _(depends on: Area 4 Green ✓)_
  - Test cases:
    - `CC_OPEN` detail whose active leg is a `ROLL_TO` call (strike 185, expiration `2027-05-21`, fill `2027-03-25`): opening Roll CC and picking Fill Date `2027-03-24` shows `Fill date cannot be before the call being rolled was sold (2027-03-25)` — proves the sheet judges the rolled-to call, not the original `CC_OPEN`
  - Run `pnpm test src/renderer/src/pages/PositionDetailPage` — the new test must fail
- [x] **[Green]** Implement — `src/renderer/src/pages/PositionDetailPage.tsx` _(depends on: Area 5 Red ✓)_
  - Resolve `openCoveredCallLeg(activeLeg)` once; mount `RollCcSheet` only when it is non-null, passing its `strike`, `expiration`, `contracts`, `premiumPerContract` and `ccOpenFillDate={openCall.fillDate}`; `today` uses the sheet's default
  - Run `pnpm test src/renderer/src/pages/PositionDetailPage` — all tests must pass
- [x] **[Refactor]** `/refactor` — `src/renderer/src/pages/PositionDetailPage.tsx` _(depends on: Area 5 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Consider: `usePositionDetailSheets` already derives `closeCcCtx` from `openCoveredCallLeg`; if a `rollCcCtx` alongside it removes duplication, move the derivation there
  - Run `pnpm test && pnpm lint && pnpm typecheck`

---

## Layer 4 — E2E Tests

**Requires:** All Green tasks from previous layers ✓

### Area 6 — E2E Tests

- [x] **[Red]** Write failing e2e tests — `e2e/cc-roll-fill-date.spec.ts` _(depends on: all Green tasks ✓)_
  - One `it()` per OPT-32 scenario — test names mirror the scenario names
  - Seed AAPL through `window.api.createPosition` / `assignPosition` / `openCoveredCall` (as `aaplCcOpen` in `e2e/backdated-leg-cost-basis.spec.ts`); roll through `window.api.rollCc` except where the scenario is about the sheet
  - Dates: before US-128, `localDate(n)` offsets keeping each gap (sale −25, put −46/−28, assignment −28, call expiry +0 for the expiration-day test or −3 for the after-expiry test) with the story's dollar figures; assertions use the computed date strings
  - **US-128 delta:** use the story's literal dates with the app pinned at `2027-04-19T16:00:00Z`
  - AC coverage:
    - AC-1: Refuse a roll dated before the call it replaces → `it('Refuse a roll dated before the call it replaces')` — fill three days before the sale returns `{ ok: false, errors: [{ field: 'fillDate', code: 'close_date_before_open', message: 'Fill date cannot be before the call being rolled was sold (<sale>)' }] }`; leg history has no ROLL_FROM / ROLL_TO row, cost basis still $174.20, open call $182.00
    - AC-2: A roll on the day the call was sold is recorded → `it('A roll on the day the call was sold is recorded')` — roll through the sheet on the sale day, 1.00 / 2.80 → success screen; basis $172.40, open call $185.00
    - AC-3: A second roll is judged against the call the first roll opened → `it('A second roll is judged against the call the first roll opened')` — roll on sale+3; second roll filled sale+2 → envelope message names sale+3
    - AC-4: The roll form shows the rule before it is sent → `it('The roll form shows the rule before it is sent')` — pick sale−3 in Fill Date → field shows the before-sale message, Confirm Roll disabled, no roll recorded
    - AC-5: Two rolls on the same day are both recorded → `it('Two rolls on the same day are both recorded')` — two rolls on the sale day both succeed; open call $187.50
    - AC-6: Refuse a roll dated after the call it replaces expired → `it('Refuse a roll dated after the call it replaces expired')` — call expiring before today, fill after it → `close_date_after_expiration` envelope naming the expiry; open call $182.00
    - AC-7: A roll on the expiration day is recorded → `it('A roll on the expiration day is recorded')` — fill on the expiration, 0.40 / 2.80 → basis $171.80; open call $185.00
    - AC-8: Close Early after a same-day roll acts on the new call → `it('Close Early after a same-day roll acts on the new call')` — same-day roll, then Close Early through the sheet → closed leg row reads CALL $185.00 · <new expiration>
  - Run `pnpm rebuild:electron && pnpm test:e2e` — all new tests must fail
- [x] **[Green]** Make e2e tests pass — `e2e/cc-roll-fill-date.spec.ts` _(depends on: Area 6 Red ✓)_
  - Small local helpers (`seedAaplCcOpen(page, dates)`, `rollCcViaApi(page, payload)`); reuse `selectDate`, `openWheelDetail`-style navigation and `leg-history-helpers`
  - `cc-roll.spec.ts`, `close-cc-early.spec.ts`, `backdated-leg-cost-basis.spec.ts`, `cost-basis-sequential-rolls.spec.ts` must pass unmodified
  - Run `pnpm test:e2e` — all tests must pass (then `pnpm rebuild:node` before returning to Vitest)
- [x] **[Refactor]** `/refactor` e2e tests _(depends on: Area 6 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Consider: if `aaplCcOpen` from `backdated-leg-cost-basis.spec.ts` is copied, extract it into a shared e2e helper instead

---

## Completion Checklist

- [x] All Red tasks complete (tests written and failing for right reason)
- [x] Core-engine areas have property tests, or a stated "no property" reason (Area 1: oracle + invariant; Area 2: guard + updated no-change)
- [x] All Green tasks complete (all tests passing)
- [x] All Refactor tasks complete (lint + typecheck clean)
- [x] E2E tests cover every AC (all eight OPT-32 scenarios)
- [x] `pmccShortCloseIssues` messages and tests unchanged (PMCC close-early regression)
- [x] `pnpm test && pnpm lint && pnpm typecheck` — all clean
- [ ] `/update-spec us-127` run once the story completes — skipped by coordinator instruction
