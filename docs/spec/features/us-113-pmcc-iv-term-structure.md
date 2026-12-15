# US-113: Compare the short call's IV with the LEAPS's IV before recording a PMCC

<!-- generated:from us-113 -->

## Summary

The PMCC entry form's **3 · Fills** step shows a read-only **IV term structure** block between the
fees / fill-dates line and **Opening cash flows**. It shows each leg's per-contract implied
volatility (with `quoted HH:mm ET` for a chain-picked leg), the spread in vol points, the ratio of
short IV to LEAPS IV, and one `SHAPE · STATUS` read with a sentence in US-112's tone vocabulary.

The inputs are the quotes the form already holds through `usePmccLegChain`, so the block makes no
new request. It withholds its read, and says why, when quotes are unavailable or stale, when a leg
was entered by hand, or when a quote carries no IV. The block is advisory only: the PMCC payload,
validation, cash flows and the Standard wheel form are unchanged.

No IPC, schema or `src/main` change. Linear: OPT-21.

## Acceptance criteria

As adapted for the stepped entry form (see the decisions below):

- Once both calls are selected from the chain, the block appears on Fills, after the fees line
  and before Opening cash flows: Short-call IV 34.0% and LEAPS IV 28.0%, each with
  `quoted HH:mm ET`, Spread +6.0 pts, Ratio 1.21, and BACKWARDATION · FRONT RICH in green with its
  sentence.
- Before both calls are selected, no IV figure or read is shown, and `3 · Fills` is disabled.
- The read follows the shape:

  | Short / LEAPS IV | Spread   | Ratio | Read                       | Tone    |
  | ---------------- | -------- | ----- | -------------------------- | ------- |
  | 34 / 28          | +6.0 pts | 1.21  | BACKWARDATION · FRONT RICH | green   |
  | 28 / 34          | −6.0 pts | 0.82  | CONTANGO · FRONT THIN      | gold    |
  | 30 / 29          | +1.0 pt  | 1.03  | FLAT · FLAT                | neutral |

- The edges are decided on the unrounded ratio and both are FLAT: 0.3300/0.3000 is FLAT,
  0.3315/0.3000 is FRONT RICH, 0.2700/0.3000 is FLAT, 0.2685/0.3000 is FRONT THIN.
- A contract with no quoted IV withholds the read and names the leg: "IV not quoted for the short
  call", "…for the LEAPS", "…for either call".
- A manually entered contract has no quote to read: "manual entry — no quote to read the short
  call's IV" or "…the LEAPS IV". Manual entry and fills stay available.
- The block inherits the pickers' notices: `Quotes unavailable · —` with "no live quote to read IV
  from", and `Stale · —` with "a quote is stale — verify against a live quote before reading it".
  Figures are muted, and there is no read word or tone.
- A refreshed quote updates the read (29.0/28.0 → FLAT · FLAT, +1.0 pt, 1.04, new quote time)
  without touching the fill inputs.
- The read never changes validation or what is recorded (net debit $2,300.00, and no IV on the
  detail page).
- Changing the ticker clears both selections, and no read from the old ticker survives.
- The Standard wheel form is unchanged, and switching back restores the PMCC draft and its block.

## What was built

### A pure term-structure read

`lib/iv-term-structure.ts` is a pure renderer module. `readTermStructure` takes the two legs and a
quote state and returns either a read or a withheld reason:

```
ratio  = shortIV ÷ leapsIV                  (unrounded, picks the row)
ratio  > 1.10  → BACKWARDATION · FRONT RICH (green)
ratio  < 0.90  → CONTANGO · FRONT THIN      (gold)
otherwise      → FLAT · FLAT                (neutral; 0.90 and 1.10 are FLAT)
spread = (shortIV − leapsIV) × 100          (display: 1 dp, HALF_UP)
ratio display                               (2 dp, HALF_UP)
```

The thresholds are the fixed constants `IV_RATIO_RICH_MIN` and `IV_RATIO_THIN_MAX`. An IV `<= 0`
on either leg counts as not quoted. FRONT RICH and FRONT THIN live in `TERM_STRUCTURE_READS`, and
FLAT is the fallback row, the same pattern as US-114's `ivr-context`. The tone classes
(`ContextTone`, `CONTEXT_TONE_CLASS`) are imported from `lib/ivr-context.ts`, not duplicated.

The withheld reasons are checked in order: quote state (unavailable before stale), then manual
legs, then missing IV. For both legs manual, the block reads `n/a` · "manual entry — no quote to
read either call's IV".

### Where the inputs come from

- **Leg source.** `termLegOf(contractId, quote)` is `{ source: 'chain', quote }` when a contract is
  selected and `{ source: 'manual' }` otherwise. The quote is `usePmccLegChain(...).quote`, which
  is live or held, so the read re-derives on every chain refetch.
- **Quote state.** `chainNoticeFor(chain, contractId, now)` in `lib/pmcc-entry.ts` is the one
  notice rule. `ExpirationStrikePicker` and `PmccEntryForm` both call it, so the block is stale or
  unavailable exactly when US-101's picker shows its notice. `termQuoteState` puts unavailable
  ahead of stale ahead of ok, and loading and empty count as ok.
- **Quote time.** `quoteTimeEt` formats the quote timestamp as `HH:mm ET` with `Intl`,
  `America/New_York` and `h23`, so the label does not depend on the host time zone (see
  [dates and time](../domain/dates-and-time.md)). A manual leg shows no quote time.

### The block

`components/pmcc/IvTermStructureBlock.tsx` renders the figures and the read. It is rendered only
on `3 · Fills`, in this order: LEAPS `PmccLegFill` → short `PmccLegFill` → `FillDetails` →
**IV term structure** → `__pair__` alert → `PmccCashFlows` → Advanced. When the read is withheld,
figures are muted, a leg with no usable IV shows `—`, and Spread and Ratio show `—`.

The block and **Opening cash flows** share one frame, `PANEL` and `PANEL_HEADING` in
`components/ui/panel.ts`: a bordered panel on the elevated background (`bg-wb-bg-elevated`), so
both stand out from the sheet, with the same uppercase heading. In both, figures are primary text
and labels secondary or muted, except a withheld read's figures, which stay muted.

## Architecture decisions

- **The block lives on Fills only** (confirmed 2026-12-13 against a header across all three steps;
  see `mockups/us-113-pmcc-entry-iv-layouts.mdx`, layout B). Both of the story's anchors ("after the Sell short call
  section", "before the entry summary") still exist on Fills. Picking a contract moves the trader
  on to the next step, so on a pick step the block would always be empty or stale. Showing it on
  step 2 as well, below every step, or in the footer were all rejected.
- **No empty state.** Fills can be reached only once both legs are set, so the story's "Select
  both calls to compare their IV" branch could never be seen and was not built. The ticker-change
  scenario becomes "the selections clear, the form returns to `1 · LEAPS`".
- **Read IV from the held quote, not a snapshot taken at pick time.** A snapshot would freeze the
  IV, and the refresh scenario requires the read to follow the quote.
- **One notice rule, on the picker's clock.** The stale and unavailable states are defined as
  "whatever makes the picker show its notice", so both call `chainNoticeFor` and judge quote age
  on the wall clock as the picker does.
- **Decimal math on the unrounded ratio.** In floats `0.33 / 0.30` is `1.1000000000000003`, which
  would read BACKWARDATION. The story requires FLAT. See
  [decimal money math](../architecture/02-adrs/decimal-money-math.md).
- **FLAT is a fallback row, and a read is one row.** The read arm of `TermStructureReading` is
  `{ kind, spread, ratio } & ReadRow`, so shape, status, tone and text always come from the same
  row, and a mismatched read (for example BACKWARDATION / FLAT / gold) cannot be represented. The
  missing-IV reasons come after a null check that narrows both IVs, outside the `WITHHELD` list.
  This removed two `??` fallbacks that could never be reached.

## Contracts touched

None. No IPC channel, Zod schema, table or migration changed. The block reads
`OptionChainQuote.impliedVolatility?: string`, which already crosses the IPC since
[US-117](us-117-position-implied-volatility.md). See [market data](../domain/market-data.md).

## Decisions & tradeoffs

- The percent display uses `fmtPct1` (HALF_UP). The cockpit's `ContextStrip` rounds with floats,
  so the two can differ on a `.x5` tie. Out of scope.
- The e2e refresh and mid-session failure scenarios swap the fake provider's env through
  `app.evaluate` and wait for the 60 s chain poll.

## Open questions

1. The Fills placement and the dropped empty state are confirmed, and OPT-21 now describes the
   stepped form. The Epic 09 mockup still shows the single-screen form.
2. The both-manual copy (`n/a` · "…either call's IV") was added by the plan.
3. Quote age is measured on the wall clock, not `appNow()` (a US-128 follow-up).
4. The 0.90 / 1.10 band and the sub-label's skew caveat need trader validation.

## Related pages

- [US-101 — Open a PMCC position](us-101-open-pmcc-position.md) — the entry form and the chain
  pickers this block reads from
- [US-117 — Position implied volatility](us-117-position-implied-volatility.md) — the
  `impliedVolatility` field on option quotes
- [Market data](../domain/market-data.md) — option chains, quotes and IV
- [Design system](../architecture/03-design-system.md) — `wb-*` tone tokens

## Source files

- `src/renderer/src/lib/iv-term-structure.ts` — `readTermStructure`, `termLegOf`,
  `termQuoteState`, `legIvText`, `legQuotedText`, `quoteTimeEt`, the ratio thresholds
- `src/renderer/src/components/pmcc/IvTermStructureBlock.tsx` — the block
- `src/renderer/src/lib/pmcc-entry.ts` — `chainNoticeFor`
- `src/renderer/src/components/ExpirationStrikePicker.tsx` — calls `chainNoticeFor`
- `src/renderer/src/components/PmccEntryForm.tsx` — places the block on Fills and builds its
  inputs
- `e2e/pmcc-iv-term-structure.spec.ts` — AC coverage
- `e2e/pmcc-helpers.ts` — shared PMCC e2e helpers

<!-- /generated -->

<!-- Hand-written notes below this line are preserved across regeneration. -->
