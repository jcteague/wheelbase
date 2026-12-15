# Wheel Lifecycle

<!-- generated:from us-4,us-5,us-6,us-7,us-8,us-9,us-10,us-11,us-12,us-12-refactor,us-13,us-14,us-15,us-17,us-101,us-104,us-105,us-115,us-119,us-120,us-111,us-118 -->

## Overview

A **wheel** is a position that progresses through a small set of phases as the
trader sells cash-secured puts (CSPs), accepts assignment into shares, sells
covered calls (CCs) against those shares, and eventually has the shares called
away or the option expire worthless. The phase set is fixed and every
transition between phases is owned by a pure function in
`src/main/core/lifecycle.ts`.

The lifecycle engine is the canonical source of truth for "what is legal next."
Services call it before writing legs and snapshots; if the engine throws a
`ValidationError`, no DB mutation happens. Rolls do **not** move the position
to a new phase — they keep the wheel in `CSP_OPEN` (or `CC_OPEN` for CC rolls)
and append a linked `ROLL_FROM` / `ROLL_TO` leg pair sharing a `roll_chain_id`.

There are three ways to reach the terminal `WHEEL_COMPLETE` phase:

- `expireCsp` — the CSP expired worthless before assignment (full premium kept).
- `recordCallAway` — the shares were exercised against the trader at the CC
  strike (final cycle P&L is the share appreciation `(ccStrike − basisPerShare)
× sharesHeld`).
- (`closeCsp` is _not_ one of them — early buy-to-close lands in the distinct
  terminal phases `CSP_CLOSED_PROFIT` / `CSP_CLOSED_LOSS`.)

A wheel that has reached `HOLDING_SHARES` runs an inner **CC sub-loop**:
`HOLDING_SHARES → CC_OPEN → HOLDING_SHARES`. The CC side of the loop is exited
in one of three ways: `closeCoveredCall` (early buy-to-close) and `expireCc`
(CC expired worthless) both return the position to `HOLDING_SHARES` and keep
the wheel alive, while `recordCallAway` ends the wheel at `WHEEL_COMPLETE`.
Within `CC_OPEN`, `rollCc` keeps the position in `CC_OPEN` and appends a
linked CALL roll pair (us-14) — the CC analogue of `rollCsp`.

The same `WheelPhase` enum also carries a second strategy: the **poor man's
covered call** (PMCC, us-101). A PMCC position is opened in one step by
`openPmcc` — a long LEAPS call plus a shorter-dated, higher-strike short call
recorded together — and lands in `PMCC_OPEN`. Its phases carry a `PMCC_`
prefix so wheel-only `phase IN (…)` filters exclude it by construction; the
one terminal PMCC phase, `PMCC_CLOSED`, was reserved by name and is added by
us-120 when it is first produced (see [Phases](#phases)). See
[us-101 — Open a PMCC position](../features/us-101-open-pmcc-position.md).

Within `PMCC_OPEN`, `rollPmccShortCall` (us-104) is the PMCC analogue of
`rollCc`: it validates replacing the open short call with a later or
different one, keeps the position in `PMCC_OPEN`, and the service appends a
linked CALL roll pair. "Is a short call open?" is answered by replaying the
legs, not by reading `phase` — and, since us-115, by design rather than as a
stopgap: there is no LEAPS-only phase.
See [us-104 — Roll a PMCC short call](../features/us-104-roll-pmcc-short-call.md).

`rollPmccLeaps` (us-105) is its long-side counterpart: it validates replacing
the open LEAPS — the replacement must keep covering the open short (expire
after it, strike below it), checks that are skipped when no short is open —
and also leaves the position in `PMCC_OPEN`. The service appends the inverted
linked pair (`ROLL_FROM` SELL / `ROLL_TO` BUY). See
[us-105 — Roll the PMCC LEAPS](../features/us-105-roll-pmcc-leaps.md).

`expirePmccShort` and `closePmccShortEarly` (us-119) are the PMCC short call's
two non-assignment endings, the PMCC analogues of `expireCc` and
`closeCoveredCall`. `expirePmccShort` records that the short expired
worthless; it is legal only once the Eastern valuation date is strictly after
the expiration. `closePmccShortEarly` records a buyback at any time from the
short's sale to its expiration. Each returns `PMCC_OPEN`, and the service writes
one terminal leg (`SHORT_CALL_EXPIRED` or `SHORT_CALL_CLOSE`) and one US-103
snapshot in one transaction. Unlike the wheel's CC sub-loop, the phase does not
move: the position stays `PMCC_OPEN` with only its LEAPS open, and reads
`LEAPS open · no short call`. See
[us-119 — Retire the PMCC short call](../features/us-119-retire-pmcc-short-call.md).

`sellPmccShort` (us-115) closes the PMCC short-call cycle: once the last short
has been retired (expired, closed or assigned) and only the LEAPS is open, it
validates selling the next short call against that LEAPS and returns
`PMCC_OPEN`. The service appends one `SHORT_CALL_OPEN` SELL leg, which starts
a new cycle. So the PMCC loop is `PMCC_OPEN` (LEAPS + short) → short retired
(`expirePmccShort` / `closePmccShortEarly`, us-119) → `PMCC_OPEN` (LEAPS only) → `sellPmccShort` → `PMCC_OPEN` (LEAPS + short),
with the phase constant throughout and coverage read from the open legs. See
[us-115 — Sell a subsequent PMCC short call](../features/us-115-sell-subsequent-pmcc-short-call.md).

`closePmccLeaps` (us-120) ends the PMCC: from the LEAPS-only state it validates
selling the LEAPS and returns the terminal phase `PMCC_CLOSED`. The service
writes one `LEAPS_CLOSE` SELL leg, closes the `positions` row (`status =
'CLOSED'`, `closed_date`) and appends a terminal snapshot carrying `final_pnl`,
in one transaction — the PMCC analogue of US-4's `closeCsp` and US-10's
`recordCallAway`. It is refused while a short call is open (selling the LEAPS
would leave the short naked). See
[us-120 — Close a PMCC by selling the LEAPS](../features/us-120-close-pmcc-position.md).

`assignPmccShort` (us-111) records that the open short call was assigned. It is the third ending
of a PMCC short and the only one that can also end the position. The trader settles the delivery
one of three ways, and `PMCC_ASSIGNMENT_SETTLEMENT` names each outcome:

- **exercise** the LEAPS: returns `PMCC_CLOSED`, closing on the assignment date;
- **sell and cover**: sell the LEAPS and buy shares to deliver; returns `PMCC_CLOSED`, closing on
  the settlement date;
- **cover and keep**: buy shares to deliver and keep the LEAPS; returns `PMCC_OPEN` with no short,
  like US-119's endings.

The service writes a `SHORT_CALL_ASSIGNED` leg, the settlement's own legs, and a snapshot. For a
closing settlement it also closes the `positions` row and makes the snapshot terminal, with
`final_pnl`. All of this happens in one transaction. See
[us-111 — Record a PMCC short call assignment](../features/us-111-pmcc-short-call-assignment.md).

<!-- /generated -->

<!-- generated:from us-4,us-5,us-6,us-7,us-8,us-9,us-10,us-11,us-12,us-12-refactor,us-13,us-14,us-15,us-17,us-101,us-104,us-105,us-115,us-119,us-120,us-111,us-118 -->

## Phases

The complete `WheelPhase` Zod enum lives in `src/main/core/types.ts`. The table
below lists every value and the broader `position.status` (`ACTIVE` /
`CLOSED`) it implies.

| Phase               | Meaning                                                                                                                     | Status   |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------- | -------- |
| `CSP_OPEN`          | A cash-secured put has been sold and is open. The wheel is collecting premium and waiting on expiration.                    | `ACTIVE` |
| `HOLDING_SHARES`    | The CSP was assigned; the trader now holds `contracts × 100` shares at the assignment strike.                               | `ACTIVE` |
| `CC_OPEN`           | A covered call has been sold against the held shares.                                                                       | `ACTIVE` |
| `CSP_EXPIRED`       | Reserved phase value (referenced for completeness, not the live terminal — `expireCsp` lands directly at `WHEEL_COMPLETE`). | `CLOSED` |
| `CSP_CLOSED_PROFIT` | Terminal — the CSP was bought to close at a net profit.                                                                     | `CLOSED` |
| `CSP_CLOSED_LOSS`   | Terminal — the CSP was bought to close at a net loss (breakeven counts as loss).                                            | `CLOSED` |
| `CC_EXPIRED`        | Reserved phase value (referenced for completeness, not the live terminal — `expireCc` returns to `HOLDING_SHARES`).         | `CLOSED` |
| `CC_CLOSED_PROFIT`  | Reserved phase value (referenced for completeness, not produced by any current transition).                                 | `CLOSED` |
| `CC_CLOSED_LOSS`    | Reserved phase value (referenced for completeness, not produced by any current transition).                                 | `CLOSED` |
| `WHEEL_COMPLETE`    | Terminal — the CSP expired worthless, or shares were called away.                                                           | `CLOSED` |
| `PMCC_OPEN`         | PMCC strategy (us-101) — a long LEAPS call is open, with or without a short call (us-115). The only PMCC phase in the enum. | `ACTIVE` |

Terminal phases set `status = 'CLOSED'` and stamp `closed_date`; non-terminal
phases leave `status = 'ACTIVE'` and `closed_date = NULL`. The lifecycle
engine itself never writes — it returns the next `phase` and lets the service
update the row. Reserved values are present in the enum because the
phase-rejection test matrix (us-17) parameterises against the full set; live
transitions only produce the phases marked above as terminal exits.

**PMCC phases (us-101).** Only the phase a shipped transition produces enters
the enum, so `Record<WheelPhase, …>` maps (`PHASE_LABEL`, `PHASE_COLOR`, …)
stay honest. `PMCC_OPEN`'s `PHASE_LABEL` is `'LEAPS + short call open'` and
its `PHASE_COLOR` is distinct from every wheel phase. US-101 reserved one
further phase by name, `PMCC_CLOSED`; **us-120 adds it** as the one terminal
PMCC phase (`PHASE_LABEL` `'PMCC Closed'`, `PHASE_LABEL_SHORT` `'Closed'`,
`PHASE_TOKEN` `'text-muted'`). `PmccPhase = Extract<WheelPhase, 'PMCC_OPEN' |
'PMCC_CLOSED'>`, with `PmccOpenPhase` (what every PMCC write guard accepts;
`requirePmccOpenPhase` asserts it) and `PmccClosedPhase`. A closed PMCC has
`status = 'CLOSED'` and `closed_date`; how it closed is read from its terminal
leg's role (`LEAPS_CLOSE`) and its terminal snapshot's `trigger_event`
(`PMCC_LEAPS_CLOSED`), not from a second closed phase. **us-111's** two closing
settlements (exercise, sell and cover) reuse `PMCC_CLOSED`. Their terminal legs are
`LEAPS_EXERCISED` or `LEAPS_CLOSE` beside `SHORT_CALL_ASSIGNED`, and their trigger is
`PMCC_ASSIGNMENT_CLOSED`. `WHEEL_COMPLETE` is not overloaded.

**No LEAPS-only phase (us-115).** The earlier reservation of `PMCC_LEAPS_ONLY`
(short call gone, LEAPS still held) is dropped. `PMCC_OPEN` is the only open
PMCC phase, and "LEAPS open · no short call" / "LEAPS + short call open" are
labels derived from `pmccOpenLegs.short` by the renderer's `pmccCoverageLabel`,
which adds `· N of M covered` when the short covers fewer contracts than the
LEAPS. The detail header's `PhaseBadge` shows that label for `PMCC_OPEN`
(other phases keep `PHASE_LABEL`), which fixes a LEAPS-only page that used to
read `LEAPS + short call open`; `PHASE_LABEL.PMCC_OPEN` stays for the list.
Why: the code already answers "is a short open?" by replaying legs (US-104 –
US-108), US-107 had rejected a LEAPS-only phase, and adding one would force a
migration of every PMCC row, a phase write in US-104/105/119 and new entries
in every `Record<WheelPhase, …>` map for a fact the legs already carry.
US-115, US-119 and US-120 share this convention. US-119, the first production
path into the LEAPS-only state, confirms it: retiring the short writes no
phase, so `PMCC_LEAPS_ONLY` is not reserved for it either. The `PMCC_` prefix — rather than overloading `CC_OPEN` or
adding a separate `PmccPhase` enum — is recorded in
[pmcc-phase-and-leg-role-names](../architecture/02-adrs/pmcc-phase-and-leg-role-names.md).

A short-call roll (us-104) does not change the phase: `PMCC_OPEN` stays
`PMCC_OPEN` and the `positions` row (including `updated_at`) is untouched. A
`PMCC_OPEN` row can hold a LEAPS with no open short (after a short is
retired), so the open legs are derived from the leg history — see
[`rollPmccShortCall`](#rollpmccshortcall--pmcc_open--pmcc_open-us-104).
A LEAPS roll (us-105), a subsequent short sale (us-115) and retiring the short
by expiration or buyback (us-119) likewise leave the phase and the `positions`
row alone. Only two PMCC transitions write the `positions` row, setting `phase = 'PMCC_CLOSED'`,
`status = 'CLOSED'` and `closed_date`:

- selling the LEAPS (us-120), closed on the fill date;
- a closing assignment settlement (us-111), closed on the assignment date for an exercise and on
  the settlement date for sell and cover.

A cover-and-keep assignment leaves the row alone.

<!-- /generated -->

<!-- generated:from us-4,us-5,us-6,us-7,us-8,us-9,us-10,us-11,us-12,us-12-refactor,us-13,us-14,us-101,us-104,us-105,us-115,us-119,us-120,us-111,us-118,us-127,us-128 -->

## Transitions

The diagram below summarises the legal moves. Each arrow corresponds to one
pure function in `src/main/core/lifecycle.ts`.

```
(new wheel) --openWheel--> CSP_OPEN
                            |
                            |--closeCsp--> CSP_CLOSED_PROFIT | CSP_CLOSED_LOSS
                            |--expireCsp--> WHEEL_COMPLETE
                            |--rollCsp--> CSP_OPEN  (linked ROLL_FROM/ROLL_TO; phase unchanged)
                            |--recordAssignment--> HOLDING_SHARES
                                                    |
                                                    |--openCoveredCall--> CC_OPEN
                                                                           |
                                                                           |--closeCoveredCall--> HOLDING_SHARES
                                                                           |--expireCc--> HOLDING_SHARES
                                                                           |--rollCc--> CC_OPEN  (linked ROLL_FROM/ROLL_TO; phase unchanged)
                                                                           |--recordCallAway--> WHEEL_COMPLETE

(new PMCC) --openPmcc--> PMCC_OPEN   (us-101)
                            |
                            |--rollPmccShortCall--> PMCC_OPEN  (us-104; linked ROLL_FROM/ROLL_TO CALL pair; phase unchanged)
                            |--rollPmccLeaps------> PMCC_OPEN  (us-105; inverted ROLL_FROM SELL / ROLL_TO BUY CALL pair; phase unchanged)
                            |--sellPmccShort------> PMCC_OPEN  (us-115; LEAPS only → one SHORT_CALL_OPEN SELL; phase unchanged)
                            |--expirePmccShort----> PMCC_OPEN  (us-119; LEAPS + short → LEAPS only; one SHORT_CALL_EXPIRED EXPIRE; phase unchanged)
                            |--closePmccShortEarly> PMCC_OPEN  (us-119; LEAPS + short → LEAPS only; one SHORT_CALL_CLOSE BUY; phase unchanged)
```

`HOLDING_SHARES → CC_OPEN → HOLDING_SHARES` is the **CC sub-loop**: the wheel
sells covered call after covered call against the same shares until the shares
are eventually called away. `closeCoveredCall` and `expireCc` keep the wheel
alive (return to `HOLDING_SHARES` with `status='ACTIVE'`); `recordCallAway` is
the terminal exit from the sub-loop. `rollCc` is the in-place CC analogue of
`rollCsp` — phase stays `CC_OPEN` and a linked CALL roll pair is appended.

### `openWheel` — creates `CSP_OPEN`

Creates a brand-new wheel. Validates strike, premium, and that the fill date
is not in the future. On success the service inserts the position row plus the
opening `CSP_OPEN` leg and the initial cost-basis snapshot.

### `closeCsp` — `CSP_OPEN → CSP_CLOSED_PROFIT | CSP_CLOSED_LOSS` (us-4)

Buys the CSP back early.

```typescript
interface CloseCspInput {
  currentPhase: WheelPhase
  closePricePerContract: string
  openPremiumPerContract: string
  closeFillDate: string
  openFillDate: string
  expiration: string
}

interface CloseCspResult {
  phase: 'CSP_CLOSED_PROFIT' | 'CSP_CLOSED_LOSS'
}
```

Validations:

- `currentPhase === 'CSP_OPEN'` else `__phase__` / `invalid_phase`
- `closeFillDate >= openFillDate` else `fillDate` / `close_date_before_open`
- `closeFillDate <= expiration` else `fillDate` / `close_date_after_expiration`
- `closePricePerContract > 0` else `closePricePerContract` / `must_be_positive`

Decision rule: `netPnl = (openPremium − closePrice) × contracts × 100`;
`netPnl.gt(0) ? 'CSP_CLOSED_PROFIT' : 'CSP_CLOSED_LOSS'` — exact breakeven is
classified as a loss. A fill date equal to `expiration` is valid.

The engine receives `openFillDate` and `expiration` as inputs; the service
looks them up from the open leg and passes them in. This is the architectural
contract that keeps the engine DB-free.

### `expireCsp` — `CSP_OPEN → WHEEL_COMPLETE` (us-5)

Records that the CSP expired worthless on or after the expiration date.

```typescript
interface ExpireCspInput {
  currentPhase: WheelPhase
  expirationDate: string // YYYY-MM-DD
  referenceDate: string // YYYY-MM-DD (today or override)
}

interface ExpireCspResult {
  phase: 'WHEEL_COMPLETE'
}
```

Validations:

- `currentPhase === 'CSP_OPEN'` else `__phase__` / `invalid_phase`
- `referenceDate >= expirationDate` else `expiration` / `too_early`

Same-day recording is valid (`referenceDate === expirationDate` passes — US
equity options stop trading Friday). The transition skips any intermediate
`CSP_EXPIRED` state and goes directly to `WHEEL_COMPLETE`. The accompanying
`EXPIRE` leg uses `action='EXPIRE'`, `premium_per_contract='0.0000'`,
`fill_price=NULL`, and `fill_date` set to the option's `expiration` (not "today").

### `recordAssignment` — `CSP_OPEN → HOLDING_SHARES` (us-6)

The broker assigned the put; the trader now holds shares.

```typescript
interface RecordAssignmentInput {
  currentPhase: WheelPhase
  assignmentDate: string // YYYY-MM-DD
  openFillDate: string // YYYY-MM-DD
}

interface RecordAssignmentResult {
  phase: 'HOLDING_SHARES'
}
```

Validations:

- `currentPhase === 'CSP_OPEN'` else `__phase__` / `invalid_phase`
- `assignmentDate >= openFillDate` else `assignmentDate` / `date_before_open`

Notable behaviours:

- **Future dates are NOT rejected.** The "this date is in the future — are
  you sure?" warning is client-side only and non-blocking. Some brokers post
  assignments over the weekend onto a future business day.
- The boundary case `assignmentDate === openFillDate` is valid.
- `position.status` stays `ACTIVE` and `closed_date` stays `NULL` — assignment
  is a phase change, not a close. Only `phase` and `updated_at` move.
- The `ASSIGN` leg is an event marker (like `EXPIRE`); `getPosition.activeLeg`
  returns `null` for `HOLDING_SHARES` positions because the CSP option no
  longer exists as an open contract.

### `openCoveredCall` — `HOLDING_SHARES → CC_OPEN` (us-7)

Sells a call against the held shares.

```typescript
interface OpenCoveredCallInput {
  currentPhase: WheelPhase
  strike: string
  contracts: number
  positionContracts: number // contracts on the ASSIGN leg — caps CC contracts
  premiumPerContract: string
  fillDate: string
  assignmentDate: string // from the ASSIGN leg's fill_date
  referenceDate: string // today
  expiration: string
}

interface OpenCoveredCallResult {
  phase: 'CC_OPEN'
}
```

Validations (engine throws `ValidationError`):

- `currentPhase === 'HOLDING_SHARES'` else `__phase__` / `invalid_phase`
  (message also covers "A covered call is already open on this position" when
  the caller hits `CC_OPEN`, and "This position is closed" for terminal phases)
- `strike > 0` else `strike` / `must_be_positive`
- `premiumPerContract > 0` else `premiumPerContract` / `must_be_positive`
- `contracts <= positionContracts` else `contracts` / `exceeds_shares`
  (message: "Contracts cannot exceed shares held (`{n}`)")
- `fillDate >= assignmentDate` else `fillDate` / `before_assignment`
- `fillDate <= referenceDate` else `fillDate` / `cannot_be_future`

Partial coverage is allowed: `contracts < positionContracts` is accepted with
a UI notice ("`X` of `Y` contracts covered — `Z` shares uncovered"). The
`requirePositiveStrike` / `requirePositivePremium` private helpers are shared
with `openWheel` so the two opening transitions stay in lockstep.

### `closeCoveredCall` — `CC_OPEN → HOLDING_SHARES` (us-8)

Buys the CC back early. The wheel stays alive — phase returns to
`HOLDING_SHARES` and the trader can sell another covered call.

```typescript
interface CloseCoveredCallInput {
  currentPhase: WheelPhase
  closePricePerContract: string
  openFillDate: string // CC_OPEN leg fillDate
  fillDate: string // payload (or today)
  expiration: string // CC_OPEN leg expiration
}

interface CloseCoveredCallResult {
  phase: 'HOLDING_SHARES'
}
```

Validations:

- `currentPhase === 'CC_OPEN'` else `__phase__` / `invalid_phase`
  ("No open covered call on this position")
- `closePricePerContract > 0` else `closePricePerContract` / `must_be_positive`
  ("Close price must be greater than zero")
- `fillDate >= openFillDate` else `fillDate` / `close_date_before_open`
  ("Fill date cannot be before the CC open date")
- `fillDate <= expiration` else `fillDate` / `close_date_after_expiration`
  ("Fill date cannot be after the CC expiration date — use Record Expiry
  instead")

Notable behaviours:

- **`status` stays `ACTIVE` and `closed_date` stays `NULL`.** This is a leg
  closing, not a position closing — the wheel keeps going.
- **No new `cost_basis_snapshots` row is written.** The CC_OPEN snapshot
  already reflected the CC premium reduction; closing the CC does not reverse
  that. Service-layer behaviour: insert the `CC_CLOSE` leg, update
  `position.phase` to `HOLDING_SHARES`, leave snapshots alone.
- The `CC_CLOSE` leg copies strike, expiration, and contracts from the active
  CC_OPEN leg (partial close is not supported in this batch);
  `premium_per_contract = fill_price = closePricePerContract`.
- The `requirePositiveClosePrice(closePricePerContract: string)` private
  helper (us-8 refactor) is now shared with `closeCsp`. Previously each
  function inlined `new Decimal(...).lte(0)` with inconsistent messages
  ("Close price must be positive" vs "Close price must be greater than zero");
  the normalised message is "Close price must be greater than zero".
- The us-10 refactor extracted two additional shared helpers from this
  function — `requireCcOpenPhase()` and `requireFillDateOnOrAfterOpen()` —
  plus the `NO_OPEN_COVERED_CALL_MESSAGE` constant, all now reused by
  `recordCallAway`, `expireCc`, and `rollCc`.

CC leg P&L is computed by the cost-basis engine's `calculateCcClose`
(`(openPremium − closePrice) × contracts × 100`, 4 dp, `ROUND_HALF_UP`) and
returned on the IPC envelope as `ccLegPnl` — derivable from leg history, so
it is not persisted.

### `expireCc` — `CC_OPEN → HOLDING_SHARES` (us-9)

Records that the covered call expired worthless on or after the expiration
date. The wheel stays alive — phase returns to `HOLDING_SHARES`.

```typescript
interface ExpireCcInput {
  currentPhase: WheelPhase
  expirationDate: string // YYYY-MM-DD
  referenceDate: string // YYYY-MM-DD (today or override)
}

interface ExpireCcResult {
  phase: 'HOLDING_SHARES'
}
```

Validations:

- `currentPhase === 'CC_OPEN'` else `__phase__` / `invalid_phase`
  ("No open covered call on this position")
- `referenceDate >= expirationDate` else `expiration` / `too_early`
  ("Cannot record expiration before the expiration date (`{expirationDate}`)" —
  the literal date is interpolated, so the engine receives `expirationDate`
  as a string rather than a comparison value)

Notable behaviours:

- The boundary `referenceDate === expirationDate` is valid (matches
  `expireCsp`).
- **`status` stays `ACTIVE` and `closed_date` stays `NULL`.** CC expiry is a
  leg event, not a position close — distinct from `expireCsp` which lands at
  the terminal `WHEEL_COMPLETE`.
- **No new `cost_basis_snapshots` row is written.** The CC premium was
  captured at CC-open (us-7); expiration is not a financial event.
- The `EXPIRE` leg uses `action='EXPIRE'`, `instrument_type='CALL'`,
  `legRole='CC_EXPIRED'` (us-11), `premium_per_contract='0.0000'`,
  `fill_price=NULL`, and `fill_date` set to the CC's `expiration` (the
  recorded date defaults to expiration, not "today"). Strike, expiration, and
  contracts are copied from the active CC_OPEN leg.
- The renderer surfaces "Record Expiration →" only when
  `phase === 'CC_OPEN' && computeDte(activeLeg.expiration) <= 0`. This is a
  UX guard; the engine remains the authoritative check.

### `recordCallAway` — `CC_OPEN → WHEEL_COMPLETE` (us-10)

The covered call was exercised against the trader; shares are delivered at the
CC strike. This is the terminal exit from the CC sub-loop.

```typescript
interface RecordCallAwayInput {
  currentPhase: WheelPhase
  contracts: number
  fillDate: string // CC_OPEN leg expiration (derived by service)
  ccOpenFillDate: string // CC_OPEN leg fill_date
}

interface RecordCallAwayResult {
  phase: 'WHEEL_COMPLETE'
}
```

Validations:

- `currentPhase === 'CC_OPEN'` else `__phase__` / `invalid_phase`
  ("No open covered call on this position")
- `contracts <= 1` else `contracts` / `multi_contract_unsupported`
  ("Multi-contract call-away is not yet supported")
- `fillDate >= ccOpenFillDate` else `fillDate` / `close_date_before_open`
  ("Fill date cannot be before the CC open date")

Notable behaviours:

- **Fill date and fill price are derived, never user-entered.** The service
  uses `fillDate = ccOpenLeg.expiration` and `fillPrice = ccOpenLeg.strike`.
  The renderer renders the fill-date field read-only with the hint "Derived
  from your CC — the day shares are delivered to the buyer."
- The new leg is written as `legRole='CALLED_AWAY'` (us-11; was emitted as
  `CC_CLOSE` in the original us-10 implementation), `action='EXERCISE'` (new
  enum value added in us-10), `instrument_type='CALL'`,
  `premium_per_contract='0.0000'`. Strike, expiration, and contracts are
  copied from the active CC_OPEN leg.
- A **final cost-basis snapshot** is written, carrying the prior
  `basisPerShare` and `totalPremiumCollected` plus the newly-computed
  `final_pnl`. Snapshots are append-only — the existing CC_OPEN snapshot is
  left intact.
- `position.phase = 'WHEEL_COMPLETE'`, `position.status = 'CLOSED'`,
  `position.closed_date = fillDate` (the CC expiration date).
- Final cycle P&L formula (in `calculateCallAway`): `finalPnl = (ccStrike −
basisPerShare) × sharesHeld`. `basisPerShare` is the **effective** cost
  basis — already reduced by all premiums collected — so `totalPremiumCollected`
  is **not** re-added. `annualizedReturn = (finalPnl / capitalDeployed) × (365
/ cycleDays) × 100`, returning `'0.0000'` when `cycleDays <= 0` to avoid
  divide-by-zero. `cycleDays` is calendar days from `position.openedDate` to
  `fillDate`.
- The IPC response carries `finalPnl`, `cycleDays`, `annualizedReturn`, and
  `basisPerShare` for the success-state hero ("WHEEL COMPLETE" card).

### `rollCsp` — `CSP_OPEN → CSP_OPEN` (us-12, us-13 _planned_)

Closes the current CSP and opens a new one in one atomic operation. **Phase
does not change.** The us-12 baseline supported same-strike "roll out" (later
expiration only); us-13 _(planned, not yet implemented — see note below)_
extends this to allow strike-only or strike-plus-expiration rolls.

```typescript
interface RollCspInput {
  currentPhase: WheelPhase
  currentStrike: string // us-13 (planned)
  newStrike: string // us-13 (planned)
  currentExpiration: string
  newExpiration: string
  costToClosePerContract: string
  newPremiumPerContract: string
}

interface RollCspResult {
  phase: 'CSP_OPEN'
}
```

**As implemented (us-12)** the engine validates:

- `currentPhase === 'CSP_OPEN'` else `__phase__` / `invalid_phase`
  ("Position is not in CSP_OPEN phase")
- `newExpiration > currentExpiration` else `newExpiration` /
  `must_be_after_current`
- `costToClosePerContract > 0` else `costToClosePerContract` / `must_be_positive`
- `newPremiumPerContract > 0` else `newPremiumPerContract` / `must_be_positive`

**Planned us-13 changes (not yet implemented):** the strict `>` check on
`newExpiration` is replaced by a two-part rule so same-expiration strike-only
rolls become valid:

- Reject only when `newStrike === currentStrike AND newExpiration ===
currentExpiration` → `__root__` / `no_change` / "Roll must change the
  expiration, strike, or both"
- Reject when `newExpiration < currentExpiration` → `newExpiration` /
  `must_not_be_earlier` / "New expiration must be after the current expiration"
- Add `requirePositiveDecimal(newStrike, ...)` for positive-strike validation.

The us-12 error `must_be_after_current` is superseded by the us-13 split into
`no_change` (root) and `must_not_be_earlier` (newExpiration). The IPC payload
schema (`RollCspPayloadSchema`) is unchanged by us-13 — `newStrike` was
already declared optional in us-12.

The roll is persisted as a **linked leg pair** with a shared `roll_chain_id`
(reusing the column already on the `legs` table):

- `ROLL_FROM` — `action='BUY'`, `instrument_type='PUT'`, strike and expiration
  copied from the current open leg, `premium_per_contract=costToClosePerContract`.
- `ROLL_TO` — `action='SELL'`, `instrument_type='PUT'`,
  `strike=newStrike ?? currentStrike`, `expiration=newExpiration`,
  `premium_per_contract=newPremiumPerContract`.

Both legs are written in a single `db.transaction()` along with a new
cost-basis snapshot. The `positions` row is **not** updated — phase stays
`CSP_OPEN`, and the new effective "open leg" is the `ROLL_TO`. Because of
this, every "active leg" SQL query (in both `get-position.ts` and
`list-positions.ts`) must resolve `CSP_OPEN → CSP_OPEN | ROLL_TO` (and
`CC_OPEN → CC_OPEN | ROLL_TO`), ordered by `fill_date DESC, created_at DESC`,
to find the most recent open leg after one or more rolls. This resolution is
centralised in `src/main/services/active-leg-sql.ts` (us-12-refactor).

> **us-13 status: planned, not yet implemented.** The us-13 plan dir contains
> only `plan.md`, `research.md`, `data-model.md`, `contracts/`, and
> `quickstart.md` — no `tasks.md` and no `refactor-phase-results.md`. The
> relaxed validation rules and 5-way roll-type label (`Roll Out`, `Roll Down
& Out`, `Roll Up & Out`, `Roll Down`, `Roll Up`) are design intent only.

### `rollCc` — `CC_OPEN → CC_OPEN` (us-14, us-127)

Closes the current covered call and opens a new one in one atomic operation.
**Phase does not change.** The CC analogue of `rollCsp` — same architecture,
same linked-pair persistence, but for CALL legs and with relaxed expiration
rules so "Roll Up" / "Roll Down" (same-expiration strike-only) is valid.

`RollCcInput` (`src/main/core/lifecycle.ts`) carries the phase, the open
covered call, the roll's `fillDate`, a `referenceDate`, the new strike and
expiration, and the two prices. Since us-127 the open call is one value,
`openCall: OpenCoveredCallTerms | null` (its strike, expiration and the fill
date it was sold on), replacing the separate `currentStrike` /
`currentExpiration` strings. `null` means the position has no open covered
call, which the engine rejects explicitly — the same shape as
`rollPmccShortCall`'s `openShort`. `referenceDate` is the Eastern today the
service was handed; the engine never reads a clock. The result is
`{ phase: 'CC_OPEN' }`.

Validations (in order; the first failure throws):

1. **Phase.** `currentPhase === 'CC_OPEN'` else `__phase__` / `invalid_phase`
   ("No open covered call on this position") — via shared `requireCcOpenPhase`.
2. **Open call present.** `openCall !== null` else `__root__` /
   `no_open_covered_call` ("No open covered call on this position"). It
   follows the phase check so a `CSP_OPEN` position, whose active leg is a
   put, still reports `invalid_phase`.
3. **Fill-date window** (us-127) — the first issue from `ccRollFillDateIssues`,
   always on `fillDate`, in this order:
   - `fillDate >= openCall.fillDate` else `close_date_before_open` ("Fill
     date cannot be before the call being rolled was sold (`<date>`)").
   - `fillDate <= openCall.expiration` else `close_date_after_expiration`
     ("Fill date cannot be after the call being rolled expired (`<date>`)").
   - `fillDate <= referenceDate` else `cannot_be_future` ("Fill date cannot be
     in the future").
4. **New expiration.** `newExpiration >= openCall.expiration` else
   `newExpiration` / `must_be_on_or_after_current` ("New expiration must be on
   or after the current expiration"). Same-expiration rolls are accepted; this
   is the key divergence from `rollCsp`'s strict `>` rule.
5. **No change.** `newStrike === openCall.strike AND newExpiration ===
openCall.expiration` → `__roll__` / `no_change` ("Roll must change at least
   one of strike or expiration"). Defence-in-depth alongside the renderer's
   disabled-confirm guard.
6. **Money.** `costToClosePerContract > 0` else `costToClosePerContract` /
   `must_be_positive` ("Cost to close must be greater than zero"), then
   `newPremiumPerContract > 0` else `newPremiumPerContract` /
   `must_be_positive` ("New premium must be greater than zero").

**The fill-date window** ([us-127](../features/us-127-cc-roll-fill-date-window.md)).
A roll buys back the open call, so it cannot be dated before that call was
sold, after it expired (an expired call is recorded with `expireCc`, not bought back), or in
the future. Both bounds are inclusive: a roll on the day the call was sold and
a roll on its expiration day are recorded.

- **One shared rule.** `fillDateWindowIssues(input, wording)` in
  `src/main/core/fill-date-window.ts` returns every broken rule in the order
  above; `ccRollFillDateIssues` applies the covered-call wording. The PMCC
  short close (`pmccShortCloseIssues`, us-119) delegates to the same function
  with its own wording, so its messages are unchanged. The expiration issue
  leads the future issue because a fill after the expiration is usually in
  the future too, and the expiration is what the trader needs to see.
- **Why.** The active leg is chosen by fill date. A roll dated before the open
  call's sale left the replaced call as the open one, so call-away and Close
  Early acted on a call already rolled away from, and the roll's snapshot
  sorted before the call's own.
- **Which call.** The service (`roll-cc-position.ts`) resolves the open call
  with `openCoveredCallLeg(activeLeg)` (`src/shared/covered-call-leg.ts`). The
  active leg in `CC_OPEN` is the latest `fill_date`, ties broken by recording
  order, so a second roll — including one on the same day — is judged against
  the `ROLL_TO` call the first roll opened.
- **Today.** `rollCcPosition` takes `{ today }` (`ServiceToday`); the handler
  passes `easternToday()`. A blank fill date becomes `today` and is then
  judged by the window like any other date. See
  [dates and time](./dates-and-time.md).
- **Payload.** `RollCcPayloadSchema` requires `fillDate`, when present, to be
  an ISO day (`IsoDateSchema`), because the window compares ISO strings.
  `RollCspPayloadSchema` keeps the loose base; the CSP roll has no window.
- **The form runs the same rule.** `src/renderer/src/schemas/roll-cc.ts`
  judges the fill date with `ccRollFillDateIssues` (`rollCcFillDateIssue`:
  blank is today, an incomplete date is not judged yet). `RollCcSheet`
  validates on change, disables Confirm Roll while the Fill Date has an
  error, and routes a refusal from the service to the field it names with
  `applyIpcFieldErrors`. The service stays the authority.
- **Logging.** The service logs a refusal at INFO as `cc_roll_rejected`.

The roll is persisted as a **linked leg pair** with a shared `roll_chain_id`,
identical structure to `rollCsp` but with `instrument_type='CALL'`:

- `ROLL_FROM` — `action='BUY'`, `instrument_type='CALL'`, strike and
  expiration copied from the current open CC leg,
  `premium_per_contract=costToClosePerContract`.
- `ROLL_TO` — `action='SELL'`, `instrument_type='CALL'`,
  `strike=newStrike ?? openCall.strike`, `expiration=newExpiration`,
  `premium_per_contract=newPremiumPerContract`.

Both legs plus a new cost-basis snapshot are committed inside a single
`db.transaction()`. The `positions` row is **not** updated — phase stays
`CC_OPEN`. Cost-basis math reuses `calculateRollBasis()` unchanged from
`rollCsp`: `net = newPremium − costToClose`; `basisPerShare = prevBasisPerShare
− net`; `totalPremiumCollected = prevTotalPremiumCollected + (net × contracts ×
100)`.

A renderer-only "below cost basis" warning fires when `newStrike <
basisPerShare`, computed inside `RollCcForm`. It is **non-blocking** — the
confirm button stays enabled. Experienced traders may intentionally sell a CC
below basis in defensive scenarios; the warning is a UX nudge, not a rule.
Active-leg resolution for CC rolls follows the same pattern as CSP rolls:
`CC_OPEN → CC_OPEN | ROLL_TO` via `src/main/services/active-leg-sql.ts`.

### `openPmcc` — creates `PMCC_OPEN` (us-101)

Validates a poor man's covered call entry — a long LEAPS call plus a
shorter-dated, higher-strike short call on the same underlying, opened for a
net debit — and returns `{ phase: 'PMCC_OPEN' }`. Input is `OpenPmccInput`
(`ticker`, a `long` and a `short` leg of type `OpenPmccLegInput`, and
`referenceDate` = local today); see `src/main/core/lifecycle.ts`. There is no
`currentPhase` input: like `openWheel`, it creates a position rather than
moving one.

On failure it throws `ValidationError(field, code, message)` with **dotted
field paths** (`long.fillPrice`, `short.expiration`, …) plus the pair-level
`__pair__` slot. Field paths are typed by the template-literal `PmccField`
(`'ticker' | '__pair__' | '<long|short>.<leg field>'`), so a misspelled path
is a typecheck failure. `handleIpcCall` joins Zod issue paths with `.` so Zod
and engine errors share one addressing scheme, which maps 1:1 onto React Hook
Form's nested `setError('long.fillPrice')`.

Rules run in a fixed order and the **first failure throws**; per-leg rules
check `long` then `short`. ISO dates compare as strings.

| #   | Rule (fails when…)                                   | Field                      | Code                        | Message                                                   |
| --- | ---------------------------------------------------- | -------------------------- | --------------------------- | --------------------------------------------------------- |
| 1   | ticker is not 1–5 uppercase letters                  | `ticker`                   | `invalid_format`            | Ticker must be 1–5 uppercase letters                      |
| 2   | `leg.underlying ≠ ticker`                            | `<side>.underlying`        | `underlying_mismatch`       | Both calls must have the same underlying.                 |
| 3   | `leg.instrumentType ≠ CALL`                          | `<side>.instrumentType`    | `not_a_call`                | PMCC entry requires two call options.                     |
| 4   | `leg.deliverableShares ≠ 100`                        | `<side>.deliverableShares` | `nonstandard_deliverable`   | This entry supports standard 100-share contracts only.    |
| 5   | `leg.contracts` not a positive whole number          | `<side>.contracts`         | `must_be_positive_integer`  | Contracts must be a positive whole number.                |
| 6   | `long.contracts ≠ short.contracts`                   | `short.contracts`          | `quantity_mismatch`         | Opening quantities must match for this PMCC entry.        |
| 7   | `leg.strike ≤ 0`                                     | `<side>.strike`            | `must_be_positive`          | Strike must be positive                                   |
| 8   | `leg.fillPrice ≤ 0`                                  | `<side>.fillPrice`         | `must_be_positive`          | Actual fill price must be greater than zero.              |
| 9   | `leg.fees < 0`                                       | `<side>.fees`              | `must_be_non_negative`      | Fees cannot be negative.                                  |
| 10  | `leg.fillDate > referenceDate`                       | `<side>.fillDate`          | `cannot_be_future`          | Fill date cannot be in the future.                        |
| 11  | `long.fillDate > short.fillDate`                     | `short.fillDate`           | `long_after_short`          | LEAPS must be acquired no later than the short-call fill. |
| 12  | `leg.expiration < referenceDate` (expired)           | `<side>.expiration`        | `expired_contract`          | Use an unexpired contract for opening a current position. |
| 13  | `leg.expiration ≤ leg.fillDate`                      | `<side>.expiration`        | `expiration_not_after_fill` | Expiration must be after the fill date.                   |
| 14  | `short.expiration ≥ long.expiration`                 | `short.expiration`         | `short_not_before_long`     | Short call must expire before the LEAPS call.             |
| 15  | `short.strike ≤ long.strike`                         | `short.strike`             | `strike_not_above_long`     | Short-call strike must be above the LEAPS strike.         |
| 16  | `long.fillPrice − short.fillPrice ≤ 0` (before fees) | `__pair__`                 | `not_net_debit`             | This PMCC entry requires a net debit before fees.         |

Notable behaviours:

- **Unexpired runs before expiration-after-fill** (rules 12 → 13), in both the
  engine and the form schema: an already-expired contract entered with
  today's fill date also fails rule 13, and the expired-contract message is
  the one the trader needs.
- **Net debit is judged before fees** (rule 16); fees never turn a credit
  into a debit.
- **Boundary-only rules.** Rules 2–4 and 6 have no form field — the form
  always sends `underlying = ticker`, `'CALL'`, `100` and one shared
  `contracts` — so they are reached only by programmatic IPC callers.
  Missing fill prices are rejected earlier, by the IPC Zod schema (`Enter the
actual LEAPS fill price.` / `Enter the actual short-call fill price.`).
- **Mirrored by the form schema.** The renderer's `pmccEntrySchema` enforces
  the same field rules with the same messages and the cross-leg rules via
  `superRefine`, its paths pinned to `PmccField`; the engine remains the
  authoritative check at the main-process boundary. See
  [pmcc-validation-pure-engine-mirrored-by-form-schema](../architecture/02-adrs/pmcc-validation-pure-engine-mirrored-by-form-schema.md).

On success the service (`createPmccPosition`) writes the position, both legs
and the opening `PMCC_OPEN` cost-basis snapshot in one transaction — see
[Cost Basis](cost-basis.md). This is journal entry, not order placement: no
broker module is involved.

**PMCC state transitions.**

| From           | Event                                                                          | To                      | Owner            |
| -------------- | ------------------------------------------------------------------------------ | ----------------------- | ---------------- |
| (new position) | `openPmcc` via `positions:create-pmcc`                                         | `PMCC_OPEN`             | US-101 (shipped) |
| `PMCC_OPEN`    | `rollPmccShortCall` via `positions:roll-pmcc-short`                            | `PMCC_OPEN` (unchanged) | US-104 (shipped) |
| `PMCC_OPEN`    | `rollPmccLeaps` via `positions:roll-pmcc-leaps`                                | `PMCC_OPEN` (unchanged) | US-105 (shipped) |
| `PMCC_OPEN`    | `sellPmccShort` via `positions:sell-pmcc-short`                                | `PMCC_OPEN` (unchanged) | US-115 (shipped) |
| `PMCC_OPEN`    | `expirePmccShort` via `positions:expire-pmcc-short`                            | `PMCC_OPEN` (unchanged) | US-119 (shipped) |
| `PMCC_OPEN`    | `closePmccShortEarly` via `positions:close-pmcc-short`                         | `PMCC_OPEN` (unchanged) | US-119 (shipped) |
| `PMCC_OPEN`    | `closePmccLeaps` via `positions:close-pmcc`                                    | `PMCC_CLOSED`           | US-120 (shipped) |
| `PMCC_OPEN`    | `assignPmccShort` (exercise, sell and cover) via `positions:assign-pmcc-short` | `PMCC_CLOSED`           | US-111 (shipped) |
| `PMCC_OPEN`    | `assignPmccShort` (cover and keep) via `positions:assign-pmcc-short`           | `PMCC_OPEN` (unchanged) | US-111 (shipped) |

**Wheel-only consumers see a `PMCC_OPEN` position as:** no active leg (the
phase-aware active-leg subquery resolves only wheel phases), not selected by
alert evaluation (`phase IN ('CSP_OPEN','CC_OPEN')`) or assignment detection
(`phase = 'CSP_OPEN'`), badge-only actions on the detail page (no wheel
action buttons), and skipped by the calendar (its wheel fields are `null`).
None of those consumers was changed — tests prove the existing filters
already exclude PMCC. See
[us-101 — Open a PMCC position](../features/us-101-open-pmcc-position.md).

### `rollPmccShortCall` — `PMCC_OPEN → PMCC_OPEN` (us-104)

Validates closing a PMCC's open short call and selling a replacement in one
atomic operation. **Phase does not change.** A new pure function rather than a
`strategy` flag on `rollCc` — the phase, a nullable open short, and the LEAPS
coverage rule all differ (US-14's replicate-not-generalize precedent). Input
is `RollPmccShortCallInput<S>` (current phase, `openShort: S | null`,
`leapsExpiration`, the roll's `fillDate`, optional `newStrike` — omitted means
"same strike" — `newExpiration`, and the two per-contract money values as
4-dp strings). The result is `RollPmccShortCallAccepted<S>` (renamed by us-105
so it no longer clashes with the IPC result type) —
`{ phase: 'PMCC_OPEN', openShort, newStrike }`:
it hands back the caller's own short (narrowed to non-null) and the resolved
strike so the service needs no re-check or fallback.

Rules run in a fixed order and the **first failure throws**
`ValidationError(field, code, message)`:

| #   | Rule (fails when…)                                 | Field                    | Code                          | Message                                                                         |
| --- | -------------------------------------------------- | ------------------------ | ----------------------------- | ------------------------------------------------------------------------------- |
| 1   | `currentPhase ≠ PMCC_OPEN`                         | `__phase__`              | `invalid_phase`               | Position is not in PMCC_OPEN phase                                              |
| 2   | `openShort` is `null`                              | `__root__`               | `no_open_short_call`          | This PMCC has no open short call to roll.                                       |
| 3   | `fillDate < openShort.fillDate`                    | `fillDate`               | `close_date_before_open`      | Fill date cannot be before the short call open date                             |
| 4   | `costToClosePerContract ≤ 0`                       | `costToClosePerContract` | `must_be_positive`            | Cost to close must be greater than zero                                         |
| 5   | `newPremiumPerContract ≤ 0`                        | `newPremiumPerContract`  | `must_be_positive`            | Replacement premium must be greater than zero                                   |
| 6   | `newStrike ≤ 0`                                    | `newStrike`              | `must_be_positive`            | Strike must be positive                                                         |
| 7   | `newExpiration ≥ leapsExpiration`                  | `newExpiration`          | `short_not_before_long`       | Short call must expire before the LEAPS call.                                   |
| 8   | `newExpiration < openShort.expiration`             | `newExpiration`          | `must_be_on_or_after_current` | Replacement expiration must be on or after the current expiration (MMM d, yyyy) |
| 9   | `newExpiration ≤ fillDate`                         | `newExpiration`          | `expiration_not_after_fill`   | Expiration must be after the fill date.                                         |
| 10  | same strike (`Decimal.eq`) **and** same expiration | `__roll__`               | `no_change`                   | Roll must change the strike, the expiration, or both                            |

Notable behaviours:

- **Order rationale.** Structural guards first, then field-level money guards
  (so a `$0.00` cost to close is reported beside its field even when dates
  are also wrong), then the safety-critical LEAPS-coverage invariant before
  the softer date and no-change rules. Rule 3 is the exception — a fill-date
  issue is thrown before the money rules.
- **One home for the date rules.** Rules 3 and 7–10 are produced by the pure
  `pmccShortRollIssues` in `src/main/core/pmcc-rules.ts`, which the
  renderer's roll form schema also consumes via `superRefine` (first issue per
  path). `undefined` inputs mean "not decided yet" and skip the rule.
  `PmccShortRollField` is derived from the engine input's keys plus
  `__roll__`, so form paths and engine `ValidationError.field` cannot diverge
  — the same pattern as us-101's `pmccCrossLegIssues`.
- **Shared coverage comparator.** Rule 7 uses `shortExpiresBeforeLeaps` and
  the `SHORT_NOT_BEFORE_LONG` constant, extracted (short-side half of US-102)
  from `pmccCrossLegIssues` so `openPmcc` rule 14 and the roll share one
  message. Rule 9 uses `EXPIRATION_NOT_AFTER_FILL`, shared with `openPmcc`
  rule 13.
- **Why rules 3 and 9 exist** (review fixes): a roll filled before the open
  short would sort ahead of it in the open-short replay, leaving the closed
  short reading as open and letting a second roll close it twice; a
  replacement already expired at the roll fill would be treated as the open
  short forever.
- **No-change vocabulary** (`__roll__` / `no_change`,
  `must_be_on_or_after_current`) reuses `rollCc`'s codes, but strike equality
  is decimal (`108` vs `108.0000` is no change). A shared helper with `rollCc`
  was rejected because it would change `rollCc`'s string comparison.

**Open legs are derived, not read from `phase`.** `src/main/services/pmcc-ledger.ts`
exports `currentLeapsLeg`, `currentShortCallLeg` and `pmccOpenLegs` (→
`PmccOpenLegs { long; short | null }`, or `null` with no LEAPS). The short
replay treats `SHORT_CALL_OPEN` or a short-side chain's `ROLL_TO`
(`rollFrom.action === 'BUY'`) as opening, and `SHORT_CALL_EXPIRED` /
`SHORT_CALL_CLOSE` / `SHORT_CALL_ASSIGNED` as closing. `getPosition` returns
`pmccOpenLegs` (null for a wheel). `activeLegSubquery` deliberately does
**not** learn PMCC phases — US-101 relies on it returning no leg to keep the
alert, polling and calendar jobs off PMCC rows.

**Service.** `rollPmccShortCallPosition`
(`src/main/services/roll-pmcc-short-call-position.ts`) reads the open legs
(a non-`PMCC_OPEN` row such as a wheel → `__phase__` / `invalid_phase`; a PMCC
with no LEAPS → `no_active_leg`), passes a possibly-null `openShort` so "no
open short" is the engine's rule, then in one `db.transaction()` writes the
`ROLL_FROM` BUY / `ROLL_TO` SELL CALL pair (shared fresh `roll_chain_id`,
`fees '0.0000'`) and calls US-103's `appendPmccSnapshot` with
`'PMCC_SHORT_ROLL'` — it computes no basis of its own (see
[Cost Basis](cost-basis.md)). The position row is untouched. Exposed on
`positions:roll-pmcc-short`; the renderer shows `Roll Short Call →` only while
a PMCC's short is open through its expiration day (us-118's action map). See
[us-104 — Roll a PMCC short call](../features/us-104-roll-pmcc-short-call.md).
**us-105** moved the open-legs guard, the load, the rejection log and the
transaction body into the shared `requirePmccOpenLegs` / `loadPmccRollContext` /
`logPmccRollRejection` / `recordPmccRoll` (`src/main/services/pmcc-roll-record.ts`),
and roll numbering into `nextPmccRollNumber` (`pmcc-ledger.ts`), used by both
PMCC roll services.

### `rollPmccLeaps` — `PMCC_OPEN → PMCC_OPEN` (us-105)

Validates selling a PMCC's open LEAPS to close and buying a replacement in one
atomic operation. **Phase does not change.** A new pure function rather than a
`side` flag on `rollPmccShortCall`: the nullable leg is the short (the LEAPS
is required by type), the pair is inverted, there is an extra strike rule and
there is no on-or-after-current rule. Input is `RollPmccLeapsInput`: current
phase, `currentLeaps: PmccLegTerms` (strike, expiration),
`openShort: PmccLegTerms | null`, `lastEventDate` (the latest fill date among
the position's legs, from the pure `latestFillDate(legs)` in `pmcc-rules.ts`),
the roll's `fillDate`, `newStrike` (the
service defaults it to the current LEAPS strike), `newExpiration`, and
`proceedsPerContract` / `replacementDebitPerContract` as 4-dp strings. The
result is `RollPmccLeapsAccepted` (`{ phase: 'PMCC_OPEN' }`).

Rules run in a fixed order and the **first failure throws**
`ValidationError(field, code, message)`:

| #   | Rule (fails when…)                                        | Field                         | Code                          | Message                                                          |
| --- | --------------------------------------------------------- | ----------------------------- | ----------------------------- | ---------------------------------------------------------------- |
| 1   | `currentPhase ≠ PMCC_OPEN`                                | `__phase__`                   | `invalid_phase`               | Position is not in PMCC_OPEN phase                               |
| 2   | `proceedsPerContract ≤ 0`                                 | `proceedsPerContract`         | `must_be_positive`            | Proceeds from close must be greater than zero                    |
| 3   | `replacementDebitPerContract ≤ 0`                         | `replacementDebitPerContract` | `must_be_positive`            | Replacement debit must be greater than zero                      |
| 4   | `newStrike ≤ 0`                                           | `newStrike`                   | `must_be_positive`            | Strike must be positive                                          |
| 5   | `fillDate > currentLeaps.expiration`                      | `fillDate`                    | `close_date_after_expiration` | Fill date cannot be after the LEAPS expiration date              |
| 6   | `fillDate < lastEventDate`                                | `fillDate`                    | `before_last_event`           | Fill date cannot be before the last recorded event (Jul 9, 2027) |
| 7   | short open **and** `newExpiration ≤ openShort.expiration` | `newExpiration`               | `long_not_after_short`        | LEAPS call must expire after the short call.                     |
| 8   | short open **and** `newStrike ≥ openShort.strike`         | `newStrike`                   | `strike_not_below_short`      | LEAPS strike must be below the short-call strike ($112.00).      |
| 9   | `newExpiration ≤ fillDate`                                | `newExpiration`               | `expiration_not_after_fill`   | Expiration must be after the fill date.                          |
| 10  | same strike (`Decimal.eq`) **and** same expiration        | `__roll__`                    | `no_change`                   | Roll must change the strike, the expiration, or both             |

Notable behaviours:

- **One ordered rule list.** Rules 5–10 are produced by the pure
  `pmccLeapsRollIssues` in `src/main/core/pmcc-rules.ts`, which the
  renderer's `rollPmccLeapsSchema` also consumes (first issue per path).
  `undefined` inputs mean "not decided yet" and skip the rule;
  `PmccLeapsRollField` is derived from the engine input's keys plus
  `__roll__`. The plan had the form mirror individual constants; the
  implementation folded every cross-field rule into this one list.
- **No short, no shape rules.** With `openShort: null` rules 7 and 8 are
  skipped — there is nothing to cover — and the sheet says so.
- **No on-or-after-current rule.** A replacement that expires before the
  current LEAPS is legitimate if it still outlasts the short; the renderer
  shows an advisory note with the shortened-coverage figure.
- **Shared comparator, two messages.** Rule 7 calls the same
  `shortExpiresBeforeLeaps` predicate as `openPmcc` and `rollPmccShortCall`,
  with the arguments swapped, and reports `LONG_NOT_AFTER_SHORT` (US-102's
  inverse message). Rule 8 uses `shortStrikeAboveLeaps` — also now behind
  `pmccCrossLegIssues`'s `strike_not_above_long` — with
  `leapsStrikeNotBelowShortMessage(openShort.strike)`. Rule 10 shares
  `ROLL_NO_CHANGE` with the short roll.
- **Why rules 5, 6 and 9 exist** (added during implementation): a roll after
  the LEAPS expired sells a contract that no longer exists; a roll back-dated
  before a later leg would sort before it, leaving the latest snapshot stale
  and having the shape rules judge today's short rather than the one open on
  the fill date; an already-expired replacement would read as the open LEAPS
  forever. Rule 6 replaced an earlier `close_date_before_open` against the
  LEAPS' own fill — the last event is never before that fill, so it covers
  it. The LEAPS roll has **no** `close_date_before_open` rule (the short
  roll keeps its own).

**Service.** `rollPmccLeapsPosition`
(`src/main/services/roll-pmcc-leaps-position.ts`) reads the position and its
open legs via `loadPmccRollContext` (`not_found`; a wheel → `__phase__` /
`invalid_phase`; a PMCC with no LEAPS → `no_active_leg`), computes
`lastEventDate = latestFillDate(detail.legs)`, calls the engine, then `recordPmccRoll` writes the
`ROLL_FROM` SELL / `ROLL_TO` BUY CALL pair (shared fresh `roll_chain_id`,
`fees '0.0000'`) and calls `appendPmccSnapshot` with `'PMCC_LEAPS_ROLL'` in
one transaction. The `ROLL_TO` becomes the open LEAPS in `currentLeapsLeg`'s
replay. The position row and any open short are untouched. Exposed on
`positions:roll-pmcc-leaps`; the renderer shows `Roll LEAPS →` for any
`PMCC_OPEN` PMCC (us-118's action map). See
[us-105 — Roll the PMCC LEAPS](../features/us-105-roll-pmcc-leaps.md).

### `expirePmccShort` — `PMCC_OPEN → PMCC_OPEN` (us-119)

Validates recording that a PMCC's open short call expired worthless. **Phase
does not change**; the position goes from "LEAPS + short call" to "LEAPS open ·
no short call". Input is `ExpirePmccShortInput<S>`: `currentPhase`,
`openShort: S | null` and `referenceDate` (the Eastern valuation date). The
result is `ExpirePmccShortAccepted<S>` — `{ phase: 'PMCC_OPEN', openShort,
fillDate }`, where `fillDate` is typed `S['expiration']`, so the terminal leg
cannot fill on any day but the contract's expiration. There is no date in the
payload.

Rules run in a fixed order and the **first failure throws**
`ValidationError(field, code, message)`:

| #   | Rule (fails when…)           | Field        | Code                 | Message                                                               |
| --- | ---------------------------- | ------------ | -------------------- | --------------------------------------------------------------------- |
| 1   | `currentPhase ≠ PMCC_OPEN`   | `__phase__`  | `invalid_phase`      | Position is not in PMCC_OPEN phase                                    |
| 2   | `openShort` is `null`        | `__root__`   | `no_open_short_call` | This PMCC has no open short call to retire.                           |
| 3   | `referenceDate ≤ expiration` | `expiration` | `too_early`          | Cannot record expiration until after the expiration date (YYYY-MM-DD) |

Notable behaviours:

- **Strictly after the expiration.** Unlike `expireCc` and `expireCsp`, the
  expiration day itself is rejected. Exercise is decided after that day's
  close, so the contract's fate is not yet known on the day. The renderer
  shows `Record Expiration →` only when `valuationDate > openShort.expiration`
  (`isShortExpirationPassed`), which is the same rule.
- **Shared guards.** Rule 2 uses `requireOpenShort` with the retire message
  `NO_OPEN_SHORT_TO_RETIRE` (`src/main/core/pmcc-rules.ts`); the roll keeps its
  own "…to roll." text. Rule 3's message comes from `expirationNotPassedMessage`.
- **Injected Eastern `today`.** The service takes `today =
etDateOf(getCurrentDate())` from the handler, as `sellPmccShort` does. Since
  us-128 the wheel's `positions:expire-cc` takes the same Eastern `today`;
  `localToday()` no longer exists
  ([us-128](../features/us-128-one-clock-for-today-and-dte.md)).

### `closePmccShortEarly` — `PMCC_OPEN → PMCC_OPEN` (us-119)

Validates buying a PMCC's open short call back before (or on) its expiration.
**Phase does not change.** Input is `ClosePmccShortEarlyInput<S>`:
`currentPhase`, `openShort: S | null`, `costToClosePerContract` (the per-share
buyback price, 4-dp string, named as in US-104's roll), `fees` (4 dp,
`'0.0000'` when none was entered), `fillDate` and `referenceDate`. The result is
`ClosePmccShortEarlyAccepted<S>` (`{ phase: 'PMCC_OPEN', openShort }`).

Rules run in a fixed order and the **first failure throws**:

| #   | Rule (fails when…)                | Field                    | Code                          | Message                                                         |
| --- | --------------------------------- | ------------------------ | ----------------------------- | --------------------------------------------------------------- |
| 1   | `currentPhase ≠ PMCC_OPEN`        | `__phase__`              | `invalid_phase`               | Position is not in PMCC_OPEN phase                              |
| 2   | `openShort` is `null`             | `__root__`               | `no_open_short_call`          | This PMCC has no open short call to retire.                     |
| 3   | `costToClosePerContract ≤ 0`      | `costToClosePerContract` | `must_be_positive`            | Cost to close must be greater than zero                         |
| 4   | `fees < 0`                        | `fees`                   | `must_be_non_negative`        | Fees cannot be negative.                                        |
| 5   | `fillDate < openShort.fillDate`   | `fillDate`               | `close_date_before_open`      | Fill date cannot be before the short call was sold (YYYY-MM-DD) |
| 6   | `fillDate > openShort.expiration` | `fillDate`               | `close_date_after_expiration` | Fill date cannot be after the expiration (YYYY-MM-DD)           |
| 7   | `fillDate > referenceDate`        | `fillDate`               | `cannot_be_future`            | Fill date cannot be in the future                               |

Notable behaviours:

- **One ordered rule list.** Rules 5–7 are the pure `pmccShortCloseIssues` in
  `src/main/core/pmcc-rules.ts`, which the renderer's `closePmccShortSchema`
  also runs in `superRefine`, so the form and the engine give the same text.
  The expiration rule leads the future rule: a fill after the expiration is
  usually also in the future, and the expiration message is the one the
  trader needs. The messages name the bound's date because the form does not
  show it.
- **Fees** use the shared `FEES_NOT_NEGATIVE` (`must_be_non_negative`, the code
  US-101's entry and US-115's sale already use; the plan's
  `must_not_be_negative` did not ship).
- **A losing cycle is legal.** A cost above the cycle's credit is accepted; the
  sheet shows the loss and a note, and confirm stays enabled.
- **The engine accepts a back-filled buyback.** A close early filed after the
  short's expiration is still valid; rule 6 caps its fill date at the
  expiration. The header, though, offers `Close Short Early →` only while the
  short is open through its expiration day (us-118's action map); an expired
  short offers `Record Expiration →` and `Record Assignment →` instead.
- **Generic over `S`.** Both engines return the caller's own short leg
  non-null, so the service needs no `!` or cast.

**Service.** `expirePmccShortPosition` and `closePmccShortEarlyPosition`
(`src/main/services/expire-pmcc-short-position.ts`,
`src/main/services/close-pmcc-short-early-position.ts`) take `{ today }` from
the handler and reuse `loadPmccRollContext` / `logPmccRollRejection` around the
engine (a wheel → `__phase__` / `invalid_phase`; a PMCC with no LEAPS →
`no_active_leg`). The shared write path is
`src/main/services/pmcc-short-retire-record.ts`: `retireShort(outcome,
openShort, terms, now)` builds the terminal leg (the open short's strike,
expiration and contracts; the role and action from `PMCC_SHORT_RETIREMENT`);
`retiredCycleFor(db, { openLegs, retirement, today })` computes the retired
cycle from the pre-write timeline (see [Cost Basis](cost-basis.md)); and
`recordPmccShortRetirement(db, retirement)` runs `insertLegRow` +
`appendPmccSnapshot` in one `db.transaction()`. The `positions` row is never
written. Exposed on `positions:expire-pmcc-short` and
`positions:close-pmcc-short`. The renderer shows `Close Short Early →`
(`close-pmcc-short-early-btn`) while the short is open through its expiration
day, and `Record Expiration →` (`record-pmcc-expiration-btn`) once that
expiration has passed; `pmccActionsFor` decides both (see
[PMCC header action map](#pmcc-header-action-map-us-118)). See
[us-119 — Retire the PMCC short call](../features/us-119-retire-pmcc-short-call.md).

### `sellPmccShort` — `PMCC_OPEN → PMCC_OPEN` (us-115)

Validates selling the next short call against a PMCC's open LEAPS once the
previous short has been retired. **Phase does not change**, and the engine
writes nothing. Input is `SellPmccShortInput`: `currentPhase`,
`openShort: PmccShortCallTerms | null`, the live `leaps` (strike, expiration,
fill date, contracts), `previousShortRetiredOn` (or `null`), `today`, plus the
sale's `strike`, `expiration`, `fillDate`, `fillPrice`, `fees` (4-dp strings)
and `contracts`. The result is `SellPmccShortAccepted` (`{ phase: 'PMCC_OPEN' }`).

Rules run in a fixed order and the **first failure throws**
`ValidationError(field, code, message)`:

| #   | Rule (fails when…)                                  | Field        | Code                        |
| --- | --------------------------------------------------- | ------------ | --------------------------- |
| 1   | `currentPhase ≠ PMCC_OPEN` (`requirePmccOpenPhase`) | `__phase__`  | `invalid_phase`             |
| 2   | `openShort ≠ null`                                  | `__root__`   | `short_call_already_open`   |
| 3   | contracts not a positive whole number               | `contracts`  | `must_be_positive_integer`  |
| 4   | `strike ≤ 0`                                        | `strike`     | `must_be_positive`          |
| 5   | `fillPrice ≤ 0`                                     | `fillPrice`  | `must_be_positive`          |
| 6   | `fees < 0`                                          | `fees`       | `must_be_non_negative`      |
| 7   | `contracts > leaps.contracts`                       | `contracts`  | `exceeds_leaps_contracts`   |
| 8   | `fillDate > today`                                  | `fillDate`   | `cannot_be_future`          |
| 9a  | `fillDate < previousShortRetiredOn` (binding floor) | `fillDate`   | `before_previous_short`     |
| 9b  | `fillDate < leaps.fillDate` (binding floor)         | `fillDate`   | `long_after_short`          |
| 10  | `expiration < today`                                | `expiration` | `expired_contract`          |
| 11  | `expiration ≤ fillDate`                             | `expiration` | `expiration_not_after_fill` |
| 12  | `expiration` not before `leaps.expiration`          | `expiration` | `short_not_before_long`     |
| 13  | `strike` not above `leaps.strike`                   | `strike`     | `strike_not_above_long`     |

Messages are in the [`positions:sell-pmcc-short`](../contracts/ipc-handlers.md#positionssell-pmcc-short)
error table. Notable behaviours:

- **One ordered rule list.** Rules 7–13 are the pure
  `pmccSubsequentShortIssues` in `src/main/core/pmcc-rules.ts`, which the
  renderer's `sellPmccShortSchema` also runs (first issue per field;
  `undefined` = not decided yet, rule skipped). Rules 1–6 repeat the form's
  field-shape checks only so a bypassed request gets the same answer. The
  shape rules 12–13 call US-102's `shortExpiresBeforeLeaps` and
  `shortStrikeAboveLeaps`, the same predicates as `openPmcc`.
- **One open short per PMCC** (v1). Rule 2 wins even when every other field
  is invalid; it mirrors `rollPmccShortCall`'s `no_open_short_call`.
  Partial coverage (`contracts < leaps.contracts`) is allowed.
- **The binding fill-date floor.** `pmccFillDateFloor({ previousShortRetiredOn,
leapsFillDate })` picks one floor: the previous short's retirement date when
  it is non-null and `≥ leapsFillDate` (a tie goes to the previous short),
  else the LEAPS fill. Only that floor is reported, so correcting to the shown
  date always clears the error; a fill on the floor is accepted. The LEAPS
  floor covers a LEAPS rolled after the last short retired. US-120 reuses the
  helper.
- **Live LEAPS.** The service passes `openLegs.long` — the `ROLL_TO` of the
  latest LEAPS roll — so rule 12 judges against the live expiration, not the
  original entry.
- **Eastern `today`.** `today` is injected (the handler passes
  `etDateOf(getCurrentDate())`), never read from the host's clock.

**Service.** `sellPmccShortPosition(db, positionId, payload, { today })`
(`src/main/services/sell-pmcc-short-position.ts`): `loadPmccRollContext` →
`lastShortRetiredOn(detail.legs)` (latest `fill_date` of a
`SHORT_CALL_EXPIRED` / `SHORT_CALL_CLOSE` / `SHORT_CALL_ASSIGNED` leg) →
`sellPmccShort` inside `logPmccRollRejection` → one `db.transaction`:
`insertLegRow` (`SHORT_CALL_OPEN` / `SELL` / `CALL`, `roll_chain_id NULL`)
and `appendPmccSnapshot('PMCC_SHORT_OPEN')`. `nextPmccCycleNumber(legs)` =
`SHORT_CALL_OPEN` legs + 1 names the cycle. The `positions` row is untouched.
US-119 (retire the short) is the production path into the LEAPS-only state:
it writes `SHORT_CALL_EXPIRED` with `fill_date` = the short's expiration and
`SHORT_CALL_CLOSE` with `fill_date` = the buyback date, so the floor agrees
(see [`expirePmccShort`](#expirepmccshort--pmcc_open--pmcc_open-us-119)). Exposed on `positions:sell-pmcc-short`. See
[us-115 — Sell a subsequent PMCC short call](../features/us-115-sell-subsequent-pmcc-short-call.md).

### `closePmccLeaps` — `PMCC_OPEN → PMCC_CLOSED` (us-120)

Validates closing a PMCC by selling its LEAPS. This is the only PMCC
transition that **changes the phase**. Input is `ClosePmccLeapsInput`:
`currentPhase`, `openShort: PmccLegTerms | null`, `salePricePerShare` and
`fees` (4-dp strings), `fillDate`, the binding `floor` (`PmccFillDateFloor`)
and `today` (the Eastern valuation date). The result is
`ClosePmccLeapsAccepted` (`{ phase: PmccClosedPhase }`, i.e. `'PMCC_CLOSED'`).

Rules run in a fixed order and the **first failure throws**
`ValidationError(field, code, message)`:

| #   | Rule (fails when…)                                  | Field               | Code                   | Message                                                                                                         |
| --- | --------------------------------------------------- | ------------------- | ---------------------- | --------------------------------------------------------------------------------------------------------------- |
| 1   | `currentPhase ≠ PMCC_OPEN` (`requirePmccOpenPhase`) | `__phase__`         | `invalid_phase`        | Position is not in PMCC_OPEN phase                                                                              |
| 2   | `openShort ≠ null`                                  | `__root__`          | `short_call_open`      | This PMCC has an open short call — selling the LEAPS would leave it naked. Retire or roll the short call first. |
| 3   | `salePricePerShare ≤ 0`                             | `salePricePerShare` | `must_be_positive`     | Sale price must be greater than zero                                                                            |
| 4   | `fees < 0`                                          | `fees`              | `must_be_non_negative` | Fees cannot be negative.                                                                                        |
| 5a  | `fillDate < floor.date`, floor on the LEAPS fill    | `fillDate`          | `before_leaps_open`    | Fill date cannot be before the LEAPS was bought (YYYY-MM-DD)                                                    |
| 5b  | `fillDate < floor.date`, floor on the last short    | `fillDate`          | `before_short_retired` | Fill date cannot be before the last short call was retired (YYYY-MM-DD)                                         |
| 6   | `fillDate > today`                                  | `fillDate`          | `cannot_be_future`     | Fill date cannot be in the future                                                                               |

Notable behaviours:

- **The naked-call rule comes first.** With a short open, even a bad sale
  price reports `short_call_open`. The renderer hides `Close Position →`
  unless the PMCC is LEAPS-only; a direct IPC call still gets the engine's
  answer.
- **One ordered rule list.** Rules 3–6 are the pure `pmccLeapsCloseIssues` in
  `src/main/core/pmcc-rules.ts`, which the renderer's `closePmccSchema` also
  runs in `superRefine` (first issue per field; `undefined` = not decided yet,
  rule skipped). Rule 6 uses `CLOSE_FILL_DATE_IN_FUTURE` (no full stop), shared
  with US-119's close-early rules; rule 4 uses US-119's `FEES_NOT_NEGATIVE`.
- **The binding floor is US-115's.** The service builds `floor` with
  `pmccFillDateFloor({ previousShortRetiredOn, leapsFillDate })` over
  `lastShortRetiredOn(legs)` (via `PositionDetail.pmccShortRetiredOn`) and the
  held LEAPS' fill, so a tie binds on the short as in US-115, and the message
  is chosen by an exhaustive `switch (floor.kind)`.
- **A closed PMCC cannot be closed again.** Rule 1 rejects `PMCC_CLOSED`; the
  closed PMCC's `pmccOpenLegs` still returns the sold LEAPS, so the service's
  `no_active_leg` guard would not catch it.

**Service.** `closePmccPosition(db, positionId, payload, { today })`
(`src/main/services/close-pmcc-position.ts`): `loadPmccRollContext` → the
sale `money4`'d (`fillDate ?? today`) → `closePmccLeaps` inside
`logPmccRollRejection` (`pmcc_close_rejected`) → `settlePmccClose` against
`pmccLedger.basisTotal` (see [Cost Basis](cost-basis.md)) → one
`db.transaction`: `insertLegRow` (`LEAPS_CLOSE` / `SELL` / `CALL` on the held
LEAPS' strike, expiration and contracts, `roll_chain_id NULL`), `UPDATE
positions SET phase = 'PMCC_CLOSED', status = 'CLOSED', closed_date,
updated_at`, then `appendPmccSnapshot('PMCC_LEAPS_CLOSED', finalPnl)` last.
Exposed on `positions:close-pmcc`. The renderer shows `Close Position →`
(`close-pmcc-btn`) for a `PMCC_OPEN` PMCC holding its LEAPS and no short. See
[us-120 — Close a PMCC by selling the LEAPS](../features/us-120-close-pmcc-position.md).

### `assignPmccShort` — `PMCC_OPEN → PMCC_CLOSED | PMCC_OPEN` (us-111)

Validates recording the assignment of the open PMCC short call. The input is
`AssignPmccShortInput`:

- `currentPhase`;
- `openShort` (`PmccAssignedShortTerms | null`);
- `settlement`, the assignment and settlement dates, and the amounts that settlement reads, as
  4-dp strings;
- `leapsContracts`;
- `lastTradeDate` (`latestFillDate(legs)`);
- `today`, the Eastern valuation date.

The result is `AssignPmccShortAccepted`, `{ settlement, phase, closes, closingDate }`. It is
discriminated, so a closing settlement's `phase` is the literal `PMCC_CLOSED`.

Checks run in order and the **first failure throws**:

1. `requirePmccOpenPhase`: `__phase__` / `invalid_phase`.
2. `requireOpenShort(openShort, NO_OPEN_SHORT_TO_ASSIGN)`: `__root__` / `no_open_short_call` /
   `This PMCC has no open short call to assign.`.
3. The first issue from `pmccAssignmentIssues` (`src/main/core/pmcc-rules.ts`). Each date field is
   one ordered chain that reports only its first broken rule:

| Field                    | Rules, in order (code)                                                                                                                                                                                    |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `assignmentDate`         | before the short's sale (`assignment_before_open`) → after today (`cannot_be_future`) → after the expiration (`assignment_after_expiration`) → exercise only: before the last trade (`before_last_trade`) |
| `settlementDate`         | sell and cover / cover and keep only: before the assignment (`before_assignment`) → after today (`cannot_be_future`) → before the last trade (`before_last_trade`)                                        |
| `salePricePerShare`      | sell and cover: ≤ 0 (`must_be_positive`, `LEAPS sale price must be greater than zero`)                                                                                                                    |
| `sharePricePerShare`     | sell and cover / cover and keep: ≤ 0 (`must_be_positive`, `Share purchase price must be greater than zero`)                                                                                               |
| `leapsFees`, `shareFees` | < 0, when read (`must_be_non_negative`, `Fees cannot be negative.`)                                                                                                                                       |
| `settlement`             | exercise: LEAPS < short contracts (`leaps_cannot_cover`) → LEAPS > short contracts (`exercise_leaves_leaps_open`)                                                                                         |

Notable behaviours:

- **The future rule runs before the expiration rule** for the assignment date, the reverse of
  US-119's `pmccShortCloseIssues`. The AC's 2027-08-25 is past both and expects the future
  message.
- **`PMCC_ASSIGNMENT_READS` decides which inputs a settlement reads.** It is checked against the
  `AssignPmccShortPayload` union. An exercise settles on its assignment date and reads only
  `leapsFees`. Cover and keep never reads a LEAPS input. A price or fee left `undefined` (not yet
  typed in the form) skips its rule.
- **The outcome comes from one map.** `PMCC_ASSIGNMENT_SETTLEMENT` in `src/main/schemas.ts` pairs
  each settlement with `closes`, `phase`, the snapshot `triggerEvent` and the LEAPS leg's role.
  `pmccClosingDate` gives the date the snapshot is written for: the assignment date for an
  exercise, the settlement date otherwise.
- **An expired, unrecorded short can be assigned.** `pmccActionsFor` offers `Record Assignment →`
  (`record-pmcc-assignment-btn`) while the short is open and once it has expired, where it sits
  beside `Record Expiration →`.

**Service.** `assignPmccShortPosition(db, positionId, payload, { today, now? })`
(`src/main/services/assign-pmcc-short-position.ts`) runs in this order:

1. `loadPmccRollContext`.
2. `assignmentTerms` defaults the dates and money4's every amount.
3. `assignPmccShort` runs inside `logPmccRollRejection` (`pmcc_assignment_rejected`).
4. `settlePmccAssignment` runs against `pmccLedger.basisTotal` (see [Cost Basis](cost-basis.md)).
5. One `db.transaction` writes:
   - the `SHORT_CALL_ASSIGNED` leg;
   - the settlement legs;
   - for a closing settlement, `UPDATE positions SET phase = 'PMCC_CLOSED', status = 'CLOSED',
closed_date`;
   - `appendPmccSnapshot` last: `PMCC_ASSIGNMENT_CLOSED` with `finalPnl`, or
     `PMCC_SHORT_ASSIGNED`.

It is exposed on `positions:assign-pmcc-short`. See
[us-111 — Record a PMCC short call assignment](../features/us-111-pmcc-short-call-assignment.md).

<!-- /generated -->

<!-- generated:from us-17,us-104,us-105,us-115,us-119,us-120,us-118 -->

## Roll phase-rejection matrix

The lifecycle engine rejects `rollCsp` from any phase except `CSP_OPEN` and
`rollCc` from any phase except `CC_OPEN`. Both return a `ValidationError` with
`field='__phase__'` and `code='invalid_phase'`. The error messages are:

- `rollCsp` → `"Position is not in CSP_OPEN phase"`
- `rollCc` → `"No open covered call on this position"`

This is enforced at three layers, all driven by the same engine guard:

1. **Engine** — `rollCsp` / `rollCc` in `src/main/core/lifecycle.ts` throw
   immediately on phase mismatch (table-driven test in
   `src/main/core/lifecycle.test.ts`).
2. **Service** — `roll-csp-position.ts` / `roll-cc-position.ts` translate the
   thrown `ValidationError` into the IPC `{ ok: false, errors: [...] }`
   envelope; service-level tests cover all 9 non-rollable phases per direction.
3. **Renderer** — `PositionDetailActions` hides "Roll CSP →" outside
   `CSP_OPEN` and "Roll CC →" outside `CC_OPEN`. UI prevention is the
   user-visible AC; the engine guard is defence-in-depth for programmatic
   callers.

us-17 ships no new production code — it locks the existing US-12 (CSP roll)
and US-14 (CC roll) behaviour with parameterised tests across the full
`WheelPhase` enum.

**PMCC short-call roll (us-104).** `rollPmccShortCall` joins the matrix: it
rejects every phase except `PMCC_OPEN` with `__phase__` / `invalid_phase` /
`"Position is not in PMCC_OPEN phase"`, and `lifecycle.property.test.ts` adds
it to the phase-guard properties. The renderer layer differs: `Roll Short Call →`
is shown only while the PMCC's short call is open through its expiration day —
a LEAPS-only PMCC or an expired short shows no roll action, and a direct IPC
call on a LEAPS-only PMCC gets the engine's `no_open_short_call`. Conversely, a `CC_OPEN` wheel
never shows `Roll Short Call →`, and its `Roll CC →` sheet is unchanged.

**PMCC LEAPS roll (us-105).** `rollPmccLeaps` joins the matrix the same way:
every phase but `PMCC_OPEN` throws `__phase__` / `invalid_phase`, and it is
in the phase-guard property table. `Roll LEAPS →` is shown in every short-call
state of an open PMCC (none, open or expired); a `CC_OPEN` wheel never shows it.

**PMCC subsequent short (us-115).** `sellPmccShort` joins the matrix too:
every phase but `PMCC_OPEN` throws `__phase__` / `invalid_phase` (a closed
PMCC included), and `lifecycle.property.test.ts` covers the phase guard and
the open-short guard. The header offers `Sell Short Call →` only in
`PMCC_OPEN` with no open short. The phase check matters: US-120 keeps
`pmccOpenLegs` non-null on a closed PMCC, so the legs alone would still offer
the action. `Sell Short Call →` and `Roll Short Call →` are therefore mutually
exclusive; a wheel never shows the sell-short action.

**PMCC short retirement (us-119).** `expirePmccShort` and `closePmccShortEarly`
join the matrix: every phase but `PMCC_OPEN` throws `__phase__` /
`invalid_phase` (a wheel position included), and a LEAPS-only PMCC gets
`no_open_short_call` (`This PMCC has no open short call to retire.`), with the
leg and snapshot counts unchanged. The header offers `Close Short Early →`
next to `Roll Short Call →` while a short is open through its expiration day,
and `Record Expiration →` only once that expiration has passed. After either action the header
shows `Sell Short Call →` and neither retire action. A `CC_OPEN` wheel keeps
US-8's `Close CC Early →` and US-9's `Record Expiration →`
(`close-cc-early-btn`, `record-cc-expiration-btn`) and never shows the PMCC
buttons.

**PMCC close (us-120).** `closePmccLeaps` joins the matrix: every phase but
`PMCC_OPEN` throws `__phase__` / `invalid_phase`, **`PMCC_CLOSED` included**
(closing twice), and a PMCC with an open short gets `short_call_open`; the
property tests cover both guards. `pmccActionsFor` returns no actions outside
`PMCC_OPEN`, so a closed PMCC (whose `pmccOpenLegs` still returns the sold
LEAPS) shows only its `PMCC Closed` badge — no `Roll LEAPS →`,
`Roll Short Call →` or `Close Position →`. `Close Position →` and
`Sell Short Call →` share the LEAPS-only state; no wheel phase shows either.

### PMCC header action map (us-118)

Every PMCC header button comes from one pure function,
`pmccActionsFor({ phase, short })` in `src/main/core/pmcc-actions.ts`. It
filters one global order, `PMCC_ACTION_ORDER`, by the short call's state from
`pmccShortState(short, valuationDate)`, and returns `[]` outside `PMCC_OPEN`:

| Short state                         | Actions, in header order                                                          |
| ----------------------------------- | --------------------------------------------------------------------------------- |
| `NONE` (LEAPS only)                 | `Sell Short Call →`, `Roll LEAPS →`, `Close Position →`                           |
| `OPEN` (through its expiration day) | `Roll Short Call →`, `Close Short Early →`, `Record Assignment →`, `Roll LEAPS →` |
| `EXPIRED` (after its expiration)    | `Record Expiration →`, `Record Assignment →`, `Roll LEAPS →`                      |

The renderer binds the ids to buttons with `PMCC_ACTION_BUTTONS` and
`pmccButtons` (`src/renderer/src/lib/pmcc-action-buttons.ts`) over a partial
handler map, so each button keeps its sibling story's testid and an action
with no handler is skipped. The engine guards above stay in force for direct
IPC callers. See
[pmcc-header-action-map](../architecture/02-adrs/pmcc-header-action-map.md)
and [us-118 — PMCC detail cockpit](../features/us-118-pmcc-detail-cockpit.md).

<!-- /generated -->

<!-- generated:from us-5,us-6,us-8,us-9,us-10,us-11,us-14,us-15,us-101,us-104,us-105,us-115,us-119,us-120,us-111 -->

## Leg enums

The lifecycle is encoded into three Zod enums in `src/main/core/types.ts`.
Each transition produces (or consumes) legs whose `legRole`, `action`, and
`instrumentType` follow a fixed pattern. The `legs.roll_chain_id` column
(migration 001) is populated only by the roll transitions (`rollCsp`,
`rollCc`, since us-104 `rollPmccShortCall`, and since us-105 `rollPmccLeaps`); all other write-paths set it
to `NULL` (us-15).

### `LegAction`

```typescript
LegAction = z.enum(['SELL', 'BUY', 'EXPIRE', 'ASSIGN', 'EXERCISE'])
```

- `SELL` — opening a CSP (`CSP_OPEN`), opening a CC (`CC_OPEN`), or the
  sell side of a roll (`ROLL_TO`, for both `rollCsp` and `rollCc`).
- `BUY` — buying a CSP back to close (`CSP_CLOSE`), buying a CC back to close
  (`CC_CLOSE`, us-8), the buy side of a roll (`ROLL_FROM`, for both
  `rollCsp` and `rollCc`), or buying a PMCC short call back early
  (`SHORT_CALL_CLOSE`, us-119).
- `EXPIRE` — added in us-5; used for the `EXPIRE` event marker on CSP
  expiry (us-5; `legRole='EXPIRE'`), CC expiry (us-9; `legRole='CC_EXPIRED'`
  after us-11) and PMCC short-call expiry (us-119;
  `legRole='SHORT_CALL_EXPIRED'`). Semantically distinct from `SELL` / `BUY` (no fill occurred).
  No DB `CHECK` constraint enforces `LegAction`, so this was a type-only
  extension.
- `ASSIGN` — added in us-6; used for the `ASSIGN` event marker when shares
  are delivered. Distinct from `BUY` (no market-price purchase happened).
- `EXERCISE` — added in us-10; used exclusively for the `CALLED_AWAY` leg
  when a covered call is exercised against the trader. Distinct from `BUY`
  (the trader did not buy back the contract — it was exercised against them).
  The set is held in the module-private constant `LEG_ACTION_VALUES`
  (not exported) so the `EXERCISE`-enabled list is explicit (us-10 refactor).

### `InstrumentType` (renamed from `OptionType` in us-6)

```typescript
InstrumentType = z.enum(['PUT', 'CALL', 'STOCK'])
```

Renamed from `OptionType` because the `legs` table now also stores stock
events. `STOCK` is used by the `ASSIGN` leg; `PUT` and `CALL` remain in use
for option legs — including the CALL roll pairs written by `rollCc` (us-14).
The column rename is enforced by
`migrations/003_rename_option_type_to_instrument_type.sql`, which also widens
the `CHECK` constraint to include `'STOCK'`.

### `LegRole`

Each transition writes exactly one leg role (or, for `rollCsp` and `rollCc`,
a pair). The us-11 story added the explicit terminal roles `CALLED_AWAY` and
`CC_EXPIRED` so the leg history table can render distinct labels ("Called
Away", "CC Expired") and annotations — previously the call-away path emitted
`CC_CLOSE` and the CC-expiry path emitted a generic `EXPIRE`.

| Transition                                | `legRole`                                                  | `action`                      | `instrumentType`          |
| ----------------------------------------- | ---------------------------------------------------------- | ----------------------------- | ------------------------- |
| `openWheel`                               | `CSP_OPEN`                                                 | `SELL`                        | `PUT`                     |
| `closeCsp`                                | `CSP_CLOSE`                                                | `BUY`                         | `PUT`                     |
| `expireCsp`                               | `EXPIRE`                                                   | `EXPIRE`                      | `PUT`                     |
| `recordAssignment`                        | `ASSIGN`                                                   | `ASSIGN`                      | `STOCK`                   |
| `openCoveredCall`                         | `CC_OPEN`                                                  | `SELL`                        | `CALL`                    |
| `closeCoveredCall`                        | `CC_CLOSE`                                                 | `BUY`                         | `CALL`                    |
| `expireCc`                                | `CC_EXPIRED` (us-11)                                       | `EXPIRE`                      | `CALL`                    |
| `recordCallAway`                          | `CALLED_AWAY` (us-11)                                      | `EXERCISE`                    | `CALL`                    |
| `rollCsp`                                 | `ROLL_FROM` + `ROLL_TO`                                    | `BUY` + `SELL`                | `PUT` + `PUT`             |
| `rollCc` (us-14)                          | `ROLL_FROM` + `ROLL_TO`                                    | `BUY` + `SELL`                | `CALL` + `CALL`           |
| `openPmcc` (us-101)                       | `LEAPS_OPEN` + `SHORT_CALL_OPEN`                           | `BUY` + `SELL`                | `CALL` + `CALL`           |
| `rollPmccShortCall` (us-104)              | `ROLL_FROM` + `ROLL_TO`                                    | `BUY` + `SELL`                | `CALL` + `CALL`           |
| `rollPmccLeaps` (us-105)                  | `ROLL_FROM` + `ROLL_TO`                                    | `SELL` + `BUY`                | `CALL` + `CALL`           |
| `sellPmccShort` (us-115)                  | `SHORT_CALL_OPEN`                                          | `SELL`                        | `CALL`                    |
| `expirePmccShort` (us-119)                | `SHORT_CALL_EXPIRED`                                       | `EXPIRE`                      | `CALL`                    |
| `closePmccShortEarly` (us-119)            | `SHORT_CALL_CLOSE`                                         | `BUY`                         | `CALL`                    |
| `closePmccLeaps` (us-120)                 | `LEAPS_CLOSE`                                              | `SELL`                        | `CALL`                    |
| `assignPmccShort` exercise (us-111)       | `SHORT_CALL_ASSIGNED` + `LEAPS_EXERCISED`                  | `ASSIGN` + `EXERCISE`         | `CALL` + `CALL`           |
| `assignPmccShort` sell and cover (us-111) | `SHORT_CALL_ASSIGNED` + `LEAPS_CLOSE` + `ASSIGNMENT_COVER` | `ASSIGN` + `SELL` + `BUY`     | `CALL` + `CALL` + `STOCK` |
| `assignPmccShort` cover and keep (us-111) | `SHORT_CALL_ASSIGNED` + `ASSIGNMENT_COVER`                 | `BUY`/`SELL`/`ASSIGN` + `BUY` | `CALL` + `STOCK`          |

The two `openPmcc` legs are **not** a roll pair: they are linked by
`position_id` only and `roll_chain_id` is `NULL`. Labels are
`LEG_ROLE_LABEL.LEAPS_OPEN = 'Buy LEAPS call'` and
`LEG_ROLE_LABEL.SHORT_CALL_OPEN = 'Sell short call'`. The close-side roles
`SHORT_CALL_CLOSE`, `SHORT_CALL_EXPIRED`, `LEAPS_CLOSE` and
`SHORT_CALL_ASSIGNED` are now present in the `LegRole` enum (the PMCC slice is
`PmccLegRole` in `src/main/core/types.ts`; referenced for completeness, not
detailed in the us-104 extract). `LEAPS_CLOSE` is first written by us-120's
`closePmccLeaps`; it is a settlement leg that the US-103 ledger gives no
contribution (`PmccSettlementLegRole`, see [Cost Basis](cost-basis.md)), and
the timeline renders it as `Sold to close`. PMCC legs also carry per-leg `fees`
(migration 017, `legs.fees`); wheel legs keep the `'0.0000'` default.

A PMCC short-call roll reuses the generic `ROLL_FROM` / `ROLL_TO` roles rather
than PMCC-specific ones: the `ROLL_FROM` copies the open short's strike,
expiration and contracts with `premium_per_contract = fill_price =
costToClose`; the `ROLL_TO` carries the replacement strike/expiration and
premium. The pair is recognised as **short-side** because
`rollFrom.action === 'BUY'` — the open-short replay and US-103's contribution
classifier both key on that. All full-column PMCC leg inserts now go through
`insertLegRow` (`src/main/services/leg-rows.ts`), the inverse of `readLegs`;
the wheel roll/open services keep their own literal SQL.

A PMCC LEAPS roll (us-105) uses the same roles with the actions inverted: the
`ROLL_FROM` is a **SELL** of the open LEAPS (premium = fill = proceeds) and
the `ROLL_TO` a **BUY** of the replacement (premium = fill = debit). It is
recognised as **long-side** because `rollFrom.action === 'SELL'`, and its
`ROLL_TO` becomes the open LEAPS. Both PMCC rolls write through the shared
`recordPmccRoll`.

A subsequent short (us-115) is a second, post-entry `SHORT_CALL_OPEN` row built
the way `createPmccPosition` builds US-101's short leg (`premium_per_contract =
fill_price` = the sale price, `roll_chain_id NULL`), so US-103's ledger reads it
as `{ side: 'SHORT', cashPerShare: −fillPrice }` and the timeline reads it as a
`SHORT_OPEN` event that starts a new cycle. A short-roll `ROLL_TO` starts no
cycle. No role was added.

Retiring the short (us-119) is the first production writer of two of the
reserved roles, and again adds none. Each outcome's role, action and snapshot
trigger come from one map, `PMCC_SHORT_RETIREMENT` in `src/main/schemas.ts`
(`EXPIRED` → `SHORT_CALL_EXPIRED` / `EXPIRE` / `PMCC_SHORT_EXPIRED`; `CLOSED` →
`SHORT_CALL_CLOSE` / `BUY` / `PMCC_SHORT_CLOSED`), so the three can never be
mismatched:

- `SHORT_CALL_EXPIRED` — the wheel `CC_EXPIRED` shape: the open short's strike,
  expiration and contracts, `premium_per_contract = '0.0000'`,
  `fill_price = NULL`, `fill_date` = the contract's expiration,
  `fees = '0.0000'`.
- `SHORT_CALL_CLOSE` — the open short's strike, expiration and contracts (no
  partial buyback), `premium_per_contract = fill_price` = the cost to close
  (4 dp), `fill_date` = the entered fill date, `fees` = the entered fees (4 dp,
  default `'0.0000'`).

Both are `roll_chain_id NULL`. The open-short replay already treats both as
closing, so `pmccOpenLegs.short` becomes `null` and US-106's alerts resolve on
their next run with no alert change. US-109's timeline folds both into
`SHORT_END` rows (`Expired worthless` / `Closed early`). The story forbids
reusing the wheel's `CC_EXPIRED` / `CC_CLOSE`.

Recording an assignment (us-111) is the first production writer of `SHORT_CALL_ASSIGNED`. It adds
two **settlement roles**, `LEAPS_EXERCISED` and `ASSIGNMENT_COVER`. With `LEAPS_CLOSE` they make up
`PMCC_SETTLEMENT_ROLE_VALUES` in `src/main/core/types.ts`, the only list of settlement roles, which
the US-103 ledger gives no contribution. The settlement's legs come from
`PMCC_ASSIGNMENT_SETTLEMENT`'s `leapsRole`. All legs are `roll_chain_id NULL`.

- `SHORT_CALL_ASSIGNED` is written on the open short's strike, expiration and contracts, with
  `fill_price` = the strike and `fill_date` = the assignment date.
  - A closing settlement writes it as `ASSIGN` with premium `0.0000` and fees `0.0000`.
  - Cover and keep writes the **cover** on it: the premium is |share price − strike|, the action
    is `BUY` for a debit, `SELL` for a credit or `ASSIGN` when the cover is zero, and the fees are
    the share fees. The ledger reads it as a short-side contribution.
- `LEAPS_EXERCISED` is `EXERCISE` / `CALL` on the LEAPS, for the short's contracts, with premium
  `0.0000`, `fill_price` = the LEAPS strike, and the assignment date.
- `LEAPS_CLOSE` (sell and cover) is `SELL` of every LEAPS contract at the sale price, on the
  settlement date.
- `ASSIGNMENT_COVER` is `BUY` / `STOCK` on the short's strike and expiration (US-6's NOT NULL
  precedent), with premium `0.0000`, `fill_price` = the share price, and the settlement date. Its
  fees are `0.0000` for cover and keep (the fee is already on the assigned leg) and the share fees
  for sell and cover.

The open-short replay already treats `SHORT_CALL_ASSIGNED` as closing, so `pmccOpenLegs.short`
becomes `null` and US-106's alerts resolve. In US-109's timeline, `LEAPS_EXERCISED` is a `CLOSE`
row labelled `Exercised`. `ASSIGNMENT_COVER` has no row. The labels are `Short call assigned`,
`LEAPS sold to close`, `LEAPS exercised` and `Shares bought to deliver`.

### `rollChainId` exposure (us-15)

The `legs.roll_chain_id` column was always written by the two roll services,
but `getPosition` did not surface it. us-15 added `roll_chain_id` to
`GET_LEGS_QUERY`, the `LegRow` DB shape, and `mapLegRow`, then propagated the
field through `LegRecord` (`src/main/schemas.ts`) and the renderer's
`LegDetail` / `LegHistoryEntry` types. The renderer's pure
`buildRollTimeline` (in `src/renderer/src/lib/rollGroups.ts`) consumes
`rollChainId` to group `ROLL_FROM` / `ROLL_TO` pairs into a single visual
section in `LegHistoryTable`, with a numbered "Roll #N" header, indented leg
rows, and a cumulative summary row.

All non-roll service write-paths (`CSP_OPEN`, `ASSIGN`, `CC_CLOSE`,
`CSP_CLOSE`, `CC_EXPIRED`, `EXPIRE`, `CC_OPEN`, `CALLED_AWAY`, and since us-119
`SHORT_CALL_EXPIRED` / `SHORT_CALL_CLOSE`) construct
`LegRecord` with `rollChainId: null`. Only `roll-csp-position.ts`,
`roll-cc-position.ts` and the two PMCC roll services — (us-104)
`roll-pmcc-short-call-position.ts` and (us-105) `roll-pmcc-leaps-position.ts`,
both through `recordPmccRoll` — pass a real UUID, and both legs of a pair
share it.
`mapActiveLeg` returns `rollChainId: null` even for `ROLL_TO` active legs —
the active-leg payload is used only for the position-header display, never
for timeline grouping.

<!-- /generated -->

<!-- generated:from us-4,us-5,us-6,us-7,us-8,us-9,us-10,us-12,us-14,us-104,us-105,us-115,us-119,us-120,us-111,us-127 -->

## Architectural invariant: the engine is pure

`src/main/core/lifecycle.ts` (and its sibling `src/main/core/costbasis.ts`)
have **no DB or broker imports**. Every transition function takes plain
strings, numbers, and enums and returns a plain result. Date and context
values that live in the database — `openFillDate`, `expiration`,
`assignmentDate`, `positionContracts`, the CC's `openFillDate` and
`expiration` for `closeCoveredCall`, the CC's `expirationDate` for `expireCc`,
the CC's `ccOpenFillDate` and the position's `openedDate` for `recordCallAway`,
the open covered call (`openCall`: strike, expiration, fill date) and the
Eastern `referenceDate` for `rollCc`, the
derived open short call and LEAPS expiration for `rollPmccShortCall`, the
derived open LEAPS (with its fill date) and open short for `rollPmccLeaps`, the
live LEAPS, open short, previous-short retirement date and Eastern `today` for
`sellPmccShort`, the derived open short and Eastern `today` for
`expirePmccShort` / `closePmccShortEarly`, the derived open short, the
binding fill-date floor and Eastern `today` for `closePmccLeaps`, the derived
open short, the LEAPS contracts, the last recorded trade date and Eastern
`today` for `assignPmccShort` — are
looked up by the service layer **before** calling the engine and passed in as
parameters.

This is enforced by repository convention (see `CLAUDE.md` Architecture
Rules) for a few load-bearing reasons:

- **Testability.** Lifecycle and cost-basis tests run with no database
  fixture — just pass values, assert the result or the thrown
  `ValidationError`. The us-17 phase-rejection matrix relies on this: it
  parameterises across all 10 `WheelPhase` values with zero DB setup at the
  engine layer.
- **Single source of truth.** Phase legality lives in exactly one place. UI
  guards (e.g. "Record Assignment →" only rendered when
  `phase === 'CSP_OPEN'`, "Roll CC →" only rendered when `phase === 'CC_OPEN'`)
  are defence-in-depth, not the real check; the engine rejects the call
  regardless.
- **Immutability of history.** The engine never mutates anything — it
  returns "next phase." Rolls in particular are stored as linked leg pairs
  with a shared `roll_chain_id`, never as in-place updates to the old leg.
  `rollCsp`, `rollCc`, `rollPmccShortCall` and `rollPmccLeaps` follow the identical
  persistence pattern.

Services translate engine results into DB writes inside a single
`db.transaction()` so that the leg(s), the position-row update (if any), and
the new `cost_basis_snapshots` row commit or roll back together.

<!-- /generated -->

<!-- generated:from us-4,us-5,us-6,us-7,us-8,us-9,us-10,us-11,us-12,us-12-refactor,us-13,us-14,us-15,us-17,us-101,us-104,us-105,us-115,us-119,us-120,us-111,us-118,us-127,us-128 -->

## Driven by

- [us-4 — Close CSP](../features/us-4-close-csp.md)
- [us-5 — Expire CSP](../features/us-5-expire-csp.md)
- [us-6 — Record Assignment](../features/us-6-record-assignment.md)
- [us-7 — Open Covered Call](../features/us-7-open-covered-call.md)
- [us-8 — Close Covered Call](../features/us-8-close-covered-call.md)
- [us-9 — Expire CC](../features/us-9-expire-cc.md)
- [us-10 — Record Call-Away](../features/us-10-record-call-away.md)
- [us-11 — Distinct Terminal Leg Roles](../features/us-11-terminal-leg-roles.md)
- [us-12 — Roll CSP](../features/us-12-roll-csp.md)
- [us-13 — Roll CSP Strike Flexibility (planned)](../features/us-13-roll-csp-strike.md)
- [us-14 — Roll CC](../features/us-14-roll-cc.md)
- [us-15 — Roll Pair Timeline](../features/us-15-roll-pair-timeline.md)
- [us-17 — Reject Roll on Invalid Phase](../features/us-17-reject-roll-invalid-phase.md)
- [us-101 — Open a PMCC position](../features/us-101-open-pmcc-position.md)
- [us-104 — Roll a PMCC short call](../features/us-104-roll-pmcc-short-call.md)
- [us-105 — Roll the PMCC LEAPS](../features/us-105-roll-pmcc-leaps.md)
- [us-115 — Sell a subsequent PMCC short call](../features/us-115-sell-subsequent-pmcc-short-call.md)
- [us-119 — Retire the PMCC short call](../features/us-119-retire-pmcc-short-call.md)
- [us-120 — Close a PMCC by selling the LEAPS](../features/us-120-close-pmcc-position.md)
- [us-111 — Record a PMCC short call assignment](../features/us-111-pmcc-short-call-assignment.md)
- [us-127 — Covered-call roll fill-date window](../features/us-127-cc-roll-fill-date-window.md)
- [us-128 — One clock for today and DTE](../features/us-128-one-clock-for-today-and-dte.md)

<!-- /generated -->
