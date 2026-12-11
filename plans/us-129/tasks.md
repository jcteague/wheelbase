# US-129 — Record a PMCC one step at a time: LEAPS, short call, then fills — Tasks

Story: Linear [OPT-34](https://linear.app/optionswheel/issue/OPT-34) (`US-129`). Linear is the
authority for acceptance criteria. Plan: `plans/us-129/plan.md`. Supporting docs: `research.md`,
`data-model.md` (§ 6 holds every test literal), `quickstart.md`. No `contracts/`: the story adds
and changes no IPC.

## How to Use

- Check off tasks as they complete: change `[ ]` to `[x]`
- Tasks within each area run **sequentially**: Red → Green → Refactor
- Areas in the same layer run **in parallel** — dispatch separate agents for each
- Cross-area dependencies are noted inline; do not start a task until its dependency is checked off
- Renderer only: no migration, IPC, preload or main-process change. `pmccEntrySchema`,
  `toCreatePmccPayload`, `filterCallChain`, the presets, `withinLeapsBounds`, `deriveChainNotice`
  and `useCallChain` stay unchanged
- Vitest areas (1–9) need the Node ABI (`pnpm rebuild:node`); the e2e areas (10–11) need the
  Electron ABI (`pnpm rebuild:electron`). Never run both kinds of agent at the same time
- Unit fixtures pin today to `2026-12-05` (inject `today`; never read the clock). Expected values
  are the literals in data-model § 6, never the output of the helper under test
- Before Green on Areas 5–9, check the design (Option D on the `US-101 PMCC Entry - Simpler Drafts`
  page). If it differs from OPT-34's UI Changes, the story wins; note the drift in the phase results
- Research assumptions 1–8 are the defaults (pending John); tasks below follow them

---

## Layer 1 — Foundation (no dependencies)

> Three areas in three different files; start immediately and run in parallel.

### Area 1 — Short strike label (`fmtStrikeShort`)

- [x] **[Red]** Write failing tests — `src/shared/money-text.test.ts`
  - Test cases:
    - `fmtStrikeShort('90.0000')` → `'$90'`
    - `fmtStrikeShort('107.5')` → `'$107.50'`
    - `fmtStrikeShort('1250')` → `'$1,250'`
    - `fmtStrikeShort('90.005')` → `'$90.01'` (ROUND_HALF_UP; third decimal is 5)
  - Property cases: no property — `src/shared` formatter, not a `src/main/core` engine
  - Run `pnpm test src/shared/money-text.test.ts` — all new tests must fail
- [x] **[Green]** Implement — `src/shared/money-text.ts` _(depends on: Area 1 Red ✓)_
  - `fmtStrikeShort(value: string): string`: round with
    `Decimal.toDecimalPlaces(2, ROUND_HALF_UP)`; a whole number formats with
    `Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })`;
    anything else goes to `fmtMoneyGrouped`
  - Run `pnpm test src/shared/money-text.test.ts` — all tests must pass
- [x] **[Refactor]** `/refactor` — `src/shared/money-text.ts` _(depends on: Area 1 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Check duplication and naming consistency with `fmtMoneyGrouped`
  - Run `pnpm test && pnpm lint && pnpm typecheck`

### Area 2 — Picker view model (`lib/pmcc-entry.ts`)

- [x] **[Red]** Write failing tests — `src/renderer/src/lib/pmcc-entry.test.ts`
  - Fixtures: the data-model § 6 chain as `OptionChainQuote` literals; `today = parseISO('2026-12-05')`
  - Test cases:
    - `groupChainByExpiration`: groups in ascending expiration order (2027-06-18, 2027-09-17) with
      DTE 195 and 286; strikes ascending within a group; with the input shuffled, every contract
      appears exactly once (count and set equal to the input)
    - `defaultExpiration(groups, selectedContractId)`: no selection → `'2027-06-18'` (first group
      with a Greek-bearing contract); the $85 Sep 17 '27 contract selected → `'2027-09-17'`; a
      selection missing from the chain → `'2027-06-18'`; a first group of only Greek-less quotes
      is skipped; every group Greek-less → the first; no groups → `null`
    - `toContractSelection(quote)`: the $90 Sep 17 '27 quote →
      `{ contractId, strike: '90.00', expiration: '2027-09-17', fillPrice: '21.30' }`; a mid of
      `'2.405'` → `fillPrice: '2.41'` (ROUND_HALF_UP)
    - `expirationChipLabel('2027-09-17', today)` → `{ date: "Sep 17 '27", dte: '286 DTE' }`
    - `ladderRowLabel(quote)` → `"Sep 17 '27 · $90.00 · Δ 0.78 · mid 21.30"`; a Greek-less quote
      reads `Δ —`
  - Property cases: no property — renderer view model, not a `src/main/core` engine; the
    once-each invariant is pinned by the shuffled-input example
  - Run `pnpm test src/renderer/src/lib/pmcc-entry.test.ts` — all new tests must fail
- [x] **[Green]** Implement — `src/renderer/src/lib/pmcc-entry.ts` _(depends on: Area 2 Red ✓)_
  - `ExpirationGroup = { expiration: string; dte: number; contracts: OptionChainQuote[] }`
  - `groupChainByExpiration(contracts, today)`: `reduce` into a map, then sort keys and strikes
    with `Decimal` compare
  - `defaultExpiration(groups, selectedContractId?)`: the three-step rule in data-model § 2
  - `toContractSelection(quote)`: strike `Decimal(...).toFixed(2)`; mid
    `toDecimalPlaces(2, ROUND_HALF_UP).toFixed(2)`
  - `expirationChipLabel` via `format(parseISO(d), "MMM d ''yy")` and `computeDteFromInput`;
    `ladderRowLabel`
  - `ContractSelection` gains `fillPrice: string`
  - Run `pnpm test src/renderer/src/lib/pmcc-entry.test.ts` — all tests must pass
- [x] **[Refactor]** `/refactor` — `src/renderer/src/lib/pmcc-entry.ts` _(depends on: Area 2 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Name the `"MMM d ''yy"` format once as `SHORT_EXPIRATION_FORMAT` (used by Areas 3 and 5)
  - `formatContractOption` stays until its only caller (`CallContractPicker`) is deleted in Area 6
  - Run `pnpm test && pnpm lint && pnpm typecheck`

### Area 4 — `usePmccLegChain`: lift the leg's chain out of the section

- [x] **[Red]** Write failing tests — `src/renderer/src/hooks/usePmccLegChain.test.tsx`
  - `renderHook`, with `window.api` market data mocked as `PmccLegSection.test.tsx` mocks it today
  - Test cases:
    - requests the chain for the ticker and preset only after `TICKER_SETTLE_MS`; with fake
      timers, four keystrokes produce one request
    - `enabled: false` makes no chain or price request
    - returns `quote` for the selected contract
    - after a refetch that drops the selected contract, `quote` is still the last-seen quote and
      `chain.contracts` still lists it
    - with `bounds` that exclude the held quote, the quote is not held
    - with no selection, `quote` is `undefined`
  - Run `pnpm test src/renderer/src/hooks/usePmccLegChain.test.tsx` — all new tests must fail
- [x] **[Green]** Implement — `src/renderer/src/hooks/usePmccLegChain.ts`, `src/renderer/src/components/PmccLegSection.tsx` _(depends on: Area 4 Red ✓)_
  - `usePmccLegChain({ ticker, leg, contractId, preset, bounds, active })` returning
    `UsePmccLegChainResult = { chain: UseCallChainResult; quote: OptionChainQuote | undefined }`
  - Move `PmccLegSection.tsx` lines 187–217 unchanged: the debounce, `useUnderlyingPrice`,
    `useCallChain`, the `lastSeen` state, the `held` rule and the chain merge
  - `PmccLegSection` calls the hook; behaviour does not change, so existing section tests stay
    green
  - Run `pnpm test src/renderer/src/hooks/usePmccLegChain.test.tsx src/renderer/src/components/PmccLegSection.test.tsx` — all tests must pass
- [x] **[Refactor]** `/refactor` — `src/renderer/src/hooks/usePmccLegChain.ts` _(depends on: Area 4 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Delete the moved cases from `PmccLegSection.test.tsx` so one regression fails one test
  - Run `pnpm test && pnpm lint && pnpm typecheck`

---

## Layer 2 — Step logic + ladder picker (depends on Layer 1)

> These areas can run in parallel with each other **after** their Layer 1 dependencies are complete.

### Area 3 — Step logic (`lib/pmcc-entry-steps.ts`)

**Requires:** Area 1 Green ✓ (`fmtStrikeShort`), Area 2 Green ✓ (`SHORT_EXPIRATION_FORMAT` is
named in Area 2 Refactor; take it from there if done, else name it here)

- [x] **[Red]** Write failing tests — `src/renderer/src/lib/pmcc-entry-steps.test.ts` _(depends on: Area 1 Green ✓, Area 2 Green ✓)_
  - Test cases:
    - `legIsSet`: `{ strike: '90.00', expiration: '2027-09-17' }` → `true`; `''` / `'2027-09-17'`
      → `false`; `'90'` / `''` → `false`; `'0'` / a valid date → `false` (strike must be
      positive); `'90'` / `'2027-09'` (undecided date) → `false`
    - `reachableSteps({ long, short })`: both unset → `['leaps']`; LEAPS set →
      `['leaps', 'short']`; both set → all three; only the short set → `['leaps']`
    - `stepWithError(paths)`: `['short.expiration']` → `'short'`;
      `['long.strike', 'short.fillPrice']` → `'leaps'`; `['__pair__']` → `'fills'`;
      `['long.fees']` → `'fills'`; `['ticker']` → `'fills'`; `[]` → `null`
    - `stepErrorFlags(['short.expiration'])` → `{ leaps: false, short: true, fills: false }`
    - `pickLabel({ strike: '90.00', expiration: '2027-09-17' })` → `"Sep 17 '27 $90"`; strike
      `107.50` → `"… $107.50"`; an unset leg → `null`
    - `fillDetailsSummary` (today `'2026-12-05'`), one test per data-model § 4 row:
      `Filled today · $0.00 fees`; `Filled Dec 4 / Dec 5 · $0.65 fees`;
      `Filled Dec 4 · $2.00 fees`; a half-typed fee (`''`, `-`) → `— fees`; an undecided date → `—`
  - Property cases: no property — renderer view model (see Area 2)
  - Run `pnpm test src/renderer/src/lib/pmcc-entry-steps.test.ts` — all new tests must fail
- [x] **[Green]** Implement — `src/renderer/src/lib/pmcc-entry-steps.ts` _(depends on: Area 3 Red ✓)_
  - `PMCC_STEPS` (`as const`) / `PmccStep`; `STEP_FIELDS`
    (`as const satisfies Record<PmccStep, readonly FieldPath<PmccEntryFormValues>[]>`, paths per
    data-model § 1); `PickStep = Exclude<PmccStep, 'fills'>` and
    `PICK_STEP_LEG: Record<PickStep, PmccLeg>`
  - `LegPickValues = Pick<PmccEntryFormValues['long'], 'strike' | 'expiration'>`
  - `legIsSet(leg)` via `parsePositiveInputDecimal` and `decidedDate`
  - `reachableSteps`, `stepWithError`, `stepErrorFlags`, `pickLabel` (`fmtStrikeShort` +
    `SHORT_EXPIRATION_FORMAT`), `fillDetailsSummary(input: FillDetailsInput)` (`date-fns`
    `MMM d`, `Decimal.plus`, `fmtMoneyGrouped`)
  - Run `pnpm test src/renderer/src/lib/pmcc-entry-steps.test.ts` — all tests must pass
- [x] **[Refactor]** `/refactor` — `src/renderer/src/lib/pmcc-entry-steps.ts` _(depends on: Area 3 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - `STEP_FIELDS` is the single source for `Next`'s `trigger`, the error routing and the tab
    marks; confirm nothing else lists those paths
  - Run `pnpm test && pnpm lint && pnpm typecheck`

### Area 5 — `ExpirationStrikePicker`

**Requires:** Area 2 Green ✓

- [x] **[Red]** Write failing tests — `src/renderer/src/components/ExpirationStrikePicker.test.tsx` _(depends on: Area 2 Green ✓)_
  - Fixture: a `UseCallChainResult` literal of the § 6 LEAPS rows; today `2026-12-05`
  - Test cases:
    - renders a `group` named `LEAPS expiration` with buttons `Jun 18 '27 · 195 DTE` and
      `Sep 17 '27 · 286 DTE`; `Jun 18 '27` has `aria-pressed="true"`
    - after clicking `Sep 17 '27 · 286 DTE`, ladder rows read in order `$85.00` `0.83`
      `24.45 × 25.15` `24.80`, then `$90.00` …, then `$95.00` …; column heads `Strike`, `Δ`,
      `Bid × Ask`, `Mid` present
    - clicking row `Sep 17 '27 · $90.00 · Δ 0.78 · mid 21.30` calls `onSelect` with
      `{ contractId: 'XYZ270917C00090000', strike: '90.00', expiration: '2027-09-17', fillPrice: '21.30' }`
    - `selectedContractId` = the $90 contract → opens on `Sep 17 '27`, that row
      `aria-pressed="true"`, the others `"false"`
    - no `combobox` in the output (positive control: the group renders)
    - `pending`, `error` and empty `success` each show their notice copy in the `status` region,
      with `Not listed? Enter strike and expiration` still present
    - `idle` (no ticker): no `status` region and no buttons, only the manual link (positive
      control: the link renders)
    - clicking `Not listed? Enter strike and expiration` calls `onManual`
    - a Greek-less row shows `—` in the Δ cell
  - Run `pnpm test src/renderer/src/components/ExpirationStrikePicker.test.tsx` — all new tests must fail
- [x] **[Green]** Implement — `src/renderer/src/components/ExpirationStrikePicker.tsx` _(depends on: Area 5 Red ✓)_
  - `ExpirationStrikePicker({ legLabel, chain, selectedContractId, onSelect, onManual, today })`
  - `groupChainByExpiration`; chosen expiration in local state, initialised by
    `defaultExpiration`; notice from `chainNoticeMessage(deriveChainNotice(...))` as
    `CallContractPicker` does
  - Rows: `<button type="button" aria-pressed aria-label={ladderRowLabel(q)} data-contract-id>`
    on a 4-column grid; pressed row `bg-wb-gold-dim text-wb-gold`, pressed chip `border-wb-gold`
  - Tailwind + `wb-*` tokens only
  - Run `pnpm test src/renderer/src/components/ExpirationStrikePicker.test.tsx` — all tests must pass
- [x] **[Refactor]** `/refactor` — `src/renderer/src/components/ExpirationStrikePicker.tsx` _(depends on: Area 5 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Deleting `CallContractPicker.tsx` / `.test.tsx`, `formatContractOption` (and its tests) and
    the `Choose contract / enter manually` copy is this area's cleanup, but `PmccLegSection.tsx`
    imports `CallContractPicker` until Area 6 Green — the deletion runs in Area 6 Refactor
  - Run `pnpm test && pnpm lint && pnpm typecheck`

---

## Layer 3 — Leg parts, fill details, step tabs (depends on Layer 2)

> These areas can run in parallel with each other **after** their dependencies are complete.
> Areas 6 and 7 both touch `LegDatePicker` (today a private function in `PmccLegSection.tsx`):
> Area 7 Green waits for Area 6 Green so the two never edit that file at once.

### Area 6 — `PmccLegSection` split, and the Sell Short Call sheet

**Requires:** Area 3 Green ✓ (`pickLabel`), Area 4 Green ✓ (`usePmccLegChain`), Area 5 Green ✓
(`ExpirationStrikePicker`)

- [x] **[Red]** Write failing tests — `src/renderer/src/components/PmccLegSection.test.tsx`, `SellPmccShortForm.test.tsx`, `SellPmccShortSheet.test.tsx` _(depends on: Area 3 Green ✓, Area 4 Green ✓, Area 5 Green ✓)_
  - `PmccLegPick`:
    - long leg heads `BUY TO OPEN` · `LEAPS call` with caption `180+ DTE · Δ 0.70–0.85`
    - short leg heads `SELL TO OPEN` · `Short call` · `20–45 DTE · Δ 0.25–0.35`
    - picking a row sets `long.contractId`, `long.strike`, `long.expiration`, `long.fillPrice`
      to the four § 2 values
    - with `pairRule`, a pick re-triggers `__pair__` (a net-credit draft's pair error appears)
  - Manual mode:
    - `manual` renders `#long-strike` / `#long-expiration` (labelled `Strike`, `Expiration`) with
      no ladder group
    - `Pick from the chain` calls `onManualChange(false)` and clears `long.strike`,
      `long.expiration`, `long.fillPrice` (research assumption 4)
    - `Not listed? …` calls `onManualChange(true)`, keeps the leg's values, clears only
      `contractId`
  - `PmccLegFill`:
    - long row reads `BUY`, `Sep 17 '27 $90 call`, `mid 21.30 · Δ 0.78`; input labelled
      `Bought at / share` (`#long-fill`)
    - short row reads `SELL` … `Sold at / share` (`#short-fill`)
    - no quote → no hint (positive control: the contract text renders)
    - `inlineDetails` renders `#short-fees` and `#short-fill-date`; without it neither renders
  - Sell composition (`PmccLegSection`):
    - requests the chain inside the LEAPS bounds and shows the bounded caption, through the ladder
    - picking a row sets strike, expiration and fill (the mid) and renders fill, fees and fill
      date on the same screen
    - fill blur does not trigger `__pair__`
  - Re-scope the four `getByRole('status')` cases to one leg each (exactly one status region per
    picker)
  - `SellPmccShortForm.test.tsx` / `SellPmccShortSheet.test.tsx`: replace `selectOption` /
    `Enter manually` with a ladder click and the new link text; add: picking the `$118.00` row
    sets the fill to `1.95`
  - Run `pnpm test src/renderer/src/components/PmccLegSection.test.tsx src/renderer/src/components/SellPmccShortForm.test.tsx src/renderer/src/components/SellPmccShortSheet.test.tsx` — all new tests must fail
- [x] **[Green]** Implement — `src/renderer/src/components/PmccLegSection.tsx` _(depends on: Area 6 Red ✓)_
  - `PmccLegPick({ leg, preset, chain, today, manual, onManualChange, pairRule, captionTicker?, bounds? })`:
    header, then `ExpirationStrikePicker` (`onSelect={select}`) or the manual inputs
    (`LegDatePicker` for expiration; `#<leg>-strike` / `#<leg>-expiration` kept), then
    `Pick from the chain`
  - `select` writes the four `ContractSelection` fields with
    `{ shouldValidate: true, shouldDirty: true }` and, with `pairRule`, calls
    `trigger('__pair__')`
  - `PmccLegFill({ leg, quote, fillLabel, pairRule, inlineDetails, children })`
  - `PmccLegSection` (sell only): calls `usePmccLegChain`, owns
    `const [manual, setManual] = useState(false)`, renders `PmccLegPick` then
    `PmccLegFill inlineDetails`
  - Remove `QuoteStrip`, `legCashFlow` and the `form: 'entry'` arm; props types exactly as
    data-model § Type Design
  - `SellPmccShortForm.tsx`: no prop change expected — verify
  - Run the three test files above — all tests must pass
- [x] **[Refactor]** `/refactor` — `src/renderer/src/components/PmccLegSection.tsx` _(depends on: Area 6 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Delete `QuoteStrip`, `quoteTime`, `easternDay` / `easternTime`, `legCashFlow` and
    `SHARES_PER_CONTRACT` if left unused
  - From Area 5: delete `CallContractPicker.tsx`, `CallContractPicker.test.tsx`,
    `formatContractOption` and its tests in `pmcc-entry.test.ts`, and the
    `Choose contract / enter manually` copy, now orphaned
  - Keep `LEG_COPY` the one place leg copy lives (chip, title, side, fill label)
  - Run `pnpm test && pnpm lint && pnpm typecheck`

### Area 7 — `FillDetails`

**Requires:** Area 3 Green ✓ (`fillDetailsSummary`); Green also waits for Area 6 Green ✓
(`LegDatePicker`)

- [x] **[Red]** Write failing tests — `src/renderer/src/components/FillDetails.test.tsx` _(depends on: Area 3 Green ✓)_
  - Inside a `useForm` harness on `PmccEntryFormValues`, today `2026-12-05`
  - Test cases:
    - collapsed: reads `Filled today · $0.00 fees` with an `Edit` button; `#long-fees` not in the
      document (positive control: the summary text renders)
    - `Edit` reveals `LEAPS fill date` `2026-12-05`, `Short fill date` `2026-12-05`,
      `LEAPS fees` `0.00`, `Short fees` `0.00`
    - Short fees `0.65`, LEAPS fill date `2026-12-04`, then `Done` → reads
      `Filled Dec 4 / Dec 5 · $0.65 fees`
    - a `long.fees` error in `formState.errors` renders it expanded with
      `Fees cannot be negative.` beside `LEAPS fees`; `Done` keeps it open
  - Run `pnpm test src/renderer/src/components/FillDetails.test.tsx` — all new tests must fail
- [x] **[Green]** Implement — `src/renderer/src/components/FillDetails.tsx` _(depends on: Area 7 Red ✓, Area 6 Green ✓)_
  - `FillDetails({ today })`: `useFormContext<PmccEntryFormValues>`, `useWatch` on the four
    paths, `useState(open)`,
    `forcedOpen = Boolean(errors.long?.fees || errors.short?.fees || errors.long?.fillDate || errors.short?.fillDate)`
  - Inputs: `NumberInput` / `LegDatePicker`, ids `#long-fill-date`, `#short-fill-date`,
    `#long-fees`, `#short-fees`; summary from `fillDetailsSummary`
  - Run `pnpm test src/renderer/src/components/FillDetails.test.tsx` — all tests must pass
- [x] **[Refactor]** `/refactor` — `src/renderer/src/components/FillDetails.tsx` _(depends on: Area 7 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - `LegDatePicker` moves out of `PmccLegSection.tsx` into its own module, since both files
    import it
  - Run `pnpm test && pnpm lint && pnpm typecheck`

### Area 8 — `PmccStepTabs`

**Requires:** Area 3 Green ✓ (`PmccStep`)

- [x] **[Red]** Write failing tests — `src/renderer/src/components/PmccStepTabs.test.tsx` _(depends on: Area 3 Green ✓)_
  - Test cases:
    - renders a `navigation` named `Steps` with three buttons `1 · LEAPS`, `2 · Short call`,
      `3 · Fills`, in order; the current one has `aria-current="step"`, the others none
    - long pick `Sep 17 '27 $90` → first button's text is `1 · LEAPS` plus `Sep 17 '27 $90`;
      unset → just `1 · LEAPS`
    - `reachable = ['leaps', 'short']` → `3 · Fills` is `disabled`; clicking `2 · Short call`
      calls `onStep('short')`
    - `errors = { short: true }` → the second button's accessible name ends `, has an error`
  - Run `pnpm test src/renderer/src/components/PmccStepTabs.test.tsx` — all new tests must fail
- [x] **[Green]** Implement — `src/renderer/src/components/PmccStepTabs.tsx` _(depends on: Area 8 Red ✓)_
  - `PmccStepTabs({ current, reachable, picks, errors, onStep })`: `nav aria-label="Steps"` of
    `button type="button"`s; current uses `text-wb-gold border-wb-gold`, error dot `bg-wb-red`
  - Run `pnpm test src/renderer/src/components/PmccStepTabs.test.tsx` — all tests must pass
- [x] **[Refactor]** `/refactor` — `src/renderer/src/components/PmccStepTabs.tsx` _(depends on: Area 8 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Check duplication and naming consistency
  - Run `pnpm test && pnpm lint && pnpm typecheck`

---

## Layer 4 — The stepped entry form (depends on Layer 3)

### Area 9 — `PmccEntryForm` in steps

**Requires:** Area 3 Green ✓, Area 4 Green ✓, Area 6 Green ✓, Area 7 Green ✓, Area 8 Green ✓

- [x] **[Red]** Write failing tests — `src/renderer/src/components/PmccEntryForm.test.tsx` (restructure by scenario), `src/renderer/src/components/NewPositionSheet.test.tsx` _(depends on: Areas 3, 4, 6, 7, 8 Green ✓)_
  - Setup: `today="2026-12-05"`, `window.api` mocked to the § 6 chain and XYZ $104.20, ticker
    `XYZ`, fake timers past `TICKER_SETTLE_MS`
  - Test cases:
    - opens on LEAPS: `1 · LEAPS` current; `BUY TO OPEN` / `LEAPS call` /
      `180+ DTE · Δ 0.70–0.85`; `Cancel` and a disabled `Next`; no `combobox` (positive control:
      the expiration group)
    - picking `$90.00` under Sep 17 '27: tab reads `Sep 17 '27 $90`; `2 · Short call` current
      with `SELL TO OPEN` / `20–45 DTE · Δ 0.25–0.35`; `getValues('long')` has strike `90.00`,
      expiration `2027-09-17`, fill `21.30`
    - picking `$110.00` under Jan 15 '27: `3 · Fills` shows the two data-model § 3 rows;
      `#long-fill` `21.30`, `#short-fill` `2.40`; `Filled today · $0.00 fees` + `Edit`; cash
      flows `$2,130.00` / `$240.00` / `$0.00`; footer `Initial net debit $1,890.00` with `Back`
      and `Record PMCC`
    - `#long-fill` → `21.45` reads `$2,145.00` / `$1,905.00`; `Record PMCC` payload has
      `long.fillPrice` `21.45`
    - from Fills, `1 · LEAPS`: `Sep 17 '27` and the `$90.00` row pressed; picking `$85.00` sets
      `#long-fill` to `24.80` (read on Fills) and moves to `2 · Short call` with `$110.00`
      pressed
    - only the LEAPS picked: `3 · Fills` disabled; on `2 · Short call`, `Next` disabled; after
      manual Strike `110` and Expiration `2027-01-15`, `Next` enabled
    - manual LEAPS: `Not listed? …` shows Strike and Expiration, no ladder, `long.fillPrice`
      stays `''`; `Next` enabled once both entered; `Pick from the chain` brings the ladder back
    - short expiring `2027-09-17` entered by hand, fills typed, `Record PMCC`: `2 · Short call`
      current and its name ends `, has an error`; `Short call must expire before the LEAPS call.`
      on the short Expiration field, which has focus; `createPmccPosition` not called
    - an IPC rejection on `short.expiration` lands on `2 · Short call`; an IPC `__pair__`
      rejection stays on `3 · Fills`, above the cash flows
    - an invalid `long.fees` on submit lands on `3 · Fills` with `FillDetails` expanded
    - changing the ticker on `3 · Fills` returns to `1 · LEAPS`, both tabs unset
    - `Back` on `2 · Short call` → `1 · LEAPS`; `Back` on Fills → `2 · Short call`
    - kept from US-101, re-pointed to Fills: payload equals the contract example; `Recording…`
      while pending; double-click guard; `long.contracts` errors on Contracts per leg;
      internal-error recovery banner; `onPendingChange`; `defaultTicker`
    - `NewPositionSheet.test.tsx`: switching to PMCC shows `#pmcc-ticker` and the `Steps`
      navigation (not `record-pmcc`, now on step 3)
  - Run `pnpm test src/renderer/src/components/PmccEntryForm.test.tsx src/renderer/src/components/NewPositionSheet.test.tsx` — all new tests must fail
- [x] **[Green]** Implement — `src/renderer/src/components/PmccEntryForm.tsx` _(depends on: Area 9 Red ✓)_
  - `const [step, setStep] = useState<PmccStep>('leaps')`;
    `const [manual, setManual] = useState<Record<PmccLeg, boolean>>({ long: false, short: false })`
  - Two `usePmccLegChain` calls (`active` passed through); `useWatch` on `long.strike` /
    `long.expiration` / `short.strike` / `short.expiration` feeding `reachableSteps` and
    `pickLabel`
  - Body: Ticker / Contracts, `PmccStepTabs`, then `leaps` → `PmccLegPick leg="long"`; `short` →
    `PmccLegPick leg="short"`; `fills` → two `PmccLegFill`, `FillDetails`, the pair alert,
    `PmccCashFlows`, Advanced. A pick's `onPicked` advances the step
  - Footer per data-model § 1; `Next` runs `trigger(STEP_FIELDS[step])` and advances only on
    `true`
  - Ticker `onChange` also calls `setStep('leaps')` and resets `manual`
  - `handleSubmit(onSubmit, onInvalid)`: `onInvalid` (and `onError` after
    `applyIpcFieldErrors`) calls `setStep(stepWithError(...) ?? step)` and sets `focusPath`; a
    `useEffect` on `[step, focusPath]` calls `setFocus(focusPath)`
  - `useForm` keeps `shouldUnregister: false` (default) with a comment saying why
  - Run `pnpm test src/renderer/src/components/PmccEntryForm.test.tsx src/renderer/src/components/NewPositionSheet.test.tsx` — all tests must pass
- [x] **[Refactor]** `/refactor` — `src/renderer/src/components/PmccEntryForm.tsx` _(depends on: Area 9 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Move the footer variants into a small `PmccStepFooter` only if the component passes ~300
    lines
  - Check that `errorTarget` and `STEP_FIELDS` do not duplicate the path list (`FORM_PATHS`)
  - Run `pnpm test && pnpm lint && pnpm typecheck`

---

## Layer 5 — E2E helpers and the US-101 / US-115 spec port (depends on Layer 4)

**Requires:** Area 6 Green ✓, Area 9 Green ✓. Electron ABI (`pnpm rebuild:electron`).

### Area 10 — E2E helpers and spec port

- [x] **[Red]** Run the existing specs against the new UI — `e2e/open-pmcc-position.spec.ts`, `e2e/pmcc-sell-short.spec.ts` _(depends on: Area 6 Green ✓, Area 9 Green ✓)_
  - They fail on `#long-contract`, `selectOption`, `Enter manually` and the hidden fees / fill
    dates — that failure is the Red
  - Run `pnpm test:e2e -- e2e/open-pmcc-position.spec.ts e2e/pmcc-sell-short.spec.ts` — the
    ported cases must fail for those reasons
- [x] **[Green]** Port — `e2e/pmcc-helpers.ts`, `e2e/open-pmcc-position.spec.ts`, `e2e/pmcc-sell-short-helpers.ts`, `e2e/pmcc-sell-short.spec.ts` _(depends on: Area 10 Red ✓)_
  - `e2e/pmcc-helpers.ts`: add `stepTab(page, step)`, `goToStep(page, step)` (clicks the tab,
    waits for `aria-current="step"`), `nextStep(page)`, `pickFromLadder(scope, contractId)`
    (presses expiration chips until `[data-contract-id="…"]` exists, then clicks it),
    `ladderContracts(scope)`, `openFillDetails(page)`
  - Rewrite `selectContract` (go to the leg's step, then `pickFromLadder`), `switchLegToManual`
    (new link text) and `fillPmccLegs` (pick or enter both legs; on `3 · Fills` type the fills;
    open `FillDetails` only when the fixture's fees or dates differ from the defaults)
  - `open-pmcc-position.spec.ts`: keep every `it` title and re-point its steps. Restate exactly
    two cases, each with a `// [US-129]` comment saying why:
    - "the actual fill price remains a separate required input": fills are pre-filled from the
      mid, so clear them, then assert both errors
    - "Select the two contracts independently": the `$80.00 · 368 DTE …` option text and quote
      strip become the ladder row's `aria-label` and the step tab
  - The rejection outline's `kept` check reads each value on its own step
  - `pmcc-sell-short-helpers.ts`: `pickContract` → `pickFromLadder(sellSheet(page), symbol)`;
    `enterManually` uses the new link text. `pmcc-sell-short.spec.ts`: the "picker is filtered"
    assertion reads `ladderContracts` instead of `<option>`s
  - Run `pnpm test:e2e -- e2e/open-pmcc-position.spec.ts e2e/pmcc-sell-short.spec.ts` — US-101's
    40 and US-115's 20 cases must pass
- [x] **[Refactor]** `/refactor` e2e helpers _(depends on: Area 10 Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Remove the helpers this area orphans (`#…-contract` locators)

---

## Layer 6 — E2E Tests

**Requires:** All Green tasks from previous layers ✓ (Area 10 Green ✓ for `pickFromLadder`,
`ladderContracts`, `goToStep`, `openFillDetails`)

### Area 11 — E2E Tests

- [x] **[Red]** Write failing e2e tests — `e2e/pmcc-entry-steps-helpers.ts` (new), `e2e/pmcc-entry-steps.spec.ts` (new) _(depends on: all Green tasks ✓)_
  - Helpers: `STORY_TODAY = '2026-12-05'` and `shift()` (as in `pmcc-sell-short-helpers.ts`);
    `stepsChain()` (the § 6 table as OCC-keyed snapshots); `launchSteps()` (XYZ 104.20 via
    `WHEELBASE_MOCK_STOCK_QUOTES`); `chip(iso)` (shifted `MMM d ''yy`)
  - One `it()` per OPT-34 outcome — 13 scenarios, 35 outcomes; titles mirror AC wording; dates
    `shift()`-ed
  - AC coverage:
    - AC-1 PMCC entry opens on the LEAPS step:
      - AC-1.1 → `it('the step tabs read "1 · LEAPS", "2 · Short call" and "3 · Fills", with "1 · LEAPS" current')`
      - AC-1.2 → `it('the step shows "BUY TO OPEN · LEAPS call" and the caption "180+ DTE · Δ 0.70–0.85"')`
      - AC-1.3 → `it('there is no contract dropdown anywhere in the sheet')` (no `select` /
        `combobox`; positive control: the expiration group)
      - AC-1.4 → `it('the footer shows "Cancel" and a disabled "Next"')`
    - AC-2 Expirations are buttons and strikes are a ladder:
      - AC-2.1 → `it('after selecting "Sep 17 \'27 · 286 DTE" the ladder lists $85.00, $90.00 and $95.00 with Δ, bid × ask and mid')`
      - AC-2.2 → `it('the ladder does not list $100.00, whose Δ 0.65 is outside the band')`
        (positive control: three rows)
    - AC-3 Picking a LEAPS fills its strike, expiration and fill, and moves on:
      - AC-3.1 → `it('the "1 · LEAPS" tab reads "Sep 17 \'27 $90"')`
      - AC-3.2 → `it('the sheet moves to "2 · Short call", showing "SELL TO OPEN · Short call" and "20–45 DTE · Δ 0.25–0.35"')`
      - AC-3.3 → `it('the LEAPS leg holds strike 90.00, expiration 2027-09-17 and fill 21.30')`
        (read from the recorded leg row via `sqlite` after picking $110 and Record PMCC)
    - AC-4 Picking the short call moves to Fills:
      - AC-4.1 → `it('the "2 · Short call" tab reads "Jan 15 \'27 $110"')`
      - AC-4.2 → `it('the sheet shows "3 · Fills" with the BUY and SELL rows, their mids, deltas and fills')`
      - AC-4.3 → `it('the line reads "Filled today · $0.00 fees", with an "Edit" button')`
      - AC-4.4 → `it('Opening cash flows read LEAPS purchase cost $2,130.00, Short-call credit $240.00, Fees $0.00')`
      - AC-4.5 → `it('the footer reads "Initial net debit $1,890.00", with "Back" and "Record PMCC"')`
    - AC-5 The trader corrects a fill:
      - AC-5.1 → `it('after changing the LEAPS fill to 21.45, LEAPS purchase cost reads $2,145.00 and Initial net debit $1,905.00')`
      - AC-5.2 → `it('after "Record PMCC" the LEAPS leg has an actual fill of $21.45')` (`legs`
        `fill_price` `21.4500`)
    - AC-6 Fees and fill dates are one line until edited:
      - AC-6.1 → `it('"Edit" shows LEAPS fill date, Short fill date, LEAPS fees and Short fees prefilled with today, today, 0.00 and 0.00')`
      - AC-6.2 → `it('after Short fees 0.65, LEAPS fill date a day earlier and "Done", the line reads "Filled <Dec 4> / <Dec 5> · $0.65 fees"')`
      - AC-6.3 → `it('Initial net debit reads $1,890.65')`
    - AC-7 Step tabs jump back without losing picks:
      - AC-7.1 → `it('selecting "1 · LEAPS" from "3 · Fills" shows Sep 17 \'27 and the $90.00 row selected')`
      - AC-7.2 → `it('picking $85.00 instead sets the LEAPS fill to 24.80 and moves to "2 · Short call" with $110.00 still selected')`
    - AC-8 Fills is only reachable once both legs are set:
      - AC-8.1 → `it('with only the LEAPS picked, the "3 · Fills" tab is disabled')`
      - AC-8.2 → `it('on "2 · Short call", "Next" is disabled until a short call is picked or entered manually')`
    - AC-9 A contract that is not listed can be entered by hand:
      - AC-9.1 → `it('"Not listed? Enter strike and expiration" replaces the ladder with Strike and Expiration and leaves the fill empty')`
        (fill read from `#long-fill` on Fills after picking the short)
      - AC-9.2 → `it('"Next" becomes available once both are entered')`
      - AC-9.3 → `it('"Pick from the chain" brings the ladder back')`
    - AC-10 The chain's notice shows on the pick step — `it.each`, each showing the notice and the
      `Not listed? Enter strike and expiration` link:
      - AC-10.1 in flight (`FAKE_OPTION_CHAIN_DELAY_MS`) → `"Loading call contracts…"`
      - AC-10.2 fails (existing market-data fault env) →
        `"Quotes unavailable. Enter your filled trade manually."`
      - AC-10.3 no in-band calls (Δ 0.50 LEAPS-window fixture) →
        `"No matching calls. Adjust filters or enter manually."`
    - AC-11 A rule broken on an earlier step sends the trader back to it (short entered by hand
      expiring shifted 2027-09-17, then Record PMCC on Fills):
      - AC-11.1 → `it('the sheet returns to "2 · Short call" and its tab is marked with an error')`
      - AC-11.2 → `it('"Short call must expire before the LEAPS call." shows on the short call\'s expiration')`
      - AC-11.3 → `it('no position is recorded')` (`listPositions` empty,
        `tableCount('positions')` 0)
    - AC-12 Switching to Standard and back keeps the PMCC draft and its step:
      - AC-12.1 → `it('the sheet is on "3 · Fills" with the same picks and fills')` (tab texts;
        `#long-fill` 21.30, `#short-fill` 2.40)
    - AC-13 The Sell Short Call sheet uses the same picker (background
      `seedLeapsOnlyPmcc(page, { leapsDte: 286, leapsStrike: 90, … })`, then Sell Short Call):
      - AC-13.1 → `it('the sheet shows expiration buttons and a strike ladder inside the LEAPS bounds instead of a dropdown')`
        (`ladderContracts` = [$110.00, $112.50 under Jan 15 '27]; no `combobox`)
      - AC-13.2 → `it('picking $110.00 under Jan 15 \'27 sets strike 110.00, expiration 2027-01-15 and fill 2.40 without leaving the sheet')`
        (`#short-fill`; strike/expiration from the recorded leg row; dialog still open after the
        pick)
  - Run `pnpm test:e2e -- e2e/pmcc-entry-steps.spec.ts` — all new tests must fail
- [x] **[Green]** Make e2e tests pass _(depends on: E2E Red ✓)_
  - No production code here. If a case fails, the fix belongs in the area that owns the
    behaviour, with a unit test added there first
  - Run `pnpm test:e2e -- e2e/pmcc-entry-steps.spec.ts e2e/open-pmcc-position.spec.ts e2e/pmcc-sell-short.spec.ts` — all tests must pass
- [x] **[Refactor]** `/refactor` e2e tests _(depends on: E2E Green ✓)_
  - **Invoke the `/refactor` skill** — do not skip or treat as a visual review
  - Share `shift()` between `pmcc-sell-short-helpers.ts` and `pmcc-entry-steps-helpers.ts` if the
    copies are identical apart from the story date (parameterise on the date)
  - Run `pnpm rebuild:node` afterwards before going back to Vitest

---

## Completion Checklist

- [x] All Red tasks complete (tests written and failing for right reason)
- [x] Core-engine areas have property tests, or a stated "no property" reason (no `src/main/core`
      engine changes; Areas 1–3 state "no property")
- [x] All Green tasks complete (all tests passing)
- [x] All Refactor tasks complete (lint + typecheck clean)
- [x] `CallContractPicker.tsx`, its test and `formatContractOption` are deleted
- [x] E2E tests cover every AC (OPT-34: 13 scenarios, 35 outcomes); US-101 and US-115 suites pass
      through the new UI
- [x] `pnpm test && pnpm lint && pnpm typecheck` — all clean; then `pnpm format`
- [ ] `/update-spec us-129` (US-101 and US-115 feature pages, ADR
      `call-chain-picker-client-side-delta-band.md`, design-system page)
- [ ] Phase results record any difference between Option D and this plan
