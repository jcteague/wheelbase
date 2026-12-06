# ADR: PMCC contributions take their side from the leg role and their sign from the action

<!-- generated:from us-103,us-120,us-111 -->

## Decision

`buildPmccContributions(legs: LegRecord[]): PmccContribution[]` in `src/main/services/pmcc-ledger.ts` turns a position's legs into engine input.

- **Legs not in a roll chain** (`rollChainId === null`):
  - **Side** comes from `PMCC_LEG_SIDE[legRole]`. This is an exhaustive `Record<PmccBasisLegRole, PmccLedgerSide>`: `LEAPS_OPEN` maps to `LONG` and `SHORT_CALL_*` maps to `SHORT`. (US-103 keyed it by every `PmccLegRole` and mapped `LEAPS_CLOSE` to `LONG`; US-120 removed that entry, see below.)
  - **Cash per share** is `+premiumPerContract` for `BUY`, `−premiumPerContract` for `SELL`, and `0` for `EXPIRE` / `ASSIGN` / `EXERCISE`.
  - `fees` and `contracts` come from the leg.
- **Roll chains** (from `groupRollChains`, see [shared-roll-chain-helper](./shared-roll-chain-helper.md)) produce one contribution per chain:
  - `cashPerShare = Σ BUY − Σ SELL`, which equals `−netCreditPerShare`
  - `fees = Σ leg fees`
  - `contracts = rollTo.contracts`
  - `side = LONG` when `rollFrom.action === 'SELL'` (closing a long), otherwise `SHORT`
- **Order:** by `fillDate`, then `createdAt`; a chain sorts by its earliest leg. Order does not change the result. It only keeps the DEBUG `pmcc_ledger_contributions` log chronological.
- A leg whose role is not a PMCC role is left out and logged at WARN as `pmcc_ledger_unknown_leg_role`.
- **Settlement legs contribute nothing (US-120, widened by US-111).** `PMCC_SETTLEMENT_ROLE_VALUES` in `src/main/core/types.ts` is the only list of settlement roles: `LEAPS_CLOSE` (US-120), plus `LEAPS_EXERCISED` and `ASSIGNMENT_COVER` (US-111). `PmccSettlementLegRole` is derived from it, and `PmccBasisLegRole = Exclude<PmccLegRole, PmccSettlementLegRole>`. `isPmccBasisLegRole` is set-based (`isPmccLegRole && !isPmccSettlementLegRole`). `legContribution` accepts only `LegWithRole<PmccBasisLegRole>`, and `eventContribution` gives a `LEAPS_CLOSE` leg no contribution through `isPmccBasisLeg` (the ordered event list itself is not filtered). US-109's timeline event for the sale carries `fees` and no `contribution`. The sale is settled against the basis by `settlePmccClose` (`finalPnl = proceeds − fees − basisTotal`), not folded into it.
- **An assignment's cover is a short-side contribution on `SHORT_CALL_ASSIGNED` (US-111).** The closing settlements write that leg as `ASSIGN` with premium 0, so it contributes nothing. Cover and keep writes the cover per share (share price − strike) as the premium, with `BUY` for a debit, `SELL` for a credit or `ASSIGN` for zero, and the share fees as the leg's fees. The existing rule (side from `PMCC_LEG_SIDE.SHORT_CALL_ASSIGNED = 'SHORT'`, sign from the action) turns it into the contribution `settlePmccAssignment` returns, with no ledger change. XYZ's basis rises from $6.55 to $9.95.

## Context / Why

- **The side must come from the role**, not from the action or the strike. US-109 asks for "a side discriminator … without inferring from strike". A short-call buyback and a LEAPS purchase are both `BUY CALL`.
- **The sign must come from the action**, because every PMCC event is a cash flow with a direction.
- **The LEAPS sale must not move the basis (US-120).** The AC says "the cost basis at close is still $8.50 per share, because the sale is realized against the basis, not folded into it". The ledger is recomputed from legs on every read ([pmcc-ledger-recomputed-from-legs](./pmcc-ledger-recomputed-from-legs.md)); with the US-103 rule (`LEAPS_CLOSE SELL` = a `LONG −salePrice` contribution) XYZ's drawer, list card and timeline would read a basis of −$15.60 and a LEAPS cost of −$1.60 after the close. Excluding the role keeps every read surface frozen at the close with no closed-position branch.
- The exhaustive record turns "a PMCC role with no side" into a compile error the day a basis role is added. US-111's two new roles are settlement roles, so the record needs no entry for them. The four reserved roles (`SHORT_CALL_CLOSE`, `SHORT_CALL_EXPIRED`, `LEAPS_CLOSE`, `SHORT_CALL_ASSIGNED`) entered `LegRole` in this story for that reason ([pmcc-phase-and-leg-role-names](./pmcc-phase-and-leg-role-names.md)).

## Alternatives considered

- **Classify by action and instrument.** Rejected: wrong for buybacks.
- **Prefix-match the role string.** Rejected: untyped.
- **Two arrays of roles, one per side.** Rejected: not exhaustive.
- **Keep the sale's contribution and have closed surfaces read the terminal snapshot** (US-120). Rejected: every reader would need a closed branch.
- **Fold the sale in and let `final_pnl = −basis`** (US-120). Rejected: it changes the meaning of "cost basis" at close and contradicts the AC.

## Consequences

- The pure engine stays free of roles ([pure-pmcc-ledger-engine](./pure-pmcc-ledger-engine.md)). Rolls stay linked leg pairs and are netted only when read ([rolls-as-linked-leg-pairs](./rolls-as-linked-leg-pairs.md)).
- After a close, closed surfaces label the frozen figure the basis **at close**: the Cost basis drawer's `Cost basis at close / share` and the closed list card's `Cost basis at close` (US-120).
- US-111's settlement roles, `LEAPS_EXERCISED` and `ASSIGNMENT_COVER`, joined `PmccSettlementLegRole` and stay out of the ledger the same way. A LEAPS expiry, which has no story yet, would join them too. The cover that does move the basis rides on the basis role `SHORT_CALL_ASSIGNED`. A STOCK basis role, which would put a share purchase in a call-only ledger, was rejected.

## Sources

- [extract: us-103](../../.extracts/us-103.md)
- [extract: us-120](../../.extracts/us-120.md)
- [extract: us-111](../../.extracts/us-111.md)
- [feature: us-103-pmcc-cost-basis](../../features/us-103-pmcc-cost-basis.md)
- [feature: us-120-close-pmcc-position](../../features/us-120-close-pmcc-position.md)
- [feature: us-111-pmcc-short-call-assignment](../../features/us-111-pmcc-short-call-assignment.md)
<!-- /generated -->
