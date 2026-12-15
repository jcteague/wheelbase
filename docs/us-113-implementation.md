# US-113 Implementation — IV term structure on the PMCC entry form

## Feature

The PMCC entry form's **3 · Fills** step shows a read-only **IV term structure** block. It compares
the short call's implied volatility with the LEAPS's: both IVs with their `quoted HH:mm ET` time,
the spread in vol points, the ratio, and one `SHAPE · STATUS` read in US-114's tone vocabulary:

| Ratio (short ÷ LEAPS, unrounded) | Read                       | Tone    |
| -------------------------------- | -------------------------- | ------- |
| > 1.10                           | BACKWARDATION · FRONT RICH | green   |
| < 0.90                           | CONTANGO · FRONT THIN      | gold    |
| otherwise (edges included)       | FLAT · FLAT                | neutral |

The block withholds its read, and says why, in this order: quotes unavailable → a stale quote →
a leg entered by hand → a leg with no IV quoted (a `0.0000` IV counts as not quoted, so a ratio
never divides by zero). Withheld figures are muted, and Spread and Ratio read `—`.

The block never feeds validation, the opening cash flows or the `createPmccPosition` payload.
There is no IPC, schema or `src/main` change.

### Adapted to US-129's stepped form

The story predates the three-step form. The block sits on `3 · Fills` between the fees / fill-dates
line and **Opening cash flows**. Fills is reachable only once both legs are set, so the story's
"Select both calls to compare their IV" state cannot occur and is not built. Its two scenarios are
re-expressed: no figure or read appears before both calls are selected, and a ticker change
clears both picks and leaves no read from the old ticker (`plans/us-113/research.md`). The
placement was confirmed on 2026-12-13 (`mockups/us-113-pmcc-entry-iv-layouts.mdx`, layout B), and
OPT-21 was updated to match.

## Key files

| File                                                        | Role                                                                                                                                                     |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/renderer/src/lib/iv-term-structure.ts`                 | Pure read: `readTermStructure`, `termLegOf`, `termQuoteState`, `legIvText`, `legQuotedText`, `quoteTimeEt` (decimal.js HALF_UP, `Intl` America/New_York) |
| `src/renderer/src/lib/pmcc-entry.ts`                        | `chainNoticeFor`: the one notice rule the picker and the block share                                                                                     |
| `src/renderer/src/components/pmcc/IvTermStructureBlock.tsx` | Presentational block (`PANEL` / `PANEL_HEADING` from `ui/panel.ts`, shared with `PmccCashFlows`; `CONTEXT_TONE_CLASS`)                                   |
| `src/renderer/src/components/PmccEntryForm.tsx`             | Mounts the block on Fills from the held leg quotes                                                                                                       |
| `src/renderer/src/components/ExpirationStrikePicker.tsx`    | Now calls `chainNoticeFor`, with no behaviour change                                                                                                     |
| `e2e/pmcc-iv-term-structure.spec.ts`                        | One test per OPT-21 scenario and Examples row                                                                                                            |

## Data flow

```mermaid
flowchart LR
  subgraph Form[PmccEntryForm · 3 · Fills]
    LC[usePmccLegChain long] -->|quote| TL1[termLegOf longContractId]
    SC[usePmccLegChain short] -->|quote| TL2[termLegOf shortContractId]
    LC -->|chain| N1[chainNoticeFor]
    SC -->|chain| N2[chainNoticeFor]
    N1 --> QS[termQuoteState]
    N2 --> QS
  end
  TL1 --> B[IvTermStructureBlock]
  TL2 --> B
  QS --> B
  B --> R[readTermStructure]
  R -->|withheld| W[status · reason, muted]
  R -->|read| RD[SHAPE · STATUS, spread, ratio, tone]
  P[ExpirationStrikePicker] --> N3[chainNoticeFor] --> NM[picker notice]
```

The picker and the block both call `chainNoticeFor` on the wall clock, so the block withholds
its read exactly when a picker would show "Quotes unavailable" or "Quote is stale".
