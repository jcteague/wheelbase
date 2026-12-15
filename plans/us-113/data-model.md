# Data Model: US-113 — IV term-structure context on the PMCC entry form

This is a pure renderer change. There is no schema change, no migration, no IPC change and no `src/main` change.
The block reads two values that every chain quote already carries:
`OptionChainQuote.impliedVolatility?: string` (4 dp, finite-or-omitted, US-117) and
`OptionChainQuote.timestamp: string` (an ISO instant). Nothing about the read is recorded: the
`createPmccPosition` payload is unchanged.

## 1. Inputs already in the form (unchanged)

| Value                                 | Where it comes from                                                                    | Notes                                                                                                                                                        |
| ------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `long.contractId`, `short.contractId` | `useWatch` in `PmccEntryForm` (already watched)                                        | Set by a ladder pick. `undefined` after "Enter strike and expiration" or a ticker change.                                                                    |
| `longChain`, `shortChain`             | `usePmccLegChain(...)` in `PmccEntryForm` (already called for both legs on every step) | `{ chain: UseCallChainResult; quote: OptionChainQuote \| undefined }`. `quote` is live, or held when a refetch drops the contract.                           |
| Chain notice per leg                  | `deriveChainNotice` in `lib/pmcc-entry.ts`                                             | `'loading' \| 'empty' \| 'unavailable' \| 'stale' \| null`. Stale means the selected quote's `timestamp` is more than `STALE_QUOTE_MS` (5 min) before `now`. |

## 2. `chainNoticeFor` (new export) — `src/renderer/src/lib/pmcc-entry.ts`

```ts
/** A leg's one notice: `deriveChainNotice` with the leg's selected quote found in its chain.
 *  The picker and the IV term-structure block both call this, so they cannot disagree. */
export function chainNoticeFor(
  chain: Pick<ChainNoticeInput, 'status' | 'contracts'>,
  contractId: string | undefined,
  now: Date
): ChainNotice
```

`selected = contractId ? chain.contracts.find((q) => q.contractId === contractId) : undefined`.
`ExpirationStrikePicker` replaces its inline `deriveChainNotice({...})` with
`chainNoticeFor(chain, selectedContractId, new Date())`. That is a refactor with no behaviour change.

## 3. `src/renderer/src/lib/iv-term-structure.ts` (new, pure)

```ts
import type { ContextTone } from './ivr-context'
import type { ChainNotice } from './pmcc-entry'
import type { OptionChainQuote } from '../api/market-data'

/** A ratio above this reads FRONT RICH; 1.10 itself is FLAT. Fixed, not configurable. */
export const IV_RATIO_RICH_MIN = 1.1
/** A ratio below this reads FRONT THIN; 0.90 itself is FLAT. */
export const IV_RATIO_THIN_MAX = 0.9

/** The two quote fields the block reads. */
export type LegQuoteSlice = Pick<OptionChainQuote, 'impliedVolatility' | 'timestamp'>

/** One leg as the block sees it. A manual leg has no quote, by construction. */
export type TermLeg = { source: 'manual' } | { source: 'chain'; quote: LegQuoteSlice | undefined }

/** The quote state the pickers' notices imply. */
export type TermQuoteState = 'ok' | 'stale' | 'unavailable'

export type TermStructureInput = { short: TermLeg; leaps: TermLeg; quoteState: TermQuoteState }

export type TermStructureReading =
  | {
      kind: 'read'
      shape: TermShape // 'BACKWARDATION' | 'CONTANGO' | 'FLAT'
      status: TermStatus // 'FRONT RICH' | 'FRONT THIN' | 'FLAT'
      tone: Exclude<ContextTone, 'muted'>
      text: string
      spread: string // '+6.0 pts' | '−6.0 pts' | '+1.0 pt' | '0.0 pts'
      ratio: string // '1.21'
    }
  | { kind: 'withheld'; status: string; tone: 'muted'; text: string }

export function readTermStructure(input: TermStructureInput): TermStructureReading
export function termLegOf(contractId: string | undefined, quote: LegQuoteSlice | undefined): TermLeg
export function termQuoteState(notices: readonly ChainNotice[]): TermQuoteState
/** A leg's usable IV as a percent, `28.0%`, or `—` (manual, absent, or non-positive). */
export function legIvText(leg: TermLeg): string
/** `quoted 10:12 ET` for a chain leg with a quote; `null` otherwise. */
export function legQuotedText(leg: TermLeg): string | null
/** An instant as the New York wall-clock time, `10:12 ET`. */
export function quoteTimeEt(timestamp: string): string
```

### 3.1 Usable IV

`usableIv(leg): Decimal | null` (private). It returns `null` when the leg is manual, has no quote, has no
`impliedVolatility`, or has `impliedVolatility <= 0`. Otherwise it returns `new Decimal(iv)`.

### 3.2 Resolution order (first match wins)

| #   | Condition                      | Result                                                                                      |
| --- | ------------------------------ | ------------------------------------------------------------------------------------------- |
| 1   | `quoteState === 'unavailable'` | withheld · `Quotes unavailable · —` · "no live quote to read IV from"                       |
| 2   | `quoteState === 'stale'`       | withheld · `Stale · —` · "a quote is stale — verify against a live quote before reading it" |
| 3   | both legs manual               | withheld · `n/a` · "manual entry — no quote to read either call's IV"                       |
| 4   | short leg manual               | withheld · `n/a` · "manual entry — no quote to read the short call's IV"                    |
| 5   | LEAPS leg manual               | withheld · `n/a` · "manual entry — no quote to read the LEAPS IV"                           |
| 6   | neither leg has a usable IV    | withheld · `n/a` · "IV not quoted for either call"                                          |
| 7   | short has no usable IV         | withheld · `n/a` · "IV not quoted for the short call"                                       |
| 8   | LEAPS has no usable IV         | withheld · `n/a` · "IV not quoted for the LEAPS"                                            |
| 9   | otherwise                      | `TERM_STRUCTURE_READS.find(row => row.test(ratio))`                                         |

Row 3 is this plan's addition (research Open Question 2). The copy uses straight apostrophes, as the
Linear acceptance criteria do.

### 3.3 The read registry, `TERM_STRUCTURE_READS` (ordered; `find`)

| shape           | status       | tone    | test (on the **unrounded** `ratio = short ÷ LEAPS`) | text                                                                                                                                      |
| --------------- | ------------ | ------- | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `BACKWARDATION` | `FRONT RICH` | green   | `ratio > 1.10`                                      | the short call is quoted at richer IV than the LEAPS — you are selling vol dearer than you are buying it, the diagonal's edge             |
| `CONTANGO`      | `FRONT THIN` | gold    | `ratio < 0.90`                                      | the LEAPS is quoted at richer IV than the short call — you are buying vol dearer than you are selling it, and the LEAPS mark can bleed it |
| `FLAT`          | `FLAT`       | neutral | always                                              | no IV edge between the legs — the entry stands on strike, DTE and debit-to-width                                                          |

### 3.4 Display arithmetic (`decimal.js`, `ROUND_HALF_UP`)

- **IV percent:** `fmtPct1(iv.times(100).toString())`. `0.2800` → `28.0%`; `0.2845` → `28.5%` (HALF_UP on the tie).
- **Spread:** `pts = short.minus(leaps).times(100).toDecimalPlaces(1, ROUND_HALF_UP)`. The sign comes from the
  rounded value: `>0` → `+`, `<0` → `−` (U+2212 MINUS SIGN, as in the AC), `0` → no sign. The unit is `pt` when
  `|pts|` equals `1.0`, otherwise `pts`. Examples: `+6.0 pts`, `−6.0 pts`, `+1.0 pt`, `0.0 pts`, `+1.1 pts`
  (`0.3105 − 0.3000` = 1.05 → 1.1).
- **Ratio:** `ratio.toFixed(2, ROUND_HALF_UP)`. Examples: `34/28` → `1.21`, `28/34` → `0.82`, `30/29` → `1.03`,
  `29/28` → `1.04`, `0.3315/0.3000` = 1.105 → `1.11`, `0.2685/0.3000` = 0.895 → `0.90`. The last one displays
  `0.90` but reads CONTANGO, because the shape is decided on the unrounded ratio.

### 3.5 Quote state from notices

`termQuoteState(notices)`: `'unavailable'` if any notice is `'unavailable'`, otherwise `'stale'` if any is `'stale'`,
otherwise `'ok'`. `'loading'`, `'empty'` and `null` count as `'ok'`.

## 4. `IvTermStructureBlock` — `src/renderer/src/components/pmcc/IvTermStructureBlock.tsx` (new)

```ts
type IvTermStructureBlockProps = { short: TermLeg; leaps: TermLeg; quoteState: TermQuoteState }
```

The layout follows the mockup's `IvTermStructureBlock` without the empty branch (research ADR):

- `SectionCard header="IV term structure" aria-label="IV term structure"`. Inside it is a `div` with
  `data-testid="pmcc-iv-term-structure"`, `data-status={reading.status}`, `data-tone={reading.tone}`, and
  `data-shape={reading.shape}` only when `kind === 'read'`.
- Sub-label (muted, mono, small): _short-call IV vs LEAPS IV, the contracts you selected_.
- Row 1, two columns: **Short-call IV**, then **LEAPS IV**. Each column has a caption, the figure
  (`legIvText`) and the quote line (`legQuotedText`; nothing for a manual leg).
- Row 2, two columns: **Spread** and **Ratio**, from the reading or `—` when withheld.
- Row 3, above a top border: `SHAPE · STATUS` (read) or `status` (withheld), in `CONTEXT_TONE_CLASS[tone]`, then
  the sentence in `text-wb-text-secondary` (read) or `text-wb-text-muted` (withheld).
- Figure colour: `text-wb-text-primary` when read, `text-wb-text-muted` when withheld.
- No inputs, no buttons, no form access (`useFormContext` is not used). Tailwind and `wb-*` tokens only.

## 5. `PmccEntryForm` (amended) — Fills step only

```tsx
const now = new Date() // the picker's clock (research ADR "One notice rule")
const quoteState = termQuoteState([
  chainNoticeFor(longChain.chain, longContractId, now),
  chainNoticeFor(shortChain.chain, shortContractId, now)
])
// between <FillDetails today={today} /> and the __pair__ ErrorAlert:
<IvTermStructureBlock
  short={termLegOf(shortContractId, shortChain.quote)}
  leaps={termLegOf(longContractId, longChain.quote)}
  quoteState={quoteState}
/>
```

The schema, resolver, payload, `previewDebit`, footer and step logic are untouched.

## Type Design

| Type                                | File                                       | Construct                                                                                                              | Invariant or derivation it buys                                                                                                                                                                      |
| ----------------------------------- | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TermLeg`                           | `lib/iv-term-structure.ts`                 | Discriminated union on `source`                                                                                        | A manual leg cannot carry a quote or an IV, so "manual with a quoted IV" is unrepresentable. The withheld order (manual before missing) is then a check of `source`, not a null check on IV.         |
| `LegQuoteSlice`                     | `lib/iv-term-structure.ts`                 | `Pick<OptionChainQuote, 'impliedVolatility' \| 'timestamp'>`                                                           | Derived from the IPC quote type, so a rename in `api/market-data.ts` breaks this module at compile time. Tests can pass two-field literals without `as`.                                             |
| `TermStructureReading`              | `lib/iv-term-structure.ts`                 | Discriminated union on `kind`; `tone` narrowed per arm (`Exclude<ContextTone, 'muted'>` vs `'muted'`)                  | A read can never be muted, and a withheld reading can never carry a shape, a spread or a ratio. The component cannot render a read word on a withheld state. This mirrors US-114's `ContextReading`. |
| `TermShape`, `TermStatus`           | `lib/iv-term-structure.ts`                 | `(typeof TERM_STRUCTURE_READS)[number]['shape' \| 'status']` over an `as const satisfies readonly TermReadRow[]` array | The shape and status literals come from the registry, so the type and the table cannot drift.                                                                                                        |
| `TermQuoteState`                    | `lib/iv-term-structure.ts`                 | Plain string-literal union                                                                                             | Plain types — no advanced construct needed.                                                                                                                                                          |
| `ContextTone`, `CONTEXT_TONE_CLASS` | `lib/ivr-context.ts` (existing, US-114)    | Reused as is                                                                                                           | One tone vocabulary across IV surfaces.                                                                                                                                                              |
| `IvTermStructureBlockProps`         | `components/pmcc/IvTermStructureBlock.tsx` | Plain object type over `TermLeg` / `TermQuoteState`                                                                    | Plain types — no advanced construct needed.                                                                                                                                                          |

## Validation rules

None. The block is display-only (story: "never a gate"). No Zod schema, resolver or IPC rule
reads it, and no validation message mentions IV, term structure or the read.
