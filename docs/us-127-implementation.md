# US-127 — Refuse a covered-call roll dated before the call it replaces

A covered-call roll now has a fill-date window. It cannot be dated before the open call was sold,
after that call expired, or in the future. Both bounds are inclusive, so a roll on the day the call
was sold or on its expiration day is recorded. The Roll Covered Call sheet runs the same rule as
the trader picks the date. It disables Confirm Roll while the date is invalid and shows any refusal
from the service on the field it names.

Story: Linear [OPT-32](https://linear.app/optionswheel/issue/OPT-32) · Plan: `plans/us-127/plan.md`
· Contract: `plans/us-127/contracts/positions-roll-cc.md` · Rules and literals:
`plans/us-127/data-model.md`

## Why

Before this story, a roll dated before the open call's fill date was recorded. The active leg is
chosen by fill date, so the replaced call stayed the open one. Call-away and Close Early (US-126)
then acted on a call the trader had already rolled away from. The roll's snapshot also sorted
before the call's own, so the basis left out the roll's credit.

## What changed

### One fill-date window rule, worded per caller

`src/main/core/fill-date-window.ts` (new, pure) holds the three rules US-119's PMCC short close
already had:

| #   | Rule                             | code                          | message (covered-call roll wording)                                  |
| --- | -------------------------------- | ----------------------------- | -------------------------------------------------------------------- |
| 1   | fill ≥ the open leg's fill date  | `close_date_before_open`      | `Fill date cannot be before the call being rolled was sold (<date>)` |
| 2   | fill ≤ the open leg's expiration | `close_date_after_expiration` | `Fill date cannot be after the call being rolled expired (<date>)`   |
| 3   | fill ≤ today                     | `cannot_be_future`            | `Fill date cannot be in the future`                                  |

`fillDateWindowIssues(input, wording)` filters an ordered rule list. A fill after the expiration is
usually in the future too, and the expiration issue leads because it is the one the trader needs.
`ccRollFillDateIssues` applies the roll's wording. `pmccShortCloseIssues` now delegates with its
original wording, so the PMCC close-early messages are unchanged. `CLOSE_FILL_DATE_IN_FUTURE` moved
into the new module.

### Engine

`rollCc` takes `openCall: OpenCoveredCallTerms | null` (strike, expiration, fill date), plus
`fillDate` and `referenceDate`, in place of `currentStrike` / `currentExpiration`. The rule order is
phase → open call present (`__root__` / `no_open_covered_call`) → fill-date window → new expiration
on or after current → changed → money.

### Payload, service and handler

- `RollCcPayloadSchema` extends the shared roll base with `fillDate: IsoDateSchema.optional()`.
  The CSP roll's payload is unchanged.
- `rollCcPosition(db, positionId, payload, { today }: ServiceToday)`. `ServiceToday` is a new type
  in `src/main/dates.ts`, the same seam US-128 introduces. A blank fill date is `today`. The
  service resolves the open call with `openCoveredCallLeg(activeLeg)` and logs a refusal at INFO
  as `cc_roll_rejected` with `{ positionId, field, code }`.
- The `positions:roll-cc` handler injects `easternToday()`, as the PMCC handlers do.

### Renderer

- `src/renderer/src/schemas/roll-cc.ts` (new) holds the sheet's schema and `RollCcFormValues`,
  derived with `z.input`. `rollCcFillDateIssue` judges a fill date with `ccRollFillDateIssues`
  (blank → today, incomplete → not judged yet); the schema's `superRefine` uses it.
- `RollCcSheet` takes `ccOpenFillDate` and `today?` (default `newYorkToday()`), validates on
  change, and routes a rejected roll's field errors with `applyIpcFieldErrors`. An error with no
  matching field becomes `root.save`.
- The sheet also judges the watched fill date on every render, so a sheet opened on an expired
  call shows the refusal and disables Confirm Roll before any input. A server refusal on
  `fill_date` takes precedence.
- `RollCcForm` shows that Fill Date error, links it with `aria-describedby`, renders `root.save` in
  an error alert, and disables Confirm Roll while there is a Fill Date error.
- `PositionDetailPage` mounts the sheet from `openCoveredCallLeg(activeLeg)`, so a second roll is
  judged against the `ROLL_TO` call the first roll opened.

```mermaid
sequenceDiagram
  participant T as Trader
  participant S as RollCcSheet (rollCcSchema)
  participant H as positions:roll-cc
  participant V as rollCcPosition
  participant E as rollCc
  participant R as ccRollFillDateIssues
  T->>S: picks Fill Date
  S->>R: judge(openCall, fill or today, today)
  R-->>S: first issue → Fill Date error, Confirm Roll disabled
  T->>S: Confirm Roll (date in window)
  S->>H: rollCc(payload)
  H->>V: payload, { today: easternToday() }
  V->>E: phase, openCoveredCallLeg(activeLeg), fillDate, today
  E->>R: window check
  alt refused
    E-->>V: ValidationError(fillDate, code)
    V-->>H: logs cc_roll_rejected, rethrows
    H-->>S: { ok: false, errors } → field error or alert
  else accepted
    V->>V: ROLL_FROM + ROLL_TO + CC_ROLL snapshot
    H-->>S: { ok: true, … } → success view
  end
```

## Files

| Layer    | File                                                                                                                                   |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Core     | `src/main/core/fill-date-window.ts` (new), `lifecycle.ts`, `pmcc-rules.ts`                                                             |
| Main     | `src/main/schemas.ts`, `src/main/dates.ts`, `src/main/services/roll-cc-position.ts`, `src/main/ipc/positions.ts`                       |
| Renderer | `src/renderer/src/schemas/roll-cc.ts` (new), `components/RollCcSheet.tsx`, `components/RollCcForm.tsx`, `pages/PositionDetailPage.tsx` |
| E2e      | `e2e/cc-roll-fill-date.spec.ts` (new), `e2e/wheel-roll-helpers.ts` (new), `e2e/backdated-leg-cost-basis.spec.ts`                       |

## Tests

- Example and property tests for the window (`fill-date-window*.test.ts`), with an independent
  string-comparison oracle. A `rollCc` guard property checks the same oracle through the engine.
- Service tests on the AAPL fixture (`recordAaplWheelThroughCcOpen`) for every scenario, the
  blank-date-as-today cases, Close Early after a same-day roll, and the rejection log.
- Sheet tests for the live message, the disabled Confirm Roll, the blank date and server refusals.
- One e2e test per OPT-32 scenario. Until US-128 pins the app clock for the wheel writers, the
  spec seeds on the real clock with offsets that keep the story's gaps (one fixture block at the
  top of the spec).

## Not changed

- The CSP roll keeps its loose `fillDate` and has no floor. That is a separate story.
- `pmccShortRollIssues` (US-104) still has no future-date rule. It could adopt
  `fillDateWindowIssues`, but that would change US-104's behaviour.
- Positions that already hold a backdated roll are not repaired.
