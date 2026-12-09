---
story: us-127
kind: feature
parent: null
topics: [wheel-lifecycle, dates-and-time, ipc-handlers, zod-schemas]
status: planned
---

# Implementation Plan: US-127 — Refuse a covered-call roll dated before the call it replaces

## Summary

`rollCc` gains a fill-date window: a covered-call roll may not be dated before the open call was
sold, after it expired, or in the future. The three rules come from one shared pure function,
`fillDateWindowIssues`, extracted from the PMCC short close's `pmccShortCloseIssues` and reused
with covered-call wording (`ccRollFillDateIssues`). The service judges the open call
(`openCoveredCallLeg`) and an injected Eastern `today`; the Roll Covered Call sheet runs the same
rule as the trader types and disables Confirm Roll while the date is invalid. Done means every
OPT-32 scenario passes as an e2e test on the AAPL fixture, the PMCC close-early rules read exactly
as before, and `/update-spec us-127` has recorded the rule.

## Supporting Documents

- **User Story & Acceptance Criteria:** Linear [OPT-32](https://linear.app/optionswheel/issue/OPT-32) (`US-127`). Linear is the source; there is no story file and no mockup.
- **Research & Design Decisions:** `plans/us-127/research.md` (includes the US-128 sequencing table)
- **Data Model & Rules:** `plans/us-127/data-model.md` (§ 2 rule table, § 5 every test literal)
- **API Contract:** `plans/us-127/contracts/positions-roll-cc.md`
- **Quickstart & Verification:** `plans/us-127/quickstart.md`

## Prerequisites

- US-126 (Done): `openCoveredCallLeg` in `src/shared/covered-call-leg.ts`, and the AAPL fixture
  `recordAaplWheelThroughCcOpen` in `src/main/services/test-fixtures/wheel-chain.ts`.
- US-119 (Done): `pmccShortCloseIssues` and `CLOSE_FILL_DATE_IN_FUTURE` in `pmcc-rules.ts`.
- `applyIpcFieldErrors` / `fieldTargetFrom` (`src/renderer/src/lib/ipc-field-errors.ts`),
  `decidedDate` (`src/renderer/src/schemas/common.ts`), `newYorkToday` (`src/renderer/src/lib/dates.ts`).
- No schema or migration work.

## Sequencing with US-128

**Recommended: land after US-128 (OPT-33).** The plan below is written against current `main`; if
US-128 lands first, apply these deltas (detail in research.md § Sequencing):

- Area 3: `rollCcPosition` already takes `{ today }` and the handler already passes
  `easternToday()` — keep only the threading into `rollCc` and the open-call lookup.
- Area 4: default `today` to US-128's `marketToday()`, not `newYorkToday()`.
- Area 3 tests: seed with injected `today` instead of fake timers (still advance the clock between
  same-day writes, since the active leg tie-breaks on `created_at`).
- Area 6: use the story's literal dates with the app pinned at `2027-04-19T16:00:00Z`.

If US-127 lands first, US-128 converts this story's e2e offsets to literals along with the other
47 files.

## Implementation Areas

### 1. Shared fill-date window rule

**Files to create or modify:**

- `src/main/core/fill-date-window.ts` — new pure module
- `src/main/core/fill-date-window.test.ts`, `src/main/core/fill-date-window.property.test.ts` — new
- `src/main/core/pmcc-rules.ts` — `pmccShortCloseIssues` delegates; `CLOSE_FILL_DATE_IN_FUTURE` moves out
- `src/main/core/pmcc-rules.test.ts`, `src/renderer/src/schemas/close-pmcc.test.ts` — import path of `CLOSE_FILL_DATE_IN_FUTURE` only

**Red — tests to write:**

- `fill-date-window.test.ts`, `ccRollFillDateIssues` on `openLeg { fillDate: '2027-03-22', expiration: '2027-04-16' }`, `today '2027-04-19'`:
  - fill `2027-03-21` → `[{ field: 'fillDate', code: 'close_date_before_open', message: 'Fill date cannot be before the call being rolled was sold (2027-03-22)' }]`
  - fill `2027-03-22` → `[]`; fill `2027-03-23` → `[]` (boundary at and after the floor)
  - fill `2027-04-15` → `[]`; `2027-04-16` → `[]`; `2027-04-17` → `[{ field: 'fillDate', code: 'close_date_after_expiration', message: 'Fill date cannot be after the call being rolled expired (2027-04-16)' }]` (boundary at the ceiling)
  - today `2027-04-01`: fill `2027-04-01` → `[]`; fill `2027-04-02` → `[{ field: 'fillDate', code: 'cannot_be_future', message: 'Fill date cannot be in the future' }]`
  - order: today `2027-04-01`, fill `2027-04-19` → first issue is `close_date_after_expiration`, second `cannot_be_future`
- `fillDateWindowIssues` with a stub wording (`beforeOpen: (d) => \`B ${d}\``, `afterExpiration: (d) => \`A ${d}\``) → the messages are the wording's, codes unchanged (proves the wording is the only seam).
- `fill-date-window.property.test.ts`:
  - **oracle:** for `orderedDays`-generated `openLeg`, `fillDate` and `today` from `isoDay`, `fillDateWindowIssues(...).length === 0` iff `openLeg.fillDate <= fillDate && fillDate <= openLeg.expiration && fillDate <= today` (string comparison as the independent formula).
  - **invariant:** every issue's `field` is `'fillDate'`, and when the fill is after the expiration the first issue's code is `close_date_after_expiration` whatever `today` is.
- Existing `pmccShortCloseIssues` example and property tests pass unchanged (regression guard: messages `Fill date cannot be before the short call was sold (…)` / `Fill date cannot be after the expiration (…)`).

**Green — implementation:**

- In `fill-date-window.ts`: `OpenLegDates`, `FillDateWindowInput`, `FillDateWindowWording`, `FillDateWindowCode`, `FillDateIssue` exactly as data-model.md § Type Design; `CLOSE_FILL_DATE_IN_FUTURE` (moved verbatim); `fillDateWindowIssues(input, wording)` returning the three issues in order via a filter over an ordered rule list (no if/return chain); `ccRollFillDateIssues(input)` = `fillDateWindowIssues(input, CC_ROLL_WORDING)` with the story's two messages.
- `pmcc-rules.ts`: `pmccShortCloseIssues({ openShort, fillDate, today })` returns `fillDateWindowIssues({ openLeg: openShort, fillDate, today }, PMCC_SHORT_CLOSE_WORDING)`; import `CLOSE_FILL_DATE_IN_FUTURE` from the new module (US-120's LEAPS close keeps using it).

**Refactor — cleanup to consider:**

- `PmccShortCloseInput` could become `Omit<FillDateWindowInput, 'openLeg'> & { openShort: … }` — only if it removes code, not just to rename.
- Check the module header comment lists both callers. Do not route `pmccShortRollIssues` through it (behaviour change; see research.md).

**Acceptance criteria covered:** the rule behind "Refuse a roll dated before the call it replaces", "Refuse a roll dated after the call it replaces expired", and both inclusive-bound scenarios.

### 2. `rollCc` judges the open call and the fill date

**Files to create or modify:**

- `src/main/core/lifecycle.ts` — `RollCcInput`, `OpenCoveredCallTerms`, `rollCc`
- `src/main/core/lifecycle.test.ts`, `src/main/core/lifecycle.property.test.ts`

**Red — tests to write:**

- `lifecycle.test.ts` `describe('rollCc')` — a `validRoll(overrides)` builder: `currentPhase 'CC_OPEN'`, `openCall { strike: '182.0000', expiration: '2027-04-16', fillDate: '2027-03-22' }`, `newStrike '185.0000'`, `newExpiration '2027-05-21'`, `fillDate '2027-03-22'`, `referenceDate '2027-04-19'`, money `'1.0000'` / `'2.8000'`.
  - fill `2027-03-19` → throws `ValidationError` with `{ field: 'fillDate', code: 'close_date_before_open', message: 'Fill date cannot be before the call being rolled was sold (2027-03-22)' }`
  - fill `2027-04-19` → `{ field: 'fillDate', code: 'close_date_after_expiration', message: 'Fill date cannot be after the call being rolled expired (2027-04-16)' }`
  - referenceDate `2027-04-01`, fill `2027-04-02` → `{ field: 'fillDate', code: 'cannot_be_future', message: 'Fill date cannot be in the future' }`
  - fill `2027-03-22` and fill `2027-04-16` → `{ phase: 'CC_OPEN' }`
  - `openCall: null` in `CC_OPEN` → `{ field: '__root__', code: 'no_open_covered_call', message: 'No open covered call on this position' }`
  - `currentPhase 'CSP_OPEN'` with `openCall: null` → still `__phase__` / `invalid_phase` (phase leads)
  - order: fill `2027-03-19` **and** cost to close `'0'` → the fill-date error, not `must_be_positive` (fill-date rules run before money, as `rollPmccShortCall`)
  - existing `rollCc` cases (`must_be_on_or_after_current`, `no_change`, money) rewritten onto the builder with their literals unchanged.
- `lifecycle.property.test.ts`:
  - update the existing **no-change guard** property to the `openCall` shape (fill date and reference date fixed inside the window).
  - **guard** property: with otherwise-valid inputs and `orderedDays(3)` giving `[openedOn, expiration, today]`, `rollCc` accepts iff `openedOn <= fillDate <= expiration && fillDate <= today` — oracle is the string comparison, not `fillDateWindowIssues`.

**Green — implementation:**

- `OpenCoveredCallTerms = OpenLegDates & { readonly strike: string }` and `RollCcInput { currentPhase; openCall: OpenCoveredCallTerms | null; fillDate; referenceDate; newStrike; newExpiration; costToClosePerContract; newPremiumPerContract }` in `lifecycle.ts`.
- `rollCc`: `requireCcOpenPhase` → `openCall === null` throws `ValidationError('__root__', 'no_open_covered_call', NO_OPEN_COVERED_CALL_MESSAGE)` → first `ccRollFillDateIssues({ openLeg: openCall, fillDate, today: referenceDate })` thrown via the existing `throwIssue` → the current expiration / no-change / money rules, now reading `openCall.strike` and `openCall.expiration`.

**Refactor — cleanup to consider:**

- Update `rollCc`'s doc comment with the rule order. Check `throwIssue` accepts `FillDateIssue` without a cast.

**Acceptance criteria covered:** "Refuse a roll dated before the call it replaces", "A roll on the day the call was sold is recorded" (engine half), "Refuse a roll dated after the call it replaces expired", "A roll on the expiration day is recorded" (engine half).

### 3. Payload, service and handler

**Files to create or modify:**

- `src/main/schemas.ts` — `RollCcPayloadSchema`
- `src/main/services/roll-cc-position.ts` — `{ today }`, `openCoveredCallLeg`, rejection log
- `src/main/ipc/positions.ts` — inject `easternToday()`
- `src/main/services/roll-cc-position.test.ts`, `src/main/ipc/positions.test.ts`, `src/main/schemas.test.ts` (or wherever roll payloads are tested)
- Existing callers of `rollCcPosition` in tests: `record-call-away-position.test.ts`, `close-covered-call-position.test.ts`, `cost-basis-chain.test.ts`, `snapshot-order-wheel.test.ts` — add `{ today }` equal to the Eastern day of the instant each already pins (every existing roll is already after its call's sale and on/before its expiration)

**Red — tests to write:**

- Schema: `RollCcPayloadSchema.safeParse({ …valid, fillDate: '3/19/2027' })` fails on `fillDate` with message `Must be a valid date (YYYY-MM-DD)`; `fillDate` omitted parses; `RollCspPayloadSchema` still accepts `'3/19/2027'` (unchanged contract).
- `roll-cc-position.test.ts`, new `describe('[US-127] fill-date window')` on `recordAaplWheelThroughCcOpen` (`cspOpen 2027-03-01 10:00`, `assign 2027-03-19 16:30`, `ccOpen 2027-03-22 10:00`), fake `Date`, `today '2027-04-19'`, system time advanced before each roll:
  - roll to $185 · 2027-05-21 filled `2027-03-19` → throws `fillDate` / `close_date_before_open` / `…was sold (2027-03-22)`; leg count and snapshot count equal their values before the call; `getPosition(...).activeLeg.strike === '182.0000'`
  - same-day roll `2027-03-22`, 1.00 / 2.80 → `costBasisSnapshot.basisPerShare === '172.4000'`; active leg strike `'185.0000'`, role `ROLL_TO`
  - first roll `2027-03-25`, then $187.50 · 2027-06-18 filled `2027-03-24` → `…was sold (2027-03-25)`
  - two rolls on `2027-03-22` (1.00 / 2.80, then 2.90 / 3.40) → both succeed; active leg strike `'187.5000'`
  - fill `2027-04-19` → `close_date_after_expiration` / `…expired (2027-04-16)`; active leg strike `'182.0000'`
  - expiration-day roll `2027-04-16`, 0.40 / 2.80 → basis `'171.8000'`; active leg strike `'185.0000'`
  - `today '2027-04-01'`, fill `2027-04-02` → `cannot_be_future`
  - blank fill date with `today '2027-04-19'` → refused `close_date_after_expiration` (blank is judged as today)
  - blank fill date with `today '2027-04-10'` → recorded with both legs' `fillDate === '2027-04-10'`
  - after a same-day roll, `closeCoveredCallPosition` closes the $185.00 · 2027-05-21 call (the CC_CLOSE leg's strike/expiration) — the service half of "Close Early after a same-day roll"
  - INFO log: a refused roll logs `cc_roll_rejected` with `{ positionId, field: 'fillDate', code: 'close_date_before_open' }` (spy on `logger.info`)
- Existing `roll-cc-position.test.ts` cases (`invalid_phase` for CSP_OPEN, `no_active_leg` for HOLDING_SHARES, `not_found`) keep their codes.
- `positions.test.ts`: `positions:roll-cc` calls `rollCcPosition` with `(db, id, parsedPayload, { today: '<pinned Eastern day>' })` under a pinned `getCurrentDate`.

**Green — implementation:**

- `RollCcPayloadSchema = RollPayloadBaseSchema.extend({ fillDate: IsoDateSchema.optional() })`; `RollCcPayload` stays `z.infer`.
- `rollCcPosition(db, positionId, payload, { today }: { today: string })`: `fillDate = payload.fillDate ?? today`; keep the `not_found` / `no_active_leg` guards; `openCall = openCoveredCallLeg(positionDetail.activeLeg)`; call `rollCc({ currentPhase, openCall, fillDate, referenceDate: today, newStrike, newExpiration, … })` inside `logPmccRollRejection(positionId, 'cc_roll_rejected', …)` (or equivalent); write legs with `openCall.strike` / `openCall.expiration` / `openCall.contracts`. DEBUG `roll_cc_position_inputs` gains `today` and `openCallFillDate`.
- Handler: `(db, id, payload) => rollCcPosition(db, id, payload, { today: easternToday() })`, same shape as the PMCC handlers.

**Refactor — cleanup to consider:**

- `logPmccRollRejection` now serves a wheel roll; rename to `logRollRejection` only if the rename is mechanical across its five callers — otherwise leave and note.
- Remove the `localToday` import from `roll-cc-position.ts` (orphaned by this change).

**Acceptance criteria covered:** all eight scenarios at the service level; "Two rolls on the same day are both recorded"; "Close Early after a same-day roll acts on the new call".

### 4. Roll Covered Call sheet runs the rule and shows refusals

**Files to create or modify:**

- `src/renderer/src/components/RollCcSheet.tsx` — schema context, `mode: 'onChange'`, server-error routing, new props
- `src/renderer/src/components/RollCcForm.tsx` — Fill Date error, `root.save` alert, Confirm Roll disabled state
- `src/renderer/src/components/RollCcSheet.test.tsx`, `RollCcForm.test.tsx`

**Red — tests to write** (props: `expiration '2027-04-16'`, `ccOpenFillDate '2027-03-22'`, `today '2027-04-19'`; query by role/label):

- picking Fill Date `2027-03-19` shows `Fill date cannot be before the call being rolled was sold (2027-03-22)` beside the Fill Date field **without submitting**, and `getByRole('button', { name: 'Confirm Roll' })` is disabled
- then picking `2027-03-22` clears the message and enables Confirm Roll (positive control)
- picking `2027-04-19` shows `Fill date cannot be after the call being rolled expired (2027-04-16)`
- with `today '2027-04-01'`, picking `2027-04-02` shows `Fill date cannot be in the future`
- blank Fill Date with `today '2027-04-19'` and every other field valid: submitting shows the after-expiry message and does not call `window.api.rollCc`
- blank Fill Date with `today '2027-04-10'`: submits with `fillDate` omitted (`undefined`)
- server refusal: `window.api.rollCc` resolves `{ ok: false, errors: [{ field: 'fillDate', code: 'cannot_be_future', message: 'Fill date cannot be in the future' }] }` → the message appears on the Fill Date field; `{ field: '__phase__', … message: 'No open covered call on this position' }` → that message appears in an alert
- existing schema tests (empty / earlier new expiration, zero cost, zero premium) still pass.

**Green — implementation:**

- `makeRollCcSchema({ currentExpiration, openCall, today }: RollCcSchemaContext)` keeps its field rules and adds `.superRefine`: `const judged = values.fill_date ? decidedDate(values.fill_date) : today`; if decided, the first `ccRollFillDateIssues({ openLeg: openCall, fillDate: judged, today })` issue is added on path `['fill_date']`.
- `RollCcSheetProps` gains `ccOpenFillDate: string` and `today?: string` (default `newYorkToday()`, as `ClosePmccSheet`); build the schema with `useMemo`; `useForm({ mode: 'onChange', resolver, … })`.
- `mutate(payload, { onError: (e) => applyIpcFieldErrors(e, setError, { target: fieldTargetFrom({ fillDate: 'fill_date', newExpiration: 'new_expiration', newStrike: 'new_strike', costToClosePerContract: 'cost_to_close', newPremiumPerContract: 'new_premium' }), saveMessage: 'Could not record the roll. Your entries are preserved. Try again.', showUnplacedMessages: true }) })`.
- `RollCcForm`: Fill Date `Field` gets `error={errors.fill_date?.message}` and the `DatePicker` `hasError`; render `errors.root?.save?.message` in `<AlertBox variant="error">`; Confirm Roll `disabled={rollType === 'No Change' || Boolean(errors.fill_date)}`. Tailwind / `wb-*` only.

**Refactor — cleanup to consider:**

- If `makeRollCcSchema` grows past the sheet's concerns, move it to `src/renderer/src/schemas/roll-cc.ts` beside `close-pmcc-short.ts` (the established home for engine-mirrored schemas).

**Acceptance criteria covered:** "The roll form shows the rule before it is sent".

### 5. Detail page passes the open call and today

**Files to create or modify:**

- `src/renderer/src/pages/PositionDetailPage.tsx`
- `src/renderer/src/pages/PositionDetailPage.test.tsx`

**Red — tests to write:**

- With a `CC_OPEN` detail whose active leg is a `ROLL_TO` call (strike 185, expiration `2027-05-21`, fill `2027-03-25`), opening Roll CC and picking Fill Date `2027-03-24` shows `…was sold (2027-03-25)` — proves the sheet judges the rolled-to call, not the original `CC_OPEN`.

**Green — implementation:**

- Resolve `openCoveredCallLeg(activeLeg)` once; mount `RollCcSheet` only when it is non-null, passing its `strike`, `expiration`, `contracts`, `premiumPerContract` and `ccOpenFillDate={openCall.fillDate}`. `today` uses the sheet's default.

**Refactor — cleanup to consider:**

- `usePositionDetailSheets` already derives `closeCcCtx` from `openCoveredCallLeg`; if a `rollCcCtx` alongside it removes duplication, move the derivation there.

**Acceptance criteria covered:** "A second roll is judged against the call the first roll opened" (UI half), "The roll form shows the rule before it is sent".

### 6. E2e Tests

**Files to create or modify:**

- `e2e/cc-roll-fill-date.spec.ts` — new, one `it` per scenario, named as OPT-32 names it
- AAPL seeding through `window.api.createPosition` / `assignPosition` / `openCoveredCall` (as `aaplCcOpen` in `e2e/backdated-leg-cost-basis.spec.ts`); rolls through `window.api.rollCc` except where the scenario is about the sheet

Dates: after US-128, the story literals with the app at `2027-04-19T16:00:00Z`. Before US-128,
`localDate(n)` offsets keeping each gap (sale −25, put −46/−28, assignment −28, call expiry +0 for
the expiration-day test or −3 for the after-expiry test) and the story's dollar figures; the
assertions use the computed date strings.

**Red — tests to write:**

- `Refuse a roll dated before the call it replaces` — `rollCc` with fill three days before the sale returns `{ ok: false, errors: [{ field: 'fillDate', code: 'close_date_before_open', message: 'Fill date cannot be before the call being rolled was sold (<sale>)' }] }`; the detail page's leg history has no ROLL_FROM / ROLL_TO row, the cost basis still reads $174.20, and the open call shown is $182.00.
- `A roll on the day the call was sold is recorded` — roll through the sheet on the sale day, 1.00 / 2.80 → success screen; detail reads basis $172.40 and the open call $185.00.
- `A second roll is judged against the call the first roll opened` — roll on sale+3; second roll filled sale+2 → envelope message names sale+3.
- `The roll form shows the rule before it is sent` — open the sheet, pick sale−3 in Fill Date → the field shows the before-sale message and Confirm Roll is disabled; no roll is recorded.
- `Two rolls on the same day are both recorded` — two rolls on the sale day → both succeed; open call $187.50.
- `Refuse a roll dated after the call it replaces expired` — call expiring before today, fill after it → `close_date_after_expiration` envelope with the expiry date; open call $182.00.
- `A roll on the expiration day is recorded` — fill on the expiration, 0.40 / 2.80 → basis $171.80; open call $185.00.
- `Close Early after a same-day roll acts on the new call` — same-day roll, then Close Early through the sheet → the closed leg row reads CALL $185.00 · <new expiration>.

**Green — implementation:**

- The spec and small local helpers (`seedAaplCcOpen(page, dates)`, `rollCcViaApi(page, payload)`); reuse `selectDate`, `openWheelDetail`-style navigation and `leg-history-helpers`.
- Run alongside `cc-roll.spec.ts`, `close-cc-early.spec.ts`, `backdated-leg-cost-basis.spec.ts`, `cost-basis-sequential-rolls.spec.ts`, which must pass unmodified.

**Refactor — cleanup to consider:**

- If `aaplCcOpen` from `backdated-leg-cost-basis.spec.ts` is copied, extract it into a shared e2e helper instead.

**Acceptance criteria covered:** all eight OPT-32 scenarios, one test each.

## AC Audit

| OPT-32 scenario                                                | e2e test (area 6) | Also covered by |
| -------------------------------------------------------------- | ----------------- | --------------- |
| Refuse a roll dated before the call it replaces                | same name         | areas 1–3       |
| A roll on the day the call was sold is recorded                | same name         | areas 1–3       |
| A second roll is judged against the call the first roll opened | same name         | areas 3, 5      |
| The roll form shows the rule before it is sent                 | same name         | area 4          |
| Two rolls on the same day are both recorded                    | same name         | area 3          |
| Refuse a roll dated after the call it replaces expired         | same name         | areas 1–3       |
| A roll on the expiration day is recorded                       | same name         | areas 1–3       |
| Close Early after a same-day roll acts on the new call         | same name         | area 3          |

Technical-note rules with no scenario (future date, ISO payload, null open call) are covered by
areas 1–4 unit tests only.
