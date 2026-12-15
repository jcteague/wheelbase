# US-113 — Show IV term-structure context on the PMCC entry form — Tasks

## How to Use

- Check off tasks as they complete: change `[ ]` to `[x]`
- Tasks within each area run **sequentially**: Red → Green → Refactor
- Areas in the same layer run **in parallel**. Dispatch a separate agent for each.
- Cross-area dependencies are noted inline. Do not start a task until its dependency is checked off.

---

## Layer 1 — Pure helpers (no dependencies)

> These areas can start immediately and run in parallel.

### A1. One chain-notice rule (`chainNoticeFor`)

- [x] **[Red]** Write failing tests — `src/renderer/src/lib/pmcc-entry.test.ts` (`describe('chainNoticeFor')`, `now = new Date('2026-12-05T14:45:00Z')`, quotes from `test-fixtures/pmcc-entry-steps.ts`)
  - Status `success`, chain `[JAN_110, JAN_112_50]`, JAN_110 selected and 6 min old (`'2026-12-05T14:39:00Z'`) → `'stale'`
  - The same chain with `contractId` `undefined` → `null`
  - A `contractId` that is not in `contracts` → `null`
  - Status `error` with the stale selected quote still listed → `'unavailable'`
  - No property file: this is a renderer helper, not a `src/main/core/` engine
  - Run `pnpm test src/renderer/src/lib/pmcc-entry.test.ts`. All new tests must fail.
- [x] **[Green]** Implement — `src/renderer/src/lib/pmcc-entry.ts`, `src/renderer/src/components/ExpirationStrikePicker.tsx` _(depends on: A1 Red ✓)_
  - `chainNoticeFor(chain: Pick<ChainNoticeInput, 'status' | 'contracts'>, contractId: string | undefined, now: Date): ChainNotice` finds the selected quote and delegates to `deriveChainNotice`
  - The picker uses `chainNoticeFor(chain, selectedContractId, new Date())`. This is a regression-only change: the existing `ExpirationStrikePicker.test.tsx` stays green.
  - Run `pnpm test src/renderer/src/lib/pmcc-entry.test.ts src/renderer/src/components/ExpirationStrikePicker.test.tsx`
- [x] **[Refactor]** `/refactor` — `src/renderer/src/lib/pmcc-entry.ts` _(depends on: A1 Green ✓)_
  - **Invoke the `/refactor` skill.** Do not skip it or treat it as a visual review.
  - Decide whether `deriveChainNotice` still needs to be exported
  - Run `pnpm test && pnpm lint && pnpm typecheck`

### A2. Pure term-structure module (`lib/iv-term-structure.ts`)

- [x] **[Red]** Write failing tests — `src/renderer/src/lib/iv-term-structure.test.ts`, `src/renderer/src/lib/iv-term-structure.zones.test.ts`
  - Registry `it.each`: 34/28 → BACKWARDATION · FRONT RICH, green, `+6.0 pts`, `1.21`. 28/34 → CONTANGO · FRONT THIN, gold, `−6.0 pts`, `0.82`. 30/29 → FLAT · FLAT, neutral, `+1.0 pt`, `1.03`. Each asserts the whole reading with `toEqual`.
  - Edges on the unrounded ratio: 0.3300/0.3000 → FLAT. 0.3315/0.3000 → FRONT RICH with `1.11` (the HALF_UP tie). 0.2700/0.3000 → FLAT. 0.2685/0.3000 → FRONT THIN with `0.90`.
  - Spread rounding: 0.3105/0.3000 → `+1.1 pts`. 0.3000/0.3000 → `0.0 pts`, FLAT. 0.2900/0.2800 → `+1.0 pt`, `1.04`, FLAT.
  - Withheld precedence: unavailable beats manual; stale beats manual; manual beats missing; short manual; LEAPS manual; both manual; missing short, LEAPS or both; chain leg with `quote: undefined`
  - Zero IV: LEAPS `0.0000` → "IV not quoted for the LEAPS" with no throw. Short `0.0000` → "IV not quoted for the short call".
  - `termQuoteState`, `termLegOf`, `legIvText` (`0.2845` → `28.5%`), `legQuotedText`
  - Zones: `quoteTimeEt` gives `10:12 ET` (EDT), `09:42 ET` (EST) and `23:05 ET` (the previous NY day)
  - No property file: this is a renderer lookup table. The boundary examples pin its edges and rounding.
  - Run `pnpm test src/renderer/src/lib/iv-term-structure`. All new tests must fail.
- [x] **[Green]** Implement — `src/renderer/src/lib/iv-term-structure.ts` _(depends on: A2 Red ✓)_
  - Implement data-model §3: the `TERM_STRUCTURE_READS` registry (`as const satisfies`) and an ordered `WITHHELD` rule list, both resolved with `find`; `decimal.js` HALF_UP; `fmtPct1`; `ContextTone` imported from `ivr-context.ts`; and one module-scope `Intl.DateTimeFormat` for America/New_York
  - Run `pnpm test src/renderer/src/lib/iv-term-structure`
- [x] **[Refactor]** `/refactor` — `src/renderer/src/lib/iv-term-structure.ts` _(depends on: A2 Green ✓)_
  - **Invoke the `/refactor` skill.** Do not skip it or treat it as a visual review.
  - Run `pnpm test && pnpm lint && pnpm typecheck`

---

## Layer 2 — Presentational component (depends on Layer 1)

### B1. `IvTermStructureBlock`

**Requires:** A2 Green ✓

- [x] **[Red]** Write failing tests — `src/renderer/src/components/pmcc/IvTermStructureBlock.test.tsx` _(depends on: A2 Green ✓)_
  - FRONT RICH: heading, sub-label, both IV columns with `quoted 10:12 ET`, Spread/Ratio, read line in `text-wb-green`, figure in `text-wb-text-primary`, and the data attributes
  - Short-call IV precedes LEAPS IV in document order
  - FRONT THIN is gold. FLAT is `text-wb-text-secondary`.
  - Stale: figures muted, Spread/Ratio `—`, `Stale · —` muted, no `data-shape`
  - Unavailable with both legs manual: both figures `—`, no "quoted" text
  - Manual LEAPS shows no quote line. Missing short IV shows `—` with a quote line.
  - No textbox and no button in the region (the heading is the positive control)
  - Run `pnpm test src/renderer/src/components/pmcc/IvTermStructureBlock.test.tsx`. All new tests must fail.
- [x] **[Green]** Implement — `src/renderer/src/components/pmcc/IvTermStructureBlock.tsx` _(depends on: B1 Red ✓)_
  - `SectionCard` with header and aria-label "IV term structure"; `CONTEXT_TONE_CLASS`; `EYEBROW` captions; Tailwind and `wb-*` tokens only
  - Run the test file
- [x] **[Refactor]** `/refactor` _(depends on: B1 Green ✓)_
  - **Invoke the `/refactor` skill.** Do not skip it or treat it as a visual review.
  - Run `pnpm test && pnpm lint && pnpm typecheck`

---

## Layer 3 — Form wiring (depends on Layers 1 and 2)

### C1. Mount the block on `3 · Fills`

**Requires:** A1 Green ✓, A2 Green ✓, B1 Green ✓

- [x] **[Red]** Write failing tests — `src/renderer/src/components/PmccEntryForm.test.tsx` (`describe('IV term structure (US-113)')`) _(depends on: A1, A2, B1 Green ✓)_
  - SEP_90 0.2800 / JAN_110 0.3400 on Fills → FRONT RICH, `quoted 09:42 ET`, after "Filled today · $0.00 fees" and before "Opening cash flows"
  - No region on steps 1 or 2 (the ladder group is the positive control)
  - Manual short leg → n/a with the manual-short reason
  - Short quote 6 min old → `Stale · —`
  - Short chain `error` with the held quote → `Quotes unavailable · —`, and 34.0% muted
  - A re-render at 0.2900 → FLAT · FLAT, `+1.0 pt`, `1.04`, with the fill inputs unchanged
  - The payload is identical whether the block reads CONTANGO or BACKWARDATION, and no payload key contains "iv"
  - Run the test file. All new tests must fail.
- [x] **[Green]** Implement — `src/renderer/src/components/PmccEntryForm.tsx` _(depends on: C1 Red ✓)_
  - `quoteState = termQuoteState([chainNoticeFor(long…), chainNoticeFor(short…)])`, then `<IvTermStructureBlock>` after `<FillDetails>`
  - Run the test file
- [x] **[Refactor]** `/refactor` _(depends on: C1 Green ✓)_
  - **Invoke the `/refactor` skill.** Do not skip it or treat it as a visual review.
  - Add a `[US-113]` line to the header comment
  - Run `pnpm test && pnpm lint && pnpm typecheck`

---

## Layer 4 — E2E Tests

**Requires:** All Green tasks from previous layers ✓

### E2E Tests

- [x] **[Red]** Write failing e2e tests — `e2e/pmcc-iv-term-structure.spec.ts` and the `e2e/pmcc-helpers.ts` additions (`impliedVolatility` on `SnapshotFixture`, `ivBlock`, `etClock`, `setChainFixtures`, `setMarketDataError`) _(depends on: all Green tasks ✓)_
  - AC-1: the block appears once both calls are selected → `it('the block appears once both calls are selected from the chain')`
  - AC-2 (re-expressed): → `it('before both calls are selected, no IV figure or read is shown')`
  - AC-3: → `describe('Scenario Outline: the read follows the shape of the two IVs')` `it.each` ×3
  - AC-4: → `describe('Scenario Outline: shape edges are decided on the unrounded ratio and the edges are flat')` `it.each` ×4
  - AC-5: → `describe('Scenario Outline: a contract with no quoted IV withholds the read and says which leg')` `it.each` ×3
  - AC-6: → `describe('Scenario Outline: a manually entered contract has no quote to read')` `it.each` ×2
  - AC-7: → `describe("Scenario Outline: the block inherits the pickers' quote notices rather than inventing its own")`, unavailable + stale
  - AC-8: → `it('a refreshed quote updates the read without touching the fill inputs')`
  - AC-9: → `it('the read never changes validation or what is recorded')`
  - AC-10 (re-expressed): → `it('changing the ticker clears both selections and no read from the old ticker survives')`
  - AC-11: → `it('the Standard wheel form is unchanged')`
  - Run `pnpm test:e2e -- e2e/pmcc-iv-term-structure.spec.ts` (Electron ABI)
- [x] **[Green]** Make the e2e tests pass _(depends on: E2E Red ✓)_
  - Regression guards: `open-pmcc-position.spec.ts`, `pmcc-entry-steps.spec.ts`, `pmcc-sell-short.spec.ts`
- [x] **[Refactor]** `/refactor` the e2e tests _(depends on: E2E Green ✓)_
  - **Invoke the `/refactor` skill.** Do not skip it or treat it as a visual review.
  - Keep one IV fixture table, keyed by scenario row

---

## Completion Checklist

- [x] All Red tasks complete (tests written and failing for the right reason)
- [x] Core-engine areas have property tests, or a stated "no property" reason (none: no `src/main/core/` change)
- [x] All Green tasks complete (all tests passing)
- [x] All Refactor tasks complete (lint and typecheck clean)
- [x] E2E tests cover every AC
- [x] `pnpm test && pnpm lint && pnpm typecheck` — all clean
