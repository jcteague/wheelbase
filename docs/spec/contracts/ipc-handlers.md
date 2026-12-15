# IPC Handlers

<!-- generated:from us-2,us-4,us-5,us-6,us-7,us-8,us-9,us-10,us-11,us-12,us-12-refactor,us-13,us-14,us-15,us-32,us-33,us-35,us-37,us-39,us-99,us-116,us-100,us-101,us-103,us-104,us-105,us-115,us-119,us-120,us-111,us-123,us-127,us-114,us-128 -->

## Overview

Every interaction between the renderer and the main process flows through `ipcMain.handle` channels registered under `src/main/ipc/`. Handlers follow a strict envelope contract: they return either `{ ok: true, ...result }` or `{ ok: false, errors: [{ field, code, message }] }` and **never throw to the renderer** (per `CLAUDE.md`). Validation and error normalisation are centralised in two helpers in `src/main/ipc/utils.ts`: `handleIpcCall(logLabel, fn)` wraps any handler with try/catch + structured logging, and `registerParsedPositionHandler(channel, errLabel, schema, service)` adds Zod payload parsing on top for the common "validate → call service → return result" shape used by every position mutation handler.

**Documented envelope deviation (us-35).** The `assignments:confirm` and `assignments:dismiss` handlers return an error envelope with an **additional top-level `code` field** alongside the standard `errors` array: `{ ok: false, code: 'NOT_FOUND' | 'NOT_PENDING' | 'TRANSITION_REJECTED', errors: [{ field: '__root__', code, message }] }`. The deviation exists because `handleIpcCall` cannot express a top-level discriminator alongside the field-level error array, and the renderer's banner state machine switches on the top-level `code` without having to scan the `errors[]` list. The shared helper `pendingAssignmentErrorResponse(err: PendingAssignmentError)` in `src/main/ipc/assignments.ts` produces this shape; treat it as an exceptional pattern, not a precedent — every other handler in this document uses the canonical `{ ok, errors }` envelope.

Two transport patterns are in use. Most handlers are request/response (`ipcRenderer.invoke` ↔ `ipcMain.handle`) and carry a Zod-validated payload from the renderer through to a service function. Some subsystems additionally use **fire-and-forget push events** (`webContents.send` ↔ `ipcRenderer.on`) — stream ticks (`market-data:stock-quote`), stream failures (`market-data:stream-error`), and (us-100) out-of-band IVR readings (`ivr:snapshot-updated`); these are one-way, main → renderer, and have no response envelope. Payload validation happens twice: the renderer adapter (`src/renderer/src/api/*.ts`) maps snake_case form state to camelCase IPC fields, and the main-process handler re-validates via the matching `*PayloadSchema` from `src/main/schemas.ts` before calling the service.

**Broker / market-data namespace split (us-39).** US-39 separated broker concerns from market-data concerns at the IPC layer. The old `AlpacaMarketDataProvider` (which handled both quote data and broker calls) was replaced by two separate providers: `MassiveMarketDataProvider` (market data) and `AlpacaBrokerProvider` (broker). Three new `broker:*` channels (`broker:account`, `broker:market-status`, `broker:activities`) now route to `AlpacaBrokerProvider` via `src/main/ipc/broker.ts`. All `market-data:*` channels routed to `MassiveMarketDataProvider` via `src/main/ipc/market-data.ts`. The `market-data:market-status` channel (which previously forwarded to Alpaca) was served for a time by `broker:market-status`. **[US-116] reversed that**: the exchange session is a fact about the market, not the account, so `market-data:market-status` is canonical again and `broker:market-status` is deleted. `BrokerProvider` is now exactly `getAccountInfo` + `getActivities`, and the `broker:*` namespace is `broker:account` + `broker:activities`.

**Market data back on Alpaca (us-99).** US-99 retired Massive: every `market-data:*` channel now routes to `AlpacaMarketDataProvider` (`src/main/integrations/alpaca-market-data.ts`), which serves Alpaca's free data plan using the same Alpaca credentials the broker uses. **No channel was added, removed or reshaped** — the namespace split above still stands. Two settings shapes changed: `CredentialStatus` (returned by `settings:get-credential-status` and the credential mutations) gained `marketData` and lost `massive` / `massiveLastCheckedAt`, and `settings:test-connection` accepts only `{ vendor: 'alpaca', … }`. `registerMarketDataHandlers` now returns `{ restartStockQuoteStream }`, which `src/main/index.ts` calls from `onBrokerProviderChanged` so a credential change re-authenticates the stock stream. Where a handler entry below says a channel "routes to `MassiveMarketDataProvider`", read `AlpacaMarketDataProvider`; the provider is selected by `marketDataFactory` and the handler files are unchanged.

**Leg shape (`instrumentType`, not `optionType`).** us-6 renamed the leg field `optionType` → `instrumentType` across every handler that returns a leg and added `'STOCK'` as a third enum value (`PUT | CALL | STOCK`). The DB column was renamed from `option_type` to `instrument_type` via `migrations/003_rename_option_type_to_instrument_type.sql`, and the CHECK constraint was expanded accordingly. All handler responses below use `instrumentType`; older plan extracts that still reference `optionType` are stale.

**`LegAction` enum.** Now `'SELL' | 'BUY' | 'EXPIRE' | 'ASSIGN' | 'EXERCISE'` — `'EXPIRE'` was added by us-5 (expire-worthless), `'ASSIGN'` by us-6 (broker-initiated stock delivery), and `'EXERCISE'` by us-10 (broker-initiated shares delivered out via call-away). All are type-only changes; the `legs.action` column has no CHECK constraint.

**`LegRole` enum — terminal events are explicit.** us-11's green phase split previously-overloaded role values into distinct terminal-event values so the renderer can render the right row labels in `LegHistoryTable` without inferring intent from `legRole + action`. `CC_CLOSE` is now reserved for **buy-to-close** covered calls (the path served by `positions:close-cc-early`). `CALLED_AWAY` is the role written by `positions:record-call-away` (was previously emitted as `CC_CLOSE` before us-11). `CC_EXPIRED` is the role written by `positions:expire-cc` (was previously emitted as a generic `EXPIRE` before us-11). `EXPIRE` remains the role for CSP worthless-expiration via `positions:expire-csp`. The `legs.leg_role` column has no CHECK constraint — these are TypeScript/Zod enum extensions only.

**`rollChainId` on legs (us-15).** Every leg in the `LegRecord` shape now carries a `rollChainId: string | null` field. The roll services (`roll-csp-position.ts` and `roll-cc-position.ts`) write a shared UUID onto both halves of a roll pair (ROLL_FROM + ROLL_TO); every other write-path sets `rollChainId: null` explicitly. The `roll_chain_id` column was already present on `legs` (migration 001) — us-15 only exposed it through `positions:get` so the renderer's `buildRollTimeline` can group the two halves of a roll into a single visual section in `LegHistoryTable`. The `activeLeg` returned by `positions:get` still surfaces `rollChainId: null` even when the underlying row has a real UUID (a deliberate scoping decision — `activeLeg` is consumed only by the position header, not the timeline).

**Nested Zod paths are dotted (us-101).** `handleIpcCall` maps a `ZodError` issue to `field: issue.path.join('.') || '__root__'` (previously only the first path segment was kept). Every flat payload is unaffected — a single-segment path joins to itself — while nested payloads now report the full path: `long.fillPrice`, `short.expiration`, and array items as `symbols.0`. `ValidationError`s thrown by an engine with an already-dotted `field` pass through unchanged, so a Zod failure and an engine failure on the same input land on the same key, which maps 1:1 to React Hook Form's nested `setError('long.fillPrice')`. See [us-101 — Open a PMCC position](../features/us-101-open-pmcc-position.md) and the [PMCC validation ADR](../architecture/02-adrs/pmcc-validation-pure-engine-mirrored-by-form-schema.md).

**Two strategies on the positions channels (us-101).** `positions.strategy_type` is now either `'WHEEL'` or `'PMCC'`. PMCC positions are created only through `positions:create-pmcc` and enter the new `PMCC_OPEN` phase; `positions:list` returns a `strategyType`-discriminated union so wheel-only consumers skip PMCC rows by construction. No wheel mutation handler accepts a PMCC position — their phase guards already reject `PMCC_OPEN`.

**PMCC running cost basis is server-derived (us-103).** The PMCC ledger is recomputed from the position's legs on every read by the pure `calculatePmccLedger` (`src/main/core/costbasis.ts`, via `pmccLedgerFromLegs` in `src/main/services/pmcc-ledger.ts`) and handed to the renderer as display-ready 4-dp strings: `positions:get` carries the full `pmccLedger`, `positions:list`'s `PmccListSummary` carries `basisPerShare` / `basisTotal`. No production channel was added — post-entry PMCC leg events are written by US-104/105/111/115/119 (US-104, US-105 and US-115 have since shipped theirs) — so e2e drives them through the dev-only `_test:pmcc-record-leg-event` channel (see [Dev-only handlers](#dev-only-scheduler-handlers-us-35)). See [us-103 — PMCC cost basis](../features/us-103-pmcc-cost-basis.md).

**PMCC short-call roll (us-104).** `positions:roll-pmcc-short` is the first production post-entry PMCC leg event. It reuses the wheel rolls' wire convention (`RollPayloadBaseSchema`, money as numbers formatted to 4 dp in the service) and shape (`RollResultBase<'PMCC_OPEN'>`), but its rules come from the pure `rollPmccShortCall` engine plus the shared `pmccShortRollIssues` in `src/main/core/pmcc-rules.ts` — the same function the renderer form schema consumes, so codes and messages have one home. It records the linked `ROLL_FROM` / `ROLL_TO` pair and calls US-103's `appendPmccSnapshot('PMCC_SHORT_ROLL')` in one transaction; it computes no basis of its own. Because no phase yet distinguishes "PMCC with an open short", `positions:get` now carries `pmccOpenLegs` — the open LEAPS and open short call derived by replaying the legs — and the renderer gates the `Roll Short Call →` action and the leg reference on it. `activeLegSubquery` deliberately still knows no PMCC phase. See [us-104 — Roll a PMCC short call](../features/us-104-roll-pmcc-short-call.md).

**PMCC LEAPS roll (us-105).** `positions:roll-pmcc-leaps` is the second production post-entry PMCC leg event and the inverse of the short roll: it records a `ROLL_FROM` **SELL** (the open LEAPS sold to close) / `ROLL_TO` **BUY** (the replacement) pair and calls `appendPmccSnapshot('PMCC_LEAPS_ROLL')`. It has its own payload schema (money named `proceedsPerContract` / `replacementDebitPerContract`) and result `RollPmccLeapsResult extends RollResultBase<'PMCC_OPEN', 'SELL', 'BUY'>`. Its cross-field rules come from the ordered pure list `pmccLeapsRollIssues` in `src/main/core/pmcc-rules.ts`, which the renderer form schema also consumes; the fill date may not precede the position's last recorded event (`before_last_event`, from the pure `latestFillDate(legs)`). Both PMCC roll services now load, log rejections and write through one shared module (`loadPmccRollContext`, `logPmccRollRejection`, `recordPmccRoll` in `src/main/services/pmcc-roll-record.ts`) and number rolls with `nextPmccRollNumber`. `positions:list`'s PMCC summary now reads the same roll- and expiry-aware `pmccOpenLegs` as `positions:get`. See [us-105 — Roll the PMCC LEAPS](../features/us-105-roll-pmcc-leaps.md).

**PMCC subsequent short call (us-115).** `positions:sell-pmcc-short` is the third production post-entry PMCC leg event and the first production writer of the `PMCC_SHORT_OPEN` trigger: it records one `SHORT_CALL_OPEN` SELL leg against the open LEAPS and calls `appendPmccSnapshot('PMCC_SHORT_OPEN')` in one transaction. The phase stays `PMCC_OPEN` — there is no LEAPS-only phase; "is a short open?" is answered by `pmccOpenLegs`, as before. Its cross-field rules come from the ordered pure list `pmccSubsequentShortIssues` in `src/main/core/pmcc-rules.ts`, which the renderer form schema also consumes. Money crosses as numbers formatted to 4 dp in the service, like every PMCC channel; range checks are left to the engine so a bypassed `0` gets the domain message. It is the first PMCC write channel to take an injected `today` (the handler passes `etDateOf(getCurrentDate())`, the Eastern day `positions:get` uses) rather than `localToday()`. See [us-115 — Sell a subsequent PMCC short call](../features/us-115-sell-subsequent-pmcc-short-call.md).

**PMCC short-call retirement (us-119).** Two more production post-entry PMCC leg events retire the open short call: `positions:expire-pmcc-short` (one `SHORT_CALL_EXPIRED` / `EXPIRE` leg dated the contract's expiration + a `PMCC_SHORT_EXPIRED` snapshot) and `positions:close-pmcc-short` (one `SHORT_CALL_CLOSE` / `BUY` leg at the cost to close + a `PMCC_SHORT_CLOSED` snapshot), each in one transaction through the shared `recordPmccShortRetirement` in `src/main/services/pmcc-short-retire-record.ts`. They are the first production writers of those two roles and triggers; the role / action / trigger per outcome comes from one map, `PMCC_SHORT_RETIREMENT` in `src/main/schemas.ts`. The phase stays `PMCC_OPEN` and the `positions` row is not touched — the position reads `LEAPS open · no short call` because `pmccOpenLegs.short` becomes `null`. Both take the injected Eastern `today` from the handler (`easternToday()` = `etDateOf(getCurrentDate())`, the same day `positions:get` values the timeline at), and both return the retired cycle's figures (`cycle: PmccRetiredCycle | null`), computed by the same `retireCycle` fold in `src/main/core/pmcc-cycle.ts` that the renderer's preview uses. A third, read-only channel `market-data:stock-close` returns one past session's close for the expiration sheet's assignment advisory; it is not part of either write path. See [us-119 — Retire the PMCC short call](../features/us-119-retire-pmcc-short-call.md).

**PMCC close (us-120).** `positions:close-pmcc` ends a LEAPS-only PMCC by recording the LEAPS sale: one `LEAPS_CLOSE` / `SELL` leg (the first production writer of that role), the `positions` row moved to the new terminal phase `PMCC_CLOSED` with `status = 'CLOSED'` and `closed_date`, and a terminal `PMCC_LEAPS_CLOSED` snapshot carrying `final_pnl`, all in one transaction with the snapshot written last. It is the first PMCC channel that writes the `positions` row. The sale settles against the US-103 ledger's `basisTotal` through the pure `settlePmccClose` (the same function the sheet's preview calls), and the ledger skips the sale, so `positions:get`'s `pmccLedger` still reads the pre-sale basis afterwards. Like the US-115 / US-119 channels it takes the injected Eastern `today` from the handler. See [us-120 — Close a PMCC by selling the LEAPS](../features/us-120-close-pmcc-position.md).

**PMCC short call assignment (us-111).** `positions:assign-pmcc-short` records how the trader settled the assignment of the open short call, in one transaction with the snapshot written last. It writes the first production `SHORT_CALL_ASSIGNED` leg and the settlement's legs (`LEAPS_EXERCISED`, or `LEAPS_CLOSE` plus `ASSIGNMENT_COVER`, or `ASSIGNMENT_COVER` alone). Exercise and sell and cover close the position in `PMCC_CLOSED` with a terminal `PMCC_ASSIGNMENT_CLOSED` snapshot carrying `final_pnl`. Cover and keep leaves it `PMCC_OPEN` with no short and writes a `PMCC_SHORT_ASSIGNED` snapshot at the basis the cover raised. Each settlement's phase, trigger and LEAPS role come from one map, `PMCC_ASSIGNMENT_SETTLEMENT` in `src/main/schemas.ts`. Like the US-115 / US-119 / US-120 channels it takes the injected Eastern `today` from the handler. See [us-111 — Record a PMCC short call assignment](../features/us-111-pmcc-short-call-assignment.md).

**Covered-call roll fill-date window (us-127).** `positions:roll-cc` now refuses a roll whose fill date is before the open call was sold, after it expired, or in the future, and its payload's `fillDate` must be an ISO day. The three window codes come from the pure `ccRollFillDateIssues` in `src/main/core/fill-date-window.ts`, the same ordered rule `positions:close-pmcc-short` uses with its own wording. `positions:roll-csp` is unchanged. See [us-127 — Covered-call roll fill-date window](../features/us-127-cc-roll-fill-date-window.md).

**IV rank context on `positions:get` (us-114).** The detail response carries two more fields for every strategy: `ivr` (the underlying's assessed IV rank, or the reason there is none) and `nextEarnings` (the stored next earnings date). Both are read from the store only and degrade to "unknown" instead of failing, so the channel gained no error code. See [us-114 — IV rank context in the PMCC Roll Short Call sheet](../features/us-114-pmcc-roll-ivr-context.md).

**One clock for every position handler (us-128).** `registerPositionsHandlers` derives the market's day once per request from its injected clock (`getCurrentDate`, the system clock by default): `easternToday()` is `etDateOf(getCurrentDate())`. `registerParsedPositionHandler(channel, logLabel, schema, handler)` — declared inside `registerPositionsHandlers` in `src/main/ipc/positions.ts`, and no longer taking `db` — hands every parsed position action `{ today: easternToday() }` as a fourth argument, so the write services are registered directly and none reads a clock or the host's time zone. `positions:create`, `positions:create-pmcc` and `positions:expire-cc` pass the same `{ today }`; `positions:list` passes the clock's instant and `positions:get` reads the clock once. Request and response shapes and error codes are unchanged. A new test-only channel, [`_test:clock-now`](#_testclock-now-us-128), lets the renderer read the same fake clock. See [us-128 — One clock for today and DTE](../features/us-128-one-clock-for-today-and-dte.md).

<!-- /generated -->

<!-- generated:from us-2,us-4,us-5,us-6,us-7,us-8,us-9,us-10,us-11,us-12,us-12-refactor,us-13,us-14,us-15,us-32,us-33,us-35,us-37,us-39,us-44,us-51,us-57-58,us-59,us-99,us-121,us-101,us-103,us-104,us-105,us-107,us-18,us-115,us-119,us-120,us-111,us-127,us-114,us-128,us-112 -->

## Handler reference

Handlers are grouped by namespace. Each subsection documents the request payload, success response, error codes, source path, and the feature page that introduced it.

### `positions:list`

- **Purpose:** hydrate the positions list page with every position plus its active-leg summary (strike, expiration, DTE) and latest cost-basis snapshot (premium collected, effective cost basis). Sorted by DTE ascending with `null` DTE (closed/expired positions) placed last.
- **Request:** none (no payload).
- **Response (success):**
  ```typescript
  {
    ok: true,
    positions: Array<{
      id: string                              // UUID
      ticker: string
      phase: WheelPhase
      status: WheelStatus                     // 'ACTIVE' | 'CLOSED'
      strike: string | null                   // 4 dp TEXT; null when no active option
      expiration: string | null               // ISO date; null when no active option
      dte: number | null                      // computed: (expiration − today).days; null when expiration is null
      premiumCollected: string                // 4 dp TEXT (= totalPremiumCollected from latest snapshot)
      effectiveCostBasis: string              // 4 dp TEXT (= basisPerShare from latest snapshot)
      instrumentType: 'PUT' | 'CALL' | null   // us-33: active leg's instrument_type; null when no active option
      contracts: number | null                // us-33: active leg's contracts; null when no active option
      entryPremiumPerContract: string | null  // us-33: active leg's premium_per_contract (4 dp TEXT); null when no active option
      profitTargetPercent: number | null      // us-33: positions.profit_target_percent override; null → resolved against the saved global default (us-57-58), DEFAULT_PROFIT_TARGET_PERCENT (50) only as final fallback
    }>
  }
  ```
- **Error codes:**

  | field      | code             | message                        |
  | ---------- | ---------------- | ------------------------------ |
  | `__root__` | `internal_error` | `An unexpected error occurred` |

- **Active-leg resolution:** uses the shared `activeLegSubquery()` from `src/main/services/active-leg-sql.ts` so the list and detail views agree — phase-aware (`CSP_OPEN → CSP_OPEN|ROLL_TO`, `CC_OPEN → CC_OPEN|ROLL_TO`) with `ORDER BY fill_date DESC, created_at DESC LIMIT 1` tie-breaking. Positions with no active option (e.g. `HOLDING_SHARES`, `WHEEL_COMPLETE`) return `strike`, `expiration`, and `dte` as `null`; the renderer renders `null` DTE as "Expired".
- **us-33 extension fields:** `instrumentType`, `contracts`, `entryPremiumPerContract` are sourced by extending the active-leg subquery's SELECT to include `l.instrument_type, l.contracts, l.premium_per_contract`. `profitTargetPercent` is read from the new `positions.profit_target_percent` column (added by migration `005_add_profit_target_percent.sql`). All four fields are `null` when no active option leg exists — i.e. on `HOLDING_SHARES`, `WHEEL_COMPLETE`, and any closed phase. `instrumentType` is the authoritative signal for "this row has an open option leg"; the renderer must not couple this purely on `phase`. `profitTargetPercent` is the per-position override only — when `null`, resolution flows through `resolveProfitTarget(override, defaultPercent)` (us-57-58: `src/main/core/alerts.ts`), which falls back to a saved global default before the hardcoded `DEFAULT_PROFIT_TARGET_PERCENT = 50` from `src/main/core/profit-target.ts`; the renderer supplies `defaultPercent` via `useAlertDefaults()` and the alert-evaluation scheduler supplies it via `getAlertDefaults(db)` (`src/main/services/alert-defaults.ts`) so the badge, the alert engine, and both new forms agree. Callers that omit the second argument still get the constant unchanged. `0` is preserved as a real override.
- **Sort order:** DTE ascending, with `null` placed last so the trader sees positions closest to decision points first.
- **Strategy union (us-101):** each element of `positions` is now a `PositionListItem = WheelListItem | PmccListItem`, discriminated on `strategyType` (the same exactly-one-arm pattern as `IpcIvRankPair`). Both arms share `PositionListItemBase` (`id`, `ticker`, `phase` — now including `'PMCC_OPEN'` — `status`, `premiumCollected`, `effectiveCostBasis`, `profitTargetPercent`).
  - **`WheelListItem`:** `strategyType: 'WHEEL'`, `pmcc: null`, and the six active-leg fields above (`strike`, `expiration`, `dte`, `instrumentType`, `contracts`, `entryPremiumPerContract`) exactly as before, still nullable.
  - **`PmccListItem`:** `strategyType: 'PMCC'`, `pmcc: PmccListSummary`, and the six wheel fields typed as literal `null`, so the expiry calendar, `useOptionSnapshots` and `deriveRowDisplay` skip the row without a branch.

  ```typescript
  PmccLegSummary  { strike: string; expiration: string; dte: number; contracts: number }
  PmccListSummary = { long: PmccLegSummary; short: PmccLegSummary | null } // us-105: short null between short calls
                  & Pick<PmccLedgerResult, 'basisPerShare' | 'basisTotal'> // us-103: replaces initialNetDebit
  ```

  - **(us-103)** `basisPerShare` / `basisTotal` are the running PMCC ledger (`pmccLedgerFromLegs`), recomputed from every leg on each read — not read from a snapshot. `initialNetDebit` is no longer on the list summary (it stays on `positions:get`). `PositionListItemBase.effectiveCostBasis` still reads the latest snapshot's `basis_per_share` and `premiumCollected` still reads `total_premium_collected`.
  - **(us-105)** `long` / `short` come from `pmccOpenLegs(legs)` in `src/main/services/pmcc-ledger.ts` — the same roll- and expiry-aware replay `positions:get` exposes as `pmccOpenLegs` — so after a LEAPS roll `long` is the replacement (`ROLL_TO`), after a short roll `short` is the new short, and `short` is `null` once the short expires, closes or is assigned with none reopened. (Before us-105 they came from `pmccOpeningLegs`, a "later rows win" selector that did not consult roll or expiry legs; it has been removed.) **(us-18)** The renderer's minimal `PmccCard` renders one `L` / `S` leg block per open leg (`$80.00 LEAPS · <exp>`, `$110.00 call · <exp>`); when `short` is `null` it omits the `S` block and labels the state `No short open`. (US-105's `PmccPositionRow`, which read `$80.00 / No short open`, is deleted.)
  - Legs for every PMCC row are read by one `IN (...)` query, `readLegsByPosition(db, positionIds)` in `src/main/services/leg-rows.ts` (DEBUG `legs_by_position_read { ids }`), inside `readPmccSummaries` in `list-positions.ts`. A PMCC with no open LEAPS, no ledger, or an open leg whose expiration does not parse is dropped with WARN `pmcc_list_summary_incomplete` (unreachable through `positions:create-pmcc`). A missing leg `fill_price` no longer drops the row — the ledger uses `premiumPerContract`.
  - A PMCC row's own `dte` is `null`; the shared comparator in `src/main/core/position-order.ts` orders it by its open short call's DTE — or, **(us-105)** with no short open, by its LEAPS DTE. **(us-123)** An `ACTIVE` PMCC with no short open now sorts as DTE 0 (`NO_SHORT_ORDER_DTE`; `PositionOrderInput` requires `status`), independent of any alert, while its row still carries the LEAPS DTE; a closed PMCC keeps its LEAPS order. No field changes. `positions:list` is still not wrapped by `handleIpcCall`. The renderer adapter (`src/renderer/src/api/positions.ts`) branches once on `strategyType`; preload types it as `IpcPositionListItem`.
  - **(us-128)** The handler calls `listPositions(db, { now: getCurrentDate() })` with the injected clock. The service derives `today = etDateOf(now)` once (DEBUG `list_positions_query_start { today }`) and every `dte` on the list counts from that Eastern day, so the result does not depend on the host's time zone. No field changes.

- **IV rank on every item (us-112):** `PositionListItemBase` gains `ivr: IvRankPair` — the same pair `positions:get` carries — on wheel and PMCC items alike (the wheel card ignores it until US-88). The handler now calls `listPositions(db, { now: getCurrentDate(), runState })` with the app's shared `IvRunState`; `ListIvrRead = { now, runState }` replaces the bare `{ now }`, and DTE still counts from `etDateOf(now)`. The read is store-only and synchronous, once per distinct ticker, through `readStoredIvRanks` (`src/main/services/stored-iv-ranks.ts`: cached trading calendar + stored last earnings print + run state → `readIvRankLookup`), the same helper `positions:get` now uses. There is no outer catch: each store read degrades to "unknown" with its own WARN (e.g. "Trading calendar has never been fetched; …"), so a no-credentials install still gets every item, each with `ivr.ivRankAbsence.reason === 'not_collected'`. DEBUG `list_positions_ivr_joined { tickers, withReading }`. The renderer's optimistic wheel row (`toWheelListItem`) carries `not_collected` until the next fetch.

  ```typescript
  ivr:
    | { ivRank: { value: string | null; percentile; low; high; observedAt; ageTradingDays;
                  state: 'fresh' | 'aging' | 'stale' | 'expired' | 'predates_earnings' }; ivRankAbsence: null }
    | { ivRank: null; ivRankAbsence: { reason: 'pending' | 'no_market_data' | 'failed' | 'not_collected' }
                                   | { reason: 'insufficient_history'; coverage; window; required } }
  ```

- **Source:** `src/main/services/list-positions.ts`, `src/main/services/stored-iv-ranks.ts`, `src/main/services/active-leg-sql.ts`, `src/main/services/leg-rows.ts`, `src/main/services/pmcc-ledger.ts`, `src/main/core/position-order.ts`; renderer optimistic row `toPmccListItem` in `src/renderer/src/lib/position-list-items.ts` fills `basisPerShare` / `basisTotal` from the create response (equal to the ledger at entry)
- **Driven by:** [us-2 — Position list](../features/us-2-position-list.md), [us-33 — Option Mid + Unrealized P&L](../features/us-33-option-mid-pnl.md), [us-101 — Open a PMCC position](../features/us-101-open-pmcc-position.md) (union; see the [list-item union ADR](../architecture/02-adrs/pmcc-list-item-discriminated-union.md)), [us-103 — PMCC cost basis](../features/us-103-pmcc-cost-basis.md) (ledger fields), [us-105 — Roll the PMCC LEAPS](../features/us-105-roll-pmcc-leaps.md) (open-leg summaries), [us-18 — Position cards](../features/us-18-position-cards.md) (card rendering), [us-128 — One clock for today and DTE](../features/us-128-one-clock-for-today-and-dte.md) (`dte` counted from the injected clock's Eastern day), [us-112 — IVR on the PMCC position card](../features/us-112-pmcc-card-ivr.md) (`ivr` on every item)
- **Note:** us-2 was authored against a FastAPI backend (`GET /api/positions` returning a bare JSON array with snake_case fields `premium_collected` / `effective_cost_basis`). The codebase has since migrated to Electron IPC and the surviving service is `src/main/services/list-positions.ts`. The IPC channel name `positions:list` is **derived** by mirroring the existing `positions:get` namespace convention — us-2's plan referenced it indirectly in the us-4 ADR ("the existing `positions:list` returns summary data only") but did not author the channel itself. Treat the channel name as the most likely identifier rather than authoritative until confirmed against `src/main/ipc/positions.ts`.

### `positions:get`

- **Purpose:** hydrate the position detail page with full position record, current active leg, latest cost-basis snapshot, **the full leg history**, and **the full cost-basis-snapshot history** used by `LegHistoryTable` to derive a per-row running basis.
- **Request:**
  ```typescript
  {
    positionId: string // UUID
  }
  ```
- **Response (success):**

  ```typescript
  {
    ok: true,
    position: {
      id: string
      ticker: string
      phase: WheelPhase
      status: WheelStatus
      openedDate: string        // ISO date
      closedDate: string | null
    },
    activeLeg: {
      id: string
      legRole: string           // 'CSP_OPEN' | 'CC_OPEN' | 'ROLL_TO'
      action: string
      instrumentType: string    // 'PUT' | 'CALL' | 'STOCK'
      strike: string            // 4 dp TEXT
      expiration: string        // ISO date
      contracts: number
      premiumPerContract: string // 4 dp TEXT
      fillDate: string          // ISO date
    } | null,
    costBasisSnapshot: {        // latest snapshot only
      id: string
      basisPerShare: string           // 4 dp TEXT
      totalPremiumCollected: string   // 4 dp TEXT
      finalPnl: string | null         // 4 dp TEXT, set on close
    } | null,
    legs: Array<LegRecord & {   // full leg history, fill_date ASC tie-broken by created_at ASC
      rollChainId: string | null  // us-15: shared UUID linking ROLL_FROM + ROLL_TO; null for every other leg
    }>,
    allSnapshots: Array<{       // full snapshot history, snapshot_at ASC (us-11)
      id: string
      positionId: string
      basisPerShare: string
      totalPremiumCollected: string
      finalPnl: string | null
      snapshotAt: string
      createdAt: string
    }>,
    initialNetDebit: string | null  // us-101: PMCC only, 4 dp, recomputed from both entry legs via calculatePmccOpeningDebit; null for a wheel
    pmccLedger: PmccLedgerResult | null  // us-103: PMCC running ledger; null for a wheel or a PMCC with no open long BUY leg
    pmccOpenLegs: PmccOpenLegs | null    // us-104: open LEAPS + open short call; null for a wheel or a PMCC with no LEAPS leg
    pmccShortRetiredOn: string | null    // us-115: latest fill date of a leg that retired a short call (lastShortRetiredOn); the next sale's fill-date floor, shared by the sell form and the engine; null for a wheel or before any short is retired
    ivr: IvRankPair                      // us-114: the underlying's assessed IV rank or why there is none; exactly one half is non-null; present for every strategy
    nextEarnings: string | null          // us-114: stored next earnings date (YYYY-MM-DD) on or after Eastern today; null when unknown; never fetched
  }

  IvRankPair =                         // src/main/services/iv-rank-lookup.ts
    | { ivRank: AssessedIvRank; ivRankAbsence: null }
    | { ivRank: null; ivRankAbsence: IvRankAbsence }

  AssessedIvRank {                     // src/main/core/ivr-freshness.ts
    value: string | null               // integer rank as a string; null when the 52-week window is flat
    percentile: string                 // integer IV percentile as a string
    low: string                        // 52-week IV30 low, 4 dp
    high: string                       // 52-week IV30 high, 4 dp
    observedAt: string                 // ISO instant of the anchor session's close
    ageTradingDays: number
    state: 'fresh' | 'aging' | 'stale' | 'expired' | 'predates_earnings'
  }

  IvRankAbsence =
    | { reason: 'pending' | 'no_market_data' | 'failed' | 'not_collected' }
    | { reason: 'insufficient_history'; coverage: number; window: number; required: number }

  PmccOpenLegs {                       // src/main/services/pmcc-ledger.ts
    long: LegRecord                    // newest long-side BUY: LEAPS_OPEN or a LEAPS roll's ROLL_TO
    short: LegRecord | null            // SHORT_CALL_OPEN or a short roll's ROLL_TO, unless a later
                                       // SHORT_CALL_EXPIRED / SHORT_CALL_CLOSE / SHORT_CALL_ASSIGNED closed it
  }

  PmccLedgerResult {                   // all 4-dp strings
    basisPerShare: string              // may be negative
    basisTotal: string                 // dollars
    leapsCostPerShare: string
    leapsCostTotal: string
    shortCreditsPerShare: string       // positive = net credit received
    shortCreditsTotal: string
    effectiveShareCost: string | null       // current long strike + basisPerShare; null without an open long BUY leg
    premiumRecoveredPercent: string | null  // 0–100 scale; null when leapsCostTotal ≤ 0
  }
  ```

- **Error codes:**

  | field      | code             | message                        |
  | ---------- | ---------------- | ------------------------------ |
  | `__root__` | `not_found`      | `Position not found`           |
  | `__root__` | `internal_error` | `An unexpected error occurred` |

- **Active-leg resolution:** the underlying query is phase-aware (`CSP_OPEN → CSP_OPEN|ROLL_TO`, `CC_OPEN → CC_OPEN|ROLL_TO`) and ties break with `ORDER BY fill_date DESC, created_at DESC LIMIT 1`. The same SQL fragment is shared via `activeLegSubquery()` in `src/main/services/active-leg-sql.ts` so the positions list and detail views agree. After us-6, `activeLeg` returns `null` for `HOLDING_SHARES` positions — the ASSIGN leg is an event marker, not an ongoing option position.
- **`allSnapshots` use (us-11):** the renderer's `deriveRunningBasis()` pure helper iterates `legs` in `fillDate ASC` order with a carry-forward pointer scan over `allSnapshots` (sorted `snapshotAt ASC`) to attach a per-row `runningCostBasis` to each leg for the `LegHistoryTable` Running Basis column. `CC_CLOSE` legs have no snapshot of their own and inherit the prior CC_OPEN basis via the carry-forward. The handler itself is unchanged — the new field is added by `get-position.ts` running a second `SELECT * FROM cost_basis_snapshots WHERE position_id = ? ORDER BY snapshot_at ASC` query and including it in the result.
- **`rollChainId` on legs (us-15):** every entry in `legs[]` now carries a `rollChainId: string | null` field. `GET_LEGS_QUERY` was extended to `SELECT l.roll_chain_id`, `LegRow` gained `roll_chain_id: string | null`, and `mapLegRow` surfaces it. The renderer's `buildRollTimeline` (`src/renderer/src/lib/rollGroups.ts`) groups legs by `rollChainId` to render the visually-linked ROLL_FROM/ROLL_TO pair in `LegHistoryTable`. The `activeLeg` payload deliberately still surfaces `rollChainId: null` even when the underlying row is a ROLL_TO with a real UUID — `activeLeg` is only consumed by the position header, not the timeline, so the join was not extended. If a future feature needs `activeLeg.rollChainId`, the `GET_QUERY` JOIN must add `l.roll_chain_id`.
- **PMCC fields (us-101, us-103):** `get-position.ts` reads legs once through `readLegs(db, positionId)` (`src/main/services/leg-rows.ts`, the former private `GET_LEGS_QUERY` + `mapLegRow`) and derives both PMCC fields from those rows: `initialNetDebit = pmccInitialNetDebit(legs)` — the **entry** pair via `pmccEntryLegs` (first rows win), so it stays the opening figure after later shorts or rolls — and `pmccLedger = pmccLedgerFromLegs(legs)`. The ledger classifies legs by role into `LONG` / `SHORT` sides, nets roll chains by action, and takes `effectiveShareCost` from the newest long-side BUY leg (`LEAPS_OPEN`, or the `ROLL_TO` of the latest LEAPS roll). Snapshots in `allSnapshots` remain the audit chain (`triggerEvent` now includes the PMCC trigger events); display figures come from `pmccLedger`. The handler itself is unchanged and still not wrapped by `handleIpcCall`. Renderer: `PmccLedgerResult` is re-exported from `src/renderer/src/api/positions.ts`; the PMCC `Cost basis` drawer renders only when `pmccLedger` is non-null.
- **`pmccOpenLegs` (us-104):** computed next to `pmccLedger` from the same `readLegs` rows by `pmccOpenLegs(legs)` in `src/main/services/pmcc-ledger.ts`, which combines `currentLeapsLeg` (US-103's former private `newestLongBuy`) and `currentShortCallLeg` — a replay in `readLegs` order where `SHORT_CALL_OPEN` or a short-side chain's `ROLL_TO` (`rollFrom.action === 'BUY'`) opens and `SHORT_CALL_EXPIRED` / `SHORT_CALL_CLOSE` / `SHORT_CALL_ASSIGNED` closes. It exists because "has an open short call" is not a phase: US-115 settled that `PMCC_OPEN` stays the only open PMCC phase and coverage is derived from these legs (no `PMCC_LEAPS_ONLY`). `activeLeg` stays `null` for a PMCC so the alert, polling and calendar jobs keep skipping PMCC rows. Renderer consumers: `PositionDetailActions` (`Roll Short Call →` only when `strategyType === 'PMCC'` and `short` is non-null; **us-105** `Roll LEAPS →` whenever `pmccOpenLegs` is non-null; **us-115** `Sell Short Call →` when `phase === 'PMCC_OPEN'`, `long` is set and `short` is `null`, plus the header's `pmccCoverageLabel` — `LEAPS open · no short call` / `LEAPS + short call open` / `… · N of M covered` — computed from `short` and the two contract counts), the `RollPmccShortCallSheet`, `RollPmccLeapsSheet` and `SellPmccShortSheet` contexts, and `PmccLegReference({ openLegs })` — which now shows the **open** legs rather than the opening ones. `PmccOpenLegs` is re-exported from `src/renderer/src/api/positions.ts`. Errors are unchanged.
- **(us-120) closed PMCC on `positions:get`:** after a close the position reads `phase: 'PMCC_CLOSED'`, `status: 'CLOSED'`, `closedDate`; `pmccOpenLegs` still returns the sold LEAPS (it is not cleared, so the list keeps the closed card); `pmccLedger` repeats the pre-sale basis because `LEAPS_CLOSE` is a settlement leg; and `costBasisSnapshot` is the terminal `PMCC_LEAPS_CLOSED` row, whose `finalPnl` the closed banner shows (`Closed on 2027-07-19 · Final P&L +$1,560.00`). Every PMCC header action is gated on `phase === 'PMCC_OPEN'`, and `Close Position →` (`close-pmcc-btn`) also needs an open LEAPS and no open short. No field was added to this response. See [us-120 — Close a PMCC by selling the LEAPS](../features/us-120-close-pmcc-position.md).
- **(us-119) retire-action gates:** `PositionDetailActions` adds `Close Short Early →` (`close-pmcc-short-early-btn`) while `pmccOpenLegs.short` is non-null, before or after its expiration, and `Record Expiration →` (`record-pmcc-expiration-btn`) only once `pmccTimeline.valuationDate` is strictly after `short.expiration` (`isShortExpirationPassed` in `src/renderer/src/lib/pmcc-retire.ts`). The renderer passes `pmccTimeline.valuationDate` to both retire sheets as `today`, so the header, the form and the service agree on the Eastern day. The `PhaseBadge` reads `pmccCoverageLabel` (now in `src/renderer/src/lib/pmcc-coverage.ts`). No field was added to this response. See [us-119 — Retire the PMCC short call](../features/us-119-retire-pmcc-short-call.md).
- **(us-114) IV rank context:** `ivr` and `nextEarnings` are display-only context for the PMCC Roll Short Call sheet; no rule, preview or validation reads them. `getPositionDetail` reads both from the store only — the IV30 series through `readIvRankLookup` / `lookupOf`, the cached trading calendar (`readTradingCalendar`), and the earnings store (`readStoredLastEarnings`, `readStoredNextEarnings`) — and never calls a provider or refreshes the calendar. A read that cannot answer degrades and logs its own WARN: `ivr` becomes `{ ivRank: null, ivRankAbsence }` and `nextEarnings` becomes `null`. Neither can produce an error envelope, so the error table above is unchanged. A ticker the lookup says nothing about reads `not_collected`. The handler's deps gained `runState` (the app's shared `IvRunState`, default an empty one), so an absence reads the same here as on the bench. Logging: DEBUG `position_ivr_joined { positionId, ticker, state, absence }` and `position_next_earnings_store_read { positionId, ticker, nextEarnings }`. See [us-114 — IV rank context in the PMCC Roll Short Call sheet](../features/us-114-pmcc-roll-ivr-context.md).
- **(us-114, us-128) one clock read:** the handler is a Zod parse plus one service call inside `handleIpcCall`. It reads the injected clock once and passes `getPositionDetail(db, positionId, { valuationDate: etDateOf(now), now, runState })`, so the timeline's valuation day, the IV rank's age and the earnings store's "today" come from one instant and cannot straddle midnight.
- **Planned (us-13, not yet implemented):** the response is expected to gain a `rollCount: number` field — the count of `legs` rows for the position with `leg_role = 'ROLL_TO'` — for the "Roll #N" badge on `RollCspSheet` and the 3+ informational warning. Treat this field as **planned**; us-13's plan directory has no `tasks.md` or `refactor-phase-results.md` yet, so the field is not live in the IPC contract.
- **Source:** `src/main/ipc/positions.ts`, `src/main/services/get-position.ts`, `src/main/services/active-leg-sql.ts`, `src/main/services/leg-rows.ts`, `src/main/services/pmcc-opening-legs.ts`, `src/main/services/pmcc-ledger.ts`, `src/main/services/iv-rank-lookup.ts`, `src/main/services/trading-calendar-store.ts`, `src/main/services/earnings-dates.ts`
- **Driven by:** [us-4 — Close a CSP early](../features/us-4-close-csp.md), [us-11 — Wheel leg chain display](../features/us-11-wheel-leg-chain-display.md), [us-15 — Roll pair timeline](../features/us-15-roll-pair-timeline.md), [us-101 — Open a PMCC position](../features/us-101-open-pmcc-position.md), [us-103 — PMCC cost basis](../features/us-103-pmcc-cost-basis.md), [us-104 — Roll a PMCC short call](../features/us-104-roll-pmcc-short-call.md) (`pmccOpenLegs`), [us-105 — Roll the PMCC LEAPS](../features/us-105-roll-pmcc-leaps.md) (consumer), [us-119 — Retire the PMCC short call](../features/us-119-retire-pmcc-short-call.md) (consumer: retire-action gates), [us-120 — Close a PMCC by selling the LEAPS](../features/us-120-close-pmcc-position.md) (consumer: closed PMCC), [us-114 — IV rank context in the PMCC Roll Short Call sheet](../features/us-114-pmcc-roll-ivr-context.md) (`ivr`, `nextEarnings`), [us-128 — One clock for today and DTE](../features/us-128-one-clock-for-today-and-dte.md) (one clock read)

### `positions:close-csp`

- **Purpose:** record a buy-to-close transaction for an open CSP, persist a `CSP_CLOSE` leg and cost-basis snapshot with `final_pnl`, and transition the position to `CSP_CLOSED_PROFIT` or `CSP_CLOSED_LOSS`.
- **Request:**
  ```typescript
  {
    positionId: string                 // UUID — required
    closePricePerContract: number      // positive number — required
    fillDate?: string                  // ISO date (YYYY-MM-DD) — defaults to today
  }
  ```
- **Response (success):**
  ```typescript
  {
    ok: true,
    position: {
      id: string
      ticker: string
      phase: 'CSP_CLOSED_PROFIT' | 'CSP_CLOSED_LOSS'
      status: 'CLOSED'
      closedDate: string    // ISO date
    },
    leg: {
      id: string
      legRole: 'CSP_CLOSE'
      action: 'BUY'
      instrumentType: 'PUT'
      strike: string        // 4 dp TEXT
      expiration: string    // ISO date
      contracts: number
      premiumPerContract: string  // 4 dp TEXT (= close price)
      fillDate: string            // ISO date
    },
    costBasisSnapshot: {
      id: string
      basisPerShare: string             // 4 dp TEXT
      totalPremiumCollected: string     // 4 dp TEXT
      finalPnl: string                  // 4 dp TEXT
    }
  }
  ```
- **Error codes:**

  | field                   | code                          | message                                      |
  | ----------------------- | ----------------------------- | -------------------------------------------- |
  | `__phase__`             | `invalid_phase`               | `Position is not in CSP_OPEN phase`          |
  | `closePricePerContract` | `must_be_positive`            | `Close price must be positive`               |
  | `fillDate`              | `close_date_before_open`      | `Close date cannot be before the open date`  |
  | `fillDate`              | `close_date_after_expiration` | `Close date cannot be after expiration date` |
  | `__root__`              | `internal_error`              | `An unexpected error occurred`               |

- **Note:** breakeven (`netPnl == 0`) is classified as `CSP_CLOSED_LOSS`. Fill date equal to expiration is accepted. `fillDate` defaults to `new Date().toISOString().slice(0, 10)` when omitted.
- **Source:** `src/main/ipc/positions.ts`, `src/main/services/close-csp-position.ts`
- **Driven by:** [us-4 — Close a CSP early](../features/us-4-close-csp.md)

### `positions:expire-csp`

- **Purpose:** record an option that expired worthless. Validates the position is in `CSP_OPEN` and that today is on or after the option's expiration, writes an `EXPIRE` leg with `action='EXPIRE'`/`fill_price=null`, inserts a final cost-basis snapshot with 100 % of premium captured, and transitions the wheel to `WHEEL_COMPLETE` / `CLOSED`.
- **Request:**
  ```typescript
  // Zod schema: ExpireCspPayloadSchema
  {
    positionId: string                  // UUID — required
    expirationDateOverride?: string     // YYYY-MM-DD — optional, rarely used
  }
  ```
- **Response (success):**
  ```typescript
  {
    ok: true,
    position: {
      id: string
      ticker: string
      phase: 'WHEEL_COMPLETE'
      status: 'CLOSED'
      closedDate: string              // YYYY-MM-DD (= the open leg's expiration)
    },
    leg: {
      id: string
      positionId: string
      legRole: 'EXPIRE'
      action: 'EXPIRE'
      instrumentType: 'PUT'
      strike: string                  // copied from CSP_OPEN leg
      expiration: string              // copied from CSP_OPEN leg
      contracts: number               // copied from CSP_OPEN leg
      premiumPerContract: '0.0000'
      fillPrice: null
      fillDate: string                // = open leg's expiration date
      createdAt: string
      updatedAt: string
    },
    costBasisSnapshot: {
      id: string
      positionId: string
      basisPerShare: string
      totalPremiumCollected: string
      finalPnl: string                // equals totalPremiumCollected (100 % captured)
      snapshotAt: string
      createdAt: string
    }
  }
  ```
- **Error codes:**

  | field        | code             | message                                               |
  | ------------ | ---------------- | ----------------------------------------------------- |
  | `__root__`   | `not_found`      | `Position not found`                                  |
  | `__phase__`  | `invalid_phase`  | `Position is not in CSP_OPEN phase`                   |
  | `expiration` | `too_early`      | `Cannot record expiration before the expiration date` |
  | `__root__`   | `internal_error` | `An unexpected error occurred`                        |

- **Notes:** `referenceDate === expirationDate` (same-day) passes validation — standard equity options expire Saturday but stop trading Friday, and traders enter Friday as the expiration date. The expire leg's `fill_date` is set to the open leg's `expiration` (not "today"). `pnlPercentage` is the literal constant `"100.0000"` rather than a derived value.
- **Source:** `src/main/ipc/positions.ts`, `src/main/services/expire-csp-position.ts`
- **Driven by:** [us-5 — Record CSP expiration](../features/us-5-record-csp-expiration.md)

### `positions:assign-csp`

- **Purpose:** record a broker-initiated assignment on a `CSP_OPEN` position. Transitions the wheel to `HOLDING_SHARES` (still `ACTIVE`), writes an `ASSIGN`/`STOCK` event-marker leg, inserts a fresh cost-basis snapshot with `final_pnl=NULL` and basis-per-share = `strike − Σ(premium)` across all CSP / roll legs, and returns a per-leg `premiumWaterfall` so the renderer can render each deduction line.
- **Request:**
  ```typescript
  // Zod schema: AssignCspPayloadSchema
  {
    positionId: string // UUID — required
    assignmentDate: string // YYYY-MM-DD — required
  }
  ```
- **Response (success):**
  ```typescript
  {
    ok: true,
    position: {
      id: string
      ticker: string
      phase: 'HOLDING_SHARES'
      status: 'ACTIVE'           // unchanged — assignment is a transition, not a close
    },
    leg: {
      id: string
      positionId: string
      legRole: 'ASSIGN'
      action: 'ASSIGN'
      instrumentType: 'STOCK'
      strike: string             // copied from CSP_OPEN leg (assignment price)
      expiration: string         // copied from CSP_OPEN leg (for reference)
      contracts: number          // copied from CSP_OPEN leg
      premiumPerContract: '0.0000'
      fillPrice: null
      fillDate: string           // = the assignmentDate from payload
      createdAt: string
      updatedAt: string
    },
    costBasisSnapshot: {
      id: string
      positionId: string
      basisPerShare: string
      totalPremiumCollected: string
      finalPnl: null             // position still open
      snapshotAt: string
      createdAt: string
    },
    premiumWaterfall: Array<{
      label: string              // 'CSP premium' for CSP_OPEN, 'Roll credit' for ROLL_TO
      amount: string             // premiumPerContract for that leg (per-share, 4 dp)
    }>
  }
  ```
- **Error codes:**

  | field            | code               | message                                                  |
  | ---------------- | ------------------ | -------------------------------------------------------- |
  | `__root__`       | `not_found`        | `Position not found`                                     |
  | `__root__`       | `no_active_leg`    | `Position has no active leg`                             |
  | `__phase__`      | `invalid_phase`    | `Assignment can only be recorded on a CSP_OPEN position` |
  | `assignmentDate` | `date_before_open` | `Assignment date cannot be before the CSP open date`     |
  | `__root__`       | `internal_error`   | `An unexpected error occurred`                           |

- **Notes:** future `assignmentDate` values are **accepted** by the handler — the future-date warning ("This date is in the future — are you sure?") is client-side only (some brokers post assignment details over the weekend with a forward-dated business day). The boundary case `assignmentDate === openFillDate` is valid. The `premiumWaterfall` is computed by `calculateAssignmentBasis()` in the pure cost-basis engine; the service passes every `CSP_OPEN` and `ROLL_TO` leg from leg history.
- **Source:** `src/main/ipc/positions.ts`, `src/main/services/assign-csp-position.ts`
- **Driven by:** [us-6 — Record CSP assignment](../features/us-6-record-csp-assignment.md)

### `positions:open-cc`

- **Purpose:** sell a covered call against shares held after assignment. Validates `phase === 'HOLDING_SHARES'`, `contracts ≤ shares held` (sourced from the ASSIGN leg's contracts), and `fillDate` bounds (`>= assignmentDate`, `<= today`). Writes a `CC_OPEN` / `SELL` / `CALL` leg, inserts a cost-basis snapshot where `basisPerShare = prev − ccPremiumPerContract` and `totalPremiumCollected += ccPremium × contracts × 100`, and transitions the wheel to `CC_OPEN`.
- **Request:**
  ```typescript
  // Zod schema: OpenCcPayloadSchema
  {
    positionId: string                 // UUID
    strike: number                     // positive
    expiration: string                 // ISO date
    contracts: number                  // positive integer
    premiumPerContract: number         // positive
    fillDate?: string                  // ISO date; defaults to today
  }
  ```
- **Response (success):**
  ```typescript
  {
    ok: true,
    position: {
      id: string
      ticker: string
      phase: 'CC_OPEN'
      status: 'ACTIVE'
      closedDate: null
    },
    leg: {
      id: string
      positionId: string
      legRole: 'CC_OPEN'
      action: 'SELL'
      instrumentType: 'CALL'
      strike: string              // 4 dp TEXT
      expiration: string          // ISO date
      contracts: number
      premiumPerContract: string  // 4 dp TEXT
      fillPrice: null
      fillDate: string            // ISO date
      createdAt: string
      updatedAt: string
    },
    costBasisSnapshot: {
      id: string
      positionId: string
      basisPerShare: string             // = prevBasisPerShare − ccPremiumPerContract
      totalPremiumCollected: string     // = prev + (ccPremium × contracts × 100)
      finalPnl: null
      snapshotAt: string
      createdAt: string
    }
  }
  ```
- **Error codes:**

  | field                | code                | message                                                                                        |
  | -------------------- | ------------------- | ---------------------------------------------------------------------------------------------- |
  | `__phase__`          | `invalid_phase`     | `Position is not in HOLDING_SHARES phase` or `A covered call is already open on this position` |
  | `contracts`          | `exceeds_shares`    | `Contracts cannot exceed shares held ({n})`                                                    |
  | `fillDate`           | `before_assignment` | `Fill date cannot be before the assignment date`                                               |
  | `fillDate`           | `cannot_be_future`  | `Fill date cannot be in the future`                                                            |
  | `strike`             | `must_be_positive`  | `Strike must be positive`                                                                      |
  | `premiumPerContract` | `must_be_positive`  | `Premium per contract must be positive`                                                        |
  | `__root__`           | `internal_error`    | `An unexpected error occurred`                                                                 |

- **Notes:** the ASSIGN leg's `fill_date` is the source of truth for "assignment date" used in the `before_assignment` check (not the position record). The ASSIGN leg's `contracts` is the source of truth for shares held. Partial coverage (`ccContracts < assignLeg.contracts`) is **allowed** with a UI notice — not blocked. The strike-vs-basis guardrail is client-side only and non-blocking. `fillDate` defaults to today when omitted.
- **(us-128) `today` is the handler's Eastern day:** `openCoveredCallPosition(db, positionId, payload, { today })` uses the injected `today` both as the default for a blank `fillDate` and as the engine's reference date for `cannot_be_future`. Before us-128 the service compared the fill date with itself, so a future covered-call fill date was never rejected; it now is. The code and message are unchanged.
- **Source:** `src/main/ipc/positions.ts`, `src/main/services/open-covered-call-position.ts`
- **Driven by:** [us-7 — Open a covered call](../features/us-7-open-covered-call.md), [us-128 — One clock for today and DTE](../features/us-128-one-clock-for-today-and-dte.md) (future fill date rejected)

### `positions:close-cc-early`

- **Purpose:** record a buy-to-close transaction for an open covered call. Validates `phase === 'CC_OPEN'`, positive close price, and fill-date bounds (`>=` CC open fill date, `<=` CC expiration). Writes a single `CC_CLOSE` / `BUY` / `CALL` leg (copying strike / expiration / contracts from the active `CC_OPEN` leg, `premium_per_contract` and `fill_price` both set to the close price), transitions the position back to `HOLDING_SHARES`, and returns the CC leg P&L. The wheel stays `ACTIVE` with `closedDate = null`.
- **Request:**
  ```typescript
  // Zod schema: CloseCcPayloadSchema
  {
    positionId: string             // UUID — required
    closePricePerContract: number  // positive — required
    fillDate?: string              // YYYY-MM-DD — defaults to today
  }
  ```
- **Response (success):**
  ```typescript
  {
    ok: true,
    position: {
      id: string
      ticker: string
      phase: 'HOLDING_SHARES'
      status: 'ACTIVE'
      closedDate: null
    },
    leg: {                          // the new CC_CLOSE leg
      id: string
      positionId: string
      legRole: 'CC_CLOSE'
      action: 'BUY'
      instrumentType: 'CALL'
      strike: string                // copied from CC_OPEN leg, 4 dp TEXT
      expiration: string            // copied from CC_OPEN leg
      contracts: number             // copied from CC_OPEN leg (must match — no partial close)
      premiumPerContract: string    // = closePricePerContract, 4 dp TEXT
      fillPrice: string             // = premiumPerContract
      fillDate: string              // payload.fillDate or today
      createdAt: string
      updatedAt: string
    },
    ccLegPnl: string                // Decimal string, 4 dp; positive = profit, negative = loss
  }
  ```
- **Error codes:**

  | field                   | code                          | message                                                                        |
  | ----------------------- | ----------------------------- | ------------------------------------------------------------------------------ |
  | `__phase__`             | `invalid_phase`               | `No open covered call on this position`                                        |
  | `closePricePerContract` | `must_be_positive`            | `Close price must be greater than zero`                                        |
  | `fillDate`              | `close_date_before_open`      | `Fill date cannot be before the CC open date`                                  |
  | `fillDate`              | `close_date_after_expiration` | `Fill date cannot be after the CC expiration date — use Record Expiry instead` |
  | `__root__`              | `not_found`                   | `Position not found`                                                           |
  | `__root__`              | `internal_error`              | `An unexpected error occurred`                                                 |

- **Notes:** **Deliberately does NOT insert a new `cost_basis_snapshots` row** — the CC_OPEN snapshot (written when the CC was opened) already reflects the CC premium reduction, and the wheel is still open with no final P&L. The `ccLegPnl` is computed as `(openPremium − closePrice) × contracts × 100` to 4 dp via `decimal.js` `ROUND_HALF_UP` and returned in the envelope (never persisted). Contracts must match the open CC; partial close is not supported. `fillDate` defaults to today when omitted. The active `CC_OPEN` leg is the source of truth for strike, expiration, contracts, and `openPremium`. Phase guard, positive-price guard, and date guards are evaluated by the pure `closeCoveredCall()` lifecycle function before the leg insert.
- **`CC_CLOSE` role scoping (us-11):** the `legRole: 'CC_CLOSE'` value written by this handler is **buy-to-close-only**. The two other CC-terminal paths use distinct role values — `positions:record-call-away` writes `'CALLED_AWAY'` (was previously `'CC_CLOSE'`) and `positions:expire-cc` writes `'CC_EXPIRED'` (was previously a generic `'EXPIRE'`). The renderer's `LegHistoryTable` switches premium-cell and annotation rendering on `legRole`, so the three paths must not share a role value.
- **Source:** `src/main/ipc/positions.ts`, `src/main/services/close-covered-call-position.ts`
- **Driven by:** [us-8 — Close a covered call early](../features/us-8-close-cc-early.md)

### `positions:expire-cc`

- **Purpose:** record a covered call that expired worthless. Validates `phase === 'CC_OPEN'` and that today (or `expirationDateOverride`) is on or after the CC's expiration, writes a single `CC_EXPIRED` / `EXPIRE` / `CALL` leg (`premium_per_contract = '0.0000'`, `fill_price = NULL`, `fill_date = recordedDate`), transitions the position back to `HOLDING_SHARES`, and returns the unchanged cost-basis snapshot plus `sharesHeld`. The wheel stays `ACTIVE` with `closedDate = null` — the trader keeps the shares and can sell another CC.
- **Request:**
  ```typescript
  // Zod schema: ExpireCcPayloadSchema
  {
    positionId: string                  // UUID — required
    expirationDateOverride?: string     // YYYY-MM-DD — optional; doubles as referenceDate AND recordedDate
  }
  ```
- **Response (success):**
  ```typescript
  {
    ok: true,
    position: {
      id: string
      ticker: string
      phase: 'HOLDING_SHARES'
      status: 'ACTIVE'
      closedDate: null
    },
    leg: {                                // the new CC_EXPIRED leg
      id: string
      positionId: string
      legRole: 'CC_EXPIRED'               // us-11: was 'EXPIRE' prior to the green phase
      action: 'EXPIRE'
      instrumentType: 'CALL'
      strike: string                      // copied from CC_OPEN leg
      expiration: string                  // copied from CC_OPEN leg
      contracts: number                   // copied from CC_OPEN leg
      premiumPerContract: '0.0000'
      fillPrice: null
      fillDate: string                    // = expirationDateOverride ?? CC_OPEN leg's expiration
      createdAt: string
      updatedAt: string
    },
    costBasisSnapshot: {                  // unchanged — re-returned as-is from the snapshot created at CC open
      id: string
      positionId: string
      basisPerShare: string
      totalPremiumCollected: string
      finalPnl: string | null
      snapshotAt: string
      createdAt: string
    },
    sharesHeld: number                    // = ASSIGN leg.contracts × 100
  }
  ```
- **Error codes:**

  | field        | code             | message                                                            |
  | ------------ | ---------------- | ------------------------------------------------------------------ |
  | `__root__`   | `not_found`      | `Position not found`                                               |
  | `__phase__`  | `invalid_phase`  | `No open covered call on this position`                            |
  | `__root__`   | `no_active_leg`  | `Position has no active leg`                                       |
  | `expiration` | `too_early`      | `Cannot record expiration before the expiration date (YYYY-MM-DD)` |
  | `__root__`   | `internal_error` | `An unexpected error occurred`                                     |

- **Notes:** **Deliberately does NOT insert a new `cost_basis_snapshots` row** — the CC premium was already captured when the CC was opened in us-7, and CC expiration is not a financial event. The existing snapshot is re-returned on the envelope for renderer convenience. `referenceDate === expirationDate` (same-day) is **allowed**; only `referenceDate < expirationDate` rejects with `too_early`. The `too_early` message interpolates the literal `expirationDate` (e.g. `"Cannot record expiration before the expiration date (2026-02-21)"`). The `expirationDateOverride` field plays double duty: when supplied it acts as both the `referenceDate` for the date guard AND the `recordedDate` used for the leg's `fill_date`; when omitted, `referenceDate` defaults to today and `recordedDate` defaults to the CC_OPEN leg's expiration. `sharesHeld` is computed server-side from the ASSIGN leg's `contracts × 100` so the renderer does not need to re-query. The wrong-phase rejection message is intentionally distinct from `positions:expire-csp` ("No open covered call on this position" vs "Position is not in CSP_OPEN phase"). us-11's green phase changed the persisted `legRole` from a generic `'EXPIRE'` to the distinct `'CC_EXPIRED'` value so the `LegHistoryTable` can render an "expired worthless" row label without inferring intent from `instrumentType`. Apart from the role string itself, the rest of the leg's columns (action, instrument_type, strike, expiration, contracts, premium, fill_date) are unchanged.
- **Source:** `src/main/ipc/positions.ts`, `src/main/services/expire-cc-position.ts`
- **Driven by:** [us-9 — Record CC expiring worthless](../features/us-9-record-cc-expiration.md), [us-11 — Wheel leg chain display](../features/us-11-wheel-leg-chain-display.md)

### `positions:record-call-away`

- **Purpose:** record that the shares were called away when the covered call was exercised at expiration — the terminal event that completes the wheel cycle. Validates `phase === 'CC_OPEN'`, `contracts <= 1` (multi-contract is out of scope for Phase 1), and `fillDate >= ccOpenFillDate`. Writes a single `CALLED_AWAY` / `EXERCISE` / `CALL` leg (`premium_per_contract = '0.0000'`, `fill_price = CC strike`, `fill_date = CC expiration`), updates the position to `WHEEL_COMPLETE` / `CLOSED` with `closedDate = fillDate`, inserts a final cost-basis snapshot carrying the previous `basisPerShare` / `totalPremiumCollected` plus the newly computed `final_pnl`, and returns the final cycle P&L, cycle days, annualized return, and effective basis used in the math.
- **Request:**
  ```typescript
  // Zod schema: RecordCallAwayPayloadSchema
  {
    positionId: string // UUID — only field; fillDate and fillPrice are derived from the CC_OPEN leg
  }
  ```
- **Response (success):**
  ```typescript
  {
    ok: true,
    position: {
      id: string
      ticker: string
      phase: 'WHEEL_COMPLETE'
      status: 'CLOSED'
      closedDate: string             // ISO date — = CC expiration (= leg.fillDate)
    },
    leg: {                           // the new CALLED_AWAY leg
      id: string
      positionId: string
      legRole: 'CALLED_AWAY'         // us-11: was 'CC_CLOSE' prior to the green phase
      action: 'EXERCISE'
      instrumentType: 'CALL'
      strike: string                 // copied from CC_OPEN leg, 4 dp TEXT
      expiration: string             // copied from CC_OPEN leg
      contracts: number              // copied from CC_OPEN leg (must be 1)
      premiumPerContract: '0.0000'   // exercise: no premium collected
      fillPrice: string              // = CC_OPEN leg.strike (the CC strike), 4 dp TEXT
      fillDate: string               // = CC_OPEN leg.expiration
      createdAt: string
      updatedAt: string
    },
    costBasisSnapshot: {             // new final snapshot row with finalPnl set
      id: string
      positionId: string
      basisPerShare: string          // carried forward from the most recent CC_OPEN snapshot
      totalPremiumCollected: string  // carried forward from the most recent CC_OPEN snapshot
      finalPnl: string               // 4 dp TEXT, signed; e.g. "780.0000" or "-250.0000"
      snapshotAt: string
      createdAt: string
    },
    finalPnl: string                 // = (ccStrike − basisPerShare) × sharesHeld, 4 dp
    cycleDays: number                // calendar days, position.openedDate → fillDate
    annualizedReturn: string         // 4 dp; "0.0000" when cycleDays <= 0
    basisPerShare: string            // effective cost basis used in the calculation
  }
  ```
- **Error codes:**

  | field       | code                         | message                                         |
  | ----------- | ---------------------------- | ----------------------------------------------- |
  | `__phase__` | `invalid_phase`              | `No open covered call on this position`         |
  | `contracts` | `multi_contract_unsupported` | `Multi-contract call-away is not yet supported` |
  | `fillDate`  | `close_date_before_open`     | `Fill date cannot be before the CC open date`   |
  | `__root__`  | `not_found`                  | `Position not found`                            |
  | `__root__`  | `no_cc_open_leg`             | `Position has no open covered call leg`         |
  | `__root__`  | `internal_error`             | `An unexpected error occurred`                  |

- **Notes:** the payload deliberately omits `fillDate` and `fillPrice` — both are **derived** by the service from the active `CC_OPEN` leg (fillDate = CC expiration, fillPrice = CC strike) on the principle that "the trader did not buy back the contract, the contract was exercised against them" so there is nothing to enter. The renderer renders the fill-date field read-only with hint copy "Derived from your CC — the day shares are delivered to the buyer". `basisPerShare` is the **effective** cost basis from the latest snapshot and already reflects every CSP and CC premium reduction; the engine never re-adds `totalPremiumCollected`. `finalPnl = round4((ccStrike − basisPerShare) × sharesHeld)` via `decimal.js` `ROUND_HALF_UP`; `annualizedReturn = round4((finalPnl / capitalDeployed) × (365 / cycleDays) × 100)` with a guard returning `"0.0000"` when `cycleDays <= 0`. `WHEEL_COMPLETE` is a terminal phase — no further transitions are valid from it. The new leg's `legRole` is `'CALLED_AWAY'` (us-11) rather than `'CC_CLOSE'`; `'CC_CLOSE'` remains reserved for buy-to-close via `positions:close-cc-early`.
- **Registration:** uses `registerParsedPositionHandler('positions:record-call-away', 'positions_record_call_away_unhandled_error', RecordCallAwayPayloadSchema, recordCallAwayPosition)` — same shared helper as the other position mutation handlers.
- **Source:** `src/main/ipc/positions.ts`, `src/main/services/record-call-away-position.ts`, `src/main/core/lifecycle.ts` (`recordCallAway()`), `src/main/core/costbasis.ts` (`calculateCallAway()`)
- **Driven by:** [us-10 — Record shares called away](../features/us-10-record-shares-called-away.md)

### `positions:roll-csp`

- **Purpose:** atomically record a CSP roll as a linked `ROLL_FROM` (buy-to-close) / `ROLL_TO` (sell-to-open) leg pair sharing a `roll_chain_id`, recalculate cost basis, and keep the position in `CSP_OPEN`.
- **Request:**
  ```typescript
  // Zod schema: RollCspPayloadSchema
  {
    positionId: string                  // UUID
    costToClosePerContract: number      // positive
    newPremiumPerContract: number       // positive
    newExpiration: string               // YYYY-MM-DD (strict regex)
    newStrike?: number                  // positive; defaults to current strike (roll-out)
    fillDate?: string                   // YYYY-MM-DD; defaults to today
  }
  ```
- **Response (success):**
  ```typescript
  {
    ok: true,
    position: {
      id: string
      ticker: string
      phase: 'CSP_OPEN'
      status: 'ACTIVE'
    },
    rollFromLeg: LegRecord,   // ROLL_FROM BUY leg
    rollToLeg: LegRecord,     // ROLL_TO SELL leg
    rollChainId: string,      // shared UUID
    costBasisSnapshot: CostBasisSnapshotRecord
  }
  ```
- **Error codes:**

  | field                    | code                    | message                                               |
  | ------------------------ | ----------------------- | ----------------------------------------------------- |
  | `__phase__`              | `invalid_phase`         | `Position is not in CSP_OPEN phase`                   |
  | `newExpiration`          | `must_be_after_current` | `New expiration must be after the current expiration` |
  | `costToClosePerContract` | `must_be_positive`      | `Cost to close must be greater than zero`             |
  | `newPremiumPerContract`  | `must_be_positive`      | `New premium must be greater than zero`               |
  | `__root__`               | `not_found`             | `Position not found`                                  |
  | `__root__`               | `no_active_leg`         | `Position has no active leg`                          |

- **Registration:** uses `registerParsedPositionHandler('positions:roll-csp', 'positions_roll_csp_unhandled_error', RollCspPayloadSchema, rollCspPosition)` — no inline `ipcMain.handle` boilerplate.
- **Planned (us-13, not yet implemented):** us-13 widens the validation behaviour (the request payload and success response are unchanged) to allow same-expiration strike-only rolls — i.e. "Roll Down" / "Roll Up" at the current expiration. The unconditional rule `newExpiration > currentExpiration` is planned to be replaced by two rules: reject only when **both** strike and expiration are unchanged (new code `no_change` on `__root__`, message `Roll must change the expiration, strike, or both`) and reject when `newExpiration < currentExpiration` (new code `must_not_be_earlier` on `newExpiration`, message `New expiration must be after the current expiration`). The existing `must_be_after_current` code on `newExpiration` is planned to be **superseded** by that two-code split. Treat these as **planned**; us-13's plan directory has no `tasks.md` or `refactor-phase-results.md` yet, so the current handler still enforces the us-12 rule. (us-14's `positions:roll-cc` already ships the equivalent two-code split — `must_be_on_or_after_current` + `no_change` — so the planned us-13 model is concretely visible in the codebase under a sibling handler.)
- **Source:** `src/main/ipc/positions.ts`, `src/main/services/roll-csp-position.ts`
- **Driven by:** [us-12 — Roll an open CSP out](../features/us-12-roll-csp.md), planned: [us-13 — Roll a CSP down and out](../features/us-13-roll-csp-down-and-out.md)

### `positions:roll-cc`

- **Purpose:** atomically record a CC roll as a linked `ROLL_FROM` (buy-to-close CALL) / `ROLL_TO` (sell-to-open CALL) leg pair sharing a `roll_chain_id`, recalculate cost basis via the shared `calculateRollBasis()` engine, and keep the position in `CC_OPEN`. Mirror of `positions:roll-csp` for the covered-call leg of the wheel — see us-14 for the architectural-mirror rationale.
- **Request:**
  ```typescript
  // Zod schema: RollCcPayloadSchema (the shared RollPayloadBaseSchema, extended with an ISO-checked fillDate — us-127)
  {
    positionId: string                 // UUID — position in CC_OPEN phase
    costToClosePerContract: number     // positive — buy-to-close price
    newPremiumPerContract: number      // positive — sell-to-open price
    newExpiration: string              // YYYY-MM-DD (strict regex) — must be >= current CC expiration
    newStrike?: number                 // positive; defaults server-side to current CC strike
    fillDate?: string                  // optional; YYYY-MM-DD (ISO-checked since us-127); blank → the handler's Eastern today
  }
  ```
- **Response (success):**
  ```typescript
  {
    ok: true,
    position: {
      id: string
      ticker: string
      phase: 'CC_OPEN'
      status: 'ACTIVE'
    },
    rollFromLeg: LegRecord,   // ROLL_FROM BUY CALL — closes old CC
    rollToLeg: LegRecord,     // ROLL_TO SELL CALL — opens new CC
    rollChainId: string,      // shared UUID written onto both legs
    costBasisSnapshot: CostBasisSnapshotRecord
  }
  ```
- **Error codes:**

  | field                    | code                          | message                                                                                                                  |
  | ------------------------ | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
  | `__phase__`              | `invalid_phase`               | `No open covered call on this position`                                                                                  |
  | `__root__`               | `no_open_covered_call`        | `No open covered call on this position` (us-127)                                                                         |
  | `fillDate`               | `invalid_format`              | `Must be a valid date (YYYY-MM-DD)` (us-127; Zod issue, raised before the service runs)                                  |
  | `fillDate`               | `close_date_before_open`      | `Fill date cannot be before the call being rolled was sold (YYYY-MM-DD)` (us-127; the date is the open call's fill date) |
  | `fillDate`               | `close_date_after_expiration` | `Fill date cannot be after the call being rolled expired (YYYY-MM-DD)` (us-127; the date is the open call's expiration)  |
  | `fillDate`               | `cannot_be_future`            | `Fill date cannot be in the future` (us-127)                                                                             |
  | `newExpiration`          | `must_be_on_or_after_current` | `New expiration must be on or after the current expiration (MMM DD, YYYY)`                                               |
  | `__roll__`               | `no_change`                   | `Roll must change the expiration, strike, or both`                                                                       |
  | `costToClosePerContract` | `must_be_positive`            | `Cost to close must be greater than zero`                                                                                |
  | `newPremiumPerContract`  | `must_be_positive`            | `New premium must be greater than zero`                                                                                  |
  | `__root__`               | `not_found`                   | `Position not found`                                                                                                     |
  | `__root__`               | `no_active_leg`               | `Position has no active leg`                                                                                             |
  | `__root__`               | `internal_error`              | `An unexpected error occurred`                                                                                           |

- **Validation differences from `positions:roll-csp`:** (1) expiration check is `newExpiration >= currentExpiration` (inclusive) rather than strictly `>`, so a same-expiration strike change ("Roll Up" / "Roll Down") is accepted; (2) the lifecycle engine explicitly rejects the no-op case where both `newStrike == currentStrike` AND `newExpiration == currentExpiration` with code `no_change` on the sentinel field `__roll__` (a new sentinel, distinct from `__phase__` and `__root__`); (3) the wrong-phase rejection message is `'No open covered call on this position'`, matching `positions:close-cc-early` / `positions:expire-cc` rather than the CSP-flavoured `'Position is not in CSP_OPEN phase'`. The renderer additionally renders an amber, **non-blocking** "new strike below cost basis" warning purely client-side — there is no backend error code for that case.
- **Fill-date window (us-127):** the roll's fill date must sit inside the window of the open covered call it buys back: on or after the day that call was sold, on or before its expiration, and not after the handler's Eastern `today`. Both ends are inclusive, so a roll on the day the call was sold or on its expiration day is accepted. A blank `fillDate` is recorded and judged as `today`. The open call is the position's active leg when that leg is a `CC_OPEN` or `ROLL_TO` **call** (`openCoveredCallLeg` in `src/shared/covered-call-leg.ts`), so a second roll is judged against the `ROLL_TO` call the first roll opened. The engine's order is phase → open call present (`no_open_covered_call`) → fill-date window (before the sale → after the expiration → in the future) → new expiration → no change → money; the first failure is the one returned, and a refused roll writes nothing. The three window issues come from `ccRollFillDateIssues` in `src/main/core/fill-date-window.ts`, which the renderer's Roll Covered Call sheet also runs, so the form shows the same message before the request is sent. `not_found` and `no_active_leg` are still raised by the service before the engine. Logging: DEBUG `roll_cc_position_inputs { positionId, fillDate, today, openCallFillDate }`; a refusal is logged at INFO as `cc_roll_rejected`. `positions:roll-csp` did not change: its `fillDate` is still any optional string and it has no fill-date window.
- **Refactor consolidation (us-14):** `RollCspPayloadSchema` and `RollCcPayloadSchema` shared one field set (since us-127 `RollCcPayloadSchema` extends the base with an ISO-checked `fillDate`) and are assigned from a single shared `RollPayloadBaseSchema` in `src/main/schemas.ts`; the date regex and message are extracted to `IsoDateRegex` / `IsoDateMessage` constants. `RollCspResult` and `RollCcResult` both extend a shared `RollResultBase` interface — the only differing field is the `position.phase` literal (`'CSP_OPEN'` vs `'CC_OPEN'`). The cost-basis math is identical for both rolls: `calculateRollBasis()` in `src/main/core/costbasis.ts` is reused unchanged — the instrument type (CALL vs PUT) does not affect the formula `net = newPremium − costToClose; basisPerShare = prevBasisPerShare − net`.
- **Registration:** uses `registerParsedPositionHandler('positions:roll-cc', 'positions_roll_cc_unhandled_error', RollCcPayloadSchema, …)` — same shared helper as `positions:roll-csp`; one service call, `rollCcPosition(db, positionId, payload, { today: easternToday() })` (us-127). The helper hands every handler the same `{ today }` since us-128, but this registration still spells it out in its own function.
- **Source:** `src/main/ipc/positions.ts`, `src/main/services/roll-cc-position.ts`, `src/main/core/lifecycle.ts` (`rollCc()`), `src/main/core/fill-date-window.ts` (`ccRollFillDateIssues()`), `src/shared/covered-call-leg.ts` (`openCoveredCallLeg()`), `src/main/core/costbasis.ts` (`calculateRollBasis()`)
- **Driven by:** [us-14 — Roll a covered call](../features/us-14-roll-cc.md), [us-127 — Covered-call roll fill-date window](../features/us-127-cc-roll-fill-date-window.md) (fill-date window, ISO `fillDate`, `no_open_covered_call`), [us-128 — One clock for today and DTE](../features/us-128-one-clock-for-today-and-dte.md) (the Eastern `today`)

### `positions:save-alert-overrides`

- **Purpose:** save (or clear) the per-position alert-threshold overrides — `profitTargetPercent` and `managementWindowDte` — edited from the position-detail page's `PositionAlertOverridesForm`. Passing `null` for both fields clears them, reverting the position to inheriting the global defaults; passing numbers sets both.
- **Request:**
  ```typescript
  // Zod schema: SaveAlertOverridesPayloadSchema
  {
    positionId: string // min length 1
    profitTargetPercent: number | null // int, 1-99 when non-null
    managementWindowDte: number | null // int, 6-45 DTE when non-null
  }
  ```
- **Response (success):**
  ```typescript
  {
    ok: true,
    position: {
      id: string
      profitTargetPercent: number | null
      managementWindowDteOverride: number | null
    }
  }
  ```
- **Error codes:**

  | field                 | code             | message                                          |
  | --------------------- | ---------------- | ------------------------------------------------ |
  | `profitTargetPercent` | `too_small`      | `Profit target must be between 1 and 99`         |
  | `profitTargetPercent` | `too_big`        | `Profit target must be between 1 and 99`         |
  | `managementWindowDte` | `too_small`      | `Management window must be between 6 and 45 DTE` |
  | `managementWindowDte` | `too_big`        | `Management window must be between 6 and 45 DTE` |
  | `__root__`            | `not_found`      | `Position not found`                             |
  | `__root__`            | `internal_error` | `An unexpected error occurred`                   |

- **Notes:** both fields are validated (when non-null) before the `UPDATE positions` write — an invalid request writes nothing. `management_window_dte_override` is a new nullable column on `positions` added by migration `010_add_management_window_dte_override.sql`; `profit_target_percent` is the pre-existing us-33 column (migration `005`), now with its first real write path. Bounds mirror `settings:save-alert-defaults` exactly (same 1-99 / 6-45 ranges and messages) so a position's custom thresholds and the global defaults share one validation story.
- **Source:** `src/main/ipc/positions.ts` (`registerPositionsHandlers`), `src/main/services/save-position-alert-overrides.ts` (`savePositionAlertOverrides`)
- **Driven by:** [us-57-58 — Configurable alert thresholds](../features/us-57-58-configurable-alert-thresholds.md)

### `positions:create-pmcc`

- **Purpose:** journal an already-filled poor man's covered call — a long LEAPS call and a shorter-dated short call opened together — as one `PMCC_OPEN` position with both legs and its opening cost-basis snapshot, in a single transaction. This is journal entry, not order placement: the service imports no broker module, and the e2e suite asserts no `broker:` channel is invoked on the success path.
- **Request:**
  ```typescript
  // Zod schema: CreatePmccPositionPayloadSchema — each leg is PmccLegPayloadSchema
  {
    strategy: 'PMCC'              // literal; kept so a later z.discriminatedUnion('strategy', …) needs no wire change
    ticker: string
    long:  PmccLeg                // the LEAPS call (bought)
    short: PmccLeg                // the short call (sold)
    accountId?: string
    thesis?: string
    notes?: string
  }
  PmccLeg {
    underlying: string
    instrumentType: 'PUT' | 'CALL' // PUT is accepted by Zod so the engine can reject it with its own message
    deliverableShares: number      // no .int() — the engine enforces === 100
    strike: number
    expiration: string             // YYYY-MM-DD (IsoDateSchema)
    contracts: number
    fillPrice: number              // required; per-leg missing message (see errors)
    fillDate: string               // YYYY-MM-DD (IsoDateSchema)
    fees: number                   // total fees for this leg, dollars
  }
  ```
  Zod guards shape and ISO dates only; numeric bounds, `deliverableShares === 100` and every cross-leg ordering rule belong to the pure `openPmcc` engine in `src/main/core/lifecycle.ts`, which owns their messages.
- **Response (success):** `CreatePmccPositionResult` with literal narrowing on each record:
  ```typescript
  {
    ok: true,
    position:          PositionRecord & { strategyType: 'PMCC'; phase: 'PMCC_OPEN'; status: 'ACTIVE'; closedDate: null },
    longLeg:           LegRecord & { legRole: 'LEAPS_OPEN'; action: 'BUY'; instrumentType: 'CALL'; fillPrice: string },
    shortLeg:          LegRecord & { legRole: 'SHORT_CALL_OPEN'; action: 'SELL'; instrumentType: 'CALL'; fillPrice: string },
    costBasisSnapshot: CostBasisSnapshotRecord & { triggerEvent: 'PMCC_OPEN'; finalPnl: null },
    openingDebit:      PmccOpeningDebitResult // leapsCost, shortCredit, fees, initialNetDebit, netDebitBeforeFees,
                                              // basisPerShare, strikeWidthPerShare, debitToWidthPercent (4-dp strings)
  }
  ```
  The returned `costBasisSnapshot.snapshotAt` is the persisted value (`makeSnapshotAt(long.fillDate)`). The preload mirrors this as `IpcCreatePmccPositionResult` with the same literal narrowing.
- **Error codes:** fields use dotted paths (see the Overview note on nested Zod paths). `*` means either `long` or `short`.

  | field                 | code                        | message                                                     |
  | --------------------- | --------------------------- | ----------------------------------------------------------- |
  | `ticker`              | `invalid_format`            | `Ticker must be 1–5 uppercase letters`                      |
  | `*.underlying`        | `underlying_mismatch`       | `Both calls must have the same underlying.`                 |
  | `*.instrumentType`    | `not_a_call`                | `PMCC entry requires two call options.`                     |
  | `*.deliverableShares` | `nonstandard_deliverable`   | `This entry supports standard 100-share contracts only.`    |
  | `*.contracts`         | `must_be_positive_integer`  | `Contracts must be a positive whole number.`                |
  | `short.contracts`     | `quantity_mismatch`         | `Opening quantities must match for this PMCC entry.`        |
  | `*.strike`            | `must_be_positive`          | `Strike must be positive`                                   |
  | `long.fillPrice`      | (Zod — missing)             | `Enter the actual LEAPS fill price.`                        |
  | `short.fillPrice`     | (Zod — missing)             | `Enter the actual short-call fill price.`                   |
  | `*.fillPrice`         | `must_be_positive`          | `Actual fill price must be greater than zero.`              |
  | `*.fees`              | `must_be_non_negative`      | `Fees cannot be negative.`                                  |
  | `*.fillDate`          | `cannot_be_future`          | `Fill date cannot be in the future.`                        |
  | `short.fillDate`      | `long_after_short`          | `LEAPS must be acquired no later than the short-call fill.` |
  | `*.expiration`        | `expired_contract`          | `Use an unexpired contract for opening a current position.` |
  | `*.expiration`        | `expiration_not_after_fill` | `Expiration must be after the fill date.`                   |
  | `short.expiration`    | `short_not_before_long`     | `Short call must expire before the LEAPS call.`             |
  | `short.strike`        | `strike_not_above_long`     | `Short-call strike must be above the LEAPS strike.`         |
  | `__pair__`            | `not_net_debit`             | `This PMCC entry requires a net debit before fees.`         |
  | `__root__`            | `internal_error`            | `An unexpected error occurred`                              |

  `expired_contract` is checked **before** `expiration_not_after_fill` (in both the engine and the renderer schema), so an already-expired contract entered with today's fill date gets the "unexpired contract" message. `underlying_mismatch`, `not_a_call`, `quantity_mismatch` and `nonstandard_deliverable` are boundary-only — the form always sends `ticker`, `'CALL'`, one shared `contracts` and `100`. On `__root__` / `internal_error` the renderer shows `Could not record PMCC. Your entries are preserved. Try again.`; any failure rolls back all rows, so no partial position or standalone leg is ever written.

- **Logging:** INFO `pmcc_position_created { positionId, ticker, phase, initialNetDebit }`; INFO `pmcc_entry_rejected { ticker, field, code }`; DEBUG `create_pmcc_position_inputs`, `pmcc_opening_debit_calculated`, `create_pmcc_position_tx_start`, `create_pmcc_position_tx_committed`.
- **Created list row (us-112):** the result's `listItem: PmccListItem | null` — which `useCreatePmccPosition` inserts into the cached list without a refetch, as the row a refetch would return — now carries the same `ivr: IvRankPair` as [`positions:list`](#positionslist). The handler reads the clock once and passes `{ today: etDateOf(now), now, runState }`; `createPmccPosition` keeps `{ today }` (`ServiceToday & ListIvrRead`) for its date rules and hands `{ now, runState }` to `readPmccListItem`. No new error codes.
- **Notes:** the handler is thin — `handleIpcCall('positions_create_pmcc_unhandled_error', …)` around one `createPmccPosition(db, CreatePmccPositionPayloadSchema.parse(payload), { today, now, runState }, ivrOnDemand)` call, from one clock read: `today` is that instant's Eastern day (us-128) and `now` stamps the created row's IVR (us-112); it does not use `registerParsedPositionHandler` (it would be that helper's only caller of this shape). After the transaction commits the service fires `void ivrOnDemand?.collect(ticker)`, as `positions:create` does. The rows it writes (one position, two legs, one `PMCC_OPEN` snapshot) are documented in [schema/tables](../schema/tables.md). Renderer: `window.api.createPmccPosition` → `createPmccPosition` in `src/renderer/src/api/positions.ts` (camelCase end to end; throws `ApiError` 400 on `{ ok: false }`) → `useCreatePmccPosition` (invalidates `positionQueryKeys.all`).
- **Source:** `src/main/ipc/positions.ts`, `src/main/services/create-pmcc-position.ts` (re-exported from `src/main/services/positions.ts`), engines `src/main/core/lifecycle.ts` (`openPmcc`) and `src/main/core/costbasis.ts` (`calculatePmccOpeningDebit`), `src/preload/index.ts`, `src/preload/index.d.ts`
- **Driven by:** [us-101 — Open a PMCC position](../features/us-101-open-pmcc-position.md), [us-112 — IVR on the PMCC position card](../features/us-112-pmcc-card-ivr.md) (`listItem.ivr`); decisions in the [PMCC validation ADR](../architecture/02-adrs/pmcc-validation-pure-engine-mirrored-by-form-schema.md) and the [list-item union ADR](../architecture/02-adrs/pmcc-list-item-discriminated-union.md)

### `positions:roll-pmcc-short`

- **Purpose:** record a roll of a PMCC's open short call — buy the current short to close, sell a replacement — as a linked `ROLL_FROM` / `ROLL_TO` leg pair sharing a fresh `roll_chain_id`, and append a `PMCC_SHORT_ROLL` cost-basis snapshot through US-103's `appendPmccSnapshot`, all in one `db.transaction`. The position row is untouched (phase stays `PMCC_OPEN`, `updated_at` not bumped — parity with `positions:roll-cc`). Journal entry only: no order is placed.
- **Request:**
  ```typescript
  // Zod schema: RollPmccShortCallPayloadSchema = RollPayloadBaseSchema.extend({ fillDate: IsoDateSchema.optional() })
  {
    positionId: string                 // a PMCC in PMCC_OPEN with an open short call
    costToClosePerContract: number     // positive — buy-to-close price per share
    newPremiumPerContract: number      // positive — sell-to-open price per share
    newExpiration: string              // YYYY-MM-DD; current short exp ≤ newExpiration < LEAPS exp, and > fillDate
    newStrike?: number                 // positive; defaults server-side to the open short's strike
    fillDate?: string                  // YYYY-MM-DD (ISO-checked, unlike positions:roll-csp); defaults to today; ≥ open short's fillDate
  }
  ```
  Only `fillDate` is tightened to `IsoDateSchema`, here and not on the base, so the wheel rolls' validation is unchanged — the PMCC fill date drives open-short replay order.
- **Response (success):** `RollPmccShortCallResult extends RollResultBase<'PMCC_OPEN'>`:
  ```typescript
  {
    ok: true,
    position: { id: string; ticker: string; phase: 'PMCC_OPEN'; status: 'ACTIVE' },
    rollFromLeg: LegRecord & { legRole: 'ROLL_FROM'; action: 'BUY' },  // BUY CALL at the open short's strike/expiration/contracts; premium = fill = costToClose; fees '0.0000'
    rollToLeg:   LegRecord & { legRole: 'ROLL_TO';   action: 'SELL' }, // SELL CALL at the replacement strike/expiration; premium = fill = newPremium; fees '0.0000'
    rollChainId: string,
    costBasisSnapshot: CostBasisSnapshotRecord & { triggerEvent: 'PMCC_SHORT_ROLL'; finalPnl: null },
    ledger: PmccLedgerResult,          // post-roll ledger, so the success banner needs no refetch
    shortCallRollNumber: number        // short-side roll chains on the position, including this one
  }
  ```
  `shortCallRollNumber = groupRollChains(legs).filter(c => c.rollFrom.action === 'BUY').length + 1`. The preload mirrors the result as `IpcRollPmccShortCallResult`.
- **Error codes:** first failure returned, in this order.

  | field                    | code                          | message                                                                           |
  | ------------------------ | ----------------------------- | --------------------------------------------------------------------------------- |
  | (zod path)               | (Zod issue code)              | Zod failures fire first — e.g. `.positive()` on a `0` money field                 |
  | `__root__`               | `not_found`                   | `Position not found`                                                              |
  | `__phase__`              | `invalid_phase`               | `Position is not in PMCC_OPEN phase` (also returned for a wheel id)               |
  | `__root__`               | `no_active_leg`               | `Position has no active leg` (PMCC row with no LEAPS — unreachable via the app)   |
  | `__root__`               | `no_open_short_call`          | `This PMCC has no open short call to roll.`                                       |
  | `fillDate`               | `close_date_before_open`      | `Fill date cannot be before the short call open date`                             |
  | `costToClosePerContract` | `must_be_positive`            | `Cost to close must be greater than zero`                                         |
  | `newPremiumPerContract`  | `must_be_positive`            | `Replacement premium must be greater than zero`                                   |
  | `newStrike`              | `must_be_positive`            | `Strike must be positive`                                                         |
  | `newExpiration`          | `short_not_before_long`       | `Short call must expire before the LEAPS call.`                                   |
  | `newExpiration`          | `must_be_on_or_after_current` | `Replacement expiration must be on or after the current expiration (MMM d, yyyy)` |
  | `newExpiration`          | `expiration_not_after_fill`   | `Expiration must be after the fill date.`                                         |
  | `__roll__`               | `no_change`                   | `Roll must change the strike, the expiration, or both`                            |
  | `__root__`               | `internal_error`              | `An unexpected error occurred` (storage failure — the transaction rolls back)     |

  `no_open_short_call` is the engine's rule, not `no_active_leg`: the service passes a `null` open short through to `rollPmccShortCall`. Strike equality for `no_change` is `Decimal.eq` (`108` vs `108.0000` is no change). The fill-date (`close_date_before_open`) and expiration-after-fill rules were added in review — without them a too-early roll would sort before the open short in the replay, or an already-expired `ROLL_TO` would read as the open short forever. `short_not_before_long` and `expiration_not_after_fill` share their message constants (`SHORT_NOT_BEFORE_LONG`, `EXPIRATION_NOT_AFTER_FILL`) with `positions:create-pmcc`. The renderer's below-effective-share-cost warning is client-side and advisory — no backend code.

- **Logging:** DEBUG `roll_pmcc_short_call_inputs`; DEBUG `pmcc_roll_tx_start` / `pmcc_roll_tx_committed` from the shared writer (us-105; were `roll_pmcc_short_call_tx_*`); INFO `pmcc_short_call_rolled { positionId, rollChainId, netCreditPerShare, basisPerShare, shortCallRollNumber }`; INFO `pmcc_short_roll_rejected { positionId, field, code }` on a `ValidationError`; plus `appendPmccSnapshot`'s own `pmcc_basis_recalculated`.
- **Registration:** `registerParsedPositionHandler('positions:roll-pmcc-short', 'positions_roll_pmcc_short_unhandled_error', RollPmccShortCallPayloadSchema, rollPmccShortCallPosition)`.
- **Renderer:** `window.api.rollPmccShortCall` → `rollPmccShortCall` in `src/renderer/src/api/positions.ts` (`RollPmccShortCallPayload = IpcPayload<'rollPmccShortCall'>`, `RollPmccShortCallResponse = IpcSuccess<'rollPmccShortCall'>`) → `useRollPmccShortCall` (over `usePositionMutation`). Field errors land on the form through `applyIpcFieldErrors` (`src/renderer/src/lib/ipc-field-errors.ts`), mapping `costToClosePerContract → costToClose`, `newPremiumPerContract → newPremium`, and an unmapped field's own message to `root.save` (`showUnplacedMessages: true`); a failure with no field errors shows `Could not record the roll. Your entries are preserved. Try again.`
- **Source:** `src/main/ipc/positions.ts`, `src/main/services/roll-pmcc-short-call-position.ts`, `src/main/services/pmcc-roll-record.ts` (`loadPmccRollContext`, `logPmccRollRejection`, `recordPmccRoll`, `requirePmccOpenLegs` — us-105, shared with the LEAPS roll), `src/main/services/pmcc-ledger.ts` (`nextPmccRollNumber`), `src/main/services/leg-rows.ts` (`insertLegRow`), `src/main/services/pmcc-ledger.ts` (`appendPmccSnapshot`, `pmccOpenLegs`), engines `src/main/core/lifecycle.ts` (`rollPmccShortCall`) and `src/main/core/pmcc-rules.ts` (`pmccShortRollIssues`, `shortExpiresBeforeLeaps`), `src/preload/index.ts`, `src/preload/index.d.ts`, `e2e/pmcc-short-call-roll.spec.ts`
- **Driven by:** [us-104 — Roll a PMCC short call](../features/us-104-roll-pmcc-short-call.md); builds on [us-103 — PMCC cost basis](../features/us-103-pmcc-cost-basis.md) and the [PMCC validation ADR](../architecture/02-adrs/pmcc-validation-pure-engine-mirrored-by-form-schema.md)

### `positions:roll-pmcc-leaps`

- **Purpose:** record a roll of a PMCC's open LEAPS — sell the current LEAPS to close, buy a replacement — as a linked `ROLL_FROM` **SELL** / `ROLL_TO` **BUY** CALL pair sharing a fresh `roll_chain_id`, and append a `PMCC_LEAPS_ROLL` cost-basis snapshot through US-103's `appendPmccSnapshot`, all in one `db.transaction`. The position row and any open short call are untouched (phase stays `PMCC_OPEN`). Journal entry only: no order is placed.
- **Request:**
  ```typescript
  // Zod schema: RollPmccLeapsPayloadSchema (its own z.object — not RollPayloadBaseSchema)
  {
    positionId: string                   // a PMCC in PMCC_OPEN with an open LEAPS
    proceedsPerContract: number          // positive — sell-to-close price per share of the current LEAPS
    replacementDebitPerContract: number  // positive — buy-to-open price per share of the replacement
    newExpiration: string                // YYYY-MM-DD; > open short's expiration (when a short is open); > fillDate
    newStrike?: number                   // positive; < open short's strike (when a short is open); defaults to the open LEAPS strike
    fillDate?: string                    // YYYY-MM-DD (ISO-checked); defaults to today; ≤ LEAPS expiration, ≥ the position's last recorded event
  }
  ```
- **Response (success):** `RollPmccLeapsResult extends RollResultBase<'PMCC_OPEN', 'SELL', 'BUY'>`:
  ```typescript
  {
    ok: true,
    position: { id: string; ticker: string; phase: 'PMCC_OPEN'; status: 'ACTIVE' },
    rollFromLeg: LegRecord & { legRole: 'ROLL_FROM'; action: 'SELL' }, // SELL CALL at the open LEAPS strike/expiration/contracts; premium = fill = proceeds; fees '0.0000'
    rollToLeg:   LegRecord & { legRole: 'ROLL_TO';   action: 'BUY' },  // BUY CALL at the replacement strike/expiration; premium = fill = replacement debit; fees '0.0000'
    rollChainId: string,
    costBasisSnapshot: CostBasisSnapshotRecord & { triggerEvent: 'PMCC_LEAPS_ROLL'; finalPnl: null },
    ledger: PmccLedgerWithStrike,       // post-roll ledger (effectiveShareCost non-null): basis, leapsCostPerShare, re-anchored effectiveShareCost
    leapsRollNumber: number             // long-side roll chains on the position, including this one
  }
  ```
  `leapsRollNumber = nextPmccRollNumber(legs, 'leaps')` — one plus the long-side roll chains (`groupRollChains(legs)` not `isShortCallRoll`). The preload mirrors the result as `IpcRollPmccLeapsResult`.
- **Error codes:** first failure returned, in this order.

  | field                         | code                          | message                                                                                    |
  | ----------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------ |
  | (zod path)                    | (Zod issue code)              | Zod failures fire first — e.g. `.positive()` on a `0` money field                          |
  | `__root__`                    | `not_found`                   | `Position not found`                                                                       |
  | `__phase__`                   | `invalid_phase`               | `Position is not in PMCC_OPEN phase` (also returned for a wheel id)                        |
  | `__root__`                    | `no_active_leg`               | `Position has no active leg` (PMCC row with no LEAPS — unreachable via the app)            |
  | `proceedsPerContract`         | `must_be_positive`            | `Proceeds from close must be greater than zero`                                            |
  | `replacementDebitPerContract` | `must_be_positive`            | `Replacement debit must be greater than zero`                                              |
  | `newStrike`                   | `must_be_positive`            | `Strike must be positive`                                                                  |
  | `fillDate`                    | `close_date_after_expiration` | `Fill date cannot be after the LEAPS expiration date`                                      |
  | `fillDate`                    | `before_last_event`           | `Fill date cannot be before the last recorded event (Jul 9, 2027)` (latest leg fill date)  |
  | `newExpiration`               | `long_not_after_short`        | `LEAPS call must expire after the short call.` (skipped with no open short)                |
  | `newStrike`                   | `strike_not_below_short`      | `LEAPS strike must be below the short-call strike ($112.00).` (skipped with no open short) |
  | `newExpiration`               | `expiration_not_after_fill`   | `Expiration must be after the fill date.`                                                  |
  | `__roll__`                    | `no_change`                   | `Roll must change the strike, the expiration, or both`                                     |
  | `__root__`                    | `internal_error`              | `An unexpected error occurred` (storage failure — the transaction rolls back)              |

  There is deliberately **no** "replacement on or after the current expiration" error: a replacement earlier than the current LEAPS is accepted as long as it outlasts the open short (an advisory note in the renderer). The two fill-date rules and `expiration_not_after_fill` were added during implementation — the plan's contract predates them. `before_last_event` compares with `lastEventDate = latestFillDate(detail.legs)`; it replaced an earlier `close_date_before_open` against the LEAPS' own fill (the last event is never before that fill), so a roll back-dated before a later leg is rejected rather than leaving the latest snapshot stale. The LEAPS roll emits no `close_date_before_open`. `long_not_after_short` is the long-side message of US-102's comparator (`shortExpiresBeforeLeaps`, `LONG_NOT_AFTER_SHORT`); `strike_not_below_short`'s message is formatted by `leapsStrikeNotBelowShortMessage`; `no_change` shares `ROLL_NO_CHANGE` with `positions:roll-pmcc-short`. The renderer's above-short-strike warning and shortened-coverage note are client-side and advisory — no backend code.

- **Logging:** DEBUG `roll_pmcc_leaps_inputs`, `roll_pmcc_leaps_comparator_inputs`, and the shared writer's `pmcc_roll_tx_start` / `pmcc_roll_tx_committed { positionId, rollChainId, triggerEvent }`; INFO `pmcc_leaps_rolled { positionId, rollChainId, netCreditPerShare, basisPerShare, effectiveShareCost, leapsRollNumber }`; INFO `pmcc_leaps_roll_rejected { positionId, field, code }` on a `ValidationError`; plus `appendPmccSnapshot`'s own `pmcc_basis_recalculated`.
- **Registration:** `registerParsedPositionHandler('positions:roll-pmcc-leaps', 'positions_roll_pmcc_leaps_unhandled_error', RollPmccLeapsPayloadSchema, rollPmccLeapsPosition)`.
- **Renderer:** `window.api.rollPmccLeaps` → `rollPmccLeaps` in `src/renderer/src/api/positions.ts` (`RollPmccLeapsPayload = IpcPayload<'rollPmccLeaps'>`, `RollPmccLeapsResponse = IpcSuccess<'rollPmccLeaps'>`) → `useRollPmccLeaps` (over `usePositionMutation`). `RollPmccLeapsSheet` submits through the shared `useRollSheetSubmit`, which routes field errors with `applyIpcFieldErrors`: `proceedsPerContract → proceeds`, `replacementDebitPerContract → newDebit`, `newStrike`, `newExpiration`, `fillDate`, `__roll__`; an error on any other field (`__root__`, `__phase__`) shows its own message in `root.save` (`showUnplacedMessages: true`), and a failure with no field errors shows `Could not record the roll. Your entries are preserved. Try again.` The sheet requires `lastEventDate` (the page passes `latestFillDate(legs)`) so the form rejects a back-dated fill before the round-trip.
- **Source:** `src/main/ipc/positions.ts`, `src/main/services/roll-pmcc-leaps-position.ts`, `src/main/services/pmcc-roll-record.ts` (`loadPmccRollContext`, `logPmccRollRejection`, `recordPmccRoll`, `requirePmccOpenLegs`), `src/main/services/pmcc-ledger.ts` (`appendPmccSnapshot`, `nextPmccRollNumber`), `src/main/services/leg-rows.ts` (`money4`), engines `src/main/core/lifecycle.ts` (`rollPmccLeaps` → `RollPmccLeapsAccepted`) and `src/main/core/pmcc-rules.ts` (`pmccLeapsRollIssues`, `latestFillDate`), `src/preload/index.ts`, `src/preload/index.d.ts`, `e2e/pmcc-leaps-roll.spec.ts`
- **Driven by:** [us-105 — Roll the PMCC LEAPS](../features/us-105-roll-pmcc-leaps.md); builds on [us-104 — Roll a PMCC short call](../features/us-104-roll-pmcc-short-call.md), [us-103 — PMCC cost basis](../features/us-103-pmcc-cost-basis.md) and the [PMCC validation ADR](../architecture/02-adrs/pmcc-validation-pure-engine-mirrored-by-form-schema.md)

### `positions:sell-pmcc-short`

- **Purpose:** record the next short call on a PMCC whose last short has been retired: one `SHORT_CALL_OPEN` SELL CALL leg against the open LEAPS, plus one `PMCC_SHORT_OPEN` cost-basis snapshot through US-103's `appendPmccSnapshot`, in one `db.transaction`. The `positions` row is untouched (phase stays `PMCC_OPEN`, status `ACTIVE`). Fewer contracts than the LEAPS holds is allowed (partial coverage); more is rejected, and only one short call may be open at a time. Journal entry only: no order is placed.
- **Request:**
  ```typescript
  // Zod schema: SellPmccShortPayloadSchema (src/main/schemas.ts)
  {
    positionId: string   // a PMCC in PMCC_OPEN with an open LEAPS and no open short
    strike: number       // > the live LEAPS strike (engine rule, not Zod)
    expiration: string   // IsoDateSchema; ≥ today, > fillDate, < the live LEAPS expiration
    contracts: number    // 1..LEAPS contracts — the range is the engine's, so a bypass gets the domain message
    fillPrice: number    // actual sale price per share, > 0
    fillDate?: string    // IsoDateSchema; defaults to the Eastern calendar day of the request
    fees: number         // total fees for the sale; default 0
  }
  ```
  The LEAPS terms, the open-short check and the fill-date floor are read from the stored legs inside the service (`loadPmccRollContext` → `openLegs.long`, the `ROLL_TO` of the latest LEAPS roll); nothing about the LEAPS is accepted from the renderer.
- **Response (success):** `SellPmccShortResult` = `{ position; shortLeg; cycleNumber } & AppendPmccSnapshotResult<'PMCC_SHORT_OPEN'>`:
  ```typescript
  {
    ok: true,
    position: { id: string; ticker: string; phase: 'PMCC_OPEN'; status: 'ACTIVE' },
    shortLeg: CreatePmccPositionResult['shortLeg'],  // SHORT_CALL_OPEN / SELL / CALL; premium = fill = sale price (4 dp)
    snapshot: CostBasisSnapshotRecord & { triggerEvent: 'PMCC_SHORT_OPEN'; finalPnl: null },
    ledger: PmccLedgerWithStrike,   // post-sale ledger; equals projectPmccLedger over the pre-sale ledger
    cycleNumber: number             // SHORT_CALL_OPEN legs before this one + 1
  }
  ```
  Example (US-109 Background, `$118.00 · 2027-08-20 · $1.95 · 1 contract · fill 2027-07-23`): `ledger.basisPerShare` `6.5500`, `ledger.effectiveShareCost` `91.5500`, `ledger.premiumRecoveredPercent` `70.8889`, `cycleNumber` `9`.
- **Error codes:** validation runs before any write; every row leaves `legs` and `cost_basis_snapshots` unchanged. First failure returned, in this order.

  | field        | code                        | message                                                                        |
  | ------------ | --------------------------- | ------------------------------------------------------------------------------ |
  | (zod path)   | (Zod issue code)            | wrong type or a missing required field                                         |
  | `__root__`   | `not_found`                 | `Position not found`                                                           |
  | `__phase__`  | `invalid_phase`             | `Position is not in PMCC_OPEN phase` (also a wheel id, and a closed PMCC)      |
  | `__root__`   | `no_active_leg`             | `Position has no active leg`                                                   |
  | `__root__`   | `short_call_already_open`   | `This PMCC already has an open short call — roll it instead.`                  |
  | `contracts`  | `must_be_positive_integer`  | `Contracts must be a positive whole number.`                                   |
  | `strike`     | `must_be_positive`          | `Strike must be positive`                                                      |
  | `fillPrice`  | `must_be_positive`          | `Actual fill price must be greater than zero.`                                 |
  | `fees`       | `must_be_non_negative`      | `Fees cannot be negative.`                                                     |
  | `contracts`  | `exceeds_leaps_contracts`   | `Cannot sell more short calls than LEAPS contracts held (N).`                  |
  | `fillDate`   | `cannot_be_future`          | `Fill date cannot be in the future.`                                           |
  | `fillDate`   | `before_previous_short`     | `Fill date cannot be before the previous short call was retired (YYYY-MM-DD).` |
  | `fillDate`   | `long_after_short`          | `LEAPS must be acquired no later than the short-call fill.`                    |
  | `expiration` | `expired_contract`          | `Use an unexpired contract for opening a current position.`                    |
  | `expiration` | `expiration_not_after_fill` | `Expiration must be after the fill date.`                                      |
  | `expiration` | `short_not_before_long`     | `Short call must expire before the LEAPS call.`                                |
  | `strike`     | `strike_not_above_long`     | `Short-call strike must be above the LEAPS strike.`                            |
  | `__root__`   | `internal_error`            | `An unexpected error occurred` (storage failure — the transaction rolls back)  |

  `N` is the live LEAPS contract count; `YYYY-MM-DD` is `lastShortRetiredOn(legs)` — the latest `fill_date` of a `SHORT_CALL_EXPIRED` / `SHORT_CALL_CLOSE` / `SHORT_CALL_ASSIGNED` leg. Only the **binding** fill-date floor is reported (`pmccFillDateFloor`: the previous short when its retirement date is on or after the LEAPS fill — a tie goes to the previous short — else the LEAPS fill); a fill on the floor date is accepted. `short_call_already_open` wins even when every other field is invalid; it is the mirror guard of `positions:roll-pmcc-short`'s `no_open_short_call`, kept separate. `contracts: 0` reports `must_be_positive_integer`, not `exceeds_leaps_contracts`. `long_after_short`, `expired_contract`, `short_not_before_long` and `strike_not_above_long` share their message constants with `positions:create-pmcc`. The renderer's below-effective-share-cost advisory is client-side — no backend code.

- **Logging:** INFO `pmcc_short_call_sold { positionId, cycleNumber, contracts, basisPerShare }`; INFO `pmcc_basis_recalculated` from `appendPmccSnapshot`; INFO `pmcc_sell_short_rejected { code, field }` on a `ValidationError` (through `logPmccRollRejection`); DEBUG the payload, the comparator inputs (`expiration`, `leaps.expiration`), the floor dates and the projected basis.
- **Registration:** `registerParsedPositionHandler('positions:sell-pmcc-short', 'positions_sell_pmcc_short_unhandled_error', SellPmccShortPayloadSchema, sellPmccShortPosition)` — one service call, the service is registered directly and the helper passes `{ today: easternToday() }` as its fourth argument (us-128).
- **Renderer:** `window.api.sellPmccShort` (typed `(payload: SellPmccShortPayload) => Promise<IpcResult<SellPmccShortResult>>`) → `sellPmccShort` in `src/renderer/src/api/positions.ts` (with `throwMappedIpcErrors`) → `useSellPmccShort` (over `usePositionMutation`). `SellPmccShortSheet` submits through `useRollSheetSubmit`; `SELL_SHORT_FORM_FIELDS` routes `contracts` to `contracts` and the other fields to `short.*`; the `internal_error` envelope shows `Could not record the short call. Your entries are preserved. Try again.`
- **Source:** `src/main/ipc/positions.ts`, `src/main/services/sell-pmcc-short-position.ts`, `src/main/services/pmcc-roll-record.ts` (`loadPmccRollContext`, `logPmccRollRejection`), `src/main/services/pmcc-ledger.ts` (`appendPmccSnapshot`, `lastShortRetiredOn`, `nextPmccCycleNumber`), `src/main/services/leg-rows.ts` (`insertLegRow`), `src/main/core/trading-calendar.ts` (`etDateOf`), engines `src/main/core/lifecycle.ts` (`sellPmccShort`) and `src/main/core/pmcc-rules.ts` (`pmccSubsequentShortIssues`, `pmccFillDateFloor`), `src/preload/index.ts`, `src/preload/index.d.ts`, `e2e/pmcc-sell-short.spec.ts`
- **Driven by:** [us-115 — Sell a subsequent PMCC short call](../features/us-115-sell-subsequent-pmcc-short-call.md); builds on [us-101 — Open a PMCC position](../features/us-101-open-pmcc-position.md), [us-103 — PMCC cost basis](../features/us-103-pmcc-cost-basis.md), [us-104 — Roll a PMCC short call](../features/us-104-roll-pmcc-short-call.md) and the [PMCC validation ADR](../architecture/02-adrs/pmcc-validation-pure-engine-mirrored-by-form-schema.md)

### `positions:expire-pmcc-short`

- **Purpose:** record that a PMCC's open short call expired worthless: one `SHORT_CALL_EXPIRED` / `EXPIRE` / `CALL` leg on the open short's strike, expiration and contracts, plus one `PMCC_SHORT_EXPIRED` cost-basis snapshot through US-103's `appendPmccSnapshot`, in one `db.transaction`. The `positions` row is untouched (phase stays `PMCC_OPEN`, `updated_at` not bumped); afterwards only the LEAPS is open. Journal entry only: no order is placed.
- **Request:**
  ```typescript
  // Zod schema: ExpirePmccShortPayloadSchema (src/main/schemas.ts)
  {
    positionId: string // UUID — a PMCC in PMCC_OPEN with an open short call
  }
  ```
  No date crosses the IPC: an expiration is always recorded on the contract's own expiration day, and the "has it passed?" check uses the handler's Eastern `today`.
- **Response (success):** `ExpirePmccShortResult` = `RetirePmccShortResult<'EXPIRED'>` (see [zod-schemas](./zod-schemas.md#expirepmccshortresult--closepmccshortresult)):
  ```typescript
  {
    ok: true,
    position: { id: string; phase: 'PMCC_OPEN' },
    leg: LegRecord & { legRole: 'SHORT_CALL_EXPIRED'; action: 'EXPIRE' },
    // premiumPerContract '0.0000', fillPrice null, fillDate = the short's expiration, fees '0.0000', rollChainId null
    snapshot: CostBasisSnapshotRecord & { triggerEvent: 'PMCC_SHORT_EXPIRED'; finalPnl: null },
    ledger: PmccLedgerWithStrike,     // post-write ledger; basisPerShare unchanged (EXPIRE contributes zero cash)
    cycle: PmccRetiredCycle<'EXPIRED'> | null
    // { number, outcome: 'EXPIRED', netPerShare, netTotal, percentOfMax, rollCount, daysHeld, endedOn }
  }
  ```
  Example (US-109 Background at 2027-07-19, cycle 8): `cycle` = `{ number: 8, outcome: 'EXPIRED', netPerShare: '2.4000', netTotal: '240.0000', percentOfMax: '100.0000', rollCount: 0, daysHeld: 24, endedOn: '2027-07-16' }`. `cycle` is `null` only when no unended timeline cycle holds the open short.
- **Error codes:** first failure returned, in this order; every rejection leaves `legs` and `cost_basis_snapshots` unchanged.

  | field        | code                 | message                                                                                 |
  | ------------ | -------------------- | --------------------------------------------------------------------------------------- |
  | `positionId` | `invalid_format`     | Zod's message for a non-UUID id                                                         |
  | `__root__`   | `not_found`          | `Position not found`                                                                    |
  | `__phase__`  | `invalid_phase`      | `Position is not in PMCC_OPEN phase` (also a wheel id, reported before the missing leg) |
  | `__root__`   | `no_active_leg`      | `Position has no active leg` (a PMCC row with no LEAPS leg; `requirePmccOpenLegs`)      |
  | `__root__`   | `no_open_short_call` | `This PMCC has no open short call to retire.`                                           |
  | `expiration` | `too_early`          | `Cannot record expiration until after the expiration date (YYYY-MM-DD)`                 |
  | `__root__`   | `internal_error`     | `An unexpected error occurred` (storage failure — the transaction rolls back)           |

  `too_early` fires when `today <= expiration` — the expiration must have **passed** (strictly after), unlike the wheel's `positions:expire-cc`, which accepts the expiration day. The date in the message is the open short's expiration. `no_open_short_call` shares the `NO_OPEN_SHORT_TO_RETIRE` constant with `positions:close-pmcc-short`; its text differs from `positions:roll-pmcc-short`'s (`…to roll.`).

- **Logging:** DEBUG `pmcc_short_expire_payload { positionId, payload, today }`; DEBUG `pmcc_short_retire_leg_inserted` / `pmcc_short_retire_snapshot_appended` from the shared writer; INFO `pmcc_short_expired { positionId, ticker, cycleNumber, netPerShare, netTotal }`; INFO `pmcc_short_expire_rejected { positionId, field, code }` on a `ValidationError` (through `logPmccRollRejection`); plus `appendPmccSnapshot`'s own `pmcc_basis_recalculated`.
- **Registration:** `registerParsedPositionHandler('positions:expire-pmcc-short', 'positions_expire_pmcc_short_unhandled_error', ExpirePmccShortPayloadSchema, expirePmccShortPosition)` — one service call, the service is registered directly and the helper passes `{ today: easternToday() }` as its fourth argument (us-128).
- **Renderer:** `window.api.expirePmccShort` → `src/renderer/src/api/positions.ts` → `useExpirePmccShort` (invalidates the position, positions list and alerts queries). `PmccExpirationSheet` is a confirmation with no inputs; `Confirm Expiration` sends `{ positionId }`.
- **Source:** `src/main/ipc/positions.ts`, `src/main/services/expire-pmcc-short-position.ts`, `src/main/services/pmcc-short-retire-record.ts` (`retireShort`, `retiredCycleFor`, `recordPmccShortRetirement`), `src/main/services/pmcc-roll-record.ts` (`loadPmccRollContext`, `logPmccRollRejection`), `src/main/services/pmcc-ledger.ts` (`appendPmccSnapshot`), engines `src/main/core/lifecycle.ts` (`expirePmccShort`) and `src/main/core/pmcc-cycle.ts` (`findOpenCycle`, `retireCycle`), `src/preload/index.ts`, `src/preload/index.d.ts`, `e2e/pmcc-retire-short-call.spec.ts`
- **Driven by:** [us-119 — Retire the PMCC short call](../features/us-119-retire-pmcc-short-call.md); builds on [us-103 — PMCC cost basis](../features/us-103-pmcc-cost-basis.md) and [us-115 — Sell a subsequent PMCC short call](../features/us-115-sell-subsequent-pmcc-short-call.md)

### `positions:close-pmcc-short`

- **Purpose:** record buying a PMCC's open short call back early: one `SHORT_CALL_CLOSE` / `BUY` / `CALL` leg on the open short's strike, expiration and contracts (no partial buyback), plus one `PMCC_SHORT_CLOSED` cost-basis snapshot through `appendPmccSnapshot`, in one `db.transaction`. The `positions` row is untouched (phase stays `PMCC_OPEN`). A cost above the cycle's credit is accepted (a losing cycle). Journal entry only: no order is placed.
- **Request:**
  ```typescript
  // Zod schema: ClosePmccShortPayloadSchema (src/main/schemas.ts)
  {
    positionId: string              // UUID — a PMCC in PMCC_OPEN with an open short call
    costToClosePerContract: number  // per-share buyback price (named like US-104's roll payload); > 0 is the engine's rule
    fillDate?: string               // IsoDateSchema; defaults to the handler's Eastern `today`
    fees?: number                   // total fees for the buyback; defaults to 0; ≥ 0 is the engine's rule
  }
  ```
  The service converts both numbers with `money4` before calling the engine, so the values the engine checks are exactly what the leg row stores.
- **Response (success):** `ClosePmccShortResult` = `RetirePmccShortResult<'CLOSED'>`:
  ```typescript
  {
    ok: true,
    position: { id: string; phase: 'PMCC_OPEN' },
    leg: LegRecord & { legRole: 'SHORT_CALL_CLOSE'; action: 'BUY' },
    // premiumPerContract = fillPrice = cost to close (4 dp), fillDate = the entered/default fill date, fees (4 dp), rollChainId null
    snapshot: CostBasisSnapshotRecord & { triggerEvent: 'PMCC_SHORT_CLOSED'; finalPnl: null },
    ledger: PmccLedgerWithStrike,     // post-write ledger; the buyback raises basisPerShare by cost + fees ÷ shares
    cycle: PmccRetiredCycle<'CLOSED'> | null
  }
  ```
  Example (US-109 Background at 2027-04-02, cycle 5, cost `0.55`, fill `2027-04-02`): `ledger.basisPerShare` `16.9000`, `ledger.effectiveShareCost` `96.9000`; `cycle` = `{ number: 5, outcome: 'CLOSED', netPerShare: '1.6500', netTotal: '165.0000', percentOfMax: '75.0000', rollCount: 0, daysHeld: 18, endedOn: '2027-04-02' }`. At cost `3.10` the retired net is `-0.9000` / share and `percentOfMax` is `null`.
- **Error codes:** first failure returned, in this order; every rejection leaves `legs` and `cost_basis_snapshots` unchanged.

  | field                    | code                          | message                                                                                 |
  | ------------------------ | ----------------------------- | --------------------------------------------------------------------------------------- |
  | `positionId`             | `invalid_format`              | Zod's message for a non-UUID id                                                         |
  | `costToClosePerContract` | `invalid_type`                | Zod's message for a non-number                                                          |
  | `fillDate`               | `invalid_format`              | `Must be a valid date (YYYY-MM-DD)`                                                     |
  | `__root__`               | `not_found`                   | `Position not found`                                                                    |
  | `__phase__`              | `invalid_phase`               | `Position is not in PMCC_OPEN phase` (also a wheel id, reported before the missing leg) |
  | `__root__`               | `no_active_leg`               | `Position has no active leg` (a PMCC row with no LEAPS leg; `requirePmccOpenLegs`)      |
  | `__root__`               | `no_open_short_call`          | `This PMCC has no open short call to retire.`                                           |
  | `costToClosePerContract` | `must_be_positive`            | `Cost to close must be greater than zero`                                               |
  | `fees`                   | `must_be_non_negative`        | `Fees cannot be negative.`                                                              |
  | `fillDate`               | `close_date_before_open`      | `Fill date cannot be before the short call was sold (YYYY-MM-DD)`                       |
  | `fillDate`               | `close_date_after_expiration` | `Fill date cannot be after the expiration (YYYY-MM-DD)`                                 |
  | `fillDate`               | `cannot_be_future`            | `Fill date cannot be in the future`                                                     |
  | `__root__`               | `internal_error`              | `An unexpected error occurred` (storage failure — the transaction rolls back)           |

  The two dates in the fill-date messages are the open short's own fill date and expiration. The fill-date rules come from the ordered pure list `pmccShortCloseIssues` in `src/main/core/pmcc-rules.ts` (before the sale → after the expiration → in the future), which the renderer's `closePmccShortSchema` also runs, so a fill after both the expiration and today gets the expiration message. The fees code is `FEES_NOT_NEGATIVE.code` = `must_be_non_negative` (the plan files said `must_not_be_negative`; the code wins). The close stays available after the expiration has passed, so a forgotten buyback can be back-filled, with the fill date capped at the expiration. The renderer maps `internal_error` to `Could not record the close. Your entries are preserved. Try again.`

- **Logging:** DEBUG `pmcc_short_close_payload { positionId, payload, today }`, `pmcc_short_close_computed_net { positionId, cycle }`, and the shared writer's `pmcc_short_retire_leg_inserted` / `pmcc_short_retire_snapshot_appended`; INFO `pmcc_short_closed_early { positionId, ticker, costToClosePerShare, cycleNumber, netPerShare, netTotal, percentOfMax }`; INFO `pmcc_short_close_rejected { positionId, field, code }` on a `ValidationError`; plus `appendPmccSnapshot`'s own `pmcc_basis_recalculated`.
- **Registration:** `registerParsedPositionHandler('positions:close-pmcc-short', 'positions_close_pmcc_short_unhandled_error', ClosePmccShortPayloadSchema, closePmccShortEarlyPosition)` — one service call, the service is registered directly and the helper passes `{ today: easternToday() }` as its fourth argument (us-128).
- **Renderer:** `window.api.closePmccShortEarly` → `src/renderer/src/api/positions.ts` → `useClosePmccShortEarly` (invalidates the position, positions list and alerts queries). `ClosePmccShortEarlySheet` is an RHF + `zodResolver` form (`useClosePmccShortEarlyForm`); server field errors land on the input of the same name through `useRollSheetSubmit`. US-106's S6 e2e (`e2e/pmcc-assignment-risk-alert.spec.ts`) now buys the short back through this channel and asserts the next alert evaluation resolves `PMCC_ASSIGNMENT_RISK` — no alert code changed.
- **Source:** `src/main/ipc/positions.ts`, `src/main/services/close-pmcc-short-early-position.ts`, `src/main/services/pmcc-short-retire-record.ts`, `src/main/services/pmcc-roll-record.ts` (`loadPmccRollContext`, `logPmccRollRejection`), `src/main/services/pmcc-ledger.ts` (`appendPmccSnapshot`, `legContribution`), `src/shared/decimal-text.ts` (`money4`), engines `src/main/core/lifecycle.ts` (`closePmccShortEarly`), `src/main/core/pmcc-rules.ts` (`pmccShortCloseIssues`, `FEES_NOT_NEGATIVE`, `NO_OPEN_SHORT_TO_RETIRE`) and `src/main/core/pmcc-cycle.ts`, `src/preload/index.ts`, `src/preload/index.d.ts`, `e2e/pmcc-retire-short-call.spec.ts`
- **Driven by:** [us-119 — Retire the PMCC short call](../features/us-119-retire-pmcc-short-call.md); builds on [us-103 — PMCC cost basis](../features/us-103-pmcc-cost-basis.md), [us-104 — Roll a PMCC short call](../features/us-104-roll-pmcc-short-call.md) (payload naming) and the [PMCC validation ADR](../architecture/02-adrs/pmcc-validation-pure-engine-mirrored-by-form-schema.md)

### `positions:close-pmcc`

- **Purpose:** record selling a LEAPS-only PMCC's LEAPS to close: one `LEAPS_CLOSE` / `SELL` / `CALL` leg on the held LEAPS' strike, expiration and contracts (all of them; no partial sale), `UPDATE positions SET phase = 'PMCC_CLOSED', status = 'CLOSED', closed_date = <fill date>`, and one terminal `PMCC_LEAPS_CLOSED` cost-basis snapshot through `appendPmccSnapshot` carrying `final_pnl`, in one `db.transaction` with the snapshot last. A losing close is accepted. Journal entry only: no order is placed.
- **Request:**
  ```typescript
  // Zod schema: ClosePmccPayloadSchema (src/main/schemas.ts)
  {
    positionId: string           // UUID — a PMCC in PMCC_OPEN holding its LEAPS and no short call
    salePricePerShare: number    // the fill; > 0 is the engine's rule
    fillDate?: string            // IsoDateSchema; defaults to the handler's Eastern `today`
    fees?: number                // total fees for the sale; defaults to 0; ≥ 0 is the engine's rule
  }
  ```
  No `.positive()` / `.nonnegative()` in Zod, so a direct call gets the engine's message. The service converts both numbers with `money4` before calling the engine, so the values the engine checks are exactly what the leg row stores.
- **Response (success):** `ClosePmccPositionResult`:
  ```typescript
  {
    ok: true,
    position: { id: string; ticker: string; phase: 'PMCC_CLOSED'; status: 'CLOSED'; closedDate: string },
    leg: LegRecord & { legRole: 'LEAPS_CLOSE'; action: 'SELL' },
    // premiumPerContract = fillPrice = sale price (4 dp), fillDate, fees (4 dp), rollChainId null
    costBasisSnapshot: CostBasisSnapshotRecord & { triggerEvent: 'PMCC_LEAPS_CLOSED'; finalPnl: string },
    settlement: { proceeds: string; settlementCash: string; finalPnl: string; percentOfBasis: string | null },
    ledger: PmccLedgerResult          // the basis the sale settled against — unchanged by it
  }
  ```
  Example (US-109 Background without cycle 9, sale `24.1` on `2027-07-19`, no fees): `leg.premiumPerContract` `24.1000`, `costBasisSnapshot.basisPerShare` `8.5000`, `finalPnl` `1560.0000`, `settlement.proceeds` `2410.0000`, `settlement.percentOfBasis` `183.5294`, `position.closedDate` `2027-07-19`. Fees `0.65` → `finalPnl` `1559.3500`.
- **Error codes:** first failure returned, in this order; every rejection leaves `legs`, `positions` and `cost_basis_snapshots` unchanged.

  | field               | code                   | message                                                                                                           |
  | ------------------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------- |
  | `positionId`        | `invalid_format`       | Zod's message for a non-UUID id                                                                                   |
  | `salePricePerShare` | `invalid_type`         | Zod's message for a missing value or a non-number                                                                 |
  | `fillDate`          | `invalid_format`       | `Must be a valid date (YYYY-MM-DD)`                                                                               |
  | `__root__`          | `not_found`            | `Position not found`                                                                                              |
  | `__phase__`         | `invalid_phase`        | `Position is not in PMCC_OPEN phase` (a wheel, or a PMCC already `PMCC_CLOSED`)                                   |
  | `__root__`          | `no_active_leg`        | `Position has no active leg` (a PMCC row with no LEAPS leg; `requirePmccOpenLegs`)                                |
  | `__root__`          | `short_call_open`      | `This PMCC has an open short call — selling the LEAPS would leave it naked. Retire or roll the short call first.` |
  | `salePricePerShare` | `must_be_positive`     | `Sale price must be greater than zero`                                                                            |
  | `fees`              | `must_be_non_negative` | `Fees cannot be negative.`                                                                                        |
  | `fillDate`          | `before_leaps_open`    | `Fill date cannot be before the LEAPS was bought (YYYY-MM-DD)`                                                    |
  | `fillDate`          | `before_short_retired` | `Fill date cannot be before the last short call was retired (YYYY-MM-DD)`                                         |
  | `fillDate`          | `cannot_be_future`     | `Fill date cannot be in the future`                                                                               |
  | `__root__`          | `internal_error`       | `An unexpected error occurred` (storage failure — the transaction rolls back)                                     |

  Only one floor message is reported: US-115's `pmccFillDateFloor` picks the later of the held LEAPS' fill and `lastShortRetiredOn`, and a tie binds on the short. The field rules are the ordered pure list `pmccLeapsCloseIssues` in `src/main/core/pmcc-rules.ts` (price → fees → floor → future), which the renderer's `closePmccSchema` also runs. The naked-call rule runs before them. The renderer maps `internal_error` to `Could not close the position. Your entries are preserved. Try again.`

- **Logging:** DEBUG `pmcc_close_payload { positionId, payload, today }`, `pmcc_close_settled { positionId, basisTotal, settlement }`, `pmcc_close_leg_inserted`, `pmcc_close_position_closed`, `pmcc_close_snapshot_appended`; INFO `pmcc_position_closed { positionId, ticker, fillDate, finalPnl }`; INFO `pmcc_close_rejected { positionId, field, code }` on a `ValidationError`; plus `appendPmccSnapshot`'s own `pmcc_basis_recalculated`.
- **Registration:** `registerParsedPositionHandler('positions:close-pmcc', 'positions_close_pmcc_unhandled_error', ClosePmccPayloadSchema, closePmccPosition)` — one service call, the service is registered directly and the helper passes `{ today: easternToday() }` as its fourth argument (us-128).
- **Renderer:** `window.api.closePmcc` → `closePmcc` in `src/renderer/src/api/positions.ts` (`throwMappedIpcErrors`) → `useClosePmccPosition` (invalidates the positions list and the position). `ClosePmccSheet` hosts an RHF + `zodResolver(closePmccSchema(ctx))` form whose field names equal the payload keys, so server field errors land on the input of the same name through `useRollSheetSubmit`; `__root__` / `short_call_open` shows as the sheet's alert.
- **Source:** `src/main/ipc/positions.ts`, `src/main/services/close-pmcc-position.ts`, `src/main/services/pmcc-roll-record.ts` (`loadPmccRollContext`, `logPmccRollRejection`), `src/main/services/leg-rows.ts` (`insertLegRow`), `src/main/services/pmcc-ledger.ts` (`appendPmccSnapshot`), engines `src/main/core/lifecycle.ts` (`closePmccLeaps`), `src/main/core/pmcc-rules.ts` (`pmccLeapsCloseIssues`, `pmccFillDateFloor`) and `src/main/core/costbasis.ts` (`settlePmccClose`), `src/preload/index.ts`, `src/preload/index.d.ts`, `src/main/ipc/positions-close-pmcc.test.ts`, `e2e/pmcc-close-position.spec.ts`
- **Driven by:** [us-120 — Close a PMCC by selling the LEAPS](../features/us-120-close-pmcc-position.md); builds on [us-103 — PMCC cost basis](../features/us-103-pmcc-cost-basis.md), [us-115 — Sell a subsequent PMCC short call](../features/us-115-sell-subsequent-pmcc-short-call.md) (fill-date floor), [us-119 — Retire the PMCC short call](../features/us-119-retire-pmcc-short-call.md) and the [PMCC validation ADR](../architecture/02-adrs/pmcc-validation-pure-engine-mirrored-by-form-schema.md)

### `positions:assign-pmcc-short`

- **Purpose:** record how an assigned PMCC short call was settled. One `db.transaction` inserts the `SHORT_CALL_ASSIGNED` leg on the open short's strike, expiration and contracts, then the settlement's legs. A closing settlement then runs `UPDATE positions SET phase = 'PMCC_CLOSED', status = 'CLOSED', closed_date = <closing date>`. Last, one snapshot is appended through `appendPmccSnapshot`. The three settlements:
  - `EXERCISE`: one `LEAPS_EXERCISED` / `EXERCISE` / `CALL` leg filled at the LEAPS strike. The position closes on the assignment date with a `PMCC_ASSIGNMENT_CLOSED` snapshot carrying `final_pnl`.
  - `SELL_AND_COVER`: one `LEAPS_CLOSE` / `SELL` leg at the sale price, plus one `ASSIGNMENT_COVER` / `BUY` / `STOCK` leg at the share price. The position closes on the settlement date with a `PMCC_ASSIGNMENT_CLOSED` snapshot.
  - `COVER_AND_KEEP`: one `ASSIGNMENT_COVER` leg. The cover per share (share price − short strike) goes on the `SHORT_CALL_ASSIGNED` leg as its premium (`BUY` for a debit, `SELL` for a credit, `ASSIGN` for zero), with the share fees, so it enters the basis as a short-side contribution. The position stays `PMCC_OPEN` with no open short, and a `PMCC_SHORT_ASSIGNED` snapshot is written with no `final_pnl`.

  On the closing settlements the assigned leg is `ASSIGN` at premium 0. The settlement legs are settlement roles and contribute nothing to the ledger. The closing settlements realize against `positions:get`'s recomputed `pmccLedger.basisTotal`, not the latest snapshot. Journal entry only: no order is placed.

- **Request:**
  ```typescript
  // Zod schema: AssignPmccShortPayloadSchema (src/main/schemas.ts) — discriminated union on `settlement`
  // shared: positionId (UUID), assignmentDate?: IsoDate
  //   assignmentDate defaults to the short's expiration once it has passed, otherwise the handler's Eastern `today`
  | { settlement: 'EXERCISE'; leapsFees?: number }
  | { settlement: 'SELL_AND_COVER'; settlementDate?: string; salePricePerShare: number;
      sharePricePerShare: number; leapsFees?: number; shareFees?: number }
  | { settlement: 'COVER_AND_KEEP'; settlementDate?: string; sharePricePerShare: number; shareFees?: number }
  // settlementDate defaults to the assignment date; every fee defaults to 0
  ```
  Each member carries only the fields its settlement reads. A sell and cover with no sale price fails at the boundary. `PMCC_ASSIGNMENT_READS` in `src/main/core/pmcc-rules.ts` is typed against this union, so the rules follow any change to a member. No `.positive()` / `.nonnegative()` in Zod: every number is `money4`'d in the service and checked by the engine.
- **Response (success):** `AssignPmccShortPositionResult`, discriminated on `settlement`:
  ```typescript
  // closing (EXERCISE | SELL_AND_COVER)
  {
    ok: true,
    settlement,
    position: { id; ticker; phase: 'PMCC_CLOSED'; status: 'CLOSED'; closedDate: string },
    assignedLeg: LegRecord & { legRole: 'SHORT_CALL_ASSIGNED' },
    settlementLegs: Array<LegRecord & { legRole: PmccSettlementLegRole }>,
    costBasisSnapshot: { triggerEvent: 'PMCC_ASSIGNMENT_CLOSED'; finalPnl: string; … },
    figures,   // EXERCISE: exerciseCost, deliveryCash, fees, settlementCash, realizedPnl, extrinsicForfeited (null here: no quote)
               // SELL_AND_COVER: saleProceeds, shareCost, deliveryCash, fees, settlementCash, realizedPnl, extrinsicCaptured
    ledger: PmccLedgerResult      // the basis it settled against
  }
  // COVER_AND_KEEP
  {
    ok: true,
    settlement: 'COVER_AND_KEEP',
    position: { id; ticker; phase: 'PMCC_OPEN'; status: 'ACTIVE'; closedDate: null },
    assignedLeg, settlementLegs,
    costBasisSnapshot: { triggerEvent: 'PMCC_SHORT_ASSIGNED'; … },
    figures,   // shareCost, deliveryCash, coverCost, coverPerShare, coverDirection, contribution
    ledgerBefore: PmccLedgerResult,
    ledger: PmccLedgerResult      // after the cover
  }
  ```
  Example (US-109 XYZ, basis `6.5500`, cycle 9's $118 short assigned on 2027-08-20): exercise → `settlementCash` `3300.0000`, `finalPnl` `2645.0000`, `closedDate` `2027-08-20`. Sell and cover at a LEAPS sale of `37.2` and shares at `121.4` on 2027-08-23 → `settlementCash` `3380.0000`, `finalPnl` `2725.0000`, `extrinsicCaptured` `80.0000`. Cover and keep at `121.4` → `coverPerShare` `3.4000` (debit), basis `6.5500` → `9.9500`.
- **Error codes:** first failure returned, in this order; every rejection leaves `legs`, `positions` and `cost_basis_snapshots` unchanged.

  | field                | code                          | message                                                                                                           |
  | -------------------- | ----------------------------- | ----------------------------------------------------------------------------------------------------------------- |
  | `positionId`         | `invalid_format`              | Zod's message for a non-UUID id                                                                                   |
  | `settlement`         | `invalid_union`               | Zod's message for an unknown settlement; a missing price on its member is `invalid_type`                          |
  | `__root__`           | `not_found`                   | `Position not found`                                                                                              |
  | `__phase__`          | `invalid_phase`               | `Position is not in PMCC_OPEN phase` (a wheel, or a PMCC already `PMCC_CLOSED`)                                   |
  | `__root__`           | `no_active_leg`               | `Position has no active leg`                                                                                      |
  | `__root__`           | `no_open_short_call`          | `This PMCC has no open short call to assign.`                                                                     |
  | `assignmentDate`     | `assignment_before_open`      | `Assignment date cannot be before the short call was sold (YYYY-MM-DD)`                                           |
  | `assignmentDate`     | `cannot_be_future`            | `Assignment date cannot be in the future`                                                                         |
  | `assignmentDate`     | `assignment_after_expiration` | `Assignment date cannot be after the expiration (YYYY-MM-DD)`                                                     |
  | `assignmentDate`     | `before_last_trade`           | `Assignment date cannot be before the last recorded trade (YYYY-MM-DD)` (exercise only)                           |
  | `settlementDate`     | `before_assignment`           | `Settlement date cannot be before the assignment date`                                                            |
  | `settlementDate`     | `cannot_be_future`            | `Settlement date cannot be in the future`                                                                         |
  | `settlementDate`     | `before_last_trade`           | `Settlement date cannot be before the last recorded trade (YYYY-MM-DD)`                                           |
  | `salePricePerShare`  | `must_be_positive`            | `LEAPS sale price must be greater than zero`                                                                      |
  | `sharePricePerShare` | `must_be_positive`            | `Share purchase price must be greater than zero`                                                                  |
  | `leapsFees`          | `must_be_non_negative`        | `Fees cannot be negative.`                                                                                        |
  | `shareFees`          | `must_be_non_negative`        | `Fees cannot be negative.`                                                                                        |
  | `settlement`         | `leaps_cannot_cover`          | `N LEAPS contract(s) cannot deliver M shares — sell and cover, or cover from the market` (exercise only)          |
  | `settlement`         | `exercise_leaves_leaps_open`  | `Exercising S of N LEAPS contracts would leave K open — sell and cover, or cover from the market` (exercise only) |
  | `__root__`           | `internal_error`              | `An unexpected error occurred` (storage failure — the transaction rolls back)                                     |

  The field rules are the ordered pure list `pmccAssignmentIssues` in `src/main/core/pmcc-rules.ts`, which the renderer's `assignPmccShortSchema(ctx)` also runs. Each date field reports only its first broken rule (`firstBroken`), and the future rule leads the expiration rule. Each amount rule runs only for the settlements that read that field. The renderer maps `internal_error` to `Could not record the assignment. Your entries are preserved. Try again.`

- **Logging:** DEBUG `pmcc_assignment_payload { positionId, payload, today }`, `pmcc_assignment_settled { positionId, basisTotal, figures }`, `pmcc_assignment_legs_inserted`, `pmcc_assignment_position_closed` (closing settlements), `pmcc_assignment_snapshot_appended`; INFO `pmcc_assignment_recorded { positionId, ticker, settlement, assignmentDate, closingDate, realizedPnl | coverPerShare }`; INFO `pmcc_assignment_rejected { positionId, field, code }` on a `ValidationError`; plus `appendPmccSnapshot`'s own `pmcc_basis_recalculated`.
- **Registration:** `registerParsedPositionHandler('positions:assign-pmcc-short', 'positions_assign_pmcc_short_unhandled_error', AssignPmccShortPayloadSchema, assignPmccShortPosition)`: one service call, the service is registered directly and the helper passes `{ today: easternToday() }` as its fourth argument (us-128).
- **Renderer:** `window.api.assignPmccShort` → `assignPmccShort` in `src/renderer/src/api/positions.ts` (`throwMappedIpcErrors`) → `useAssignPmccShort`, which invalidates the position queries and the alert queue (the assigned short no longer carries US-106's assignment-risk alert). `RecordPmccAssignmentSheet` opens from `Record Assignment →` (`record-pmcc-assignment-btn`) and hosts the form, the Result card and the success view.
- **Source:** `src/main/ipc/positions.ts`, `src/main/services/assign-pmcc-short-position.ts`, `src/main/services/pmcc-assignment-legs.ts`, `src/main/services/pmcc-roll-record.ts` (`loadPmccRollContext`, `logPmccRollRejection`), `src/main/services/leg-rows.ts` (`insertLegRow`), `src/main/services/pmcc-ledger.ts` (`appendPmccSnapshot`), engines `src/main/core/lifecycle.ts` (`assignPmccShort`), `src/main/core/pmcc-rules.ts` (`pmccAssignmentIssues`, `PMCC_ASSIGNMENT_READS`, `pmccClosingDate`, `NO_OPEN_SHORT_TO_ASSIGN`) and `src/main/core/costbasis.ts` (`settlePmccAssignment`), `src/preload/index.ts`, `src/preload/index.d.ts`, `src/main/ipc/positions-assign-pmcc-short.test.ts`, `e2e/pmcc-assignment.spec.ts`
- **Driven by:** [us-111 — Record a PMCC short call assignment](../features/us-111-pmcc-short-call-assignment.md); builds on [us-103 — PMCC cost basis](../features/us-103-pmcc-cost-basis.md), [us-119 — Retire the PMCC short call](../features/us-119-retire-pmcc-short-call.md), [us-120 — Close a PMCC by selling the LEAPS](../features/us-120-close-pmcc-position.md) and the [PMCC validation ADR](../architecture/02-adrs/pmcc-validation-pure-engine-mirrored-by-form-schema.md)

### `market-data:stock-quotes`

- **Purpose:** REST-style snapshot of current price, bid/ask, and `prevClose` for a list of tickers. Used by `useStockQuotes` as the TanStack Query `queryFn` to seed the cache before stream ticks arrive.
- **Request:**
  ```typescript
  // Zod: GetStockQuotesPayloadSchema
  {
    tickers: string[]   // each min(1) max(10) chars; up to 50 tickers; empty array is valid
  }
  ```
- **Response (success):**

  ```typescript
  {
    ok: true,
    quotes: Record<string, IpcStockQuote>
  }

  type IpcStockQuote = {
    price: string              // 2dp
    bid: string                // 2dp
    ask: string                // 2dp
    prevClose: string | null   // 2dp; populated on REST seed; null on stream tick
    volume: number
    timestamp: string          // ISO-8601
  }
  ```

- **Error codes:**

  | field      | code             | message                  |
  | ---------- | ---------------- | ------------------------ |
  | `__root__` | `auth_failed`    | provider auth rejected   |
  | `__root__` | `network_error`  | upstream network failure |
  | `__root__` | `rate_limited`   | provider rate limit hit  |
  | `__root__` | `internal_error` | uncaught error           |
  | (zod path) | (zod code)       | zod issue message        |

- **Note:** the renderer adapter throws `apiError(502, { detail: result.errors })` on `ok: false` so TanStack Query sets `isError`. `change` / `changePercent` are intentionally NOT included in `IpcStockQuote` — the renderer derives them from `(price, prevClose)`.
- **Routing history:** us-39 moved this channel from the original Alpaca provider to `MassiveMarketDataProvider`; us-99 moved it back to Alpaca (`AlpacaMarketDataProvider`, one batched `GET /v2/stocks/snapshots?feed=iex` per call). The handler file is unchanged (`src/main/ipc/market-data.ts`). Missing Alpaca credentials surface as `auth_failed` / `Alpaca credentials not configured` without any request being made; tickers Alpaca does not know (or returns without a `latestTrade`) are simply absent from `quotes`.
- **Source:** `src/main/ipc/market-data.ts`, `src/main/schemas.ts`
- **Driven by:** [us-32 — Live Position Prices](../features/us-32-live-position-prices.md), [us-39 — Massive Market Data Provider](../features/us-39-massive-market-data-provider.md), [us-99 — Alpaca as the sole market-data provider](../features/us-99-alpaca-market-data-provider.md)

### `market-data:stock-close`

- **Purpose:** return the underlying's close on one past session — the short call's expiration day — for the PMCC expiration sheet's assignment advisory (us-119). Read-only and advisory: it is not part of either retirement write path, and the sheet's `Confirm Expiration` is never disabled by it. A past day's close is a market fact, so it is served by `MarketDataProvider`; the live quote (`market-data:stock-quotes`) would be the wrong price on any day after the expiration.
- **Request:**
  ```typescript
  // Zod: GetStockClosePayloadSchema
  {
    ticker: string // 1..MAX_TICKER_LENGTH (10) characters, as the stock-quotes payload
    date: string // YYYY-MM-DD (IsoDateSchema) — the short call's expiration
  }
  ```
- **Response (success):**
  ```typescript
  {
    ok: true,
    close: string | null // 4 dp, e.g. '114.3000'; null when there is no bar, the provider is not configured, or the provider call failed
  }
  ```
- **Error codes:**

  | field      | code             | message                             |
  | ---------- | ---------------- | ----------------------------------- |
  | `ticker`   | `too_small`      | Zod's message (empty ticker)        |
  | `ticker`   | `too_big`        | Zod's message (over 10 chars)       |
  | `date`     | `invalid_format` | `Must be a valid date (YYYY-MM-DD)` |
  | `__root__` | `internal_error` | `An unexpected error occurred`      |

  Provider failures are **not** envelope errors: `fetchStockClose` catches and logs them (WARN `market_data_stock_close_failed` with ticker and date) and returns `{ close: null }`.

- **Notes:** `fetchStockClose(provider, ticker, date)` in `src/main/services/market-data.ts` calls the existing `getStockDailyBars({ symbol: ticker, start: date, end: date })` (the port is not widened) and returns the bar whose `date` equals `date`. The renderer (`useStockClose(ticker, date, { enabled })`) treats any `ok: false` as `close: null`. With a close **at or above** the strike the sheet shows a warning (`… at or above the $112.00 strike — this call may have been assigned …`); below it, a muted confirm-with-your-broker line; with no close, `Confirm with your broker that this call was not assigned`. Under e2e the fake provider serves the bar from `WHEELBASE_FAKE_IV_SERIES` / `_test:iv-series-set` (see [Dev-only handlers](#dev-only-scheduler-handlers-us-35)).
- **Registration:** `ipcMain.handle('market-data:stock-close', …)` in `registerMarketDataHandlers`, wrapped in `handleIpcCall('market_data_stock_close_unhandled_error', …)`; one service call, `fetchStockClose(getProvider(), ticker, date)`. Preload `window.api.marketData.stockClose`; renderer adapter `getStockClose` in `src/renderer/src/api/market-data.ts`.
- **Source:** `src/main/ipc/market-data.ts`, `src/main/services/market-data.ts` (`fetchStockClose`), `src/main/integrations/market-data-provider.ts` (`getStockDailyBars`), `src/main/schemas.ts` (`GetStockClosePayloadSchema`, `StockCloseResult`), `src/preload/index.ts`, `src/preload/index.d.ts`, `src/renderer/src/hooks/useStockClose.ts`
- **Driven by:** [us-119 — Retire the PMCC short call](../features/us-119-retire-pmcc-short-call.md)

### `market-data:set-stock-quote-tickers`

- **Purpose:** tell the main process which tickers to subscribe to over the WebSocket stream. The renderer calls this whenever its active-ticker list changes; the handler tears down the previous Observable subscription, connects the provider on first non-empty call, subscribes to `provider.stream('stockQuotes', tickers)`, and pushes per-tick `market-data:stock-quote` events via `webContents.send`.
- **Request:**
  ```typescript
  // Zod: SetStockQuoteTickersPayloadSchema (alias of GetStockQuotesPayloadSchema)
  {
    tickers: string[]
  }
  ```
- **Response (success):**
  ```typescript
  {
    ok: true,
    subscribedTickers: string[]
  }
  ```
- **Error codes:**

  | field      | code                    | message                             |
  | ---------- | ----------------------- | ----------------------------------- |
  | `__root__` | `auth_failed`           | provider auth rejected              |
  | `__root__` | `network_error`         | upstream network failure            |
  | `__root__` | `rate_limited`          | provider rate limit hit             |
  | `__root__` | `streaming_unsupported` | provider does not support streaming |
  | `__root__` | `internal_error`        | uncaught error                      |
  | (zod path) | (zod code)              | zod issue message                   |

- **Lifecycle:** a `StreamState` (`{ connected, activeSub, tickers }`, created by `newStreamState()` in `registerMarketDataHandlers`) ensures `provider.connect()` runs once per app session — or once per credential change: `registerMarketDataHandlers` returns `{ restartStockQuoteStream }`, and `onBrokerProviderChanged` (`src/main/index.ts`) calls it after a credential save/remove/switch to disconnect, clear `connected`, and replay the remembered `tickers` against the new keys (us-99). `app.on('before-quit')` disconnects via `marketDataFactory.disconnect()`. An empty array tears down the subscription, unsubscribes every symbol on the socket, and returns `subscribedTickers: []` without reconnecting. A `connect()` failure (auth, entitlement, network) is logged and the app continues REST-only — the `streaming_unsupported` row above is the Alpaca 409 "insufficient subscription" case.
- **Source:** `src/main/ipc/market-data.ts`, `src/main/services/market-data.ts`
- **Driven by:** [us-32 — Live Position Prices](../features/us-32-live-position-prices.md), [us-99 — Alpaca as the sole market-data provider](../features/us-99-alpaca-market-data-provider.md)

### `market-data:market-status`

- **[US-116] Canonical.** The exchange session is a fact about the market, not about the trader's account, so it is served here rather than on a `broker:` channel. `broker:market-status` is **removed**. Registered in `src/main/ipc/market-data.ts`, served by `AlpacaMarketDataProvider.getMarketStatus()` from `{tradingBase}/v2/clock`.
- **Purpose:** return current session (`regular`/`pre`/`post`/`closed`) plus `nextOpen`/`nextClose` timestamps. Polled by `useMarketStatus()` every 60 s to drive the `MarketStatusPill`. Reached from the renderer as `window.api.marketData.marketStatus()`, keyed `marketDataQueryKeys.marketStatus = ['market', 'status']`.
- **Request:** none.
- **Response (success):**
  ```typescript
  {
    ok: true,
    status: {
      isOpen: boolean
      nextOpen: string    // ISO-8601
      nextClose: string   // ISO-8601
      session: 'regular' | 'pre' | 'post' | 'closed'
    }
  }
  ```
- **Error codes:**

  | field      | code             | message                  |
  | ---------- | ---------------- | ------------------------ |
  | `__root__` | `auth_failed`    | provider auth rejected   |
  | `__root__` | `network_error`  | upstream network failure |
  | `__root__` | `rate_limited`   | provider rate limit hit  |
  | `__root__` | `internal_error` | uncaught error           |

- **Notes:** no payload, so no Zod schema — one `handleIpcCall` around a single `getProvider().getMarketStatus()`, thin per the IPC rule.
- **Source:** `src/main/ipc/market-data.ts`, `src/main/integrations/alpaca-market-data.ts`
- **Driven by:** [us-32 — Live Position Prices](../features/us-32-live-position-prices.md), [us-116 — Market facts from the market-data provider](../features/us-116-market-facts-from-market-data-provider.md)

### `market-data:option-snapshots` (superseded)

- **Superseded by us-39.** This channel (plural bulk OCC symbol lookup) was introduced by us-33 and is replaced by two purpose-fit channels: `market-data:option-snapshot` (singular, single-contract lookup) and `market-data:option-chain` (filtered + paginated chain). Callers that used the old bulk endpoint must migrate to one of those two channels.
- **Purpose (historical):** REST-style snapshot of the full option chain shape (bid/ask/mid, last trade, open interest, volume, Greeks) for a list of OCC option symbols. Polled every 60 s via `useOptionSnapshots(legs, { session })` to drive the `Opt Mid` / `P&L` list columns and the position-detail Open Leg stats. Symbols built renderer-side via `buildOccSymbol()` in `src/main/core/option-symbol.ts`.
- **Breaking change (us-39):** `greeks` is now **optional** on `IpcOptionSnapshot`. When the provider does not include Greeks (Massive then; Alpaca now sends `greeks: {}` on deep-OTM strikes, which the mapper treats as absent), `greeks` is `undefined` rather than zero-filled — renderer code reading `snapshot.greeks.delta` must be updated to `snapshot.greeks?.delta` to avoid runtime errors.
- **Source (historical):** `src/main/ipc/market-data.ts`, `src/main/services/market-data.ts`, `src/main/schemas.ts`
- **Driven by:** [us-33 — Option Mid + Unrealized P&L](../features/us-33-option-mid-pnl.md)

### `market-data:option-snapshot`

- **Purpose:** single-contract lookup returning the full snapshot (bid/ask/mid, last trade, open interest, volume, optional Greeks) for one OCC option symbol. Replaces the bulk `market-data:option-snapshots` channel for single-leg pricing. Routes to the market-data provider (`AlpacaMarketDataProvider` since us-99: `GET /v1beta1/options/snapshots?symbols={contract}&feed=indicative`; `openInterest` is always `null` on this path).
- **Request:**
  ```typescript
  // Zod validated
  {
    underlying: string // e.g. 'AAPL'
    contract: string // OCC format, regex-validated, e.g. 'AAPL260516P00180000'
  }
  ```
- **Response (success):**

  ```typescript
  {
    ok: true,
    snapshot: IpcOptionSnapshot | null   // null when the provider has no data for the contract
  }

  type IpcOptionSnapshot = {
    bid: string                // 4 dp TEXT
    ask: string                // 4 dp TEXT
    mid: string                // 4 dp TEXT; (bid + ask) / 2
    lastTrade: string          // 4 dp TEXT
    openInterest: number | null
    volume: number | null
    greeks?: {                 // optional — absent when the provider returns no/partial Greeks
      delta: string            // 4 dp TEXT
      gamma: string            // 4 dp TEXT
      theta: string            // 4 dp TEXT
      vega: string             // 4 dp TEXT
      iv: string               // 4 dp TEXT
    }
    timestamp: string          // ISO-8601
  }
  ```

- **Error codes:**

  | field      | code             | message                                              |
  | ---------- | ---------------- | ---------------------------------------------------- |
  | `__root__` | `auth_failed`    | provider auth rejected (missing/invalid Alpaca keys) |
  | `__root__` | `network_error`  | upstream network failure                             |
  | `__root__` | `rate_limited`   | provider rate limit hit                              |
  | `__root__` | `internal_error` | uncaught error                                       |
  | (zod path) | (zod code)       | zod issue message                                    |

- **Notes:** `null` snapshot is a normal non-error response — the renderer renders `—` for absent symbols. `greeks` is optional: when the provider omits Greeks for a contract (Alpaca sends an empty `greeks: {}` on deep-OTM strikes and the mapper requires all four of delta/gamma/theta/vega), the field is absent rather than zero-filled. Renderer code must use `snapshot.greeks?.delta` rather than `snapshot.greeks.delta`.
- **Source:** `src/main/ipc/market-data.ts`
- **Driven by:** [us-39 — Massive Market Data Provider](../features/us-39-massive-market-data-provider.md), [us-33 — Option Mid + Unrealized P&L](../features/us-33-option-mid-pnl.md), [us-99 — Alpaca as the sole market-data provider](../features/us-99-alpaca-market-data-provider.md)

### `market-data:option-chain`

- **Purpose:** filtered and paginated option chain lookup — returns all option snapshots for an underlying that match the supplied filter criteria. Intended for the option screener and chain explorer UI. Routes to the market-data provider (`AlpacaMarketDataProvider` since us-99: `GET /v1beta1/options/snapshots/{underlying}?feed=indicative…`, joined with open interest from the trading API's `/v2/options/contracts`; a contracts failure degrades `openInterest` to `null` rather than failing the call).
- **Request:**
  ```typescript
  // Zod validated
  {
    underlying: string          // ticker, e.g. 'AAPL'
    expirationFrom?: string     // ISO date filter (inclusive lower bound)
    expirationTo?: string       // ISO date filter (inclusive upper bound)
    type?: 'call' | 'put'       // filter by option type
    strikeFrom?: number         // filter by strike (inclusive lower bound)
    strikeTo?: number           // filter by strike (inclusive upper bound)
    limit?: number              // max results per page
    cursor?: string             // pagination cursor from a prior response
  }
  ```
- **Response (success):**
  ```typescript
  {
    ok: true,
    snapshots: IpcOptionSnapshot[]   // array of matching snapshots; IpcOptionSnapshot shape same as market-data:option-snapshot
    nextCursor: string | null        // null in the current implementation (real pagination deferred)
  }
  ```
- **Error codes:**

  | field      | code             | message                  |
  | ---------- | ---------------- | ------------------------ |
  | `__root__` | `auth_failed`    | provider auth rejected   |
  | `__root__` | `network_error`  | upstream network failure |
  | `__root__` | `rate_limited`   | provider rate limit hit  |
  | `__root__` | `internal_error` | uncaught error           |
  | (zod path) | (zod code)       | zod issue message        |

- **Notes:** `nextCursor` is always `null` in the current implementation — real cursor-based pagination is deferred to a follow-up story when the option screener (Epic 3) requires it. All filter fields are optional; omitting all filters returns the full chain for the underlying.
- **Source:** `src/main/ipc/market-data.ts`
- **Driven by:** [us-39 — Massive Market Data Provider](../features/us-39-massive-market-data-provider.md)

### `broker:account`

- **Purpose:** fetch the current broker account details (buying power, portfolio value, cash balance, account number). Routes to `AlpacaBrokerProvider` via `src/main/ipc/broker.ts`. Part of the us-39 broker/market-data namespace split.
- **Request:** none.
- **Response (success):**
  ```typescript
  {
    ok: true,
    accountInfo: {
      // AlpacaBrokerProvider shape; exact fields mirror Alpaca GET /v2/account
      accountNumber: string
      buyingPower: string      // 4 dp TEXT
      portfolioValue: string   // 4 dp TEXT
      cash: string             // 4 dp TEXT
    }
  }
  ```
- **Error codes:**

  | field      | code             | message                                |
  | ---------- | ---------------- | -------------------------------------- |
  | `__root__` | `auth_failed`    | Alpaca credentials missing or rejected |
  | `__root__` | `network_error`  | upstream network failure               |
  | `__root__` | `internal_error` | uncaught error                         |

- **Source:** `src/main/ipc/broker.ts`, `src/main/integrations/alpaca-broker.ts`
- **Driven by:** [us-39 — Massive Market Data Provider](../features/us-39-massive-market-data-provider.md)

### `broker:market-status` (removed)

- **[US-116] Removed.** The channel, its preload binding (`broker.marketStatus`), its result type
  (`IpcGetBrokerMarketStatusResult`) and the renderer's `api/broker.ts` `getMarketStatus` are all
  deleted. `BrokerProvider` is now exactly `getAccountInfo` + `getActivities`.
- **Replaced by:** [`market-data:market-status`](#market-datamarket-status), which returns the
  identical `{ ok: true, status }` payload from `AlpacaMarketDataProvider`. Only the channel, the
  service behind it and the preload path changed.
- **Why:** it gated a market fact on an optional broker relationship. With it on the broker
  namespace the market-status pill never resolved on a journal-only install.
- **Driven by:** [us-116 — Market facts from the market-data provider](../features/us-116-market-facts-from-market-data-provider.md)

### `broker:activities`

- **Purpose:** fetch recent broker account activities (fills, dividends, transfers) from Alpaca. Routes to `AlpacaBrokerProvider` via `src/main/ipc/broker.ts`. Part of the us-39 broker/market-data namespace split.
- **Request:**
  ```typescript
  // filter object; all fields optional
  {
    activityType?: string    // Alpaca activity type filter (e.g. 'FILL')
    after?: string           // ISO-8601 cursor
    until?: string           // ISO-8601 cursor
    pageSize?: number
  }
  ```
- **Response (success):**
  ```typescript
  {
    ok: true,
    activities: Array<{
      // shape mirrors Alpaca GET /v2/account/activities response items
      id: string
      activityType: string
      date: string           // ISO date
      [additionalFields: string]: unknown
    }>
  }
  ```
- **Error codes:**

  | field      | code             | message                                |
  | ---------- | ---------------- | -------------------------------------- |
  | `__root__` | `auth_failed`    | Alpaca credentials missing or rejected |
  | `__root__` | `network_error`  | upstream network failure               |
  | `__root__` | `internal_error` | uncaught error                         |

- **Source:** `src/main/ipc/broker.ts`, `src/main/integrations/alpaca-broker.ts`
- **Driven by:** [us-39 — Massive Market Data Provider](../features/us-39-massive-market-data-provider.md)

### `assignments:list-pending`

- **Purpose:** hydrate the `AssignmentNotificationBanner` stack on the positions list with every `pending_assignments` row in `status='pending'`, joined to the parent position + leg for the display fields (ticker, strike, expiration, contract type, qty). Polled by `usePendingAssignments` via TanStack Query with a 30s `refetchInterval`.
- **Request:** none (no payload).
- **Response (success):**
  ```typescript
  {
    ok: true,
    assignments: Array<{
      id: number                          // pending_assignments.id (AUTOINCREMENT integer)
      ticker: string                      // parsed from the OPASN OCC symbol
      strike: string                      // 2 dp TEXT
      expiration: string                  // ISO date
      contractType: 'put' | 'call'        // OPASN symbol parse — always 'put' in current flow
      qty: number                         // contracts assigned
      transactionTime: string             // ISO-8601 (from Alpaca activity)
      positionId: string                  // UUID — corrected from the plan's `number` per Area E1
    }>
  }
  ```
- **Error codes:**

  | field      | code             | message                        |
  | ---------- | ---------------- | ------------------------------ |
  | `__root__` | `internal_error` | `An unexpected error occurred` |

- **Notes:** the `id` is an `INTEGER PRIMARY KEY AUTOINCREMENT` from `pending_assignments` — the only IPC channel in the app that surfaces a non-UUID integer identifier on the renderer. The renderer's banner threads this id back through `assignments:confirm` / `assignments:dismiss`. A "pending" row IS the notification — there is no separate notifications table; persistence across app restarts falls out of the table itself.
- **Source:** `src/main/ipc/assignments.ts`, `src/main/services/pending-assignments.ts`
- **Driven by:** [us-35 — Assignment Detection & Auto-Transition](../features/us-35-assignment-detection.md)

### `assignments:confirm`

- **Purpose:** record trader confirmation of a detected assignment. Validates the pending row exists and is in `status='pending'`, then atomically (via outer `db.transaction()` composing with `assignCspPosition`'s inner transaction) calls `assignCspPosition` to transition the position from `CSP_OPEN → HOLDING_SHARES` and updates the pending row to `status='confirmed'` with `confirmed_at = now()`. On success the renderer invalidates `['positions', 'list']`, `['positions', positionId]`, and `['assignments', 'pending']` query keys.
- **Request:**
  ```typescript
  // Zod schema: ConfirmAssignmentPayloadSchema
  {
    pendingAssignmentId: number // positive integer — required
  }
  ```
- **Response (success):**
  ```typescript
  {
    ok: true,
    position: {
      id: string
      phase: 'HOLDING_SHARES'
      assignedAt: string // ISO date — = the assignment date passed to assignCspPosition
    }
  }
  ```
- **Response (failure — documented envelope deviation):**
  ```typescript
  {
    ok: false,
    code: 'NOT_FOUND' | 'NOT_PENDING' | 'TRANSITION_REJECTED',
    errors: [{ field: '__root__', code, message }]
  }
  ```
- **Error codes:**

  | field      | code                  | message                                                         |
  | ---------- | --------------------- | --------------------------------------------------------------- |
  | `__root__` | `NOT_FOUND`           | `Pending assignment not found`                                  |
  | `__root__` | `NOT_PENDING`         | `Pending assignment is no longer pending`                       |
  | `__root__` | `TRANSITION_REJECTED` | (rejection message from the lifecycle engine bubbled up)        |
  | `__root__` | `internal_error`      | `An unexpected error occurred` (uncaught — via `handleIpcCall`) |

- **Notes:** this handler is **not** registered via `registerParsedPositionHandler` — it does its own Zod parse + try/catch because the failure envelope carries the top-level `code` field (see Overview's deviation note). The error codes `NOT_FOUND` / `NOT_PENDING` / `TRANSITION_REJECTED` are UPPER_SNAKE_CASE rather than the catalogue's lowercase convention because they originate from `PendingAssignmentError.code` rather than the field-error builders. `TRANSITION_REJECTED` covers e.g. a position that was independently transitioned out of `CSP_OPEN` between the OPASN poll and the trader's confirmation — the lifecycle engine's standard phase-guard rejection is mapped to this code.
- **Source:** `src/main/ipc/assignments.ts`, `src/main/services/pending-assignments.ts` (`confirmPending`), `src/main/services/assign-csp-position.ts`
- **Driven by:** [us-35 — Assignment Detection & Auto-Transition](../features/us-35-assignment-detection.md)

### `assignments:dismiss`

- **Purpose:** dismiss a detected assignment without transitioning the position (e.g. trader is confident it's a false positive, or has already recorded the assignment manually). Validates the pending row exists and is in `status='pending'`, then updates the row to `status='dismissed'` with `dismissed_at = now()`. Dismissed rows are excluded from the next poll's OPASN match results because `INSERT OR IGNORE` on the compound `UNIQUE(activity_id, position_id)` silently drops the duplicate.
- **Request:**
  ```typescript
  // Zod schema: DismissAssignmentPayloadSchema
  {
    pendingAssignmentId: number // positive integer — required
  }
  ```
- **Response (success):**
  ```typescript
  {
    ok: true,
    dismissedAt: string // ISO-8601 — computed in the handler, not read back from the DB row
  }
  ```
- **Response (failure — documented envelope deviation):**
  ```typescript
  {
    ok: false,
    code: 'NOT_FOUND' | 'NOT_PENDING',
    errors: [{ field: '__root__', code, message }]
  }
  ```
- **Error codes:**

  | field      | code             | message                                                         |
  | ---------- | ---------------- | --------------------------------------------------------------- |
  | `__root__` | `NOT_FOUND`      | `Pending assignment not found`                                  |
  | `__root__` | `NOT_PENDING`    | `Pending assignment is no longer pending`                       |
  | `__root__` | `internal_error` | `An unexpected error occurred` (uncaught — via `handleIpcCall`) |

- **Notes:** post-Area-B1 code review, `dismissPending` rejects confirmed rows with `NOT_PENDING` rather than silently no-op'ing — only already-dismissed rows are idempotent. Same envelope-deviation pattern as `assignments:confirm` (see Overview).
- **Source:** `src/main/ipc/assignments.ts`, `src/main/services/pending-assignments.ts` (`dismissPending`)
- **Driven by:** [us-35 — Assignment Detection & Auto-Transition](../features/us-35-assignment-detection.md)

### `assignments:run-detection-now`

- **Purpose:** manually trigger an out-of-band run of the `detect-assignments` poll job — the same job the scheduler runs on its cadence. Useful for a "Refresh now" affordance in Settings or for ad-hoc debugging. Calls `scheduler.runNow(DETECT_ASSIGNMENTS_JOB_NAME)` and waits for the handler to settle.
- **Request:** none (no payload).
- **Response (success):**
  ```typescript
  {
    ok: true
    // Tech debt (Area E2): the contract aspires to return { detected, skipped, durationMs } but
    // scheduler.runNow does not currently surface the handler's return value. The handler returns
    // an empty object; the preload's d.ts type is documented but not satisfied at runtime.
  }
  ```
- **Error codes:**

  | field      | code             | message                        |
  | ---------- | ---------------- | ------------------------------ |
  | `__root__` | `internal_error` | `An unexpected error occurred` |

- **Notes:** the standard `{ ok, errors }` envelope (no `code` deviation). Implementation tech debt: `scheduler.runNow` returns `Promise<void>` rather than the detection summary, so the IPC response currently has no `detected` / `skipped` / `durationMs` fields despite the preload's d.ts advertising them. Code-review Area E2 recommends piping handler return values through `PollingScheduler.runNow`; until that lands, treat the response as `{ ok: true }` only.
- **Source:** `src/main/ipc/assignments.ts`, `src/main/services/scheduler-instance.ts`, `src/main/services/detect-assignments.ts`
- **Driven by:** [us-35 — Assignment Detection & Auto-Transition](../features/us-35-assignment-detection.md)

### `alerts:list`

- **Purpose:** hydrate the dashboard's "Management Queue" (rendered above the positions grid) with every open alert enriched for display. Returns a prioritised, sorted list of `ManagementQueueItem` view-models — each carrying the alert's `ticker`, current position `phase`, `ruleCode` (us-107), urgency tier, trigger `summary`, and `quickAction` — so the renderer can render an at-a-glance triage list with a "Review position" action. Polled by `useManagementQueue` via TanStack Query with a 30s `refetchInterval` (matching the US-50 backend re-evaluation cadence). **(us-18)** `PositionsListPage` subscribes to the same query (TanStack dedupes the second subscriber) and mirrors each wheel position's rows onto its card as an action strip, mapping each row to a lane by `ruleCode` — never by parsing the summary.
- **Request:** none (no payload — invoked as `window.api.alerts.list()` → `ipcRenderer.invoke('alerts:list')`).
- **Response (success):**

  ```typescript
  {
    ok: true,
    items: ManagementQueueItem[]   // [] when no open alerts; (us-123) only alerts of ACTIVE positions
  }

  interface ManagementQueueItem {
    alertId: string                // stable React key; one row per open alert
    positionId: string             // UUID — target of the "Review position" action
    ticker: string                 // joined from positions
    phase: WheelPhase              // joined from positions; drives the PhaseBadge
    ruleCode: RuleCode             // us-107 — a.rule_code, e.g. 'PMCC_LEAPS_ROLL_WINDOW' or (us-123) 'NO_SHORT_OPEN'; RULE_LEG[ruleCode] picks the PMCC badge's leg label
    urgency: 'high' | 'medium' | 'low'
    summary: string                // generated + stored by the US-50 engine; displayed verbatim
    quickAction: string
    triggeredAt: string            // ISO timestamp
  }
  ```

- **Error codes:**

  | field      | code             | message                        |
  | ---------- | ---------------- | ------------------------------ |
  | `__root__` | `internal_error` | `An unexpected error occurred` |

- **Sort order:** urgency rank `high → medium → low`, then `triggered_at ASC` within a tier (the alert that has needed attention longest surfaces first — start-of-day triage ordering). Sorting is done in SQL via `ORDER BY CASE urgency … END, triggered_at ASC`, leveraging the `idx_alerts_status_urgency` index for the `status='open'` filter.
- **Notes:** standard `{ ok, errors }` envelope (no `code` deviation). Read-only with no request payload, so no Zod schema is registered. The service `listManagementQueue(db)` (`src/main/services/alerts.ts`) INNER-JOINs open `alerts` to `positions` to attach `ticker` and `phase`, then maps snake→camel into the `ManagementQueueItem` view-model — deliberately excluding `AlertRecord` audit fields (`lastEvaluatedAt`, `resolvedAt`, `createdAt`, `updatedAt`, `status`) the queue does not use. The inner JOIN drops any alert whose position is missing (should not happen given the FK). The renderer adapter (`src/renderer/src/api/alerts.ts`) returns `[]` on a non-ok envelope so the queue degrades to its empty state rather than showing an error banner. US-51 adds no migration — the `alerts` table and evaluation engine shipped in US-50 (`migrations/009_create_alerts.sql`). Mirrors `assignments:list-pending` (no payload, polled read path) structurally. **us-107** added `ruleCode: RuleCode` (the core union from `src/main/core/alerts.ts`, imported as a type into `src/main/schemas.ts`), selected as `a.rule_code AS rule_code` and mapped in `mapQueueRow`. The change is additive — ordering is unchanged, the handler file is untouched, and the preload global `ManagementQueueItem` is an alias of the schema type (since us-106), so it needed no edit. The renderer reads it only to choose the PMCC badge label in `ManagementQueueRow` (`PMCC · LEAPS` for `PMCC_LEAPS_ROLL_WINDOW`, `PMCC · short call` otherwise). No migration — `alerts.rule_code` is TEXT.
- **Registration:** `registerAlertsHandlers({ db })` in `src/main/ipc/alerts.ts`, wired into `src/main/index.ts`; handler body is `handleIpcCall('alerts_list_error', () => ({ items: listManagementQueue(db) }))`. Exposed to the renderer as `window.api.alerts.list` (`src/preload/index.ts`, typed in `src/preload/index.d.ts`).
- **Source:** `src/main/ipc/alerts.ts`, `src/main/services/alerts.ts` (`listManagementQueue`, `mapQueueRow`), `src/main/schemas.ts` (`ManagementQueueItem`); renderer card mapping in `src/renderer/src/lib/card-actions.ts` (`actionsByPosition`, `rankWheelActions`)
- **Driven by:** [us-51 — Management Queue Dashboard](../features/us-51-management-queue-dashboard.md), [us-107 — PMCC LEAPS roll-window alert](../features/us-107-pmcc-leaps-roll-window-alert.md), [us-18 — Position cards](../features/us-18-position-cards.md) (`ruleCode`)

### `alerts:dismiss`

- **Purpose:** dismiss an open management-queue alert — transitions it to
  `status = 'dismissed'` with a `dismissed_at` timestamp, removing it from
  the open queue while retaining the row as an audit record. Makes
  `upsertOpenAlert` dismissal-aware so a still-true condition doesn't
  silently reopen it on the next evaluation tick; the row is retired to
  `resolved` once the evaluation job observes the condition as genuinely
  cleared. Backs the "Confirm dismiss" action in the renderer's
  `DismissConfirmPanel`.
- **Request:**

  ```typescript
  z.object({
    alertId: z.string().min(1)
  })
  ```

- **Response (success):**

  ```typescript
  {
    ok: true,
    alert: {
      id: string
      positionId: string
      ruleCode: string
      urgency: 'high' | 'medium' | 'low'
      summary: string
      quickAction: string
      status: 'dismissed'
      triggeredAt: string
      lastEvaluatedAt: string
      resolvedAt: string | null
      dismissedAt: string
      createdAt: string
      updatedAt: string
    }
  }
  ```

- **Error codes:**

  | field      | code             | message                             |
  | ---------- | ---------------- | ----------------------------------- |
  | `__root__` | `NOT_FOUND`      | `Alert {alertId} not found`         |
  | `__root__` | `NOT_OPEN`       | `Only open alerts can be dismissed` |
  | `__root__` | `internal_error` | `An unexpected error occurred`      |

- **Notes:** deviates from the canonical `{ ok, errors }` envelope the same
  way `assignments:confirm` / `assignments:dismiss` do — it adds a top-level
  `code` field (`NOT_FOUND` / `NOT_OPEN`) sourced from a dedicated
  `AlertError.code`, since `handleIpcCall` cannot express a top-level
  discriminator alongside the field-error array alone. `NOT_OPEN` covers
  dismissing an alert that is currently `resolved` **or** already
  `dismissed` — the AC does not distinguish between those two prior states
  in its rejection message. Added no new table — extends the existing
  `alerts` table via migration `011_add_alerts_dismissal.sql` (see
  [schema/tables](../schema/tables.md)).
- **Registration:** `registerAlertsHandlers({ db })` in
  `src/main/ipc/alerts.ts`; handler body Zod-parses `{ alertId }`, calls
  `dismissAlert(db, alertId, new Date().toISOString())`, and returns
  `{ alert }` via `handleIpcCall`. Exposed to the renderer as
  `window.api.alerts.dismiss` (`src/preload/index.ts`).
- **Source:** `src/main/ipc/alerts.ts`, `src/main/ipc/utils.ts` (`AlertError` envelope mapping), `src/main/services/alerts.ts` (`dismissAlert`, `AlertError`)
- **Driven by:** [us-59 — Dismiss an Alert](../features/us-59-dismiss-alert.md)

### `ivr:collect-now`

- **Purpose:** manually trigger an out-of-band run of the `ivr-collect` job — the same job the scheduler runs after market close (`afterClose` cadence, `offsetMinutes: 60`). Backs the "Refresh IVR now" secondary action in the Settings Market Data section. Calls `scheduler.runNow('ivr-collect')` and returns the collector's batch summary. **(us-121)** the job is now the IV30 backfill/catch-up over every collection target (open positions ∪ watchlist): each ticker fetches only the settled sessions it is missing. Target selection stays in the main-process collector — the channel accepts **no** renderer-supplied tickers or timing.
- **Request:** none (no payload).
- **Response (success):**
  ```typescript
  {
    ok: true,
    batch: {
      successCount: number                              // tickers that persisted ≥1 reading or gap this run
      errorCount: number                                // tickers whose bar fetch or engine run failed (isolated)
      skippedCount: number                              // tickers already up to date (nothing missing)
      skippedReason: 'market_data_unavailable' | null   // no Alpaca market-data credentials; counts all zero
    }
  }
  ```
- **Error codes:**

  | field      | code             | message                                                                                                                 |
  | ---------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------- |
  | `__root__` | `internal_error` | `IVR collection failed before producing a batch summary` (the job handler threw and the scheduler resolved `undefined`) |

  Per-ticker failures are counts, never envelope errors.

- **Notes:** unlike `assignments:run-detection-now` (whose `scheduler.runNow` discards the handler return value), this channel **does** return the collector summary. The handler validates the scheduler result with `CollectIvrNowBatchSchema` before returning, so a swallowed job-handler error surfaces as a proper `{ ok: false }` envelope via `handleIpcCall` rather than a fake `{ ok: true }`. The renderer adapter (`src/renderer/src/api/ivr.ts`) normalizes the envelope to a flat `CollectIvrNowResult` and throws the existing `ApiError` shape on `{ ok: false }`. `runNow('ivr-collect')` resets the cadence clock to now after the out-of-band run. `SettingsPage` shows `IV history refresh complete: N tickers updated, M errors.` on `null` and `IV rank needs Alpaca market-data credentials — add them above to start collecting.` on `'market_data_unavailable'`.
  - **(us-121) No closed-day guard.** `skippedReason: 'market_closed'` is removed. A run on a weekend or holiday finds no missing sessions and reports every ticker in `skippedCount` without a bar request, so neither the scheduled nor the explicit path is ever refused by the calendar, and the job no longer reads its trigger (the us-100 `'scheduled' | 'explicit'` split survives on the scheduler with no consumer). See [ivr-collector-idempotent-over-missing-sessions](../architecture/02-adrs/ivr-collector-idempotent-over-missing-sessions.md).
  - **(us-121) Auth failure.** When the run's calendar refresh or a ticker's turn reports `no_market_data` (Alpaca `auth_failed`), the run stops with all counts zero, logs one INFO `ivr_collection_skipped_no_market_data`, and marks every target `no_market_data` in the in-memory run state, so bench cards say "IV rank needs Alpaca market-data credentials". See [ivr-auth-failure-aborts-as-skip](../architecture/02-adrs/ivr-auth-failure-aborts-as-skip.md).
  - **(us-121) Side effects.** The run marks each ticker `pending` before its turn and settles it after (a bench refetch mid-run shows `…` for the ticker in flight), and fires [`ivr:snapshot-updated`](#ivrsnapshot-updated) **once** when the run ends (`{ ticker: null }`).
- **Source:** `src/main/ipc/ivr.ts`, `src/main/schemas.ts` (`CollectIvrNowBatchSchema`), `src/main/services/ivr-collector.ts` (`collectIvHistoryBatch`), `src/main/services/iv-history.ts` (`collectIvHistory`)
- **Driven by:** [us-44 — IVR snapshot store and scheduler](../features/us-44-ivr-snapshot-store-and-scheduler.md), [us-100 — IVR on demand and outside market hours](../features/us-100-ivr-on-demand-and-outside-market-hours.md), [us-121 — IV rank from our own IV history](../features/us-121-iv-rank-from-own-iv-history.md)
<!-- /generated -->

<!-- generated:from us-35,us-100,us-121,us-103,us-104,us-105,us-115,us-119,us-120,us-128 -->

## Dev-only scheduler handlers (us-35)

Registered by `src/main/ipc/test-scheduler.ts` and wired into the main process **only when `NODE_ENV === 'test'`** so they never appear on the production IPC surface. Backed by the same `scheduler` singleton from `src/main/services/scheduler-instance.ts` that registers the production `detect-assignments` job — there is no separate state. Used by `e2e/polling-scheduler.spec.ts` and `e2e/assignment-detection.spec.ts` to introspect and drive the scheduler from outside the process.

These channels do **not** follow the `{ ok, errors }` envelope — they return ad-hoc shapes shaped to their test consumers' needs. They are not part of the public IPC contract.

### `_test:scheduler-registry`

- **Purpose:** introspect the scheduler's current job registry (names, cadences, invocation counters per state).
- **Request:** none.
- **Response:**
  ```typescript
  JobRegistryEntry[]
  // type JobRegistryEntry = { name: string; cadence: CadencePolicy; invocations: number }
  ```
- **Source:** `src/main/ipc/test-scheduler.ts`, `src/main/services/polling-scheduler.ts` (`getRegistry()`).

### `_test:scheduler-run-now`

- **Purpose:** trigger an out-of-band run of a registered job by name. Mirror of the production `scheduler.runNow` API exposed for tests.
- **Request:** `jobName: string` (positional, not wrapped in an object).
- **Response:** `Promise<void>` — resolves when the handler settles.
- **Source:** `src/main/ipc/test-scheduler.ts`.

### `_test:scheduler-register`

- **Purpose:** register a synthetic test job at runtime (e.g. an interval job that throws to exercise the scheduler's error-swallow behaviour). Also seedable at process start via the `WHEELBASE_TEST_JOBS` env var consumed by `seedTestJobsFromEnv(scheduler)`.
- **Request:**
  ```typescript
  type TestJobFixture = {
    name: string
    cadence: CadencePolicy
    throws?: boolean // if true, the handler throws on every tick
  }
  ```
- **Response:**
  ```typescript
  { ok: true } | { ok: false; errorCode: SchedulerError['code'] | 'unknown' }
  // SchedulerError codes: 'already_registered' | 'job_not_found' | 'not_started'
  ```
- **Source:** `src/main/ipc/test-scheduler.ts`.

### `_test:scheduler-simulate-wake`

- **Purpose:** simulate a system-wake event for the scheduler. **No-op in the current implementation** — the setTimeout-chain scheduler cannot accumulate missed ticks (each tick only schedules the next tick), so wake simulation has no internal state to nudge. The handler exists so the e2e suite can prove the property by observing that no extra invocations occur after the call.
- **Request:** none.
- **Response:** `{ ok: true }`.
- **Source:** `src/main/ipc/test-scheduler.ts`.

### `_test:scheduler-run-scheduled` (us-100)

- **Purpose:** run a registered job **as the timer would** — `scheduler.runNow(jobName, { trigger: 'scheduled' })`. Added by us-100, when the `ivr-collect` handler branched on its run trigger. **(us-121)** that handler no longer reads the trigger, so both paths behave identically; the channel survives for specs that want the scheduled path (e.g. "A scheduled weekend run makes no bar requests", "Missed sessions are caught up by the next daily run").
- **Request:** `jobName: string` (positional, not wrapped in an object).
- **Response:** the handler's own return value (`unknown`) — unlike `_test:scheduler-run-now`, which discards it. The e2e helper `collectIvrScheduled` (`e2e/ivr-helpers.ts`) wraps it as an `IvrBatch`.
- **Source:** `src/main/ipc/test-scheduler.ts`.

### `_test:ivr-fetch-log` / `_test:ivr-set-outcomes` (removed by us-121)

The us-100 fake-Barchart channels are deleted along with `fake-ivr.ts` and `src/main/ipc/test-ivr.ts`. The negative "no request was made" is now asserted through `_test:daily-bar-requests` below.

### `_test:iv-*` channels (us-121)

Registered by `src/main/ipc/test-iv-history.ts` (`registerTestIvHistoryIpc(db)`), same `NODE_ENV === 'test'` guard and ad-hoc shapes. They program the fake market-data provider's IV series, read the persisted IV30 history back, and observe bar requests. See [fake-provider-synthesises-bars-from-iv-series](../architecture/02-adrs/fake-provider-synthesises-bars-from-iv-series.md).

| Channel                      | Request                                 | Response                                                                                  |
| ---------------------------- | --------------------------------------- | ----------------------------------------------------------------------------------------- |
| `_test:iv-series-set`        | `FakeIvSeriesFixture` (ticker → series) | `{ ok: true }` / `{ ok: false, error }` — replaces the fixture and resets the request log |
| `_test:iv30-history`         | —                                       | every `iv30_reading` row (snake_case), `ORDER BY underlying, session`                     |
| `_test:iv30-gaps`            | —                                       | every `iv30_gap` row                                                                      |
| `_test:daily-bar-requests`   | —                                       | `Array<{ kind: 'option' \| 'stock'; underlying; start; end: string \| null }>`            |
| `_test:iv-history-recompute` | `{ force?: boolean }` (optional)        | `{ recomputed, unrecomputable }`                                                          |
| `_test:iv30-corrupt`         | `{ ticker, session, iv30 }`             | `{ ok: true }` — overwrites `iv30` and sets `engine_version = 0`                          |
| `_test:table-exists`         | `name: string`                          | `boolean` from `sqlite_master`                                                            |
| `_test:ivr-set-now`          | `nowIso: string`                        | `{ ok, error? }` — unchanged; the fake clock now lives in `integrations/fake-clock.ts`    |

The boot-time equivalent of `_test:iv-series-set` is the `WHEELBASE_FAKE_IV_SERIES` env var (JSON); `WHEELBASE_FAKE_IVR` is retired.

- **Source:** `src/main/ipc/test-iv-history.ts`, `src/main/integrations/fake-market-data.ts`, `src/main/integrations/fake-clock.ts`, `src/preload/index.ts`, `e2e/ivr-helpers.ts`.

### `_test:clock-now` (us-128)

- **Purpose:** lets the renderer's app clock (`appNow()` in `src/renderer/src/lib/app-clock.ts`) read the main process's fake clock, so form defaults, DTE and the calendar use the same instant as the main process in an e2e run.
- **Registration:** `registerTestClockIpc(clock)` in `src/main/ipc/test-clock.ts`, called from `src/main/index.ts` **only when `createFakeClock()` returned a clock**, which happens only when the `WHEELBASE_FAKE_NOW` environment variable is set. This differs from the channels above, which are gated on `NODE_ENV === 'test'`. In production the variable is unset and the channel does not exist. DEBUG `test_clock_now_registered` is logged once at registration.
- **Transport:** synchronous. It is an `ipcMain.on` listener answered through `event.returnValue`, called with `ipcRenderer.sendSync('_test:clock-now')`. It is not an `ipcMain.handle` channel.
- **Request:** none (no payload).
- **Response:** a bare `string`: the fake clock's current instant as ISO 8601 UTC (`clock.now().toISOString()`). It is read on every call, so it follows a runtime move made through `_test:ivr-set-now`.
- **Envelope:** this is the one deliberate exception to "handlers return the `{ ok, errors }` envelope through `handleIpcCall`". `sendSync` needs a plain `returnValue`, and the fake clock always yields a valid instant, so there are no error codes.
- **Preload:** exposed as the optional member `window.api.testClockNow?: () => string` (`src/preload/index.d.ts`). `src/preload/index.ts` adds the member only when `process.env.WHEELBASE_FAKE_NOW !== undefined`, so a production build has no such member.
- **Source:** `src/main/ipc/test-clock.ts`, `src/main/index.ts`, `src/main/integrations/fake-clock.ts`, `src/preload/index.ts`, `src/preload/index.d.ts`.
- **Driven by:** [us-128 — One clock for today and DTE](../features/us-128-one-clock-for-today-and-dte.md)

### `_test:pmcc-record-leg-event` (us-103)

- **Purpose:** fixture writer for post-entry PMCC leg events (expiration, subsequent short, short roll, LEAPS roll) whose production write paths land in US-104/105/111/115/119 (US-104's short roll, US-105's LEAPS roll and US-115's subsequent short have since shipped as `positions:roll-pmcc-short`, `positions:roll-pmcc-leaps` and `positions:sell-pmcc-short`; the e2e Backgrounds still use this seam — US-115's spec seeds its LEAPS-only Background through `_test:pmcc-seed-position` instead). Inserts the given leg rows and calls the real snapshot writer `appendPmccSnapshot` inside **one** `db.transaction`, so e2e exercises the real writer, read path and drawer. Performs no lifecycle validation.
- **Registration:** `registerTestPmccLedgerIpc(db)` in `src/main/ipc/test-pmcc-ledger.ts`, called from the `NODE_ENV === 'test'` block in `src/main/index.ts` next to `registerTestIvHistoryIpc(db)`. Preload: `window.api.testPmccRecordLegEvent` (typed `(payload: TestPmccLegEventPayloadInput) => Promise<IpcResult<AppendPmccSnapshotResult>>`).
- **Request:** `TestPmccLegEventPayloadSchema` (dev-only section at the end of `src/main/schemas.ts`):
  ```typescript
  {
    positionId: string
    triggerEvent: PmccTriggerEvent
    eventDate: string // YYYY-MM-DD → snapshot_at = makeSnapshotAt(eventDate)
    legs: Array<{
      // empty allowed
      legRole: LegRole // any PMCC role, or ROLL_FROM / ROLL_TO
      action: LegAction
      strike: string // 4 dp
      expiration: string
      contracts: number // positive int
      premiumPerContract: string // 4 dp; '0.0000' for EXPIRE / ASSIGN
      fillDate: string
      fees?: string // default '0.0000'
      rollChainId?: string | null // default null
    }>
  }
  ```
  Rows are inserted with `randomUUID` ids, `instrument_type 'CALL'` and `fill_price = premiumPerContract` — (us-104) each payload leg is mapped by `toLegRecord(positionId, leg, now)` and written through the shared `insertLegRow` in `src/main/services/leg-rows.ts`, the same full-column insert the production roll uses.
- **Response:** **unlike the other `_test:` channels, this one uses the canonical envelope** — the handler is wrapped in `handleIpcCall('test_pmcc_record_leg_event_unhandled_error', …)`: `{ ok: true, ledger: PmccLedgerResult, snapshot: CostBasisSnapshotRecord }`, or `{ ok: false, errors }` with dotted Zod paths, or `__root__` / `internal_error` on a storage failure (the transaction rolls back; nothing is written). Outside `NODE_ENV=test` the channel is absent (Electron's "No handler registered").
- **Logging:** via `appendPmccSnapshot` — INFO `pmcc_basis_recalculated`; DEBUG `pmcc_ledger_contributions`, `pmcc_roll_chains`, `pmcc_snapshot_insert`.
- **Source:** `src/main/ipc/test-pmcc-ledger.ts`, `src/main/services/pmcc-ledger.ts`, `src/main/schemas.ts`, `src/preload/index.ts`, `src/preload/index.d.ts`, `e2e/pmcc-ledger-helpers.ts`, `e2e/pmcc-cost-basis.spec.ts`.
- **Driven by:** [us-103 — PMCC cost basis](../features/us-103-pmcc-cost-basis.md); reused by [us-104 — Roll a PMCC short call](../features/us-104-roll-pmcc-short-call.md) and [us-105 — Roll the PMCC LEAPS](../features/us-105-roll-pmcc-leaps.md) for their e2e Backgrounds
- **(us-119)** The short-call retirements now have production paths too — `positions:expire-pmcc-short` and `positions:close-pmcc-short` write the `SHORT_CALL_EXPIRED` / `SHORT_CALL_CLOSE` legs and the `PMCC_SHORT_EXPIRED` / `PMCC_SHORT_CLOSED` snapshots this seam used to fake. US-106's S6 e2e ("A PMCC with no open short call is not evaluated") no longer calls this channel; it buys the short back through the `Close Short Early →` sheet. US-119's own spec builds its Backgrounds from two cut-off variants of US-109's XYZ fixture (`VARIANTS.atCycle8Open`, `VARIANTS.atCycle5Open` in `e2e/pmcc-timeline-helpers.ts`). See [us-119 — Retire the PMCC short call](../features/us-119-retire-pmcc-short-call.md).
<!-- /generated -->

<!-- generated:from us-2,us-4,us-5,us-6,us-7,us-8,us-9,us-10,us-11,us-12,us-12-refactor,us-13,us-14,us-15,us-32,us-33,us-35,us-37,us-39,us-99,us-100,us-121,us-112 -->

## Push events

Push events are one-way `main → renderer` messages sent via `webContents.send`. They carry no response envelope; the renderer subscribes through `window.api.on*` (which returns an unsubscribe function wrapping `ipcRenderer.removeListener`).

### `market-data:stock-quote`

- **Channel:** `market-data:stock-quote`
- **Direction:** main → renderer
- **Payload:**
  ```typescript
  type IpcStockQuoteEvent = {
    ticker: string
    quote: IpcStockQuote // prevClose is always null on a tick
  }
  ```
- **Trigger:** emitted from inside the Observable subscription's `next` callback in the `market-data:set-stock-quote-tickers` handler, for every `StreamEvent<StockQuote>` received from the provider. The renderer's TanStack Query cache merges the tick into the existing entry via `setQueryData`, carrying `prevClose` forward from whatever the REST seed populated.
- **Source:** `src/main/ipc/market-data.ts`
- **Driven by:** [us-32 — Live Position Prices](../features/us-32-live-position-prices.md)

### `market-data:stream-error`

- **Channel:** `market-data:stream-error`
- **Direction:** main → renderer
- **Payload:**
  ```typescript
  type IpcStreamErrorEvent = {
    feed: 'stockQuotes' | 'optionQuotes' | 'optionTrades'
    code: string // mirrors provider StreamError.code
    message: string
    reconnectable: boolean
  }
  ```
- **Trigger:** emitted when the provider's stream Observable errors (WebSocket failure, auth loss, etc.). For US-32 the `feed` is always `'stockQuotes'`. The renderer treats receipt of this event as an immediate signal to render the `StaleDataBanner` and override the market-status pill to `DELAYED`, bypassing the 5-minute freshness threshold.
- **Source:** `src/main/ipc/market-data.ts`
- **Driven by:** [us-32 — Live Position Prices](../features/us-32-live-position-prices.md)

### `ivr:snapshot-updated`

- **Channel:** `ivr:snapshot-updated`
- **Direction:** main → renderer
- **Payload:**
  ```typescript
  type IvrSnapshotUpdatedEvent = { ticker: string | null } // upper-cased ticker, or null for a batch run
  ```
- **Trigger (us-121):** one `notifyIvrSnapshotUpdated` function in `src/main/index.ts` is passed to both collection paths:
  - the `IvrOnDemand` port (`src/main/services/ivr-on-demand.ts`) calls it as `onSettled(ticker)` after **every** settle — `collected`, `up_to_date`, `failed` or `no_market_data` — so a card that showed `…` (pending) always re-reads its final state;
  - `collectIvHistoryBatch` calls it as `onCompleted()` **exactly once per run**, from a `finally` (normal end, abort, no-credentials, rethrown DB error), with `ticker: null`.

  Before us-121 it fired only when a Barchart row was persisted; that left cards stuck on "Computing IV history" after a failed or already-complete run, and a per-ticker batch push would have re-run the screener (a chain pull per ticker) once per ticker. The renderer subscribes through `useIvrSnapshotUpdates` (`src/renderer/src/hooks/useIvrSnapshotUpdates.ts`, mounted by `WatchlistPage`) and invalidates `watchlistQueryKeys.snapshot` and `screenerQueryKeys.results`. **(us-112)** The hook also invalidates `positionQueryKeys.all` (since US-114) and is now mounted on `PositionsListPage` too, so a reading that lands out of band refreshes the PMCC card's IV rank without a reload.

- **Why it exists:** `watchlist:add` and `positions:create` fire their collection detached, after the write commits, so the add response has already returned by the time the reading lands. `useWatchlistSnapshot` has no `refetchInterval` by design, so without this push a newly added card would stay on its pending state until a manual reload.
- **Source:** `src/main/index.ts`, `src/main/services/ivr-on-demand.ts`, `src/main/services/ivr-collector.ts`, `src/preload/index.ts`
- **Driven by:** [us-100 — IVR on demand and outside market hours](../features/us-100-ivr-on-demand-and-outside-market-hours.md), [us-121 — IV rank from our own IV history](../features/us-121-iv-rank-from-own-iv-history.md), [us-112 — IVR on the PMCC position card](../features/us-112-pmcc-card-ivr.md) (list-page consumer)
<!-- /generated -->

<!-- generated:from us-2,us-4,us-5,us-6,us-7,us-8,us-9,us-10,us-11,us-12,us-12-refactor,us-13,us-14,us-15,us-32,us-33,us-35,us-37,us-39,us-44,us-51,us-59,us-101,us-104,us-105,us-115,us-119,us-120,us-111,us-127,us-128 -->

## Standard error codes

Cross-handler catalogue of every error `code` value emitted, with the set of handlers that produce it.

| code                          | meaning                                                                                                                                    | used by                                                                                                                                                                                                                |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `invalid_phase`               | wrong position phase for the requested operation                                                                                           | `positions:close-csp`, `positions:expire-csp`, `positions:assign-csp`, `positions:open-cc`, `positions:close-cc-early`, `positions:expire-cc`, `positions:record-call-away`, `positions:roll-csp`, `positions:roll-cc` |
| `must_be_positive`            | numeric input was ≤ 0                                                                                                                      | `positions:close-csp`, `positions:open-cc`, `positions:close-cc-early`, `positions:roll-csp`, `positions:roll-cc`                                                                                                      |
| `must_be_after_current`       | new date is not strictly after the current date being replaced                                                                             | `positions:roll-csp` (planned to be superseded by `no_change` + `must_not_be_earlier` in us-13)                                                                                                                        |
| `must_be_on_or_after_current` | new expiration earlier than current expiration on a CC roll (inclusive bound — same expiration is accepted)                                | `positions:roll-cc`                                                                                                                                                                                                    |
| `close_date_before_open`      | close fill date earlier than open leg's fill date                                                                                          | `positions:close-csp`, `positions:close-cc-early`, `positions:record-call-away`, `positions:roll-cc` (us-127)                                                                                                          |
| `close_date_after_expiration` | close fill date later than the option's expiration                                                                                         | `positions:close-csp`, `positions:close-cc-early`, `positions:roll-cc` (us-127)                                                                                                                                        |
| `too_early`                   | expiration cannot be recorded before the option's expiration date                                                                          | `positions:expire-csp`, `positions:expire-cc`                                                                                                                                                                          |
| `date_before_open`            | assignment date earlier than the CSP open date                                                                                             | `positions:assign-csp`                                                                                                                                                                                                 |
| `before_assignment`           | CC fill date earlier than the ASSIGN leg's fill date                                                                                       | `positions:open-cc`                                                                                                                                                                                                    |
| `cannot_be_future`            | fill date later than the handler's Eastern today                                                                                           | `positions:open-cc`, `positions:roll-cc` (us-127)                                                                                                                                                                      |
| `exceeds_shares`              | CC contracts exceed shares held (= ASSIGN leg's contracts)                                                                                 | `positions:open-cc`                                                                                                                                                                                                    |
| `multi_contract_unsupported`  | contracts > 1 (Phase 1 limitation)                                                                                                         | `positions:record-call-away`                                                                                                                                                                                           |
| `not_found`                   | record (position) does not exist                                                                                                           | `positions:get`, `positions:expire-csp`, `positions:assign-csp`, `positions:close-cc-early`, `positions:expire-cc`, `positions:record-call-away`, `positions:roll-csp`, `positions:roll-cc`                            |
| `no_active_leg`               | position has no resolvable active open leg                                                                                                 | `positions:assign-csp`, `positions:expire-cc`, `positions:roll-csp`, `positions:roll-cc`                                                                                                                               |
| `no_cc_open_leg`              | position has no resolvable open covered call leg                                                                                           | `positions:record-call-away`                                                                                                                                                                                           |
| `no_open_covered_call`        | CC roll on a position whose active leg is not an open covered call (us-127; field `__root__`)                                              | `positions:roll-cc`                                                                                                                                                                                                    |
| `no_change`                   | roll attempted with both strike and expiration unchanged                                                                                   | `positions:roll-cc` (on sentinel field `__roll__`); **planned** for `positions:roll-csp` in us-13 (on `__root__`)                                                                                                      |
| `must_not_be_earlier`         | new expiration earlier than current expiration (**planned** — us-13)                                                                       | `positions:roll-csp`                                                                                                                                                                                                   |
| `auth_failed`                 | upstream market-data or broker provider rejected credentials                                                                               | `market-data:stock-quotes`, `market-data:set-stock-quote-tickers`, `market-data:market-status`, `market-data:option-snapshot`, `market-data:option-chain`, `broker:account`, `broker:activities`                       |
| `network_error`               | upstream provider unreachable                                                                                                              | `market-data:stock-quotes`, `market-data:set-stock-quote-tickers`, `market-data:market-status`, `market-data:option-snapshot`, `market-data:option-chain`, `broker:account`, `broker:activities`                       |
| `rate_limited`                | upstream provider returned 429                                                                                                             | `market-data:stock-quotes`, `market-data:set-stock-quote-tickers`, `market-data:market-status`, `market-data:option-snapshot`, `market-data:option-chain`                                                              |
| `streaming_unsupported`       | provider does not implement streaming for the requested feed                                                                               | `market-data:set-stock-quote-tickers`                                                                                                                                                                                  |
| `missing_credentials`         | requested broker environment has no saved Alpaca credentials                                                                               | `settings:set-active-broker-environment`, `settings:test-stored-alpaca-connection`                                                                                                                                     |
| `environment_mismatch`        | Alpaca credentials are valid but belong to the wrong environment (e.g. LIVE keys submitted to a paper card)                                | `settings:test-connection` (Alpaca probe path)                                                                                                                                                                         |
| `NOT_FOUND`                   | pending assignment or alert row does not exist (us-35 / us-59; UPPER_SNAKE_CASE — originates from `PendingAssignmentError` / `AlertError`) | `assignments:confirm`, `assignments:dismiss`, `alerts:dismiss`                                                                                                                                                         |
| `NOT_PENDING`                 | pending assignment row exists but is no longer in `status='pending'` (us-35)                                                               | `assignments:confirm`, `assignments:dismiss`                                                                                                                                                                           |
| `NOT_OPEN`                    | alert row exists but is not `status='open'` (already `resolved` or already `dismissed`) (us-59; originates from `AlertError`)              | `alerts:dismiss`                                                                                                                                                                                                       |
| `TRANSITION_REJECTED`         | lifecycle engine rejected the `CSP_OPEN → HOLDING_SHARES` transition during confirm (us-35)                                                | `assignments:confirm`                                                                                                                                                                                                  |
| `internal_error`              | uncaught error in the handler                                                                                                              | all request/response handlers (including `positions:list`, `alerts:list`, and `alerts:dismiss`)                                                                                                                        |
| `(zod path)`                  | Zod payload validation failure — `field` is the issue's `path.join('.')`, `code` is the Zod issue `code`                                   | all schema-parsed handlers                                                                                                                                                                                             |

**PMCC entry codes (us-101).** `positions:create-pmcc` emits its own engine codes — `invalid_format`, `underlying_mismatch`, `not_a_call`, `nonstandard_deliverable`, `must_be_positive_integer`, `quantity_mismatch`, `must_be_positive`, `must_be_non_negative`, `cannot_be_future`, `long_after_short`, `expired_contract`, `expiration_not_after_fill`, `short_not_before_long`, `strike_not_above_long`, `not_net_debit` — on dotted `long.*` / `short.*` fields; the full field / code / message table is under [`positions:create-pmcc`](#positionscreate-pmcc). `must_be_positive` and `cannot_be_future` are shared names with the wheel handlers but carry PMCC-specific messages. The `(zod path)` row's dotted `path.join('.')` behaviour is the us-101 change to `handleIpcCall`; before it, only the first segment was kept.

**PMCC short-roll codes (us-104).** `positions:roll-pmcc-short` adds one new code, `no_open_short_call` (`__root__`), and reuses existing names with PMCC messages: `invalid_phase` (`__phase__`), `not_found` / `no_active_leg` (`__root__`), `close_date_before_open` (`fillDate`), `must_be_positive` (three money/strike fields), `short_not_before_long` / `must_be_on_or_after_current` / `expiration_not_after_fill` (`newExpiration`) and `no_change` (`__roll__`). The full table, in rule order, is under [`positions:roll-pmcc-short`](#positionsroll-pmcc-short).

**PMCC LEAPS-roll codes (us-105).** `positions:roll-pmcc-leaps` adds three new codes — `long_not_after_short` (`newExpiration`, the long-side message of US-102's comparator), `strike_not_below_short` (`newStrike`) and `before_last_event` (`fillDate`, the roll may not precede the position's latest leg fill) — and reuses `invalid_phase` (`__phase__`), `not_found` / `no_active_leg` (`__root__`), `must_be_positive` (proceeds, replacement debit, strike), `close_date_after_expiration` (`fillDate`), `expiration_not_after_fill` (`newExpiration`) and `no_change` (`__roll__`). The full table, in rule order, is under [`positions:roll-pmcc-leaps`](#positionsroll-pmcc-leaps).

**PMCC sell-short codes (us-115).** `positions:sell-pmcc-short` adds three new codes — `short_call_already_open` (`__root__`), `exceeds_leaps_contracts` (`contracts`) and `before_previous_short` (`fillDate`) — and reuses `invalid_phase` (`__phase__`), `not_found` / `no_active_leg` (`__root__`), `must_be_positive_integer` (`contracts`), `must_be_positive` (`strike`, `fillPrice`), `must_be_non_negative` (`fees`), `cannot_be_future` / `long_after_short` (`fillDate`) and `expired_contract` / `expiration_not_after_fill` / `short_not_before_long` (`expiration`) and `strike_not_above_long` (`strike`), on flat (not dotted) fields. The full table, in rule order, is under [`positions:sell-pmcc-short`](#positionssell-pmcc-short).

**PMCC short-retirement codes (us-119).** `positions:expire-pmcc-short` and `positions:close-pmcc-short` add no new code. Both reuse `no_open_short_call` (`__root__`) with a retirement message (`This PMCC has no open short call to retire.`), plus `invalid_phase` (`__phase__`) and `not_found` / `no_active_leg` (`__root__`). The expiration reuses `too_early` (`expiration`), but only once the expiration has **passed** (`today > expiration`). The close reuses `must_be_positive` (`costToClosePerContract`), `must_be_non_negative` (`fees`) and `close_date_before_open` / `close_date_after_expiration` / `cannot_be_future` (`fillDate`), with messages that name the open short's sale date and expiration. `market-data:stock-close` emits only Zod codes and `internal_error`; a provider failure is a `null` close, not an error. The full tables, in rule order, are under [`positions:expire-pmcc-short`](#positionsexpire-pmcc-short) and [`positions:close-pmcc-short`](#positionsclose-pmcc-short).

**PMCC close codes (us-120).** `positions:close-pmcc` adds three new codes — `short_call_open` (`__root__`, the naked-call rule), `before_leaps_open` and `before_short_retired` (`fillDate`, one per binding floor) — and reuses `invalid_phase` (`__phase__`, also for a PMCC already `PMCC_CLOSED`), `not_found` / `no_active_leg` (`__root__`), `must_be_positive` (`salePricePerShare`), `must_be_non_negative` (`fees`) and `cannot_be_future` (`fillDate`, the shared `CLOSE_FILL_DATE_IN_FUTURE` text with no full stop). The full table, in rule order, is under [`positions:close-pmcc`](#positionsclose-pmcc).

**PMCC assignment codes (us-111).** `positions:assign-pmcc-short` adds five new codes: `assignment_before_open` and `assignment_after_expiration` (`assignmentDate`), `before_assignment` (`settlementDate`), `before_last_trade` (on whichever date field holds the closing date), and `leaps_cannot_cover` / `exercise_leaves_leaps_open` (`settlement`, exercise only). It reuses `no_open_short_call` (`__root__`) with an assignment message, `invalid_phase`, `not_found` / `no_active_leg`, `cannot_be_future` (per date field), `must_be_positive` and `must_be_non_negative`. The full table, in rule order, is under [`positions:assign-pmcc-short`](#positionsassign-pmcc-short).

**Covered-call roll fill-date codes (us-127).** `positions:roll-cc` adds one new code, `no_open_covered_call` (`__root__`), and reuses three existing names on `fillDate` with its own messages: `close_date_before_open`, `close_date_after_expiration` and `cannot_be_future`. They are the ordered output of `ccRollFillDateIssues` (`src/main/core/fill-date-window.ts`). A `fillDate` that is not `YYYY-MM-DD` fails the schema first and arrives as the Zod code `invalid_format` on `fillDate`. See [us-127 — Covered-call roll fill-date window](../features/us-127-cc-roll-fill-date-window.md).

**The `today` behind the date codes (us-128).** us-128 added no code. Every position handler's `cannot_be_future` and `too_early` check, and every blank-date default, is now judged against the Eastern day of the handler's injected clock, never the host's time zone. `positions:open-cc` now enforces `cannot_be_future`, which it previously could not trigger. See [us-128 — One clock for today and DTE](../features/us-128-one-clock-for-today-and-dte.md).

Sentinel `field` values used across handlers:

- `__phase__` — phase-mismatch errors (`positions:close-csp`, `positions:expire-csp`, `positions:assign-csp`, `positions:open-cc`, `positions:close-cc-early`, `positions:expire-cc`, `positions:record-call-away`, `positions:roll-csp`, `positions:roll-cc`, `positions:roll-pmcc-short`, `positions:roll-pmcc-leaps`, `positions:sell-pmcc-short`, `positions:expire-pmcc-short`, `positions:close-pmcc-short`, `positions:close-pmcc`, `positions:assign-pmcc-short`).
- `__root__` — errors not attributable to a specific input field (not-found, no-active-leg, no-cc-open-leg, provider errors, internal errors, planned us-13 `no_change`).
- `__roll__` — roll-level no-change error introduced by us-14's `positions:roll-cc` for the case where both `newStrike == currentStrike` and `newExpiration == currentExpiration` (the planned us-13 equivalent on `positions:roll-csp` uses `__root__` instead). us-104's `positions:roll-pmcc-short` and us-105's `positions:roll-pmcc-leaps` reuse `__roll__` for their own `no_change` (one shared `ROLL_NO_CHANGE` constant).
- `__pair__` — pair-level error introduced by us-101's `positions:create-pmcc` for a rule that belongs to neither leg alone (`not_net_debit`: the short-call credit must be below the LEAPS cost before fees). The renderer's PMCC form schema carries a typed optional `__pair__` key so server and client pair errors share one slot.

Renderer adapters in `src/renderer/src/api/*.ts` translate IPC camelCase field names back to renderer snake_case form-field names via an `IPC_TO_FORM_FIELD` map shared by `closePosition`, `createPosition`, `rollCsp`, `assignPosition`, `expirePosition`, `openCoveredCall`, `closeCoveredCallEarly`, `expireCc`, and `recordCallAway`. `mapIpcErrors(errors)` (the position-form field-name remapping) stays local to `src/renderer/src/api/positions.ts`; the generic `throwMappedIpcErrors()` it calls was promoted to the shared `src/renderer/src/api/error.ts` during US-59's Layer 4 refactor, since `alerts.ts`'s `dismissAlert` needed the same "throw a mapped `ApiError` from an IPC error envelope" behavior with no field remapping (alert errors are always `__root__`-scoped).

<!-- /generated -->

<!-- generated:from us-2,us-4,us-5,us-6,us-7,us-8,us-9,us-10,us-11,us-12,us-12-refactor,us-13,us-14,us-15,us-32,us-33,us-35,us-37,us-39,us-44,us-51,us-57-58,us-59,us-121,us-101,us-103,us-104,us-105,us-107,us-18,us-115,us-119,us-120,us-111,us-127,us-114,us-128,us-112 -->

## Driven by

- [us-2 — Position list](../features/us-2-position-list.md)
- [us-4 — Close a CSP early](../features/us-4-close-csp.md)
- [us-5 — Record CSP expiration](../features/us-5-record-csp-expiration.md)
- [us-6 — Record CSP assignment](../features/us-6-record-csp-assignment.md)
- [us-7 — Open a covered call](../features/us-7-open-covered-call.md)
- [us-8 — Close a covered call early](../features/us-8-close-cc-early.md)
- [us-9 — Record CC expiring worthless](../features/us-9-record-cc-expiration.md)
- [us-10 — Record shares called away](../features/us-10-record-shares-called-away.md)
- [us-11 — Wheel leg chain display](../features/us-11-wheel-leg-chain-display.md)
- [us-12 — Roll an open CSP out](../features/us-12-roll-csp.md)
- [us-13 — Roll a CSP down and out](../features/us-13-roll-csp-down-and-out.md) (planned)
- [us-14 — Roll a covered call](../features/us-14-roll-cc.md)
- [us-15 — Roll pair timeline](../features/us-15-roll-pair-timeline.md)
- [us-32 — Live Position Prices](../features/us-32-live-position-prices.md)
- [us-33 — Option Mid + Unrealized P&L](../features/us-33-option-mid-pnl.md)
- [us-35 — Assignment Detection & Auto-Transition](../features/us-35-assignment-detection.md)
- [us-37 — Paper/Live Broker Environment Toggle](../features/us-37-paper-live-broker-environment-toggle.md)
- [us-39 — Massive Market Data Provider](../features/us-39-massive-market-data-provider.md)
- [us-99 — Alpaca as the sole market-data provider](../features/us-99-alpaca-market-data-provider.md)
- [us-44 — IVR snapshot store and scheduler](../features/us-44-ivr-snapshot-store-and-scheduler.md)
- [us-51 — Management Queue Dashboard](../features/us-51-management-queue-dashboard.md)
- [us-57-58 — Configurable alert thresholds](../features/us-57-58-configurable-alert-thresholds.md)
- [us-59 — Dismiss an alert with a record of the dismissal](../features/us-59-dismiss-alert.md)
- [us-121 — IV rank from our own IV history](../features/us-121-iv-rank-from-own-iv-history.md)
- [us-101 — Open a PMCC position](../features/us-101-open-pmcc-position.md)
- [us-103 — PMCC cost basis](../features/us-103-pmcc-cost-basis.md)
- [us-104 — Roll a PMCC short call](../features/us-104-roll-pmcc-short-call.md)
- [us-105 — Roll the PMCC LEAPS](../features/us-105-roll-pmcc-leaps.md)
- [us-107 — PMCC LEAPS roll-window alert](../features/us-107-pmcc-leaps-roll-window-alert.md)
- [us-18 — Position cards](../features/us-18-position-cards.md)
- [us-115 — Sell a subsequent PMCC short call](../features/us-115-sell-subsequent-pmcc-short-call.md)
- [us-119 — Retire the PMCC short call](../features/us-119-retire-pmcc-short-call.md)
- [us-120 — Close a PMCC by selling the LEAPS](../features/us-120-close-pmcc-position.md)
- [us-111 — Record a PMCC short call assignment](../features/us-111-pmcc-short-call-assignment.md)
- [us-127 — Covered-call roll fill-date window](../features/us-127-cc-roll-fill-date-window.md)
- [us-114 — IV rank context in the PMCC Roll Short Call sheet](../features/us-114-pmcc-roll-ivr-context.md)
- [us-128 — One clock for today and DTE](../features/us-128-one-clock-for-today-and-dte.md)
- [us-112 — IVR on the PMCC position card](../features/us-112-pmcc-card-ivr.md)

(us-2 was authored as a FastAPI `GET /api/positions` HTTP endpoint; the surviving Electron equivalent is `src/main/services/list-positions.ts` and the IPC channel name `positions:list` documented above is derived rather than authoritative. us-12-refactor introduced no new IPC handlers; it centralised the active-leg SQL into `src/main/services/active-leg-sql.ts` which is consumed by both `positions:get` and `positions:list`. us-6 introduced the global `optionType` → `instrumentType` rename across all leg-returning handlers and the `instrument_type` DB migration; us-5, us-6, and us-10 added `'EXPIRE'`, `'ASSIGN'`, and `'EXERCISE'` respectively to the `LegAction` enum. us-8 and us-9 both deliberately omit a new `cost_basis_snapshots` insert — us-8 because the existing CC_OPEN snapshot already captures the CC premium and the wheel is still open, us-9 because CC expiration is not a financial event (the premium was captured at CC open in us-7). us-10 introduced the new `positions:record-call-away` channel, the `'CALLED_AWAY'` `legRole` value, and the `WHEEL_COMPLETE` terminal phase. us-11 widened the `positions:get` response with an `allSnapshots` array (used by the renderer's `deriveRunningBasis()` pure helper to attach a running cost basis to every row in `LegHistoryTable`) and split previously-overloaded role values into distinct terminal-event values: `'CALLED_AWAY'` (now written by `positions:record-call-away` instead of `'CC_CLOSE'`) and `'CC_EXPIRED'` (now written by `positions:expire-cc` instead of a generic `'EXPIRE'`). us-13 is **plan-only** — the plan directory has no `tasks.md` or `refactor-phase-results.md` yet; both its planned changes (adding `rollCount` to `positions:get` and relaxing `positions:roll-csp` validation to allow same-expiration strike-only rolls) are documented as planned above. us-14 introduced the new `positions:roll-cc` channel — a mirror of `positions:roll-csp` for the CC leg with two intentional behaviour differences (`>=` expiration instead of `>`, plus an explicit `no_change` lifecycle guard on the sentinel field `__roll__`); the refactor phase consolidated `RollCspPayloadSchema` / `RollCcPayloadSchema` into a shared `RollPayloadBaseSchema` and `RollCspResult` / `RollCcResult` onto a shared `RollResultBase` interface — `calculateRollBasis()` is reused unchanged. us-15 added the `rollChainId: string | null` field to every entry in `positions:get`'s `legs[]` payload (the underlying `legs.roll_chain_id` column already existed from migration 001; us-15 only exposed it through `GET_LEGS_QUERY` + `mapLegRow`) and added the same field to the `LegRecord` TypeScript interface — all non-roll write-paths set `rollChainId: null` explicitly while the two roll services pass the shared UUID. The `activeLeg` payload deliberately still surfaces `rollChainId: null`. us-33 introduced the `market-data:option-snapshots` request/response channel (full provider `OptionSnapshot` shape including `greeks`, 1:1 with the provider — not flattened like `IpcStockQuote`) and extended `positions:list` with four nullable active-leg fields (`instrumentType`, `contracts`, `entryPremiumPerContract`, `profitTargetPercent`) sourced from the existing active-leg subquery plus the new `positions.profit_target_percent` column from migration `005`. us-31 (the market-data provider/foundation story) shipped **no** new IPC handlers — it landed the `MarketDataProvider` interface and `getOptionSnapshots(symbols)` adapter method that this channel consumes; us-34 (Greeks display) ships **no** new IPC handlers either, re-using the existing option-snapshots channel and reading `snapshots[symbol].greeks` directly. us-39 introduced the broker/market-data namespace split: `AlpacaMarketDataProvider` was removed entirely and replaced by `MassiveMarketDataProvider` (all `market-data:*` channels) and `AlpacaBrokerProvider` (all `broker:*` channels); the old plural `market-data:option-snapshots` channel was superseded by `market-data:option-snapshot` (singular) and `market-data:option-chain`; three new `broker:*` channels (`broker:account`, `broker:market-status`, `broker:activities`) now route to `AlpacaBrokerProvider` via `src/main/ipc/broker.ts`; `market-data:stock-quotes` now routes to `MassiveMarketDataProvider`; `greeks` on `IpcOptionSnapshot` became optional (absent rather than zero-filled when the provider omits them). us-39 introduced no DB migrations. us-35 introduced the four `assignments:*` channels (`assignments:list-pending`, `assignments:confirm`, `assignments:dismiss`, `assignments:run-detection-now`) plus four dev-only `_test:scheduler-*` channels (`_test:scheduler-registry`, `_test:scheduler-run-now`, `_test:scheduler-register`, `_test:scheduler-simulate-wake`) registered only when `NODE_ENV === 'test'`. `assignments:confirm` and `assignments:dismiss` are the only handlers in this document that deviate from the canonical `{ ok, errors }` envelope — they add a top-level `code` field (`NOT_FOUND` / `NOT_PENDING` / `TRANSITION_REJECTED`) sourced from `PendingAssignmentError.code` because `handleIpcCall` cannot express a top-level discriminator alongside the field-error array. us-35 also added migration `008_create_pending_assignments.sql` (with a compound `UNIQUE(activity_id, position_id)` index to support multi-CSP collisions on a single OPASN activity) and consumes the `app_settings` key/value table introduced by us-37's migration `006_add_credential_settings.sql` (per-environment watermark keys `assignments_last_poll_at:paper` / `:live`). us-37 introduced the six `settings:*` channels (`settings:get-credential-status`, `settings:save-alpaca-credentials`, `settings:remove-alpaca-credentials`, `settings:set-active-broker-environment`, `settings:test-connection`, `settings:test-stored-alpaca-connection`) and the migration `006_add_credential_settings.sql` that creates the `credential_settings` (encrypted Alpaca key material) and `app_settings` (active-broker-environment + general key/value) tables; broker provider refresh is runtime-scoped to broker handlers only — market-data providers continue uninterrupted across environment switches. us-44 introduced the new dedicated `ivr:*` namespace with a single handler, `ivr:collect-now` (`src/main/ipc/ivr.ts`), a manual scheduler trigger for the `ivr-collect` job that — unlike `assignments:run-detection-now` — returns the collector batch summary (`{ successCount, errorCount, skippedCount, skippedReason }`) validated through `CollectIvrNowBatchSchema` so a swallowed job-handler error becomes an honest `{ ok: false }` rather than a fake success; it also added migration `007_create_ivr_snapshot.sql` (the `ivr_snapshot` table — see [schema/tables](../schema/tables.md)) and the `ivr-collect` scheduler job registration in `src/main/index.ts`. us-51 introduced the new dedicated `alerts:*` namespace with a single handler, `alerts:list` (`src/main/ipc/alerts.ts`, `registerAlertsHandlers({ db })`), a payload-free read path that surfaces US-50's persisted open alerts as the dashboard "Management Queue"; the service `listManagementQueue(db)` (`src/main/services/alerts.ts`) INNER-JOINs open `alerts` to `positions`, sorts in SQL by urgency rank (high→medium→low) then `triggered_at ASC`, and projects into the new `ManagementQueueItem` view-model (`src/main/schemas.ts`) — deliberately a narrower shape than `AlertRecord`. us-51 added **no** migration (it reads US-50's `alerts` table from `migrations/009_create_alerts.sql`) and structurally mirrors `assignments:list-pending`. us-57-58 introduced three new channels — `settings:get-alert-defaults`, `settings:save-alert-defaults`, and `positions:save-alert-overrides` — making the alert engine's two thresholds (profit-target percent, management-window DTE) configurable at both a global (`app_settings`-backed) and per-position (`positions.management_window_dte_override`, migration `010`) level; it added no new migration for the global-defaults half (reuses the existing `app_settings` table) and one migration for the per-position half. us-59 added `alerts:dismiss` to the `alerts:*` namespace — a write channel alongside US-51's read-only `alerts:list` — transitioning an open alert to `dismissed` with a `dismissed_at` timestamp (migration `011_add_alerts_dismissal.sql`) and rejecting a non-open target with the new `NOT_OPEN` code; it follows the same `AlertError`/`handleIpcCall` dispatch pattern and the same top-level-`code` envelope deviation that `assignments:confirm` / `assignments:dismiss` established for us-35. us-99 retired Massive and pointed every `market-data:*` channel at `AlpacaMarketDataProvider` without adding, removing or reshaping any channel; it changed two settings shapes (`CredentialStatus.marketData` replacing `massive`/`massiveLastCheckedAt`; `TestConnectionPayloadSchema` Alpaca-only) and made broker-credential changes restart the stock stream via `registerMarketDataHandlers().restartStockQuoteStream`. us-116 moved the exchange clock and calendar off `BrokerProvider` onto `MarketDataProvider`: `broker:market-status` is deleted and `market-data:market-status` is canonical again (same payload, new service), `BrokerProvider` is reduced to `getAccountInfo` + `getActivities`, and two dev-only channels were added for e2e observability — `_test:trading-session-count` and `_test:market-calendar-fetch-count`, registered alongside the existing `_test:ivr-*` handlers only when `NODE_ENV === 'test'`. No migration. us-121 reshaped rather than added production channels: `ivr:collect-now`'s `skippedReason` became `'market_data_unavailable' | null` (`'market_closed'` removed with the closed-day guard), `watchlist:snapshot` rows and `screener:results` candidates carry a reshaped `IpcIvRank` (integer `value | null`, `percentile`, `low`, `high`) plus an `ivRankAbsence` reason, and `ivr:snapshot-updated` fires per ticker after every on-demand settle and once per batch with `ticker: null`; the dev-only `_test:ivr-set-outcomes` / `_test:ivr-fetch-log` were replaced by the `_test:iv-*` channels in `src/main/ipc/test-iv-history.ts`. Migration `016` adds `iv30_reading` / `iv30_gap` and drops `ivr_snapshot`. us-103 added `pmccLedger` to `positions:get`, replaced `PmccListSummary.initialNetDebit` with `basisPerShare` / `basisTotal`, replaced `readPmccOpeningLegs` with the shared `readLegsByPosition` reader plus pure selectors, and added the dev-only `_test:pmcc-record-leg-event` channel; no migration. us-104 added the `positions:roll-pmcc-short` channel (linked `ROLL_FROM` / `ROLL_TO` pair + `PMCC_SHORT_ROLL` snapshot in one transaction), the `pmccOpenLegs` field on `positions:get`, and the `no_open_short_call` code; the dev-only `_test:pmcc-record-leg-event` now writes through the shared `insertLegRow`; no migration. us-105 added the `positions:roll-pmcc-leaps` channel (the inverted `ROLL_FROM` SELL / `ROLL_TO` BUY pair + `PMCC_LEAPS_ROLL` snapshot through the shared `recordPmccRoll`), the `long_not_after_short` and `strike_not_below_short` codes, and made `positions:list`'s `PmccListSummary` read `pmccOpenLegs` with a nullable `short`; no migration. us-107 added the `ruleCode: RuleCode` field to every `alerts:list` item (additive; handler and preload unchanged) so the management queue can label a PMCC row by leg; no new channel and no migration. us-18 reuses that `ruleCode` on the renderer to map each `alerts:list` row onto a card lane (handler, ordering and envelope unchanged; no migration) and replaced the renderer's positions table with a card grid — `PositionRow`, `PmccPositionRow`, `OptMidCell`, `UnrealizedPnlCell` and `PriceCell` are deleted, with every `position-card-*` test id preserved. us-115 added the `positions:sell-pmcc-short` channel (one `SHORT_CALL_OPEN` SELL leg + the first production `PMCC_SHORT_OPEN` snapshot) and the `short_call_already_open`, `exceeds_leaps_contracts` and `before_previous_short` codes; the phase stays `PMCC_OPEN`; no migration. us-119 added `positions:expire-pmcc-short` (one `SHORT_CALL_EXPIRED` / `EXPIRE` leg + a `PMCC_SHORT_EXPIRED` snapshot) and `positions:close-pmcc-short` (one `SHORT_CALL_CLOSE` / `BUY` leg + a `PMCC_SHORT_CLOSED` snapshot), the first production writers of those roles and triggers, both returning the retired cycle's figures; it also added the read-only `market-data:stock-close` (one daily bar's close through the existing `getStockDailyBars`) and no new error code; the phase stays `PMCC_OPEN`, `PMCC_LEAPS_ONLY` is not added; no migration. us-120 added `positions:close-pmcc` (one `LEAPS_CLOSE` / `SELL` leg, the position closed in the new `PMCC_CLOSED` phase, and a `PMCC_LEAPS_CLOSED` snapshot carrying `final_pnl`), the `short_call_open`, `before_leaps_open` and `before_short_retired` codes, and the renderer adapter `closePmcc`; no migration. us-111 added `positions:assign-pmcc-short` (the first production `SHORT_CALL_ASSIGNED` leg plus the settlement's `LEAPS_EXERCISED` / `LEAPS_CLOSE` / `ASSIGNMENT_COVER` legs; a closing settlement moves the position to `PMCC_CLOSED` with a `PMCC_ASSIGNMENT_CLOSED` snapshot carrying `final_pnl`, while cover and keep writes `PMCC_SHORT_ASSIGNED` and stays `PMCC_OPEN`), five new codes, and the renderer adapter `assignPmccShort`; no migration. us-123 added no channel: `alerts:list` now returns only alerts of `ACTIVE` positions and may carry the new `ruleCode` `'NO_SHORT_OPEN'`, and `positions:list` orders an active PMCC with no short open as DTE 0; no field change and no migration. All are tracked here for regeneration completeness.)

<!-- /generated -->

<!-- generated:from us-37,us-57-58,us-99 -->

## Settings handlers

US-37 adds a dedicated `settings:*` namespace for credential status, Alpaca credential management, broker-environment switching, and connection probes. All six handlers live in `src/main/ipc/settings.ts`, validate with Zod schemas from `src/main/schemas.ts`, and use `handleIpcCall(...)` so failures stay inside the standard `{ ok: false, errors }` envelope. us-57-58 adds two more handlers to this same namespace/file for the global alert-defaults settings (profit-target percent, management-window DTE).

### `settings:get-credential-status`

- **Purpose:** hydrate the settings page, the app-shell broker badge and `MarketDataStatusDot`, and the degraded-state UI (Positions "Connect Alpaca" banner, screener "not connected" card) with Alpaca paper/live status and the derived market-data status.
- **Request:** none.
- **Response (success):**
  ```ts
  {
    ok: true,
    status: {
      marketData: 'configured' | 'missing'        // us-99: activeBrokerEnv !== 'none' || hasFallbackCredentials()
      alpacaPaper: 'configured' | 'missing'
      alpacaLive: 'configured' | 'missing'
      activeBrokerEnv: 'paper' | 'live' | 'none'
      alpacaPaperAccountNumberMasked: string | null
      alpacaLiveAccountNumberMasked: string | null
    }
  }
  ```
- **Notes:** `marketData` is derived, not stored — market data runs on the active saved Alpaca credentials or on the `process.env` dev fallback (`hasFallbackCredentials`, a required `createSettingsService` option wired in `src/main/index.ts` to `loadAlpacaCredentialsFromEnv() !== null`). The us-37 fields `massive` and `massiveLastCheckedAt` were **removed** by us-99; the same `CredentialStatus` type is mirrored in `src/preload/index.d.ts` and `src/renderer/src/api/settings.ts`.

### `settings:save-alpaca-credentials`

- **Purpose:** validate, verify, encrypt, and upsert Alpaca credentials for `paper` or `live`.
- **Request:**
  ```ts
  {
    environment: 'paper' | 'live'
    keyId: string
    secret: string
  }
  ```
- **Response (success):**
  ```ts
  {
    ok: true,
    status: CredentialStatus,
    test: {
      ok: true,
      vendor: 'alpaca',
      environment: 'paper' | 'live',
      accountNumberMasked: string
    }
  }
  ```
- **Behavior:** delegates to `saveVerifiedAlpacaCredentials` (`src/main/services/save-verified-alpaca-credentials.ts`), which trims and validates, tests the connection, and saves only on success. Encrypts with Electron `safeStorage`, refreshes broker state only when the changed environment is active.

### `settings:remove-alpaca-credentials`

- **Purpose:** remove one saved Alpaca environment.
- **Request:**
  ```ts
  {
    environment: 'paper' | 'live'
  }
  ```
- **Response (success):**
  ```ts
  {
    ok: true,
    status: CredentialStatus
  }
  ```
- **Behavior:** deletes a single `credential_settings` row. If the removed environment was active, the effective active broker environment becomes `none` and broker state is refreshed.

### `settings:set-active-broker-environment`

- **Purpose:** switch the current broker environment between saved paper and live credentials.
- **Request:**
  ```ts
  {
    environment: 'paper' | 'live'
  }
  ```
- **Response (success):**
  ```ts
  {
    ok: true,
    status: CredentialStatus
  }
  ```
- **Error codes:**

  | field         | code                  | message                                                                                      |
  | ------------- | --------------------- | -------------------------------------------------------------------------------------------- |
  | `environment` | `missing_credentials` | `Alpaca paper credentials are not configured` / `Alpaca live credentials are not configured` |

- **Behavior:** persists `active_broker_environment`, recreates the broker provider, and (us-99) restarts the stock-quote stream so the market-data websocket re-authenticates with the newly active keys; the market-data provider instance itself is not recreated (it resolves credentials per call).

### `settings:test-connection`

- **Purpose:** probe a set of candidate Alpaca credentials without saving them. Alpaca is the only vendor left to test (us-99).
- **Request:**
  ```ts
  // Zod: TestConnectionPayloadSchema — a plain z.object; the former discriminatedUnion with { vendor: 'massive' } is gone
  { vendor: 'alpaca', environment: 'paper' | 'live', keyId: string, secret: string }
  ```
- **Response (success):**
  ```ts
  {
    ok: true,
    test:
      | { ok: true, vendor: 'alpaca', environment: 'paper' | 'live', accountNumberMasked: string }
      | { ok: false, errorCode: 'auth_failed' | 'rate_limited' | 'environment_mismatch' | 'network_error' | 'unknown', message: string }
  }
  ```
- **Error codes:**

  | field    | code              | message                                                      |
  | -------- | ----------------- | ------------------------------------------------------------ |
  | `vendor` | `invalid_literal` | a payload with `vendor: 'massive'` is rejected by the schema |

- **Vendor specifics:**
  - Alpaca probes `GET {ALPACA_TRADING_BASE_URLS[environment]}/v2/account` against paper or live and does not import activities. The e2e mock surface `WHEELBASE_MOCK_SETTINGS_CONNECTIONS` (`MockSettingsConnectionConfig`) now has only an `alpaca` key.
  - Mismatch detection is bidirectional (heuristic by key prefix): live keys (`AK…`) in the paper card → `environment_mismatch` / `Environment mismatch — these are LIVE keys, not paper keys`; paper keys (`PK…`) in the live card → `environment_mismatch` / `Environment mismatch — these are PAPER keys, not live keys`.

### `settings:test-stored-alpaca-connection`

- **Purpose:** re-verify already-saved encrypted Alpaca credentials without exposing secrets back to the renderer.
- **Request:**
  ```ts
  {
    environment: 'paper' | 'live'
  }
  ```
- **Response (success):**
  ```ts
  {
    ok: true,
    test: TestSettingsConnectionResult
  }
  ```
- **Error codes:**

  | field         | code                  | message                                                                                      |
  | ------------- | --------------------- | -------------------------------------------------------------------------------------------- |
  | `environment` | `missing_credentials` | `Alpaca paper credentials are not configured` / `Alpaca live credentials are not configured` |

- **Source:** `src/main/ipc/settings.ts`, `src/main/services/settings.ts`, `src/main/services/settings-connections.ts`, `src/main/services/save-verified-alpaca-credentials.ts`
- **Driven by:** [us-37 — Paper/Live Broker Environment Toggle](../features/us-37-paper-live-broker-environment-toggle.md)

### `settings:get-alert-defaults`

- **Purpose:** read the global alert-defaults settings (profit-target percent, management-window DTE) shown on the Settings page and consumed by the renderer's `useAlertDefaults()` hook so the positions-list `TARGET` badge and any new form agree with the alert engine.
- **Request:** none (no payload).
- **Response (success):**
  ```typescript
  {
    ok: true,
    defaults: {
      profitTargetPercent: number    // 1-99, defaults to 50 when unset
      managementWindowDte: number    // 6-45, defaults to 21 when unset
    }
  }
  ```
- **Error codes:**

  | field      | code             | message                        |
  | ---------- | ---------------- | ------------------------------ |
  | `__root__` | `internal_error` | `An unexpected error occurred` |

- **Notes:** payload-free read; performs no parsing of caller input, so the only possible error is the standard envelope internal error. Backed by `getAlertDefaults(db)`, which reads the two `app_settings` rows (`alert_default_profit_target_percent`, `alert_default_management_window_dte`) via the existing `appSettings.get`/`appSettings.set` helpers (`src/main/services/app-settings.ts`); an absent row falls back to `DEFAULT_PROFIT_TARGET_PERCENT = 50` / `DEFAULT_MANAGEMENT_WINDOW_DTE = 21`. No new migration — reuses the existing `app_settings` table.
- **Source:** `src/main/ipc/settings.ts` (`registerSettingsHandlers`), `src/main/services/alert-defaults.ts` (`getAlertDefaults`)
- **Driven by:** [us-57-58 — Configurable alert thresholds](../features/us-57-58-configurable-alert-thresholds.md)

### `settings:save-alert-defaults`

- **Purpose:** save the two global alert-defaults settings edited from the Settings page's alert-defaults section.
- **Request:**
  ```typescript
  // Zod schema: SaveAlertDefaultsPayloadSchema
  {
    profitTargetPercent: number // int, 1-99
    managementWindowDte: number // int, 6-45 DTE
  }
  ```
- **Response (success):**
  ```typescript
  {
    ok: true,
    defaults: {
      profitTargetPercent: number
      managementWindowDte: number
    }
  }
  ```
- **Error codes:**

  | field                 | code             | message                                          |
  | --------------------- | ---------------- | ------------------------------------------------ |
  | `profitTargetPercent` | `too_small`      | `Profit target must be between 1 and 99`         |
  | `profitTargetPercent` | `too_big`        | `Profit target must be between 1 and 99`         |
  | `managementWindowDte` | `too_small`      | `Management window must be between 6 and 45 DTE` |
  | `managementWindowDte` | `too_big`        | `Management window must be between 6 and 45 DTE` |
  | `__root__`            | `internal_error` | `An unexpected error occurred`                   |

- **Notes:** both fields are validated before either `app_settings` row is written — an invalid request writes nothing. Backed by `saveAlertDefaults(db, input)`, which writes both keys via `appSettings.set`. No new migration — reuses the existing `app_settings` table (per the `alert-default_profit_target_percent` / `alert_default_management_window_dte` key/value pair, mirroring the existing `active_broker_environment` singleton-config pattern).
- **Source:** `src/main/ipc/settings.ts` (`registerSettingsHandlers`), `src/main/services/alert-defaults.ts` (`saveAlertDefaults`)
- **Driven by:** [us-57-58 — Configurable alert thresholds](../features/us-57-58-configurable-alert-thresholds.md)

<!-- /generated -->

<!-- generated:from us-63,us-96,us-100,us-121 -->

## `watchlist:*` namespace

The bench's watchlist handlers, registered by
`registerWatchlistIpc({ db, getProvider, getCurrentDate })` in `src/main/ipc/watchlist.ts`
and wired from `src/main/index.ts`. Each is thin — a Zod parse plus a single service call,
wrapped in `handleIpcCall`. All use the canonical `{ ok, errors }` envelope. Introduced by
[us-63 — Manage watchlist tickers](../features/us-63-manage-watchlist.md); the snapshot
channel and the widened registration signature come from
[us-96 — One live bench](../features/us-96-one-live-bench.md).

### `watchlist:snapshot`

- **Purpose:** one bench row per watchlist entry — the quote, the freshness-assessed IV
  reading, the earnings display, and a per-gate verdict — all computed at a single request
  clock. Pulls no option chains; `screener:results` stays a separate, heavier query.
- **Request:** none — no payload, therefore no Zod request schema.
- **Response (success):** `{ ok: true, rows: IpcWatchlistSnapshotRow[], asOf: string }`
  in watchlist order (`added_at DESC`), where a row is
  `{ entry, quote: IpcSnapshotQuote | null, ivRank: IpcIvRank | null,
ivRankAbsence: IpcIvRankAbsence | null, earnings: IpcEarningsDisplay, verdict: IpcEntryVerdict }`
  — **(us-121)** exactly one of `ivRank` / `ivRankAbsence` is non-null (typed as the union
  `IpcIvRankPair`); see `IpcIvRank` / `IpcIvRankAbsence` under `screener:results`. The verdict is
  computed from `ivRank` only — the absence reason never reaches the IV gate. A gate is
  `{ verdict: 'met' | 'unmet' | 'unknown' | 'none', label: string | null }`; `asOf` is the
  ISO instant every verdict was judged at.
- **Degradation:** every expected failure is modelled inside the success payload, never as
  an error envelope. The provider failing to construct yields `quote: null` on every row
  with price gates `unknown`; one ticker's quote rejecting nulls only that row; an
  earnings-read failure yields `{ kind: 'unknown' }` everywhere; an IVR-read failure yields
  `ivRank: null` everywhere with IV gates `unknown`; the IV read (us-121) is DB-only and makes no
  market-data request; an empty watchlist returns
  `{ rows: [], asOf }` without constructing the provider at all.
- **Error:** only the standard `__root__` / `internal_error` envelope.
- **Source:** `src/main/ipc/watchlist.ts`, `src/main/services/watchlist-snapshot.ts`,
  `src/main/core/watchlist-signal.ts`

### `watchlist:add`

- **Purpose:** add a ticker with optional thesis + structured conditions.
- **Request:** `WatchlistAddPayload { ticker, notes?, ownBelowPrice?, ivrTrigger?,
postEarningsOnly?, coreHolding? }` (parsed by `WatchlistAddPayloadSchema`; ticker
  trimmed/uppercased and matched against `^[A-Z]{1,5}$`).
- **Response (success):** `{ ok: true, entry: WatchlistEntryRecord }`.
- **Error:** duplicate ticker → `{ ok: false, errors: [{ field: 'ticker', code:
'duplicate', message: '<TICKER> is already on the watchlist' }] }` (from a service
  `ValidationError`). Bad payloads map to the standard Zod field errors.
- **Side effect (us-100):** after the row commits, `addWatchlistEntry` fires
  `void ivrOnDemand?.collect(ticker)` — a single-ticker IVR collection for **this ticker
  only**, never the whole bench. It is detached on purpose: the add must not wait on the
  ticker's IV-history backfill (a year of daily bars, ~25–35 requests — us-121), and
  `IvrOnDemand.collect` never rejects, so **an IVR failure is never an error on this
  channel** and the response shape above is unchanged. `collect` marks the ticker `pending`
  synchronously before its first `await`, so the snapshot the renderer refetches after the
  add already shows the computing state (`…`). The duplicate-ticker `ValidationError` is
  thrown before the insert, so a rejected add never collects. When the collection settles
  (any outcome) the renderer is told via the
  [`ivr:snapshot-updated`](#ivrsnapshot-updated) push event. `positions:create` carries
  the same side effect through the same port.
- **Source:** `src/main/ipc/watchlist.ts`, `src/main/schemas.ts`, `src/main/services/watchlist.ts` (`addWatchlistEntry`), `src/main/services/ivr-on-demand.ts`

### `watchlist:remove`

- **Purpose:** remove a ticker from the bench.
- **Request:** `{ ticker }` (parsed by `WatchlistRemovePayloadSchema`, normalized to
  uppercase).
- **Response (success):** `{ ok: true, ticker }`. Removing an absent ticker is a
  no-op success (no error). Never touches positions or trade history.
- **Source:** `src/main/ipc/watchlist.ts`, `src/main/services/watchlist.ts` (`removeWatchlistEntry`)

<!-- /generated -->

<!-- generated:from us-65,us-67,us-70,us-99,us-98,us-96,us-121 -->

## `screener:*` namespace

The candidate-screener surface, registered by `registerScreenerIpc({ db, getProvider, getCurrentDate })` in
`src/main/ipc/screener.ts` and wired from `src/main/index.ts` with the same `getProvider`
accessor `registerMarketDataHandlers` receives. Introduced by
[us-65 — Score wheel candidates](../features/us-65-score-wheel-candidates.md); the two
criteria channels were added by
[us-67 — Configure screening criteria](../features/us-67-configure-screening-criteria.md),
which did **not** change `registerScreenerIpc`'s signature.

### `screener:results`

- **Purpose:** screen every watchlist ticker's pulled put chain against the screening
  criteria and return the ranked survivors (one strike per ticker) plus every
  non-ranking ticker with its exclusion reason. In an `ok` screen every watchlist ticker
  appears in exactly one of `ranked` / `excluded`.
- **Request:** none. The channel takes no payload and therefore has **no Zod request
  schema** — the handler is a single `screenWatchlistCandidates(getProvider, db)` call
  wrapped in `handleIpcCall`. The provider **thunk** is passed through and resolved
  inside the service, so a never-configured provider (no API key) surfaces as
  `status: 'provider_unavailable'` rather than the generic error row. Criteria come from
  `getScreeningCriteria(db)` as of US-67 — the service resolves the trader's persisted
  document itself, falling back to `DEFAULT_SCREENING_CRITERIA` when nothing is stored.
  The `criteria` option remains as an explicit override seam.
- **Response (success):** `{ ok: true, status, ranked, excluded, quoteTimestamp }` where:
  - `status` is `'ok' | 'provider_unavailable'`
  - `ranked: RankedCandidate[]` — rank order (`yieldPerDelta` desc, ties by ticker asc);
    `[]` means nothing survived the filters. `RankedCandidate` is `ScoredCandidate` with
    its `ivRank` replaced by the assessed reading below (US-98)
  - `excluded: ScreenerExclusion[]` — one row per non-ranking ticker, watchlist order,
    each `{ ticker, code, reason }`
  - `quoteTimestamp: string | null` — the newest ranked strike's ISO quote time, for the
    stale badge; `null` when `ranked` is empty
- **`ScoredCandidate` fields:** `ticker`, `contractId`, `strike` (4dp), `expiration`,
  `dte`, `bid` / `ask` / `mark` (2dp), `spreadAbsolute` / `spreadPercent` (2dp), `delta`
  (4dp, **absolute**), `openInterest`, `volume`, `ivRank` (`IpcIvRank` or `null` — see below), `capitalSecured` (2dp), `periodYield` /
  `annualizedYield` / `yieldPerDelta` (4dp fractions), `earnings`
  (`IpcCandidateEarnings` — see below), `timestamp`.
- **`IpcCandidateEarnings`** (US-70, replacing the earlier `earningsFlagged: boolean`):
  a four-state union — `{ status: 'clear' }`, `{ status: 'flagged', date,
daysBeforeExpiry }` (only under `earningsHandling: 'flag'`),
  `{ status: 'unknown' }` (calendar read, no event), `{ status: 'unavailable' }`
  (calendar could not be read). `daysBeforeExpiry` travels on the payload so the renderer
  never redoes date math. **Breaking change** — `earningsFlagged` was removed, not
  deprecated alongside the new field. `ranked` order is authoritative (earnings tier, then
  `yieldPerDelta`, then ticker) and the renderer must not re-sort; only `clear` candidates
  display a rank number. An earnings-feed outage surfaces here as
  `{ status: 'unavailable' }` per candidate — never as an envelope error and never as
  `status: 'provider_unavailable'`, which covers both an Alpaca chain outage and missing Alpaca credentials (per-ticker `auth_failed` from the chain pull rolls up to it; the renderer distinguishes the two via `CredentialStatus.marketData`). See
  [us-70](../features/us-70-earnings-in-window-warning.md).
- **`IpcIvRank`** (US-98, widening the earlier `{ value, observedAt }`):
  `{ value, observedAt, ageTradingDays, state }` where `state` is
  `'fresh' | 'aging' | 'stale' | 'predates_earnings'`. `ageTradingDays` is a non-negative
  count of **completed exchange sessions** since the reading's own session closed, not
  calendar days. `ivRank` is `null` for an absent reading, one older than ten sessions,
  and one the cached calendar cannot reach — all three render as `n/a` and are
  indistinguishable to the trader. Earnings invalidation takes precedence over expiry, so
  a `predates_earnings` reading survives on the payload however old it is, carrying its
  explanation. There is deliberately **no `usable` field**: usability is derived from
  `state` at each end (`isUsableState` in main, the tone rule in `IvrCell`) so one rule
  cannot drift into two. Mirrored in `src/preload/index.d.ts` and as `IvRank` in
  `src/renderer/src/api/ivr.ts` (`ScreenerIvRank` in `api/screener.ts` until the us-121 tidy-up). See
  [us-98](../features/us-98-ivr-staleness-tiers.md).
  **(us-121)** the reading is computed from the app's own IV30 history and gains three fields:
  `{ value: string | null, percentile, low, high, observedAt, ageTradingDays, state }` (`state`
  also admits `'expired'`). `value` is the integer rank as a string (`'25'`, no decimal), `null` when
  the 252-session window is flat; `percentile` is an integer string; `low` / `high` are the 52-week
  IV30 range at 4 dp; `observedAt` is the anchor session's close. A `null` value reads
  `unknown('IV unavailable')` at the IV gate and is dropped by `usableIvRanks`.
- **`IpcIvRankAbsence`** (us-121): when `ivRank` is `null`, `ivRankAbsence` says why —
  `{ reason: 'pending' | 'no_market_data' | 'failed' | 'not_collected' }` or
  `{ reason: 'insufficient_history', coverage, window: 252, required: 200 }`. Precedence:
  `pending` > `no_market_data` > `failed` > `insufficient_history` > `not_collected`; a published
  reading always wins. `pending` / `no_market_data` / `failed` are in-memory run state, gone on
  relaunch. Display-only: neither the verdict nor the screener floor reads it. Mirrored as
  `IvRankAbsence` / `IvRankPair` in `src/renderer/src/api/ivr.ts` (and `IvRankPair` in main); the
  row / candidate pair is `IpcIvRankPair`, so both-null is unrepresentable. See
  [iv-rank-absence-reason-in-memory-run-state](../architecture/02-adrs/iv-rank-absence-reason-in-memory-run-state.md).
- **Unusable readings never gate:** only `fresh` and `aging` readings are fed to the
  engine, so `iv_rank_floor` is never applied to a stale, earnings-invalid or expired
  one — such a candidate ranks exactly as it would with no IVR at all, at the same
  `yieldPerDelta` and the same position. The muted value still reaches the trader on the
  row. See [ADR usable-ivr-only-reaches-the-engine](../architecture/02-adrs/usable-ivr-only-reaches-the-engine.md).
- **`ScreenerExclusion.code`:** the eight engine codes — `price_ceiling`, `iv_rank_floor`
  (added by US-67, positioned immediately after `price_ceiling` in the ordered registry),
  `earnings_in_window`, `dte_window`, `delta_unavailable`, `delta_band`,
  `open_interest`, `spread` — plus two chain-level codes, `no_options_listed` and
  `data_unavailable`. `reason` is a rendered human string that the renderer shows
  **verbatim** (e.g. `spread 22.23% exceeds 10%` — percents at up to 2dp, rounded up —
  or `no puts quoted in the 30–45 DTE window`, built from the criteria).
- **Outage vs empty:** `status: 'provider_unavailable'` always comes with `ranked: []`,
  `excluded: []`, and `quoteTimestamp: null` — the market-data-unavailable state US-66
  renders distinctly from an empty-but-successful screen (`status: 'ok'`, `ranked: []`).
  It covers both a mid-flight provider outage and a never-configured provider.
- **Error:** only the standard envelope row — `__root__` / `internal_error`. There is no
  request payload to validate, and every expected failure mode is modelled **inside** the
  success payload rather than thrown: a provider outage or unconfigured provider becomes
  `status: 'provider_unavailable'`, per-ticker provider failures become
  `data_unavailable` exclusions, and an IVR, calendar or per-ticker quote-fetch failure degrades to
  missing soft data (a snapshot, calendar or earnings read that fails becomes "unknown
  for everyone" rather than sinking the screen). `handleIpcCall` catches anything genuinely unexpected (e.g. a SQLite
  failure) into that row.
- **Source:** `src/main/ipc/screener.ts`, `src/main/services/screener.ts`
  (`screenWatchlistCandidates`), `src/main/core/screener.ts` (`screenTicker`,
  `rankCandidates`), `src/main/core/ivr-freshness.ts` (`assessIvRank`),
  `src/main/services/iv-rank-lookup.ts` (`readIvRankLookup`, `absenceFor`, `lookupOf` — us-121, replacing `getAssessedIvrByUnderlying`),
  `src/main/services/iv-history-read.ts` (`readIvMetricsByUnderlying`), `src/main/services/iv-run-state.ts`,
  `src/main/services/trading-calendar-store.ts` (`readTradingCalendar`),
  `src/preload/index.ts`

### `screener:get-criteria`

- **Purpose:** return the trader's persisted screening criteria, falling back to the shipped
  defaults when nothing has been saved or the stored document is unreadable.
- **Request:** none — no payload, therefore no Zod request schema, matching `screener:results`.
- **Response (success):** `{ ok: true, criteria }` where `criteria` is the full stored
  `ScreeningCriteria`: `deltaMin` / `deltaMax` (string), `dteMin` / `dteMax` /
  `minOpenInterest` (number), `maxSpreadPercent` / `maxSpreadAbsolute` (string),
  `maxUnderlyingPrice` / `minIvRank` (`string | null`, `null` = that optional filter is off),
  and `earningsHandling` (`'exclude' | 'flag'`).
- **Never absent, never partial:** an unsaved, missing, corrupt, schema-invalid, or
  internally-inconsistent document all resolve to the whole `DEFAULT_SCREENING_CRITERIA`
  rather than to a half-merged object.
- **Error:** only `__root__` / `internal_error`. There is no payload to reject, and every
  storage failure mode degrades to the defaults rather than erroring.
- **Source:** `src/main/ipc/screener.ts`, `src/main/services/screening-criteria.ts`
  (`getScreeningCriteria`), `src/preload/index.ts`

### `screener:save-criteria`

- **Purpose:** validate and persist a full replacement set of screening criteria, returning
  the stored document so the renderer renders persisted truth rather than form state.
- **Request:** `SaveScreeningCriteriaPayloadSchema` (`src/main/schemas.ts`). Identical to the
  `criteria` shape above **minus `maxSpreadAbsolute`** — the sheet has no input for it and the
  service supplies it from the defaults. `deltaMin` / `deltaMax` `'0.01'`–`'0.99'`; `dteMin` /
  `dteMax` integers 1–365; `minOpenInterest` integer ≥ 0; `maxSpreadPercent` `'1'`–`'50'`;
  `maxUnderlyingPrice` `> 0` when non-null; `minIvRank` `'0'`–`'100'` when non-null.
- **Response (success):** `{ ok: true, criteria }` — identical in shape to
  `screener:get-criteria`, so both feed one renderer type and one form `reset`.
- **Errors:** per-field `out_of_range` rows for each bound, plus `inverted_band` on `deltaMax`
  (`Minimum delta must be less than maximum delta`) and on `dteMax`
  (`Minimum DTE must be less than maximum DTE`). Every message is pinned verbatim by an e2e
  test. A rejected payload persists **nothing** — validation runs before the single
  `appSettings.set`, so the results behind the sheet are unchanged.
- **Note on `code`:** per-field bounds are enforced twice, at the Zod boundary and again in the
  service. Zod parses first and `handleIpcCall` maps a Zod issue's `code` verbatim, so a bound
  caught at the boundary reaches the renderer as `custom` rather than `out_of_range`; only the
  service's `ValidationError` path emits `out_of_range` literally. The two `inverted_band` rows
  are service-only (Zod v4 cannot emit a custom issue code) and always carry that exact code.
  `field` and `message` are identical on both paths, and the sheet binds errors by `field` — so
  a consumer must not switch on `out_of_range`.
- **Source:** `src/main/ipc/screener.ts`, `src/main/schemas.ts`,
  `src/main/services/screening-criteria.ts` (`saveScreeningCriteria`),
  `src/main/core/screening-criteria.ts` (bounds and messages), `src/preload/index.ts`

<!-- /generated -->

<!-- Hand-written sections below this line are preserved across regeneration. -->
