# ADR: PMCC phase and leg-role names

<!-- generated:from us-101,us-115,us-119 -->

## Decision

PMCC phases live on the shared `WheelPhase` enum under a `PMCC_` prefix. US-101 adds only the phase it produces:

- **Added:** `PMCC_OPEN`. `TriggerEvent` also gains `PMCC_OPEN`.
- **Reserved by name, not added:** `PMCC_CLOSED` (US-111 / US-120).
- **Reservation dropped (US-115):** `PMCC_LEAPS_ONLY`. US-101 reserved it for US-119 / US-115, meaning the short call is gone and the LEAPS is still held. US-115 decided that `PMCC_OPEN` stays the only open PMCC phase. Whether a short is open is derived from the open legs (`pmccOpenLegs.short`) and never stored. "LEAPS open · no short call" and "LEAPS + short call open" are labels computed by the renderer's `pmccCoverageLabel`, not phases. US-115, US-119 and US-120 share this convention.
- **Confirmed by US-119.** Retiring the short call (expired worthless, or bought back early) writes no phase. Both engines, `expirePmccShort` and `closePmccShortEarly`, return `{ phase: 'PMCC_OPEN' }`. The `positions` row, including `updated_at`, is not touched, as with US-104 / US-105. "LEAPS open · no short call" is `pmccOpenLegs.short === null`. No `PMCC_LEAPS_ONLY` is added, and the name reserved "for US-119 / US-115" is retired.

Leg roles:

- **Added:** `LEAPS_OPEN` (`BUY`, `CALL`) and `SHORT_CALL_OPEN` (`SELL`, `CALL`). US-115 writes a second, post-entry `SHORT_CALL_OPEN` for each subsequent short and adds no role.
- **Reserved by US-101:** `SHORT_CALL_CLOSE`, `SHORT_CALL_EXPIRED`, `LEAPS_CLOSE`, `SHORT_CALL_ASSIGNED`. All six PMCC roles exist in the enum by the time US-115 lands.
- **First written by US-119:** `SHORT_CALL_EXPIRED` and `SHORT_CALL_CLOSE`, the two terminal legs that retire a short call. US-119 adds no role, action or trigger event. Each outcome's leg role, action and snapshot trigger are paired in one map, `PMCC_SHORT_RETIREMENT` in `src/main/schemas.ts`:

  | Outcome   | Leg role             | Action   | Snapshot trigger     |
  | --------- | -------------------- | -------- | -------------------- |
  | `EXPIRED` | `SHORT_CALL_EXPIRED` | `EXPIRE` | `PMCC_SHORT_EXPIRED` |
  | `CLOSED`  | `SHORT_CALL_CLOSE`   | `BUY`    | `PMCC_SHORT_CLOSED`  |

  Because the triple lives in one place, an expiry can never carry a `BUY` leg or a `PMCC_SHORT_CLOSED` snapshot. The result types are `RetirePmccShortResult<O>` keyed by outcome (`ExpirePmccShortResult`, `ClosePmccShortResult`). The expired leg has the wheel `CC_EXPIRED` shape (premium `'0.0000'`, `fill_price NULL`, `fill_date` = the contract's expiration, fees `'0.0000'`). The close leg carries the buyback price, the entered fill date and fees. Neither has a `roll_chain_id`. See [us-119 — Retire the PMCC short call](../../features/us-119-retire-pmcc-short-call.md).

Labels:

- `PHASE_LABEL.PMCC_OPEN` and `PHASE_LABEL_SHORT.PMCC_OPEN` are `'LEAPS + short call open'`. Since US-115, the detail header's `PhaseBadge` shows `pmccCoverageLabel` for a `PMCC_OPEN` position instead, and `PHASE_LABEL.PMCC_OPEN` stays for the list.
- `LEG_ROLE_LABEL` maps the two roles to `'Buy LEAPS call'` / `'Sell short call'`.
- `PHASE_COLOR.PMCC_OPEN` is distinct from every wheel phase.

## Context / Why

- The story forbids overloading `CC_OPEN`.
- The prefix keeps the wheel-only jobs' SQL `phase IN (…)` filters correct by construction: a PMCC phase can never match a wheel filter.
- Only produced phases enter the enum, so exhaustive `Record<WheelPhase, …>` maps never need entries for phases that nothing can reach.
- **Why no LEAPS-only phase (US-115).** The code already answers "is a short open?" by replaying legs (US-104 – US-108), and US-107 had rejected a LEAPS-only phase. Adding one would force:
  - a migration of every existing PMCC row;
  - a phase write in US-104, US-105 and US-119;
  - new entries in every `Record<WheelPhase, …>` map.

  All of that would be for a fact the legs already carry.

- **Why US-119 kept it that way.** Every reader already gets coverage from the replayed legs: `PositionDetailPage`, `list-positions-pmcc.ts`, `evaluate-alerts.ts`, US-109's timeline and `rollPmccLeaps`, which already runs on a LEAPS-only `PMCC_OPEN` position. A second phase would have to be kept in step with the legs by every writer (US-104's roll of an expired short, US-111, US-115, US-119, US-120). It would also break `requirePmccOpenPhase` in the two shipped roll engines for a LEAPS-only position, and it could not say "1 of 3 covered". The question was resolved in the options-expert review of US-119.
- **Why US-119 reused the reserved roles.** Every reader already understands them. `currentShortCallLeg` treats both as closing, so US-106's alerts resolve on the next run with no alert change. The US-103 ledger gives `EXPIRE` zero cash and `BUY` a debit on the `SHORT` side, so only the buyback moves the basis. US-109 folds both into `SHORT_END` rows. The story forbids overloading the wheel's `CC_EXPIRED` / `CC_CLOSE`. The leg's `fill_date` is the day the short was retired, which is the fill-date floor US-115 and US-120 read.

## Alternatives considered

- **A separate `PmccPhase` enum with a `phase` union type.** Rejected: it adds a second type everywhere a phase is read.
- **Overload `CC_OPEN` and tell the strategies apart by `strategy_type`.** Rejected by the story.
- **Add `PMCC_LEAPS_ONLY` as reserved** (US-115). The story's Technical Notes read "requires the LEAPS-only phase … returns the LEAPS-plus-short phase". Rejected, and the decision was kept when US-115's Open Question 3 was resolved.
- **Add `PMCC_LEAPS_ONLY` when US-119 first produces the LEAPS-only state** (US-119). Rejected: every `Record<WheelPhase, …>` map gains an entry, both roll engines need a wider guard, and the phase can disagree with the legs (for example after a `_test:pmcc-record-leg-event` row).
- **Store a coverage flag on `positions`** (US-119). Rejected: the same drift risk, and no reader needs it.
- **New terminal roles such as `SHORT_CALL_EXPIRE` / `SHORT_CALL_BUYBACK`** (US-119). Rejected: they duplicate names already in the enum and in the ledger's role-to-side map.
- **`fill_date` = the day the expiration was recorded** (US-119). Rejected: it gives the timeline the wrong cycle length and gives US-115 the wrong floor.

## Consequences

- US-101 owns these names. US-119, US-120 and US-111 consume them. US-120 or US-111 adds `PMCC_CLOSED` when it first produces it. US-115 and US-119 add no phase.
- After a retirement the detail header reads `LEAPS open · no short call` from `pmccCoverageLabel`, not from `PHASE_LABEL`. It offers `Sell Short Call →` (US-115) and no longer offers `Record Expiration →` or `Close Short Early →` (US-119).
- Header gating must check `phase === 'PMCC_OPEN'` as well as the open legs. US-120 keeps `pmccOpenLegs` non-null on a closed PMCC, so the legs alone would still offer open-position actions.
- Adding a phase value forces every `Record<WheelPhase, …>` map (label, short label, colour) to handle it at compile time.
- Wheel-only jobs need no PMCC-specific code. See [pmcc-list-item-discriminated-union](./pmcc-list-item-discriminated-union.md).

## Sources

- [extract: us-101](../../.extracts/us-101.md)
- [extract: us-115](../../.extracts/us-115.md)
- [extract: us-119](../../.extracts/us-119.md)
- [feature: us-101-open-pmcc-position](../../features/us-101-open-pmcc-position.md)
- [feature: us-115-sell-subsequent-pmcc-short-call](../../features/us-115-sell-subsequent-pmcc-short-call.md)
- [feature: us-119-retire-pmcc-short-call](../../features/us-119-retire-pmcc-short-call.md)
<!-- /generated -->
