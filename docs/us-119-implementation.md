# US-119 — Retire the PMCC short call: record expiration or close early

A PMCC's short call can now end the two ways that do not involve the LEAPS. **Record Expiration
→** records it expiring worthless once its expiration has passed; **Close Short Early →** records
buying it back at a price. Either writes one terminal leg on the short and one cost-basis
snapshot in a single transaction, and leaves the position `PMCC_OPEN` with only the LEAPS open, so
US-115's **Sell Short Call →** comes back. Until this story nothing recorded a cycle's end, so a
PMCC could never reach the LEAPS-only state.

Story: Linear [OPT-25](https://linear.app/optionswheel/issue/OPT-25) · Plan:
`plans/us-119/plan.md` · Types and figures: `plans/us-119/data-model.md` · Decisions:
`plans/us-119/research.md` · IPC contracts: `plans/us-119/contracts/`

## Scope

- **In:** expiring the open short worthless (date fixed to the contract's expiration); buying it
  back early at a cost, fill date and fees; the sheets' cycle net, % of max and days held from the
  same fold US-109's timeline uses; a closing-price advisory that points an in-the-money
  expiration toward assignment; the success state handing over to US-115; US-106's no-short alert
  closing on the production path.
- **Out:** assignment (US-111), rolling (US-104), selling the next short (US-115), the basis
  formula and its labels (US-103), partial buybacks, editing or reversing a recorded retirement,
  broker-detected expiration.

The phase stays `PMCC_OPEN`. "LEAPS open · no short call" is a coverage state derived from the
open legs (research.md ADR "Coverage is derived from open legs"), so the reserved
`PMCC_LEAPS_ONLY` phase from US-101 is not used.

## Behaviour

| Rule                                       | Where it is enforced                                    | Message                                                                                 |
| ------------------------------------------ | ------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| A short call is open                       | engine guard (`__root__`), and the header hides both    | `This PMCC has no open short call to retire.`                                           |
| Expiration recorded only after it passes   | engine (`too_early`), and the header hides the action   | `Cannot record expiration until after the expiration date (YYYY-MM-DD)`                 |
| Cost to close greater than zero            | engine and the form schema                              | `Cost to close must be greater than zero`                                               |
| Fill not before the short was sold         | shared rules, `pmccShortCloseIssues`                    | `Fill date cannot be before the short call was sold (YYYY-MM-DD)`                       |
| Fill not after the expiration              | shared rules (checked before the future rule)           | `Fill date cannot be after the expiration (YYYY-MM-DD)`                                 |
| Fill not in the future                     | shared rules, against the Eastern `today`               | `Fill date cannot be in the future`                                                     |
| Fees not negative                          | shared rules                                            | `Fees cannot be negative.`                                                              |
| Close at or above the strike on expiration | advisory only (`pmccCloseAdvisory`), confirm stays on   | `XYZ closed at $114.30 on 2027-07-16, at or above the $112.00 strike — this call may …` |
| Buyback above the credit                   | advisory only, net in the loss colour, confirm stays on | `Buying back above the credit collected — this cycle nets a loss`                       |

The form and the engine run the same fill-date rule list, so the sheet rejects before the IPC
round-trip with the engine's own text on the same field, and the service stays the authority.

Only a buyback moves the basis. An expiry writes a leg with no cash, so US-103's ledger moves the
cycle's credit from open to realized and the basis stays where it was; a buyback is a short-leg
debit contribution (`$16.35 → $16.90` for a $0.55 buyback of cycle 5).

Each retirement's terminal leg role, action and snapshot trigger come from one map,
`PMCC_SHORT_RETIREMENT` in `src/main/schemas.ts`:

| Outcome   | Leg role             | Action   | Snapshot trigger     |
| --------- | -------------------- | -------- | -------------------- |
| `EXPIRED` | `SHORT_CALL_EXPIRED` | `EXPIRE` | `PMCC_SHORT_EXPIRED` |
| `CLOSED`  | `SHORT_CALL_CLOSE`   | `BUY`    | `PMCC_SHORT_CLOSED`  |

## Key files

**Main process**

- `src/main/core/pmcc-cycle.ts` — the shared cycle fold: `cycleNet`, `extendCycleNet`,
  `cycleDaysHeld`, `percentOfMaxCaptured`, `findOpenCycle` (the unended cycle holding the open
  short) and `retireCycle` (what that cycle nets once retired). US-109's timeline now folds
  through it, so the sheets and the timeline cannot disagree.
- `src/main/core/pmcc-rules.ts` — `pmccShortCloseIssues`, `NO_OPEN_SHORT_TO_RETIRE`,
  `FEES_NOT_NEGATIVE`, `expirationNotPassedMessage`.
- `src/main/core/lifecycle.ts` — pure `expirePmccShort` and `closePmccShortEarly`, sharing
  `requireOpenShort` with the roll engine.
- `src/main/services/pmcc-short-retire-record.ts` — the shared write path: `retireShort` builds
  the outcome and its terminal leg together, `retiredCycleFor` reads the cycle it retires, and
  `recordPmccShortRetirement` inserts the leg and appends the snapshot in one transaction.
- `src/main/services/expire-pmcc-short-position.ts`,
  `src/main/services/close-pmcc-short-early-position.ts` — one service per action.
- `src/main/services/market-data.ts` — `fetchStockClose`, the underlying's close on the
  expiration day for the advisory; any provider failure reads as no close.
- `src/main/ipc/positions.ts`, `src/main/ipc/market-data.ts`, `src/main/schemas.ts`,
  `src/preload/*` — `positions:expire-pmcc-short`, `positions:close-pmcc-short` and
  `market-data:stock-close`, each a Zod parse and one service call.

**Renderer**

- `components/PmccExpirationSheet.tsx`, `PmccExpirationCards.tsx` — the expiration sheet: the
  coverage card, the cycle card and the advisory.
- `components/ClosePmccShortEarlySheet.tsx`, `ClosePmccShortEarlyForm.tsx`, `PmccRetireNetCard.tsx`
  — the close-early sheet, its RHF + Zod form and the live Net card.
- `components/PmccCoverageContextCard.tsx`, `PmccRetireSuccess.tsx` — shared by both sheets.
- `lib/pmcc-retire.ts`, `lib/pmcc-retire-copy.ts` — the previews' figures and every line of copy.
- `schemas/close-pmcc-short.ts`, `hooks/useClosePmccShortEarlyForm.ts`,
  `hooks/useClosePmccShortEarly.ts`, `hooks/useExpirePmccShort.ts`, `hooks/useStockClose.ts`.
- `components/PositionDetailActions.tsx`, `pages/usePmccSheets.ts`,
  `pages/usePositionDetailSheets.ts`, `pages/PositionDetailPage.tsx` — the two header actions and
  the sheets' slots. A retirement also invalidates the management queue (`alertQueryKeys`), so
  US-106's no-short alert clears.
- `lib/field-error-id.ts` — the id that ties a field's error to its input and to the date
  picker's trigger (`aria-describedby`).

**Tests:** engine example and property tests (fast-check), service and IPC tests through a real
database, renderer tests for both sheets, the losing cycle, the advisory with and without a
close and the disabled confirm, and `e2e/pmcc-retire-short-call.spec.ts` — one test per scenario
(18 with outline rows). `e2e/pmcc-assignment-risk-alert.spec.ts` S6 now closes US-106's alert
through the production Close Short Early path.

## Flow

```mermaid
sequenceDiagram
    participant UI as Expiration / Close Short Early sheet
    participant IPC as positions:expire-pmcc-short / close-pmcc-short
    participant SVC as expire / close service
    participant ENG as expirePmccShort / closePmccShortEarly (core)
    participant FOLD as pmcc-cycle fold (core)
    participant DB as SQLite

    UI->>UI: preview via retireCycle + pmccBasisAfter (live, useWatch)
    UI->>IPC: Confirm (payload)
    IPC->>SVC: parsed payload, Eastern today
    SVC->>DB: read position and open legs
    SVC->>ENG: phase, open short, cost, fill date, today
    alt a rule is broken
        ENG-->>SVC: ValidationError(field, code, message)
        SVC-->>UI: rejection on its field — nothing written
    else valid
        SVC->>SVC: retireShort(outcome) — leg role, action, trigger from one map
        SVC->>FOLD: findOpenCycle + retireCycle on the timeline
        SVC->>DB: BEGIN · insert terminal leg · append cost-basis snapshot · COMMIT
        SVC-->>UI: leg, snapshot, ledger, retired cycle
        UI->>UI: success view (Expired worthless / Closed early · net · Sell the next short call →)
    end
```

```mermaid
stateDiagram-v2
    direction LR
    state PMCC_OPEN {
        Covered: LEAPS + short call open
        LeapsOnly: LEAPS open · no short call
    }
    Covered --> LeapsOnly: expire worthless (US-119)
    Covered --> LeapsOnly: buy back early (US-119)
    LeapsOnly --> Covered: sell the next short (US-115)
    Covered --> Covered: roll short (US-104)
```
