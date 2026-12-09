# Data Model: US-127 — Refuse a covered-call roll dated before the call it replaces

No migration and no new table. The story adds three validation rules to an existing write
(`positions:roll-cc`) and changes nothing that is stored.

## 1. Entities read

| Entity            | Source                                                 | Fields used                                              |
| ----------------- | ------------------------------------------------------ | -------------------------------------------------------- |
| Open covered call | `openCoveredCallLeg(getPosition(...).activeLeg)`       | `strike`, `expiration`, `fillDate` (the day it was sold) |
| Position          | `getPosition(...).position`                            | `phase` (must be `CC_OPEN`)                              |
| Today             | injected `{ today }` — `easternToday()` in the handler | ISO day                                                  |

The open covered call is the active leg when it is a `CC_OPEN` or `ROLL_TO` **call**. The active
leg in `CC_OPEN` is the latest `fill_date`, ties broken by `created_at DESC`
(`active-leg-sql.ts`), so after a same-day roll the `ROLL_TO` call is the open one.

## 2. Validation rules (engine order)

`rollCc` checks, first failure throws `ValidationError(field, code, message)`:

| #   | Rule                              | field                    | code                          | message                                                                            |
| --- | --------------------------------- | ------------------------ | ----------------------------- | ---------------------------------------------------------------------------------- |
| 1   | phase is `CC_OPEN`                | `__phase__`              | `invalid_phase`               | `No open covered call on this position` (unchanged)                                |
| 2   | an open covered call exists       | `__root__`               | `no_open_covered_call`        | `No open covered call on this position`                                            |
| 3   | `fillDate >= openCall.fillDate`   | `fillDate`               | `close_date_before_open`      | `Fill date cannot be before the call being rolled was sold (${openCall.fillDate})` |
| 4   | `fillDate <= openCall.expiration` | `fillDate`               | `close_date_after_expiration` | `Fill date cannot be after the call being rolled expired (${openCall.expiration})` |
| 5   | `fillDate <= today`               | `fillDate`               | `cannot_be_future`            | `Fill date cannot be in the future`                                                |
| 6   | new expiration on/after current   | `newExpiration`          | `must_be_on_or_after_current` | unchanged                                                                          |
| 7   | strike or expiration changes      | `__roll__`               | `no_change`                   | unchanged                                                                          |
| 8   | cost to close > 0                 | `costToClosePerContract` | `must_be_positive`            | unchanged                                                                          |
| 9   | new premium > 0                   | `newPremiumPerContract`  | `must_be_positive`            | unchanged                                                                          |

Rules 3–5 are `ccRollFillDateIssues`, built on the shared `fillDateWindowIssues`. Bounds are
inclusive: a roll on the day the call was sold, and on its expiration day, is accepted. A fill
after the expiration is usually also in the future; rule 4 leads because it is the one the trader
needs (same as `pmccShortCloseIssues`). ISO days compare as strings.

The service's existing guards are unchanged and run before the engine: `not_found`,
`no_active_leg` (activeLeg null — e.g. `HOLDING_SHARES`), and after it `no_snapshot`,
`no_assign_leg`.

Payload: `fillDate` must match `YYYY-MM-DD` when present (`IsoDateSchema`, message
`Must be a valid date (YYYY-MM-DD)`). A blank fill date is `today`.

## 3. State transitions

None change. Accepted roll: phase stays `CC_OPEN`; `ROLL_FROM` (BUY CALL, old strike/expiration)
and `ROLL_TO` (SELL CALL) under one `roll_chain_id`; one `CC_ROLL` snapshot,
`basis = prev − (newPremium − costToClose)`. Refused roll: nothing written.

## 4. Form rules (renderer)

`makeRollCcSchema({ currentExpiration, openCall, today })` keeps its existing field rules and adds
one `superRefine`: judge `fill_date` (blank → `today`; incomplete → skip via `decidedDate`) with
`ccRollFillDateIssues`, report the first issue on `fill_date` with the engine's message. The form
validates on change; Confirm Roll is disabled while `fill_date` has an error (and, as today, for
No Change).

## Type Design

Considered with the `typescript-advanced-types` checklist (illegal state unrepresentable / derive
don't copy / remove a cast).

| Type                    | File                                          | Construct                                                                                            | What it buys                                                                                                                                                 |
| ----------------------- | --------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `OpenLegDates`          | `src/main/core/fill-date-window.ts`           | plain `{ readonly fillDate: string; readonly expiration: string }`                                   | The window an open leg defines; satisfied structurally by `PmccShortCallTerms` and `LegRecord`, so neither caller converts.                                  |
| `FillDateWindowInput`   | same                                          | plain `{ openLeg: OpenLegDates; fillDate: string; today: string }`                                   | —                                                                                                                                                            |
| `FillDateWindowWording` | same                                          | plain `{ beforeOpen(openedOn: string): string; afterExpiration(expiration: string): string }`        | The only part that differs between callers.                                                                                                                  |
| `FillDateWindowCode`    | same                                          | union of literals `'close_date_before_open' \| 'close_date_after_expiration' \| 'cannot_be_future'`  | Tests and callers can't misspell a code.                                                                                                                     |
| `FillDateIssue`         | same                                          | `{ field: 'fillDate'; code: FillDateWindowCode; message: string }`                                   | Structurally assignable to `PmccIssue<'fillDate'>`, so `pmccShortCloseIssues` keeps its return type with no cast and no import from `pmcc-rules` (no cycle). |
| `OpenCoveredCallTerms`  | `src/main/core/lifecycle.ts`                  | `OpenLegDates & { readonly strike: string }`                                                         | What `rollCc` judges; `LegRecord` and `openCoveredCallLeg(...)`'s result satisfy it with no mapping.                                                         |
| `RollCcInput.openCall`  | same                                          | `OpenCoveredCallTerms \| null`                                                                       | "No open call" is a value the engine rejects explicitly, rather than an impossible empty string. Mirrors `RollPmccShortCallInput.openShort`.                 |
| `RollCcSchemaContext`   | `src/renderer/src/components/RollCcSheet.tsx` | `{ currentExpiration: string; openCall: OpenLegDates; today: string }`                               | Reuses the engine's `OpenLegDates`, so the form and engine judge the same shape.                                                                             |
| `RollCcPayloadSchema`   | `src/main/schemas.ts`                         | `RollPayloadBaseSchema.extend({ fillDate: IsoDateSchema.optional() })`; `RollCcPayload = z.infer<…>` | Derived, not copied; `RollCspPayloadSchema` untouched.                                                                                                       |

No brands or conditional types: ISO-day branding is explicitly out of scope in US-128.

## 5. Test literals (story fixture)

AAPL wheel, 1 contract (100 shares) — exactly US-126's `recordAaplWheelThroughCcOpen`
(`src/main/services/test-fixtures/wheel-chain.ts`), which service tests reuse:

| Step           | Values                                                                 | Basis   |
| -------------- | ---------------------------------------------------------------------- | ------- |
| CSP            | $180.00 put, premium $3.50, fill `2027-03-01`, expiration `2027-03-19` |         |
| Assignment     | `2027-03-19`                                                           | $176.50 |
| Covered call   | $182.00 · `2027-04-16`, premium $2.30, fill `2027-03-22`               | $174.20 |
| Today (pinned) | `2027-04-19` (app clock `2027-04-19T16:00:00Z`, noon Eastern)          |         |

| Scenario                             | Roll                                                                                                           | Expected                                                                                                                                                          |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| before sale                          | → $185.00 · `2027-05-21`, fill `2027-03-19` (prices 1.00 / 2.80)                                               | `fillDate` / `close_date_before_open` / `Fill date cannot be before the call being rolled was sold (2027-03-22)`; legs and snapshots unchanged; open call $182.00 |
| same day as sale                     | → $185.00 · `2027-05-21`, fill `2027-03-22`, buy 1.00, sell 2.80                                               | recorded; basis $172.40; open call $185.00                                                                                                                        |
| second roll judged against the first | first → $185.00 · `2027-05-21` on `2027-03-25` (1.00 / 2.80); then → $187.50 · `2027-06-18`, fill `2027-03-24` | `Fill date cannot be before the call being rolled was sold (2027-03-25)`                                                                                          |
| form                                 | Fill Date `2027-03-19`                                                                                         | field shows the before-sale message; Confirm Roll disabled                                                                                                        |
| two same-day rolls                   | → $185.00 · `2027-05-21` on `2027-03-22` (1.00 / 2.80); → $187.50 · `2027-06-18` on `2027-03-22` (2.90 / 3.40) | both recorded; open call $187.50                                                                                                                                  |
| after expiry                         | → $185.00 · `2027-05-21`, fill `2027-04-19`                                                                    | `fillDate` / `close_date_after_expiration` / `Fill date cannot be after the call being rolled expired (2027-04-16)`; open call $182.00                            |
| expiration day                       | → $185.00 · `2027-05-21`, fill `2027-04-16`, buy 0.40, sell 2.80                                               | recorded; basis $171.80; open call $185.00                                                                                                                        |
| close early after same-day roll      | same-day roll as above, then Close Early (price 1.50, blank fill)                                              | `CC_CLOSE` leg strike $185.00, expiration `2027-05-21`                                                                                                            |
| future (tech note, unit only)        | today `2027-04-01`, fill `2027-04-02`                                                                          | `cannot_be_future` / `Fill date cannot be in the future`                                                                                                          |
| null open call (unit only)           | phase `CC_OPEN`, `openCall: null`                                                                              | `__root__` / `no_open_covered_call`                                                                                                                               |

Basis checks: 174.20 − (2.80 − 1.00) = 172.40; 174.20 − (2.80 − 0.40) = 171.80.

Same-day writes tie on `fill_date` and break on `created_at`: tests that pin `Date` must advance it
between the covered-call sale and each roll.
