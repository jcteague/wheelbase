# Zod Schemas

<!-- generated:from us-2,us-4,us-5,us-6,us-7,us-8,us-9,us-10,us-11,us-12,us-13,us-14,us-15,us-32,us-33,us-35,us-37,us-44,us-101,us-103,us-104,us-105,us-115,us-119,us-120,us-111,us-127,us-128 -->

## Overview

Every IPC payload that crosses the renderer → main boundary is validated by a Zod schema in `src/main/schemas.ts`. The matching `z.infer<typeof ...>` TypeScript type is exported alongside each schema so the handler, the service function, and the renderer adapter all bind to the same shape. The schema lives in main (it is the source of truth); the renderer learns the field names through the adapter's snake_case → camelCase mapping documented in [IPC handlers](./ipc-handlers.md), then re-parses nothing on its own — the main-process handler is the only place validation runs.

Validation discipline is centralised. Every mutating position handler is registered via `registerParsedPositionHandler(channel, errLabel, schema, service)` (a private helper in `src/main/ipc/positions.ts`, built on top of the shared `handleIpcCall` from `src/main/ipc/utils.ts`), which performs `schema.safeParse(raw)` → on failure, returns `{ ok: false, errors: [...zodIssue.path / zodIssue.code / zodIssue.message] }`; on success, calls the service with the parsed payload and wraps the result in `{ ok: true, ...result }`. The helper also catches `ValidationError` thrown by lifecycle engines (mapped to `{ field, code, message }` shape) and any uncaught error (returned as `__root__` / `internal_error`). This means handler files contain no Zod boilerplate — just `registerParsedPositionHandler('positions:close-csp', 'positions_close_csp_unhandled_error', CloseCspPayloadSchema, closeCspPosition)`.

Three classes of types are catalogued below: **core enums** (the discriminator values used throughout the wheel lifecycle), **payload schemas** (one `z.object({...})` per mutating IPC handler), and **result interfaces** (the record shapes returned in IPC responses). Result interfaces are TypeScript `interface`s rather than Zod schemas — they are produced by services, not parsed from input — but they live in `src/main/schemas.ts` alongside the payload schemas because both halves of the IPC contract belong together. A small set of shared helper schemas — `PositionIdSchema = z.string().uuid()` (extracted during the us-10 refactor pass), `RollPayloadBaseSchema` and `RollResultBase` (extracted during the us-14 refactor pass when the CC roll proved field-for-field identical to the CSP roll), and the `IsoDateRegex` / `IsoDateMessage` constants — are reused across payload schemas rather than re-declared.

**Renderer form schemas (us-101).** The PMCC entry form is the first place a renderer schema deliberately **mirrors** a main-process engine rather than just shaping form input: `pmccEntrySchema(today)` in `src/renderer/src/schemas/pmcc-entry.ts` repeats the engine's cross-leg rules with the same messages and dotted paths so the form rejects before the IPC round-trip, while `openPmcc` in `src/main/core/lifecycle.ts` stays the authority at the boundary. See the [renderer PMCC entry schema](#renderer-pmcc-entry-schema--pmccentryschematoday) below and the [PMCC validation ADR](../architecture/02-adrs/pmcc-validation-pure-engine-mirrored-by-form-schema.md).

**Dev-only test seam (us-103).** `src/main/schemas.ts` now ends with a dev-only section for payloads accepted only under `NODE_ENV === 'test'` — today `TestPmccLegEventPayloadSchema`, which lets e2e tests seed PMCC leg events that no production flow writes yet. See [`TestPmccLegEventPayloadSchema`](#dev-only-testpmcclegeventpayloadschema). Driven by [us-103 — PMCC cost-basis ledger](../features/us-103-pmcc-cost-basis.md).

**Shared rule functions instead of mirrored rules (us-104).** The PMCC short-call roll goes one step past us-101's mirroring: the roll form schema `rollPmccShortCallSchema(ctx)` does not re-spell the engine's date and no-change rules — its `superRefine` calls the same pure `pmccShortRollIssues` from `src/main/core/pmcc-rules.ts` that the `rollPmccShortCall` engine throws from, so codes, messages and field paths have one home. On the main side the roll payload reuses the wheel rolls' base (`RollPmccShortCallPayloadSchema = RollPayloadBaseSchema.extend({ fillDate: IsoDateSchema.optional() })`) and the result reuses a now-generic `RollResultBase<Phase>`. See [us-104 — Roll a PMCC short call](../features/us-104-roll-pmcc-short-call.md).

**One ordered rule list per PMCC roll (us-105).** The LEAPS roll follows the same pattern with `pmccLeapsRollIssues` (fill date on/before the LEAPS expiration and on/after the position's last recorded event, US-102's long-side comparator, strike below the open short, expiration after fill, no-change), consumed by both `rollPmccLeaps` and the renderer's `rollPmccLeapsSchema(ctx)`, whose context `{ currentLeaps, openShort, lastEventDate }` is `PmccLeapsRollContext` (`lastEventDate` from the pure `latestFillDate(legs)`). Its payload is **not** derived from `RollPayloadBaseSchema` — a LEAPS roll's money is proceeds and a debit, not a cost to close and a premium — and its result widens the roll base to carry the leg-pair direction: `RollLegPair<From, To>` and `RollResultBase<Phase, From, To>`, with `RollPmccLeapsResult extends RollResultBase<'PMCC_OPEN', 'SELL', 'BUY'>` and `ledger: PmccLedgerWithStrike`. See [us-105 — Roll the PMCC LEAPS](../features/us-105-roll-pmcc-leaps.md).

**Types-only payload, engine-owned ranges (us-115).** `SellPmccShortPayloadSchema` checks only types and ISO dates — `contracts`, `strike`, `fillPrice` and `fees` are bare `z.number()`, with no `.positive()` / `.int()` — so a bypassed `0` fill price or `0` contracts comes back with the AC's domain message on the right field from the `sellPmccShort` engine instead of a Zod message (the pattern `CreatePmccPositionPayloadSchema` set). Money still crosses as numbers formatted with `money4` in the service; the story's "4-dp strings" note was rejected so the PMCC surface keeps one convention. The renderer's `sellPmccShortSchema(ctx)` runs the same pure `pmccSubsequentShortIssues` as the engine. See [us-115 — Sell a subsequent PMCC short call](../features/us-115-sell-subsequent-pmcc-short-call.md).

**One map pairs each retirement with its leg and snapshot (us-119).** The two short-call retirement payloads follow us-115's types-only rule (`ClosePmccShortPayloadSchema`'s cost and fees are bare `z.number()`, so a bypassed `0` cost gets the engine's `Cost to close must be greater than zero`). On the result side, `PMCC_SHORT_RETIREMENT` in `src/main/schemas.ts` is the single place an outcome (`EXPIRED` / `CLOSED`) is paired with its leg role, leg action and snapshot trigger. `ExpirePmccShortResult` and `ClosePmccShortResult` are both one generic, `RetirePmccShortResult<O>`, whose leg and snapshot are typed by indexing that map, so an expiry can never be typed with a `BUY` leg or a `PMCC_SHORT_CLOSED` snapshot. The renderer's `closePmccShortSchema(context)` runs the engine's `pmccShortCloseIssues`. See [us-119 — Retire the PMCC short call](../features/us-119-retire-pmcc-short-call.md).

**Closing a PMCC is a terminal phase plus a settlement leg (us-120).** `PMCC_CLOSED` joins `WheelPhase`, `PMCC_LEAPS_CLOSED` joins `PmccTriggerEvent` (with `PmccTerminalTriggerEvent` naming it), and `LEAPS_CLOSE` gets its first production writer, typed as `PmccSettlementLegRole` so the type system separates the one leg that settles the PMCC from the legs that make up its basis (`PmccBasisLegRole`). `ClosePmccPayloadSchema` keeps us-115's types-only rule: `salePricePerShare` and `fees` are bare `z.number()`, so a bypassed `0` sale gets the engine's `Sale price must be greater than zero`. `ClosePmccPositionResult` carries the closed position, the `LEAPS_CLOSE` leg, the terminal snapshot with its `finalPnl`, the settlement and the ledger. `appendPmccSnapshot` now types `finalPnl` per trigger: required on the terminal trigger, absent on every other. See [us-120 — Close a PMCC by selling the LEAPS](../features/us-120-close-pmcc-position.md).

**One map pairs each assignment settlement with its outcome (us-111).** `AssignPmccShortPayloadSchema` is a discriminated union on `settlement` (`PmccAssignmentSettlement`: `EXERCISE` / `SELL_AND_COVER` / `COVER_AND_KEEP`), so each member carries only the fields its settlement reads, and a sell and cover with no sale price fails at the boundary. It keeps us-115's types-only rule: prices and fees are bare `z.number()`. `PMCC_ASSIGNMENT_SETTLEMENT` in `src/main/schemas.ts` pairs each settlement with whether it closes, its phase, its snapshot trigger (`PMCC_ASSIGNMENT_CLOSED` / `PMCC_SHORT_ASSIGNED`, both new in `PmccTriggerEvent`) and its LEAPS role. `PMCC_ASSIGNMENT_READS` in `src/main/core/pmcc-rules.ts` says which inputs each settlement reads, and is checked against the payload union. `AssignPmccShortPositionResult` is discriminated on `settlement` too. See [us-111 — Record a PMCC short call assignment](../features/us-111-pmcc-short-call-assignment.md).

**The covered-call roll shares the engine's fill-date rule (us-127).** `RollCcPayloadSchema` no longer equals the roll base: it extends it with `fillDate: IsoDateSchema.optional()`, because the roll's fill-date window compares ISO days as strings. The renderer's Roll Covered Call form schema, `rollCcSchema(ctx)` in `src/renderer/src/schemas/roll-cc.ts`, follows the us-104 pattern: its `superRefine` calls the engine's own `ccRollFillDateIssues` (`src/main/core/fill-date-window.ts`) instead of repeating the rule. See [us-127 — Covered-call roll fill-date window](../features/us-127-cc-roll-fill-date-window.md).

**No schema carries `today` (us-128).** A blank fill, assignment or settlement date is defaulted by the service to the `{ today }` its handler passes in — the Eastern day of the injected clock (`ServiceToday` in `src/main/dates.ts`) — and "not in the future" is judged against the same day. `registerParsedPositionHandler` supplies it as a fourth argument after the parsed payload and no longer takes `db`. No payload schema changed for this. See [us-128 — One clock for today and DTE](../features/us-128-one-clock-for-today-and-dte.md).

<!-- /generated -->

<!-- generated:from us-2,us-4,us-5,us-6,us-7,us-8,us-9,us-10,us-11,us-12,us-13,us-14,us-15,us-32,us-33,us-35,us-37,us-101,us-103,us-115,us-119,us-120,us-111 -->

## Core enums

The discriminators that drive the wheel and PMCC lifecycles. They live in `src/main/core/types.ts` (except `TriggerEvent` / `PmccTriggerEvent`, which live in `src/main/schemas.ts`); the schemas import them rather than re-declaring.

### `WheelPhase`

The lifecycle state of a wheel. Values used across the extracted plans: `CSP_OPEN`, `CSP_CLOSED_PROFIT`, `CSP_CLOSED_LOSS`, `HOLDING_SHARES`, `CC_OPEN`, `WHEEL_COMPLETE`. The lifecycle engine (`src/main/core/lifecycle.ts`) is the sole authority on legal transitions; every handler that accepts a position ID validates `currentPhase` against the expected value and rejects mismatches with `field: '__phase__' / code: 'invalid_phase'`. `WHEEL_COMPLETE` is terminal — it is reached by CSP expiry (us-5) and by call-away (us-10), and no further transitions are valid from it.

**PMCC phases (us-101).** `PMCC_OPEN` (LEAPS + short call open) is added to the shared enum — the first phase of a `strategyType: 'PMCC'` position, produced only by `openPmcc`. The `PMCC_` prefix keeps wheel-only SQL filters (`phase IN ('CSP_OPEN','CC_OPEN')`) correct by construction. `PMCC_CLOSED` was reserved by name here and is **added by us-120** (below). **(us-115)** `PMCC_LEAPS_ONLY` is no longer reserved: US-115 decided that `PMCC_OPEN` stays the only open PMCC phase and that "LEAPS open · no short call" vs "LEAPS + short call open" is derived from the open legs (`pmccOpenLegs`, renderer label `pmccCoverageLabel`), not stored — a phase would have meant migrating every PMCC row and a phase write in US-104/105/119 for a fact the legs already carry. **(us-119)** Retiring the short writes no phase either: after `positions:expire-pmcc-short` or `positions:close-pmcc-short` the position stays `PMCC_OPEN` with `pmccOpenLegs.short === null` — see [us-119 — Retire the PMCC short call](../features/us-119-retire-pmcc-short-call.md). **(us-120)** `PMCC_CLOSED` is added as the PMCC's terminal phase, written only by `positions:close-pmcc` together with `status: 'CLOSED'` and `closed_date`; the US-111 assignment close will reuse it. `src/main/core/types.ts` now names the slices: `PmccPhase = Extract<WheelPhase, 'PMCC_OPEN' | 'PMCC_CLOSED'>`, `PmccOpenPhase` and `PmccClosedPhase`, and `requirePmccOpenPhase` asserts `currentPhase is PmccOpenPhase`. The renderer's `WheelPhase` mirror in `src/renderer/src/api/positions.ts` gains the same value. `phase` has no SQL CHECK, so no migration — see [us-120 — Close a PMCC by selling the LEAPS](../features/us-120-close-pmcc-position.md). The strategy itself is `StrategyType = z.enum(['WHEEL', 'PMCC'])` in `src/main/core/types.ts`. Driven by [us-101 — Open a PMCC position](../features/us-101-open-pmcc-position.md); see the [phase and leg-role names ADR](../architecture/02-adrs/pmcc-phase-and-leg-role-names.md).

### `WheelStatus`

`'ACTIVE' | 'CLOSED'`. Tracks whether the position is being actively managed. `CLOSED` is set when the wheel finishes (`WHEEL_COMPLETE` after CSP expiry or call-away, or `CSP_CLOSED_PROFIT|LOSS` after an early CSP close). Assignment, CC open, CC close-early, and CC expire all keep `status: 'ACTIVE'` because the wheel is still in flight.

### `LegRole`

The role each leg plays in the wheel history. Wheel values: `CSP_OPEN`, `CSP_CLOSE`, `ROLL_FROM`, `ROLL_TO`, `CC_OPEN`, `CC_CLOSE`, `CC_EXPIRED`, `CALLED_AWAY`, `EXPIRE`, `ASSIGN`; the six PMCC values are below. us-11 added `CC_EXPIRED` and `CALLED_AWAY` so terminal CC events render with their own row labels and annotations in the leg-history table — `expire-cc-position.ts` now persists `CC_EXPIRED` (was generic `EXPIRE`) and `record-call-away-position.ts` now persists `CALLED_AWAY` (was generic `CC_CLOSE`). Active-leg resolution is phase-aware (`CSP_OPEN → CSP_OPEN|ROLL_TO`, `CC_OPEN → CC_OPEN|ROLL_TO`) so the most recent roll's `ROLL_TO` leg becomes the effective open leg. us-13 (planned) widens the position-list active-leg subquery to include `ROLL_TO` as well — see `list-positions.ts` note in the [IPC handlers](./ipc-handlers.md) page.

**PMCC leg roles (us-101, us-103).** `LEAPS_OPEN` (`BUY` / `CALL`) and `SHORT_CALL_OPEN` (`SELL` / `CALL`) are the two roles `createPmccPosition` writes (us-101). us-103 added the four roles us-101 had only reserved — `LEAPS_CLOSE`, `SHORT_CALL_CLOSE`, `SHORT_CALL_EXPIRED`, `SHORT_CALL_ASSIGNED` — because the PMCC ledger is the first code that must _consume_ every PMCC role, even though later Epic 09 stories are the ones that _write_ them. **(us-115)** `positions:sell-pmcc-short` writes a second, post-entry `SHORT_CALL_OPEN` (each one starts a new cycle); no role was added. **(us-119)** `positions:expire-pmcc-short` and `positions:close-pmcc-short` are the first production writers of `SHORT_CALL_EXPIRED` (`EXPIRE`) and `SHORT_CALL_CLOSE` (`BUY`); no role was added, and the wheel's `CC_EXPIRED` / `CC_CLOSE` are not reused. The role and action per retirement come from [`PMCC_SHORT_RETIREMENT`](#pmcc_short_retirement). **(us-120)** `positions:close-pmcc` is the first production writer of `LEAPS_CLOSE` (`SELL` / `CALL`); no role was added. It is a settlement leg, not a basis leg — see [`PmccLegRole`](#pmcclegrole--ispmcclegrole). **(us-111)** `positions:assign-pmcc-short` is the first production writer of `SHORT_CALL_ASSIGNED`, and adds two roles: `LEAPS_EXERCISED` (`EXERCISE` / `CALL`) and `ASSIGNMENT_COVER` (`BUY` / `STOCK`). Both are settlement legs; the role per settlement comes from [`PMCC_ASSIGNMENT_SETTLEMENT`](#assignpmccshortpayloadschema). The renderer's `LEG_ROLE_LABEL` gains `Short call assigned`, `LEAPS sold to close`, `LEAPS exercised` and `Shares bought to deliver`. `LegRole` has no SQL CHECK, so no migration. Driven by [us-101 — Open a PMCC position](../features/us-101-open-pmcc-position.md) and [us-103 — PMCC cost-basis ledger](../features/us-103-pmcc-cost-basis.md); see the [phase and leg-role names ADR](../architecture/02-adrs/pmcc-phase-and-leg-role-names.md).

### `PmccLegRole` / `isPmccLegRole`

The PMCC slice of `LegRole`, in `src/main/core/types.ts` (us-103). Both are derived from one module-private list, `PMCC_LEG_ROLE_VALUES … as const satisfies readonly LegRole[]`: the type is that tuple's element union, and `isPmccLegRole(role): role is PmccLegRole` checks a `Set` built from it — so type and runtime guard cannot drift, and a misspelt role is a compile error. The ledger service keys an exhaustive `Record<PmccLegRole, PmccLedgerSide>` on it (`LEAPS_*` → `LONG`, `SHORT_CALL_*` → `SHORT`), so adding a PMCC role without a ledger side fails typecheck. Driven by [us-103 — PMCC cost-basis ledger](../features/us-103-pmcc-cost-basis.md).

**(us-120) Settlement and basis slices.** `src/main/core/types.ts` splits `PmccLegRole` in two: `PmccSettlementLegRole = Extract<PmccLegRole, 'LEAPS_CLOSE'>` (the leg that settles the PMCC and contributes nothing to its basis) and `PmccBasisLegRole = Exclude<PmccLegRole, PmccSettlementLegRole>` (the other five roles). `isPmccBasisLegRole(role): role is PmccBasisLegRole` is the runtime guard. The ledger's side map is now `Record<PmccBasisLegRole, PmccLedgerSide>`, so `LEAPS_CLOSE` has no side and cannot be given one by accident. **(us-111)** The settlement roles now come from one exported list, `PMCC_SETTLEMENT_ROLE_VALUES = ['LEAPS_CLOSE', 'LEAPS_EXERCISED', 'ASSIGNMENT_COVER']`, with `PmccSettlementLegRole` derived from it and a runtime guard `isPmccSettlementLegRole`. `isPmccBasisLegRole` is `isPmccLegRole && !isPmccSettlementLegRole`. The basis roles are unchanged. See the [contributions ADR](../architecture/02-adrs/pmcc-contributions-by-role-and-action.md) and [us-120](../features/us-120-close-pmcc-position.md).

### `TriggerEvent` / `PmccTriggerEvent`

`TriggerEvent` names the event that wrote a `cost_basis_snapshots` row. Since us-103 it is `TriggerEvent = WheelTriggerEvent | PmccTriggerEvent` in `src/main/schemas.ts`:

- **`WheelTriggerEvent`** (module-private TypeScript union) — the eight wheel values: `CSP_OPEN`, `CSP_CLOSE`, `CSP_EXPIRE`, `CSP_ASSIGN`, `CSP_ROLL`, `CC_OPEN`, `CC_ROLL`, `CALL_AWAY`.
- **`PmccTriggerEvent`** — a `z.enum` exported both as the Zod enum and as its `z.infer` type, with nine values: `PMCC_OPEN` (added by us-101, moved here from the old flat union), `PMCC_SHORT_OPEN`, `PMCC_SHORT_EXPIRED`, `PMCC_SHORT_CLOSED`, `PMCC_SHORT_ROLL`, `PMCC_LEAPS_ROLL`, **(us-120)** `PMCC_LEAPS_CLOSED`, and **(us-111)** `PMCC_ASSIGNMENT_CLOSED` and `PMCC_SHORT_ASSIGNED`. One list serves the snapshot writer's parameter type (`appendPmccSnapshot<T extends PmccTriggerEvent>`), the dev-only test payload schema, and `TriggerEvent`. us-103 owns the whole PMCC vocabulary up front so later stories pass a name (US-104 passes `'PMCC_SHORT_ROLL'`; **us-115** passes `'PMCC_SHORT_OPEN'`, its first production writer — before that only the dev-only seam wrote it; **us-119** passes `'PMCC_SHORT_EXPIRED'` / `'PMCC_SHORT_CLOSED'`, likewise their first production writers, through `PMCC_SHORT_RETIREMENT`) rather than coining one — per-consumer coining would drift in a column with no CHECK. **(us-120)** `PMCC_LEAPS_CLOSED` is the one value us-103 did not reserve; us-120 adds it as the trigger of the PMCC's terminal snapshot, written by `closePmccPosition`. `PmccTerminalTriggerEvent = Extract<PmccTriggerEvent, 'PMCC_LEAPS_CLOSED' | 'PMCC_ASSIGNMENT_CLOSED'>` names the triggers that close a PMCC; `appendPmccSnapshot` requires a `finalPnl` for exactly these (see [`AppendPmccSnapshotResult`](#building-block-records)). **(us-111)** `PMCC_ASSIGNMENT_CLOSED` is the terminal trigger of an exercise or a sell and cover. `PMCC_SHORT_ASSIGNED` is the cover-and-keep snapshot and is not terminal, so it takes no `finalPnl`. Both are written by `assignPmccShortPosition` through `PMCC_ASSIGNMENT_SETTLEMENT`.

`TriggerEvent` is a strict superset of its pre-us-103 value set. The value set is the contract; the column is unconstrained TEXT (see [schema/tables](../schema/tables.md)). Driven by [us-101](../features/us-101-open-pmcc-position.md) and [us-103 — PMCC cost-basis ledger](../features/us-103-pmcc-cost-basis.md).

### `LegAction`

```typescript
const LEG_ACTION_VALUES = ['SELL', 'BUY', 'EXPIRE', 'ASSIGN', 'EXERCISE'] as const // module-private
export const LegAction = z.enum(LEG_ACTION_VALUES)
export type LegAction = z.infer<typeof LegAction>
```

History: started as `z.enum(['SELL', 'BUY'])`. us-5 added `'EXPIRE'` for worthless-expiration legs (where there is no buy or sell — the option just disappears). us-6 added `'ASSIGN'` for broker-initiated stock delivery. us-10 added `'EXERCISE'` for the CC_CLOSE leg created when shares are called away — distinct from a market `BUY` because the trader did not buy back the contract, the contract was exercised against them. The us-10 refactor pass also extracted the underlying tuple into the `LEG_ACTION_VALUES` constant so the enabled action set is explicit. All extensions are type-only changes; the `legs.action` column has no CHECK constraint so no migration was ever required.

### `InstrumentType`

```typescript
export const InstrumentType = z.enum(['PUT', 'CALL', 'STOCK'])
export type InstrumentType = z.infer<typeof InstrumentType>
```

**Rename history.** Originally `OptionType = z.enum(['PUT', 'CALL'])`. us-6 renamed the enum to `InstrumentType` and added `'STOCK'` so the same `legs` table could carry the stock-holding event marker emitted on assignment. The DB column was renamed `option_type → instrument_type` via `migrations/003_rename_option_type_to_instrument_type.sql`, and the CHECK constraint was expanded to `instrument_type IN ('PUT', 'CALL', 'STOCK')`. Every IPC handler that returns a leg now uses the field name `instrumentType`; older plan extracts that still reference `optionType` are stale (see the IPC handlers page for the canonical post-rename shapes).

<!-- /generated -->

<!-- generated:from us-4,us-5,us-6,us-7,us-8,us-9,us-10,us-12,us-13,us-14,us-32,us-33,us-44,us-57-58,us-121,us-101,us-103,us-104,us-105,us-115,us-119,us-120,us-111,us-127,us-128 -->

## Payload schemas

One `z.object({...})` per mutating IPC handler. Each schema exports a matching `z.infer<>` type. All live in `src/main/schemas.ts`. The corresponding handler is documented in [IPC handlers](./ipc-handlers.md); only the schema shape is reproduced here.

### Shared roll base — `RollPayloadBaseSchema`

```typescript
export const IsoDateRegex = /^\d{4}-\d{2}-\d{2}$/
export const IsoDateMessage = 'Must be a valid date (YYYY-MM-DD)'

// module-private
const RollPayloadBaseSchema = z.object({
  positionId: PositionIdSchema,
  costToClosePerContract: z.number().positive(),
  newPremiumPerContract: z.number().positive(),
  newExpiration: IsoDateSchema,
  newStrike: z.number().positive().optional(),
  fillDate: z.string().optional()
})
```

Extracted during the us-14 refactor pass after `RollCspPayloadSchema` and `RollCcPayloadSchema` proved field-for-field identical. `RollCspPayloadSchema` is assigned from this base and, since us-127, `RollCcPayloadSchema` extends it; the divergence between the two roll flows lives entirely in the lifecycle engine (expiration `>` vs `>=`, no-change guard on CC) and in the service layer. The `IsoDateRegex` / `IsoDateMessage` constants are also exported standalone for reuse in any future date-shaped payload field. The base is module-private; consumers import the per-channel schemas. Its `fillDate` stays a bare optional string, which only the CSP roll still uses as is — us-104's PMCC roll and us-127's covered-call roll each tighten it in their own `.extend()` (see [`RollPmccShortCallPayloadSchema`](#rollpmccshortcallpayloadschema) and [`RollCcPayloadSchema`](#rollccpayloadschema)).

### `CloseCspPayloadSchema`

```typescript
export const CloseCspPayloadSchema = z.object({
  positionId: z.string().uuid(),
  closePricePerContract: z.number().positive(),
  fillDate: z.string().optional()
})
export type CloseCspPayload = z.infer<typeof CloseCspPayloadSchema>
```

`fillDate` is `YYYY-MM-DD`; when omitted the service defaults it to the `today` its handler passes in, the Eastern day of the injected clock (us-128; see [us-128 — One clock for today and DTE](../features/us-128-one-clock-for-today-and-dte.md)). Bound to `positions:close-csp`. Driven by [us-4 — Close a CSP early](../features/us-4-close-csp.md).

### `ExpireCspPayloadSchema`

```typescript
export const ExpireCspPayloadSchema = z.object({
  positionId: z.string().uuid(),
  expirationDateOverride: z.string().optional()
})
export type ExpireCspPayload = z.infer<typeof ExpireCspPayloadSchema>
```

`expirationDateOverride` is rarely used in production — it exists so tests can bypass the system clock for the `referenceDate >= expirationDate` guard. Bound to `positions:expire-csp`. Driven by [us-5 — Record CSP expiration](../features/us-5-record-csp-expiration.md).

### `AssignCspPayloadSchema`

```typescript
export const AssignCspPayloadSchema = z.object({
  positionId: z.string().uuid(),
  assignmentDate: z.string() // YYYY-MM-DD
})
export type AssignCspPayload = z.infer<typeof AssignCspPayloadSchema>
```

Future `assignmentDate` values are **accepted** by the schema and the service — the future-date warning ("This date is in the future — are you sure?") is rendered client-side only because some brokers post assignment details over the weekend with a forward-dated business day. Bound to `positions:assign-csp`. Driven by [us-6 — Record CSP assignment](../features/us-6-record-csp-assignment.md).

### `OpenCcPayloadSchema`

```typescript
export const OpenCcPayloadSchema = z.object({
  positionId: z.string().uuid(),
  strike: z.number().positive(),
  expiration: z.string(),
  contracts: z.number().int().positive(),
  premiumPerContract: z.number().positive(),
  fillDate: z.string().optional()
})
export type OpenCcPayload = z.infer<typeof OpenCcPayloadSchema>
```

`expiration` is `YYYY-MM-DD`. `fillDate` defaults to today when omitted. Schema-level checks cover positivity and the integer constraint on `contracts`; phase, the `contracts ≤ sharesHeld` rule, and the date bounds (`>=` assignment date, `<=` today) are enforced by the lifecycle engine, not the schema. Since us-128 `today` is the handler's Eastern day, and the `<=` today bound is actually enforced (the service used to compare the fill date with itself). Bound to `positions:open-cc`. Driven by [us-7 — Open a covered call](../features/us-7-open-covered-call.md).

### `CloseCcPayloadSchema`

```typescript
export const CloseCcPayloadSchema = z.object({
  positionId: z.string().uuid(),
  closePricePerContract: z.number().positive(),
  fillDate: z.string().optional() // YYYY-MM-DD; defaults to today
})
export type CloseCcPayload = z.infer<typeof CloseCcPayloadSchema>
```

Same shape as `CloseCspPayloadSchema` (the CSP and CC close flows take identical inputs); the difference is in the lifecycle engine and service. Bound to `positions:close-cc-early`. Driven by [us-8 — Close a covered call early](../features/us-8-close-cc-early.md).

### `ExpireCcPayloadSchema`

```typescript
export const ExpireCcPayloadSchema = z.object({
  positionId: z.string().uuid(),
  expirationDateOverride: z.string().optional() // YYYY-MM-DD
})
export type ExpireCcPayload = z.infer<typeof ExpireCcPayloadSchema>
```

Identical in shape to `ExpireCspPayloadSchema`. `expirationDateOverride` plays double duty in the service: it acts as both the `referenceDate` for the `too_early` guard AND the `recordedDate` used as the new leg's `fill_date`. When omitted, `referenceDate` defaults to today and `recordedDate` defaults to the active CC_OPEN leg's expiration. Bound to `positions:expire-cc`. Driven by [us-9 — Record CC expiring worthless](../features/us-9-record-cc-expiration.md).

### `RecordCallAwayPayloadSchema`

```typescript
export const RecordCallAwayPayloadSchema = z.object({
  positionId: PositionIdSchema // shared z.string().uuid()
})
export type RecordCallAwayPayload = z.infer<typeof RecordCallAwayPayloadSchema>
```

Single-field payload: the call-away service derives `fillDate = ccOpenLeg.expiration` and `fillPrice = ccOpenLeg.strike` from the active `CC_OPEN` leg rather than accepting them from the renderer (story technical notes — "the fill price is always the CC strike"). This was also the schema that introduced the shared `PositionIdSchema` helper during the us-10 refactor pass. Bound to `positions:record-call-away`. Driven by [us-10 — Record shares called away](../features/us-10-record-call-away.md).

### `RollCspPayloadSchema`

```typescript
export const RollCspPayloadSchema = RollPayloadBaseSchema // post-us-14: assigned, not redeclared
export type RollCspPayload = z.infer<typeof RollCspPayloadSchema>
```

The `newExpiration` regex was tightened from a bare `z.string()` during us-12 post-review fixes — non-`YYYY-MM-DD` formats (`"May 16, 2026"`, `"2026/05/16"`, empty string) now fail at schema parse rather than reaching the lifecycle engine. `newStrike` is optional and defaults to the current strike on the service side, supporting plain roll-out (same strike) without requiring the renderer to look up and forward the current value. The lifecycle engine separately enforces `newExpiration > currentExpiration`. Bound to `positions:roll-csp`. Driven by [us-12 — Roll an open CSP out](../features/us-12-roll-csp.md).

**Planned (us-13, not yet implemented):** the schema shape stays unchanged, but the lifecycle engine's expiration rule relaxes from strict `>` to allow same-expiration strike-only rolls. The new validation splits into two codes: `__root__ / no_change` ("Roll must change the expiration, strike, or both") when both strike and expiration are unchanged, and `newExpiration / must_not_be_earlier` ("New expiration must be after the current expiration") when `newExpiration < currentExpiration`. This enables the "Roll Down" / "Roll Up" labels alongside the existing "Roll Out" / "Roll Down & Out" / "Roll Up & Out". Driven by [us-13 — Roll a CSP down and out](../features/us-13-roll-csp-down-and-out.md).

### `RollCcPayloadSchema`

```typescript
export const RollCcPayloadSchema = RollPayloadBaseSchema.extend({
  fillDate: IsoDateSchema.optional() // us-127
})
export type RollCcPayload = z.infer<typeof RollCcPayloadSchema>
```

The same field names as `RollCspPayloadSchema`; the lifecycle semantics differ (the CC roll engine accepts `newExpiration >= currentExpiration` so "Roll Up" / "Roll Down" with the same expiration are legal, and rejects the case where both strike and expiration are unchanged with `__roll__ / no_change`). `newStrike` is optional and defaults to the current CC strike service-side. Bound to `positions:roll-cc`. Driven by [us-14 — Roll an open covered call](../features/us-14-roll-cc.md).

**us-127 — `fillDate` is an ISO day.** `fillDate` is still optional, but when present it must match `YYYY-MM-DD` (`IsoDateSchema`, message `Must be a valid date (YYYY-MM-DD)`); anything else fails at the boundary as `fillDate` / `invalid_format`. The engine's fill-date window compares ISO days as strings, so the value has to be one. A blank fill date is the handler's Eastern `today`, set in the service. The schema is derived from the base with `.extend()`, not redeclared, and `RollCspPayloadSchema` is untouched: the CSP roll's `fillDate` is still any optional string. The window itself (not before the open call was sold, not after it expired, not in the future) is not a schema rule; it belongs to the `rollCc` engine and `ccRollFillDateIssues`. Error table: [`positions:roll-cc`](./ipc-handlers.md#positionsroll-cc). Driven by [us-127 — Covered-call roll fill-date window](../features/us-127-cc-roll-fill-date-window.md).

### `RollPmccShortCallPayloadSchema`

```typescript
export const RollPmccShortCallPayloadSchema = RollPayloadBaseSchema.extend({
  fillDate: IsoDateSchema.optional()
})
export type RollPmccShortCallPayload = z.infer<typeof RollPmccShortCallPayloadSchema>
```

Same fields as the wheel roll schemas — `positionId`, `costToClosePerContract`, `newPremiumPerContract`, `newExpiration`, `newStrike?`, `fillDate?` — with money crossing the IPC as numbers, formatted to 4-dp strings in the service (the convention every roll channel and `positions:create-pmcc` already use). Only `fillDate` is tightened to `IsoDateSchema`, because the PMCC fill date drives the open-short replay order; us-104 left the wheel rolls' validation unchanged (us-127 later tightened `RollCcPayloadSchema` the same way). Zod guards shape and positivity (`.positive()` fires before the engine for `0`); every cross-field rule — open short present, fill not before the open short's fill, replacement expiring on/after the current short, before the LEAPS and after the fill, strike or expiration changed — belongs to the pure `rollPmccShortCall` engine and `pmccShortRollIssues`. Error table: [`positions:roll-pmcc-short`](./ipc-handlers.md#positionsroll-pmcc-short). Mirrored in the renderer as `RollPmccShortCallPayload = IpcPayload<'rollPmccShortCall'>`. Bound to `positions:roll-pmcc-short`. Driven by [us-104 — Roll a PMCC short call](../features/us-104-roll-pmcc-short-call.md).

### `RollPmccLeapsPayloadSchema`

```typescript
export const RollPmccLeapsPayloadSchema = z.object({
  positionId: PositionIdSchema,
  proceedsPerContract: z.number().positive(),
  replacementDebitPerContract: z.number().positive(),
  newExpiration: IsoDateSchema,
  newStrike: z.number().positive().optional(),
  fillDate: IsoDateSchema.optional()
})
export type RollPmccLeapsPayload = z.infer<typeof RollPmccLeapsPayloadSchema>
```

Its own `z.object`, deliberately **not** `RollPayloadBaseSchema`: a LEAPS roll sells the long call to close and buys the replacement, so the money fields are named for what they are (`proceedsPerContract`, `replacementDebitPerContract`) and the AC's field-level errors land beside the right inputs. Money crosses the IPC as numbers, formatted to 4 dp in the service. `fillDate` is ISO-checked, as on the PMCC short roll, because it orders legs in the open-leg replay. Zod guards shape and positivity; every cross-field rule — fill date within the current LEAPS' life, replacement outlasting the open short, strike below it, expiring after the fill, strike or expiration changed — belongs to `rollPmccLeaps` and `pmccLeapsRollIssues`. `newStrike` defaults service-side to the open LEAPS strike. Error table: [`positions:roll-pmcc-leaps`](./ipc-handlers.md#positionsroll-pmcc-leaps). Mirrored in the renderer as `RollPmccLeapsPayload = IpcPayload<'rollPmccLeaps'>`. Bound to `positions:roll-pmcc-leaps`. Driven by [us-105 — Roll the PMCC LEAPS](../features/us-105-roll-pmcc-leaps.md).

### `SellPmccShortPayloadSchema`

```typescript
export const SellPmccShortPayloadSchema = z.object({
  positionId: PositionIdSchema,
  strike: z.number(),
  expiration: IsoDateSchema,
  contracts: z.number(), // 1..LEAPS contracts — the engine's rule, not Zod's
  fillPrice: z.number(), // actual sale price per share
  fillDate: IsoDateSchema.optional(), // defaults to the Eastern calendar day of the request
  fees: z.number().default(0) // total fees for the sale
})
export type SellPmccShortPayload = z.infer<typeof SellPmccShortPayloadSchema>
```

The payload IS the contract, so the field set is listed. Its own `z.object`, not `RollPayloadBaseSchema` — a sale has no cost to close. Zod guards **only types and the two ISO dates**: unlike the roll schemas there is no `.positive()` or `.int()`, so `0` contracts or a `0` fill price reaches the engine and is rejected with its domain message (`Contracts must be a positive whole number.` / `Actual fill price must be greater than zero.`) on the right field. Every rule — phase, no open short, positive whole contracts at most the LEAPS count, fill not in the future and not before the binding floor, expiration unexpired, after the fill and before the live LEAPS, strike above the LEAPS — belongs to the pure `sellPmccShort` engine and `pmccSubsequentShortIssues`. Nothing about the LEAPS is in the payload; the service reads it from the stored legs. Money is formatted with `money4` in the service. Error table: [`positions:sell-pmcc-short`](./ipc-handlers.md#positionssell-pmcc-short). Preload `window.api.sellPmccShort` typed with `SellPmccShortPayload`. Bound to `positions:sell-pmcc-short`. Driven by [us-115 — Sell a subsequent PMCC short call](../features/us-115-sell-subsequent-pmcc-short-call.md).

### `ExpirePmccShortPayloadSchema`

```typescript
export const ExpirePmccShortPayloadSchema = z.object({ positionId: PositionIdSchema })
export type ExpirePmccShortPayload = z.infer<typeof ExpirePmccShortPayloadSchema>
```

No date crosses the IPC: an expiration is always recorded on the contract's own expiration day, and the "has it passed?" check is judged against the handler's Eastern `today`, not a payload field (unlike the wheel's `ExpireCcPayloadSchema.expirationDateOverride`). Every rule — phase, an open short to retire, `today` strictly after the expiration — belongs to the pure `expirePmccShort` engine. Result: [`ExpirePmccShortResult`](#expirepmccshortresult--closepmccshortresult). Error table: [`positions:expire-pmcc-short`](./ipc-handlers.md#positionsexpire-pmcc-short). Bound to `positions:expire-pmcc-short`. Driven by [us-119 — Retire the PMCC short call](../features/us-119-retire-pmcc-short-call.md).

### `ClosePmccShortPayloadSchema`

```typescript
export const ClosePmccShortPayloadSchema = z.object({
  positionId: PositionIdSchema,
  costToClosePerContract: z.number(), // per-share buyback price
  fillDate: IsoDateSchema.optional(), // defaults to the service's Eastern `today`
  fees: z.number().optional() // total fees for the buyback; defaults to 0 in the service
})
export type ClosePmccShortPayload = z.infer<typeof ClosePmccShortPayloadSchema>
```

The payload IS the contract, so the field set is listed. Zod guards **only types and the ISO date**: no `.positive()` on the cost and no `.nonnegative()` on the fees, so a bypassed `0` or a negative fee reaches the `closePmccShortEarly` engine and comes back with the AC's message (`Cost to close must be greater than zero` / `Fees cannot be negative.`) rather than Zod's. `costToClosePerContract` keeps US-104's roll-payload name although it is per share (the codebase's name for the per-share premium column), so `useRollSheetSubmit` routes a server error to the input of the same name. Money crosses as numbers and is formatted with `money4` in the service. The fill-date window (not before the short was sold, not after its expiration, not in the future) is `pmccShortCloseIssues`. Result: [`ClosePmccShortResult`](#expirepmccshortresult--closepmccshortresult). Error table: [`positions:close-pmcc-short`](./ipc-handlers.md#positionsclose-pmcc-short). Bound to `positions:close-pmcc-short`. Driven by [us-119 — Retire the PMCC short call](../features/us-119-retire-pmcc-short-call.md).

### `ClosePmccPayloadSchema`

```typescript
export const ClosePmccPayloadSchema = z.object({
  positionId: PositionIdSchema,
  salePricePerShare: z.number(),
  fillDate: IsoDateSchema.optional(),
  fees: z.number().optional()
})
export type ClosePmccPayload = z.infer<typeof ClosePmccPayloadSchema>
```

The payload IS the contract, so the field set is listed. `salePricePerShare` is the LEAPS sale's fill price per share; the renderer form uses the same key (the plan named the form field `salePrice`; see [us-120 deviations](../../us-120-implementation.md#deviations-from-the-plan)). Zod guards **only types and the ISO date**, as on us-115 and us-119: no `.positive()` on the price and no `.nonnegative()` on the fees, so a bypassed `0` sale or a negative fee reaches the `closePmccLeaps` engine and comes back with the AC's message (`Sale price must be greater than zero` / `Fees cannot be negative.`) on the right field. `fillDate` defaults to the handler's Eastern `today`; `fees` defaults to `0`. Money crosses as numbers and is formatted with `money4` in the service. Nothing about the LEAPS is in the payload; the service reads it from the stored legs. The fill-date window (not before the binding floor, not in the future) is `pmccLeapsCloseIssues`. Result: [`ClosePmccPositionResult`](#closepmccpositionresult). Error table: [`positions:close-pmcc`](./ipc-handlers.md#positionsclose-pmcc). Preload `window.api.closePmcc`; the renderer mirror is `ClosePmccPayload = IpcPayload<'closePmcc'>`. Bound to `positions:close-pmcc`. Driven by [us-120 — Close a PMCC by selling the LEAPS](../features/us-120-close-pmcc-position.md).

### `AssignPmccShortPayloadSchema`

```typescript
export const PmccAssignmentSettlement = z.enum(['EXERCISE', 'SELL_AND_COVER', 'COVER_AND_KEEP'])

export const AssignPmccShortPayloadSchema = z.discriminatedUnion('settlement', [
  z.object({
    positionId,
    assignmentDate: IsoDateSchema.optional(),
    settlement: z.literal('EXERCISE'),
    leapsFees: z.number().optional()
  }),
  z.object({
    positionId,
    assignmentDate: IsoDateSchema.optional(),
    settlement: z.literal('SELL_AND_COVER'),
    settlementDate: IsoDateSchema.optional(),
    salePricePerShare: z.number(),
    sharePricePerShare: z.number(),
    leapsFees: z.number().optional(),
    shareFees: z.number().optional()
  }),
  z.object({
    positionId,
    assignmentDate: IsoDateSchema.optional(),
    settlement: z.literal('COVER_AND_KEEP'),
    settlementDate: IsoDateSchema.optional(),
    sharePricePerShare: z.number(),
    shareFees: z.number().optional()
  })
])
export type AssignPmccShortPayload = z.infer<typeof AssignPmccShortPayloadSchema>
```

Each member carries only the fields its settlement reads. `assignmentDate` defaults to the short's expiration once it has passed, otherwise the handler's Eastern `today`. `settlementDate` defaults to the assignment date. Every fee defaults to `0`. An exercise has no settlement date: exercise and assignment settle together. Zod guards **only types, the discriminator and the ISO dates**. A bypassed `0` price or a negative fee reaches the `assignPmccShort` engine and comes back with its message on the right field. Money crosses as numbers and is formatted with `money4` in the service (`assignmentTerms` in `src/main/services/pmcc-assignment-legs.ts`). Nothing about the short or the LEAPS is in the payload; the service reads both from the stored legs.

`PMCC_ASSIGNMENT_SETTLEMENT` (`as const satisfies Record<PmccAssignmentSettlement, PmccAssignmentOutcome>`) is the one place a settlement is paired with its outcome:

| Settlement       | `closes` | `phase`       | `triggerEvent`           | `leapsRole`       |
| ---------------- | -------- | ------------- | ------------------------ | ----------------- |
| `EXERCISE`       | `true`   | `PMCC_CLOSED` | `PMCC_ASSIGNMENT_CLOSED` | `LEAPS_EXERCISED` |
| `SELL_AND_COVER` | `true`   | `PMCC_CLOSED` | `PMCC_ASSIGNMENT_CLOSED` | `LEAPS_CLOSE`     |
| `COVER_AND_KEEP` | `false`  | `PMCC_OPEN`   | `PMCC_SHORT_ASSIGNED`    | `null`            |

`PMCC_ASSIGNMENT_READS` `satisfies { [S in PmccAssignmentSettlement]: ReadsOf<S> }`, where `ReadsOf<S>` marks each optional input `true` exactly when that settlement's payload member has the key. Dropping a field from a member without updating the map is a compile error. The engine rules, the form's visible inputs and the Result card all read it. Result: [`AssignPmccShortPositionResult`](#assignpmccshortpositionresult). Error table: [`positions:assign-pmcc-short`](./ipc-handlers.md#positionsassign-pmcc-short). Preload `window.api.assignPmccShort`; the renderer mirror is `AssignPmccShortPayload = IpcPayload<'assignPmccShort'>`. Driven by [us-111 — Record a PMCC short call assignment](../features/us-111-pmcc-short-call-assignment.md).

### `GetStockQuotesPayloadSchema`

```typescript
export const GetStockQuotesPayloadSchema = z.object({
  tickers: z.array(z.string().min(1).max(10)).max(50)
})
export type GetStockQuotesPayload = z.infer<typeof GetStockQuotesPayloadSchema>
```

Up to 50 tickers per call, each 1–10 characters. Empty array is valid (the service returns `{ ok: true, quotes: {} }`). Bound to `market-data:stock-quotes`. Driven by [us-32 — Live Position Prices](../features/us-32-live-position-prices.md).

### `GetStockClosePayloadSchema`

```typescript
export const GetStockClosePayloadSchema = z.object({
  ticker: z.string().min(1).max(MAX_TICKER_LENGTH), // MAX_TICKER_LENGTH = 10, module-private
  date: IsoDateSchema // the short call's expiration
})
export type GetStockClosePayload = z.infer<typeof GetStockClosePayloadSchema>
export type StockCloseResult = { close: string | null } // 4 dp, e.g. '114.3000'
```

One ticker and one past session, for the PMCC expiration sheet's assignment advisory. The ticker bound is the same `MAX_TICKER_LENGTH` constant the stock-quotes ticker list uses. `StockCloseResult.close` is `null` when there is no bar for `date`, the provider is not configured, or the provider call failed — `fetchStockClose` never throws a provider error to the envelope. Bound to `market-data:stock-close` ([contract](./ipc-handlers.md#market-datastock-close)). Driven by [us-119 — Retire the PMCC short call](../features/us-119-retire-pmcc-short-call.md).

### `SetStockQuoteTickersPayloadSchema`

```typescript
export const SetStockQuoteTickersPayloadSchema = GetStockQuotesPayloadSchema
export type SetStockQuoteTickersPayload = z.infer<typeof SetStockQuoteTickersPayloadSchema>
```

Aliased to `GetStockQuotesPayloadSchema` because the two channels accept identical inputs. Bound to `market-data:set-stock-quote-tickers`. Driven by [us-32 — Live Position Prices](../features/us-32-live-position-prices.md).

### `GetOptionSnapshotsPayloadSchema`

```typescript
export const GetOptionSnapshotsPayloadSchema = z.object({
  symbols: z.array(z.string().min(1).max(25)).max(50)
})
export type GetOptionSnapshotsPayload = z.infer<typeof GetOptionSnapshotsPayloadSchema>
```

Up to 50 OCC symbols per call (matches the `stock-quotes` batch limit), each 1–25 characters — OCC symbols are at most 21 characters (e.g. `AAPL260516P00180000`), and 25 gives headroom for longer underlying roots. Empty array is valid (the service returns `{ ok: true, snapshots: {} }` without calling the provider). Bound to `market-data:option-snapshots`. Driven by [us-33 — Option mid + unrealized P&L](../features/us-33-option-mid-pnl.md).

### `CollectIvrNowBatchSchema`

```typescript
export const CollectIvrNowBatchSchema = z.object({
  successCount: z.number().int().min(0),
  errorCount: z.number().int().min(0),
  skippedCount: z.number().int().min(0),
  skippedReason: z.enum(['market_data_unavailable']).nullable()
})
```

Unusually for this section, this is **not** a request payload — `ivr:collect-now` takes no payload, so there is no request schema. It validates the _result_ the scheduler hands back at the `ivr:collect-now` IPC boundary: the batch summary produced by `collectIvHistoryBatch(...)` (named `collectIVRSnapshots` before us-121). The handler re-parses the scheduler's `runNow('ivr-collect')` return through this schema before returning it to the renderer, which guards against a swallowed-error path returning an `undefined` batch (a parse failure surfaces as a normal `{ ok: false, errors }` envelope rather than a malformed success). **(us-121)** `skippedReason` is `'market_data_unavailable'` when the run had no Alpaca market-data credentials (all counts zero); otherwise `null`. The former `'market_closed'` value is removed — a closed-day run now finds no missing sessions and counts every ticker in `skippedCount` — and parsing it fails. `successCount` counts tickers that persisted at least one reading or gap, `errorCount` tickers whose bar fetch or engine run failed, `skippedCount` tickers already up to date. Mirrored as `IpcCollectIvrNowBatch` in `src/preload/index.d.ts` and `CollectIvrNowResult` in `src/renderer/src/api/ivr.ts`. Bound to `ivr:collect-now`. Driven by [us-44 — IVR snapshot store and scheduler](../features/us-44-ivr-snapshot-store-and-scheduler.md) and [us-121](../features/us-121-iv-rank-from-own-iv-history.md).

### `SaveAlertDefaultsPayloadSchema`

```typescript
export const SaveAlertDefaultsPayloadSchema = z.object({
  profitTargetPercent: z
    .number()
    .int()
    .min(1, 'Profit target must be between 1 and 99')
    .max(99, 'Profit target must be between 1 and 99'),
  managementWindowDte: z
    .number()
    .int()
    .min(6, 'Management window must be between 6 and 45 DTE')
    .max(45, 'Management window must be between 6 and 45 DTE')
})
export type SaveAlertDefaultsPayload = z.infer<typeof SaveAlertDefaultsPayloadSchema>
```

Both fields are required integers with inclusive bounds enforced at the schema level (1-99 for profit target, 6-45 DTE for management window) — the exact AC error messages are attached per-bound so `too_small`/`too_big` both resolve to the same user-facing copy. Source: `src/main/schemas.ts`. Bound to `settings:save-alert-defaults`. Driven by [us-57-58 — Configurable alert thresholds](../features/us-57-58-configurable-alert-thresholds.md).

### `SaveAlertOverridesPayloadSchema`

```typescript
export const SaveAlertOverridesPayloadSchema = z.object({
  positionId: z.string().min(1),
  profitTargetPercent: z
    .number()
    .int()
    .min(1, 'Profit target must be between 1 and 99')
    .max(99, 'Profit target must be between 1 and 99')
    .nullable(),
  managementWindowDte: z
    .number()
    .int()
    .min(6, 'Management window must be between 6 and 45 DTE')
    .max(45, 'Management window must be between 6 and 45 DTE')
    .nullable()
})
export type SaveAlertOverridesPayload = z.infer<typeof SaveAlertOverridesPayloadSchema>
```

Same numeric bounds and messages as `SaveAlertDefaultsPayloadSchema`, but both threshold fields are `.nullable()` — passing `null` for both clears the per-position override (the position reverts to inheriting the global defaults); passing numbers sets both. `positionId` is a non-empty string (not `.uuid()`, matching the plain string ID scheme used elsewhere for positions). Source: `src/main/schemas.ts`. Bound to `positions:save-alert-overrides`. Driven by [us-57-58 — Configurable alert thresholds](../features/us-57-58-configurable-alert-thresholds.md).

### `CreatePmccPositionPayloadSchema`

- **Types:** `CreatePmccPositionPayload = z.infer<typeof CreatePmccPositionPayloadSchema>`; result `CreatePmccPositionResult` (see [Result interfaces](#createpmccpositionresult)).
- **Shape:** `strategy: z.literal('PMCC')` (redundant on a PMCC-only channel; kept so a later `z.discriminatedUnion('strategy', …)` needs no wire change), `ticker: string`, `long` and `short` legs, and optional `accountId`, `thesis`, `notes` strings. Each leg is the module-private `PmccLegPayloadSchema`: `underlying: string`, `instrumentType: 'PUT' | 'CALL'`, `deliverableShares: number`, `strike: number`, `expiration` and `fillDate` as `IsoDateSchema`, `contracts: number`, `fillPrice: number`, `fees: number`. The `long` / `short` arms `.extend()` `fillPrice` with a per-leg required message: `Enter the actual LEAPS fill price.` / `Enter the actual short-call fill price.`
- **What Zod guards:** shape, types, the two ISO dates per leg, and the missing-fill messages — nothing else.
- **What the engine owns:** every numeric bound (positive strike and fill, positive whole `contracts`, non-negative fees), `deliverableShares === 100`, the call-only rule (so `'PUT'` is accepted by Zod precisely so `openPmcc` can reject it as `not_a_call`), matching underlyings and quantities, and all cross-leg ordering (fill dates, expirations, strikes, net debit). Those rules need custom codes and the AC's exact wording, which Zod issues cannot carry; `openPmcc` throws `ValidationError(field, code, message)` with dotted `PmccField` paths (`` 'ticker' | '__pair__' | `${'long' | 'short'}.${keyof OpenPmccLegInput}` ``). The full error table is under [`positions:create-pmcc`](./ipc-handlers.md#positionscreate-pmcc).
- **Nested paths:** a Zod failure on a leg reports as `long.fillPrice`, not `long`, because `handleIpcCall` now joins issue paths with `.`.
- **Source:** `src/main/schemas.ts`. Bound to `positions:create-pmcc`. Driven by [us-101 — Open a PMCC position](../features/us-101-open-pmcc-position.md); see the [PMCC validation ADR](../architecture/02-adrs/pmcc-validation-pure-engine-mirrored-by-form-schema.md).

### Shared `IsoDateSchema`

`IsoDateSchema = z.string().regex(IsoDateRegex, IsoDateMessage)` — the `YYYY-MM-DD` string guard extracted into one module-private constant in `src/main/schemas.ts` during the us-101 refactor, replacing inline `z.string().regex(IsoDateRegex, IsoDateMessage)` repeats (the PMCC legs, the assignment date, the roll base's `newExpiration`, and others). Message: `Must be a valid date (YYYY-MM-DD)`. Driven by [us-101 — Open a PMCC position](../features/us-101-open-pmcc-position.md).

### Renderer PMCC entry schema — `pmccEntrySchema(today)`

Lives in `src/renderer/src/schemas/pmcc-entry.ts`; drives `PmccEntryForm` through React Hook Form's `zodResolver`.

- **Factory, not a constant:** `pmccEntrySchema(today)` takes the local calendar date (`yyyy-MM-dd`) the date rules are judged against and returns the object schema with a `superRefine` attached. `PmccEntryFormValues` is inferred from the underlying object schema.
- **Field-level rules** (string inputs parsed through `parseInputDecimal`): `ticker` via the shared `tickerSchema`; `contracts` a positive whole number (`Contracts must be a positive whole number.`); per leg an optional `contractId` (OCC symbol when picked from the chain), `strike` > 0, `expiration` / `fillDate` ISO dates, `fillPrice` required with the per-leg message and then > 0 (`Actual fill price must be greater than zero.`), `fees` ≥ 0 (`Fees cannot be negative.`); `thesis` ≤ 500 and `notes` ≤ 5000 characters.
- **Cross-leg rules:** a `superRefine` mirrors rules 10–16 of the engine — fill dates (10–11), expirations (12–14), short strike above long (15), net debit before fees (16) — with the engine's messages, skipping a value that is not yet a decided date or number. Rule order matches the engine: "unexpired contract" is checked before "expiration after fill date". The paths it may report on are pinned in `CROSS_LEG_PATHS … as const satisfies readonly PmccField[]`, so a renamed engine field breaks the renderer build.
- **Typed `__pair__` slot:** the schema carries a typed optional `__pair__` key that is never a real input and never in the defaults or payload; it exists so `errors.__pair__` / `trigger('__pair__')` are typed and a server `__pair__` error lands in the same slot as the client's.
- **Defaults:** `EMPTY_PMCC_DEFAULTS(today)` is passed as `useForm` `defaultValues` (fees `'0.00'`, both fill dates today). The schema has **no `.default()`**, so its input and output types stay equal.
- **Payload mapping:** `toCreatePmccPayload(values)` builds `CreatePmccPositionPayload` — `underlying: ticker`, `instrumentType: 'CALL'`, `deliverableShares: 100`, the shared `contracts` on both legs, numbers via `parseInputDecimal`. The boundary-only rules (underlying, call-only, quantity, deliverable) therefore have no form field.
- **Shared renderer regex:** `ISO_DATE_REGEX` (with `isoDateSchema`) is exported from `src/renderer/src/schemas/common.ts` (us-101 refactor) and used by both the field schema and the cross-leg date checks.
- **(us-104)** `moneySchema(message, test)` and `inputToNumber(value)` moved from `pmcc-entry.ts` to `src/renderer/src/schemas/common.ts`, shared with the roll schema below; `required` stays private to `pmcc-entry.ts`. Server field errors now reach the form through the shared `applyIpcFieldErrors` (`src/renderer/src/lib/ipc-field-errors.ts`) instead of a local `showSaveErrors`.
- Driven by [us-101 — Open a PMCC position](../features/us-101-open-pmcc-position.md); see the [PMCC validation ADR](../architecture/02-adrs/pmcc-validation-pure-engine-mirrored-by-form-schema.md).

### Renderer PMCC roll schema — `rollPmccShortCallSchema(ctx)`

Lives in `src/renderer/src/schemas/roll-pmcc-short-call.ts`; drives the `Roll Short Call` sheet through `useRollPmccShortCallForm(ctx, today)` (`mode: 'onChange'`, `zodResolver`).

- **Factory over the open short:** `rollPmccShortCallSchema(ctx)` takes `RollPmccShortCallContext` (an alias of `PmccShortRollContext` — `{ openShort: PmccShortCallTerms; leapsExpiration }`) and returns the object schema with a `superRefine` attached. `RollPmccShortCallFormValues` is inferred from the underlying object schema.
- **Field-level rules:** `costToClose`, `newStrike`, `newPremium` via `moneySchema` with the engine's positivity messages (`Cost to close must be greater than zero`, `Strike must be positive`, `Replacement premium must be greater than zero`); `newExpiration` / `fillDate` via `isoDateSchema`.
- **Cross-field rules are the engine's, not a copy:** the `superRefine` calls `pmccShortRollIssues` with the context plus the decided values (an incomplete date or unparseable strike is passed as `undefined`, so its rule is skipped) and reports the **first issue per path**. The paths are `PmccShortRollField = Extract<keyof RollPmccShortCallInput, 'fillDate' | 'newExpiration'> | '__roll__'` — derived from the engine input, so the form paths and the engine's `ValidationError.field` cannot diverge.
- **Typed `__roll__` slot:** an optional `__roll__` key that is never a real input, so `errors.__roll__` / `setError('__roll__')` are typed and a server `no_change` lands in the same slot as the client's. RHF `deps` re-run it when strike or expiration change.
- **Defaults and payload:** `EMPTY_ROLL_PMCC_SHORT_CALL_DEFAULTS(today)` (empty inputs, `fillDate: today`; no `.default()` on the schema); `toRollPmccShortCallPayload(values, positionId)` maps `costToClose → costToClosePerContract`, `newPremium → newPremiumPerContract`, numbers via `inputToNumber`.
- Driven by [us-104 — Roll a PMCC short call](../features/us-104-roll-pmcc-short-call.md).

### Renderer covered-call roll schema — `rollCcSchema(ctx)`

Lives in `src/renderer/src/schemas/roll-cc.ts` (new in us-127; the us-14 form's rules moved here). It drives the `Roll Covered Call` sheet (`RollCcSheet`), which validates on change.

- **Factory over the open call:** `rollCcSchema(ctx)` takes `RollCcSchemaContext` — `{ openCall: OpenLegDates; today: string }`, where `OpenLegDates` (`{ fillDate, expiration }`, from `src/main/core/fill-date-window.ts`) is the open covered call being rolled and `today` is the Eastern day. `RollCcFormValues` is `z.input` of the schema. The sheet builds the context from its `ccOpenFillDate` and `expiration` props and a `today` prop that defaults to `marketToday()`.
- **Field names are the form's snake_case keys:** `cost_to_close`, `new_premium`, `new_expiration`, `new_strike` and an optional `fill_date`, all strings.
- **Field-level rules** (unchanged from us-14): `cost_to_close` and `new_premium` must parse to a number above zero (`Cost to close must be greater than zero`, `New premium must be greater than zero`); `new_expiration` is required (`New expiration is required`) and must be on or after the open call's expiration (`New expiration must be on or after the current expiration`); `new_strike` must be above zero (`Strike must be greater than zero`).
- **The fill-date rule is the engine's, not a copy:** the `superRefine` calls `rollCcFillDateIssue(ctx, fill_date)`, which runs `ccRollFillDateIssues` and reports the first issue on `fill_date` with the engine's message. A blank fill date is judged as `today`, because that is what gets recorded; an incomplete date (`decidedDate` from `schemas/common.ts`) is not judged yet. `rollCcFillDateIssue` is exported so the sheet can also judge the watched value directly.
- **Server refusals:** a rejected roll's field errors are placed on the form's fields with `applyIpcFieldErrors` (`src/renderer/src/lib/ipc-field-errors.ts`). The engine's `rollCc` stays the authority.
- Driven by [us-127 — Covered-call roll fill-date window](../features/us-127-cc-roll-fill-date-window.md); the default `today` is [us-128 — One clock for today and DTE](../features/us-128-one-clock-for-today-and-dte.md)'s app clock.

### Renderer PMCC LEAPS roll schema — `rollPmccLeapsSchema(ctx)`

Lives in `src/renderer/src/schemas/roll-pmcc-leaps.ts`; drives the `Roll LEAPS` sheet through `useRollPmccLeapsForm({ leaps, openShort }, today)` (`mode: 'onChange'`, `zodResolver`; returns `{ methods, schema }` so the form judges `valid` with the same instance).

- **Factory over the open legs:** `rollPmccLeapsSchema(ctx)` takes `RollPmccLeapsContext` (an alias of `PmccLeapsRollContext` — `{ currentLeaps: PmccLegTerms; openShort: PmccLegTerms | null; lastEventDate: string }`) and returns the object schema with a `superRefine` attached. `RollPmccLeapsFormValues` is inferred from the object schema (`proceeds`, `newStrike`, `newDebit`, `newExpiration`, `fillDate`, typed optional `__roll__`).
- **Field-level rules:** `proceeds`, `newStrike`, `newDebit` via `moneySchema` with the engine's messages (`Proceeds from close must be greater than zero`, `Strike must be positive`, `Replacement debit must be greater than zero`); `newExpiration` / `fillDate` via `isoDateSchema`.
- **Cross-field rules are the engine's:** the `superRefine` calls `pmccLeapsRollIssues` with the context plus the decided values (`decidedDate` from `schemas/common.ts` passes an incomplete date as `undefined`; an unparseable strike likewise) and reports the first issue per path. Paths are `PmccLeapsRollField` (`fillDate`, `newStrike`, `newExpiration`, `__roll__`), derived from `RollPmccLeapsInput`. With `openShort: null` the two shape rules never fire.
- **Defaults and payload:** `EMPTY_ROLL_PMCC_LEAPS_DEFAULTS(today, currentStrike)` (strike pre-filled to the current LEAPS strike at 2 dp, `fillDate: today`; no `.default()`); `toRollPmccLeapsPayload(values, positionId)` maps `proceeds → proceedsPerContract`, `newDebit → replacementDebitPerContract`, numbers via `inputToNumber`, `fillDate` omitted when empty.
- Driven by [us-105 — Roll the PMCC LEAPS](../features/us-105-roll-pmcc-leaps.md).

### Renderer PMCC sell-short schema — `sellPmccShortSchema(ctx)`

Lives in `src/renderer/src/schemas/sell-pmcc-short.ts`; drives the `Sell Short Call` sheet through `useSellPmccShortForm` (`mode: 'onChange'`, `zodResolver`).

- **Factory over the live LEAPS:** `sellPmccShortSchema(ctx)` takes `SellPmccShortFormContext` (a re-export of `PmccSubsequentShortContext` — the live LEAPS terms and contracts, `previousShortRetiredOn`, `today`). `SellPmccShortFormValues` is `z.input<ReturnType<typeof sellPmccShortSchema>>`, asserted assignable to `PmccLegFormSlice`.
- **Same field paths as the entry form:** the leg sits at `short` and the quantity at `contracts`, so the generalised `PmccLegSection` binds to both sheets unchanged. `src/renderer/src/schemas/pmcc-entry.ts` now exports `pmccLegSchema` (reused for `short`) and `PmccLegFormSlice` (`Pick<PmccEntryFormValues, 'short' | 'contracts'>`); `contracts` reuses `positiveWholeSchema`'s rule.
- **Cross-field rules are the engine's:** the `superRefine` runs `pmccSubsequentShortIssues` (an undecided value is `undefined` and its rule is skipped) and reports the first issue per field, mapping `contracts` → `contracts` and the others → `short.*`.
- **Server errors:** `SELL_SHORT_FORM_FIELDS` (`as const satisfies Record<Exclude<SellPmccShortField, '__root__' | '__phase__'>, FieldPath<SellPmccShortFormValues>>`) routes both IPC field errors and the schema's own cross-field paths; it moved here from `SellPmccShortSheet.tsx`.
- **Defaults and payload:** `EMPTY_SELL_PMCC_SHORT_DEFAULTS(today, leapsContracts)` (contracts = the LEAPS count, fill date today, fees `'0.00'`); `toSellPmccShortPayload(positionId, values)` maps to numbers and ISO dates.
- Driven by [us-115 — Sell a subsequent PMCC short call](../features/us-115-sell-subsequent-pmcc-short-call.md).

### Renderer PMCC close-early schema — `closePmccShortSchema(ctx)`

Lives in `src/renderer/src/schemas/close-pmcc-short.ts`; drives the `Close Short Early` sheet through `useClosePmccShortEarlyForm` (`mode: 'onChange'`, `zodResolver`; `useWatch` drives the Net preview card). The expiration sheet has no form and no schema — it is a confirmation that sends `{ positionId }`.

- **Factory over the open short:** `closePmccShortSchema(ctx)` takes `ClosePmccShortFormContext` = `Omit<PmccShortCloseInput, 'fillDate'>` — `{ openShort: { fillDate, expiration }, today }`, with `today` the timeline's `valuationDate` — and returns the object schema with a `superRefine` attached. `ClosePmccShortFormValues` is `z.input` of the object schema.
- **Field names are the IPC payload's keys** (`costToClosePerContract`, `fillDate`, `fees`), so a server field error lands on the input of the same name with no mapping table.
- **Field-level rules:** `costToClosePerContract` via the shared `costToCloseSchema` (`schemas/common.ts`); `fillDate` via `isoDateSchema`; `fees` optional — `''` or `moneySchema(FEES_NOT_NEGATIVE.message, v => v >= 0)`, so the form and the engine show the same `Fees cannot be negative.`
- **Cross-field rules are the engine's:** the `superRefine` passes the decided fill date (`decidedDate`) to `pmccShortCloseIssues` from `src/main/core/pmcc-rules.ts` and reports only the **first** issue, on its own path, as the engine would throw it.
- **Defaults and payload:** `EMPTY_CLOSE_PMCC_SHORT_DEFAULTS(today)` (empty cost, fill date `today`, fees `'0.00'`; no `.default()` on the schema); `toClosePmccShortPayload(positionId, values)` maps to numbers via `inputToNumber`, with an empty fee sent as `0`. The renderer payload type is `ClosePmccShortEarlyPayload` from `src/renderer/src/api/positions.ts`.
- Driven by [us-119 — Retire the PMCC short call](../features/us-119-retire-pmcc-short-call.md).

### Renderer PMCC close schema — `closePmccSchema(ctx)`

Lives in `src/renderer/src/schemas/close-pmcc.ts`; drives the `Close Position` sheet through `useClosePmccForm` (`zodResolver`; `useWatch` drives the settlement preview card).

- **Factory over the floor:** `closePmccSchema(ctx)` takes `ClosePmccFormContext` = `Pick<PmccLeapsCloseValues, 'floor' | 'today'>` — the binding fill-date floor (`pmccFillDateFloor`, a short retired after the LEAPS was bought or the LEAPS purchase itself) and the Eastern valuation date — and returns the object schema with a `superRefine` attached. `ClosePmccFormValues` is `z.input` of the object schema.
- **Field names are the IPC payload's keys** (`salePricePerShare`, `fillDate`, `fees`), so a server field error lands on the input of the same name with no mapping table.
- **Field-level rules only say whether a value is decided:** `salePricePerShare` via `moneySchema(SALE_PRICE_REQUIRED)` (`Enter a sale price`, so confirm stays disabled until a complete price is typed); `fillDate` via `isoDateSchema`; `fees` optional — `''` or `moneySchema(FEES_NOT_NEGATIVE.message)`.
- **Value rules are the engine's:** the `superRefine` passes the decided values (an empty fee as `'0'`, an undecided one as `undefined`, which skips its rule) to `pmccLeapsCloseIssues` from `src/main/core/pmcc-rules.ts`, and reports the **first** issue per field, on its own path, as the engine would throw it. The engine's `closePmccLeaps` stays the authority.
- **Defaults and payload:** `closePmccDefaults({ mid, today })` (the LEAPS mid to the cent, or empty without a quote; fill date `today`; fees `'0.00'`; no `.default()` on the schema); `toClosePmccPayload(values, positionId)` maps to numbers via `inputToNumber`, with an empty fee sent as `0`.
- Driven by [us-120 — Close a PMCC by selling the LEAPS](../features/us-120-close-pmcc-position.md).

### Renderer PMCC assignment schema — `assignPmccShortSchema(ctx)`

Lives in `src/renderer/src/schemas/assign-pmcc-short.ts` and drives the Record Assignment sheet.

- **Factory over the open short:** `assignPmccShortSchema(ctx)` takes `AssignPmccFormContext` = `Pick<PmccAssignmentValues, 'openShort' | 'leapsContracts' | 'lastTradeDate' | 'today'>` and returns one flat object schema with a `superRefine`. Every input is a string, so switching settlement keeps what the trader typed, and only the selected settlement's fields are judged (`fieldsReadBy`, built on `PMCC_ASSIGNMENT_READS`).
- **Field names are the IPC payload's keys**, so a server field error lands on the input of the same name.
- **Value rules are the engine's:** the `superRefine` passes the decided values to `pmccAssignmentIssues`. An undecided value is `undefined`, which skips its rule but keeps the form invalid (`Enter a LEAPS sale price`, `Enter a share purchase price`). Each field reports the engine's first issue. Date issues are held back until both dates are well formed.
- **Defaults and payload:** `assignPmccDefaults` sets the assignment date to the expiration once it has passed, otherwise today, and the settlement date to the same day. The LEAPS sale defaults to the mid and the share price to the stock's last price, each to the cent and empty without a quote; fees default to `'0.00'`. `toAssignPmccShortPayload(values, positionId)` sends only the selected settlement's fields, with money as numbers and an empty fee as `0`.
- Driven by [us-111 — Record a PMCC short call assignment](../features/us-111-pmcc-short-call-assignment.md).

### Dev-only `TestPmccLegEventPayloadSchema`

A test seam, not a production contract: bound to `_test:pmcc-record-leg-event`, which is registered only when `NODE_ENV === 'test'` (elsewhere the call fails with `__root__` / `not_registered`). It lets e2e tests insert arbitrary PMCC leg rows and append a ledger snapshot before the stories that write those legs exist. Lives in the dev-only section at the end of `src/main/schemas.ts`.

- **`TestPmccLegEventPayloadSchema`** — `positionId` (`PositionIdSchema`), `triggerEvent` (`PmccTriggerEvent`), `eventDate` (`IsoDateSchema`; becomes the snapshot's `snapshot_at`), and `legs` — an array (empty allowed) of the module-private **`TestLegRowSchema`**: `legRole` (any `LegRole`), `action` (`LegAction`), `strike`, `expiration`, `contracts`, `premiumPerContract`, `fillDate`, plus `fees` defaulting to `'0.0000'` and `rollChainId` defaulting to `null`.
- **Types:** `TestPmccLegEventPayload` (`z.infer`, the parsed output) and `TestPmccLegEventPayloadInput` (`z.input`, what an e2e helper may send — `fees` / `rollChainId` optional because of the defaults).
- **Success:** `{ ok: true, ledger: PmccLedgerResult, snapshot: CostBasisSnapshotRecord }`. Full contract on [ipc-handlers](./ipc-handlers.md).
- Driven by [us-103 — PMCC cost-basis ledger](../features/us-103-pmcc-cost-basis.md).

<!-- /generated -->

<!-- generated:from us-2,us-4,us-5,us-6,us-7,us-8,us-9,us-10,us-11,us-12,us-13,us-14,us-15,us-32,us-33,us-101,us-103,us-104,us-105,us-115,us-119,us-120,us-111,us-114,us-112 -->

## Result interfaces

The TypeScript shapes returned inside `{ ok: true, ...result }` envelopes. These are `interface`s in `src/main/schemas.ts`, produced by services rather than parsed from input. Money values are TEXT-encoded `decimal.js` strings (4 dp) per the project's money-math discipline; date values are ISO-8601 strings.

### Building-block records

These four shapes are referenced by name across the result interfaces below.

```typescript
interface PositionRecord {
  id: string
  ticker: string
  phase: WheelPhase
  status: WheelStatus
  openedDate: string // ISO date
  closedDate: string | null // ISO date; set when status transitions to CLOSED
}

interface LegRecord {
  id: string
  positionId: string
  legRole: LegRole
  action: LegAction
  instrumentType: InstrumentType // 'PUT' | 'CALL' | 'STOCK'
  strike: string // 4 dp TEXT
  expiration: string // ISO date
  contracts: number
  premiumPerContract: string // 4 dp TEXT; '0.0000' on EXPIRE/ASSIGN legs
  fillPrice: string | null // null on EXPIRE/ASSIGN legs
  fillDate: string // ISO date
  rollChainId: string | null // us-15: shared UUID for ROLL_FROM + ROLL_TO pair; null on every other role
  createdAt: string
  updatedAt: string
}

interface CostBasisSnapshotRecord {
  id: string
  positionId: string
  basisPerShare: string // 4 dp TEXT
  totalPremiumCollected: string // 4 dp TEXT
  finalPnl: string | null // 4 dp TEXT; set when wheel closes (CSP close or expire)
  snapshotAt: string // ISO timestamp
  createdAt: string // ISO timestamp
}

interface PositionListItem {
  // summary projection for the list view
  id: string
  ticker: string
  phase: WheelPhase
  status: WheelStatus
  strike: string | null // 4 dp TEXT; null when no active option
  expiration: string | null // ISO date; null when no active option
  dte: number | null // (expiration − today).days; null when expiration is null
  premiumCollected: string // 4 dp TEXT (= latest snapshot's totalPremiumCollected)
  effectiveCostBasis: string // 4 dp TEXT (= latest snapshot's basisPerShare)
}
```

`PositionListItem` is the trimmed projection returned by `positions:list`; full `PositionRecord` + `LegRecord` + `CostBasisSnapshotRecord` are returned by `positions:get` and by every mutating handler. The `rollChainId` field on `LegRecord` was added by us-15 — the underlying `legs.roll_chain_id` column has existed since migration 001 and was always written by `roll-csp-position.ts` and (later) `roll-cc-position.ts`, but the field wasn't surfaced through `getPosition` until the leg-history table needed to group ROLL_FROM / ROLL_TO pairs visually. Every non-roll service writes `rollChainId: null` on the leg it constructs; only the two roll services pass the actual UUID. Driven by [us-2 — Position list](../features/us-2-position-list.md) (shape) and [us-4 — Close a CSP early](../features/us-4-close-csp.md) (`PositionRecord` / `LegRecord` / `CostBasisSnapshotRecord` first appearing in their canonical form); `rollChainId` field added by [us-15 — Roll pair timeline grouping](../features/us-15-roll-pair-timeline.md).

**us-101 changes to the building blocks.**

- **`LegRecord.fees: string`** — total fees for the leg in dollars, 4 dp (`legs.fees`, migration 017). Wheel services never write fees, so every wheel leg literal carries `fees: '0.0000'`; PMCC legs carry the entered fees. See the [per-leg fees ADR](../architecture/02-adrs/per-leg-fees-on-legs-table.md).
- **`PositionListItem` is now a discriminated union** `WheelListItem | PmccListItem` on `strategyType`. `PositionListItemBase` (exported) holds the shared fields — `id`, `ticker`, `phase`, `status`, `premiumCollected`, `effectiveCostBasis`, `profitTargetPercent`. `WheelListItem` adds `strategyType: 'WHEEL'`, `pmcc: null` and the nullable active-leg fields (`strike`, `expiration`, `dte`, `instrumentType`, `contracts`, `entryPremiumPerContract`). `PmccListItem` adds `strategyType: 'PMCC'`, `pmcc: PmccListSummary` and types those six fields as literal `null`. `PmccLegSummary` is `{ strike, expiration, dte, contracts }`; `PmccListSummary` was introduced with an `initialNetDebit` field, which us-103 replaced with the running basis (see below). Contract detail is on [`positions:list`](./ipc-handlers.md#positionslist); see the [list-item union ADR](../architecture/02-adrs/pmcc-list-item-discriminated-union.md).
- **`CostBasisSnapshotRecord.triggerEvent`** gains `'PMCC_OPEN'` (see [`TriggerEvent`](#triggerevent--pmcctriggerevent)).

**us-112 change — IV rank on the list item.** `PositionListItemBase` gains `ivr: IvRankPair` (the existing discriminated pair from `src/main/services/iv-rank-lookup.ts`: exactly one of `ivRank` or `ivRankAbsence`), the same field `GetPositionResult` carries. It is on every item, wheel and PMCC; preload and the renderer adapter import the type, so no hand mirror changed. Display-only. Contract detail on [`positions:list`](./ipc-handlers.md#positionslist). Driven by [us-112 — IVR on the PMCC position card](../features/us-112-pmcc-card-ivr.md).

**us-103 changes — the PMCC ledger.** Derived money lives in the main process; the renderer only formats. `PmccLedgerResult` is the pure engine's return type (`calculatePmccLedger` in `src/main/core/costbasis.ts`) — per-share and total basis, LEAPS cost, short-call credits, effective share cost, and premium recovered, as 4-dp strings (the last two nullable). See [cost basis](../domain/cost-basis.md) for the formula.

- **`GetPositionResult.pmccLedger: PmccLedgerResult | null`** — recomputed from the position's legs on every read; `null` for a wheel or a PMCC with no legs. `initialNetDebit` stays on the detail result (the leg reference panel still shows it).
- **`PmccListSummary = { long; short } & Pick<PmccLedgerResult, 'basisPerShare' | 'basisTotal'>`** — the list row's running basis, replacing `initialNetDebit`. Deriving it with `Pick` keeps the list and detail figures the same type by construction. **(us-105)** `short` is now `PmccLegSummary | null` — null between short calls — and both summaries come from `pmccOpenLegs`.
- **`AppendPmccSnapshotResult<T extends PmccTriggerEvent = PmccTriggerEvent>`** (in `src/main/services/pmcc-ledger.ts`, not `schemas.ts`) — `{ ledger: PmccLedgerResult; snapshot: CostBasisSnapshotRecord & { triggerEvent: T; finalPnl: null } }`, returned by `appendPmccSnapshot`, the writer every PMCC leg event calls inside its own transaction. Generic over the trigger so `createPmccPosition` gets a snapshot narrowed to `'PMCC_OPEN'` without a cast.
- Driven by [us-103 — PMCC cost-basis ledger](../features/us-103-pmcc-cost-basis.md).

**us-120 changes — the terminal snapshot.** `appendPmccSnapshot` is now typed per trigger through a module-private lookup table in `src/main/services/pmcc-ledger.ts`, `PmccFinalPnlByTrigger`, keyed on every `PmccTriggerEvent`: a `PmccTerminalTriggerEvent` takes `{ finalPnl: string }` and records a `string`; every other trigger takes no `finalPnl` (`finalPnl?: never`) and records `null`. Two exported types index it: `AppendPmccSnapshotOptions<T>` (the event plus that trigger's option) and `AppendedPmccSnapshot<T>` (`CostBasisSnapshotRecord & { triggerEvent: T; finalPnl: … }`). `AppendPmccSnapshotResult<T>` is now `{ ledger: PmccLedgerWithStrike; snapshot: AppendedPmccSnapshot<T> }`. A non-terminal caller that passed a final P&L, or a terminal one that left it out, fails typecheck. The plan proposed conditional types on the function's parameters; the lookup table plus an implementation overload replaced them (see [us-120 deviations](../../us-120-implementation.md#deviations-from-the-plan)). Driven by [us-120 — Close a PMCC by selling the LEAPS](../features/us-120-close-pmcc-position.md).

**us-104 changes — open legs.** `GetPositionResult.pmccOpenLegs: PmccOpenLegs | null` — `PmccOpenLegs = { long: LegRecord; short: LegRecord | null }` (declared in `src/main/services/pmcc-ledger.ts`, re-exported from `src/renderer/src/api/positions.ts`) is the PMCC's currently open LEAPS and short call, derived by replaying the legs (`pmccOpenLegs(legs)`); `null` for a wheel or a PMCC with no LEAPS leg. Contract detail on [`positions:get`](./ipc-handlers.md#positionsget). Driven by [us-104 — Roll a PMCC short call](../features/us-104-roll-pmcc-short-call.md).

### `GetPositionResult`

```typescript
interface GetPositionResult {
  position: PositionRecord
  activeLeg: LegRecord | null
  costBasisSnapshot: (CostBasisSnapshotRecord & { finalPnl: string | null }) | null
  legs: LegRecord[]
  allSnapshots: CostBasisSnapshotRecord[] // added by us-11; ordered snapshot_at ASC
  initialNetDebit: string | null // us-101: PMCC only, from both opening legs; null for a wheel
  pmccLedger: PmccLedgerResult | null // us-103: PMCC running ledger; null for a wheel or a PMCC with no legs
  pmccOpenLegs: PmccOpenLegs | null // us-104: open LEAPS + open short call; null for a wheel or a PMCC with no LEAPS leg
  // rollCount: number                              // planned by us-13, not yet implemented
}
```

`activeLeg` is `null` for positions with no resolvable open leg — `HOLDING_SHARES`, `WHEEL_COMPLETE`, `CSP_CLOSED_PROFIT|LOSS`. After us-6, `HOLDING_SHARES` explicitly returns `null` because the ASSIGN leg is an event marker, not an ongoing option position.

**us-11** added `allSnapshots: CostBasisSnapshotRecord[]` (every snapshot for the position ordered `snapshot_at ASC`) so the renderer's `deriveRunningBasis()` pure helper can join snapshots to legs via a carry-forward pointer scan and render a per-row running cost-basis column in the leg-history table. The handler in `src/main/ipc/positions.ts` is unchanged — the new field flows through the existing `positions:get` response.

**Planned (us-13, not yet implemented):** add `rollCount: number` (count of `legs` with `leg_role = 'ROLL_TO'`) so the renderer can show a "Roll #N" badge in the roll sheet and an informational warning at `rollCount >= 3`. No new IPC channel; this is a response widening on `positions:get`.

Returned by `positions:get`. Introduced by [us-4 — Close a CSP early](../features/us-4-close-csp.md); extended by [us-11 — Wheel leg chain display](../features/us-11-wheel-leg-chain-display.md), [us-103 — PMCC cost-basis ledger](../features/us-103-pmcc-cost-basis.md) (`pmccLedger`), [us-104 — Roll a PMCC short call](../features/us-104-roll-pmcc-short-call.md) (`pmccOpenLegs`), and [us-13 — Roll a CSP down and out](../features/us-13-roll-csp-down-and-out.md) (planned).

### `PositionDetailResult`

```typescript
interface PositionDetailResult extends GetPositionResult {
  pmccTimeline: PmccTimeline | null // PMCC only; null for a wheel or a PMCC with no LEAPS leg
  ivr: IvRankPair // us-114: assessed IV rank, or why there is none; every strategy
  nextEarnings: string | null // us-114: stored next earnings date (YYYY-MM-DD); never fetched
}
```

What `positions:get` returns: the position as every service reads it (`GetPositionResult`), plus the fields only the detail read pays for. It is a TypeScript interface in `src/main/schemas.ts`, not a Zod schema. **us-114** added the last two fields. `ivr` is the existing `IvRankPair` union from `src/main/services/iv-rank-lookup.ts`, imported as a type: exactly one of `ivRank` (`AssessedIvRank`, from `src/main/core/ivr-freshness.ts`) and `ivRankAbsence` (`IvRankAbsence`) is non-null. `nextEarnings` is the stored next print on or after Eastern today, or `null` when the store has never seen the ticker, holds no date, or holds only a past one. Both are carried for every strategy and are display-only; only the PMCC Roll Short Call sheet renders them. `getPosition`, the read the write services use, still returns `GetPositionResult` without them. The preload types `window.api.getPosition` from this interface, so the renderer needs no hand-written mirror. Field shapes: [`positions:get`](./ipc-handlers.md#positionsget). Driven by [us-114 — IV rank context in the PMCC Roll Short Call sheet](../features/us-114-pmcc-roll-ivr-context.md).

### `CloseCspPositionResult`

```typescript
interface CloseCspPositionResult {
  position: {
    id: string
    ticker: string
    phase: 'CSP_CLOSED_PROFIT' | 'CSP_CLOSED_LOSS'
    status: 'CLOSED'
    closedDate: string
  }
  leg: LegRecord // the new CSP_CLOSE / BUY / PUT leg
  costBasisSnapshot: CostBasisSnapshotRecord & { finalPnl: string }
}
```

`finalPnl` is always set on the snapshot (never null) — closing the CSP is what gives the wheel its final P&L. Driven by [us-4 — Close a CSP early](../features/us-4-close-csp.md).

### `ExpireCspPositionResult`

```typescript
interface ExpireCspPositionResult {
  position: {
    id: string
    ticker: string
    phase: 'WHEEL_COMPLETE'
    status: 'CLOSED'
    closedDate: string // = open leg's expiration date
  }
  leg: LegRecord // EXPIRE / EXPIRE / PUT, premiumPerContract='0.0000', fillPrice=null
  costBasisSnapshot: CostBasisSnapshotRecord & { finalPnl: string }
}
```

`finalPnl` equals `totalPremiumCollected` (100% of collected premium captured). The expire leg's `fillDate` is the open leg's `expiration` (not "today"). Driven by [us-5 — Record CSP expiration](../features/us-5-record-csp-expiration.md).

### `AssignCspPositionResult`

```typescript
interface AssignCspPositionResult {
  position: {
    id: string
    ticker: string
    phase: 'HOLDING_SHARES'
    status: 'ACTIVE' // unchanged — assignment is a transition, not a close
  }
  leg: LegRecord // ASSIGN / ASSIGN / STOCK, premiumPerContract='0.0000', fillPrice=null
  costBasisSnapshot: CostBasisSnapshotRecord // finalPnl: null — position still open
  premiumWaterfall: Array<{
    label: string // 'CSP premium' for CSP_OPEN, 'Roll credit' for ROLL_TO
    amount: string // premiumPerContract for that leg (per-share, 4 dp)
  }>
}
```

The `premiumWaterfall` is computed by `calculateAssignmentBasis()` in the pure cost-basis engine — one entry per `CSP_OPEN` and `ROLL_TO` leg in history — so the renderer can render each deduction line individually (`− CSP premium $3.50`, `− Roll credit $1.50`). Driven by [us-6 — Record CSP assignment](../features/us-6-record-csp-assignment.md).

### `OpenCcPositionResult`

```typescript
interface OpenCcPositionResult {
  position: {
    id: string
    ticker: string
    phase: 'CC_OPEN'
    status: 'ACTIVE'
    closedDate: null
  }
  leg: LegRecord // CC_OPEN / SELL / CALL
  costBasisSnapshot: CostBasisSnapshotRecord // finalPnl: null
}
```

The new snapshot has `basisPerShare = prevBasisPerShare − ccPremiumPerContract` (CC premium reduces basis because the trader collected a credit) and `totalPremiumCollected += ccPremium × contracts × 100`. Driven by [us-7 — Open a covered call](../features/us-7-open-covered-call.md).

### `CloseCcPositionResult`

```typescript
interface CloseCcPositionResult {
  position: {
    id: string
    ticker: string
    phase: 'HOLDING_SHARES'
    status: 'ACTIVE'
    closedDate: null
  }
  leg: LegRecord // the new CC_CLOSE / BUY / CALL leg
  ccLegPnl: string // 4 dp TEXT; positive = profit, negative = loss
}
```

**No `costBasisSnapshot` field.** us-8 deliberately omits a new snapshot insert — the CC_OPEN snapshot already reflects the CC premium reduction, and the wheel is still open with no final P&L. `ccLegPnl` is computed `(openPremium − closePrice) × contracts × 100` to 4 dp and returned on the envelope rather than persisted. Driven by [us-8 — Close a covered call early](../features/us-8-close-cc-early.md).

### `ExpireCcPositionResult`

```typescript
interface ExpireCcPositionResult {
  position: {
    id: string
    ticker: string
    phase: 'HOLDING_SHARES'
    status: 'ACTIVE'
    closedDate: null
  }
  leg: LegRecord // EXPIRE / EXPIRE / CALL, premiumPerContract='0.0000', fillPrice=null
  costBasisSnapshot: CostBasisSnapshotRecord // unchanged — re-returned as-is from the CC_OPEN snapshot
  sharesHeld: number // = ASSIGN leg.contracts × 100
}
```

Like `CloseCcPositionResult`, **no new snapshot row is written** — the CC premium was already captured at CC open in us-7, and CC expiration is not a financial event. The existing snapshot is re-returned on the envelope for renderer convenience. `sharesHeld` is computed server-side so the renderer does not need to re-query the ASSIGN leg. The persisted CC_EXPIRED leg uses `legRole: 'CC_EXPIRED'` (us-11 split this out from the generic `EXPIRE` role so the leg-history table can render "expired worthless" with the right styling). Driven by [us-9 — Record CC expiring worthless](../features/us-9-record-cc-expiration.md).

### `RecordCallAwayResult`

```typescript
interface RecordCallAwayResult {
  position: {
    id: string
    ticker: string
    phase: 'WHEEL_COMPLETE'
    status: 'CLOSED'
    closedDate: string // = fillDate = CC expiration
  }
  leg: LegRecord // CC_CLOSE → CALLED_AWAY / EXERCISE / CALL,
  // premiumPerContract='0.0000', fillPrice=CC strike
  costBasisSnapshot: CostBasisSnapshotRecord & { finalPnl: string }
  finalPnl: string // e.g. "780.0000" or "-250.0000" (4 dp, signed)
  cycleDays: number // calendar days, position.openedDate → fillDate
  annualizedReturn: string // 4 dp; "0.0000" when cycleDays <= 0
  basisPerShare: string // effective cost basis used in the calculation
}
```

The call-away service writes a final `cost_basis_snapshots` row carrying the prior snapshot's `basisPerShare` and `totalPremiumCollected` plus the newly computed `final_pnl`. Formula: `finalPnl = (ccStrike − basisPerShare) × sharesHeld`; `annualizedReturn = (finalPnl / capitalDeployed) × (365 / cycleDays) × 100`, guarded to `'0.0000'` when `cycleDays <= 0`. The leg uses `legRole: 'CALLED_AWAY'` (per us-11 — was `CC_CLOSE` in the original us-10 implementation) so the leg-history table can render the "Called Away" row label and the "100 shares called away" annotation. Driven by [us-10 — Record shares called away](../features/us-10-record-call-away.md).

### Shared roll base — `RollResultBase`

```typescript
export interface RollLegPair<From extends LegAction = 'BUY', To extends LegAction = 'SELL'> {
  rollFromLeg: LegRecord & { legRole: 'ROLL_FROM'; action: From }
  rollToLeg: LegRecord & { legRole: 'ROLL_TO'; action: To }
  rollChainId: string // shared UUID — links the leg pair
}

export interface RollResultBase<
  Phase extends WheelPhase,
  From extends LegAction = 'BUY',
  To extends LegAction = 'SELL'
> extends RollLegPair<From, To> {
  position: { id: string; ticker: string; phase: Phase; status: 'ACTIVE' }
  costBasisSnapshot: CostBasisSnapshotRecord // finalPnl: null
}
```

Extracted during the us-14 refactor pass after `RollCspResult` and `RollCcResult` proved field-for-field identical apart from the `position.phase` literal. **us-104** made it generic over the phase (no default type parameter — nothing used one) because the `position` block was "written out by hand three times": the wheel results are now plain aliases and the PMCC result extends it. Exported names are unchanged for consumers. **us-105** split out `RollLegPair<From, To>` and made the pair's actions type parameters, defaulting to the short-side `BUY` → `SELL`, so the inverted LEAPS pair (`SELL` → `BUY`) is derived from the shipped shape; every existing result compiles unchanged through the defaults. `RollLegPair` is also what the shared PMCC writer `recordPmccRoll` returns (`AppendPmccSnapshotResult<T> & RollLegPair<From, To>`, `src/main/services/pmcc-roll-record.ts`).

### `RollCspResult`

```typescript
export type RollCspResult = RollResultBase<'CSP_OPEN'> // legs: ROLL_FROM / BUY / PUT, ROLL_TO / SELL / PUT
```

Rolls are **always** stored as linked leg pairs sharing a `rollChainId`, never as in-place mutations of the previous leg (per CLAUDE.md). The position row is not updated — phase stays `CSP_OPEN` and the new `ROLL_TO` leg becomes the effective open leg via the phase-aware active-leg query. Driven by [us-12 — Roll an open CSP out](../features/us-12-roll-csp.md).

### `RollCcResult`

```typescript
export type RollCcResult = RollResultBase<'CC_OPEN'> // legs: ROLL_FROM / BUY / CALL, ROLL_TO / SELL / CALL
```

Mirror of `RollCspResult` — the only differences are the `position.phase` literal (`'CC_OPEN'` not `'CSP_OPEN'`) and the leg `instrumentType` ('CALL' not 'PUT'). Same rules: linked leg pair sharing a `rollChainId`, new `ROLL_TO` leg becomes the effective open leg, `costBasisSnapshot.finalPnl` is `null` because the wheel is still open, `calculateRollBasis()` is reused from the cost-basis engine unchanged (net credit reduces basis per share, net debit increases it). Driven by [us-14 — Roll an open covered call](../features/us-14-roll-cc.md).

### `RollPmccShortCallResult`

```typescript
export interface RollPmccShortCallResult extends RollResultBase<'PMCC_OPEN'> {
  costBasisSnapshot: CostBasisSnapshotRecord & { triggerEvent: 'PMCC_SHORT_ROLL'; finalPnl: null }
  ledger: PmccLedgerResult
  shortCallRollNumber: number
}
```

Returned by `positions:roll-pmcc-short`. The leg pair is the open short bought to close (`ROLL_FROM` / `BUY` / `CALL`, premium = fill = cost to close) and the replacement sold (`ROLL_TO` / `SELL` / `CALL`), sharing a fresh `rollChainId`, both with `fees '0.0000'`. Unlike the wheel rolls, the snapshot is written by US-103's `appendPmccSnapshot` (not `calculateRollBasis`), so the result carries its narrowed snapshot plus the post-roll `ledger` — letting the success banner show post-roll figures without a refetch — and `shortCallRollNumber`, the count of short-side roll chains (`rollFrom.action === 'BUY'`) including this one. The preload mirrors it as `IpcRollPmccShortCallResult`; the renderer as `RollPmccShortCallResponse = IpcSuccess<'rollPmccShortCall'>`.

The pure engine's own result, `RollPmccShortCallAccepted<S>` in `src/main/core/lifecycle.ts` (named `RollPmccShortCallResult<S>` until us-105 renamed it to stop the clash), is a different type: `{ phase: 'PMCC_OPEN'; openShort: S; newStrike: string }` — the validated open short (narrowed to non-null) and the resolved strike (the current one when the payload omitted it). Driven by [us-104 — Roll a PMCC short call](../features/us-104-roll-pmcc-short-call.md).

### `RollPmccLeapsResult`

```typescript
export interface RollPmccLeapsResult extends RollResultBase<'PMCC_OPEN', 'SELL', 'BUY'> {
  costBasisSnapshot: CostBasisSnapshotRecord & { triggerEvent: 'PMCC_LEAPS_ROLL'; finalPnl: null }
  ledger: PmccLedgerWithStrike
  leapsRollNumber: number
}
```

Returned by `positions:roll-pmcc-leaps`. The leg pair is the inverse of every other roll: the open LEAPS sold to close (`ROLL_FROM` / `SELL` / `CALL`, premium = fill = proceeds) and the replacement bought (`ROLL_TO` / `BUY` / `CALL`, premium = fill = replacement debit), sharing a fresh `rollChainId`, both `fees '0.0000'`. The snapshot is written by `appendPmccSnapshot`; `ledger` is the post-roll ledger, typed `PmccLedgerWithStrike` (`PmccLedgerResult & { effectiveShareCost: string }`, from `src/main/core/costbasis.ts` — the `calculatePmccLedger` overload with a `longStrike`, also returned by `pmccLedgerFromLegs` and `AppendPmccSnapshotResult`), its `effectiveShareCost` re-anchored on the replacement strike; `leapsRollNumber` counts long-side chains including this one. The preload mirrors it as `IpcRollPmccLeapsResult`; the renderer as `RollPmccLeapsResponse = IpcSuccess<'rollPmccLeaps'>`. The engine's own result, `RollPmccLeapsAccepted` in `src/main/core/lifecycle.ts`, is just `{ phase: 'PMCC_OPEN' }`. Driven by [us-105 — Roll the PMCC LEAPS](../features/us-105-roll-pmcc-leaps.md).

### `SellPmccShortResult`

A type alias, not a roll result — there is no leg pair:

- `position`: `Pick<PositionRecord, 'id' | 'ticker'> & { phase: 'PMCC_OPEN'; status: 'ACTIVE' }`
- `shortLeg`: US-101's `CreatePmccPositionResult['shortLeg']` by indexed access (`SHORT_CALL_OPEN` / `SELL` / `CALL`, `fillPrice: string`)
- `cycleNumber`: the cycle this short starts — `SHORT_CALL_OPEN` legs before it + 1 (`nextPmccCycleNumber`)
- intersected with `AppendPmccSnapshotResult<'PMCC_SHORT_OPEN'>`: `snapshot` (`triggerEvent: 'PMCC_SHORT_OPEN'`, `finalPnl: null`) and `ledger: PmccLedgerWithStrike` — the post-sale ledger, equal to `projectPmccLedger` over the pre-sale one

Returned by `positions:sell-pmcc-short`. The engine's own result, `SellPmccShortAccepted` in `src/main/core/lifecycle.ts`, is `{ phase: 'PMCC_OPEN' }`. Driven by [us-115 — Sell a subsequent PMCC short call](../features/us-115-sell-subsequent-pmcc-short-call.md).

### `PMCC_SHORT_RETIREMENT`

```typescript
export const PMCC_SHORT_RETIREMENT = {
  EXPIRED: { legRole: 'SHORT_CALL_EXPIRED', action: 'EXPIRE', triggerEvent: 'PMCC_SHORT_EXPIRED' },
  CLOSED: { legRole: 'SHORT_CALL_CLOSE', action: 'BUY', triggerEvent: 'PMCC_SHORT_CLOSED' }
} as const satisfies Record<
  PmccRetireOutcome,
  { legRole: PmccLegRole; action: LegAction; triggerEvent: PmccTriggerEvent }
>
```

The map IS the contract, so it is reproduced. It is the one place a retirement outcome (`PmccRetireOutcome = 'EXPIRED' | 'CLOSED'`, from `src/main/core/pmcc-cycle.ts`) is paired with the terminal leg's role and action and the snapshot it appends; `satisfies` keeps the literals while checking that every outcome is mapped to a real PMCC role, action and trigger. Two derived types index it: `PmccShortRetirementKind<O>` (the triple for one outcome) and `PmccShortRetireLeg<O>` (`LegRecord & Pick<PmccShortRetirementKind<O>, 'legRole' | 'action'>`, the terminal leg typed by its outcome). Runtime consumers are `retireShort` (builds the leg's role and action) and `recordPmccShortRetirement` (picks the trigger) in `src/main/services/pmcc-short-retire-record.ts`. It replaced the plan's four-parameter `RetirePmccShortResultBase<Role, Action, Trigger, Outcome>`: with one map, an expiry can never carry a `BUY` leg or a `PMCC_SHORT_CLOSED` snapshot. Driven by [us-119 — Retire the PMCC short call](../features/us-119-retire-pmcc-short-call.md).

### `ExpirePmccShortResult` / `ClosePmccShortResult`

```typescript
type RetirePmccShortResult<O extends PmccRetireOutcome> = {
  position: Pick<PositionRecord, 'id'> & { phase: 'PMCC_OPEN' }
  leg: PmccShortRetireLeg<O>
  cycle: PmccRetiredCycle<O> | null
} & AppendPmccSnapshotResult<PmccShortRetirementKind<O>['triggerEvent']>

export type ExpirePmccShortResult = RetirePmccShortResult<'EXPIRED'>
export type ClosePmccShortResult = RetirePmccShortResult<'CLOSED'>
```

`RetirePmccShortResult<O>` is module-private; the two aliases are exported. Through `AppendPmccSnapshotResult` the result carries `snapshot` (`triggerEvent` narrowed to `'PMCC_SHORT_EXPIRED'` / `'PMCC_SHORT_CLOSED'`, `finalPnl: null`) and the post-write `ledger: PmccLedgerWithStrike`. The phase stays `PMCC_OPEN`; afterwards only the LEAPS is open.

- **`leg`:** `SHORT_CALL_EXPIRED` / `EXPIRE` (premium `'0.0000'`, `fillPrice` `null`, fill date = the contract's expiration, fees `'0.0000'`) or `SHORT_CALL_CLOSE` / `BUY` (premium = fill = the cost to close, the entered fill date and fees); both `CALL`, on the open short's strike, expiration and contracts, `rollChainId: null`.
- **`cycle: PmccRetiredCycle<O> | null`** (declared in `src/main/core/pmcc-cycle.ts`, in the timeline's own field names): `number`, `outcome: O`, `netPerShare` / `netTotal` (4-dp, signed), `rollCount`, `endedOn`, `daysHeld`, and `percentOfMax` — net ÷ the cycle's pre-retirement net credit as a 4-dp percent string, `null` when that max is ≤ 0 or the retired net is below zero. Computed before the write by `retiredCycleFor` → `retireCycle`, the same fold the renderer's preview calls, so the success state equals the preview. `null` only when no unended timeline cycle holds the open short. The renderer labels the percentage `of cycle net credit` when `rollCount > 0`.

Returned by `positions:expire-pmcc-short` and `positions:close-pmcc-short` (contracts and examples on [ipc-handlers](./ipc-handlers.md#positionsexpire-pmcc-short)). The engines' own results in `src/main/core/lifecycle.ts` are different types: `ExpirePmccShortAccepted<S>` = `{ phase: 'PMCC_OPEN'; openShort: S; fillDate: S['expiration'] }` (the terminal fill date can only be the contract's expiration) and `ClosePmccShortEarlyAccepted<S>` = `{ phase: 'PMCC_OPEN'; openShort: S }`. Driven by [us-119 — Retire the PMCC short call](../features/us-119-retire-pmcc-short-call.md).

### `ClosePmccPositionResult`

```typescript
export type ClosePmccPositionResult = {
  position: Pick<PositionRecord, 'id' | 'ticker'> & {
    phase: PmccClosedPhase
    status: 'CLOSED'
    closedDate: string
  }
  leg: LegRecord & { legRole: PmccSettlementLegRole; action: 'SELL' }
  costBasisSnapshot: AppendPmccSnapshotResult<PmccTerminalTriggerEvent>['snapshot']
  settlement: PmccCloseSettlement
  ledger: PmccLedgerResult
}
```

Returned by `positions:close-pmcc` (contract and example on [ipc-handlers](./ipc-handlers.md#positionsclose-pmcc)).

- **`position`:** narrowed to `PMCC_CLOSED` / `CLOSED`, with `closedDate` = the sale's fill date.
- **`leg`:** `LEAPS_CLOSE` / `SELL` / `CALL` on the held LEAPS' strike, expiration and contracts; premium = fill = the sale price, the entered fill date and fees, `rollChainId: null`.
- **`costBasisSnapshot`:** the terminal snapshot, typed through `AppendPmccSnapshotResult<'PMCC_LEAPS_CLOSED'>`, so `triggerEvent` is `'PMCC_LEAPS_CLOSED'` and `finalPnl` is a `string`, never `null`. Its basis figures are the pre-sale ledger's, because the settlement leg contributes nothing.
- **`settlement: PmccCloseSettlement`** (declared in `src/main/core/costbasis.ts`, returned by `settlePmccClose`): `proceeds` (sale × 100 × contracts), `settlementCash` (proceeds − fees), `finalPnl` (settlementCash − the ledger's `basisTotal`) and `percentOfBasis` (finalPnl ÷ basisTotal × 100, 4 dp; `null` when basisTotal ≤ 0). All 4-dp strings.
- **`ledger`:** the ledger the sale settled against; the sale leaves it unchanged.

The engine's own result in `src/main/core/lifecycle.ts` is `{ phase: 'PMCC_CLOSED' }`. See [cost basis](../domain/cost-basis.md#pmcc-close-by-selling-the-leaps-us-120) for the formula. Driven by [us-120 — Close a PMCC by selling the LEAPS](../features/us-120-close-pmcc-position.md).

### `AssignPmccShortPositionResult`

```typescript
export type AssignPmccShortPositionResult = AssignPmccShortClosedResult | AssignPmccShortKeptResult
// shared (AssignPmccShortLegs):
//   assignedLeg: LegRecord & { legRole: 'SHORT_CALL_ASSIGNED' }
//   settlementLegs: Array<LegRecord & { legRole: PmccSettlementLegRole }>
// closed, one member per S in 'EXERCISE' | 'SELL_AND_COVER':
//   settlement: S; position: { id, ticker, phase: PmccClosedPhase, status: 'CLOSED', closedDate: string }
//   costBasisSnapshot: AppendPmccSnapshotResult<'PMCC_ASSIGNMENT_CLOSED'>['snapshot']
//   figures: Extract<PmccAssignmentSettlementResult, { settlement: S }>; ledger: PmccLedgerResult
// kept:
//   settlement: 'COVER_AND_KEEP'; position: { id, ticker, phase: PmccOpenPhase, status: 'ACTIVE', closedDate: null }
//   costBasisSnapshot: AppendPmccSnapshotResult<'PMCC_SHORT_ASSIGNED'>['snapshot']
//   figures: Extract<PmccAssignmentSettlementResult, { settlement: 'COVER_AND_KEEP' }>
//   ledgerBefore: PmccLedgerResult; ledger: PmccLedgerResult
```

Returned by `positions:assign-pmcc-short` (contract and example on [ipc-handlers](./ipc-handlers.md#positionsassign-pmcc-short)). Narrowing `settlement` narrows `figures`, `position` and `costBasisSnapshot` with it.

- **`settlementLegs`:** `[LEAPS_EXERCISED]` for an exercise, `[LEAPS_CLOSE, ASSIGNMENT_COVER]` for a sell and cover, `[ASSIGNMENT_COVER]` for cover and keep.
- **`figures: PmccAssignmentSettlementResult`** (declared in `src/main/core/costbasis.ts`, returned by `settlePmccAssignment`), all 4-dp strings:
  - exercise: `exerciseCost`, `deliveryCash`, `fees`, `settlementCash`, `realizedPnl`, and `extrinsicForfeited`, which is `null` without a LEAPS quote (the service passes none);
  - sell and cover: `saleProceeds`, `shareCost`, `deliveryCash`, `fees`, `settlementCash`, `realizedPnl`, `extrinsicCaptured`;
  - cover and keep: `shareCost`, `deliveryCash`, `coverCost`, `coverPerShare`, `coverDirection`, and the short-side `contribution`.
- **`costBasisSnapshot`:** on a closing settlement `finalPnl` = `realizedPnl` and the basis figures are the pre-assignment ledger's. On cover and keep `finalPnl` is `null` and the basis is the one the cover raised.
- **`ledger` / `ledgerBefore`:** a closing settlement returns the ledger it settled against, which the assignment leaves unchanged. Cover and keep returns the ledger before and after the cover.

The engine's own result (`assignPmccShort` in `src/main/core/lifecycle.ts`) is `{ settlement, phase, closes, closingDate }`. See [cost basis](../domain/cost-basis.md#pmcc-short-call-assignment-us-111) for the formulas. Driven by [us-111 — Record a PMCC short call assignment](../features/us-111-pmcc-short-call-assignment.md).

### `CreatePmccPositionResult`

Returned inside `{ ok: true, ... }` by `positions:create-pmcc`. Every record is narrowed with literals so callers need no casts:

- `position`: `PositionRecord & { strategyType: 'PMCC'; phase: 'PMCC_OPEN'; status: 'ACTIVE'; closedDate: null }`
- `longLeg`: `LegRecord & { legRole: 'LEAPS_OPEN'; action: 'BUY'; instrumentType: 'CALL'; fillPrice: string }`
- `shortLeg`: `LegRecord & { legRole: 'SHORT_CALL_OPEN'; action: 'SELL'; instrumentType: 'CALL'; fillPrice: string }`
- `costBasisSnapshot`: `CostBasisSnapshotRecord & { triggerEvent: 'PMCC_OPEN'; finalPnl: null }`
- `openingDebit`: `PmccOpeningDebitResult` from `calculatePmccOpeningDebit` in `src/main/core/costbasis.ts` — `leapsCost`, `shortCredit`, `fees`, `initialNetDebit`, `netDebitBeforeFees`, `basisPerShare`, `strikeWidthPerShare`, `debitToWidthPercent` (4-dp strings; the ratio is `null` when the strike width is ≤ 0).
- `listItem`: `PmccListItem | null` — the created position's list row, inserted into the cached list without a refetch. **(us-112)** It carries the same `ivr: IvRankPair` a `positions:list` refetch returns.

The preload mirrors it as `IpcCreatePmccPositionResult` (and the payload as `IpcCreatePmccPositionPayload`) in `src/preload/index.d.ts` with the same narrowing. Driven by [us-101 — Open a PMCC position](../features/us-101-open-pmcc-position.md).

### Market-data result shapes

us-32 introduced three result shapes for the market-data IPC channels. These are flat IPC-friendly types (no nested records) and live alongside the position result interfaces in `src/main/schemas.ts` plus mirrored declarations in `src/preload/index.d.ts`.

```typescript
// market-data:stock-quotes success
interface IpcGetStockQuotesResult {
  ok: true
  quotes: Record<string, IpcStockQuote>
}

interface IpcStockQuote {
  price: string // 2 dp
  bid: string // 2 dp
  ask: string // 2 dp
  prevClose: string | null // 2 dp; populated on REST seed, null on stream tick
  volume: number
  timestamp: string // ISO-8601
}

// market-data:set-stock-quote-tickers success
interface IpcSetStockQuoteTickersResult {
  ok: true
  subscribedTickers: string[]
}

// market-data:market-status success
interface IpcGetMarketStatusResult {
  ok: true
  status: IpcMarketStatus
}

interface IpcMarketStatus {
  isOpen: boolean
  nextOpen: string // ISO-8601
  nextClose: string // ISO-8601
  session: 'regular' | 'pre' | 'post' | 'closed'
}

// market-data:stock-quote push event payload (main → renderer)
interface IpcStockQuoteEvent {
  ticker: string
  quote: IpcStockQuote // prevClose is always null on a tick
}

// market-data:stream-error push event payload (main → renderer)
interface IpcStreamErrorEvent {
  feed: 'stockQuotes' | 'optionQuotes' | 'optionTrades'
  code: string // mirrors provider StreamError.code
  message: string
  reconnectable: boolean
}
```

`change` and `changePercent` are intentionally **not** part of `IpcStockQuote` — the renderer derives both from `(price, prevClose)` so the math lives in one place. Driven by [us-32 — Live Position Prices](../features/us-32-live-position-prices.md).

**(us-119)** `market-data:stock-close` returns `StockCloseResult = { close: string | null }` (exported from `src/main/schemas.ts` next to [`GetStockClosePayloadSchema`](#getstockclosepayloadschema)): a 4-dp close, or `null` when there is no bar, the provider is not configured, or the provider call failed. Unlike `IpcStockQuote` the close is 4 dp, not 2. Driven by [us-119 — Retire the PMCC short call](../features/us-119-retire-pmcc-short-call.md).

<!-- /generated -->

<!-- generated:from us-2,us-4,us-5,us-6,us-7,us-8,us-9,us-10,us-11,us-12,us-13,us-14,us-15,us-32,us-33,us-35,us-37,us-44,us-57-58,us-121,us-101,us-103,us-104,us-105,us-115,us-119,us-120,us-111,us-127,us-114,us-128,us-112 -->

## Driven by

- [us-2 — Position list](../features/us-2-position-list.md) — `PositionListItem` shape
- [us-4 — Close a CSP early](../features/us-4-close-csp.md) — `CloseCspPayloadSchema`, `PositionRecord` / `LegRecord` / `CostBasisSnapshotRecord` canonical forms, `GetPositionResult`, `CloseCspPositionResult`
- [us-5 — Record CSP expiration](../features/us-5-record-csp-expiration.md) — `ExpireCspPayloadSchema`, `ExpireCspPositionResult`, `LegAction` extension `+ 'EXPIRE'`
- [us-6 — Record CSP assignment](../features/us-6-record-csp-assignment.md) — `AssignCspPayloadSchema`, `AssignCspPositionResult`, `LegAction` extension `+ 'ASSIGN'`, `OptionType → InstrumentType` rename `+ 'STOCK'`
- [us-7 — Open a covered call](../features/us-7-open-covered-call.md) — `OpenCcPayloadSchema`, `OpenCcPositionResult`
- [us-8 — Close a covered call early](../features/us-8-close-cc-early.md) — `CloseCcPayloadSchema`, `CloseCcPositionResult` (no snapshot)
- [us-9 — Record CC expiring worthless](../features/us-9-record-cc-expiration.md) — `ExpireCcPayloadSchema`, `ExpireCcPositionResult` (no snapshot, includes `sharesHeld`)
- [us-10 — Record shares called away](../features/us-10-record-call-away.md) — `RecordCallAwayPayloadSchema`, `RecordCallAwayResult`, `LegAction` extension `+ 'EXERCISE'`, shared `PositionIdSchema` extraction, `LEG_ACTION_VALUES` constant
- [us-11 — Wheel leg chain display](../features/us-11-wheel-leg-chain-display.md) — `GetPositionResult.allSnapshots` field, `LegRole` additions `CALLED_AWAY` + `CC_EXPIRED` (replacing generic `CC_CLOSE` / `EXPIRE` for terminal CC events)
- [us-12 — Roll an open CSP out](../features/us-12-roll-csp.md) — `RollCspPayloadSchema` (with strict YYYY-MM-DD regex), `RollCspResult`
- [us-13 — Roll a CSP down and out](../features/us-13-roll-csp-down-and-out.md) (planned) — `RollCspPayloadSchema` validation relaxation (same-expiration strike-only rolls), planned `rollCount: number` field on `GetPositionResult`
- [us-14 — Roll an open covered call](../features/us-14-roll-cc.md) — `RollCcPayloadSchema`, `RollCcResult`, shared `RollPayloadBaseSchema` + `RollResultBase` extraction, `IsoDateRegex` / `IsoDateMessage` constants
- [us-15 — Roll pair timeline grouping](../features/us-15-roll-pair-timeline.md) — `LegRecord.rollChainId` field (surfaced through `getPosition` for the leg-history table)
- [us-32 — Live Position Prices](../features/us-32-live-position-prices.md) — `GetStockQuotesPayloadSchema`, `SetStockQuoteTickersPayloadSchema`, `IpcStockQuote` / `IpcMarketStatus` / push-event payloads
- [us-33 — Option mid + unrealized P&L](../features/us-33-option-mid-pnl.md) — `GetOptionSnapshotsPayloadSchema`
- [us-35 — Assignment detection and auto-transition](../features/us-35-assignment-detection.md) — `ConfirmAssignmentPayloadSchema`, `DismissAssignmentPayloadSchema`, `PendingAssignmentNotification` shape (with bespoke `code` error envelope)
- [us-37 — Paper/live broker environment toggle](../features/us-37-paper-live-broker-environment-toggle.md) — `BrokerEnvironmentSchema`, `SaveAlpacaCredentialsPayloadSchema`, `RemoveAlpacaCredentialsPayloadSchema`, `SetActiveBrokerEnvironmentPayloadSchema`, `TestStoredAlpacaConnectionPayloadSchema`, `TestConnectionPayloadSchema` (discriminated union on `vendor`), `CredentialStatus` / `TestSettingsConnectionResult` / `SaveAlpacaCredentialsResult` shapes
- [us-44 — IVR snapshot store and scheduler](../features/us-44-ivr-snapshot-store-and-scheduler.md) — `CollectIvrNowBatchSchema` (result-validation schema for the no-payload `ivr:collect-now` boundary)
- [us-57-58 — Configurable alert thresholds](../features/us-57-58-configurable-alert-thresholds.md) — `SaveAlertDefaultsPayloadSchema`, `SaveAlertOverridesPayloadSchema`
- [us-121 — IV rank from our own IV history](../features/us-121-iv-rank-from-own-iv-history.md) — `CollectIvrNowBatchSchema.skippedReason` narrowed to `'market_data_unavailable'`; the reshaped `IpcIvRank` / new `IpcIvRankAbsence` are TypeScript mirrors, not Zod schemas (see [ipc-handlers](./ipc-handlers.md))
- [us-101 — Open a PMCC position](../features/us-101-open-pmcc-position.md) — `CreatePmccPositionPayloadSchema` / `CreatePmccPositionPayload` / `CreatePmccPositionResult`, shared `IsoDateSchema`, `PmccLegSummary` / `PmccListSummary` / `PositionListItemBase` / `WheelListItem` / `PmccListItem`, `LegRecord.fees`, `WheelPhase + 'PMCC_OPEN'`, `LegRole + 'LEAPS_OPEN' / 'SHORT_CALL_OPEN'`, `TriggerEvent + 'PMCC_OPEN'`; renderer `pmccEntrySchema(today)`, `EMPTY_PMCC_DEFAULTS`, `toCreatePmccPayload`, `ISO_DATE_REGEX`
- [us-103 — PMCC cost-basis ledger](../features/us-103-pmcc-cost-basis.md) — `LegRole + 'LEAPS_CLOSE' / 'SHORT_CALL_CLOSE' / 'SHORT_CALL_EXPIRED' / 'SHORT_CALL_ASSIGNED'`, `PmccLegRole` / `isPmccLegRole` (from `PMCC_LEG_ROLE_VALUES`), `PmccTriggerEvent` + `TriggerEvent = WheelTriggerEvent | PmccTriggerEvent`, `GetPositionResult.pmccLedger`, `PmccListSummary` basis fields, `AppendPmccSnapshotResult<T>`, dev-only `TestPmccLegEventPayloadSchema` / `TestPmccLegEventPayload` / `TestPmccLegEventPayloadInput`
- [us-104 — Roll a PMCC short call](../features/us-104-roll-pmcc-short-call.md) — `RollPmccShortCallPayloadSchema` / `RollPmccShortCallPayload` / `RollPmccShortCallResult`, generic `RollResultBase<Phase>` (with `RollCspResult` / `RollCcResult` as aliases), `GetPositionResult.pmccOpenLegs` / `PmccOpenLegs`; renderer `rollPmccShortCallSchema(ctx)`, `RollPmccShortCallContext`, `EMPTY_ROLL_PMCC_SHORT_CALL_DEFAULTS`, `toRollPmccShortCallPayload`, `moneySchema` / `inputToNumber` moved to `schemas/common.ts`
- [us-105 — Roll the PMCC LEAPS](../features/us-105-roll-pmcc-leaps.md) — `RollPmccLeapsPayloadSchema` / `RollPmccLeapsPayload` / `RollPmccLeapsResult`, `RollLegPair<From, To>`, `RollResultBase<Phase, From, To>`, nullable `PmccListSummary.short`; renderer `rollPmccLeapsSchema(ctx)`, `RollPmccLeapsContext`, `EMPTY_ROLL_PMCC_LEAPS_DEFAULTS`, `toRollPmccLeapsPayload`, `decidedDate` in `schemas/common.ts`
- [us-115 — Sell a subsequent PMCC short call](../features/us-115-sell-subsequent-pmcc-short-call.md) — `SellPmccShortPayloadSchema` / `SellPmccShortPayload` / `SellPmccShortResult`; `PMCC_LEAPS_ONLY` reservation dropped (no new enum value, role or trigger); renderer `sellPmccShortSchema(ctx)`, `SellPmccShortFormContext`, `SellPmccShortFormValues`, `EMPTY_SELL_PMCC_SHORT_DEFAULTS`, `toSellPmccShortPayload`, `SELL_SHORT_FORM_FIELDS`, exported `pmccLegSchema` / `PmccLegFormSlice`
- [us-119 — Retire the PMCC short call](../features/us-119-retire-pmcc-short-call.md) — `ExpirePmccShortPayloadSchema` / `ExpirePmccShortPayload`, `ClosePmccShortPayloadSchema` / `ClosePmccShortPayload`, `PMCC_SHORT_RETIREMENT` with `PmccShortRetirementKind<O>` / `PmccShortRetireLeg<O>`, `ExpirePmccShortResult` / `ClosePmccShortResult` (over the private `RetirePmccShortResult<O>`, carrying `PmccRetiredCycle<O>`), `GetStockClosePayloadSchema` / `GetStockClosePayload` / `StockCloseResult`; first production writers of `SHORT_CALL_EXPIRED` / `SHORT_CALL_CLOSE` and `PMCC_SHORT_EXPIRED` / `PMCC_SHORT_CLOSED` (no new enum value, role or trigger); renderer `closePmccShortSchema(ctx)`, `ClosePmccShortFormContext`, `ClosePmccShortFormValues`, `EMPTY_CLOSE_PMCC_SHORT_DEFAULTS`, `toClosePmccShortPayload`
- [us-120 — Close a PMCC by selling the LEAPS](../features/us-120-close-pmcc-position.md) — `WheelPhase + 'PMCC_CLOSED'` with `PmccPhase` / `PmccOpenPhase` / `PmccClosedPhase`, `PmccSettlementLegRole` / `PmccBasisLegRole` / `isPmccBasisLegRole`, `PmccTriggerEvent + 'PMCC_LEAPS_CLOSED'` with `PmccTerminalTriggerEvent`, `ClosePmccPayloadSchema` / `ClosePmccPayload` / `ClosePmccPositionResult`, `PmccCloseSettlement`, per-trigger `AppendPmccSnapshotOptions<T>` / `AppendedPmccSnapshot<T>`; first production writer of `LEAPS_CLOSE`; renderer `closePmccSchema(ctx)`, `ClosePmccFormContext`, `ClosePmccFormValues`, `SALE_PRICE_REQUIRED`, `closePmccDefaults`, `toClosePmccPayload`
- [us-111 — Record a PMCC short call assignment](../features/us-111-pmcc-short-call-assignment.md) — `LegRole + 'LEAPS_EXERCISED' / 'ASSIGNMENT_COVER'`, exported `PMCC_SETTLEMENT_ROLE_VALUES` with `isPmccSettlementLegRole`, `PmccTriggerEvent + 'PMCC_ASSIGNMENT_CLOSED' / 'PMCC_SHORT_ASSIGNED'` (the first joining `PmccTerminalTriggerEvent`), `PmccAssignmentSettlement`, `PMCC_ASSIGNMENT_SETTLEMENT` / `PmccAssignmentOutcome`, `AssignPmccShortPayloadSchema` / `AssignPmccShortPayload` / `AssignPmccShortPositionResult`, `PmccAssignmentSettlementResult`, `PMCC_ASSIGNMENT_READS`; first production writer of `SHORT_CALL_ASSIGNED`; renderer `assignPmccShortSchema(ctx)`, `AssignPmccFormContext`, `AssignPmccFormValues`, `fieldsReadBy`, `assignPmccDefaults`, `toAssignPmccShortPayload`
- [us-127 — Covered-call roll fill-date window](../features/us-127-cc-roll-fill-date-window.md) — `RollCcPayloadSchema.fillDate` tightened to `IsoDateSchema`; renderer `rollCcSchema(ctx)`, `RollCcSchemaContext`, `RollCcFormValues`, `rollCcFillDateIssue`
- [us-114 — IV rank context in the PMCC Roll Short Call sheet](../features/us-114-pmcc-roll-ivr-context.md) — `PositionDetailResult.ivr` (`IvRankPair`) and `PositionDetailResult.nextEarnings`
- [us-128 — One clock for today and DTE](../features/us-128-one-clock-for-today-and-dte.md) — no schema change; services take the Eastern `today` from their handler (`ServiceToday`), and `registerParsedPositionHandler` no longer takes `db`
- [us-112 — IVR on the PMCC position card](../features/us-112-pmcc-card-ivr.md) — `PositionListItemBase.ivr: IvRankPair`; `CreatePmccPositionResult.listItem` carries it
<!-- /generated -->

<!-- generated:from us-35 -->

## Assignment payloads and result shapes

US-35 adds the renderer → main schemas for confirming and dismissing a detected assignment. Both schemas have the same single-field shape today and live in `src/main/schemas.ts`.

### Payload schemas

```typescript
export const ConfirmAssignmentPayloadSchema = z.object({
  pendingAssignmentId: z.number().int().positive()
})
export type ConfirmAssignmentPayload = z.infer<typeof ConfirmAssignmentPayloadSchema>

export const DismissAssignmentPayloadSchema = z.object({
  pendingAssignmentId: z.number().int().positive()
})
export type DismissAssignmentPayload = z.infer<typeof DismissAssignmentPayloadSchema>
```

`pendingAssignmentId` references `pending_assignments.id` (INTEGER PRIMARY KEY AUTOINCREMENT) — note that this is an integer in contrast to position UUIDs, because `pending_assignments` is the only table us-35 introduced with autoincrement keys. The two schemas are kept as separate named exports rather than aliased so that future divergence (e.g. adding a `confirmedAt` override on the confirm path) is purely additive. Bound to `assignments:confirm` and `assignments:dismiss` respectively. The matching `assignments:list-pending` handler takes no payload and `assignments:run-detection-now` takes no payload, so neither has a schema.

### Result shapes

```typescript
// assignments:list-pending success — note this type lives in src/preload/index.d.ts
// alongside the bridge, not src/main/schemas.ts.
interface PendingAssignmentNotification {
  id: number
  ticker: string
  strike: string // 2 dp
  expiration: string // ISO date
  contractType: 'put' | 'call'
  qty: number
  transactionTime: string // ISO-8601
  positionId: string // UUID — corrected from the plan's INTEGER spec to match
  // the existing positions/legs TEXT primary-key scheme
}

// assignments:confirm success
interface ConfirmAssignmentResult {
  position: { id: string; phase: 'HOLDING_SHARES'; assignedAt: string }
}

// assignments:dismiss success
interface DismissAssignmentResult {
  dismissedAt: string // ISO-8601
}
```

The confirm and dismiss error envelopes carry an extra top-level `code` field (`'NOT_FOUND' | 'NOT_PENDING' | 'TRANSITION_REJECTED'` for confirm; `'NOT_FOUND' | 'NOT_PENDING'` for dismiss) alongside `errors[]`. This sits outside the standard `handleIpcCall` shape — see the `pendingAssignmentErrorResponse` helper in `src/main/ipc/assignments.ts` for the mapping. Driven by [us-35 — Assignment detection and auto-transition](../features/us-35-assignment-detection.md).

<!-- /generated -->

<!-- generated:from us-37,us-99 -->

## Settings payloads and result shapes

US-37 added broker/settings-specific schemas to `src/main/schemas.ts`; US-99 narrowed the connection-test payload to Alpaca and reshaped `CredentialStatus` when Massive was retired.

### Payload schemas

```ts
const NonEmptyTrimmedStringSchema = z.string().trim().min(1, 'Required')

export const SaveAlpacaCredentialsPayloadSchema = z.object({
  environment: BrokerEnvironmentSchema,
  keyId: NonEmptyTrimmedStringSchema,
  secret: NonEmptyTrimmedStringSchema
})

export const RemoveAlpacaCredentialsPayloadSchema = z.object({
  environment: BrokerEnvironmentSchema
})

export const SetActiveBrokerEnvironmentPayloadSchema = z.object({
  environment: BrokerEnvironmentSchema
})

export const TestStoredAlpacaConnectionPayloadSchema = z.object({
  environment: BrokerEnvironmentSchema
})

// US-99: a plain object with a single vendor literal. The former
// z.discriminatedUnion('vendor', [{ vendor: 'massive' }, { vendor: 'alpaca', … }]) is gone;
// a payload carrying vendor: 'massive' now fails validation (invalid_literal on `vendor`).
export const TestConnectionPayloadSchema = z.object({
  vendor: z.literal('alpaca'),
  environment: BrokerEnvironmentSchema,
  keyId: NonEmptyTrimmedStringSchema,
  secret: NonEmptyTrimmedStringSchema
})
```

- `BrokerEnvironmentSchema` is the shared `'paper' | 'live'` enum used across save/remove/switch/test payloads.
- All user-entered credential fields are trimmed before validation.
- `settings:test-stored-alpaca-connection` validates only the target environment because secrets are loaded from encrypted persistence in the main process.
- The `vendor` literal is kept (rather than dropping the field) so the renderer's discriminant and the `TestConnectionResult.vendor` tag stay aligned.

### Result shapes

```ts
type CredentialStatus = {
  marketData: 'configured' | 'missing' // US-99 — activeBrokerEnv !== 'none' || hasFallbackCredentials()
  alpacaPaper: 'configured' | 'missing'
  alpacaLive: 'configured' | 'missing'
  activeBrokerEnv: 'paper' | 'live' | 'none'
  alpacaPaperAccountNumberMasked: string | null
  alpacaLiveAccountNumberMasked: string | null
  // removed by US-99: massive, massiveLastCheckedAt
}

type TestSettingsConnectionResult =
  | {
      ok: true
      vendor: 'alpaca'
      environment: 'paper' | 'live'
      accountNumberMasked: string
    }
  | { ok: false; errorCode: ConnectionErrorCode; message: string }
// removed by US-99: { ok: true; vendor: 'massive'; status: 'connected' }

type ConnectionErrorCode =
  | 'auth_failed'
  | 'rate_limited'
  | 'environment_mismatch'
  | 'network_error'
  | 'unknown'

type SaveAlpacaCredentialsResult = {
  status: CredentialStatus
  test: Extract<TestSettingsConnectionResult, { ok: true }>
}
```

These shapes back the renderer settings API in `src/renderer/src/api/settings.ts` (and `src/preload/index.d.ts`), and are returned by the `settings:*` IPC handlers documented in [contracts/ipc-handlers.md](./ipc-handlers.md). The e2e mock surface `WHEELBASE_MOCK_SETTINGS_CONNECTIONS` (`MockSettingsConnectionConfig` in `src/main/index.ts`) mirrors the result union and has only an `alpaca` key since US-99.

<!-- /generated -->

<!-- generated:from us-63 -->

## Watchlist payloads

Introduced by [us-63](../features/us-63-manage-watchlist.md) in `src/main/schemas.ts`,
backing the `watchlist:*` handlers in [contracts/ipc-handlers.md](./ipc-handlers.md).

- **`WatchlistAddPayloadSchema`** — `{ ticker, notes?, ownBelowPrice?, ivrTrigger?,
postEarningsOnly?, coreHolding? }`. `ticker` is trimmed, uppercased, and matched
  against `^[A-Z]{1,5}$` (the same rule as the shared `tickerSchema`); `notes` is
  `≤ 500` chars; `ownBelowPrice` is a positive number or null; `ivrTrigger` is an
  integer `0–100` or null; the two booleans default to `false`. The inferred
  `WatchlistAddPayload` type is exported alongside.
- **`WatchlistRemovePayloadSchema`** — `{ ticker }` with the same normalize/validate
  rule.
- **`WatchlistEntryRecord`** — result interface (not a Zod schema): `{ ticker; notes:
string | null; ownBelowPrice: string | null; ivrTrigger: number | null;
postEarningsOnly: boolean; coreHolding: boolean; addedAt: string }`.

The renderer mirrors the ticker rule in its own form schema
(`src/renderer/src/schemas/watchlist.ts`, `watchlistEntrySchema`) for client-side
validation and messages ("Enter a ticker symbol" / "Enter a valid ticker symbol").

<!-- /generated -->

<!-- Hand-written sections below this line are preserved across regeneration. -->
