# Research: US-127 — Refuse a covered-call roll dated before the call it replaces

Story: Linear [OPT-32](https://linear.app/optionswheel/issue/OPT-32) (no comments). No mockup
exists under `mockups/`; the only UI change is an error on the existing Roll Covered Call sheet's
Fill Date field.

## What the code does today (verified against `main`)

| Piece       | File                                                                | Today                                                                                                                                                                                                                                                           |
| ----------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Engine      | `src/main/core/lifecycle.ts` `rollCc`                               | Checks phase (`requireCcOpenPhase`), new expiration on/after current (`must_be_on_or_after_current`), no change (`__roll__`/`no_change`), positive money. **No fill-date rule at all.** Takes `currentStrike` / `currentExpiration` as plain strings.           |
| Service     | `src/main/services/roll-cc-position.ts` `rollCcPosition`            | `today = localToday()` (computer's zone), `fillDate = payload.fillDate ?? today`. Passes `activeLeg.strike` / `activeLeg.expiration` to the engine. Throws `no_active_leg` when `activeLeg` is null. Does **not** call `openCoveredCallLeg`. Logs no rejection. |
| Payload     | `src/main/schemas.ts` `RollCcPayloadSchema = RollPayloadBaseSchema` | `fillDate: z.string().optional()` — any string, shared with `RollCspPayloadSchema`.                                                                                                                                                                             |
| Handler     | `src/main/ipc/positions.ts`                                         | `registerParsedPositionHandler(..., RollCcPayloadSchema, rollCcPosition)` — no `today` injected. The PMCC handlers already pass `{ today: easternToday() }`.                                                                                                    |
| Active leg  | `src/main/services/active-leg-sql.ts`                               | In `CC_OPEN`: the `CC_OPEN` or `ROLL_TO` leg with the greatest `fill_date`, ties broken by `created_at DESC`. A same-day roll therefore wins the tie by recording order — the inclusive floor needs no extra work.                                              |
| Open call   | `src/shared/covered-call-leg.ts` `openCoveredCallLeg` (US-126)      | Returns the active leg when it is a `CC_OPEN` or `ROLL_TO` **call**, else `null`. Used by `closeCoveredCallPosition` and `usePositionDetailSheets` (`closeCcCtx.ccOpenFillDate`), not by the roll.                                                              |
| Sheet       | `src/renderer/src/components/RollCcSheet.tsx`                       | `makeRollCcSchema(currentExpiration)`; `useForm` with default (submit) validation; `fill_date` unchecked. **Ignores mutation errors** — a server rejection shows nothing.                                                                                       |
| Form        | `RollCcForm.tsx`                                                    | Fill Date `Field` has no `error`; Confirm Roll disabled only for `No Change`.                                                                                                                                                                                   |
| Detail page | `PositionDetailPage.tsx`                                            | Mounts `RollCcSheet` with `activeLeg.strike/expiration/...`; no fill date, no today.                                                                                                                                                                            |

The PMCC side already has every rule this story needs:

- `pmccShortCloseIssues` (`src/main/core/pmcc-rules.ts`, US-119) returns, in order,
  `close_date_before_open` → `close_date_after_expiration` → `cannot_be_future`
  (`CLOSE_FILL_DATE_IN_FUTURE`, message `Fill date cannot be in the future` — the wheel engines'
  wording, no full stop). Inclusive at both bounds. Shared by `closePmccShortEarly` and the renderer
  `closePmccShortSchema` via `superRefine`.
- `pmccShortRollIssues` (US-104) has the before-open and after-expiration rules but **no future
  rule**, and different wording (`…before the short call open date`).

The story's three rules are exactly `pmccShortCloseIssues`' three rules with different wording.

## Architecture Decisions

### ADR: One fill-date window rule shared by the PMCC short close and the covered-call roll

- **Decision:** Extract the body of `pmccShortCloseIssues` into a neutral pure module
  `src/main/core/fill-date-window.ts`: `fillDateWindowIssues({ openLeg, fillDate, today }, wording)`
  returns the ordered issues `close_date_before_open` → `close_date_after_expiration` →
  `cannot_be_future`, each on `fillDate`. `wording` supplies the two date-naming messages. Two
  callers: `pmccShortCloseIssues` (unchanged messages, now a one-line delegation) and a new
  `ccRollFillDateIssues` with the story's wording. `CLOSE_FILL_DATE_IN_FUTURE` moves into the new
  module; `pmcc-rules.ts` imports it.
- **Why:** The directive and CLAUDE.md § 3 ask to reuse rather than re-spell. The three comparisons,
  their order and the inclusive bounds are identical; only the nouns differ. A copy would be the
  exact drift `pmcc-validation-pure-engine-mirrored-by-form-schema` exists to prevent. A neutral
  module avoids the wheel engine importing a PMCC-named rule, and avoids a cycle
  (`pmcc-rules` → `fill-date-window`, never the reverse).
- **Alternatives considered:** (a) Call `pmccShortCloseIssues` from `rollCc` and rewrite the
  messages — couples the wheel to PMCC wording and needs a message-rewriting shim. (b) Copy the
  three rules into a `ccRollFillDateIssues` — duplication. (c) Also route `pmccShortRollIssues`' two
  date rules through it — would add a future rule and change its messages, a behaviour change to
  US-104; left alone and noted as a follow-up.

### ADR: `rollCc` takes the open covered call, not its strike and expiration

- **Decision:** `RollCcInput` replaces `currentStrike` / `currentExpiration` with
  `openCall: OpenCoveredCallTerms | null` (`{ strike, expiration, fillDate }`) and adds `fillDate`
  and `referenceDate`. Rule order: phase → open call present → fill-date window
  (`ccRollFillDateIssues`, first issue thrown) → new expiration on/after current → no change →
  money. A `null` open call in `CC_OPEN` throws `__root__` / `no_open_covered_call` /
  `No open covered call on this position` (the existing `NO_OPEN_COVERED_CALL_MESSAGE`).
- **Why:** The story's note says to pass `openCoveredCallLeg(activeLeg)` and refuse when null. The
  null check must follow the phase check, or a `CSP_OPEN` position (active leg is a put) would lose
  its `invalid_phase` error — `roll-cc-position.test.ts` and US-17 rely on it. Mirrors
  `rollPmccShortCall`'s `openShort: S | null` and its fill-date-before-money order.
- **Alternatives considered:** Keep the strings and add `openFillDate` — leaves the "which call"
  question to the caller and can't express "no open call". Resolve null in the service — needs the
  service to re-check phase first, duplicating the engine's guard.

### ADR: The service judges "today" from an injected Eastern day

- **Decision:** `rollCcPosition(db, positionId, payload, { today })`; the handler passes
  `easternToday()` exactly as the PMCC handlers do. `today` defaults a blank fill date and is the
  engine's `referenceDate`. The engine compares ISO strings; it never reads a clock.
- **Why:** The future rule needs a "today"; US-128 decides every date-judging service takes
  `{ today }` from `etDateOf(getCurrentDate())`. Doing it here for this one service is the same
  shape US-128 will apply everywhere, and it lets tests pin today without fake timers.
- **Alternatives considered:** Keep `localToday()` — reads the computer's zone, contradicting the
  eastern-civil-dates ADR and the International Ready rule.

### ADR: The payload's fill date is an ISO day

- **Decision:** `RollCcPayloadSchema = RollPayloadBaseSchema.extend({ fillDate: IsoDateSchema.optional() })`.
- **Why:** The floor compares ISO strings; `"3/19/2027" < "2027-03-22"` is meaningless. The story
  asks for the check on the CC payload. `RollCspPayloadSchema` keeps the loose base: tightening it
  is the CSP-roll story's job (out of scope).
- **Alternatives considered:** Tighten `RollPayloadBaseSchema` — changes the CSP roll contract in a
  story that excludes it.

### ADR: The sheet runs the engine's rule live and shows server rejections

- **Decision:** `makeRollCcSchema` takes `{ currentExpiration, openCall, today }` and, in
  `superRefine`, reports the first `ccRollFillDateIssues` issue on `fill_date`, judging a blank fill
  date as `today` and skipping an incomplete one (`decidedDate`). `useForm` uses `mode: 'onChange'`
  so the message appears when the date is picked. Confirm Roll is disabled while `errors.fill_date`
  is set. A rejected mutation is routed with `applyIpcFieldErrors` (`fillDate` → `fill_date`, the
  other payload keys to their inputs, anything else to `root.save`), and the form renders
  `root.save` in an error `AlertBox`.
- **Why:** The story: "Put the rule where the form can run it too … The service stays the
  authority … The sheet validates as values change and disables Confirm Roll while the date is
  invalid." Same split as US-119/US-120 (`closePmccShortSchema`). Routing server errors closes a
  silent-failure gap: without it, a refusal the form did not predict (the renderer's and main's
  "today" disagreeing near midnight) shows nothing.
- **Alternatives considered:** Hand-rolled `validate()` like `CloseCcEarlySheet` — violates the RHF
  - Zod rule and re-spells messages. Validate only on submit — fails the "Confirm Roll is disabled"
    scenario.

### ADR: The renderer's today

- **Decision:** `RollCcSheet` takes `today?: string`, defaulting to `newYorkToday()` (the pattern
  `ClosePmccSheet` uses). If US-128 has landed, default to its `marketToday()` instead.
- **Why:** The wheel detail payload has no `valuationDate` (only `pmccTimeline` carries one), so the
  renderer supplies its own Eastern day; tests pass a literal.

## Sequencing with US-128 (OPT-33)

**Recommended: land US-127 after US-128.** Either order works; the plan is written against current
`main` and lists the deltas.

| Concern                | US-127 first                                                                                                                                                                                                                                                                                              | US-128 first                                                                                   |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `rollCcPosition` today | US-127 adds `{ today }` to this one service and its handler; the other wheel services keep `localToday()` until US-128.                                                                                                                                                                                   | Already `{ today }`; US-127 only threads it into `rollCc`. Area 3's handler change disappears. |
| Renderer today         | `newYorkToday()` default. US-128 swaps it for `marketToday()`.                                                                                                                                                                                                                                            | `marketToday()` default.                                                                       |
| Service tests          | Seed with `createPosition` / `assignCspPosition` / `openCoveredCallPosition`, which still call `localToday()` → pin `Date` with `vi.useFakeTimers({ toFake: ['Date'] })` + `vi.setSystemTime`, and **advance it between writes** (same-day legs tie-break on `created_at`). Inject `today` into the roll. | Inject `today` everywhere; still advance the clock between same-day writes for `created_at`.   |
| E2e                    | `WHEELBASE_FAKE_NOW` does not reach the wheel writers, so seed with real-clock offsets (`localDate(n)`) that preserve each scenario's gaps, dollar figures literal — as US-126's wheel tests do. US-128 rewrites them to literals.                                                                        | Story literals with the app pinned at `2027-04-19T16:00:00Z`. No throwaway relative dates.     |

The future-date rule compares against the same injected `today` in both orders, which is what
US-128 asks of US-127.

## Domain notes (options-expert view)

- A roll is a buy-to-close of the open call plus a sell-to-open of the next one. It cannot predate
  the sale it closes, and cannot follow that call's expiration (an expired call is recorded with
  Record Expiry, not bought back). Both bounds inclusive: same-day adjustments and expiration-day
  rolls are routine.
- The open call is the most recent `CC_OPEN` / `ROLL_TO` call. A second roll is judged against the
  call the first one opened.
- Positions already holding a backdated roll are not repaired (out of scope).

## Open Questions

None blocking. Two items for review, decided above:

1. Server-error routing on the roll sheet is a small addition the story implies ("the service stays
   the authority") but does not spell out. Included; drop area 5's routing bullets if unwanted.
2. Follow-up candidates, not in this story: the CSP roll's identical gap (story Out of Scope); and
   `pmccShortRollIssues` has no future-date rule — it could adopt `fillDateWindowIssues`, but that
   is a behaviour change to US-104.
