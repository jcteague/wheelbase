# Cost Basis

<!-- generated:from us-4,us-5,us-6,us-7,us-8,us-8-pct-fix,us-10,us-11,us-12,us-14,us-16,us-33,us-101,us-103,us-104,us-105,us-115,us-119,us-120,us-111,us-126 -->

## Overview

Cost basis tracks a wheel position's effective per-share entry price as
premiums are collected, rolls happen (CSP or CC), assignment lands shares,
covered calls are sold or bought back, and the position closes. It lives in
the **`cost_basis_snapshots`** table, which is **append-only** — every
basis-changing event writes a new row stamped with `snapshot_at`, and the
**most recently recorded** row is the current one (`ORDER BY rowid DESC
LIMIT 1`, us-126). The opening snapshot is never mutated, mirroring the
immutable leg-pair pattern used for rolls.

Snapshots are produced by every lifecycle event that touches basis or P&L:
**opening** (initial CSP), **rolling** (linked ROLL_FROM/ROLL_TO pair —
applies to both CSP and CC rolls), **closing** (early buy-to-close),
**expiring** (worthless), **assignment** (CSP → HOLDING_SHARES), **CC open**
(HOLDING_SHARES → CC_OPEN), and **call-away** (CC_OPEN → WHEEL_COMPLETE on
shares delivered by exercise). Each event calls a pure function in
`src/main/core/costbasis.ts` that returns `basis_per_share`,
`total_premium_collected`, and — only on terminal events — `final_pnl`. All
arithmetic uses `decimal.js` with `ROUND_HALF_UP` at 4 dp via the existing
`round4` helper.

Two lifecycle events deliberately **do not** write a snapshot: a **CC close
early** (CC_OPEN → HOLDING_SHARES) and a **CC expiration**. The CC_OPEN
snapshot already reflects the CC premium reduction; closing or expiring the
short call does not reverse that, and the wheel is still in flight with no
final P&L yet to record. The CC leg's P&L is returned in the IPC envelope
(`ccLegPnl`) but not persisted.

A separate renderer helper `deriveRunningBasis` reconstructs the
per-leg running-basis column on the position detail page by joining the full
snapshot history (`allSnapshots`) against the leg history with a
carry-forward pointer scan. This is a **display derivation**, not engine
math — the canonical "what was the basis as of this leg row?" answer always
comes from `cost_basis_snapshots`.

**Which snapshot is current, and in what order history reads** (us-126).
`snapshot_at` is `makeSnapshotAt(eventDate)`: the trade date followed by the
local wall-clock time of _recording_. A trader journals after the fact, so a
leg can be recorded with an earlier trade date than a row already present,
or on the same date at an earlier clock time. Ordering by `snapshot_at` let
such a leg lose to an older snapshot, and the wheel writers — which chain
each new basis from `getPosition(...).costBasisSnapshot` — then dropped its
delta (AAPL: a covered-call roll recorded the next morning left call-away
P&L at $1,080 instead of $1,260). Since us-126 the current snapshot is the
row with the highest `rowid` (recording order), and history
(`allSnapshots`) is ordered by trade date (`substr(snapshot_at, 1, 10)`),
then `rowid`. Both rules live in one module,
`src/main/services/snapshot-order-sql.ts`; no writer, schema or IPC shape
changed. History rows stay "as recorded": a backdated leg's row carries the
cumulative figure at the time it was entered. See
[us-126 — Current basis is the most recently recorded](../features/us-126-current-basis-recording-order.md).

us-126 also made the wheel's **open covered call** one rule,
`openCoveredCallLeg` (`src/shared/covered-call-leg.ts`): the active leg when
it is a call opened by `CC_OPEN` or `ROLL_TO`. Call-away and CC close early
read the strike, expiration and premium from it, so both work after a
covered-call roll.

Alongside the realized snapshot history, the engine also exposes a pure
`computeUnrealizedPnl({ entryPremium, currentMid, contracts })` for **open**
option legs. This is the live mark-to-market P&L of the open short option
itself — not a basis-changing event — and it never writes a snapshot.
Profit-target evaluation uses the same numbers: `resolveProfitTarget` reads
the per-position `positions.profit_target_percent` override (added by
migration `005`) and falls back to `DEFAULT_PROFIT_TARGET_PERCENT = 50` when
`null`.

A **PMCC** position does not use the wheel formula. Its opening math
(us-101) is `calculatePmccOpeningDebit`, which turns the two opening legs
(long LEAPS call, short call) into the LEAPS cost, short credit, fees, initial
net debit and debit-to-width ratio. From there on, its basis is a **cash
ledger** (us-103): `calculatePmccLedger` sums every PMCC fill as signed cash —
LEAPS debits plus fees, minus short-call credits, each roll chain counted
once as its net — and divides by the LEAPS shares. There is no strike term,
and the basis can go negative once short credits exceed what the LEAPS cost.

One service-layer writer, `appendPmccSnapshot`, appends a `PMCC_*` snapshot
inside the transaction of the leg event that triggered it, so a failed event
leaves neither a leg nor a snapshot. The read paths (`getPosition`,
`listPositions`) do **not** read the basis back from snapshots. They rebuild
the ledger from the legs on every read, and the snapshots stay as the audit
chain. The detail page shows the ledger in a six-cell `Cost basis` drawer;
the list row shows the running total. See
[us-101 — Open a PMCC position](../features/us-101-open-pmcc-position.md) and
[us-103 — PMCC cost basis](../features/us-103-pmcc-cost-basis.md).

The first production consumer of that writer is the **PMCC short-call roll**
(us-104): the roll's linked BUY/SELL pair enters the ledger as one net
contribution and appends a `PMCC_SHORT_ROLL` snapshot in the same
transaction — the roll service computes no basis of its own. Before the
trader confirms, the roll sheet previews the net debit/credit, the post-roll
basis and the post-roll effective share cost, and shows an **advisory**
warning when the replacement strike sits below that effective cost. See
[us-104 — Roll a PMCC short call](../features/us-104-roll-pmcc-short-call.md).

The second is the **PMCC LEAPS roll** (us-105): the inverted SELL/BUY pair
enters the ledger as one net contribution on the **long** side and appends a
`PMCC_LEAPS_ROLL` snapshot. A LEAPS roll moves the basis only by its net
cash, but it re-anchors the effective share cost on the replacement strike —
so a credit roll can still raise it ($101.80 → $104.30 for a $2.50 credit
rolling $80 → $85). The sheet previews the post-roll basis, LEAPS cost to
date and re-anchored effective share cost, and shows an advisory warning
when that effective cost rises above the open short strike. See
[us-105 — Roll the PMCC LEAPS](../features/us-105-roll-pmcc-leaps.md).

The third is the **subsequent PMCC short call** (us-115): once the last short
has been retired, selling the next one adds a single `SHORT_CALL_OPEN` credit
to the ledger and appends a `PMCC_SHORT_OPEN` snapshot — that trigger's first
production writer. The sheet's `After this sale` preview comes from a new pure
`projectPmccLedger`, which adds the projected leg to the current ledger's
dollar totals and so equals the snapshot the service then writes. Selling
fewer contracts than the LEAPS holds prorates the credit over every LEAPS
contract. The below-the-line advisory reuses US-104's threshold and wording.
See [us-115 — Sell a subsequent PMCC short call](../features/us-115-sell-subsequent-pmcc-short-call.md).

The fourth is **retiring the PMCC short call** (us-119), by expiration or by
an early buyback. An expiration moves no cash: its `EXPIRE` leg contributes
zero, so the basis is unchanged, and the cycle's credit moves from "open" to
"realized". The `PMCC_SHORT_EXPIRED` snapshot is still appended. A buyback is a
short-side debit (`BUY`, cost plus fees) through US-103's ledger, so it raises
the basis, and appends `PMCC_SHORT_CLOSED`. What the retired cycle netted, and
the share of its credit it kept (`% of max`), come from one pure fold in
`src/main/core/pmcc-cycle.ts`. US-109's timeline, both retire services and the
close-early sheet's preview all call it, so the preview, the success state and
the timeline cannot disagree about a cycle's net. See
[us-119 — Retire the PMCC short call](../features/us-119-retire-pmcc-short-call.md).

The fifth is **closing the PMCC by selling the LEAPS** (us-120), the only PMCC
event that sets `final_pnl`. The `LEAPS_CLOSE` sale is a **settlement**, not a
contribution: the ledger skips it, so the basis the position closed at is the
basis it held before the sale ($8.50 / share for XYZ) and every recomputed
read surface stays frozen at the close. The pure `settlePmccClose`
(`costbasis.ts`) realizes the sale against that basis — `finalPnl = sale × 100 ×
contracts − fees − basisTotal` — for both the service and the sheet's preview,
and the terminal `PMCC_LEAPS_CLOSED` snapshot carries it. See
[us-120 — Close a PMCC by selling the LEAPS](../features/us-120-close-pmcc-position.md).

The sixth is **recording the short call's assignment** (us-111). Two settlements close the
position, and both realize against the pre-assignment basis the way the US-120 sale does:

- exercising the LEAPS;
- selling the LEAPS and buying shares to deliver.

The third settlement, buying shares to deliver and keeping the LEAPS, **raises** the basis by the
cover (share price − strike). The cover is recorded on the `SHORT_CALL_ASSIGNED` leg as a
short-side debit. The new legs `LEAPS_EXERCISED` and `ASSIGNMENT_COVER` are settlement legs like
`LEAPS_CLOSE`, so the ledger skips them. The pure `settlePmccAssignment` (`costbasis.ts`) computes
every figure for both the service and the sheet. See
[us-111 — Record a PMCC short call assignment](../features/us-111-pmcc-short-call-assignment.md).

<!-- /generated -->

<!-- generated:from us-4,us-5,us-6,us-7,us-8,us-8-pct-fix,us-10,us-11,us-12,us-14,us-16,us-33,us-101,us-103,us-104,us-105,us-115,us-119,us-120,us-111,us-126 -->

## Key decisions

### Append-only snapshots, most recently recorded wins

- **Decision:** Every basis-changing event inserts a new row; the opening
  snapshot is never updated. The current row is the most recently recorded
  one (`ORDER BY rowid DESC LIMIT 1`).
- **Why:** Free audit trail; matches the immutable leg-pair pattern;
  because rows are only appended, `rowid` order is recording order and the
  current row is always retrievable without a tie.
- **ADR:** [append-only-cost-basis-snapshots](../architecture/02-adrs/append-only-cost-basis-snapshots.md)
- **Driven by:** [us-4 — Close a CSP early](../features/us-4-close-csp.md),
  [us-126 — Current basis is the most recently recorded](../features/us-126-current-basis-recording-order.md)

### The current snapshot is chosen by recording order, not by `snapshot_at`

- **Decision:** `getPosition`'s `GET_QUERY` and `listPositions`'
  `LIST_QUERY` join the snapshot returned by `latestSnapshotSubquery()` —
  `ORDER BY rowid DESC LIMIT 1` per position. `snapshot_at` takes no part in
  choosing it, and what `snapshot_at` holds is unchanged. The wheel and PMCC
  writers are unchanged: the wheel writers chain from
  `getPosition(...).costBasisSnapshot`, which is now the row recorded just
  before; every PMCC snapshot is already a full ledger recompute.
- **Why:** Each wheel writer reads the row recorded just before it and its
  delta is additive, so recording order is the true order of the chain; for
  the PMCC the most recently recorded row is the full recomputed ledger.
  `rowid` never ties and needs no migration. A terminal snapshot is always
  the last recorded row (every terminal writer closes the position), so it
  also supersedes US-120's `(final_pnl IS NOT NULL) DESC` same-day term.
  Rejected: `created_at DESC` (ties), recomputing the wheel from legs (no
  wheel ledger engine), fixing `makeSnapshotAt` (a backdated leg has no
  "right" time), an explicit `seq` column (a migration plus nine writers).
- **Risk:** `rowid` is recording order only while rows are never rewritten.
  The table has no `INTEGER PRIMARY KEY`, so `VACUUM` (or a dump/restore
  that reorders rows) may renumber rowids. The app never runs `VACUUM`; a
  story that adds it must keep rowid order or add an explicit sequence.
- **ADR:** [append-only-cost-basis-snapshots](../architecture/02-adrs/append-only-cost-basis-snapshots.md)
- **Driven by:** [us-126 — Current basis is the most recently recorded](../features/us-126-current-basis-recording-order.md)

### History reads in trade-date order, recording order within a day

- **Decision:** `GET_ALL_SNAPSHOTS_QUERY` orders by
  `SNAPSHOT_HISTORY_ORDER` = `substr(snapshot_at, 1, 10) ASC, rowid ASC`.
  Both order rules live in `src/main/services/snapshot-order-sql.ts`, beside
  `active-leg-sql.ts`, and every read of the table uses them.
- **Why:** The trader reads history as a timeline, so days are in trade-date
  order; inside a day the journal knows no fill time, only entry order. The
  first ten characters of `snapshot_at` are the trade date written
  literally (not an instant), so `substr` reads it exactly; SQLite's `date()`
  would reinterpret the local clock time as UTC. One module stops the two
  current-snapshot readers from drifting apart.
- **Driven by:** [us-126 — Current basis is the most recently recorded](../features/us-126-current-basis-recording-order.md)

### Cost-basis math lives in a pure engine

- **Decision:** All basis math lives in `src/main/core/costbasis.ts` as pure
  functions; services pass in plain values and persist the result.
- **Why:** Keeps core logic DB- and broker-free and unit-testable; matches
  the lifecycle engine boundary rule.
- **Driven by:** [us-12 — Roll an open CSP out](../features/us-12-roll-csp.md)

### `pnl_percentage` is derived, not stored

- **Decision:** Store only `final_pnl`; recompute percentage on display.
- **Why:** Derivable from `final_pnl / total_premium_collected`. Avoids a
  redundant column and a migration.
- **Driven by:** [us-4 — Close a CSP early](../features/us-4-close-csp.md)

### Rolls carry basis forward via net credit/debit — branches on `legType` and strike change

- **Decision:** `calculateRollBasis` takes a required `legType: 'CSP' | 'CC'`
  discriminator plus optional `prevStrike` / `newStrike` (required when
  `legType === 'CSP'`). Three formulas, picked by branching on `legType`
  and whether the strike moved:
  - **CC roll (any strike):** `basisPerShare = prevBasisPerShare − (net × contracts × 100) / (positionContracts × 100)` (prorated across held shares; requires `positionContracts`)
  - **CSP roll, same strike:** `basisPerShare = prevBasisPerShare − net`
  - **CSP roll, different strike:**
    `basisPerShare = prevBasisPerShare + (newStrike − prevStrike) − net`

  where `net = newPremium − costToClose` (positive = credit, negative =
  debit). `totalPremiumCollected` always advances by
  `prevTotalPremiumCollected + net × contracts × 100` regardless of branch.

- **Why:** Credit reduces basis, debit raises it. For a CSP, the assignment
  obligation IS the strike — when rolling down from $50 → $47, the future
  liability drops by $3/share and basis must reflect that **immediately**,
  not just at assignment. Ignoring the strike delta on a CSP roll-down
  produces a materially wrong intermediate basis (e.g., $47.70 instead of
  $44.70 in the US-16 scenario). CC strike changes don't move basis because
  the shares are already held — the cost was sealed at assignment time.
- **Driven by:** [us-12 — Roll an open CSP out](../features/us-12-roll-csp.md),
  [us-14 — Roll an open CC](../features/us-14-roll-cc.md),
  [us-16 — Sequential roll basis fix](../features/us-16-cost-basis-sequential-rolls.md)

### Same engine function powers both CSP and CC rolls

- **Decision:** `calculateRollBasis` is the single entry point. The CC roll
  service (`rollCcPosition`) calls it with `legType: 'CC'` and omits the
  strike fields; the CSP roll service (`rollCspPosition`) calls it with
  `legType: 'CSP'` plus `prevStrike` / `newStrike`. No `calculateCcRollBasis`
  exists.
- **Why:** The net-credit/debit math is shared; only the strike-delta branch
  differs. Duplicating the function would split a clean shared formula
  across two callers.
- **Driven by:** [us-14 — Roll an open CC](../features/us-14-roll-cc.md),
  [us-16 — Sequential roll basis fix](../features/us-16-cost-basis-sequential-rolls.md)

### Expiration returns 100% of premium — not a `calculateCspClose` with `closePrice=0`

- **Decision:** A dedicated `calculateCspExpiration({ openPremiumPerContract,
contracts })` returns `finalPnl = openPremium × contracts × 100` and a
  literal `pnlPercentage = "100.0000"`.
- **Why:** Worthless expiration is the simplest possible terminal event —
  no close price. Reusing `calculateCspClose` with `closePrice=0` would
  distort the percentage math; keeping `pnlPercentage` explicit avoids
  future confusion.
- **Driven by:** [us-5 — Record CSP expiration](../features/us-5-record-csp-expiration.md)

### Assignment basis nets each roll chain in the service, then walks the engine

- **Decision:** `assignCspPosition` (service layer) groups the position's
  ROLL_FROM/ROLL_TO leg pairs by `roll_chain_id`, computes a **net premium
  per chain** (`ROLL_TO.premium − ROLL_FROM.premium`, signed), and passes
  synthetic `legRole: 'ROLL_NET'` entries to `calculateAssignmentBasis`
  alongside the original `CSP_OPEN` leg. The engine then walks
  `CSP_OPEN + ROLL_NET[]`, subtracting each `premiumPerContract` from
  `strike` to produce `basisPerShare`, `totalPremiumCollected`,
  `sharesHeld`, and a `premiumWaterfall`.
- **Why:** The earlier implementation fed gross `ROLL_TO` premiums to the
  engine without deducting the `ROLL_FROM` cost-to-close, **understating
  the basis** (e.g., $46.50 instead of the correct $47.30 on a $50 CSP
  with $2.00 open premium and a $0.70 net-credit roll). Grouping by chain
  belongs in the service — the engine stays free of roll-pair knowledge
  and remains a leaf with no DB queries.
- **Driven by:** [us-6 — Record CSP assignment](../features/us-6-record-csp-assignment.md),
  [us-16 — Sequential roll basis fix](../features/us-16-cost-basis-sequential-rolls.md)

### Premium waterfall = one net line per roll, plus the CSP open

- **Decision:** The waterfall renders one entry per `roll_chain_id`:
  `"Roll #N credit: $X"` or `"Roll #N debit: $X"`, never two separate
  ROLL_FROM/ROLL_TO lines. `AssignmentBasisLeg` carries an optional
  `label?: string`; the engine uses `leg.label ?? LEG_ROLE_LABEL[leg.legRole]
?? leg.legRole` so the service controls the per-roll display string while
  the engine stays string-format-free.
- **Why:** The AC and assignment-summary mockup both show one line per
  roll. Storing roll-index labelling in the service avoids teaching the
  engine about chain ordering.
- **Driven by:** [us-16 — Sequential roll basis fix](../features/us-16-cost-basis-sequential-rolls.md)

### CC premium reduces basis the same way a roll credit does

- **Decision:** `calculateCcOpenBasis` reduces `prevBasisPerShare` by the CC
  income prorated across all held shares
  (`(ccPremiumPerContract × contracts × 100) / (positionContracts × 100)`)
  and adds `ccPremium × contracts × 100` to
  `totalPremiumCollected`. The new snapshot leaves `final_pnl` `null` — the
  wheel is still in flight.
- **Why:** A covered call is a credit, just like a roll. Folding it into
  `calculateAssignmentBasis` would conflate two distinct events.
- **Driven by:** [us-7 — Open covered call](../features/us-7-open-covered-call.md)

### CC close does NOT write a new snapshot

- **Decision:** `calculateCcClose` returns `ccLegPnl = (openPremium −
closePrice) × contracts × 100` (4 dp), but the service does not insert a
  new `cost_basis_snapshots` row. The existing CC_OPEN snapshot remains the
  current snapshot, and `ccLegPnl` is returned in the IPC envelope only.
- **Why:** The CC_OPEN snapshot already reflects the CC premium reduction;
  closing the short call does not reverse that. The wheel is still ACTIVE
  and the position has no final P&L. Persisting `ccLegPnl` against the
  position would be incorrect for a still-open wheel. CC expiration
  follows the same rule — no snapshot is written.
- **Driven by:** [us-8 — Close a covered call early](../features/us-8-close-covered-call-early.md)

### Call-away uses effective basis directly — premium is not re-added

- **Decision:** `calculateCallAway({ ccStrike, basisPerShare, contracts,
positionOpenedDate, fillDate })` computes
  `finalPnl = (ccStrike − basisPerShare) × sharesHeld`. The formula never
  re-adds `totalPremiumCollected` because every premium collected across
  the wheel — CSP open, every roll credit, the CC premium — is already
  baked into `basisPerShare`. The same engine call also returns
  `capitalDeployed`, `cycleDays` (calendar days from
  `positionOpenedDate` to `fillDate`), and an `annualizedReturn` that
  falls back to `'0.0000'` when `cycleDays <= 0`.
- **Why:** Re-adding premium would double-count the credit that's
  already reduced the basis row by row. The story's Technical Notes
  spell this out, and the engine wraps it so the call-away service stays
  thin.
- **Driven by:** [us-10 — Record shares called away](../features/us-10-call-away.md)

### Call-away writes a final snapshot — phase becomes WHEEL_COMPLETE

- **Decision:** Call-away inserts a new `cost_basis_snapshots` row that
  carries the prior `basis_per_share` and `total_premium_collected`
  unchanged and populates `final_pnl`. The position row flips to
  `phase = 'WHEEL_COMPLETE'`, `status = 'CLOSED'`, and
  `closed_date = fillDate` (the CC expiration). The existing CC_OPEN
  snapshot is not mutated.
- **Why:** Snapshots are append-only history — the terminal row records
  the final cycle P&L without rewriting the in-flight CC_OPEN basis row.
  `WHEEL_COMPLETE` carries the domain meaning that the wheel cycle has
  closed cleanly via assignment-out, distinct from any other terminal
  label.
- **Driven by:** [us-10 — Record shares called away](../features/us-10-call-away.md)

### Running basis per leg is a renderer derivation, not engine math

- **Decision:** A renderer pure helper
  `deriveRunningBasis(legs, snapshots)` walks legs in `fill_date ASC`
  order while advancing a pointer through the snapshots, recording the
  last seen `basis_per_share` against each leg as `runningCostBasis`.
  Same-day chains (e.g. assign + open CC on the same date) are sequenced
  so the day's n-th eligible leg takes the day's n-th snapshot and earlier
  rows keep their own basis. CC_CLOSE legs — which write no snapshot —
  simply carry forward. Since us-126 the snapshots are **stable-sorted by
  trade date only** (`snapshotEventDate`), so within a day they keep the
  order `positions:get` sent — recording order; the clock time in
  `snapshotAt` orders nothing.
- **Why:** Reconstructing "basis as of this leg row" is a display
  concern, not business logic; placing it in `src/renderer/src/lib/`
  alongside `format.ts` keeps the backend service free of presentation
  logic. The algorithm is O(n+m), needs no look-ahead, and matches the
  existing renderer `lib/` pure-helper pattern. Sorting by the full
  `snapshotAt` put a roll recorded the next morning ahead of the covered
  call it rolled; sorting by date only keeps days in order even when a
  caller passes them unsorted.
- **Driven by:** [us-11 — Wheel leg-chain display](../features/us-11-leg-history.md),
  [us-126 — Current basis is the most recently recorded](../features/us-126-current-basis-recording-order.md)

### The open covered call is a `CC_OPEN` or a `ROLL_TO` call

- **Decision:** `openCoveredCallLeg(activeLeg)` in
  `src/shared/covered-call-leg.ts` returns the active leg when it is a
  `CALL` opened by `CC_OPEN` or `ROLL_TO`, otherwise `null`.
  `recordCallAwayPosition`, `closeCoveredCallPosition` and the detail
  page's Close Early and Call-Away sheets (`usePositionDetailSheets`) all
  read the open covered call through it.
- **Why:** After a covered-call roll the active leg is the `ROLL_TO` call.
  The services accepted only `CC_OPEN`, so the sheets opened on the
  replaced call and both services rejected it with `no_cc_open_leg`. One helper shared by
  main and renderer keeps the services and the sheets on the same rule.
- **Driven by:** [us-126 — Current basis is the most recently recorded](../features/us-126-current-basis-recording-order.md)

### Unrealized P&L for open option legs lives in the engine

- **Decision:** `computeUnrealizedPnl({ entryPremium, currentMid, contracts })`
  is a pure function in `src/main/core/costbasis.ts` that returns `{ pnl,
pnlPercent, maxProfit }` as 4-dp decimal strings. The renderer imports
  the engine directly (allowed — `src/main/core/` is a leaf with no DB or
  Electron imports) so the live-quote loop can recompute on every snapshot
  without an IPC round-trip.
- **Why:** Keeps the engine convention of decimal-string returns and
  `ROUND_HALF_UP` rounding for every money calculation. The same engine
  owns realized basis math and unrealized P&L math, so the two stay in
  sync (e.g. `maxProfit = entryPremium × contracts × 100` matches the
  CSP-expiration `finalPnl` formula). The sign convention — positive when
  the option has decayed below the entry premium — matches how traders
  read the wheel.
- **Driven by:** [us-33 — Live option mid + unrealized P&L](../features/us-33-option-mid-pnl.md)

### Profit target: hard-coded default + per-position nullable override

- **Decision:** `DEFAULT_PROFIT_TARGET_PERCENT = 50` is a constant in
  `src/main/core/profit-target.ts`. `positions.profit_target_percent`
  (nullable INTEGER, added by migration `005`) holds the per-position
  override. `resolveProfitTarget(override: number | null)` returns the
  override when non-null, else the default — the check is `=== null`, not
  falsy-coalescing, so an explicit `0` is preserved as a real override.
- **Why:** No story currently describes the UX for setting a global
  default, so a constant satisfies every AC today and a future settings
  UI swaps the constant in one place. The per-position override covers
  the "AAPL has a per-position profit target of 25%" scenario without
  introducing an `app_settings` table. The strict `=== null` check is a
  load-bearing detail — `||` would silently treat `0` as "use default".
- **Driven by:** [us-33 — Live option mid + unrealized P&L](../features/us-33-option-mid-pnl.md)

### Previews are computed client-side

- **Decision:** Close P&L, roll net credit/debit (CSP and CC), the CC
  strike-vs-basis guardrail, and the CC close P&L preview are all computed
  in the React form as the user types — no IPC round-trip until submit.
- **Why:** All inputs are already local; instant feedback; no debounce
  needed. The CC guardrail is a non-blocking UX aid, not a business rule.
- **Driven by:** [us-4 — Close a CSP early](../features/us-4-close-csp.md),
  [us-12 — Roll an open CSP out](../features/us-12-roll-csp.md),
  [us-14 — Roll an open CC](../features/us-14-roll-cc.md),
  [us-7 — Open covered call](../features/us-7-open-covered-call.md),
  [us-8 — Close a covered call early](../features/us-8-close-covered-call-early.md)

### CC close % framing: "% of max profit captured" (tastytrade convention)

- **Decision:** The renderer `CcPnlPreview` shows the profit-branch
  percentage as `(openPremium − closePrice) / openPremium × 100` labelled
  `"% of max"`; the loss branch shows
  `(closePrice − openPremium) / openPremium × 100` labelled
  `"% above open"`. This is the canonical % framing for any CC P&L
  display, even though the math lives in the renderer rather than the
  engine.
- **Why:** "% of max profit captured" is the industry-standard,
  tastytrade-popularised framing wheel traders use to apply the
  50%-of-max close rule. The earlier formula
  (`closePrice / openPremium × 100`, "% of premium returned") produces
  the same value only at the exact 50% midpoint and would silently
  display a wrong number anywhere else.
- **Driven by:** [us-8 — Close a covered call early](../features/us-8-close-covered-call-early.md)

### One pure `calculatePmccOpeningDebit`, shared by service, preview, list and detail

- **Decision:** PMCC opening math lives in one pure function in
  `src/main/core/costbasis.ts`. The service uses it to build the snapshot;
  the renderer's `PmccCashFlows` preview imports it directly (as
  `PositionCard` imports `computeUnrealizedPnl`); list and detail recompute
  the initial net debit from the legs' fills and fees through it. A
  `money4(value)` helper owns the "4-dp TEXT money" convention across the
  module.
- **Why:** The AC pins five numbers, and two implementations would drift.
  Recomputing from the legs also avoids the rounding loss of a per-share
  basis (see [PMCC open](#pmcc-open-us-101)).
- **ADR:** [shared-pure-pmcc-opening-debit](../architecture/02-adrs/shared-pure-pmcc-opening-debit.md)
- **Driven by:** [us-101 — Open a PMCC position](../features/us-101-open-pmcc-position.md)

### PMCC opening snapshot follows US-103's ledger convention

- **Decision:** The `PMCC_OPEN` snapshot stores `basis_per_share` as the
  initial net debit per share (fees included) and `total_premium_collected`
  as the short credit after short-leg fees.
- **Why:** US-103's running PMCC basis must reproduce the fee-inclusive
  $2,302.00 without adding fees a second time, and it defines
  `total_premium_collected` as short credits after fees. Writing the first
  row in that convention let US-103 extend the chain rather than migrate it.
  Since US-103 the row is written by `appendPmccSnapshot`
  (`triggerEvent: 'PMCC_OPEN'`), which produces the same values.
- **ADR:** [pmcc-opening-snapshot-ledger-convention](../architecture/02-adrs/pmcc-opening-snapshot-ledger-convention.md)
- **Driven by:** [us-101 — Open a PMCC position](../features/us-101-open-pmcc-position.md),
  [us-103 — PMCC cost basis](../features/us-103-pmcc-cost-basis.md)

### Per-leg fees live on the leg, not the snapshot

- **Decision:** Migration `017_add_leg_fees.sql` adds
  `legs.fees TEXT NOT NULL DEFAULT '0.0000'` (dollars, 4 dp, never
  negative). Wheel legs keep the default; the wheel never writes fees.
- **Why:** US-103 needs each fee counted once, attached to its own leg, and
  US-119 records fees on the buyback. A snapshot-level fees field would lose
  per-leg attribution; folding fees into the fill price would break "actual
  fill as recorded".
- **ADR:** [per-leg-fees-on-legs-table](../architecture/02-adrs/per-leg-fees-on-legs-table.md)
- **Driven by:** [us-101 — Open a PMCC position](../features/us-101-open-pmcc-position.md)

### PMCC basis is a replay of signed cash, not a prev-snapshot delta

- **Decision:** `calculatePmccLedger` in `src/main/core/costbasis.ts` folds
  a list of signed per-share contributions (`side`, `cashPerShare`,
  `contracts`, `fees`). It never sees legs, leg roles or strikes. It is not
  an extension of `calculateRollBasis`.
- **Why:** The story's formula — long debits plus fees, minus short credits,
  plus or minus roll nets — is "sum the signed cash". Signing by action at
  the boundary means one rule covers an opening debit, an opening credit, a
  buyback, a short roll and a LEAPS roll, with no `kind` switch in the
  engine. Because strike never enters the fold, "no strike-delta term on a
  LEAPS roll" holds by construction. The wheel's `calculateRollBasis` is a
  delta from the previous snapshot; the PMCC ledger replays every fill.
- **ADR:** [pure-pmcc-ledger-engine](../architecture/02-adrs/pure-pmcc-ledger-engine.md)
- **Driven by:** [us-103 — PMCC cost basis](../features/us-103-pmcc-cost-basis.md)

### Side comes from the leg role, sign comes from the action

- **Decision:** `buildPmccContributions` (service layer,
  `src/main/services/pmcc-ledger.ts`) maps each PMCC leg role to a side
  through an exhaustive `Record<PmccLegRole, PmccLedgerSide>` (`LEAPS_*` →
  `LONG`, `SHORT_CALL_*` → `SHORT`). It signs the cash by action: `BUY` pays
  out, `SELL` receives, and `EXPIRE` / `ASSIGN` / `EXERCISE` contribute zero.
  A roll chain becomes **one** contribution of `Σ BUY − Σ SELL`, on the
  `LONG` side when its `ROLL_FROM` is a `SELL` (closing the LEAPS), else
  `SHORT`. A non-PMCC role is skipped with a WARN.
- **Why:** A short-call buyback and a LEAPS purchase are both `BUY CALL`, so
  the side cannot come from action or strike. Every PMCC event is cash with
  a direction, so the sign must come from action. With an exhaustive record,
  a new PMCC role that has no side fails to compile.
- **ADR:** [pmcc-contributions-by-role-and-action](../architecture/02-adrs/pmcc-contributions-by-role-and-action.md)
- **Driven by:** [us-103 — PMCC cost basis](../features/us-103-pmcc-cost-basis.md)

### One shared roll-chain helper nets by action

- **Decision:** `groupRollChains` in `src/main/services/roll-chains.ts`
  replaced the private `groupRollsByChain` in `assignCspPosition`. It nets
  each chain as `Σ SELL − Σ BUY` premiums (positive = credit). The wheel
  assignment service and the PMCC ledger both use it.
- **Why:** For a wheel roll, `ROLL_TO − ROLL_FROM` and `SELL − BUY` are the
  same number, so the move does not change wheel behaviour. Netting by
  action is also correct for the inverted LEAPS roll (`ROLL_FROM` = SELL,
  `ROLL_TO` = BUY). US-16 had asked for the helper to be shared once a
  second consumer arrived, and the PMCC ledger is that consumer.
- **ADR:** [shared-roll-chain-helper](../architecture/02-adrs/shared-roll-chain-helper.md)
- **Driven by:** [us-103 — PMCC cost basis](../features/us-103-pmcc-cost-basis.md),
  [us-16 — Sequential roll basis fix](../features/us-16-cost-basis-sequential-rolls.md)

### `appendPmccSnapshot` is the one writer, inside the caller's transaction

- **Decision:** Every PMCC leg event inserts its legs and then calls
  `appendPmccSnapshot(db, positionId, { triggerEvent, eventDate, now })`
  inside its own `db.transaction(...)`; a terminal trigger also passes
  `finalPnl` (us-120). The writer re-reads the legs,
  recomputes the ledger and inserts one snapshot. It opens no transaction
  of its own. `createPmccPosition` uses it for the `PMCC_OPEN` row.
- **Why:** The story requires the recalculation to share the transaction of
  the triggering leg event, so a failure leaves neither a leg nor a
  snapshot. With one writer, US-104/105/115/119/120 cannot restate the formula
  or the column mapping. If the writer owned the transaction it would nest a
  savepoint and hide the atomicity contract.
- **ADR:** [pmcc-snapshot-single-writer-in-caller-transaction](../architecture/02-adrs/pmcc-snapshot-single-writer-in-caller-transaction.md)
- **Driven by:** [us-103 — PMCC cost basis](../features/us-103-pmcc-cost-basis.md),
  [us-120 — Close a PMCC by selling the LEAPS](../features/us-120-close-pmcc-position.md)

### PMCC display figures are recomputed from legs; snapshots are the audit chain

- **Decision:** `getPosition` returns `pmccLedger` and `listPositions`
  returns `basisPerShare` / `basisTotal` on `PmccListSummary`. Both rebuild
  them from the legs on every read (`pmccLedgerFromLegs`), not from the
  latest snapshot. Snapshots remain the per-event audit chain, which US-109
  will render.
- **Why:** A rounded per-share basis drifts when multiplied back to a total
  (3 contracts with $0.01 fees per leg → `6900.0200`). Recomputing from the
  fills also keeps the drawer correct after a direct SQL import, or when a
  consumer story forgets to write a snapshot. Tests check that the newest
  snapshot's `basis_per_share` matches the ledger after every event.
- **ADR:** [pmcc-ledger-recomputed-from-legs](../architecture/02-adrs/pmcc-ledger-recomputed-from-legs.md)
- **Driven by:** [us-103 — PMCC cost basis](../features/us-103-pmcc-cost-basis.md)

### `Effective share cost` anchors on the newest long-side BUY

- **Decision:** `effectiveShareCost = currentLongStrike + basisPerShare`.
  `currentLongStrike` is the strike of the newest long-side BUY leg: the
  `LEAPS_OPEN` at entry, then the `ROLL_TO` of the latest LEAPS roll. A
  short roll's BUY half does not count.
- **Why:** The story says a LEAPS strike change surfaces through the
  effective-share-cost line, not through the basis. Anchoring on the newest
  long BUY re-anchors the line after a LEAPS roll ($104.30 in the fixture)
  with no extra rule.
- **ADR:** [pmcc-effective-share-cost-anchors-on-newest-long-buy](../architecture/02-adrs/pmcc-effective-share-cost-anchors-on-newest-long-buy.md)
- **Driven by:** [us-103 — PMCC cost basis](../features/us-103-pmcc-cost-basis.md)

### PMCC trigger-event vocabulary is owned by US-103

- **Decision:** `PmccTriggerEvent` (`src/main/schemas.ts`) is a Zod enum:
  `PMCC_OPEN`, `PMCC_SHORT_OPEN`, `PMCC_SHORT_EXPIRED`, `PMCC_SHORT_CLOSED`,
  `PMCC_SHORT_ROLL`, `PMCC_LEAPS_ROLL`, and since us-120 `PMCC_LEAPS_CLOSED`
  (the one value of `PmccTerminalTriggerEvent`; its name is an assumption
  pending product-owner confirmation). `TriggerEvent` is the wheel values
  plus these. The four reserved PMCC leg roles (`SHORT_CALL_CLOSE`,
  `SHORT_CALL_EXPIRED`, `LEAPS_CLOSE`, `SHORT_CALL_ASSIGNED`) entered
  `LegRole` at the same time. No migration was needed, because neither
  column has a CHECK constraint.
- **Why:** The `trigger_event` column has no CHECK, so letting each consumer
  story coin its own name would guarantee drift. US-104 passes
  `'PMCC_SHORT_ROLL'`; it does not define it.
- **Driven by:** [us-103 — PMCC cost basis](../features/us-103-pmcc-cost-basis.md)

### A PMCC short roll records basis only through `appendPmccSnapshot`

- **Decision:** `rollPmccShortCallPosition` inserts the `ROLL_FROM` BUY /
  `ROLL_TO` SELL pair and then calls
  `appendPmccSnapshot(db, positionId, { triggerEvent: 'PMCC_SHORT_ROLL', eventDate: fillDate, now })`
  inside one `db.transaction()`. It returns the recomputed `ledger` on the
  IPC result so the success state needs no refetch.
- **Why:** US-14's roll shape with US-103's writer in place of
  `calculateRollBasis` — the story says it "must not compute a basis of its
  own". A failed snapshot write rolls the two legs back.
- **Driven by:** [us-104 — Roll a PMCC short call](../features/us-104-roll-pmcc-short-call.md),
  [us-103 — PMCC cost basis](../features/us-103-pmcc-cost-basis.md)

### The post-roll effective-share-cost warning is renderer-side and advisory

- **Decision:** The roll sheet computes the post-roll basis and effective
  share cost with pure helpers in `src/renderer/src/lib/pmcc-roll.ts` and
  shows a warning (`AlertBox variant="warning"`) when the replacement strike
  is below the post-roll effective share cost. It never disables confirm,
  and it renders only once the roll is valid.
- **Why:** The story calls the warning "advisory only — never blocks
  confirm" (ADR `soft-client-side-warnings`), the PMCC analogue of
  `RollCcForm`'s below-basis nudge. The figure is a preview; the recorded
  basis still comes from the main-process ledger.
- **Driven by:** [us-104 — Roll a PMCC short call](../features/us-104-roll-pmcc-short-call.md)

### A LEAPS roll writes the inverted pair through the same writer; no flag downstream

- **Decision:** `positions:roll-pmcc-leaps` records `ROLL_FROM` SELL (the
  open LEAPS @ proceeds) / `ROLL_TO` BUY (the replacement @ debit) and calls
  `appendPmccSnapshot('PMCC_LEAPS_ROLL')` in the same transaction, through
  `recordPmccRoll` (`src/main/services/pmcc-roll-record.ts`) — now the one
  write path for both PMCC rolls. Nothing downstream needs to know which kind
  of roll it was: `groupRollChains` nets by action, the ledger classifies a
  chain whose `ROLL_FROM` is a SELL as the long side, and `currentLeapsLeg`
  picks its `ROLL_TO` as the open LEAPS.
- **Why:** The story lets US-103 own the formula, the LEAPS-cost-to-date
  line, the single net history row and the re-anchoring. Recording the sale
  as `LEAPS_CLOSE` + a new `LEAPS_OPEN` would break linked-pair storage and
  the chain netting built for this case.
- **Driven by:** [us-105 — Roll the PMCC LEAPS](../features/us-105-roll-pmcc-leaps.md),
  [us-103 — PMCC cost basis](../features/us-103-pmcc-cost-basis.md)

### The LEAPS roll's two advisories are renderer-side

- **Decision:** The LEAPS roll sheet warns (`AlertBox warning`) when the
  post-roll effective share cost — re-anchored on the **replacement** strike
  — rises above the open short strike, and notes (`AlertBox info`) when the
  replacement expires before the current LEAPS but still outlasts the short.
  Neither disables confirm; a debit roll is the normal case.
- **Why:** The story calls both advisory (ADR `soft-client-side-warnings`).
  Shortened coverage is legitimate as long as the short stays covered, which
  is why there is no "on or after current" rule in the engine.
- **Driven by:** [us-105 — Roll the PMCC LEAPS](../features/us-105-roll-pmcc-leaps.md)

### A ledger preview projects dollar totals through `projectPmccLedger`

- **Decision:** `projectPmccLedger({ ledger, leapsContracts, longStrike,
contributions })` in `src/main/core/costbasis.ts` adds contributions to the
  current ledger's `leapsCostTotal` / `shortCreditsTotal` and derives every
  other figure through the private `ledgerFromTotals`, which
  `calculatePmccLedger` is now refactored onto (its output is unchanged). The
  sell-short sheet's "from" figures are `detail.pmccLedger`; its "to" figures
  are `projectPmccLedger` over the projected leg's contribution.
- **Why:** The story requires the preview to come from US-103's function
  called with the projected leg. 4-dp dollars sum exactly, so the preview
  equals the snapshot the service then writes for any contracts and fees —
  asserted as `project(calculate(a), b) == calculate(a ++ b)` in
  `costbasis.property.test.ts`. The roll helpers' per-share rebuild loses the
  LEAPS cost (needed for premium recovered) and rounds; a projected-ledger IPC
  read would be a round trip per keystroke. Rewriting
  `pmccPostRollEffectiveCost` / `pmccLeapsPostRoll` over it is noted as
  follow-up, not done.
- **Driven by:** [us-115 — Sell a subsequent PMCC short call](../features/us-115-sell-subsequent-pmcc-short-call.md),
  [us-103 — PMCC cost basis](../features/us-103-pmcc-cost-basis.md); see
  [pure-pmcc-ledger-engine](../architecture/02-adrs/pure-pmcc-ledger-engine.md)

### A subsequent short records basis only through `appendPmccSnapshot`

- **Decision:** `sellPmccShortPosition` inserts one `SHORT_CALL_OPEN` SELL leg
  with `insertLegRow` and calls `appendPmccSnapshot(db, positionId,
{ triggerEvent: 'PMCC_SHORT_OPEN', eventDate: fillDate, now })` in one
  `db.transaction()`, returning the recomputed `ledger` (and `cycleNumber`).
- **Why:** The same single-writer pattern as both PMCC rolls; the service
  computes no basis of its own. A failed snapshot rolls the leg back.
- **Driven by:** [us-115 — Sell a subsequent PMCC short call](../features/us-115-sell-subsequent-pmcc-short-call.md)

### The sale's advisory uses the post-sale effective share cost, as the roll does

- **Decision:** The gold advisory shows when `pmccStrikeShortfall(strike,
effectiveAfter)` is non-null — strike strictly below the effective share
  cost **after this sale** — with US-104's sentence moved to a shared
  `shortfallWarningText({ …, event: 'roll' | 'sale' })`. At or above the line
  the preview shows a green `Strike $X is +$Y above your effective share cost`
  (`+$0.00` at the line). Confirm stays enabled.
- **Why:** The story says "US-104's wording, reused". A threshold against the
  pre-sale cost was rejected because the sell and roll sheets would then
  disagree about the same strike.
- **Driven by:** [us-115 — Sell a subsequent PMCC short call](../features/us-115-sell-subsequent-pmcc-short-call.md),
  [us-104 — Roll a PMCC short call](../features/us-104-roll-pmcc-short-call.md)

### Retiring a PMCC short records basis only through `appendPmccSnapshot`

- **Decision:** Both retire services build the terminal leg with `retireShort`
  and write it with `recordPmccShortRetirement`
  (`src/main/services/pmcc-short-retire-record.ts`), which runs `insertLegRow`
  and `appendPmccSnapshot` with the outcome's trigger (`PMCC_SHORT_EXPIRED` or
  `PMCC_SHORT_CLOSED`, from `PMCC_SHORT_RETIREMENT`) in one
  `db.transaction()`. The snapshot's `eventDate` is the leg's `fill_date`. The
  expired leg's `EXPIRE` action contributes zero cash; the close leg's `BUY` is
  an ordinary short-side debit, fees included.
- **Why:** The US-103 ledger already signs by action, so no new math is needed
  and only the buyback moves the basis. The single writer keeps a failed
  snapshot from leaving an orphan leg (the e2e aborts the snapshot insert with
  a SQL `RAISE(ABORT)` trigger and checks that nothing was written). No
  migration: both roles and both triggers already existed.
- **Driven by:** [us-119 — Retire the PMCC short call](../features/us-119-retire-pmcc-short-call.md),
  [us-103 — PMCC cost basis](../features/us-103-pmcc-cost-basis.md)

### One cycle fold in `src/main/core/pmcc-cycle.ts`, three consumers

- **Decision:** A pure module owns the per-cycle arithmetic: `cycleNet`,
  `extendCycleNet`, `cycleDaysHeld`, `percentOfMaxCaptured`, `findOpenCycle`
  and `retireCycle`. `buildPmccTimeline` calls `cycleNet` and `cycleDaysHeld`
  (its private `netDollars` is deleted). Both retire services call
  `retireCycle` for their result and INFO log. The renderer's close-early
  preview calls the same `retireCycle` with the projected buyback.
- **Why:** "One fold, three consumers, so the sheet, the success state and the
  timeline cannot disagree about a cycle's net." It lives in `src/main/core/`
  rather than `src/shared/` because it depends on `PmccContribution` /
  `contributionDollars` from `costbasis.ts`, and the renderer already imports
  pure core engines. The preview extends the open cycle's exact 4-dp
  `netTotal` with one contribution, so the cycle's contribution list does not
  need to cross the wire. Computing the preview by hand (`net − cost`) in the
  renderer was rejected as the second copy the story forbids.
- **Driven by:** [us-119 — Retire the PMCC short call](../features/us-119-retire-pmcc-short-call.md)

### The service computes the retired cycle before the write

- **Decision:** `retiredCycleFor` reads the pre-write timeline
  (`getPositionDetail(db, id, { valuationDate: today })`), picks the cycle that
  still holds the open short with `findOpenCycle`, and calls `retireCycle`.
  Both services return it as `cycle: PmccRetiredCycle | null`, alongside the
  leg, the snapshot and the recomputed `ledger`. It is `null` only when no
  unended cycle holds the short.
- **Why:** The success state shows the cycle's outcome and net with no
  refetch, and equals the preview because both run the same function on the
  same inputs. Rebuilding the timeline after the write would be a second full
  fold for the same number. `findOpenCycle` returns only `OPEN` /
  `UNRECORDED` cycles, so an ended cycle can never be retired twice.
- **Driven by:** [us-119 — Retire the PMCC short call](../features/us-119-retire-pmcc-short-call.md)

### `% of max` is measured against the cycle's net credit before retirement

- **Decision:** `max` is the cycle's `netTotal` before the terminal leg
  (opening credit plus or minus roll nets). `percentOfMax = retired net ÷ max
× 100`, and it is `null` when `max ≤ 0` or the retired net is below zero;
  the sheet then shows only the loss. An unrolled cycle is labelled `of max` /
  `of max captured`; a rolled cycle (`rollCount > 0`) shows the same figure as
  `of cycle net credit` / `of cycle net credit captured`. The figure appears
  only in the retire sheets, never in US-109's timeline drawers.
- **Why:** The cycle net is campaign-correct, but on a rolled cycle "of max"
  would read as the premium of the contract being retired. A negative
  percentage of a credit means nothing to a trader. Switching the label on
  `rollCount` keeps every acceptance literal, since those cycles are unrolled.
- **Driven by:** [us-119 — Retire the PMCC short call](../features/us-119-retire-pmcc-short-call.md)

### The LEAPS sale is a settlement leg, not a contribution

- **Decision:** `PmccSettlementLegRole` (`LEAPS_CLOSE`; since us-111 also
  `LEAPS_EXERCISED` and `ASSIGNMENT_COVER`, from `PMCC_SETTLEMENT_ROLE_VALUES`)
  and `PmccBasisLegRole = Exclude<PmccLegRole, PmccSettlementLegRole>`
  (`src/main/core/types.ts`). `PMCC_LEG_SIDE` is keyed by `PmccBasisLegRole`,
  `legContribution` takes only basis legs, and `eventContribution` gives a
  `LEAPS_CLOSE` leg no contribution through `isPmccBasisLeg`. US-109's
  timeline event for the sale carries `fees` and no `contribution`. Closed
  surfaces label the frozen figure the basis **at close** (`Cost basis at close
/ share` in the drawer, `Cost basis at close` on the closed list card).
- **Why:** The AC: "the cost basis at close is still $8.50 per share, because
  the sale is realized against the basis, not folded into it". Under the
  US-103 rule (`LEAPS_CLOSE SELL` = `LONG −salePrice`) XYZ would read a basis of
  −$15.60 after the close. Excluding the role keeps every reader correct with
  no closed-position branch; reading the terminal snapshot instead was
  rejected because every reader would need one. This changes a US-103 rule.
- **ADR:** [pmcc-contributions-by-role-and-action](../architecture/02-adrs/pmcc-contributions-by-role-and-action.md)
- **Driven by:** [us-120 — Close a PMCC by selling the LEAPS](../features/us-120-close-pmcc-position.md),
  [us-103 — PMCC cost basis](../features/us-103-pmcc-cost-basis.md)

### The final P&L settles against the recomputed ledger's `basisTotal`

- **Decision:** `finalPnl = salePricePerShare × 100 × contracts − fees −
ledger.basisTotal`, with the ledger read before the leg is written, from
  one pure `settlePmccClose` that the service and the sheet's preview both
  call. `percentOfBasis` is returned too, and is `null` when `basisTotal ≤ 0`.
  This is campaign accounting: the figure equals the sum of every cash flow,
  not a tax-lot P&L.
- **Why:** The story's note multiplies the latest snapshot's rounded
  `basis_per_share` back up, which drifts, and a seeded or imported PMCC may
  have no snapshot. The ledger equals the latest snapshot by construction.
  One function means the preview cannot disagree with the saved P&L.
- **ADR:** [pmcc-ledger-recomputed-from-legs](../architecture/02-adrs/pmcc-ledger-recomputed-from-legs.md),
  [client-side-pnl-preview](../architecture/02-adrs/client-side-pnl-preview.md)
- **Driven by:** [us-120 — Close a PMCC by selling the LEAPS](../features/us-120-close-pmcc-position.md)

### The terminal snapshot carries `final_pnl`, written last

- **Decision:** `closePmccPosition` appends the `PMCC_LEAPS_CLOSED` snapshot
  through `appendPmccSnapshot` as the last write of its transaction, after the
  leg and the `positions` update. The writer requires `finalPnl` for a
  terminal trigger and forbids it otherwise, typed per trigger through a
  lookup table (`PmccFinalPnlByTrigger`).
- **Why:** One snapshot writer; writing it last lets the storage-failure test
  abort the transaction's last write and prove the leg and the phase change
  rolled back. A hand-written `INSERT`, as US-4 does for the wheel, would be a
  second PMCC writer.
- **ADR:** [pmcc-snapshot-single-writer-in-caller-transaction](../architecture/02-adrs/pmcc-snapshot-single-writer-in-caller-transaction.md)
- **Driven by:** [us-120 — Close a PMCC by selling the LEAPS](../features/us-120-close-pmcc-position.md),
  [us-111 — Record a PMCC short call assignment](../features/us-111-pmcc-short-call-assignment.md)
  (`PMCC_ASSIGNMENT_CLOSED`, the second terminal trigger)

### An assignment's settlement legs leave the ledger; cover and keep's cover rides on the assigned short

- **Decision:**
  - `LEAPS_EXERCISED` and `ASSIGNMENT_COVER` join `LEAPS_CLOSE` in `PMCC_SETTLEMENT_ROLE_VALUES`
    (`src/main/core/types.ts`), the only list of settlement roles. `isPmccBasisLegRole` is
    set-based, so `PMCC_LEG_SIDE` needs no entry for them.
  - The closing settlements write `SHORT_CALL_ASSIGNED` as `ASSIGN` with premium 0, so they add no
    contribution.
  - Cover and keep writes the cover on that leg: the premium is |share price − strike|, the action
    is `BUY` for a debit or `SELL` for a credit, and the fees are the share fees.
    `settlePmccAssignment` returns the same figure as its `contribution`.
- **Why:**
  - The AC records the short "as assigned with a $3.40 per share cover debit".
  - The ledger already signs a contribution by action and sides it by role, so the basis rises with
    no ledger change: $6.55 → $9.95, and cycle 9 nets $1.95 − $3.40 = −$1.45.
  - The STOCK leg is the delivery mechanism. Making it a basis role would put a share purchase in a
    call-only ledger, and the closing settlements would have to exclude it again.
- **ADR:** [pmcc-contributions-by-role-and-action](../architecture/02-adrs/pmcc-contributions-by-role-and-action.md)
- **Driven by:** [us-111 — Record a PMCC short call assignment](../features/us-111-pmcc-short-call-assignment.md)

### An assignment's realized P&L settles against the recomputed ledger's `basisTotal`

- **Decision:** For exercise and sell and cover, `realizedPnl = settlementCash − basisTotal`. The
  service takes `basisTotal` from `PositionDetail.pmccLedger` (`pmccLedgerFromLegs`, read before
  any insert), not from the latest snapshot.
- **Why:** This is US-120's rule. It does not depend on the latest snapshot, which a backdated row
  could make stale (US-126). The exercise figure then equals US-108's max if called by
  construction.
- **ADR:** [pmcc-ledger-recomputed-from-legs](../architecture/02-adrs/pmcc-ledger-recomputed-from-legs.md)
- **Driven by:** [us-111 — Record a PMCC short call assignment](../features/us-111-pmcc-short-call-assignment.md)

<!-- /generated -->

<!-- generated:from us-4,us-5,us-6,us-7,us-8,us-8-pct-fix,us-10,us-11,us-12,us-14,us-16,us-33,us-101,us-103,us-104,us-105,us-115,us-119,us-120,us-111,us-126 -->

## Cost basis on each lifecycle event

Each event inserts one new row into `cost_basis_snapshots` **unless noted
otherwise**. Money values are TEXT, 4 dp, rounded with `ROUND_HALF_UP` via
the `round4` helper.

### CSP open

Not yet documented in extracts. Implementation: `calculateInitialCspBasis` in
`src/main/core/costbasis.ts`.

### CSP close (early buy-to-close)

Formula (per-contract math, scaled to total):

```
finalPnl = (openPremium − closePrice) × contracts × 100
```

Snapshot row written:

| Column                    | Value                                                 |
| ------------------------- | ----------------------------------------------------- |
| `basis_per_share`         | copied from the opening snapshot (unchanged)          |
| `total_premium_collected` | copied from the opening snapshot (unchanged)          |
| `final_pnl`               | `(openPremium − closePrice) × contracts × 100` (4 dp) |
| `annualized_return`       | `NULL` (future story)                                 |
| `snapshot_at`             | `makeSnapshotAt(<event date>)`                        |

Breakeven (`finalPnl = 0`) is classified as `CSP_CLOSED_LOSS`, not profit.
`pnlPercentage` is per-contract: total P&L scales with contracts, percentage
does not.

### CSP expiration (worthless)

Formula:

```
finalPnl       = openPremium × contracts × 100
pnlPercentage  = "100.0000"   (literal constant)
```

Snapshot row written:

| Column                    | Value                                                 |
| ------------------------- | ----------------------------------------------------- |
| `basis_per_share`         | copied from the most recently recorded prior snapshot |
| `total_premium_collected` | copied from the most recently recorded prior snapshot |
| `final_pnl`               | equals `total_premium_collected` (100% captured)      |
| `snapshot_at`             | `makeSnapshotAt(<event date>)`                        |

There is no `+1ms` offset: the expiration row is current because it is
recorded last (`rowid DESC`), not because of its timestamp.

`pnlPercentage` is kept explicit (`"100.0000"`) rather than derived to avoid
future confusion. The expire leg's `premium_per_contract` is `'0.0000'`
(expired worthless) and `fill_price` is `NULL` (no fill ever occurred).

### CSP roll

`calculateRollBasis` is called with `legType: 'CSP'`, `prevStrike`, and
`newStrike`. Let `net = newPremium − costToClose` (positive = credit). The
basis formula branches on whether the strike moved:

```
# Same-strike CSP roll (legacy formula):
basisPerShare = prevBasisPerShare − net

# Different-strike CSP roll (strike-delta formula):
basisPerShare = prevBasisPerShare + (newStrike − prevStrike) − net
```

In both branches:

```
totalPremiumCollected = prevTotalPremiumCollected + net × contracts × 100
```

Option contracts are already per-share, so `netPerShare = net` directly
(a roll with `net = 0.10` reduces basis by $0.10/share). On a debit roll,
`net` is negative, raising basis and reducing `total_premium_collected`.
On a roll-down (e.g., $50 → $47), the `+ (newStrike − prevStrike)` term is
negative, dropping basis by the strike delta — matching the reduced
assignment liability immediately rather than waiting for assignment.

Worked example (US-16 roll-down, $50 → $47, net credit $0.70):

```
prevBasisPerShare = $48.00   (prior basis after earlier same-strike roll)
strike delta      = $47 − $50 = −$3.00
basisPerShare     = $48.00 + (−$3.00) − $0.70 = $44.30
```

Snapshot row written:

| Column                    | Value                                                      |
| ------------------------- | ---------------------------------------------------------- |
| `basis_per_share`         | per branch above (4 dp)                                    |
| `total_premium_collected` | `prevTotalPremiumCollected + net × contracts × 100` (4 dp) |
| `final_pnl`               | `NULL` (position remains open)                             |
| `snapshot_at`             | `makeSnapshotAt(<event date>)`                             |

The position row is **not** updated on a roll — phase stays `CSP_OPEN`,
`status` stays `ACTIVE`. The new ROLL_TO leg becomes the effective open leg.

### CC roll

`calculateRollBasis` is called with `legType: 'CC'` and a required
`positionContracts`. Strike fields are ignored — the shares are already
held, so a CC strike change does not move share basis. Let
`net = newPremium − costToClose` (positive = credit). The per-share
reduction is prorated across all held shares
(`totalShares = positionContracts × 100`):

```
netTotal              = net × contracts × 100
basisPerShare         = prevBasisPerShare − (netTotal / totalShares)
totalPremiumCollected = prevTotalPremiumCollected + netTotal
```

`calculateRollBasis` throws if `positionContracts` is omitted on a CC roll.

Snapshot row written:

| Column                    | Value                                                 |
| ------------------------- | ----------------------------------------------------- |
| `basis_per_share`         | `prevBasisPerShare − (netTotal / totalShares)` (4 dp) |
| `total_premium_collected` | `prevTotalPremiumCollected + netTotal` (4 dp)         |
| `final_pnl`               | `NULL` (position remains open)                        |
| `snapshot_at`             | `makeSnapshotAt(<event date>)`                        |

The position row is **not** updated on a CC roll — phase stays `CC_OPEN`,
`status` stays `ACTIVE`. ROLL_FROM (BUY CALL) and ROLL_TO (SELL CALL) legs
are inserted as a linked pair sharing a new `roll_chain_id`; `instrument_type`
is `'CALL'` for both. The ROLL_TO leg becomes the effective open CC.

### Assignment (CSP_OPEN → HOLDING_SHARES)

The service (`assignCspPosition`) first groups the position's legs by
`roll_chain_id`, ordered by `fill_date`, and computes one synthetic
`ROLL_NET` entry per roll chain:

```
roll #N net = ROLL_TO.premium − ROLL_FROM.premium    (signed)
label       = 'Roll #N credit'  if net >= 0
              'Roll #N debit'   if net <  0
```

It then calls `calculateAssignmentBasis` with the original `CSP_OPEN` leg
plus the `ROLL_NET` entries (no raw `ROLL_TO` or `ROLL_FROM` legs reach the
engine):

```
basisPerShare         = strike − Σ(premiumPerContract)   over CSP_OPEN + ROLL_NET
totalPremiumCollected = Σ(premiumPerContract × leg.contracts × 100)
sharesHeld            = contracts × 100
premiumWaterfall      = [{ label, amount } per CSP_OPEN + ROLL_NET entry]
```

`label` on the waterfall is `leg.label ?? LEG_ROLE_LABEL[leg.legRole] ??
leg.legRole`, so `CSP_OPEN` becomes `'CSP premium'` (via the default
mapping) and each `ROLL_NET` entry carries the service-supplied
`'Roll #N credit'` / `'Roll #N debit'` string. The waterfall is returned by
the engine (not derived in the renderer) so each deduction line can be
rendered individually in the assignment summary card.

Worked example (US-16 AC4 — CSP at $50, $2.00 open, one net-credit roll):

```
CSP_OPEN  premium = $2.00
Roll #1   net     = ROLL_TO ($1.50) − ROLL_FROM ($0.80) = $0.70  → 'Roll #1 credit'
basisPerShare     = $50 − $2.00 − $0.70 = $47.30
```

Snapshot row written:

| Column                    | Value                                                            |
| ------------------------- | ---------------------------------------------------------------- |
| `basis_per_share`         | `strike − Σ(premiumPerContract)` over CSP_OPEN + ROLL_NET (4 dp) |
| `total_premium_collected` | `Σ(premiumPerContract × leg.contracts × 100)` (4 dp)             |
| `final_pnl`               | `NULL` (position still open — phase changes, status `ACTIVE`)    |
| `annualized_return`       | `NULL` (future story)                                            |
| `snapshot_at`             | `makeSnapshotAt(<event date>)`                                   |

The position keeps `status='ACTIVE'` and `closed_date=NULL`; only `phase`
and `updated_at` change. The ASSIGN leg is an event marker (like EXPIRE) —
`getPosition.activeLeg` returns `null` for `HOLDING_SHARES` positions
because the CSP option no longer exists as an open leg.

### Covered call open (HOLDING_SHARES → CC_OPEN)

Formula (the per-share reduction is the CC income prorated across all held
shares, where `totalShares = positionContracts × 100`):

```
totalCcIncome         = ccPremiumPerContract × contracts × 100
basisPerShare         = prevBasisPerShare − (totalCcIncome / totalShares)
totalPremiumCollected = prevTotalPremiumCollected + totalCcIncome
```

Snapshot row written:

| Column                    | Value                                                      |
| ------------------------- | ---------------------------------------------------------- |
| `basis_per_share`         | `prevBasisPerShare − (totalCcIncome / totalShares)` (4 dp) |
| `total_premium_collected` | `prevTotal + totalCcIncome` (4 dp)                         |
| `final_pnl`               | `NULL` (position still open)                               |
| `snapshot_at`             | `makeSnapshotAt(<event date>)`                             |

The position row's `phase` flips to `CC_OPEN`; `status` stays `ACTIVE`. The
strike-vs-basis guardrail (warn when CC strike ≤ basis) is a client-side
display helper only — the engine does not reject below-basis strikes.

### Covered call close (CC_OPEN → HOLDING_SHARES) — no new snapshot

Formula (CC leg P&L only — returned, not persisted):

```
ccLegPnl = (openPremium − closePrice) × contracts × 100   (4 dp)
```

**No `cost_basis_snapshots` row is written.** The existing CC_OPEN snapshot
remains current. The service returns `ccLegPnl` in the IPC envelope so the
renderer's success-state hero card can display `+$X.XX` / `−$X.XX`, but the
number is never stored against the position — the wheel is still ACTIVE
and has no final P&L.

The position row's `phase` flips back to `HOLDING_SHARES`; `status` stays
`ACTIVE`, `closed_date` stays `NULL`. A single `CC_CLOSE` / `BUY` / `CALL`
leg is inserted (strike, expiration, and contracts copied from the open
covered call — `openCoveredCallLeg`: the active `CC_OPEN` leg or, after a
roll, the `ROLL_TO` call (us-126); `premium_per_contract` and `fill_price`
both set to the close price). After a roll the leg P&L is measured from the
rolled premium, and a close dated before the roll is refused. Partial CC
close is not supported.

The renderer's `CcPnlPreview` computes the displayed percentage with the
same `(openPremium − closePrice) × contracts × 100` total but applies a
different label depending on direction:

| Branch                              | Formula                                          | Label              | Tone    |
| ----------------------------------- | ------------------------------------------------ | ------------------ | ------- |
| `closePrice < openPremium` (profit) | `(openPremium − closePrice) / openPremium × 100` | `% of max`         | green   |
| `closePrice > openPremium` (loss)   | `(closePrice − openPremium) / openPremium × 100` | `% above open`     | red     |
| `closePrice == openPremium`         | n/a                                              | `$0.00 break-even` | neutral |

`% of max` is the tastytrade-style "% of max profit captured" — what wheel
traders use to apply the 50%-of-max close rule. Worked example with
`openPremium = $2.30`: `closePrice = $1.10` → `+$120.00 · 52.2% of max`;
`closePrice = $1.15` (exact 50% midpoint) → `+$115.00 · 50.0% of max`.

### Covered call expiration — no new snapshot

CC expiration (the short call finishes out-of-the-money and expires
worthless) also leaves `cost_basis_snapshots` untouched, for the same
reason as CC close: the CC premium reduction is already baked into the
current CC_OPEN snapshot, and the wheel is still ACTIVE. The trader keeps
the shares and may open another covered call.

Note: with us-11, CC expiration now persists `legRole = 'CC_EXPIRED'`
(previously a generic `EXPIRE`) so the leg-history renderer can label the
row distinctly. The basis math is unchanged.

### Call-away (CC_OPEN → WHEEL_COMPLETE)

Terminal event — the short covered call is exercised at expiration and
shares are delivered at the CC strike. Formula:

```
sharesHeld        = contracts × 100
finalPnl          = (ccStrike − basisPerShare) × sharesHeld
capitalDeployed   = basisPerShare × sharesHeld
cycleDays         = calendar days, positionOpenedDate → fillDate
annualizedReturn  = (finalPnl / capitalDeployed) × (365 / cycleDays) × 100
                    (falls back to '0.0000' when cycleDays <= 0)
```

`basisPerShare` is the **effective** basis from the current (most
recently recorded, us-126) snapshot — already net of every premium
collected across the wheel. The formula
does not re-add `total_premium_collected`. A call-away below cost basis
yields a negative `finalPnl`.

Snapshot row written:

| Column                    | Value                                                    |
| ------------------------- | -------------------------------------------------------- |
| `basis_per_share`         | copied from the prior (CC_OPEN) snapshot                 |
| `total_premium_collected` | copied from the prior (CC_OPEN) snapshot                 |
| `final_pnl`               | `(ccStrike − basisPerShare) × sharesHeld` (4 dp, signed) |
| `snapshot_at`             | `makeSnapshotAt(<event date>)`                           |

The position row flips to `phase = 'WHEEL_COMPLETE'`,
`status = 'CLOSED'`, and `closed_date = fillDate` (the CC expiration).
A single `CC_CLOSE` leg is inserted with `action = 'EXERCISE'`,
`premium_per_contract = '0.0000'`, `fill_price = ccStrike`, and
`fill_date = ccOpenLeg.expiration` — fill date and price are derived
from the open covered call (`openCoveredCallLeg`: the active `CC_OPEN`
leg, or the `ROLL_TO` call after a roll, us-126), never user-entered.
AAPL worked chain: $180 put at $3.50 assigned (basis $176.50), $182 call
at $2.30 ($174.20), rolled to the $185 for $1.00 to close and $2.80
($172.40) → call-away `final_pnl = (185 − 172.40) × 100 = 1260.0000`. With us-11 the leg's
`leg_role` is persisted as `CALLED_AWAY` (distinct from `CC_CLOSE`) so
the leg-history view can render the "Called Away" row label.

Multi-contract call-away is rejected at the lifecycle layer
(`contracts <= 1`); fill date before the CC open date is rejected as
`close_date_before_open`. `WHEEL_COMPLETE` is terminal — no further
phase transitions are valid.

### Running basis per leg (renderer derivation)

The position detail page's leg history shows a `Running Basis / Share`
column. Values are not stored — they are derived in the renderer by
joining the position's full snapshot history against the leg list:

```
deriveRunningBasis(legs, snapshots):
  sorted = stableSort(snapshots, by snapshotEventDate)   # = snapshotAt[0..10)
  currentBasis = null
  for each trade date d, legs in fill_date ASC:
    eligible = d's legs except ROLL_FROM        # ROLL_FROM → null
    n-th eligible leg ← n-th snapshot of d      # last eligible leg ← d's last snapshot
    a leg with no snapshot of its own carries currentBasis forward
```

Snapshots arrive from the backend as `allSnapshots` on the
`positions:get` response, ordered trade date then recording order
(`substr(snapshot_at, 1, 10)`, `rowid`; us-126). The helper re-sorts by
trade date only, with a stable sort, so days are in order even if a
caller passes them unsorted while each day keeps its recording order —
the clock time in `snapshotAt` orders nothing. The scan is O(n+m) with no
look-ahead. CC_CLOSE legs — which by design never write a snapshot —
carry forward the prior CC_OPEN basis. Same-day chains (assign + open CC,
or open CC + a roll recorded the next morning) keep each row on its own
basis: AAPL legs `CSP_OPEN, ASSIGN, CC_OPEN, ROLL_FROM, ROLL_TO` read
`176.50, 176.50, 174.20, —, 172.40`.

History rows are "as recorded": a leg backdated across days shows the
cumulative basis at the time it was entered, not the basis as of its
trade date (us-126 open question 4).

The mapping from leg role to whether a snapshot exists at that row:

| Leg Role    | Writes snapshot?        | `final_pnl` set? |
| ----------- | ----------------------- | ---------------- |
| CSP_OPEN    | Yes                     | No               |
| ASSIGN      | Yes                     | No               |
| CC_OPEN     | Yes                     | No               |
| CC_CLOSE    | **No**                  | N/A              |
| CC_EXPIRED  | Yes                     | Yes (terminal)   |
| CALLED_AWAY | Yes                     | Yes (terminal)   |
| ROLL_FROM   | No                      | N/A              |
| ROLL_TO     | Yes (one per roll pair) | No               |

(ROLL_TO is the leg row that bears the new snapshot from
`calculateRollBasis`; ROLL_FROM is a paired marker only.)

### Unrealized P&L for open option legs (no snapshot)

Live mark-to-market P&L for an open CSP or CC. Not a lifecycle event —
no snapshot is written and no DB column is touched. The renderer polls
the option snapshot every 60 s (REST, disabled when market is closed)
and calls the engine directly on each tick.

Formula (per-contract math, scaled to total):

```
maxProfit  = entryPremium × contracts × 100
pnl        = (entryPremium − currentMid) × contracts × 100
pnlPercent = (pnl / maxProfit) × 100
```

Sign convention: positive when the option has decayed below the entry
premium (the trader's winning direction on a short option). All three
values are returned as 4-dp decimal strings via `Decimal.toFixed(4)`.

Validation rejects inputs outside the open-short-option domain:

- `entryPremium > 0` — a short option always sells for some credit
- `currentMid >= 0` — a mid of `0` is valid (deep OTM near expiry)
- `contracts` integer ≥ 1

Profit-target evaluation reads from the same numbers. The default
threshold is `DEFAULT_PROFIT_TARGET_PERCENT = 50`; a per-position
override lives in `positions.profit_target_percent` (nullable INTEGER,
migration `005`). The resolver:

```typescript
resolveProfitTarget(override: number | null): number
  // override === null ? DEFAULT_PROFIT_TARGET_PERCENT : override
```

The `=== null` check is deliberate — `||` would silently treat an
explicit `0` override as "use default". The target-reached predicate
itself (`pnlPercent >= resolveProfitTarget(override)`) runs in the
renderer to avoid an IPC round-trip on every quote update; the engine
exposes the building blocks but does not gate the badge.

### PMCC open (us-101)

A PMCC position opens with two legs recorded together — a long LEAPS call
(`LEAPS_OPEN`) and a short call (`SHORT_CALL_OPEN`) — by
`createPmccPosition` in one transaction. The opening math is the pure
`calculatePmccOpeningDebit` in `src/main/core/costbasis.ts`.

**Inputs:** `contracts` (shared by both legs) plus, per leg (`long`,
`short`), `strike`, `fillPrice` (per share) and `fees` (dollars, whole leg).

**Outputs** (all 4-dp strings):

```
leapsCost           = longFill × 100 × contracts
shortCredit         = shortFill × 100 × contracts
fees                = longFees + shortFees
netDebitBeforeFees  = leapsCost − shortCredit
initialNetDebit     = netDebitBeforeFees + fees
basisPerShare       = initialNetDebit / (100 × contracts)
strikeWidthPerShare = shortStrike − longStrike
debitToWidthPercent = (longFill − shortFill) / strikeWidthPerShare × 100
                      (null when strikeWidthPerShare ≤ 0)
```

Fees are **excluded** from the debit-to-width ratio — it is a before-fees
measure — so adding fees moves the debit but never the ratio. The function
never throws on a net credit; rejecting one is `openPmcc`'s job (see
[Wheel Lifecycle](wheel-lifecycle.md)).

Worked example (US-101 fixture, 1 contract: LEAPS $80 call filled at
$25.00, short $110 call filled at $2.00):

```
leapsCost           = $2,500.00
shortCredit         = $200.00
initialNetDebit     = $2,300.00     (no fees)
strikeWidthPerShare = $30.00
debitToWidthPercent = 76.67%        (76.6667)

with $1.00 fees on each leg:
initialNetDebit     = $2,302.00
debitToWidthPercent = 76.67%        (unchanged)
```

Snapshot row written (`trigger_event = 'PMCC_OPEN'`, by `appendPmccSnapshot`
after the two legs are inserted — see [PMCC running ledger](#pmcc-running-ledger-us-103)):

| Column                    | Value                                                       |
| ------------------------- | ----------------------------------------------------------- |
| `basis_per_share`         | `initialNetDebit / (contracts × 100)`, fees included (4 dp) |
| `total_premium_collected` | `shortCredit − shortFees` (dollars, 4 dp)                   |
| `final_pnl`               | `NULL` (position open)                                      |
| `snapshot_at`             | `makeSnapshotAt(long fill date)`                            |

For the fixture that is `23.0000` / `200.0000`, and `23.0200` / `199.0000`
with the $1 + $1 fees. The position row is written with
`strategy_type = 'PMCC'`, `phase = 'PMCC_OPEN'`, `status = 'ACTIVE'` and
`opened_date = long fill date`. The two legs are not a roll pair
(`roll_chain_id` is `NULL`) and each carries its own `fees`.

**Detail recomputes from the legs.** The detail page's `initialNetDebit`
(shown by `PmccLegReference`) does **not** multiply the rounded
`basis_per_share` back up. It runs the opening legs' fills and fees through
`calculatePmccOpeningDebit` again (`pmccInitialNetDebit`). Example: 3
contracts with $0.01 fees per leg gives an initial net debit of $6,900.02, but
`basis_per_share × 300` gives $6,900.00 or $6,900.03 depending on how the
per-share value was rounded. Since us-103 the list row no longer carries
`initialNetDebit`; it shows the running ledger total (`basisTotal`) instead.
On the list, a PMCC's `premiumCollected` is still the current (most
recently recorded) snapshot's `total_premium_collected` and
`effectiveCostBasis` its `basis_per_share`.

See [us-101 — Open a PMCC position](../features/us-101-open-pmcc-position.md).

### PMCC running ledger (us-103)

Every PMCC leg event after opening (a short expires, a new short is sold, a
short is bought back, a short roll, a LEAPS roll) recomputes the basis from
**all** of the position's legs and appends one snapshot. The production write
paths for those events belong to US-104/105/111/115/119; the short roll
(US-104), the LEAPS roll (US-105), the subsequent short (US-115) and the
short's expiration and buyback (US-119) have shipped — see
[PMCC short-call roll](#pmcc-short-call-roll-us-104),
[PMCC LEAPS roll](#pmcc-leaps-roll-us-105),
[PMCC subsequent short call](#pmcc-subsequent-short-call-us-115) and
[PMCC short-call retirement](#pmcc-short-call-retirement-us-119).
US-103 ships the ledger, the writer, the vocabulary and the display. Its e2e
drives the events through the dev-only `_test:pmcc-record-leg-event` channel.

**Step 1 — legs → contributions** (`buildPmccContributions`, service layer):

```
for each leg with roll_chain_id = NULL and a PMCC leg role:
  (us-120: a LEAPS_CLOSE leg is a settlement and is skipped — no contribution)
  side          = LONG  if legRole = LEAPS_OPEN
                  SHORT if legRole ∈ { SHORT_CALL_OPEN, SHORT_CALL_CLOSE,
                                       SHORT_CALL_EXPIRED, SHORT_CALL_ASSIGNED }
  cashPerShare  = +premiumPerContract   if action = BUY    (cash paid out)
                  −premiumPerContract   if action = SELL   (cash received)
                  0                     if action ∈ { EXPIRE, ASSIGN, EXERCISE }
  fees, contracts from the leg

for each roll chain (groupRollChains — ROLL_FROM + ROLL_TO sharing roll_chain_id):
  one contribution:
  cashPerShare  = Σ BUY premiums − Σ SELL premiums       (= −netCreditPerShare)
  fees          = ROLL_FROM.fees + ROLL_TO.fees
  contracts     = ROLL_TO.contracts
  side          = LONG  if ROLL_FROM.action = SELL       (LEAPS roll: sell old, buy new)
                  SHORT otherwise                        (short roll: buy back, sell new)
```

Contributions are ordered by fill date then created-at, so the DEBUG log reads
in order. The order does not change the result.

**Step 2 — contributions → ledger** (`calculatePmccLedger`, pure engine):

```
contributionTotal       = cashPerShare × contracts × 100 + fees        (dollars)
leapsCostTotal          =   Σ contributionTotal   over side = LONG
shortCreditsTotal       = − Σ contributionTotal   over side = SHORT     (net credit is positive)
basisTotal              = leapsCostTotal − shortCreditsTotal
leapsShares             = leapsContracts × 100
basisPerShare           = basisTotal        / leapsShares
leapsCostPerShare       = leapsCostTotal    / leapsShares
shortCreditsPerShare    = shortCreditsTotal / leapsShares
effectiveShareCost      = currentLongStrike + basisPerShare
                          (null when there is no current long strike)
premiumRecoveredPercent = shortCreditsTotal / leapsCostTotal × 100
                          (null when leapsCostTotal ≤ 0)
```

Each field is rounded once to 4 dp (`ROUND_HALF_UP`, via `money4`).
`leapsContracts` must be a positive integer or the engine throws, so callers
validate first. `leapsContracts` and `currentLongStrike` both come from the
**newest long-side BUY leg**: the `LEAPS_OPEN` at entry, then the `ROLL_TO` of
the latest LEAPS roll. A short roll's BUY half does not count. If there is no
such leg, `pmccLedgerFromLegs` returns `null`.

Rules that fall out of the formula:

- **A roll chain is one net amount.** A short roll of BUY $3.00 + SELL $2.40
  contributes +$0.60 per share (a net debit). It does not contribute two
  gross amounts.
- **No strike-delta term on any PMCC roll.** Strike never enters the fold. A
  LEAPS roll moves the basis only by its net cash. The strike change shows up
  through `effectiveShareCost`, which re-anchors to the new long strike. This
  differs from the wheel's [CSP roll](#csp-roll).
- **Expirations do not move basis** (`cashPerShare = 0`), but they still
  append a snapshot.
- **Fees are counted once**, on the leg that incurred them. They are never
  added again at the snapshot level.
- **Per-share figures divide by the LEAPS contracts**, so partial short
  coverage prorates (3 LEAPS, 1 short at $2.00 → `basisPerShare 24.3333`).
- **Negative basis is never clamped.** Once short credits exceed the LEAPS
  cost, `basisPerShare` goes below zero and the renderer shows the sign
  (`-$0.40`).

Worked chain (US-103 fixture, 1 contract, no fees; LEAPS $80 call @ 25.00,
short $110 call @ 2.00):

| Event                                         | Trigger              | basis / share | Total    | Effective share cost |
| --------------------------------------------- | -------------------- | ------------- | -------- | -------------------- |
| Open (BUY LEAPS 25.00, SELL short 2.00)       | `PMCC_OPEN`          | 23.0000       | 2,300.00 | 103.0000             |
| Short expires worthless                       | `PMCC_SHORT_EXPIRED` | 23.0000       | 2,300.00 | 103.0000             |
| SELL $108 short @ 1.80                        | `PMCC_SHORT_OPEN`    | 21.2000       | 2,120.00 | 101.2000             |
| Short roll: BUY $108 @ 3.00, SELL $112 @ 2.40 | `PMCC_SHORT_ROLL`    | 21.8000       | 2,180.00 | 101.8000             |
| LEAPS roll: SELL $80 @ 26.00, BUY $85 @ 23.50 | `PMCC_LEAPS_ROLL`    | 19.3000       | 1,930.00 | 104.3000             |

With $1.00 fees on each opening leg, the open row is `23.0200` / `2,302.00`,
not `23.04`. With 3 contracts, the open row is `23.0000` / `6,900.00`.

**Step 3 — the writer** (`appendPmccSnapshot`, service layer):

```
caller: db.transaction(() => {
  insert the event's leg(s)
  appendPmccSnapshot(db, positionId, { triggerEvent, eventDate, now })
    legs    = readLegs(db, positionId)          # sees the just-inserted leg
    ledger  = pmccLedgerFromLegs(legs)          # throws if no LEAPS leg
    insert cost_basis_snapshots row:
      basis_per_share         = ledger.basisPerShare
      total_premium_collected = ledger.shortCreditsTotal
      final_pnl               = NULL
      trigger_event           = triggerEvent    # one PmccTriggerEvent
      snapshot_at             = makeSnapshotAt(eventDate)
      created_at              = now
})
```

A throw anywhere rolls back the leg and the snapshot together. US-103's e2e
proves this by aborting the snapshot insert with a SQLite trigger: the leg
count and snapshot count stay unchanged. The writer accepts a PMCC position
in any phase, and it changes no phase. Phase guards belong to the consumer
stories' lifecycle functions. No US-103 event sets `final_pnl`. Since us-120 a
terminal trigger (`PMCC_LEAPS_CLOSED`) passes `finalPnl` and the row carries it
(see [PMCC close](#pmcc-close-by-selling-the-leaps-us-120)). Since us-111 the second
terminal trigger, `PMCC_ASSIGNMENT_CLOSED`, does the same (see
[PMCC assignment](#pmcc-short-call-assignment-us-111)).

**Display.** The detail page's `Cost basis` drawer (`PmccCostBasis`, open by
default) shows six cells: `Cost basis / share`, `Total`, `LEAPS cost to date`,
`Short-call credits to date` (shown as its contribution to basis, so a $2.00
credit reads `-$2.00`, with no green), `Effective share cost`, and `Premium
recovered` (`fmtPct1`, `—` when null). It shows no profit / realized wording,
max profit, breakeven or annualized return. The positions list row shows
`basisTotal`. On a `PMCC_CLOSED` position (us-120) the drawer's first cell reads
`Cost basis at close / share` and the closed list card's footer `Cost basis at
close`. A classic wheel's `Cost basis & history` drawer is unchanged.

See [us-103 — PMCC cost basis](../features/us-103-pmcc-cost-basis.md).

### PMCC short-call roll (us-104)

`positions:roll-pmcc-short` replaces the open short call (validated by
`rollPmccShortCall` — see [Wheel Lifecycle](wheel-lifecycle.md)). Legs
written (one shared fresh `roll_chain_id`, money formatted to 4 dp in the
service, `fees '0.0000'` — there is no fees input):

- `ROLL_FROM` — `BUY CALL`, the open short's strike / expiration / contracts,
  `premium_per_contract = fill_price = costToClosePerContract`.
- `ROLL_TO` — `SELL CALL`, `newStrike` (defaults to the current strike) /
  `newExpiration`, same contracts, `premium_per_contract = fill_price =
newPremiumPerContract`.

Basis effect — no new math; the pair flows through the ledger above:

```
net (per share)    = newPremium − costToClose        # groupRollChains: Σ SELL − Σ BUY
contribution       = SHORT side (ROLL_FROM.action = BUY), cashPerShare = −net
basisPerShare'     = basisPerShare − net             # a debit (net < 0) raises basis
effectiveShareCost'= currentLongStrike + basisPerShare'   # LEAPS strike unchanged by a short roll
```

Snapshot written by `appendPmccSnapshot` in the roll's transaction:
`trigger_event = 'PMCC_SHORT_ROLL'`, `basis_per_share = ledger.basisPerShare`,
`total_premium_collected = ledger.shortCreditsTotal`, `final_pnl = NULL`,
`snapshot_at = makeSnapshotAt(fillDate)`. The `positions` row is untouched
(phase stays `PMCC_OPEN`).

Worked figures (1 contract, $0 fees, from basis 21.20 on a $80 LEAPS):

| Roll                                         | Net per share | Total   | basis / share | Effective share cost |
| -------------------------------------------- | ------------- | ------- | ------------- | -------------------- |
| Up & out: BUY $108 @ 3.00, SELL $112 @ 2.40  | debit 0.60    | $60.00  | 21.80         | 101.80               |
| Out: BUY $108 @ 1.10, SELL $108 @ 2.30       | credit 1.20   | $120.00 | 20.00         | 100.00               |
| Down & out: BUY $108 @ 3.00, SELL $98 @ 2.50 | debit 0.50    | $50.00  | 21.70         | 101.70               |

After the up-and-out roll the snapshot chain reads `PMCC_OPEN`,
`PMCC_SHORT_EXPIRED`, `PMCC_SHORT_OPEN`, `PMCC_SHORT_ROLL` /
`23.0000, 23.0000, 21.2000, 21.8000`, `basisTotal 2180.0000`, and the IPC
result carries the post-roll `ledger` plus `shortCallRollNumber` (count of
short-side chains, so `1` for the first) for the ledger line US-109 will
render.

**Renderer preview (not persisted).** The roll sheet derives, from the
detail's `pmccLedger.basisPerShare`, the LEAPS strike and the typed values
(`src/renderer/src/lib/pmcc-roll.ts`):

```
pmccRollNet             net = premium − costToClose; perShare, total = |net| × contracts × 100
pmccPostRollEffectiveCost postBasis = basisPerShare − net
                          effectiveAfter = leapsStrike + postBasis
pmccStrikeShortfall     shortfall = effectiveAfter − newStrike   (null when newStrike ≥ effectiveAfter)
```

The net renders as `Net Debit: $0.60 per share ($60.00 total)` /
`Net Credit: $1.20 per share ($120.00 total)`. When a shortfall exists the
advisory warning reads `Short strike $98.00 is below your effective share
cost of $101.70 after this roll. If assigned, covering from the LEAPS
realizes roughly $3.70 per share of loss.` — confirm stays enabled. The
sheet's context block also shows the current `Effective share cost` with a
"not a guaranteed breakeven" note. After recording, a banner names the net
line (`Short-call roll #1 debit · $0.60 per share ($60.00 total)`) and the
drawer refetches to `$21.80`.

See [us-104 — Roll a PMCC short call](../features/us-104-roll-pmcc-short-call.md).

### PMCC LEAPS roll (us-105)

`positions:roll-pmcc-leaps` replaces the open LEAPS (validated by
`rollPmccLeaps` — see [Wheel Lifecycle](wheel-lifecycle.md)). Legs written
(one shared fresh `roll_chain_id`, money to 4 dp in the service,
`fees '0.0000'`):

- `ROLL_FROM` — `SELL CALL`, the open LEAPS' strike / expiration /
  contracts, `premium_per_contract = fill_price = proceedsPerContract`.
- `ROLL_TO` — `BUY CALL`, `newStrike` (defaults to the current LEAPS
  strike) / `newExpiration`, same contracts, `premium_per_contract =
fill_price = replacementDebitPerContract`.

Basis effect — no new math; the pair flows through the ledger above:

```
net (per share)     = proceeds − replacementDebit      # groupRollChains: Σ SELL − Σ BUY
contribution        = LONG side (ROLL_FROM.action = SELL), cashPerShare = −net
basisPerShare'      = basisPerShare − net               # a debit (net < 0) raises basis
leapsCostPerShare'  = leapsCostPerShare − net
effectiveShareCost' = newStrike + basisPerShare'        # re-anchored: ROLL_TO is the newest long BUY
```

Snapshot written by `appendPmccSnapshot` in the roll's transaction:
`trigger_event = 'PMCC_LEAPS_ROLL'`, `basis_per_share = ledger.basisPerShare`,
`total_premium_collected = ledger.shortCreditsTotal` (unchanged by a LEAPS
roll), `final_pnl = NULL`, `snapshot_at = makeSnapshotAt(fillDate)`. The
`positions` row and any open short call are untouched.

Worked figures (1 contract, $0 fees, from basis 21.80, LEAPS cost 25.00,
effective 101.80 on an $80 LEAPS with a $112 short open):

| Roll                                               | Net per share | Total     | basis / share | LEAPS cost | Effective share cost    |
| -------------------------------------------------- | ------------- | --------- | ------------- | ---------- | ----------------------- |
| Up & out: SELL $80 @ 26.00, BUY $85 @ 23.50        | credit 2.50   | $250.00   | 19.30         | 22.50      | 104.30                  |
| Out: SELL $80 @ 26.00, BUY $80 @ 29.20             | debit 3.20    | $320.00   | 25.00         | 28.20      | 105.00                  |
| Too much time: SELL $80 @ 26.00, BUY $80 @ 37.00   | debit 11.00   | $1,100.00 | 32.80         | 36.00      | 112.80 (shortfall 0.80) |
| Shortens: SELL $80 @ 26.00, BUY $80 (−28d) @ 26.60 | debit 0.60    | $60.00    | 22.40         | 25.60      | 102.40                  |

After the up-and-out roll the snapshot chain reads `PMCC_OPEN`,
`PMCC_SHORT_EXPIRED`, `PMCC_SHORT_OPEN`, `PMCC_SHORT_ROLL`, `PMCC_LEAPS_ROLL`
/ `23.0000, 23.0000, 21.2000, 21.8000, 19.3000`, `basisTotal 1930.0000`, and
the IPC result carries the post-roll `ledger` plus `leapsRollNumber`.

**Renderer preview (not persisted).** From the detail's `pmccLedger`
narrowed by `pmccLeapsLedger()` to one with a known `effectiveShareCost`
(`basisPerShare`, `leapsCostPerShare`, `effectiveShareCost`), the open short
and the typed values (`src/renderer/src/lib/pmcc-roll.ts`):

```
pmccRollNet({ received: proceeds, paid: debit })  net (signed Decimal), perShare, total (grouped)
pmccLeapsPostRoll       calculatePmccLedger on newStrike over LONG leapsCostPerShare,
                        SHORT (basisPerShare − leapsCostPerShare) and LONG −net:
                        postBasis = basisPerShare − net
                        leapsCostAfter = leapsCostPerShare − net
                        effectiveAfter = newStrike + postBasis
effectiveCostMove       "up $2.50 from $101.80" | "down …" | "unchanged"
pmccStrikeShortfall     shortfall = effectiveAfter − openShort.strike   (null when the short strike ≥ effectiveAfter)
leapsCoverageChange     calendar days newExpiration − currentExpiration (info note when < 0)
```

The net card reads `Net Credit:`, `Net Debit:` or (zero net) `Net Even:`,
and closes with `Cash came out; it lowers the basis.` (credit at the same or
a lower strike), `Cash came out, but the strike moved up more than the
credit.` (credit at a higher strike), `You are buying time value; it lands in
the basis.` (debit) or `No net cash changed hands.` (even). The warning reads
`Open short strike $112.00 is below your effective share cost of $112.80
after this roll. If assigned, covering from the LEAPS realizes roughly $0.80
per share of loss.`; confirm stays enabled. After
recording, the banner names the net line (`LEAPS roll #1 credit · $2.50 per
share ($250.00 total)`) and `Effective share cost if exercised: $104.30 —
the $85.00 strike plus $19.30 basis.`; the drawer refetches to `$19.30` /
`LEAPS cost to date $22.50` / `$104.30`. The timeline history line is
US-109's.

See [us-105 — Roll the PMCC LEAPS](../features/us-105-roll-pmcc-leaps.md).

### PMCC subsequent short call (us-115)

`positions:sell-pmcc-short` sells the next short call against the open LEAPS
once the previous short has been retired (validated by `sellPmccShort` — see
[Wheel Lifecycle](wheel-lifecycle.md)). One leg is written: `SHORT_CALL_OPEN`
`SELL CALL`, `premium_per_contract = fill_price = fillPrice`, the entered
`fees` and `contracts` (1 … the LEAPS count), `roll_chain_id NULL`.

Basis effect — no new math; the leg is an ordinary short contribution:

```
contribution        = SHORT side, cashPerShare = −fillPrice, contracts, fees
shortCreditsTotal'  = shortCreditsTotal + fillPrice × contracts × 100 − fees
basisPerShare'      = (leapsCostTotal − shortCreditsTotal') / (leapsContracts × 100)
effectiveShareCost' = leapsStrike + basisPerShare'          # LEAPS unchanged, so no re-anchoring
premiumRecovered'   = shortCreditsTotal' / leapsCostTotal × 100
```

Snapshot written by `appendPmccSnapshot` in the sale's transaction:
`trigger_event = 'PMCC_SHORT_OPEN'`, `basis_per_share = ledger.basisPerShare`,
`total_premium_collected = ledger.shortCreditsTotal`, `final_pnl = NULL`,
`snapshot_at = makeSnapshotAt(fillDate)`. The `positions` row is untouched.

Worked figures (US-109 Background: $85 LEAPS, LEAPS cost `2250.0000`, credits
`1400.0000`, basis `8.5000`, effective `93.5000`, recovered 62.2%):

| Case                       | Entry                      | basis / share | Effective after | Recovered | Strike line      |
| -------------------------- | -------------------------- | ------------- | --------------- | --------- | ---------------- |
| Sell the next short        | $118 · $1.95 · 1 · $0      | 6.5500        | 91.5500         | 70.9%     | +$26.45 above    |
| Below the line (XYZ 86.50) | $90 · $1.50 · 1 · $0       | 7.0000        | 92.0000         | 68.9%     | shortfall 2.0000 |
| Fees                       | $118 · $1.95 · 1 · $1.00   | 6.5600        | 91.5600         | 70.8%     | +$26.44 above    |
| Partial, 3 LEAPS contracts | $118 · $1.95 · 1 of 3 · $0 | 7.8500        | 92.8500         | 65.1%     | +$25.15 above    |

The partial row is the ledger's proration rule at work: the $195.00 credit is
divided over all 300 LEAPS shares.

**Renderer preview (not persisted).** `sellPmccShortPreview` in
`src/renderer/src/lib/pmcc-sell-short.ts` returns `null` while the draft is
incomplete, else `{ creditTotal, dte, from, to, strikeLine, uncoveredContracts }`:

```
from         = detail.pmccLedger
to           = projectPmccLedger({ ledger: from, leapsContracts, longStrike,
                                   contributions: [{ side: 'SHORT', cashPerShare: −price, contracts, fees }] })
creditTotal  = price × contracts × 100          # gross; fees appear only in the basis
strikeLine   = shortfall  if pmccStrikeShortfall(strike, to.effectiveShareCost) ≠ null
               margin     otherwise              # strike − effectiveAfter, green, "+$0.00" at the line
uncovered    = leapsContracts − contracts
```

The preview reads `Credit $195.00 · 28 DTE`, `Cost basis after: $6.55 / share
(from $8.50)`, `Effective share cost after: $91.55 (from $93.50)`, `Premium
recovered after: 70.9% (from 62.2%)` and the strike line. Below the line it
shows `Short strike $90.00 is below your effective share cost of $92.00 after
this sale. If assigned, covering from the LEAPS realizes roughly $2.00 per
share of loss. You can still record it.`; confirm stays enabled. With
uncovered contracts it adds `uncoveredContractsNote(n)` (`2 LEAPS contracts
remain uncovered. Only one short call can be open at a time, so they stay
uncovered until this one is retired.`).

See [us-115 — Sell a subsequent PMCC short call](../features/us-115-sell-subsequent-pmcc-short-call.md).

### PMCC short-call retirement (us-119)

`positions:expire-pmcc-short` and `positions:close-pmcc-short` retire the open
short call (validated by `expirePmccShort` / `closePmccShortEarly` — see
[Wheel Lifecycle](wheel-lifecycle.md)). Each writes one terminal leg on the
open short's strike, expiration and contracts, with `roll_chain_id NULL`, and
appends one snapshot in the same transaction. No migration; the `positions`
row is untouched.

| Field                  | Expiration (`SHORT_CALL_EXPIRED`)              | Buyback (`SHORT_CALL_CLOSE`)                 |
| ---------------------- | ---------------------------------------------- | -------------------------------------------- |
| `action`               | `EXPIRE`                                       | `BUY`                                        |
| `premium_per_contract` | `'0.0000'`                                     | cost to close, 4 dp                          |
| `fill_price`           | `NULL`                                         | cost to close, 4 dp                          |
| `fill_date`            | the open short's `expiration`                  | the entered fill date                        |
| `fees`                 | `'0.0000'`                                     | the entered fees, 4 dp (default 0)           |
| Snapshot trigger       | `PMCC_SHORT_EXPIRED`, `eventDate` = expiration | `PMCC_SHORT_CLOSED`, `eventDate` = fill date |

Basis effect — no new math; the leg is one more short-side contribution:

```
# Expiration — moves no cash
contribution        = SHORT side, cashPerShare = 0, fees = 0
basisPerShare'      = basisPerShare                       # unchanged
effectiveShareCost' = effectiveShareCost                  # unchanged

# Buyback — a short-side debit
contribution        = SHORT side, cashPerShare = +cost, contracts, fees
shortCreditsTotal'  = shortCreditsTotal − (cost × contracts × 100 + fees)
basisPerShare'      = basisPerShare + (cost × contracts × 100 + fees) / (leapsContracts × 100)
effectiveShareCost' = leapsStrike + basisPerShare'        # LEAPS unchanged, so no re-anchoring
```

On the timeline an expiration only ends the cycle: its credit moves from
`Open cycle credit` (`+$2.40 / share · open`) into `Realized net credits`, and
the cycle row's net changes from `Net credit, open` to `Net credit`, while the
basis stays put. A buyback ends the cycle with a `−$0.55`-style buyback row and
a higher basis. A cost above the cycle's credit is legal and nets a loss.

**What the cycle netted** (`retireCycle` in `src/main/core/pmcc-cycle.ts`,
shared by the timeline, the services and the preview):

```
shares        = leapsContracts × 100
cycleNet      netTotal    = − Σ contributionDollars(c)      over the cycle's legs (credit positive)
              netPerShare = netTotal / shares
max           = the cycle's netTotal before the terminal leg   (opening credit ± roll nets)
retired       = extendCycleNet(cycle, terminalContribution)    # netTotal − contributionDollars(c), re-divided
percentOfMax  = retired.netTotal / max × 100   (4 dp; null when max ≤ 0 or retired.netTotal < 0)
daysHeld      = calendar days, cycle.openedOn → endedOn        (endedOn = the terminal leg's fill_date)
```

`extendCycleNet` extends the exact dollar total and divides again, so
per-share rounding never accumulates.

Worked figures (US-109's XYZ Background, 1 LEAPS contract, $0 fees):

| Case                                            | basis / share | Effective after | Cycle net / share (total) | % of max | Days held |
| ----------------------------------------------- | ------------- | --------------- | ------------------------- | -------- | --------- |
| Cycle 8 expires (from 8.50 / 93.50)             | 8.5000        | 93.5000         | +2.40 (+240.00)           | 100      | 24        |
| Cycle 5 bought back @ 0.55 (from 16.35 / 96.35) | 16.9000       | 96.9000         | +1.65 (+165.00)           | 75.0     | 18        |
| Cycle 5 bought back @ 3.10 (losing)             | 19.4500       | 99.4500         | −0.90 (−90.00)            | none     | 18        |

Cycle 5's effective share cost anchors on the $80 LEAPS open on 2027-04-02
(the $85 LEAPS arrives with a later roll), hence `$96.90 (from $96.35)`.

**Renderer preview (not persisted).** The close-early sheet's
`closeEarlyPreview` (`src/renderer/src/lib/pmcc-retire.ts`) calls only
`retireCycle` (with the projected buyback as the contribution) and
`pmccBasisAfter(ledger, contribution)` (extracted from
`pmccPostRollEffectiveCost` in `src/renderer/src/lib/pmcc-roll.ts`), and
returns `{ cycle, basisBefore, basisAfter, effectiveBefore, effectiveAfter,
losing }`. Typing `0.55` reads `Cycle net +$1.65 / share · 75.0% of max
captured`, `Cost basis after: $16.90 / share (from $16.35)` and `Effective
share cost after: $96.90 (from $96.35)`. Typing `3.10` reads `Cycle net −$0.90
/ share (−$90.00)` with no percentage and the note `Buying back above the
credit collected — this cycle nets a loss`; confirm stays enabled. The
expiration sheet shows `Cycle 8 net +$2.40 / share (+$240.00) · 100% of max`
(whole percent; the close-early lines use one decimal). The success state
renders the service's `cycle` with no refetch.

See [us-119 — Retire the PMCC short call](../features/us-119-retire-pmcc-short-call.md).

### PMCC close by selling the LEAPS (us-120)

Selling the LEAPS ends the PMCC. The sale settles against the basis; it does
not move it:

```
ledger         = pmccLedgerFromLegs(legs)            # before the LEAPS_CLOSE leg is written
proceeds       = salePricePerShare × 100 × contracts
settlementCash = proceeds − fees
finalPnl       = settlementCash − ledger.basisTotal
percentOfBasis = finalPnl ÷ ledger.basisTotal × 100  # null when basisTotal ≤ 0
```

All four are 4-dp strings (`ROUND_HALF_UP`). `settlePmccClose` throws
`RangeError` for non-positive-integer contracts or non-finite money. Because
the ledger skips `LEAPS_CLOSE`, reading the ledger after the write gives the
same basis, so the terminal snapshot's `basis_per_share` and
`total_premium_collected` repeat the pre-sale ledger, and `final_pnl` is the
settlement's `finalPnl`.

Worked figures (US-109's XYZ Background without cycle 9, basis $8.50 / share):

| Case                          | Proceeds    | Fees     | Basis       | Final P&L   | % of basis |
| ----------------------------- | ----------- | -------- | ----------- | ----------- | ---------- |
| Sale 24.10 × 1                | `2410.0000` | `0.0000` | `850.0000`  | `1560.0000` | `183.5294` |
| Sale 24.10 × 1, fees 0.65     | `2410.0000` | `0.6500` | `850.0000`  | `1559.3500` | `183.4529` |
| Sale 6.40 × 1 (losing)        | `640.0000`  | `0.0000` | `850.0000`  | `-210.0000` | `-24.7059` |
| Sale 24.10 × 3                | `7230.0000` | `0.0000` | `2550.0000` | `4680.0000` | `183.5294` |
| LEAPS only, 21.00 (no cycles) | `2100.0000` | `0.0000` | `1980.0000` | `120.0000`  | `6.0606`   |

`+$160.00` (the sale against the LEAPS cost alone) must never appear.

**Renderer preview (not persisted).** `closePmccResult`
(`src/renderer/src/lib/pmcc-close-view.ts`) calls `settlePmccClose` on every
form change and formats the cash line (`Proceeds $2,410.00 · fees $0.00 · cost
basis $850.00`), the signed P&L in the gain or loss colour, `+183.5% of basis`
and the reconciliation line (`LEAPS cost $22.50 − credits $14.00 = cost basis
$8.50 / share`). A gold loss note shows only when the final P&L is negative,
the sale is below the LEAPS cost per share, net short-call credits are
positive and they fall short of that gap (`(leapsCost − sale) − credits`, per
share, fees excluded): `The LEAPS is being sold $16.10 / share below its cost
to date; short-call credits of $14.00 recover all but $2.10`. After the close
the detail banner reads the terminal snapshot's `final_pnl` (`Final P&L
+$1,560.00`).

See [us-120 — Close a PMCC by selling the LEAPS](../features/us-120-close-pmcc-position.md).

### PMCC short call assignment (us-111)

An assigned short is settled one of three ways. Here S = 100 × short contracts and L = 100 × LEAPS
contracts:

```
ledger            = pmccLedgerFromLegs(legs)          # before any leg is written
exercise:
  settlementCash  = shortStrike × S − leapsStrike × S − leapsFees
  realizedPnl     = settlementCash − ledger.basisTotal
sell and cover:
  settlementCash  = sale × L + shortStrike × S − sharePrice × S − leapsFees − shareFees
  realizedPnl     = settlementCash − ledger.basisTotal
  extrinsicCaptured = (sale − (sharePrice − leapsStrike)) × L
cover and keep:
  coverPerShare   = sharePrice − shortStrike          # + debit, − credit
  contribution    = { side: SHORT, cashPerShare: coverPerShare, contracts, fees: shareFees }
  ledger after    = projectPmccLedger(ledger + contribution)
```

Every figure is a 4-dp string (`ROUND_HALF_UP`) from `settlePmccAssignment`, which throws
`RangeError` on bad contracts or non-finite money. The snapshot each settlement writes:

- **Exercise and sell and cover** write the terminal `PMCC_ASSIGNMENT_CLOSED` snapshot. It repeats
  the pre-assignment basis, because the assigned leg contributes 0 and the settlement legs are
  skipped, and it carries `final_pnl = realizedPnl`.
- **Cover and keep** writes `PMCC_SHORT_ASSIGNED` at the raised basis, with `final_pnl NULL`.

Worked figures for US-109's XYZ Background: basis $6.55 / share (`655.0000`), effective share cost
$91.55, short $118, LEAPS $85, quote $121.40 / LEAPS mid $37.20.

| Case                             | Settlement cash / cover   | Result                                                                                |
| -------------------------------- | ------------------------- | ------------------------------------------------------------------------------------- |
| Exercise                         | `3300.0000`               | realized `2645.0000` = max if called (118 − 91.55) × 100                              |
| Sell and cover 37.20 / 121.40    | `3380.0000`               | realized `2725.0000`; extrinsic captured `80.0000`                                    |
| Sell and cover, fees 0.65 + 1.00 | `3378.3500`               | realized `2723.3500`                                                                  |
| Cover and keep 121.40            | cover `340.0000` (debit)  | basis `9.9500`, effective `94.9500`, credits `12.5500`; cycle 9 net `−1.4500` / share |
| Cover and keep, share fee 1.00   | cover `340.0000` + fee    | basis `9.9600`                                                                        |
| Cover and keep 117.50            | cover `−50.0000` (credit) | assigned leg `SELL` `0.5000`; basis `6.0500`                                          |
| DGL exercise (loss)              | `1900.0000`               | realized `−65.0000` against basis `1965.0000`                                         |

**Renderer preview (not persisted).** `assignmentResultView`
(`src/renderer/src/lib/pmcc-assignment-view.ts`) calls `settlePmccAssignment` on every form
change.

- For a closing settlement it formats the cash line and `Realized P&L ±$X — settlement cash $Y less
cost basis $Z`. When the short strike is below the effective share cost, it adds the note `The
short strike sat below your effective share cost of $99.65 — this assignment locks in a loss on
the diagonal`.
- For cover and keep it formats the cash line, then `Cycle 9 net −$1.45 / share (−$145.00)`, which
  is `extendCycleNet` on the contribution, then `Cost basis after: $9.95 / share (from $6.55) ·
effective share cost $94.95 (from $91.55)`, which is `projectPmccLedger`.
- An exercise the contracts rule out has no preview.

See [us-111 — Record a PMCC short call assignment](../features/us-111-pmcc-short-call-assignment.md).

<!-- /generated -->

<!-- generated:from us-4,us-5,us-6,us-7,us-8,us-8-pct-fix,us-10,us-11,us-12,us-14,us-16,us-33,us-101,us-103,us-104,us-105,us-115,us-119,us-120,us-111,us-126 -->

## Function signatures

Pure entry points in `src/main/core/costbasis.ts`. All money fields are 4-dp
TEXT strings; `contracts` is a number.

```typescript
// Opening — initial CSP basis
export function calculateInitialCspBasis(leg: CspLegInput): CostBasisResult

// Close — early buy-to-close P&L
export interface CspCloseInput {
  openPremiumPerContract: string
  closePricePerContract: string
  contracts: number
}
export interface CspCloseResult {
  finalPnl: string
  pnlPercentage: string
}
export function calculateCspClose(input: CspCloseInput): CspCloseResult

// Expiration — worthless, 100% captured
export interface CspExpirationInput {
  openPremiumPerContract: string
  contracts: number
}
export interface CspExpirationResult {
  finalPnl: string // 4 dp TEXT
  pnlPercentage: string // constant '100.0000'
}
export function calculateCspExpiration(input: CspExpirationInput): CspExpirationResult

// Roll — basis carry-forward, shared by CSP and CC services.
// CSP callers MUST supply prevStrike + newStrike; CC callers OMIT them.
export interface RollBasisInput {
  prevBasisPerShare: string
  prevTotalPremiumCollected: string
  costToClosePerContract: string
  newPremiumPerContract: string
  contracts: number
  legType: 'CSP' | 'CC'
  prevStrike?: string // required when legType === 'CSP'
  newStrike?: string // required when legType === 'CSP'
  positionContracts?: number // required when legType === 'CC' — prorates basis reduction
}
export interface RollBasisResult {
  basisPerShare: string
  totalPremiumCollected: string
}
export function calculateRollBasis(input: RollBasisInput): RollBasisResult

// Assignment — basis after CSP → HOLDING_SHARES, with premium waterfall.
// The service pre-nets each roll chain into a synthetic 'ROLL_NET' entry
// before calling this — raw ROLL_FROM/ROLL_TO premiums are never passed in.
export interface AssignmentBasisLeg {
  legRole: string // 'CSP_OPEN' | 'ROLL_NET' (post-US-16)
  premiumPerContract: string // signed: ROLL_NET can be negative on debit rolls
  contracts: number
  label?: string // optional display override for waterfall line
}
export interface AssignmentBasisInput {
  strike: string
  contracts: number
  premiumLegs: AssignmentBasisLeg[]
}
export interface AssignmentBasisResult {
  basisPerShare: string
  totalPremiumCollected: string
  sharesHeld: number
  premiumWaterfall: Array<{ label: string; amount: string }>
}
export function calculateAssignmentBasis(input: AssignmentBasisInput): AssignmentBasisResult

// CC open — credit reduces basis, accumulates into total premium
export interface CcOpenBasisInput {
  prevBasisPerShare: string
  prevTotalPremiumCollected: string
  ccPremiumPerContract: string
  contracts: number
  positionContracts: number // total contracts held — prorates the basis reduction
}
export interface CcOpenBasisResult {
  basisPerShare: string // 4 dp
  totalPremiumCollected: string // 4 dp
}
export function calculateCcOpenBasis(input: CcOpenBasisInput): CcOpenBasisResult

// CC close — CC leg P&L, NOT a new snapshot
export interface CcCloseInput {
  openPremiumPerContract: string
  closePricePerContract: string
  contracts: number
}
export interface CcCloseResult {
  ccLegPnl: string // 4 dp, e.g. "120.0000" or "-120.0000"
}
export function calculateCcClose(input: CcCloseInput): CcCloseResult

// Call-away — terminal: shares delivered at the CC strike
export interface CallAwayInput {
  ccStrike: string // from the open covered call (CC_OPEN or ROLL_TO)
  basisPerShare: string // from the most recently recorded cost_basis_snapshot
  contracts: number // from the open covered call
  positionOpenedDate: string // position.openedDate
  fillDate: string // CC expiration date
}
export interface CallAwayResult {
  finalPnl: string // 4 dp, signed
  capitalDeployed: string // basisPerShare × sharesHeld, 4 dp
  cycleDays: number // calendar days, openedDate → fillDate
  annualizedReturn: string // 4 dp; '0.0000' if cycleDays <= 0
}
export function calculateCallAway(input: CallAwayInput): CallAwayResult
```

Module-internal helpers also live in `src/main/core/costbasis.ts`:
`SHARES_PER_CONTRACT`, `sharesFromContracts()`, and `calculateCycleDays()`
— all file-private (not exported), reused only within `costbasis.ts`. A
`LEG_ROLE_LABEL` map maps known `legRole` values to default waterfall
labels (e.g., `CSP_OPEN → 'CSP premium'`); per-leg `label` overrides take
precedence.

```typescript
// Unrealized P&L — live mark-to-market for an open short option leg.
// Pure; no snapshot is written. Imported directly by the renderer.
export interface UnrealizedPnlInput {
  entryPremium: string // dollars-per-contract, e.g. '3.50'
  currentMid: string // dollars-per-contract, e.g. '1.30'
  contracts: number // positive integer
}
export interface UnrealizedPnlResult {
  pnl: string // dollars total, 4 dp ('220.0000')
  pnlPercent: string // 0–100 scale, 4 dp ('62.8571')
  maxProfit: string // dollars total, 4 dp ('350.0000')
}
export function computeUnrealizedPnl(input: UnrealizedPnlInput): UnrealizedPnlResult
```

PMCC entry points in the same file (us-101, us-103). Named here, not
expanded — read the file for the field lists:

- `calculatePmccOpeningDebit(input)` — opening legs → LEAPS cost, short
  credit, fees, initial net debit, basis per share, debit-to-width ratio.
- `calculatePmccLedger(input: PmccLedgerInput): PmccLedgerResult` —
  `PmccLedgerInput` is `{ leapsContracts, longStrike, contributions }`, and
  each `PmccContribution` is `{ side: PmccLedgerSide ('LONG' | 'SHORT'),
cashPerShare (signed, + = paid out), contracts, fees (dollars) }`.
  `PmccLedgerResult` holds eight 4-dp strings: `basisPerShare`,
  `basisTotal`, `leapsCostPerShare`, `leapsCostTotal`,
  `shortCreditsPerShare`, `shortCreditsTotal`, `effectiveShareCost | null`,
  `premiumRecoveredPercent | null`. It is re-exported to the renderer from
  `api/positions.ts`.
  **us-105** added an overload: given a `longStrike` it returns
  `PmccLedgerWithStrike` (`PmccLedgerResult & { effectiveShareCost: string }`).
  **us-115** refactored it onto the private `ledgerFromTotals` (sum each side,
  then derive); its output is unchanged.
- `projectPmccLedger(input: ProjectPmccLedgerInput): PmccLedgerWithStrike`
  (us-115) — `{ ledger: PmccLedgerTotals (leapsCostTotal, shortCreditsTotal),
leapsContracts, longStrike, contributions }`; adds Σ LONG / Σ SHORT
  contribution dollars to the totals, then `ledgerFromTotals`. Used by the
  sell-short preview.

Profit-target resolver lives in `src/main/core/profit-target.ts`:

```typescript
export const DEFAULT_PROFIT_TARGET_PERCENT = 50

// Returns the override when non-null (including explicit 0), else the default.
export function resolveProfitTarget(override: number | null): number
```

### Service-layer snapshot order: `snapshot-order-sql.ts` (us-126)

`src/main/services/snapshot-order-sql.ts` exports `latestSnapshotSubquery()`
(the current-row subquery on `p.id`, `ORDER BY rowid DESC LIMIT 1`) and
`SNAPSHOT_HISTORY_ORDER` (`ORDER BY substr(snapshot_at, 1, 10) ASC, rowid
ASC`). `GET_QUERY` and `LIST_QUERY` interpolate the first,
`GET_ALL_SNAPSHOTS_QUERY` the second. It mirrors `activeLegSubquery()` in
`active-leg-sql.ts`. No new index: an `EXPLAIN QUERY PLAN` test asserts the
subquery searches `idx_snapshots_position_at` by `position_id` rather than
scanning the table.

### Shared helper: `openCoveredCallLeg` (us-126)

`src/shared/covered-call-leg.ts` exports `openCoveredCallLeg(activeLeg)` →
the leg when it is a `CALL` with role `CC_OPEN` or `ROLL_TO`, else `null`.
Used by `recordCallAwayPosition`, `closeCoveredCallPosition` and
`usePositionDetailSheets`.

### Service-layer roll-chain grouping

`groupRollChains(legs)` in `src/main/services/roll-chains.ts` groups
`ROLL_FROM` and `ROLL_TO` legs by `roll_chain_id` into `RollChain` records
(`rollFrom`, `rollTo`, `netCreditPerShare = Σ SELL − Σ BUY` premiums, signed,
positive = credit; `contracts` from `rollTo`; summed `fees`; earliest
`fillDate`). Chains are sorted by earliest fill date, then created-at, and
chains missing either half are dropped. It has two consumers:

- `assignCspPosition` maps each chain to an `AssignmentBasisLeg` with
  `legRole: 'ROLL_NET'`, `premiumPerContract = netCreditPerShare`, and a
  `'Roll #N credit'` / `'Roll #N debit'` label. For wheel rolls this equals
  the earlier `ROLL_TO − ROLL_FROM`.
- `buildPmccContributions` turns each chain into one PMCC contribution.

(us-103 moved it out of `assignCspPosition`, where it was the private
`groupRollsByChain`.)

### Service-layer PMCC ledger

`src/main/services/pmcc-ledger.ts` (us-103) exports
`buildPmccContributions`, `currentLongStrike`, `leapsContracts`,
`pmccLedgerFromLegs` (legs → `PmccLedgerResult | null`; **us-105** narrowed
it to `PmccLedgerWithStrike | null`) and `appendPmccSnapshot` (generic over
the `PmccTriggerEvent` it writes; its `AppendPmccSnapshotResult.ledger` is
also `PmccLedgerWithStrike`). us-105 added `nextPmccRollNumber(legs, 'short' |
'leaps')`, which numbers both PMCC rolls. Legs
come from the shared `readLegs` / `readLegsByPosition` in
`src/main/services/leg-rows.ts`. Logging: INFO `pmcc_basis_recalculated`;
DEBUG `pmcc_ledger_contributions`, `pmcc_roll_chains`, `pmcc_snapshot_insert`;
WARN `pmcc_ledger_unknown_leg_role`.

Since us-104 the same file also exports the open-leg selectors
`currentLeapsLeg` (the newest long-side BUY — the leg `currentLongStrike`
anchors on), `currentShortCallLeg` and `pmccOpenLegs` (→ `PmccOpenLegs`,
returned by `getPosition`). A private `orderedLedgerEvents` feeds the
contribution builder and both selectors so the merge/sort of legs and roll
chains exists once. `src/main/services/leg-rows.ts` gains `insertLegRow(db,
leg)`, the single full-column leg insert used by the roll services and the
PMCC open path. Since us-105 `listPositions` also builds its PMCC leg
summaries from `pmccOpenLegs`, and `isShortCallRoll(chain)` (`ROLL_FROM` is a
BUY) is what both roll services use to number their own side's rolls.
**us-115** added `lastShortRetiredOn(legs)` (latest `fill_date` of a
`SHORT_CALL_EXPIRED` / `SHORT_CALL_CLOSE` / `SHORT_CALL_ASSIGNED` leg, or
`null`; a `LEAPS_CLOSE` or short-roll `ROLL_FROM` does not count) and
`nextPmccCycleNumber(legs)` (`SHORT_CALL_OPEN` legs + 1 — a short roll's
`ROLL_TO` starts no cycle), used by `sellPmccShortPosition`. **us-120** keyed
`PMCC_LEG_SIDE` by `PmccBasisLegRole`, narrowed `legContribution` to basis
legs, replaced the exported `isKnownPmccLeg` with `isPmccBasisLeg` (the former
is now private), and typed `appendPmccSnapshot`'s `finalPnl` per trigger
(`AppendPmccSnapshotOptions<T>` / `AppendedPmccSnapshot<T>`).

### Service-layer PMCC short roll (us-104)

`rollPmccShortCallPosition(db, positionId, payload)` in
`src/main/services/roll-pmcc-short-call-position.ts` → `RollPmccShortCallResult`
(`RollResultBase<'PMCC_OPEN'>` plus the `PMCC_SHORT_ROLL` snapshot, `ledger`
and `shortCallRollNumber`). Logging: INFO `pmcc_short_call_rolled
{ positionId, rollChainId, netCreditPerShare, basisPerShare,
shortCallRollNumber }` and `pmcc_short_roll_rejected`; DEBUG inputs and
transaction checkpoints.

### Service-layer PMCC LEAPS roll and the shared writer (us-105)

`rollPmccLeapsPosition(db, positionId, payload)` in
`src/main/services/roll-pmcc-leaps-position.ts` → `RollPmccLeapsResult`
(`RollResultBase<'PMCC_OPEN', 'SELL', 'BUY'>` plus the `PMCC_LEAPS_ROLL`
snapshot, `ledger: PmccLedgerWithStrike` and `leapsRollNumber =
nextPmccRollNumber(legs, 'leaps')`). Both PMCC roll services now call
`loadPmccRollContext`, `logPmccRollRejection` and `recordPmccRoll` from
`src/main/services/pmcc-roll-record.ts` — the load and open-legs guard, the
INFO rejection log, and the one transaction (two `insertLegRow` +
`appendPmccSnapshot`), logging DEBUG `pmcc_roll_tx_start` /
`pmcc_roll_tx_committed` — and format money with `money4` (`leg-rows.ts`). Logging: INFO
`pmcc_leaps_rolled { positionId, rollChainId, netCreditPerShare,
basisPerShare, effectiveShareCost, leapsRollNumber }` and
`pmcc_leaps_roll_rejected`; DEBUG `roll_pmcc_leaps_inputs`,
`roll_pmcc_leaps_comparator_inputs`.

### Renderer preview helpers: `pmcc-roll.ts` (us-104)

`src/renderer/src/lib/pmcc-roll.ts` — display math for the roll sheet, not
the engine: `pmccRollNet`, `pmccRecordedRollNet` (banner, from recorded
legs), `pmccRollLabel`, `pmccPostRollEffectiveCost` (→ `{ postBasis,
effectiveAfter }`) and `pmccStrikeShortfall`. Formulas are under
[PMCC short-call roll](#pmcc-short-call-roll-us-104). **us-105** generalized
`pmccRollNet` / `pmccRecordedRollNet` to direction-neutral `{ received, paid,
contracts }` (returning the signed `Decimal` net), gave `pmccRollLabel` a
month format (`'MMM yyyy'` for the LEAPS roll) and an `In` direction, and
added `pmccLeapsPostRoll`, `effectiveCostMove` and `leapsCoverageChange` —
see [PMCC LEAPS roll](#pmcc-leaps-roll-us-105). **us-115** moved the
below-effective-cost sentence into `shortfallWarningText({ strike,
effectiveAfter, shortfall, event: 'roll' | 'sale' })` (`'roll'` unchanged byte
for byte), which `RollPmccShortCallForm` and the sell-short preview share.

### Service-layer PMCC subsequent short (us-115)

`sellPmccShortPosition(db, positionId, payload, { today })` in
`src/main/services/sell-pmcc-short-position.ts` → `SellPmccShortResult`
(`position`, `shortLeg`, `cycleNumber` and `AppendPmccSnapshotResult<'PMCC_SHORT_OPEN'>`).
It reuses `loadPmccRollContext` / `logPmccRollRejection` but not
`recordPmccRoll` (one leg, no pair). Logging: INFO `pmcc_short_call_sold
{ positionId, cycleNumber, contracts, basisPerShare }` and
`pmcc_sell_short_rejected`; DEBUG the floor dates and the projected basis.

### Renderer preview helpers: `pmcc-sell-short.ts` (us-115)

`src/renderer/src/lib/pmcc-sell-short.ts` — display math for the sell-short
sheet: `sellPmccShortPreview` (formulas under
[PMCC subsequent short call](#pmcc-subsequent-short-call-us-115)),
`lastEndedCycle`, `previousCycleLine`, `coverageCardLine` and
`uncoveredContractsNote`. The coverage label (`LEAPS open · no short call` /
`LEAPS + short call open · 1 of 3 covered`) is `pmccCoverageLabel` in
`src/renderer/src/lib/pmcc-coverage.ts`.

### Core cycle fold: `pmcc-cycle.ts` (us-119)

`src/main/core/pmcc-cycle.ts` — pure, no I/O, imported by main and renderer.
Named here, not expanded; formulas are under
[PMCC short-call retirement](#pmcc-short-call-retirement-us-119):

- `cycleNet(contributions, shares)` → `PmccCycleNet` (`netPerShare`,
  `netTotal`; signed, credit positive, fees included).
- `extendCycleNet(net, contribution, shares)` — the one-step fold.
- `cycleDaysHeld(openedOn, endedOn)`.
- `percentOfMaxCaptured(net, max)` → 4-dp percent string or `null`.
- `findOpenCycle(timeline, openShort)` → the latest `OPEN` / `UNRECORDED`
  cycle (`PmccUnendedCycle`) whose current contract has the short's strike
  and expiration, else `null`.
- `retireCycle({ cycle, shares, outcome, endedOn, contribution })` →
  `PmccRetiredCycle<O>` (`number`, `outcome`, `netPerShare`, `netTotal`,
  `percentOfMax`, `rollCount`, `daysHeld`, `endedOn`), where
  `PmccRetireOutcome` is `'EXPIRED' | 'CLOSED'`.

### Service-layer PMCC short retirement (us-119)

`src/main/services/pmcc-short-retire-record.ts` is the shared write path:
`retireShort(outcome, openShort, terms, now)` builds the terminal leg (not yet
written), `retiredCycleFor(db, { openLegs, retirement, today })` returns the
retired cycle from the pre-write timeline (`shares` from the LEAPS contracts,
`contribution` from `legContribution(leg)`), and
`recordPmccShortRetirement(db, retirement)` inserts the leg and appends the
snapshot in one transaction (DEBUG `pmcc_short_retire_leg_inserted`,
`pmcc_short_retire_snapshot_appended`). The services are
`expirePmccShortPosition` and `closePmccShortEarlyPosition`, each
`(db, positionId, payload, { today, now? })`, returning
`ExpirePmccShortResult` / `ClosePmccShortResult` — `RetirePmccShortResult<O>`
in `src/main/schemas.ts`: `position` (`phase: 'PMCC_OPEN'`), `leg`, `cycle:
PmccRetiredCycle<O> | null`, and `AppendPmccSnapshotResult` (`snapshot`,
`ledger`). Logging: INFO `pmcc_short_expired` / `pmcc_short_closed_early` with
the cycle number and net, and `pmcc_short_expire_rejected` /
`pmcc_short_close_rejected`.

### Renderer preview helpers: `pmcc-retire.ts` (us-119)

`src/renderer/src/lib/pmcc-retire.ts` — display math and copy for the two
retire sheets: `closeEarlyPreview` (→ `PmccCloseEarlyPreview`),
`isShortExpirationPassed`, `pmccCloseAdvisory` and the line builders
(`expiredCycleNetLine`, `closedCycleNetLine`, `previewNetLine`,
`basisAfterLine`, `effectiveAfterLine`, …). `pmccBasisAfter(ledger,
contribution)` moved into `src/renderer/src/lib/pmcc-roll.ts`, extracted from
`pmccPostRollEffectiveCost`. Signs use U+2212 `−`.

### Core settlement: `settlePmccClose` (us-120)

`settlePmccClose(input: PmccCloseSettlementInput): PmccCloseSettlement` in
`src/main/core/costbasis.ts` — `{ salePricePerShare, contracts, fees,
basisTotal }` → `{ proceeds, settlementCash, finalPnl, percentOfBasis }`.
Property-tested for reconciliation, scaling by contracts, monotonicity in
price and fees, and the sign of `percentOfBasis`.

### Service-layer PMCC close (us-120)

`closePmccPosition(db, positionId, payload, { today })` in
`src/main/services/close-pmcc-position.ts` reads the ledger from
`PositionDetail.pmccLedger`, settles with `settlePmccClose`, and writes the
`LEAPS_CLOSE` leg, the `positions` close and the `PMCC_LEAPS_CLOSED` snapshot
(with `finalPnl`) in one `db.transaction()`, snapshot last. INFO
`pmcc_position_closed` carries `finalPnl`.

### Renderer preview helpers: `pmcc-close-view.ts` (us-120)

`src/renderer/src/lib/pmcc-close-view.ts` — `closePmccLeapsCard`,
`closePmccPositionCard`, `closePmccResult` (→ `ClosePmccResultView | null`;
`null` until a positive price and non-negative fees are entered) and `closePmccSuccess`. Signs use
U+2212 `−`.

### Core settlement: `settlePmccAssignment` (us-111)

`settlePmccAssignment(input: PmccAssignmentSettlementInput)` in `src/main/core/costbasis.ts`. The
input and the result are both discriminated on `settlement`. A generic `Extract` return narrows the
result to the input's settlement.

- `EXERCISE` returns `exerciseCost`, `deliveryCash`, `fees`, `settlementCash`, `realizedPnl` and
  `extrinsicForfeited`. The extrinsic is `null` without a `LeapsMark`.
- `SELL_AND_COVER` returns `saleProceeds`, `shareCost`, `deliveryCash`, `fees`, `settlementCash`,
  `realizedPnl` and `extrinsicCaptured`.
- `COVER_AND_KEEP` returns `shareCost`, `deliveryCash`, `coverCost`, `coverPerShare`,
  `coverDirection` and `contribution`.

It is property-tested for:

- the max-if-called oracle;
- extrinsic captured = sell and cover − exercise;
- reconciliation;
- scale invariance;
- monotonicity in fees and prices;
- contribution agreement.

### Service-layer PMCC assignment (us-111)

`assignPmccShortPosition(db, positionId, payload, { today, now? })` is in
`src/main/services/assign-pmcc-short-position.ts`. It reads the ledger from
`PositionDetail.pmccLedger` and settles through `settleAssignment`
(`src/main/services/pmcc-assignment-legs.ts`, which has no quote). One `db.transaction()` then
writes the legs, the `positions` close (for a closing settlement) and the snapshot, last. INFO
`pmcc_assignment_recorded` carries `realizedPnl` or `coverPerShare`.

### Renderer preview helpers: `pmcc-assignment-view.ts` (us-111)

`src/renderer/src/lib/pmcc-assignment-view.ts` has `assignedShortCard`, `assignmentLeapsCard`,
`settlementOptions`, `preselectedSettlement`, `sellAndCoverNote` and `assignmentResultView`. The
last returns an `AssignmentResultView`, discriminated on `kind`, or `null` while a price the
settlement reads is undecided or the settlement is blocked. Signs use U+2212 `−`.

### Renderer derivation: `deriveRunningBasis`

Pure helper in `src/renderer/src/lib/deriveRunningBasis.ts`. Not part of
the core engine — this is display logic.

```typescript
type SnapshotInput = { snapshotAt: string; basisPerShare: string }

export function deriveRunningBasis<T extends { fillDate: string }>(
  legs: T[],
  snapshots: SnapshotInput[]
): Array<T & { runningCostBasis: string | null }>
```

Inputs are the position's legs (sorted `fill_date ASC`) and full snapshot
history in `allSnapshots` order (trade date, then recording order;
us-126). The helper stable-sorts snapshots by `snapshotEventDate`
(`snapshotAt.slice(0, 10)`, the literal trade date `makeSnapshotAt` wrote,
not an instant), so within a day the input order — recording order — is
kept. Returns the same legs enriched with `runningCostBasis`: the
`basis_per_share` of the day's snapshot paired with that leg, else the
last one carried forward — or `null` if no snapshot has been seen yet at
that point (and always `null` on `ROLL_FROM`). `SnapshotInput` stays a
plain type: order is a property of the array, not of an element.

<!-- /generated -->

<!-- generated:from us-4,us-5,us-6,us-7,us-8,us-8-pct-fix,us-10,us-11,us-12,us-14,us-16,us-33,us-101,us-103,us-104,us-105,us-115,us-119,us-120,us-111,us-126 -->

## Snapshot row reference

`cost_basis_snapshots` columns (from `migrations/001_initial_schema.sql`,
extended by `migrations/004_add_trigger_event_to_snapshots.sql`):

| Column                    | Type        | When set                                                                                                                                                   | When null                                  |
| ------------------------- | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `id`                      | TEXT (UUID) | always — new UUID per row                                                                                                                                  | never                                      |
| `position_id`             | TEXT FK     | always — parent position                                                                                                                                   | never                                      |
| `basis_per_share`         | TEXT (4 dp) | always — effective basis after the event                                                                                                                   | never                                      |
| `total_premium_collected` | TEXT (4 dp) | always — running total across the chain                                                                                                                    | never                                      |
| `final_pnl`               | TEXT (4 dp) | set on terminal events (close, expiry, call-away)                                                                                                          | open snapshots, rolls, assignment, CC open |
| `annualized_return`       | TEXT        | future story — reserved                                                                                                                                    | always today                               |
| `trigger_event`           | TEXT        | always — which lifecycle event produced this row                                                                                                           | never (defaults to `'UNKNOWN'`)            |
| `snapshot_at`             | TEXT (ISO)  | always — `makeSnapshotAt(eventDate)`: trade date + local clock time of recording + literal `Z`; the date part orders history, the time part orders nothing | never                                      |
| `created_at`              | TEXT (ISO)  | always — insert timestamp (orders nothing; can tie)                                                                                                        | never                                      |
| `rowid` (implicit)        | INTEGER     | always — **recording order**; picks the current row and breaks ties within a trade date                                                                    | never                                      |

Snapshot order (us-126), owned by `src/main/services/snapshot-order-sql.ts`:

```sql
-- current snapshot of position p (latestSnapshotSubquery)
SELECT id FROM cost_basis_snapshots
WHERE position_id = p.id
ORDER BY rowid DESC
LIMIT 1

-- history (SNAPSHOT_HISTORY_ORDER)
... WHERE position_id = ? ORDER BY substr(snapshot_at, 1, 10) ASC, rowid ASC
```

Invariants this relies on (no code enforces them): rows are never deleted
or updated in production and the database is never `VACUUM`ed, so `rowid`
order equals recording order; a snapshot with `final_pnl` is the last row
recorded for its position. The table has no `INTEGER PRIMARY KEY`, so
`VACUUM` may renumber rowids (SQLite copies rows in rowid order, so the
order survives in practice, but that is not guaranteed). Index
`idx_snapshots_position_at (position_id, snapshot_at DESC)` serves the
`position_id` lookup; no index was added.

`trigger_event` values (`TriggerEvent` in `src/main/schemas.ts`; no SQL
CHECK): wheel `CSP_OPEN`, `CSP_CLOSE`, `CSP_EXPIRE`, `CSP_ASSIGN`,
`CSP_ROLL`, `CC_OPEN`, `CC_ROLL`, `CALL_AWAY`; PMCC (`PmccTriggerEvent`)
`PMCC_OPEN`, `PMCC_SHORT_OPEN`, `PMCC_SHORT_EXPIRED`, `PMCC_SHORT_CLOSED`,
`PMCC_SHORT_ROLL`, `PMCC_LEAPS_ROLL`, `PMCC_LEAPS_CLOSED` (us-120),
`PMCC_ASSIGNMENT_CLOSED`, `PMCC_SHORT_ASSIGNED` (us-111).

**PMCC rows** use the ledger convention. `basis_per_share` is
`PmccLedgerResult.basisPerShare`, per share of LEAPS contract, and **may be
negative**. `total_premium_collected` is `shortCreditsTotal`, the short-call
credits to date in dollars after short-leg fees. `final_pnl` is `NULL` except on
the terminal `PMCC_LEAPS_CLOSED` row (us-120) and the terminal `PMCC_ASSIGNMENT_CLOSED` row
(us-111). Each
PMCC leg event writes exactly one row, through `appendPmccSnapshot` only.
Unlike the wheel, a PMCC expiration **does** write a row. For PMCC display,
the read paths recompute from legs, and these rows are the audit chain.
`PMCC_SHORT_ROLL` rows are written in production by the us-104 short-call
roll, `PMCC_LEAPS_ROLL` rows by the us-105 LEAPS roll and `PMCC_SHORT_OPEN`
rows by the us-115 subsequent short sale, and `PMCC_SHORT_EXPIRED` /
`PMCC_SHORT_CLOSED` rows by the us-119 expiration and buyback (`snapshot_at`
from the event's fill date — for an expiration, the contract's expiration). A
`PMCC_SHORT_EXPIRED` row repeats the prior basis; a `PMCC_SHORT_CLOSED` row
carries the raised basis. The us-120 close writes one `PMCC_LEAPS_CLOSED` row
(`snapshot_at` from the sale's fill date) that repeats the pre-sale basis and
carries `final_pnl` (XYZ: `8.5000`, `1400.0000`, `1560.0000`); it is the
position's last row. A us-111 assignment writes exactly one row, dated the closing date:

- exercise and sell and cover write `PMCC_ASSIGNMENT_CLOSED`, which repeats the pre-assignment
  basis and carries `final_pnl` (XYZ: `6.5500` with `2645.0000` or `2725.0000`), as the position's
  last row;
- cover and keep writes `PMCC_SHORT_ASSIGNED` at the raised basis (XYZ `9.9500`) with `final_pnl
NULL`.

Events that **do not** insert a row: wheel CC close early, wheel CC expiration. Their
P&L is returned in the IPC envelope (`ccLegPnl`) but not persisted — the
CC_OPEN snapshot remains current until the wheel reaches a terminal event.

Unrealized P&L for an open option leg (`computeUnrealizedPnl`) is also
**not** persisted — it's a renderer-driven live calculation on every
quote tick, with no DB column. Only realized basis and terminal P&L
land in `cost_basis_snapshots`.

<!-- /generated -->

<!-- generated:from us-4,us-5,us-6,us-7,us-8,us-8-pct-fix,us-10,us-11,us-12,us-14,us-16,us-33,us-101,us-103,us-104,us-105,us-115,us-119,us-120,us-111,us-126 -->

## Driven by

- [us-4 — Close a CSP early](../features/us-4-close-csp.md)
- [us-5 — Record CSP expiration](../features/us-5-record-csp-expiration.md)
- [us-6 — Record CSP assignment](../features/us-6-record-csp-assignment.md)
- [us-7 — Open covered call](../features/us-7-open-covered-call.md)
- [us-8 — Close a covered call early](../features/us-8-close-covered-call-early.md)
- [us-10 — Record shares called away](../features/us-10-call-away.md)
- [us-11 — Wheel leg-chain display](../features/us-11-leg-history.md)
- [us-12 — Roll an open CSP out](../features/us-12-roll-csp.md)
- [us-14 — Roll an open covered call](../features/us-14-roll-cc.md)
- [us-16 — Sequential roll basis fix](../features/us-16-cost-basis-sequential-rolls.md)
- [us-33 — Live option mid + unrealized P&L](../features/us-33-option-mid-pnl.md)
- [us-101 — Open a PMCC position](../features/us-101-open-pmcc-position.md)
- [us-103 — PMCC cost basis](../features/us-103-pmcc-cost-basis.md)
- [us-104 — Roll a PMCC short call](../features/us-104-roll-pmcc-short-call.md)
- [us-105 — Roll the PMCC LEAPS](../features/us-105-roll-pmcc-leaps.md)
- [us-115 — Sell a subsequent PMCC short call](../features/us-115-sell-subsequent-pmcc-short-call.md)
- [us-119 — Retire the PMCC short call](../features/us-119-retire-pmcc-short-call.md)
- [us-120 — Close a PMCC by selling the LEAPS](../features/us-120-close-pmcc-position.md)
- [us-111 — Record a PMCC short call assignment](../features/us-111-pmcc-short-call-assignment.md)
- [us-126 — Current basis is the most recently recorded](../features/us-126-current-basis-recording-order.md)

<!-- /generated -->

<!-- Hand-written sections below this line are preserved across regeneration. -->
