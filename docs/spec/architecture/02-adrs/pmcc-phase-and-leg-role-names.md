# ADR: PMCC phase and leg-role names

<!-- generated:from us-101,us-115,us-119,us-120,us-111 -->

## Decision

PMCC phases live on the shared `WheelPhase` enum under a `PMCC_` prefix. US-101 adds only the phase it produces:

- **Added:** `PMCC_OPEN`. `TriggerEvent` also gains `PMCC_OPEN`.
- **Added by US-120:** `PMCC_CLOSED`, the one terminal PMCC phase, which US-101 had reserved by name. `PmccPhase = Extract<WheelPhase, 'PMCC_OPEN' | 'PMCC_CLOSED'>`, with `PmccOpenPhase` (what every PMCC write guard accepts; `requirePmccOpenPhase` asserts it) and `PmccClosedPhase` (what `closePmccLeaps` returns). Selling the LEAPS writes `phase = 'PMCC_CLOSED'`, `status = 'CLOSED'` and `closed_date`. US-111's two closing assignment settlements land on the same value. How the PMCC closed is read from the terminal legs (`LEAPS_CLOSE`, or `SHORT_CALL_ASSIGNED` with `LEAPS_EXERCISED` / `LEAPS_CLOSE`) and the terminal snapshot's `trigger_event` (`PMCC_LEAPS_CLOSED` or `PMCC_ASSIGNMENT_CLOSED`, both in `PmccTerminalTriggerEvent`), not from a second closed phase. US-111's cover and keep stays `PMCC_OPEN` with no short.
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

- **First written by US-120:** `LEAPS_CLOSE`, `SELL` / `CALL`, on the LEAPS held now (`currentLeapsLeg`, so after a LEAPS roll it is the roll's `ROLL_TO` contract), selling all its contracts at the entered price, fill date and fees, with no `roll_chain_id`. It is a **settlement** leg (`PmccSettlementLegRole`): the US-103 ledger gives it no contribution, see [pmcc-contributions-by-role-and-action](./pmcc-contributions-by-role-and-action.md). A new `LEAPS_SOLD` role was rejected as a duplicate of the reserved name. See [us-120 — Close a PMCC by selling the LEAPS](../../features/us-120-close-pmcc-position.md).

- **Added and first written by US-111:** the first production writer of `SHORT_CALL_ASSIGNED`, plus two new settlement roles, `LEAPS_EXERCISED` (`EXERCISE` / `CALL`, filled at the LEAPS strike) and `ASSIGNMENT_COVER` (`BUY` / `STOCK`, filled at the share price, on the short's strike and expiration). Both join `LEAPS_CLOSE` in `PMCC_SETTLEMENT_ROLE_VALUES`, so all eight PMCC roles now exist. Sell and cover reuses `LEAPS_CLOSE` `SELL`. Each settlement's outcome is paired in one map, `PMCC_ASSIGNMENT_SETTLEMENT` in `src/main/schemas.ts`:

  | Settlement       | LEAPS leg role    | Phase after   | Snapshot trigger         |
  | ---------------- | ----------------- | ------------- | ------------------------ |
  | `EXERCISE`       | `LEAPS_EXERCISED` | `PMCC_CLOSED` | `PMCC_ASSIGNMENT_CLOSED` |
  | `SELL_AND_COVER` | `LEAPS_CLOSE`     | `PMCC_CLOSED` | `PMCC_ASSIGNMENT_CLOSED` |
  | `COVER_AND_KEEP` | none              | `PMCC_OPEN`   | `PMCC_SHORT_ASSIGNED`    |

  Sell and cover and cover and keep also write `ASSIGNMENT_COVER`. The wheel roles `ASSIGN` / `CALLED_AWAY` were rejected: they mean shares received or delivered on a wheel, and `isPmccLegRole` would reject them. A `LEAPS_CLOSE` with action `EXERCISE` was also rejected, because every reader would branch on the action. The role and trigger names shipped as assumptions pending John. See [us-111 — Record a PMCC short call assignment](../../features/us-111-pmcc-short-call-assignment.md).

Labels:

- `PHASE_LABEL.PMCC_OPEN` and `PHASE_LABEL_SHORT.PMCC_OPEN` are `'LEAPS + short call open'`. Since US-115, the detail header's `PhaseBadge` shows `pmccCoverageLabel` for a `PMCC_OPEN` position instead, and `PHASE_LABEL.PMCC_OPEN` stays for the list.
- `LEG_ROLE_LABEL` maps the two roles to `'Buy LEAPS call'` / `'Sell short call'`. US-111 adds `'Short call assigned'`, `'LEAPS sold to close'`, `'LEAPS exercised'` and `'Shares bought to deliver'`.
- `PHASE_COLOR.PMCC_OPEN` is distinct from every wheel phase.
- `PHASE_LABEL.PMCC_CLOSED` is `'PMCC Closed'`, `PHASE_LABEL_SHORT.PMCC_CLOSED` is `'Closed'` and `PHASE_TOKEN.PMCC_CLOSED` is `'text-muted'` (US-120). A closed PMCC's header badge reads `PMCC Closed`; `pmccCoverageLabel` is shown only for `PMCC_OPEN`.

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

- **Why `PMCC_CLOSED` (US-120).** The story forbids overloading `WHEEL_COMPLETE` and a second closed phase. `PMCC_CLOSED` is the name US-101 reserved, and the `PMCC_` prefix keeps the wheel jobs' `phase IN (…)` filters and `evaluate-alerts`' `phase = 'PMCC_OPEN'` filter correct by construction, so a closed PMCC falls out of both with no code change.

## Alternatives considered

- **A separate `PmccPhase` enum with a `phase` union type.** Rejected: it adds a second type everywhere a phase is read.
- **Overload `CC_OPEN` and tell the strategies apart by `strategy_type`.** Rejected by the story.
- **Add `PMCC_LEAPS_ONLY` as reserved** (US-115). The story's Technical Notes read "requires the LEAPS-only phase … returns the LEAPS-plus-short phase". Rejected, and the decision was kept when US-115's Open Question 3 was resolved.
- **Add `PMCC_LEAPS_ONLY` when US-119 first produces the LEAPS-only state** (US-119). Rejected: every `Record<WheelPhase, …>` map gains an entry, both roll engines need a wider guard, and the phase can disagree with the legs (for example after a `_test:pmcc-record-leg-event` row).
- **Store a coverage flag on `positions`** (US-119). Rejected: the same drift risk, and no reader needs it.
- **New terminal roles such as `SHORT_CALL_EXPIRE` / `SHORT_CALL_BUYBACK`** (US-119). Rejected: they duplicate names already in the enum and in the ledger's role-to-side map.
- **`WHEEL_COMPLETE` plus `strategy_type`, or `PMCC_COMPLETE`** (US-120). Rejected: the story forbids the first, and the second has no precedent where `PMCC_CLOSED` was reserved.
- **`fill_date` = the day the expiration was recorded** (US-119). Rejected: it gives the timeline the wrong cycle length and gives US-115 the wrong floor.

## Consequences

- US-101 owns these names. US-119, US-120 and US-111 consume them. US-120 added `PMCC_CLOSED` when it first produced it. US-111 added two settlement roles and no phase. US-115 and US-119 add no phase.
- After a retirement the detail header reads `LEAPS open · no short call` from `pmccCoverageLabel`, not from `PHASE_LABEL`. It offers `Sell Short Call →` (US-115) and no longer offers `Record Expiration →` or `Close Short Early →` (US-119).
- Header gating must check `phase === 'PMCC_OPEN'` as well as the open legs. US-120 keeps `pmccOpenLegs` non-null on a closed PMCC (clearing it would drop the closed card from the list), so the legs alone would still offer open-position actions. Since US-120 every PMCC header button sits inside one `PMCC_OPEN` fragment in `PositionDetailActions`.
- Adding `PMCC_CLOSED` forced `KNOWN_PMCC_PHASES` and the four renderer `Record<WheelPhase, …>` maps to name it, and `derivePmccCardDisplay` / `PmccCard` treat it as closed.
- Adding a phase value forces every `Record<WheelPhase, …>` map (label, short label, colour) to handle it at compile time.
- Wheel-only jobs need no PMCC-specific code. See [pmcc-list-item-discriminated-union](./pmcc-list-item-discriminated-union.md).

## Sources

- [extract: us-101](../../.extracts/us-101.md)
- [extract: us-115](../../.extracts/us-115.md)
- [extract: us-119](../../.extracts/us-119.md)
- [extract: us-120](../../.extracts/us-120.md)
- [extract: us-111](../../.extracts/us-111.md)
- [feature: us-101-open-pmcc-position](../../features/us-101-open-pmcc-position.md)
- [feature: us-115-sell-subsequent-pmcc-short-call](../../features/us-115-sell-subsequent-pmcc-short-call.md)
- [feature: us-119-retire-pmcc-short-call](../../features/us-119-retire-pmcc-short-call.md)
- [feature: us-120-close-pmcc-position](../../features/us-120-close-pmcc-position.md)
- [feature: us-111-pmcc-short-call-assignment](../../features/us-111-pmcc-short-call-assignment.md)
<!-- /generated -->
