# Database Tables

<!-- generated:from us-2,us-4,us-5,us-6,us-7,us-8,us-9,us-10,us-11,us-12,us-12-refactor,us-14,us-33,us-35,us-37,us-44,us-50,us-121,us-101,us-103,us-104,us-105,us-115,us-120,us-111 -->

## Overview

Wheelbase persists every wheel position, every option/stock leg, and every
basis-changing event in a single SQLite database. The wheel-domain core is
three tables deep — **`positions`** owns one row per wheel, **`legs`** owns
one row per sold/bought/expired/assigned option (and one row per
stock-assignment marker), and **`cost_basis_snapshots`** owns an append-only
history of effective per-share basis and final P&L. Three supporting tables
sit alongside the domain core: **`pending_assignments`** records broker-detected
assignments awaiting trader confirmation, **`credential_settings`** holds
encrypted broker credentials, and **`app_settings`** is a generic key/value
store for non-secret settings (broker environment selection, poll watermarks).
Separate market-data tables sit outside the wheel domain entirely:
**`iv30_reading`** stores one 30-day implied-volatility reading per underlying
per exchange session, with every input that produced it, and **`iv30_gap`**
records sessions the engine tried and could not read — together the series IV
rank is derived from on read ([US-121](../features/us-121-iv-rank-from-own-iv-history.md), migration 016, which dropped the
Barchart-era `ivr_snapshot`). Finally,
**`alerts`** holds the management-alert set produced by the scheduled
evaluation job: at most one **open** alert per `(position, rule)`, with cleared
conditions resolved in place (rows are never deleted, so the table doubles as
an audit trail).
SQLite is the source of truth; Alpaca is the execution layer only.

Money values are stored as `TEXT` at 4 dp and converted to/from `decimal.js`
at the boundary using `ROUND_HALF_UP` via the `round4` helper. Dates
are ISO `YYYY-MM-DD` strings; timestamps are ISO 8601 strings. Foreign keys
on `legs.position_id` and `cost_basis_snapshots.position_id` reference
`positions.id`. The only SQL CHECK on the domain core is
`legs.instrument_type` (post-migration 003); `legs.leg_role`, `legs.action`
and `cost_basis_snapshots.trigger_event` are plain `TEXT` whose vocabulary is
enforced by the Zod/TypeScript enums, which is why new values (the wheel
roles, the PMCC roles and PMCC trigger events of US-101 / US-103) ship
without a migration. The same holds for new row conventions: US-104's PMCC
short-call roll, US-105's PMCC LEAPS roll and US-115's subsequent short
call write only existing columns and values.

Migrations are SQL files in `migrations/` discovered by filename order via
`src/main/db/migrate.ts`. See [Migrations](./migrations.md) for the change
log; see [Wheel Lifecycle](../domain/wheel-lifecycle.md) for how the tables
move together through `CSP_OPEN → HOLDING_SHARES → CC_OPEN → WHEEL_COMPLETE`
and [Cost Basis](../domain/cost-basis.md) for how snapshots are produced.

<!-- /generated -->

<!-- generated:from us-2,us-4,us-5,us-6,us-7,us-8,us-9,us-10,us-11,us-12,us-12-refactor,us-14,us-33,us-57-58,us-101,us-104,us-105,us-115,us-120,us-111 -->

## `positions`

One row per wheel. The row is created at CSP open, updated on phase
transition, and never deleted — closed positions stay in the table so the
list view can render an "Active" / "Closed" split.

### Columns

| Column                           | Type    | Nullable | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------------------------- | ------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                             | TEXT    | No       | UUID primary key                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `ticker`                         | TEXT    | No       | Equity symbol, uppercase                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `strategy_type`                  | TEXT    | No       | Strategy identifier: `'WHEEL'` or `'PMCC'` (US-101 writes `'PMCC'`; column pre-dates it, no migration)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `phase`                          | TEXT    | No       | Lifecycle phase (`CSP_OPEN`, `HOLDING_SHARES`, `CC_OPEN`, `WHEEL_COMPLETE`, `CSP_CLOSED_PROFIT`, `CSP_CLOSED_LOSS`; `PMCC_OPEN` for `strategy_type = 'PMCC'`, US-101; terminal `PMCC_CLOSED`, US-120)                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `status`                         | TEXT    | No       | `ACTIVE` or `CLOSED`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `opened_date`                    | TEXT    | No       | ISO date when the wheel was opened                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `closed_date`                    | TEXT    | Yes      | ISO date set when the position transitions to a terminal phase                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `account_id`                     | TEXT    | Yes      | Broker account identifier the position belongs to; `NULL` when unassigned                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `contracts`                      | INTEGER | No       | Contracts on the original CSP (shares held after assignment = `× 100`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `notes`                          | TEXT    | Yes      | Free-form trader notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `thesis`                         | TEXT    | Yes      | Free-form trade thesis                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `tags`                           | TEXT    | No       | JSON-encoded array of trader tags; `NOT NULL DEFAULT '[]'`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `profit_target_percent`          | INTEGER | Yes      | Per-position profit-target override (1-99); `NULL` → inherit the global default (the `alert_default_profit_target_percent` `app_settings` key, edited via US-57's Settings page, else hardcoded `DEFAULT_PROFIT_TARGET_PERCENT = 50`). Added by migration `005`. No DB `CHECK` — validation lives in the service layer, enforced by the `positions:save-alert-overrides` IPC (`src/main/services/save-position-alert-overrides.ts`). See [us-33 — Option Mid & Unrealized P&L](../features/us-33-option-mid-pnl.md) and [us-57-58 — Configurable Alert Thresholds](../features/us-57-58-configurable-alert-thresholds.md). |
| `management_window_dte_override` | INTEGER | Yes      | Per-position management-window override, in DTE (6-45); `NULL` → inherit the global default (the `alert_default_management_window_dte` `app_settings` key, edited via US-57's Settings page, else hardcoded `DEFAULT_MANAGEMENT_WINDOW_DTE = 21`). Added by migration `010_add_management_window_dte_override.sql`. No DB `CHECK` — validation lives in the service layer, enforced by the `positions:save-alert-overrides` IPC (`src/main/services/save-position-alert-overrides.ts`). See [us-57-58 — Configurable Alert Thresholds](../features/us-57-58-configurable-alert-thresholds.md).                             |
| `created_at`                     | TEXT    | No       | ISO timestamp at row insert                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `updated_at`                     | TEXT    | No       | ISO timestamp, refreshed on every phase transition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

### How rows change

- **Open** (US-1): row INSERT with `phase='CSP_OPEN'`, `status='ACTIVE'`,
  `closed_date=NULL`.
- **Close CSP early** (US-4): UPDATE `phase` to `CSP_CLOSED_PROFIT` or
  `CSP_CLOSED_LOSS`, `status='CLOSED'`, `closed_date=close fill date`.
- **Expire CSP** (US-5): UPDATE `phase='WHEEL_COMPLETE'`, `status='CLOSED'`,
  `closed_date=expiration date`.
- **Assignment** (US-6): UPDATE `phase='HOLDING_SHARES'` only; `status` and
  `closed_date` stay unchanged (wheel still in flight).
- **Open CC** (US-7): UPDATE `phase='CC_OPEN'`.
- **Close CC early** (US-8) or **CC expires** (US-9): UPDATE
  `phase='HOLDING_SHARES'`; wheel stays `ACTIVE`.
- **Shares called away** (US-10): UPDATE `phase='WHEEL_COMPLETE'`,
  `status='CLOSED'`, `closed_date=CC expiration date`. Terminal — no
  further phase transitions are valid from `WHEEL_COMPLETE`.
- **Roll CSP** (US-12): no UPDATE — phase stays `CSP_OPEN`; the new
  `ROLL_TO` leg becomes the effective active leg.
- **Roll CC** (US-14): no UPDATE — phase stays `CC_OPEN`; the new
  `ROLL_TO` leg becomes the effective active CC leg.
- **Open PMCC** (US-101): row INSERT with `strategy_type='PMCC'`,
  `phase='PMCC_OPEN'`, `status='ACTIVE'`, `opened_date = long.fillDate`,
  `closed_date=NULL`, `tags='[]'`, written in one transaction with both
  legs and the opening snapshot (see [`legs`](#legs)). No wheel mutation
  applies to it — their phase guards reject `PMCC_OPEN`, and wheel-only
  jobs filter `phase IN ('CSP_OPEN','CC_OPEN')` / `phase = 'CSP_OPEN'`, so
  they skip it by construction. The `PMCC_` prefix is what keeps those
  filters correct; see the
  [phase and leg-role names ADR](../architecture/02-adrs/pmcc-phase-and-leg-role-names.md).
  Driven by [us-101 — Open a PMCC position](../features/us-101-open-pmcc-position.md).
- **Roll PMCC short call** (US-104): no UPDATE — `phase` stays
  `PMCC_OPEN` and `updated_at` is not bumped (parity with the wheel CC
  roll). Driven by
  [us-104 — Roll the short call on a PMCC](../features/us-104-roll-pmcc-short-call.md).
- **Roll PMCC LEAPS** (US-105): no UPDATE either — `phase` stays
  `PMCC_OPEN`; any open short call is untouched. Driven by
  [us-105 — Roll the PMCC LEAPS](../features/us-105-roll-pmcc-leaps.md).
- **Sell a subsequent PMCC short call** (US-115): no UPDATE — `phase` stays
  `PMCC_OPEN`, `status` `ACTIVE`. There is no LEAPS-only phase: whether a
  short is open is derived from the legs, never stored on this row. Driven by
  [us-115 — Sell a subsequent PMCC short call](../features/us-115-sell-subsequent-pmcc-short-call.md).
- **Close a PMCC by selling the LEAPS** (US-120): UPDATE `phase='PMCC_CLOSED'`,
  `status='CLOSED'`, `closed_date` = the sale's fill date, `updated_at` = now,
  in the same transaction as the `LEAPS_CLOSE` leg and the terminal
  snapshot. Allowed only with no short call open. Terminal — every PMCC
  mutation's phase guard rejects `PMCC_CLOSED`. `PMCC_CLOSED` is a type-only
  addition (no CHECK on `phase`), shared with US-111's assignment close.
  Driven by
  [us-120 — Close a PMCC by selling the LEAPS](../features/us-120-close-pmcc-position.md).
- **Record a PMCC short call assignment** (US-111): an exercise or a sell
  and cover runs the same UPDATE (`phase='PMCC_CLOSED'`, `status='CLOSED'`,
  `updated_at` = now), with `closed_date` = the closing date: the
  assignment date for an exercise, the settlement date for a sell and
  cover. It runs after the legs and before the terminal snapshot, in one
  transaction. Cover and keep makes no UPDATE: `phase` stays `PMCC_OPEN`
  and the position reads as having no short. The phase per settlement comes
  from `PMCC_ASSIGNMENT_SETTLEMENT`. Driven by
  [us-111 — Record a PMCC short call assignment](../features/us-111-pmcc-short-call-assignment.md).

<!-- /generated -->

<!-- generated:from us-2,us-4,us-5,us-6,us-7,us-8,us-9,us-10,us-11,us-12,us-12-refactor,us-14,us-33,us-101,us-103,us-104,us-105,us-115,us-120,us-111 -->

## `legs`

One row per option or stock event attached to a position. Every leg is
written once and never mutated — including rolls, which are recorded as a
**linked `ROLL_FROM` / `ROLL_TO` pair** sharing a `roll_chain_id`. This
immutability is what lets cost basis and P&L be re-derived from leg history.

### Columns

| Column                 | Type    | Nullable | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------- | ------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                   | TEXT    | No       | UUID primary key                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `position_id`          | TEXT    | No       | FK → `positions.id`                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `leg_role`             | TEXT    | No       | Wheel: `CSP_OPEN`, `CSP_CLOSE`, `CC_OPEN`, `CC_CLOSE`, `CC_EXPIRED`, `CALLED_AWAY`, `ROLL_FROM`, `ROLL_TO`, `ASSIGN`, `EXPIRE`; PMCC: `LEAPS_OPEN`, `SHORT_CALL_OPEN` (US-101), `LEAPS_CLOSE`, `SHORT_CALL_CLOSE`, `SHORT_CALL_EXPIRED`, `SHORT_CALL_ASSIGNED` (US-103; `LEAPS_CLOSE` first written by US-120, `SHORT_CALL_ASSIGNED` by US-111), `LEAPS_EXERCISED`, `ASSIGNMENT_COVER` (US-111); PMCC rolls reuse `ROLL_FROM` / `ROLL_TO` |
| `action`               | TEXT    | No       | `SELL`, `BUY`, `EXPIRE`, `ASSIGN`, or `EXERCISE` (see enum evolution below)                                                                                                                                                                                                                                                                                                                                                               |
| `instrument_type`      | TEXT    | No       | `PUT`, `CALL`, or `STOCK` (renamed from `option_type` in migration 003)                                                                                                                                                                                                                                                                                                                                                                   |
| `strike`               | TEXT    | No       | 4-dp Decimal string                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `expiration`           | TEXT    | No       | ISO date                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `contracts`            | INTEGER | No       | Contract count for this leg                                                                                                                                                                                                                                                                                                                                                                                                               |
| `premium_per_contract` | TEXT    | No       | 4-dp Decimal string; `'0.0000'` for `EXPIRE` and `ASSIGN` event markers                                                                                                                                                                                                                                                                                                                                                                   |
| `fill_price`           | TEXT    | Yes      | 4-dp Decimal string; `NULL` for `EXPIRE` and `ASSIGN` legs (no broker fill occurs)                                                                                                                                                                                                                                                                                                                                                        |
| `fill_date`            | TEXT    | No       | ISO date                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `order_id`             | TEXT    | Yes      | Broker order id for the fill; `NULL` for manually entered or event-marker legs                                                                                                                                                                                                                                                                                                                                                            |
| `roll_chain_id`        | TEXT    | Yes      | Shared UUID stamped on both legs of a roll pair; lets the chain be queried as a unit                                                                                                                                                                                                                                                                                                                                                      |
| `fees`                 | TEXT    | No       | Total fees for the leg, dollars, 4 dp, never negative; `NOT NULL DEFAULT '0.0000'` (migration 017, US-101). Wheel legs keep the default; PMCC legs carry their fees                                                                                                                                                                                                                                                                       |
| `created_at`           | TEXT    | No       | ISO timestamp                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `updated_at`           | TEXT    | No       | ISO timestamp                                                                                                                                                                                                                                                                                                                                                                                                                             |

### CHECK constraints

- `leg_role` — **no SQL CHECK**; membership is enforced only by the Zod
  `LegRole` enum (wheel roles plus the eight PMCC roles, see the column
  table). `CC_EXPIRED` and `CALLED_AWAY` (US-11), `LEAPS_OPEN` and
  `SHORT_CALL_OPEN` (US-101), `LEAPS_CLOSE`, `SHORT_CALL_CLOSE`,
  `SHORT_CALL_EXPIRED`, `SHORT_CALL_ASSIGNED` (US-103), and
  `LEAPS_EXERCISED`, `ASSIGNMENT_COVER` (US-111) were all added as
  type-only changes for that reason.
- `action IN ('SELL', 'BUY', 'EXPIRE', 'ASSIGN', 'EXERCISE')` — enforced
  via the Zod `LegAction` enum; no DB CHECK exists on `action` at the SQL
  level (US-5 added `EXPIRE`, US-6 added `ASSIGN`, and US-10 added
  `EXERCISE` as type-only changes for that reason).
- After **migration 003**: `instrument_type IN ('PUT', 'CALL', 'STOCK')`.
  Before the migration the column was named `option_type` with CHECK
  `IN ('PUT', 'CALL')`.

### Indexes

- Implicit primary-key index on `id`.
- Foreign-key index on `position_id` (used by `get-position.ts` and
  `list-positions.ts` to fetch leg history).
- No additional secondary indexes are declared in the extracts; active-leg
  selection is a `LEFT JOIN` with a correlated subquery ordering by
  `fill_date DESC, created_at DESC LIMIT 1`.

### Rolls — linked leg pairs, never in-place updates

A roll closes the current option and opens a new one in the **same
transaction** as two leg INSERTs. The pair is bound by a shared
`roll_chain_id` UUID; the `ROLL_FROM` leg records the buy-to-close
(`action='BUY'`, `premium_per_contract=costToClose`, strike/expiration
copied from the prior leg), and the `ROLL_TO` leg records the sell-to-open
(`action='SELL'`, `premium_per_contract=newPremium`, new `strike` and
`expiration`). The `positions` row is not updated — `phase` stays
`CSP_OPEN` for a CSP roll (US-12) or `CC_OPEN` for a CC roll (US-14). The
active-leg query in `src/main/services/active-leg-sql.ts` therefore resolves
the "current open leg" as the most recent open or `ROLL_TO` leg by
`fill_date DESC, created_at DESC`. The shared `roll_chain_id` UUID is the
only linkage between the paired legs — it lets the `ROLL_FROM` / `ROLL_TO`
pair be queried as a unit. The CSP and CC roll paths write identical row shapes apart from
`instrument_type` (`PUT` vs `CALL`) — the schema and the
`calculateRollBasis()` math are shared (US-14 reuses both unchanged).

PMCC short-call rolls (US-104) and LEAPS rolls (US-105, with the actions
inverted) use the same pair shape on `instrument_type = 'CALL'`, but `activeLegSubquery` deliberately does **not** resolve PMCC
rows — it returns no leg for them, which keeps the alert, polling and
calendar jobs off PMCC positions. The open LEAPS and open short of a PMCC
are instead derived by replaying its legs (`currentLeapsLeg`,
`currentShortCallLeg`, `pmccOpenLegs` in `src/main/services/pmcc-ledger.ts`):
a `SHORT_CALL_OPEN` or the `ROLL_TO` of a chain whose `ROLL_FROM` is a `BUY`
opens the short; `SHORT_CALL_EXPIRED` / `SHORT_CALL_CLOSE` /
`SHORT_CALL_ASSIGNED` closes it. Because that replay runs in `fill_date`
order, a roll's `fill_date` must not precede the open short's (engine rule
`close_date_before_open`) and its `ROLL_TO` expiration must fall after the
roll's `fill_date` (`expiration_not_after_fill`); otherwise the replay would
misread which short is open.

### Enum evolution

- **US-1 (initial schema)**: `LegAction = ['SELL', 'BUY']`,
  `OptionType = ['PUT', 'CALL']`.
- **US-5**: `LegAction` extended to `['SELL', 'BUY', 'EXPIRE']` to record
  CSPs that expired worthless. Type-only change — no DB CHECK exists on
  `action`, so no migration was required.
- **US-6**: `LegAction` extended to `['SELL', 'BUY', 'EXPIRE', 'ASSIGN']`
  for the broker-initiated stock-delivery marker (also type-only). The
  same story **renamed** `option_type → instrument_type` and added
  `'STOCK'` to its CHECK constraint via
  `migrations/003_rename_option_type_to_instrument_type.sql`. After this
  point an `ASSIGN` leg writes `instrument_type='STOCK'` while every other
  leg writes `'PUT'` or `'CALL'`.
- **US-10**: `LegAction` extended to
  `['SELL', 'BUY', 'EXPIRE', 'ASSIGN', 'EXERCISE']` for the call-away
  exercise marker. Type-only change — no migration required. `legs.action`
  remains `TEXT`. The `EXERCISE` value is used exclusively for the
  `CC_CLOSE` / `CALLED_AWAY` leg created when shares are called away; it
  is **distinct from `BUY`**, which remains the buy-to-close action in
  US-8.
- **US-11**: `LegRole` extended with `CALLED_AWAY` (written by US-10's
  call-away path in place of a generic `CC_CLOSE`) and `CC_EXPIRED`
  (written by US-9's CC-expiration path in place of a generic `EXPIRE`).
  Type-only change — no migration required. After this point, `CC_CLOSE`
  remains in use **only** for the US-8 buy-to-close path; terminal CC
  events use the distinct `CALLED_AWAY` / `CC_EXPIRED` roles so the
  renderer's leg-history table can label and annotate them per the
  US-11 mockup.
- **US-101**: `LegRole` extended with `LEAPS_OPEN` (`BUY` / `CALL`) and
  `SHORT_CALL_OPEN` (`SELL` / `CALL`) for the two opening legs of a PMCC.
  Type-only change. The same story added the `fees` column (migration 017) —
  folding fees into `premium_per_contract` would hide them in the recorded
  fill, and a separate fee table was overkill for one number; see the
  [per-leg fees ADR](../architecture/02-adrs/per-leg-fees-on-legs-table.md).
- **US-103**: `LegRole` extended with the four roles US-101 had reserved
  by name — `LEAPS_CLOSE`, `SHORT_CALL_CLOSE`, `SHORT_CALL_EXPIRED`,
  `SHORT_CALL_ASSIGNED` — so the PMCC cost-basis ledger can classify every
  PMCC leg (`LEAPS_*` → long side, `SHORT_CALL_*` → short side; the
  `PmccLegRole` subset). Type-only change, no migration. US-103 writes none
  of them in production; the leg events that do belong to US-104 / 105 /
  111 / 115 / 119 / 120.
- **US-111**: `LegRole` extended with two settlement roles,
  `LEAPS_EXERCISED` (`EXERCISE` / `CALL`) and `ASSIGNMENT_COVER` (`BUY` /
  `STOCK`). Both are in `PMCC_SETTLEMENT_ROLE_VALUES`, so the ledger gives
  them no contribution. A new role was chosen over reusing the wheel's
  `ASSIGN` / `CALLED_AWAY`, which `isPmccLegRole` would reject. Type-only
  change, no migration.

### How rows are inserted

Every lifecycle event inserts exactly one leg row (rolls insert two in one
transaction). The body of each event-specific INSERT is documented per
feature in [the feature pages](../features/); the common shape is:

- `CSP_OPEN` (US-1): `action='SELL'`, `instrument_type='PUT'`, premium and
  fill recorded from the form.
- `CSP_CLOSE` (US-4): `action='BUY'`, `instrument_type='PUT'`, strike /
  expiration / contracts copied from the open leg, `premium_per_contract`
  set to the close price.
- `EXPIRE` (US-5): `action='EXPIRE'`, `premium_per_contract='0.0000'`,
  `fill_price=NULL`, `fill_date` set to the option's expiration date.
  Used for CSPs that expired worthless.
- `ASSIGN` (US-6): `action='ASSIGN'`, `instrument_type='STOCK'`,
  `premium_per_contract='0.0000'`, `fill_price=NULL`, `fill_date` from the
  trader-supplied assignment date.
- `CC_OPEN` (US-7): `action='SELL'`, `instrument_type='CALL'`, manual entry
  with `fill_price=NULL`.
- `CC_CLOSE` (US-8): `action='BUY'`, `instrument_type='CALL'`,
  `fill_price=premium_per_contract` (both = close price), strike /
  expiration / contracts copied from the open CC leg. Used **only** for
  the buy-to-close path.
- `CC_EXPIRED` (US-9): `action='EXPIRE'`, `instrument_type='CALL'`,
  `premium_per_contract='0.0000'`, `fill_price=NULL`, `fill_date` set to
  the CC's expiration date. Distinct leg role per US-11 so the
  worthless-expiry case is labelled and annotated separately from a
  manual buy-to-close in the leg-history table.
- `CALLED_AWAY` (US-10): `action='EXERCISE'`, `instrument_type='CALL'`,
  `premium_per_contract='0.0000'`, `fill_price = CC strike`,
  `fill_date = CC expiration`. Strike, expiration, and contracts (which
  must equal `1` in Phase 1) are copied from the originating `CC_OPEN`
  leg; the trader does not supply them. Terminal — same transaction also
  flips the position to `WHEEL_COMPLETE`/`CLOSED` and writes a final
  cost-basis snapshot with `final_pnl`.
- `ROLL_FROM` / `ROLL_TO` (US-12 for CSP rolls, US-14 for CC rolls): pair
  inserted under one transaction; `instrument_type='PUT'` for the CSP
  roll path and `'CALL'` for the CC roll path. See "Rolls" above.
- `LEAPS_OPEN` + `SHORT_CALL_OPEN` (US-101, `createPmccPosition`): two
  rows inserted in the same transaction as the `positions` row and the
  opening snapshot — **not** a roll pair, so `roll_chain_id` is `NULL` and
  the legs are linked by `position_id` only. LEAPS: `action='BUY'`,
  `instrument_type='CALL'`; short: `action='SELL'`, `instrument_type='CALL'`.
  On both, `premium_per_contract` = `fill_price` = the actual per-share
  fill (4 dp), `fees` = that leg's entered fees, `fill_date` / `strike` /
  `expiration` / `contracts` from the payload. The LEAPS row is inserted
  first and both share one `created_at`, so `GET_LEGS_QUERY`
  (`fill_date ASC, created_at ASC`) returns the LEAPS first on tied fill
  dates. Rows go through the shared `insertPosition` (`services/position-rows.ts`)
  and `insertPmccLeg` helpers (the latter builds a `LegRecord` and hands it
  to the shared `insertLegRow`, see below); any failure rolls back every row, so no
  partial position or standalone leg is left behind. Driven by [us-101 — Open a PMCC position](../features/us-101-open-pmcc-position.md).
- Later PMCC leg events (row shapes fixed by US-103's ledger, written by
  the consumer stories): every PMCC leg is `instrument_type='CALL'`; the
  side comes from `leg_role`, the direction from `action` —
  `SHORT_CALL_OPEN` `SELL` (subsequent short, US-115 — shipped, below), `SHORT_CALL_CLOSE`
  `BUY` and `SHORT_CALL_EXPIRED` `EXPIRE` with premium `0` (US-119),
  `SHORT_CALL_ASSIGNED` (US-111 — shipped, below), `LEAPS_CLOSE`
  `SELL` (US-120 — shipped, below; a settlement leg the ledger skips). US-111's
  `ASSIGNMENT_COVER` row is the one PMCC leg with `instrument_type='STOCK'`. PMCC rolls are an ordinary `ROLL_FROM` / `ROLL_TO` pair
  on one `roll_chain_id` — `BUY`+`SELL` for a short roll, `SELL`+`BUY` for
  a LEAPS roll, side read from the `ROLL_FROM` leg's `action` (US-104 /
  US-105). Until each story ships, e2e records its rows through the
  dev-only `_test:pmcc-record-leg-event` seam. Driven by
  [us-103 — PMCC cost basis](../features/us-103-pmcc-cost-basis.md).
- PMCC short-call roll `ROLL_FROM` + `ROLL_TO` (US-104,
  `rollPmccShortCallPosition`): two rows sharing a fresh `roll_chain_id`,
  both `instrument_type='CALL'`, both `fees='0.0000'` (the roll has no fees
  input), same `contracts` and `fill_date` (default today).
  - `ROLL_FROM` — `action='BUY'`, strike / expiration / contracts copied
    from the open short, `premium_per_contract` = `fill_price` = the
    cost to close (4 dp).
  - `ROLL_TO` — `action='SELL'`, the replacement `strike` (defaults to the
    open short's) and `expiration`, `premium_per_contract` = `fill_price` =
    the new premium (4 dp).

  `groupRollChains` nets the pair `SELL − BUY` (e.g. `2.40 − 3.00 =
−0.6000`) and the ledger classifies it as the short side because the
  `ROLL_FROM` is a `BUY`. Both rows and the `PMCC_SHORT_ROLL` snapshot are
  written in one transaction; a failed snapshot rolls the legs back. No new
  `leg_role` value. Driven by
  [us-104 — Roll the short call on a PMCC](../features/us-104-roll-pmcc-short-call.md).

- PMCC LEAPS roll `ROLL_FROM` + `ROLL_TO` (US-105, `rollPmccLeapsPosition`):
  the same two-row shape with the actions **inverted** — both
  `instrument_type='CALL'`, `fees='0.0000'`, the open LEAPS' `contracts`,
  one `fill_date` (default today, within the current LEAPS' life).
  - `ROLL_FROM` — `action='SELL'`, strike / expiration / contracts copied
    from the open LEAPS, `premium_per_contract` = `fill_price` = the
    proceeds from close (4 dp).
  - `ROLL_TO` — `action='BUY'`, the replacement `strike` (defaults to the
    open LEAPS') and `expiration`, `premium_per_contract` = `fill_price` =
    the replacement debit (4 dp).

  `groupRollChains` nets the pair `SELL − BUY` (`26.00 − 23.50 = +2.5000`,
  a credit) and the ledger classifies it as the long side because the
  `ROLL_FROM` is a `SELL`; the `ROLL_TO` becomes the open LEAPS and the
  anchor of the effective share cost. Both rows and the `PMCC_LEAPS_ROLL`
  snapshot are written in one transaction by the shared `recordPmccRoll`
  (`src/main/services/pmcc-roll-record.ts`), which the short-call roll now
  uses too. Driven by
  [us-105 — Roll the PMCC LEAPS](../features/us-105-roll-pmcc-leaps.md).

- Subsequent PMCC short call `SHORT_CALL_OPEN` (US-115,
  `sellPmccShortPosition`): **one** row, not a pair — `action='SELL'`,
  `instrument_type='CALL'`, `roll_chain_id=NULL`, `strike` / `expiration` /
  `contracts` from the payload (`contracts` 1 … the live LEAPS count; fewer
  is partial coverage), `premium_per_contract` = `fill_price` = the actual
  sale price per share (`money4`), `fees` = the entered fees (`money4`,
  default `0.0000`), `fill_date` default today (Eastern). Built the way
  `insertPmccLeg` builds US-101's short leg and written through
  `insertLegRow`, so US-103's ledger reads it as
  `{ side: 'SHORT', cashPerShare: −fillPrice }` and the timeline as a
  `SHORT_OPEN` event that starts a new cycle (cycle number = count of
  `SHORT_CALL_OPEN` rows, `nextPmccCycleNumber`). Written only when no short
  is open, so at most one open short per PMCC. Its `fill_date` may not
  precede the latest `fill_date` of a `SHORT_CALL_EXPIRED` /
  `SHORT_CALL_CLOSE` / `SHORT_CALL_ASSIGNED` row (`lastShortRetiredOn`) or
  the live LEAPS' fill. The row and its `PMCC_SHORT_OPEN` snapshot are
  written in one transaction; a failed snapshot rolls the leg back. No new
  `leg_role` value, no migration. Driven by
  [us-115 — Sell a subsequent PMCC short call](../features/us-115-sell-subsequent-pmcc-short-call.md).

- PMCC close `LEAPS_CLOSE` (US-120, `closePmccPosition`): **one** row —
  `action='SELL'`, `instrument_type='CALL'`, `roll_chain_id=NULL`, `strike` /
  `expiration` / `contracts` copied from the held LEAPS (all its contracts),
  `premium_per_contract` = `fill_price` = the sale price per share
  (`money4`), `fees` = the entered fees (`money4`, default `0.0000`),
  `fill_date` default today (Eastern). Its `fill_date` may not precede the
  binding floor (`pmccFillDateFloor`: the last short retirement, or the LEAPS
  purchase when no short was retired after it) and may not be in the future.
  It is a **settlement leg**: US-103's ledger gives it no contribution
  (`isPmccBasisLeg` is false for it), so the basis after it equals the basis
  before. Written through `insertLegRow`, then the `positions` UPDATE, then
  the `PMCC_LEAPS_CLOSED` snapshot, in one transaction. No new `leg_role`
  value, no migration. Driven by
  [us-120 — Close a PMCC by selling the LEAPS](../features/us-120-close-pmcc-position.md).

- PMCC short call assignment (US-111, `assignPmccShortPosition`): the
  `SHORT_CALL_ASSIGNED` row first, then the settlement's rows, all
  `roll_chain_id=NULL` and inserted through `insertLegRow`:
  - `SHORT_CALL_ASSIGNED` — `instrument_type='CALL'`, `strike` /
    `expiration` / `contracts` copied from the open short, `fill_price` = the
    strike, `fill_date` = the assignment date. On an exercise or a sell and
    cover: `action='ASSIGN'`, premium `0`, fees `0`. On cover and keep:
    `premium_per_contract` = |share price − strike| (`money4`), `action`
    `BUY` for a debit, `SELL` for a credit or `ASSIGN` for zero, and `fees` =
    the share fees. This makes the cover a short-side contribution, so the
    basis moves (`6.5500` → `9.9500` in the XYZ example).
  - `LEAPS_EXERCISED` (exercise) — `action='EXERCISE'`,
    `instrument_type='CALL'` on the held LEAPS, `premium_per_contract` `0`,
    `fill_price` = the LEAPS strike, `fees` = the LEAPS fees.
  - `LEAPS_CLOSE` (sell and cover) — `action='SELL'` on the held LEAPS,
    `premium_per_contract` = `fill_price` = the sale price, `fees` = the
    LEAPS fees.
  - `ASSIGNMENT_COVER` (sell and cover, cover and keep) —
    `action='BUY'`, `instrument_type='STOCK'`, on the short's `strike` and
    `expiration`, `premium_per_contract` `0`, `fill_price` = the share
    price. `fees` = the share fees on a sell and cover; `0` on cover and
    keep, where the fees ride on the assigned row instead.

  The settlement rows are settlement legs, so the ledger skips them.
  Then comes the `positions` UPDATE (closing settlements only), and last the
  snapshot, in one transaction. No migration. Driven by
  [us-111 — Record a PMCC short call assignment](../features/us-111-pmcc-short-call-assignment.md).

**One full-column insert helper.** `insertLegRow(db, leg: LegRecord)`
(`src/main/services/leg-rows.ts`, US-104) is the single INSERT built from
the same column list `readLegs` maps back — the inverse of the reader. Both
PMCC roll services (through `recordPmccRoll`), the US-115 sell-short service, the US-120 close service, the US-111 assignment service, `createPmccPosition`'s `insertPmccLeg`, the PMCC unit
fixtures and the `_test:pmcc-record-leg-event` seam all go through it. The
wheel open / roll services keep their own literal INSERTs, since they never
build a `LegRecord` first.

<!-- /generated -->

<!-- generated:from us-2,us-4,us-5,us-6,us-7,us-8,us-9,us-10,us-11,us-12,us-12-refactor,us-14,us-33,us-101,us-103,us-104,us-105,us-115,us-120,us-111 -->

## `cost_basis_snapshots`

**Append-only** history of effective per-share basis and final P&L. Every
basis-changing event writes a new row; the opening snapshot is never
mutated. The latest row wins via `ORDER BY snapshot_at DESC LIMIT 1`. This
mirrors the immutable leg-pair pattern used for rolls and gives a free
audit trail of how basis evolved over the life of the wheel.

### Columns

| Column                    | Type | Nullable | Purpose                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------- | ---- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                      | TEXT | No       | UUID primary key                                                                                                                                                                                                                                                                                                                                                                  |
| `position_id`             | TEXT | No       | FK → `positions.id`                                                                                                                                                                                                                                                                                                                                                               |
| `basis_per_share`         | TEXT | No       | 4-dp Decimal string; effective per-share entry price after the event                                                                                                                                                                                                                                                                                                              |
| `total_premium_collected` | TEXT | No       | 4-dp Decimal string; running sum of all premium credits net of debits                                                                                                                                                                                                                                                                                                             |
| `final_pnl`               | TEXT | Yes      | 4-dp Decimal string; **only** set on terminal events (CSP close, CSP expiry, call-away; PMCC close `PMCC_LEAPS_CLOSED`, US-120; PMCC assignment close `PMCC_ASSIGNMENT_CLOSED`, US-111)                                                                                                                                                                                           |
| `annualized_return`       | TEXT | Yes      | Reserved for a future story; written as `NULL` today                                                                                                                                                                                                                                                                                                                              |
| `trigger_event`           | TEXT | No       | Event that wrote the row (`TriggerEvent`); `NOT NULL DEFAULT 'UNKNOWN'` (migration 004), no CHECK. PMCC values (`PmccTriggerEvent`, US-103): `PMCC_OPEN`, `PMCC_SHORT_OPEN`, `PMCC_SHORT_EXPIRED`, `PMCC_SHORT_CLOSED`, `PMCC_SHORT_ROLL`, `PMCC_LEAPS_ROLL`; `PMCC_LEAPS_CLOSED` (US-120, terminal); `PMCC_ASSIGNMENT_CLOSED` (US-111, terminal), `PMCC_SHORT_ASSIGNED` (US-111) |
| `snapshot_at`             | TEXT | No       | ISO timestamp used for "latest wins" ordering                                                                                                                                                                                                                                                                                                                                     |
| `created_at`              | TEXT | No       | ISO timestamp                                                                                                                                                                                                                                                                                                                                                                     |

### Which events write a snapshot

| Event                                                | Writes row?                    | `final_pnl`                                                        |
| ---------------------------------------------------- | ------------------------------ | ------------------------------------------------------------------ |
| CSP open (US-1)                                      | Yes                            | `NULL`                                                             |
| Roll CSP (US-12)                                     | Yes                            | `NULL`                                                             |
| Close CSP early (US-4)                               | Yes                            | `(openPremium − closePrice) × contracts × 100`                     |
| Expire CSP worthless (US-5)                          | Yes                            | equals `total_premium_collected` (100% captured)                   |
| Record assignment (US-6)                             | Yes                            | `NULL` (position still active)                                     |
| Open covered call (US-7)                             | Yes                            | `NULL`                                                             |
| **Close CC early (US-8)**                            | **No**                         | n/a — CC_OPEN snapshot unchanged; `ccLegPnl` returned via IPC only |
| **CC expires worthless (US-9)**                      | **No**                         | n/a — CC_OPEN snapshot unchanged                                   |
| Shares called away (US-10)                           | Yes                            | `(ccStrike − basisPerShare) × contracts × 100` — terminal          |
| Roll CC (US-14)                                      | Yes                            | `NULL`                                                             |
| PMCC open (US-101)                                   | Yes                            | `NULL`                                                             |
| Roll PMCC short call (US-104)                        | Yes — `PMCC_SHORT_ROLL`        | `NULL`                                                             |
| Roll PMCC LEAPS (US-105)                             | Yes — `PMCC_LEAPS_ROLL`        | `NULL`                                                             |
| Sell subsequent PMCC short call (US-115)             | Yes — `PMCC_SHORT_OPEN`        | `NULL`                                                             |
| Close PMCC by selling the LEAPS (US-120)             | Yes — `PMCC_LEAPS_CLOSED`      | `settlementCash − basisTotal` — terminal                           |
| PMCC assignment, exercise or sell and cover (US-111) | Yes — `PMCC_ASSIGNMENT_CLOSED` | `settlementCash − basisTotal` — terminal                           |
| PMCC assignment, cover and keep (US-111)             | Yes — `PMCC_SHORT_ASSIGNED`    | `NULL` (position still open)                                       |
| Any later PMCC leg event (US-103 convention)         | Yes — one row per event        | `NULL`                                                             |

The two "no snapshot" cases are deliberate: at CC close / CC expiry the
existing CC_OPEN snapshot already reflects the CC premium reduction, the
wheel is still in flight, and no final P&L has crystallised yet. The CC
leg's P&L is returned in the IPC envelope as `ccLegPnl` but is not
persisted.

The call-away snapshot is the terminal snapshot for the wheel cycle.
It carries the prior CC_OPEN snapshot's `basis_per_share` and
`total_premium_collected` forward unchanged and sets `final_pnl` to the
share-appreciation P&L `(ccStrike − basisPerShare) × sharesHeld`. The
formula uses the **effective** `basisPerShare` from the latest
pre-call-away snapshot — premium reductions are already baked in and
are never re-added (US-10).

#### PMCC row convention (US-103)

PMCC positions use the same table with their own value domain — no
migration, because `trigger_event` (migration 004) and `basis_per_share`
(`TEXT`) already admit it. Every PMCC leg event appends **one** row, written
only by `appendPmccSnapshot` (`src/main/services/pmcc-ledger.ts`) inside the
transaction that inserts the leg, so a failed event leaves neither a leg nor
a snapshot:

- `basis_per_share` — the running PMCC basis per share of contract, 4 dp:
  `basisPerShare = (leapsCostTotal − shortCreditsTotal) / (leapsContracts × 100)`,
  each side the net of its fills plus its own fees, replayed over every PMCC
  leg by `calculatePmccLedger` (`src/main/core/costbasis.ts`). **May be negative**
  once short-call credits exceed the LEAPS cost; it is not floored at zero.
- `total_premium_collected` — short-call credits to date in dollars, after
  short-leg fees (a short roll contributes its one net amount).
- `final_pnl` — `NULL` on every PMCC row except the terminal one: the
  `PMCC_LEAPS_CLOSED` row carries the settlement's final P&L (US-120), and
  so does US-111's `PMCC_ASSIGNMENT_CLOSED` row.
  `appendPmccSnapshot`'s types require it for a terminal trigger and forbid
  it for every other.
- `trigger_event` — one `PmccTriggerEvent` value (column table above).
- `snapshot_at` — `makeSnapshotAt(eventDate)`, the event's own date, so the
  chain orders by when the trade happened.

The opening `PMCC_OPEN` row US-101 writes from `createPmccPosition` is the
first row of this chain (now routed through `appendPmccSnapshot`); e.g.
`23.0200` / `199.0000` for the $1.00-per-leg fee example. Fees are counted
once, on their own legs (`legs.fees`). The snapshots are the **audit chain**;
displayed PMCC figures are recomputed from legs rather than read back from
the latest snapshot, and tests assert the two agree after every event. See
the [PMCC opening-snapshot ledger ADR](../architecture/02-adrs/pmcc-opening-snapshot-ledger-convention.md)
and [Cost Basis](../domain/cost-basis.md). Driven by
[us-101 — Open a PMCC position](../features/us-101-open-pmcc-position.md) and
[us-103 — PMCC cost basis](../features/us-103-pmcc-cost-basis.md).

The first production writer after the opening row is US-104's short-call
roll: one `PMCC_SHORT_ROLL` row per roll, written by `appendPmccSnapshot`
inside the roll transaction — `basis_per_share` = the post-roll ledger basis
(`21.8000` after a $0.60 debit roll from `21.2000`),
`total_premium_collected` = `shortCreditsTotal` (`320.0000`), `final_pnl`
`NULL`, `snapshot_at = makeSnapshotAt(fillDate)`. The roll contributes one
net amount, never two gross ones. Driven by
[us-104 — Roll the short call on a PMCC](../features/us-104-roll-pmcc-short-call.md).

US-105's LEAPS roll is the second: one `PMCC_LEAPS_ROLL` row per roll, by
the same writer in the same transaction — `basis_per_share` `19.3000`
after a $2.50 credit roll from `21.8000`, `total_premium_collected`
unchanged at `320.0000` (a LEAPS roll moves no short credit), `final_pnl`
`NULL`. Driven by
[us-105 — Roll the PMCC LEAPS](../features/us-105-roll-pmcc-leaps.md).

US-115's subsequent short call is the first production writer of
`PMCC_SHORT_OPEN` (until then only the dev-only `_test:pmcc-record-leg-event`
seam wrote it): one row per sale, by `appendPmccSnapshot(db, positionId,
{ triggerEvent: 'PMCC_SHORT_OPEN', eventDate: fillDate, now })` in the same
transaction as the leg. `basis_per_share` is the ledger over every leg —
`6.5500` after a $1.95 sale from `8.5000` on one LEAPS contract (`7.8500`
when the same contract is sold against three LEAPS contracts, the credit
prorated over all of them) — and it equals the renderer's
`projectPmccLedger` preview exactly, because both sum 4-dp dollar totals.
`total_premium_collected` = `shortCreditsTotal` (`1400.0000 + 195.0000 =
1595.0000` in that example), `final_pnl` `NULL`,
`snapshot_at = makeSnapshotAt(fillDate)`. Driven by
[us-115 — Sell a subsequent PMCC short call](../features/us-115-sell-subsequent-pmcc-short-call.md).

US-120's close writes the PMCC's **terminal** row: one `PMCC_LEAPS_CLOSED`
row by `appendPmccSnapshot(db, positionId, { triggerEvent:
'PMCC_LEAPS_CLOSED', eventDate: fillDate, now, finalPnl })`, appended last in
the transaction that inserts the `LEAPS_CLOSE` leg and closes the
`positions` row. The settlement leg contributes nothing, so
`basis_per_share` and `total_premium_collected` repeat the pre-sale ledger
(`8.5000` / `1400.0000` in the XYZ example), and `final_pnl` =
`sale × 100 × contracts − fees − basisTotal` (`2410.0000 − 0.0000 −
850.0000 = 1560.0000`), `snapshot_at = makeSnapshotAt(fillDate)`. The
closed detail banner reads `final_pnl` from this row. Driven by
[us-120 — Close a PMCC by selling the LEAPS](../features/us-120-close-pmcc-position.md).

US-111's assignment writes one row, by the same writer, last in its
transaction, with `snapshot_at = makeSnapshotAt(closingDate)`; the closing
date is the assignment date for an exercise and the settlement date
otherwise. The trigger comes from `PMCC_ASSIGNMENT_SETTLEMENT`. In the XYZ
example:

- Exercise writes the terminal `PMCC_ASSIGNMENT_CLOSED` row on 2027-08-20:
  `basis_per_share` `6.5500`, `total_premium_collected` `1595.0000`,
  `final_pnl` `2645.0000` (settlement cash `3300.0000` − `655.0000`).
- Sell and cover writes the same trigger on 2027-08-23, with the same basis
  figures and `final_pnl` `2725.0000`. The settlement legs contribute
  nothing, so the basis repeats the pre-assignment ledger.
- Cover and keep writes a `PMCC_SHORT_ASSIGNED` row with `final_pnl` `NULL`
  at the basis the cover raised: `basis_per_share` `9.9500`,
  `total_premium_collected` `1255.0000` (the $340 debit cover on the short
  side).

Driven by
[us-111 — Record a PMCC short call assignment](../features/us-111-pmcc-short-call-assignment.md).

### Tie-breaking on simultaneous snapshots

When two snapshots could share the same `snapshot_at` value (e.g. an
expire event recorded against an opening snapshot written milliseconds
earlier), the new row's `snapshot_at` is bumped by 1 ms so the
`ORDER BY snapshot_at DESC LIMIT 1` query reliably returns the newer row
(US-5).

<!-- /generated -->

<!-- generated:from us-2,us-4,us-5,us-6,us-7,us-8,us-9,us-10,us-11,us-12,us-12-refactor,us-14,us-33 -->

## Money math

- All money is stored as `TEXT` at 4 dp. The renderer formats to 2 dp for
  display.
- All arithmetic uses `decimal.js` with `ROUND_HALF_UP` via the private
  `round4` helper in `src/main/core/costbasis.ts` (not exported; used only
  within that module). No native float math is used anywhere in the core
  engines.
- IPC payloads accept numbers (validated by Zod) and the service layer
  converts to Decimal strings before the SQL INSERT.

<!-- /generated -->

<!-- generated:from us-37 -->

## `credential_settings`

Generic encrypted credential storage for external vendors. US-37 writes Alpaca rows only, one per environment (`paper`, `live`), but the table name stays vendor-agnostic so future brokerages can reuse the model.

### Columns

| Column                  | Type | Nullable | Purpose                                           |
| ----------------------- | ---- | -------- | ------------------------------------------------- |
| `vendor`                | TEXT | No       | Vendor identifier; US-37 writes `'alpaca'`        |
| `environment`           | TEXT | No       | Environment key (`'paper'` or `'live'`)           |
| `key_id_encrypted`      | BLOB | No       | Encrypted Alpaca key ID                           |
| `secret_encrypted`      | BLOB | No       | Encrypted Alpaca secret                           |
| `last_verified_at`      | TEXT | Yes      | ISO timestamp of the last successful verification |
| `account_number_masked` | TEXT | Yes      | Masked account identity like `PA…ABC`             |
| `created_at`            | TEXT | No       | ISO timestamp at insert                           |
| `updated_at`            | TEXT | No       | ISO timestamp at last update                      |

### Constraints and semantics

- Unique key on `(vendor, environment)` guarantees at most one Alpaca paper row and one Alpaca live row.
- Plaintext secrets never persist in SQLite; encryption and decryption are confined to `src/main/services/settings.ts`.
- Massive does not use this table; shared Massive configuration remains outside user settings.

<!-- /generated -->

<!-- generated:from us-37,us-35,us-57-58,us-67 -->

## `app_settings`

Lightweight key/value persistence for non-secret application settings. US-37
introduced the table to remember the active broker environment across launches;
US-35 consumes the same table to persist per-environment assignment-detection
poll watermarks, US-57/58 the global alert thresholds, and US-67 the screening
criteria.

### Columns

| Column       | Type | Nullable | Purpose                         |
| ------------ | ---- | -------- | ------------------------------- |
| `key`        | TEXT | No       | Setting key (primary key)       |
| `value`      | TEXT | No       | Stored value                    |
| `updated_at` | TEXT | No       | ISO timestamp of the last write |

### Known keys

| Key                                   | Owner    | Values                            | Purpose                                                                                                                                  |
| ------------------------------------- | -------- | --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `active_broker_environment`           | US-37    | `'paper'`, `'live'`, or `'none'`  | Trader-selected broker environment. Effective value collapses to `'none'` if the stored environment lacks credentials.                   |
| `assignments_last_poll_at:paper`      | US-35    | ISO-8601 timestamp                | High-water mark passed as `since` to `BrokerProvider.getActivities()` on the paper-env assignment poll.                                  |
| `assignments_last_poll_at:live`       | US-35    | ISO-8601 timestamp                | Same as above for the live environment.                                                                                                  |
| `alert_default_profit_target_percent` | US-57/58 | Integer 1–99 as text              | Global profit-target default; a position's `profit_target_percent` overrides it.                                                         |
| `alert_default_management_window_dte` | US-57/58 | Integer 6–45 as text              | Global management-window default; a position's `management_window_dte_override` overrides it.                                            |
| `screening_criteria`                  | US-67    | JSON `ScreeningCriteria` document | The whole screener criteria object — delta band, DTE window, liquidity gates, optional price ceiling and IV-rank floor, earnings policy. |

### Semantics

- The table is owned by US-37 (migration 006); US-35, US-57/58, and US-67 consume
  it without schema changes — only the set of recognised keys grows.
- **US-67 stores one JSON document, not nine scalar rows.** `appSettings.set`
  writes one key per call and is not transactional, so nine sequential writes could
  half-apply and leave the screener running a delta band from one save with a DTE
  window from another. The criteria are read back through a Zod schema whose every
  field carries a `.default()`, so a missing key, a corrupt value, or a document
  written before a field existed all resolve to the shipped default. Any parse
  failure — or a band that fails an `isAscending` re-check after parsing — falls
  back to the **whole** defaults object rather than a half-merged one. See
  [us-67 — Configure screening criteria](../features/us-67-configure-screening-criteria.md).
- Watermark keys follow the convention `<feature>_last_poll_at:<env>` so
  paper and live state never collide. Watermarks are captured at **poll
  start** (not poll end) — see
  [us-35 — Assignment Detection](../features/us-35-assignment-detection.md)
  for the read-then-update race rationale.
- `appSettings.get/set` lives in `src/main/services/app-settings.ts` and
  always writes `updated_at` on `set()`.
- Effective active broker environment is derived through
  `src/main/services/settings.ts` logic, not by reading
  `active_broker_environment` directly.

<!-- /generated -->

<!-- generated:from us-35 -->

## `pending_assignments`

Broker-detected assignment activities awaiting trader confirmation. A
"pending" row IS the notification — the renderer queries this table directly,
which lets banners survive app restart for free and makes confirm/dismiss a
plain status transition on the same row. Rows are written by the
`detect-assignments` poll job that consumes Alpaca `OPASN` activities; rows
are mutated by the `assignments:confirm` and `assignments:dismiss` IPC
handlers. See [us-35 — Assignment Detection](../features/us-35-assignment-detection.md)
and [us-46 — Polling Scheduler](../features/us-46-polling-scheduler.md).

### Columns

| Column             | Type    | Nullable | Purpose                                                                                                  |
| ------------------ | ------- | -------- | -------------------------------------------------------------------------------------------------------- |
| `id`               | INTEGER | No       | Auto-increment primary key. Used as the opaque handle in IPC confirm/dismiss payloads.                   |
| `position_id`      | TEXT    | No       | FK → `positions.id` (`ON DELETE CASCADE`). TEXT because positions use UUID primary keys.                 |
| `leg_id`           | TEXT    | No       | FK → `legs.id` (`ON DELETE CASCADE`). The open CSP leg whose OCC symbol matched the assignment activity. |
| `activity_id`      | TEXT    | No       | Alpaca activity identifier from the OPASN event. Drives dedupe.                                          |
| `broker_symbol`    | TEXT    | No       | OCC option symbol from the activity (e.g. `AAPL260119P00180000`).                                        |
| `qty`              | INTEGER | No       | Contract quantity reported by the activity.                                                              |
| `transaction_time` | TEXT    | No       | ISO-8601 timestamp from the activity.                                                                    |
| `status`           | TEXT    | No       | `'pending'`, `'confirmed'`, or `'dismissed'` — enforced by CHECK constraint.                             |
| `detected_at`      | TEXT    | No       | ISO timestamp when the row was inserted by the poll job (defaults to `datetime('now')`).                 |
| `confirmed_at`     | TEXT    | Yes      | Set when `status` transitions to `'confirmed'`.                                                          |
| `dismissed_at`     | TEXT    | Yes      | Set when `status` transitions to `'dismissed'`.                                                          |

### Constraints

- `CHECK (status IN ('pending','confirmed','dismissed'))`.
- `FOREIGN KEY (position_id) REFERENCES positions(id) ON DELETE CASCADE`.
- `FOREIGN KEY (leg_id) REFERENCES legs(id) ON DELETE CASCADE`.

### Indexes

- `idx_pending_assignments_status` on `status` — supports the
  `listPending` query (`WHERE status='pending'`).
- `idx_pending_assignments_position` on `position_id` — supports the
  position-list page's "which positions have a pending assignment?" set
  computation.
- `uq_pending_assignments_activity_position` — **compound UNIQUE** on
  `(activity_id, position_id)`. The poll job uses `INSERT OR IGNORE` for
  idempotency; the compound key allows a single OPASN activity to match
  multiple open CSP positions on the same OCC symbol (one pending row per
  position) while still preventing duplicate processing of the same
  `(activity, position)` pair on subsequent polls.

### How rows change

- **Detect** (US-35 poll job): `INSERT OR IGNORE` with `status='pending'`,
  `detected_at=datetime('now')`. One row per `(activity_id, position_id)`
  match.
- **Confirm**: `UPDATE` `status='confirmed'`, `confirmed_at=now`. Wrapped in
  an outer `db.transaction()` so the inner `assignCspPosition` call (which
  transitions the position to `HOLDING_SHARES`, inserts an `ASSIGN` stock
  leg, and writes a cost-basis snapshot) and this status flip are atomic.
- **Dismiss**: `UPDATE` `status='dismissed'`, `dismissed_at=now`. Idempotent
  for already-dismissed rows; rejects confirmed rows with
  `PendingAssignmentError('NOT_PENDING')`.

### Why an integer primary key (not a UUID)

`pending_assignments.id` is `INTEGER PRIMARY KEY AUTOINCREMENT` even though
the rest of the schema uses TEXT UUID PKs. The integer is an opaque server-
generated handle passed back via IPC for confirm/dismiss; it never crosses
trust boundaries beyond the renderer and isn't referenced by any other table.
FK columns (`position_id`, `leg_id`) are TEXT to match their referenced
tables — the green phase corrected an early INTEGER spec that would have
broken referential integrity.

<!-- /generated -->

<!-- generated:from us-121 -->

## `iv30_reading`

Created by `migrations/016_create_iv30_history.sql` ([us-121](../features/us-121-iv-rank-from-own-iv-history.md)). One row per
`(underlying, session, method)`: the session's IV30 **and every input that produced it**, so a
corrected engine can recompute the value without refetching and "why did AAPL read 25 that day?"
is answerable from the row. Rank, percentile and the 52-week range are **not** stored — they are
derived on every read (see
[iv30-series-with-inputs-metrics-on-read](../architecture/02-adrs/iv30-series-with-inputs-metrics-on-read.md)).
No foreign keys; targets are the union of open-position and watchlist tickers.

### Columns

| Column                                                                                               | Type           | Nullable | Purpose                                                                                                                      |
| ---------------------------------------------------------------------------------------------------- | -------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `underlying`                                                                                         | TEXT           | No       | Upper-cased ticker                                                                                                           |
| `session`                                                                                            | TEXT           | No       | `YYYY-MM-DD`, the Eastern session day                                                                                        |
| `method`                                                                                             | TEXT           | No       | Input method, `DEFAULT 'daily_vwap'`; a later method is a new value, not a schema change                                     |
| `engine_version`                                                                                     | INTEGER        | No       | `IV30_ENGINE_VERSION` that produced `iv30`; rows behind the current version are recomputed                                   |
| `observed_at`                                                                                        | TEXT           | No       | ISO instant of the session's close (`trading_session.close_at`)                                                              |
| `iv30`                                                                                               | TEXT           | No       | 30-day IV, 4 dp (e.g. `0.2475`)                                                                                              |
| `underlying_vwap`                                                                                    | TEXT           | No       | SIP daily VWAP, 4 dp                                                                                                         |
| `expiration_tier`                                                                                    | TEXT           | No       | `CHECK IN ('weekly', 'monthly')` — which tier produced the pair                                                              |
| `near_expiration`                                                                                    | TEXT           | No       | `YYYY-MM-DD`                                                                                                                 |
| `near_strike`                                                                                        | TEXT           | No       | 4 dp                                                                                                                         |
| `near_call_vwap`, `near_put_vwap`                                                                    | TEXT           | No       | Option daily VWAPs, 4 dp                                                                                                     |
| `near_call_trades`, `near_put_trades`                                                                | INTEGER        | No       | Daily bar trade count (`n`)                                                                                                  |
| `far_expiration`, `far_strike`, `far_call_vwap`, `far_call_trades`, `far_put_vwap`, `far_put_trades` | TEXT / INTEGER | Yes      | All NULL together when one expiration was used (exactly 30 DTE, or a one-sided bracket); enforced by the writer, not a CHECK |
| `rate`                                                                                               | TEXT           | No       | Risk-free rate used, 4 dp (`0.0450`)                                                                                         |
| `dividend_yield`                                                                                     | TEXT           | No       | Dividend yield used, 4 dp (`0.0000`)                                                                                         |

### Constraints and indexes

- **Primary key** `(underlying, session, method)` — at most one reading per session per method,
  enforced by the key (the old delete-window convention is gone).
- **Index** `idx_iv30_reading_underlying_session_desc` on `(underlying, session DESC)` — "latest
  reading" and window reads.

### How rows change

- **Collect** (`collectIvHistory`, from the nightly `ivr-collect` job, `ivr:collect-now`, or the
  on-demand watchlist-add / position-open trigger): inserts a reading for each **missing** settled
  session (upsert, so a forced re-probe is idempotent), deleting any `iv30_gap` row for that
  session in the same transaction. A session already holding a reading is never re-probed, so a
  same-session rerun leaves the row unchanged.
- **Recompute** (`recomputeIvHistory`, run before each collect): rewrites `iv30` and
  `engine_version` for rows behind the current engine version from the stored inputs; no provider
  call. Rows whose inputs no longer invert are left unchanged.
- Rows are **never deleted** when they age out of the 252-session window.

<!-- /generated -->

<!-- generated:from us-121 -->

## `iv30_gap`

Created by migration 016 ([us-121](../features/us-121-iv-rank-from-own-iv-history.md)). One row per `(underlying, session, method)` the engine
attempted and could not read. A gap is a result, not a reading: it contributes no value, counts
against the 200-of-252 coverage gate, and stops later runs re-probing the session. See
[iv30-gap-rows-except-newest-session](../architecture/02-adrs/iv30-gap-rows-except-newest-session.md).

| Column         | Type | Nullable | Purpose                                               |
| -------------- | ---- | -------- | ----------------------------------------------------- |
| `underlying`   | TEXT | No       | Upper-cased ticker                                    |
| `session`      | TEXT | No       | `YYYY-MM-DD` Eastern session day                      |
| `method`       | TEXT | No       | `DEFAULT 'daily_vwap'`                                |
| `reason`       | TEXT | No       | `CHECK IN ('no_underlying_bar', 'no_tradeable_pair')` |
| `attempted_at` | TEXT | No       | ISO instant of the run                                |

Primary key `(underlying, session, method)`. **Never written for the most recent completed
session** — that session is retried by the next run instead. Deleted when a later write produces a
reading for the session. A ticker with gap rows but no reading reads `insufficient_history` with
coverage 0.

<!-- /generated -->

<!-- generated:from us-44,us-121 -->

## `ivr_snapshot` (dropped)

Created by migration `007` ([us-44](../features/us-44-ivr-snapshot-store-and-scheduler.md)) to hold
one Barchart-scraped IV-rank observation per underlying per day
(`underlying`, `observed_at`, `ivr`, `ivp`, `iv30`, `source = 'barchart'`; PK
`(underlying, observed_at)`, one row per session kept by a delete-then-insert window).
**Dropped by migration 016** ([us-121](../features/us-121-iv-rank-from-own-iv-history.md)) together with its
`idx_ivr_snapshot_underlying_observed_at_desc` index. Its rows were Barchart's rank — a different
quantity from the in-house IV30 series, never comparable with it — and nothing reads or writes the
table any more. See
[barchart-retired-from-code-and-schema](../architecture/02-adrs/barchart-retired-from-code-and-schema.md).

<!-- /generated -->

<!-- generated:from us-50,us-59 -->

## `alerts`

Management alerts produced by the scheduled `alert-evaluation` job. The
evaluation engine in `src/main/core/alerts.ts` matches every active CSP/CC
position against the built-in rules; the persistence layer in
`src/main/services/alerts.ts` upserts open alerts in place and resolves
cleared conditions. Rows are **never deleted** — resolution flips status and
stamps `resolved_at`, so the table is a complete audit trail of what fired and
when. US-50 introduced the table with no IPC surface; the `alerts:list` read
path now exists in `src/main/ipc/alerts.ts`, and US-59 added `alerts:dismiss`.
Added by migration `009`; extended by migration `011`. See
[US-50 — Alert Engine](../features/us-50-alert-engine.md),
[US-59 — Dismiss an Alert](../features/us-59-dismiss-alert.md), and
[Management Alerts](../domain/alerts.md).

### Columns

| Column              | Type | Nullable | Purpose                                                                                                                                                               |
| ------------------- | ---- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                | TEXT | No       | UUID primary key, generated in the service layer via `crypto.randomUUID()`                                                                                            |
| `position_id`       | TEXT | No       | FK → `positions.id`                                                                                                                                                   |
| `rule_code`         | TEXT | No       | Rule identifier; e.g. `EXPIRATION_IMMINENT` or `MANAGEMENT_WINDOW`                                                                                                    |
| `urgency`           | TEXT | No       | `high`, `medium`, or `low`                                                                                                                                            |
| `summary`           | TEXT | No       | Human-readable queue text, e.g. `Expires in 5 days at $180.00 strike`                                                                                                 |
| `quick_action`      | TEXT | No       | Queue button label; Phase 3 always `Review position`                                                                                                                  |
| `status`            | TEXT | No       | `open`, `resolved`, or `dismissed`; `NOT NULL DEFAULT 'open'`                                                                                                         |
| `triggered_at`      | TEXT | No       | ISO timestamp of first firing; never mutated while the alert stays open                                                                                               |
| `last_evaluated_at` | TEXT | No       | ISO timestamp of the most recent re-matching evaluation                                                                                                               |
| `resolved_at`       | TEXT | Yes      | Set when `status` transitions to `resolved` (including a dismissed row that later clears, US-59)                                                                      |
| `dismissed_at`      | TEXT | Yes      | **(US-59, migration 011)** Set once when `status` transitions `open → dismissed`; never cleared, even once the row later moves to `resolved` — permanent audit marker |
| `created_at`        | TEXT | No       | ISO timestamp at row insert                                                                                                                                           |
| `updated_at`        | TEXT | No       | ISO timestamp at last update                                                                                                                                          |

### Indexes

- `idx_alerts_open_unique` — **partial UNIQUE** on `(position_id, rule_code)`
  `WHERE status = 'open'`. Guarantees at most one open alert per
  `(position, rule)` while allowing any number of historical
  `resolved` / `dismissed` rows for the same pair. Full uniqueness on
  `(position_id, rule_code)` was rejected because it would block a rule from
  re-firing after its earlier alert resolved.
- `idx_alerts_status_urgency` on `(status, urgency)` — supports the
  open-management-queue read path (US-51 consumes it).
- `idx_alerts_dismissed_unique` **(US-59, migration 011)** — partial UNIQUE on
  `(position_id, rule_code) WHERE status = 'dismissed'`. Mirrors
  `idx_alerts_open_unique`: at most one _currently_ dismissed row per
  `(position, rule)` at a time, while historical dismissed-then-resolved rows
  accumulate freely.

### State transitions

- `(none) → open` — a rule matches; INSERT with `status='open'`,
  `triggered_at=last_evaluated_at=now`.
- `open → open` — re-match on a later run: in-place UPDATE that preserves
  `triggered_at` and advances `last_evaluated_at` and `summary`.
- `open → resolved` — the condition no longer matches: UPDATE
  `status='resolved'`, `resolved_at=now`; the row is retained and excluded
  from open-queue reads. Resolution is **global** — every open alert whose
  `(position_id, rule_code)` key is absent from the current run's match set is
  resolved, including alerts for positions that have closed, rolled out of
  window, or lost their active option leg.
- `resolved → (new) open row` — if the same rule matches again later, a fresh
  open row is inserted; the old resolved row stays intact (distinct
  `triggered_at` history).
- `open → dismissed` **(US-59)** — the trader dismisses via `alerts:dismiss`:
  UPDATE `status='dismissed'`, `dismissed_at=now`; `triggered_at` untouched.
- `dismissed → dismissed` (blocked re-open, **US-59**) — while a dismissed row
  exists for a key, `upsertOpenAlert` returns `'suppressed'` rather than
  inserting or updating, so a still-true condition can't silently reappear.
- `dismissed → resolved` **(US-59)** — the same global keep-open-key check
  that resolves open rows also retires a dismissed row once its key drops out
  of the current run's match set: UPDATE `status='resolved'`,
  `resolved_at=now`; `dismissed_at` is preserved.
- Dismissing a non-`open` row is rejected (`AlertError`, `NOT_FOUND` or
  `NOT_OPEN`) rather than transitioning the row — **US-59**.

Rows are never deleted. Persistence runs **compute-then-persist**: all pure
engine evaluation happens outside any transaction (per-position `try/catch` so
one bad position cannot abort the run), then every upsert and every resolution
is written inside a single `db.transaction(...)`, so a compute error never
leaves partially written rows.

<!-- /generated -->

<!-- generated:from us-63 -->

## `watchlist`

The candidate-screener bench: one row per ticker a trader is willing to sell puts
on, keyed by normalized (uppercase) `ticker TEXT PRIMARY KEY`. Introduced by
[us-63](../features/us-63-manage-watchlist.md) via `migrations/012_create_watchlist.sql`.

| Column               | Type      | Notes                                                                     |
| -------------------- | --------- | ------------------------------------------------------------------------- |
| `ticker`             | `TEXT` PK | Normalized to uppercase at the service boundary; the entry's identity     |
| `notes`              | `TEXT`    | Nullable free-text thesis (≤ 500 chars, matching `newWheelSchema.thesis`) |
| `own_below_price`    | `TEXT`    | Nullable 4dp money (would-own target price)                               |
| `ivr_trigger`        | `INTEGER` | Nullable IV-rank threshold (0–100)                                        |
| `post_earnings_only` | `INTEGER` | Boolean 0/1, `NOT NULL DEFAULT 0`                                         |
| `core_holding`       | `INTEGER` | Boolean 0/1, `NOT NULL DEFAULT 0`                                         |
| `added_at`           | `TEXT`    | ISO 8601 timestamp, `NOT NULL`                                            |

The structured conditions (`own_below_price`, `ivr_trigger`, `post_earnings_only`,
`core_holding`) are **informational** — they drive the display tags and the future
US-96 Signal, never a screener ranking input. `idx_watchlist_added_at_desc` on
`(added_at DESC)` backs the newest-first list order. No foreign keys — the watchlist
is independent of `positions`; removing a ticker never touches trade history.

<!-- /generated -->

<!-- generated:from us-70,us-98 -->

## `earnings_date`

Created by `migrations/013_create_earnings_date.sql` ([us-70](../features/us-70-earnings-in-window-warning.md)).
The persisted earnings-calendar store: one current row per ticker, overwritten on each
successful fetch via `INSERT … ON CONFLICT (ticker) DO UPDATE`. **No history** — a
deliberate contrast with `ivr_snapshot`, whose composite `(underlying, observed_at)` key
exists because IVR's history _is_ the product. An earnings date is a point-in-time
lookup where a stale value is simply wrong.

### Columns

| Column            | Type   | Notes                                                                                                                                |
| ----------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| `ticker`          | `TEXT` | PRIMARY KEY, upper-cased on write                                                                                                    |
| `next_earnings`   | `TEXT` | `YYYY-MM-DD`, **nullable** — see the three-state table below                                                                         |
| `last_earnings`   | `TEXT` | `YYYY-MM-DD`, **nullable** — latest print strictly before today ([us-98](../features/us-98-ivr-staleness-tiers.md), migration `014`) |
| `checked_through` | `TEXT` | `YYYY-MM-DD`, the `to` bound of the request that produced this row                                                                   |
| `checked_at`      | `TEXT` | ISO timestamp of that request; drives the refresh interval                                                                           |
| `source`          | `TEXT` | NOT NULL DEFAULT `'finnhub'`                                                                                                         |

### Three distinguishable states

The whole point of the table is that these read differently:

| Row state                     | Meaning                                    |
| ----------------------------- | ------------------------------------------ |
| no row                        | never successfully checked                 |
| row, `next_earnings` NOT NULL | a date is scheduled                        |
| row, `next_earnings` IS NULL  | checked, nothing scheduled through horizon |

A NULL date is **positive knowledge**, not absence — it is what stops a refetch loop.
"Could not read the calendar" is never a persisted state; a failed fetch writes no row
and is produced at read time instead.

### `checked_through` lets one row answer two horizons

Two consumers ask different questions of the same table: the earnings-proximity alert
looks ~30 days out, the screener ~90. A stored NULL from a 30-day request does not answer
the 90-day question — there may be an event at day 40. Recording the `to` bound the row
was built from lets a shallow row be reused when it carries a date, and re-fetched only
when its NULL is too shallow for the caller. This replaced a composite
`${ticker}:${lookaheadDays}` cache key, which would have split the two consumers into
separate slots and doubled request volume.

### How rows change

Written only by the read-through store, `src/main/services/earnings-dates.ts` — nothing
else inserts or updates. A ticker is re-fetched when no row exists, when a NULL row is
shallower than the caller's horizon, or when the row's answer has stood longer than its
refresh interval (short for a passed or near-term date, weekly for a distant one). No
foreign keys — the store is keyed by ticker symbol and is independent of `positions` and
`watchlist`.

### `last_earnings` — history, added by US-98

[us-98](../features/us-98-ivr-staleness-tiers.md) needs the _last_ print, not the next
one, to decide whether an IV-rank reading predates it. The Finnhub request was widened to
30 days back and now selects `next` and `last` independently; both are written in the same
upsert. `getEarningsCalendar` is the shared read-through resolver and `getEarnings` is a
next-only projection of it, so [us-70](../features/us-70-earnings-in-window-warning.md)
and the alert callers are unchanged and no ticker is fetched twice.

Two subtleties:

- A **legacy NULL** `last_earnings` (any row written before migration `014`) is
  indistinguishable from a checked-empty lookback. It therefore means "no known print" and
  is never treated as proof that 30 days were checked. There is no backfill and no cadence
  change — rows are enriched on their normal refresh.
- A stored `next_earnings` that has since **passed** is itself evidence of a print. The
  store recovers it as last-print knowledge, taking the later of it and `last_earnings`;
  dropping it left a pre-print reading judged on age alone.

In the read model, `null` last means "the feed answered, and there was nothing";
`undefined` means the knowledge is missing or the refresh was unavailable. Both fall back
to the freshness time tiers alone.

<!-- /generated -->

<!-- generated:from us-98,us-121 -->

## `trading_session`

Created by `migrations/015_create_trading_session.sql` ([us-98](../features/us-98-ivr-staleness-tiers.md)).
The cached exchange calendar behind IV-rank freshness — sessions are exchange facts we
fetch and cache, not rules we derive.

### Columns

| Column     | Type   | Notes                                                               |
| ---------- | ------ | ------------------------------------------------------------------- |
| `date`     | `TEXT` | PRIMARY KEY, `YYYY-MM-DD`, the **Eastern** calendar day             |
| `close_at` | `TEXT` | ISO instant the session ended; **NULL means the exchange was shut** |
| `source`   | `TEXT` | NOT NULL DEFAULT `'alpaca'`                                         |

### One row per calendar day, not per trading day

Closures are stored explicitly. That is the whole design: coverage is derived as
`MIN(date)..MAX(date)`, so a day inside the window with no session was a closure, and a
day outside the window is **unknown** — a different answer, and one that must stay
distinguishable. Certifying a reading as fresh against a window that was never fetched is
exactly the failure this shape prevents.

`close_at` already reflects early closes, so there is no separate half-day concept: a
13:00 ET close is just an earlier instant than a 16:00 one.

### How rows change

Written only by `refreshTradingCalendar` in
`src/main/services/trading-calendar-store.ts`, which upserts the whole fetched range in
one transaction. Reads (`readTradingCalendar`) never fetch — a screen must not hang on the
broker. The daily IVR collector is what keeps the cache ahead of today: it refreshes at
most weekly, over 420 days back through 400 ahead ([us-121](../features/us-121-iv-rank-from-own-iv-history.md) widened the lookback from
US-98's 120 days), and a provider outage leaves the previous rows untouched. Reads span 400 days
back through 70 ahead, enough for the 252-session IV-rank window plus the expiration horizon; a
stored `first_day` later than that bound triggers a one-time refetch on upgraded installs. An
`auth_failed` refresh reports `no_market_data`. The store warns 30 days before coverage runs out, because an exhausted
calendar silently disables every freshness judgement.

No foreign keys — keyed by date, independent of every other table.

<!-- /generated -->

## See also

- [Migrations](./migrations.md) — chronological change log for the schema
  including migration 003 (`option_type → instrument_type`), migration
  005 (`positions.profit_target_percent`), migration 006
  (`credential_settings` / `app_settings`), migration 007
  (`ivr_snapshot`), and migration 008
  (`pending_assignments`).
- [Cost Basis](../domain/cost-basis.md) — how the append-only snapshot
  pattern is produced by each lifecycle event.
- [Wheel Lifecycle](../domain/wheel-lifecycle.md) — phase transitions that
  drive INSERTs into `legs` and UPDATEs to `positions.phase`.
- [us-33 — Option Mid & Unrealized P&L](../features/us-33-option-mid-pnl.md) —
  the feature that introduced `positions.profit_target_percent`.
- [us-37 — Paper/Live Broker Environment Toggle](../features/us-37-paper-live-broker-environment-toggle.md) —
  the feature that introduced `credential_settings` and `app_settings`.
- [us-35 — Assignment Detection](../features/us-35-assignment-detection.md) —
  the feature that introduced `pending_assignments` and the
  `assignments_last_poll_at:<env>` watermark keys in `app_settings`.
- [us-46 — Polling Scheduler](../features/us-46-polling-scheduler.md) —
  the in-memory market-aware scheduler that drives the assignment-detection
  poll job (no schema state of its own).
- [us-44 — IVR Snapshot Store and Scheduler](../features/us-44-ivr-snapshot-store-and-scheduler.md) —
  the feature that introduced `ivr_snapshot` (migration 007) and the
  after-close IVR collection job.
