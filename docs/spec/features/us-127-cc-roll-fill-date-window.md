# US-127: Refuse a covered-call roll dated before the call it replaces

<!-- generated:from us-127 -->

## Summary

A covered-call roll has a **fill-date window**. It cannot be dated before the open call was sold,
after that call expired, or in the future. Both bounds are inclusive: a roll on the day the call was
sold, or on its expiration day, is recorded. The Roll Covered Call sheet runs the same rule as the
trader picks the date, disables Confirm Roll while the date is invalid, and shows any refusal from
the service on the field it names. Story: Linear OPT-32. Shipped to `main` on 2026-12-11.

Before this story a roll dated before the open call's fill date was recorded. The active leg is
chosen by fill date, so the replaced call stayed the open one, and call-away and Close Early
([US-126](./us-126-current-basis-recording-order.md)) then acted on a call the trader had already
rolled away from. The roll's snapshot also sorted before the call's own in history. This story closes
the follow-up US-126 listed under its known limits.

Nothing stored changes: no migration, no new table, no new channel. Positions that already hold a
backdated roll are not repaired.

## Acceptance criteria

The verbatim Gherkin lives in Linear OPT-32; the list below is a paraphrase from the plan, with the
values the tests use. Fixture: AAPL, 1 contract — $180 put at $3.50 assigned (basis $176.50), then
the $182.00 call sold on 2027-03-22 at $2.30, expiring 2027-04-16 (basis $174.20); today
2027-04-19.

1. **Refuse a roll dated before the call it replaces** — fill 2027-03-19 → `fillDate` /
   `close_date_before_open`, "Fill date cannot be before the call being rolled was sold
   (2027-03-22)"; no ROLL_FROM / ROLL_TO row, basis still $174.20.
2. **A roll on the day the call was sold is recorded** — fill 2027-03-22, buy 1.00, sell 2.80 →
   basis $172.40, open call $185.00.
3. **A second roll is judged against the call the first roll opened** — first roll on 2027-03-25,
   second dated 2027-03-24 → refused, naming 2027-03-25.
4. **The roll form shows the rule before it is sent** — Fill Date 2027-03-19 shows the message on
   the field; Confirm Roll is disabled; nothing is recorded.
5. **Two rolls on the same day are both recorded** — open call ends at $187.50.
6. **Refuse a roll dated after the call it replaces expired** — fill 2027-04-19 → `fillDate` /
   `close_date_after_expiration`, "Fill date cannot be after the call being rolled expired
   (2027-04-16)".
7. **A roll on the expiration day is recorded** — fill 2027-04-16, buy 0.40, sell 2.80 → basis
   $171.80.
8. **Close Early after a same-day roll acts on the new call** — the `CC_CLOSE` leg carries strike
   $185.00, expiration 2027-05-21.

Rules from the story's technical notes that have no scenario (future date, ISO-day payload, no open
call) are covered by unit tests only.

## What was built

### The rule

`fillDateWindowIssues` in `src/main/core/fill-date-window.ts` is one pure function for "a closing
fill must sit inside the life of the leg it closes". It returns the broken rules in a fixed order,
all on `fillDate`:

```
1. fill >= open leg's fill date      close_date_before_open
2. fill <= open leg's expiration     close_date_after_expiration
3. fill <= today                     cannot_be_future
```

ISO days compare as strings. A fill after the expiration is usually also in the future; the
expiration issue leads because it is the one the trader needs. The function takes a `wording`
argument for the two messages that name a date, which is the only thing that differs between
callers:

- `ccRollFillDateIssues` (same file) — covered-call roll wording.
- `pmccShortCloseIssues` (`src/main/core/pmcc-rules.ts`) — now a one-line delegation with its
  original wording, so the PMCC close-early messages are unchanged.

`CLOSE_FILL_DATE_IN_FUTURE` moved into the new module; `pmcc-rules.ts` imports it.

### Engine

`rollCc` (`src/main/core/lifecycle.ts`) takes the open covered call as
`openCall: OpenCoveredCallTerms | null` (strike, expiration, fill date) in place of the old current
strike and expiration strings, plus `fillDate` and `referenceDate`. Rule order, first failure
thrown:

```
phase is CC_OPEN → an open call exists → fill-date window → new expiration on/after current
→ something changes → money
```

The phase check leads the null check so a `CSP_OPEN` position (whose active leg is a put) keeps its
`invalid_phase` error ([US-17](./us-17-reject-roll-invalid-phase.md)).

### Service and handler

`rollCcPosition(db, positionId, payload, { today })` (`src/main/services/roll-cc-position.ts`)
resolves the open call with `openCoveredCallLeg(activeLeg)` (`src/shared/covered-call-leg.ts`), so
after a roll the `ROLL_TO` call is the one judged. A blank fill date is `today`, which is also the
engine's `referenceDate`. The `positions:roll-cc` handler passes the Eastern day of the injected
clock. `{ today }` is typed `ServiceToday` (`src/main/dates.ts`), the same seam
[US-128](./us-128-one-clock-for-today-and-dte.md) applies to every write service. A refusal is
logged at INFO as `cc_roll_rejected` with `{ positionId, field, code }`; a refused roll writes
nothing.

A same-day roll needs no extra work: the active leg in `CC_OPEN` is the latest `fill_date`, ties
broken by `created_at DESC`, so the `ROLL_TO` call recorded later wins the tie.

### Renderer

- `src/renderer/src/schemas/roll-cc.ts` holds the sheet's schema (`rollCcSchema`) and
  `RollCcFormValues`. `rollCcFillDateIssue` judges a fill date with `ccRollFillDateIssues`: blank
  is judged as today, an incomplete date is not judged yet. The schema's `superRefine` reports the
  first issue on `fill_date` with the engine's message.
- `RollCcSheet` validates on change and takes `ccOpenFillDate` and an optional `today`, which
  defaults to `marketToday()` (the app clock from US-128). It also judges the watched fill date on
  every render, so a sheet opened on an already-expired call shows the refusal and disables Confirm
  Roll before any input. A server refusal on `fill_date` takes precedence.
- A rejected mutation is routed with `applyIpcFieldErrors` (`src/renderer/src/lib/ipc-field-errors.ts`):
  payload keys map to their inputs, anything else becomes `root.save`. Before this story the sheet
  ignored mutation errors.
- `RollCcForm` shows the Fill Date error linked with `aria-describedby`, renders `root.save` in an
  error alert, and disables Confirm Roll while there is a Fill Date error.
- `PositionDetailPage` mounts the sheet from `openCoveredCallLeg(activeLeg)`, so a second roll is
  judged against the call the first roll opened.

### Not changed

- The CSP roll keeps its loose `fillDate` and has no floor. That is a separate story.
- `pmccShortRollIssues` ([US-104](./us-104-roll-pmcc-short-call.md)) still has no future-date rule.
  It could adopt `fillDateWindowIssues`, but that would change US-104's behaviour.

## Architecture decisions

- **One fill-date window rule, worded per caller.** The three comparisons, their order and the
  inclusive bounds are identical for the PMCC short close and the covered-call roll; only the nouns
  differ. A neutral module avoids the wheel engine importing a PMCC-named rule and avoids an import
  cycle. Rejected: calling `pmccShortCloseIssues` from `rollCc` and rewriting messages; copying the
  rules. See
  [pmcc-validation-pure-engine-mirrored-by-form-schema](../architecture/02-adrs/pmcc-validation-pure-engine-mirrored-by-form-schema.md)
  for the drift this prevents.
- **`rollCc` takes the open covered call, not its strike and expiration.** "No open call" becomes a
  value the engine rejects explicitly, mirroring `rollPmccShortCall`'s `openShort`. Rejected:
  resolving null in the service, which would duplicate the engine's phase guard.
- **The service judges "today" from an injected Eastern day.** The engine never reads a clock; tests
  pin today without fake timers. See
  [eastern-civil-dates](../architecture/02-adrs/eastern-civil-dates.md) and
  [dates and time](../domain/dates-and-time.md).
- **The payload's fill date is an ISO day.** The window compares ISO strings, so a loose string
  would make the comparison meaningless. Only the covered-call payload is tightened; the shared roll
  base schema is left alone because the CSP roll is out of scope.
- **The sheet runs the engine's rule live; the service stays the authority.** Same split as the
  PMCC close forms. Routing server errors closes a silent-failure gap for a refusal the form did not
  predict. Rejected: a hand-rolled `validate()` (breaks the React Hook Form + Zod rule) and
  validating only on submit (Confirm Roll would stay enabled).
- **Inclusive bounds are a domain choice.** A roll is a buy-to-close plus a sell-to-open. It cannot
  predate the sale it closes, and an expired call is recorded with Record Expiry, not bought back.
  Same-day adjustments and expiration-day rolls are routine. See
  [wheel lifecycle](../domain/wheel-lifecycle.md).
- **Property tests use an independent oracle** — plain ISO string comparison, not
  `fillDateWindowIssues` — for both the window and the `rollCc` guard.

## Contracts touched

- `positions:roll-cc` — request and success shapes unchanged except `fillDate`, which must now be
  `YYYY-MM-DD` when present. New errors →
  [contracts/ipc-handlers.md](../contracts/ipc-handlers.md):

  | field      | code                          | message                                                              |
  | ---------- | ----------------------------- | -------------------------------------------------------------------- |
  | `fillDate` | `invalid_format`              | `Must be a valid date (YYYY-MM-DD)`                                  |
  | `__root__` | `no_open_covered_call`        | `No open covered call on this position`                              |
  | `fillDate` | `close_date_before_open`      | `Fill date cannot be before the call being rolled was sold (<date>)` |
  | `fillDate` | `close_date_after_expiration` | `Fill date cannot be after the call being rolled expired (<date>)`   |
  | `fillDate` | `cannot_be_future`            | `Fill date cannot be in the future`                                  |

  Existing errors (`not_found`, `no_active_leg`, `invalid_phase`, `must_be_on_or_after_current`,
  `no_change`, `must_be_positive`, `no_snapshot`, `no_assign_leg`) are unchanged.

- `RollCcPayloadSchema` — now extends the roll base schema with an ISO-day `fillDate`;
  `RollCspPayloadSchema` is untouched → [contracts/zod-schemas.md](../contracts/zod-schemas.md)
- Schema: none.

Related: [US-14 roll covered call](./us-14-roll-cc.md),
[US-126](./us-126-current-basis-recording-order.md),
[US-128](./us-128-one-clock-for-today-and-dte.md).

## Source files

- `src/main/core/fill-date-window.ts` (new)
- `src/main/core/lifecycle.ts`
- `src/main/core/pmcc-rules.ts`
- `src/main/schemas.ts`
- `src/main/dates.ts`
- `src/main/services/roll-cc-position.ts`
- `src/main/ipc/positions.ts`
- `src/renderer/src/schemas/roll-cc.ts` (new)
- `src/renderer/src/components/RollCcSheet.tsx`
- `src/renderer/src/components/RollCcForm.tsx`
- `src/renderer/src/pages/PositionDetailPage.tsx`
- `src/main/services/test-fixtures/wheel-chain.ts` (`recordAaplWheelThroughCcOpen`, reused from
  US-126)
- `e2e/cc-roll-fill-date.spec.ts` (new; one test per OPT-32 scenario). It runs on the suite's pinned
  clock: the story's dates are kept as offsets from `E2E_TODAY`, in one fixture block at the top.
- `e2e/wheel-roll-helpers.ts` (new; `seedAaplCcOpen`, `rollCcViaApi`, `openWheelDetail`)
- `e2e/backdated-leg-cost-basis.spec.ts` (moved onto the shared helpers)

<!-- /generated -->

<!-- Hand-written notes below this line are preserved across regeneration. -->
