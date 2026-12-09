---
story: us-129
kind: feature
parent: us-101
topics: [pmcc, market-data, design-system]
status: planned
---

# Implementation Plan: US-129 — Record a PMCC one step at a time: LEAPS, short call, then fills

## Summary

The PMCC branch of the New position sheet becomes three steps, `1 · LEAPS`, `2 · Short call` and
`3 · Fills`, still inside one React Hook Form form.

- Each pick step replaces the contract `<select>` with expiration buttons and a strike ladder.
  Tapping a row writes the leg's strike, expiration and fill (the mid), then moves to the next
  step.
- The Fills step confirms both fills. Fees and fill dates sit behind one `Filled … · $… fees ·
Edit` line.
- The US-115 Sell Short Call sheet gets the same picker, on its single screen.

Nothing recorded or validated changes. Done means:

- every OPT-34 `Then` passes as an e2e case;
- US-101's and US-115's e2e suites pass through the new UI;
- `CallContractPicker` is gone;
- `/update-spec us-129` has recorded the change.

## Supporting Documents

- **User Story & Acceptance Criteria:** Linear [OPT-34](https://linear.app/optionswheel/issue/OPT-34)
  (`US-129`). Linear is the source; there is no story file. The design (Option D on the wheelbase
  design artifact's `US-101 PMCC Entry - Simpler Drafts` page) could not be read from the planning
  session. Check it before Green on Areas 5–9 (`research.md` § Sources read).
- **Research & Design Decisions:** `plans/us-129/research.md`. It includes eight assumptions,
  pending John.
- **Data Model & Selection Logic:** `plans/us-129/data-model.md`. § 1 covers the steps, § 2 the
  picker, § 4 the summary line, § 6 every test literal, and § Type Design the types.
- **Quickstart & Verification:** `plans/us-129/quickstart.md`.

No `contracts/` folder: the story adds and changes no IPC.

## Prerequisites

Already on `main`:

- **US-101:** `PmccEntryForm`, `PmccLegSection`, `CallContractPicker`, `PmccCashFlows`,
  `pmccEntrySchema`, `toCreatePmccPayload`, `useCallChain`, `filterCallChain`, `deriveChainNotice`,
  `LEAPS_PRESET` / `SHORT_PRESET`, `useUnderlyingPrice`, `applyIpcFieldErrors`, and
  `NewPositionSheet`'s hide-don't-unmount drafts.
- **US-115:** `SellPmccShortSheet` / `SellPmccShortForm` sharing `PmccLegSection` (`form: 'sell'`,
  `bounds`), and `withinLeapsBounds`.
- **E2E:** `pmcc-helpers.ts` (`launchPmcc`, `occSymbol`, `typeAndBlur`, `pickDate`, `sqlite`,
  `closePmcc`), the `shift()` pattern in `pmcc-sell-short-helpers.ts`, and
  `seedLeapsOnlyPmcc(page, legs)` in `pmcc-card-helpers.ts`.

## Implementation Areas

### 1. Short strike label

**Files to create or modify:**

- `src/shared/money-text.ts`: add `fmtStrikeShort`.
- `src/shared/money-text.test.ts`.

**Red — tests to write** (in `src/shared/money-text.test.ts`):

- `fmtStrikeShort('90.0000')` → `'$90'`; `fmtStrikeShort('107.5')` → `'$107.50'`;
  `fmtStrikeShort('1250')` → `'$1,250'`.
- `fmtStrikeShort('90.005')` → `'$90.01'`: ROUND_HALF_UP at the 3rd decimal, with an input whose
  next digit is 5.

**Green — implementation:**

- `fmtStrikeShort(value: string): string` in `src/shared/money-text.ts`. It rounds with
  `Decimal.toDecimalPlaces(2, ROUND_HALF_UP)`, formats a whole number with
  `Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })`,
  and passes anything else to `fmtMoneyGrouped`.

**Refactor — cleanup to consider:**

- Check for duplication and naming consistency with `fmtMoneyGrouped`.

**Acceptance criteria covered:**

- The tab reads "Sep 17 '27 $90" (formatting half).

### 2. Picker view model

**Files to create or modify:**

- `src/renderer/src/lib/pmcc-entry.ts`: add `ExpirationGroup`, `groupChainByExpiration`,
  `defaultExpiration`, `toContractSelection`, `expirationChipLabel` and `ladderRowLabel`. Widen
  `ContractSelection` with `fillPrice`.
- `src/renderer/src/lib/pmcc-entry.test.ts`.

**Red — tests to write** (in `src/renderer/src/lib/pmcc-entry.test.ts`, using the data-model § 6
chain as `OptionChainQuote` literals and `today = parseISO('2026-12-05')`):

- `groupChainByExpiration`:
  - returns the groups in ascending expiration order (2027-06-18, 2027-09-17), each with its DTE
    (195, 286);
  - sorts strikes ascending within a group;
  - with the input shuffled, returns every contract exactly once (count and set equal to the
    input).
- `defaultExpiration(groups, selectedContractId)`:
  - with no selection, returns `'2027-06-18'`, the first group holding a Greek-bearing contract;
  - with the $85 Sep 17 '27 contract selected, returns `'2027-09-17'`;
  - with a selection missing from the chain, falls back to `'2027-06-18'`;
  - with a first group holding only Greek-less quotes, skips it;
  - with every group Greek-less, returns the first;
  - with no groups, returns `null`.
- `toContractSelection(quote)`:
  - for the $90 Sep 17 '27 quote, returns
    `{ contractId, strike: '90.00', expiration: '2027-09-17', fillPrice: '21.30' }`;
  - for a mid of `'2.405'`, returns `fillPrice: '2.41'` (ROUND_HALF_UP).
- `expirationChipLabel('2027-09-17', today)` → `{ date: "Sep 17 '27", dte: '286 DTE' }`.
- `ladderRowLabel(quote)` → `"Sep 17 '27 · $90.00 · Δ 0.78 · mid 21.30"`; a Greek-less quote reads
  `Δ —`.

No property: this is a renderer view model, not a `src/main/core` engine. The once-each
invariant is pinned by the shuffled-input example.

**Green — implementation:**

- In `src/renderer/src/lib/pmcc-entry.ts`:
  - `ExpirationGroup` (plain type, data-model § Type Design);
  - `groupChainByExpiration(contracts, today)`: `reduce` into a map, then sort the keys and
    strikes with `Decimal` compare;
  - `defaultExpiration(groups, selectedContractId?)`, with the three-step rule in data-model § 2;
  - `toContractSelection(quote)`: `Decimal` `toFixed(2)` for the strike, and
    `toDecimalPlaces(2, ROUND_HALF_UP).toFixed(2)` for the mid;
  - `expirationChipLabel`, using `format(parseISO(d), "MMM d ''yy")` and `computeDteFromInput`;
  - `ladderRowLabel`.
- `ContractSelection` gains `fillPrice: string`.

**Refactor — cleanup to consider:**

- `formatContractOption` stays until Area 5 deletes its only caller.
- Name the `"MMM d ''yy"` format once (`SHORT_EXPIRATION_FORMAT`) for Areas 3 and 5.

**Acceptance criteria covered:**

- "Expirations are buttons and strikes are a ladder" (data).
- "Picking a LEAPS fills its strike, expiration and fill" (values).
- "The first expiration that has an in-band contract is selected" (UI Changes).

### 3. Step logic

**Files to create or modify:**

- `src/renderer/src/lib/pmcc-entry-steps.ts` (new).
- `src/renderer/src/lib/pmcc-entry-steps.test.ts` (new).

**Red — tests to write** (in `src/renderer/src/lib/pmcc-entry-steps.test.ts`):

- `legIsSet`:
  - `{ strike: '90.00', expiration: '2027-09-17' }` → `true`;
  - `''` / `'2027-09-17'` → `false`;
  - `'90'` / `''` → `false`;
  - `'0'` / a valid date → `false`, because the strike must be positive;
  - `'90'` / `'2027-09'` (an undecided date) → `false`.
- `reachableSteps({ long, short })`:
  - both unset → `['leaps']`;
  - LEAPS set → `['leaps', 'short']`;
  - both set → all three;
  - only the short set → `['leaps']`.
- `stepWithError(paths)`:
  - `['short.expiration']` → `'short'`;
  - `['long.strike', 'short.fillPrice']` → `'leaps'`, the first in step order;
  - `['__pair__']` → `'fills'`;
  - `['long.fees']` → `'fills'`;
  - `['ticker']` → `'fills'`, since no step owns it;
  - `[]` → `null`.
- `stepErrorFlags(paths)` → `{ leaps: false, short: true, fills: false }` for
  `['short.expiration']`.
- `pickLabel({ strike: '90.00', expiration: '2027-09-17' })` → `"Sep 17 '27 $90"`; for `107.50`,
  `"… $107.50"`; for an unset leg, `null`.
- `fillDetailsSummary`: each data-model § 4 row as one test, with today `'2026-12-05'`. The rows
  include `Filled today · $0.00 fees`, `Filled Dec 4 / Dec 5 · $0.65 fees`, `Filled Dec 4 · $2.00
fees`, a half-typed fee `— fees` and an undecided date `—`.

No property: renderer view model (see Area 2).

**Green — implementation:**

- In `src/renderer/src/lib/pmcc-entry-steps.ts`:
  - `PMCC_STEPS` / `PmccStep`, `STEP_FIELDS` (`as const satisfies Record<PmccStep, readonly
FieldPath<PmccEntryFormValues>[]>`), `PickStep` and `PICK_STEP_LEG`, exactly as data-model
    § Type Design names them;
  - `legIsSet(leg: LegPickValues)`, using `parsePositiveInputDecimal` and `decidedDate`;
  - `reachableSteps`, `stepWithError`, `stepErrorFlags`, `pickLabel` (`fmtStrikeShort` and
    `SHORT_EXPIRATION_FORMAT`), and `fillDetailsSummary` (`FillDetailsInput`, `date-fns` `MMM d`,
    `Decimal.plus`, `fmtMoneyGrouped`).

**Refactor — cleanup to consider:**

- `STEP_FIELDS` is the single source for `Next`'s `trigger`, the error routing and the tab marks.
  Confirm nothing else lists those paths.

**Acceptance criteria covered:**

- "Fills is only reachable once both legs are set."
- "A rule broken on an earlier step sends the trader back to it" (routing).
- "Fees and fill dates are one line until edited" (summary text).
- "the '1 · LEAPS' tab reads 'Sep 17 '27 $90'".

### 4. `usePmccLegChain`: lift the leg's chain out of the section

**Files to create or modify:**

- `src/renderer/src/hooks/usePmccLegChain.ts` (new).
- `src/renderer/src/hooks/usePmccLegChain.test.tsx` (new).
- `src/renderer/src/components/PmccLegSection.tsx`: call the hook instead of the inline logic.
- `src/renderer/src/components/PmccLegSection.test.tsx`: move the moved cases.

**Red — tests to write** (in `src/renderer/src/hooks/usePmccLegChain.test.tsx`, with `renderHook`
and `window.api` market data mocked as `PmccLegSection.test.tsx` mocks it today):

- It requests the chain for the ticker and preset only after `TICKER_SETTLE_MS`. Fake timers make
  four keystrokes produce one request.
- `enabled: false` makes no chain or price request.
- It returns `quote` for the selected contract.
- After a refetch that drops the selected contract, `quote` is still the last-seen quote and
  `chain.contracts` still lists it.
- With `bounds` that exclude the held quote, the quote is not held.
- With no selection, `quote` is `undefined` (the case the section test called "forgets the held
  quote").

**Green — implementation:**

- `usePmccLegChain({ ticker, leg, contractId, preset, bounds, active })`, returning
  `UsePmccLegChainResult`. It moves `PmccLegSection.tsx` lines 187–217 unchanged: the debounce,
  `useUnderlyingPrice`, `useCallChain`, the `lastSeen` state, the `held` rule and the chain merge.
- `PmccLegSection` calls it. Behaviour does not change, so the existing section tests stay green
  apart from the cases moved above.

**Refactor — cleanup to consider:**

- Delete the moved cases from `PmccLegSection.test.tsx` so one regression fails one test.

**Acceptance criteria covered:**

- "Step tabs jump back without losing picks" (the held quote survives the pick step unmounting).

### 5. `ExpirationStrikePicker`

**Files to create or modify:**

- `src/renderer/src/components/ExpirationStrikePicker.tsx` (new).
- `src/renderer/src/components/ExpirationStrikePicker.test.tsx` (new).
- Delete `src/renderer/src/components/CallContractPicker.tsx` and `CallContractPicker.test.tsx`.
- `src/renderer/src/lib/pmcc-entry.ts`: delete `formatContractOption` and its tests.

**Red — tests to write** (in `src/renderer/src/components/ExpirationStrikePicker.test.tsx`, with a
`UseCallChainResult` literal of the § 6 LEAPS rows and today `2026-12-05`):

- It renders a `group` named `LEAPS expiration` with buttons `Jun 18 '27 · 195 DTE` and
  `Sep 17 '27 · 286 DTE`. `Jun 18 '27` has `aria-pressed="true"`.
- After a click on `Sep 17 '27 · 286 DTE`, the ladder rows read in order: `$85.00` `0.83`
  `24.45 × 25.15` `24.80`, then `$90.00` …, then `$95.00` …. The column heads `Strike`, `Δ`,
  `Bid × Ask` and `Mid` are present.
- Clicking the row `Sep 17 '27 · $90.00 · Δ 0.78 · mid 21.30` calls `onSelect` with
  `{ contractId: 'XYZ270917C00090000', strike: '90.00', expiration: '2027-09-17', fillPrice:
'21.30' }`.
- With `selectedContractId` set to the $90 contract, the picker opens on `Sep 17 '27` and that row
  has `aria-pressed="true"`. The other rows have `"false"`.
- There is no `combobox` (`<select>`) in the output. Positive control: the group is rendered.
- Each of `pending`, `error` and an empty `success` shows its notice copy in the `status` region,
  and the `Not listed? Enter strike and expiration` button is still present.
- `idle` (no ticker) shows no `status` region and no buttons, only the manual link. Positive
  control: the link is rendered.
- Clicking `Not listed? Enter strike and expiration` calls `onManual`.
- A Greek-less row shows `—` in the Δ cell.

**Green — implementation:**

- `ExpirationStrikePicker({ legLabel, chain, selectedContractId, onSelect, onManual, today })`.
  - It uses `groupChainByExpiration` and keeps the chosen expiration in local state, initialised by
    `defaultExpiration`. Its notice comes from `chainNoticeMessage(deriveChainNotice(...))`, as
    `CallContractPicker` does.
  - The rows are `<button type="button" aria-pressed aria-label={ladderRowLabel(q)}
data-contract-id>` with a 4-column grid. The pressed row uses `bg-wb-gold-dim
text-wb-gold`, the pressed chip a `border-wb-gold`.
  - Styling uses Tailwind and `wb-*` tokens only.

**Refactor — cleanup to consider:**

- Remove `formatContractOption` and the `Choose contract / enter manually` copy, which this area
  orphans.

**Acceptance criteria covered:**

- "Expirations are buttons and strikes are a ladder."
- "there is no contract dropdown anywhere in the sheet."
- "The chain's notice shows on the pick step" (all three rows).

### 6. `PmccLegSection` split, and the Sell Short Call sheet

**Files to create or modify:**

- `src/renderer/src/components/PmccLegSection.tsx`: export `PmccLegPick`, `PmccLegFill` and
  `PmccLegSection` (sell only). Remove `QuoteStrip`, `legCashFlow` and the `form: 'entry'` arm.
- `src/renderer/src/components/PmccLegSection.test.tsx`.
- `src/renderer/src/components/SellPmccShortForm.tsx`: no prop change expected. Verify.
- `src/renderer/src/components/SellPmccShortForm.test.tsx` and `SellPmccShortSheet.test.tsx`.

**Red — tests to write:**

- In `PmccLegSection.test.tsx`, `PmccLegPick`:
  - the long leg heads `BUY TO OPEN` · `LEAPS call` with the caption `180+ DTE · Δ 0.70–0.85`;
  - the short leg heads `SELL TO OPEN` · `Short call` · `20–45 DTE · Δ 0.25–0.35`;
  - picking a row sets the form's `long.contractId`, `long.strike`, `long.expiration` and
    `long.fillPrice` to the four § 2 values;
  - with `pairRule`, a pick re-triggers `__pair__`, shown by a net-credit draft's pair error
    appearing.
- In `PmccLegSection.test.tsx`, manual mode:
  - `manual` renders `#long-strike` and `#long-expiration` (labelled `Strike` and `Expiration`)
    with no ladder group;
  - `Pick from the chain` calls `onManualChange(false)` and clears `long.strike`,
    `long.expiration` and `long.fillPrice` (research assumption 4);
  - `Not listed? …` calls `onManualChange(true)` and keeps the leg's values, clearing only
    `contractId`.
- In `PmccLegSection.test.tsx`, `PmccLegFill`:
  - the long row reads `BUY`, `Sep 17 '27 $90 call` and `mid 21.30 · Δ 0.78`, with the input
    labelled `Bought at / share` (`#long-fill`);
  - the short row reads `SELL` … `Sold at / share` (`#short-fill`);
  - with no quote there is no hint. Positive control: the contract text renders;
  - `inlineDetails` renders `#short-fees` and `#short-fill-date`, and without it neither renders.
- In `PmccLegSection.test.tsx`, the sell composition (`PmccLegSection`):
  - it requests the chain inside the LEAPS bounds and shows the bounded caption, as the existing
    US-115 cases do, now through the ladder;
  - picking a row sets strike, expiration and fill (the mid) and renders the fill, fees and fill
    date on the same screen;
  - fill blur does not trigger `__pair__`.
- Update the four cases that query `getByRole('status')` so each scopes to one leg. Each picker
  renders exactly one status region.
- In `SellPmccShortForm.test.tsx` / `SellPmccShortSheet.test.tsx`, replace the `selectOption` /
  `Enter manually` interactions with a ladder click and the new link text. Add: picking the
  `$118.00` row sets the fill to `1.95`.

**Green — implementation:**

- `PmccLegPick({ leg, preset, chain, today, manual, onManualChange, pairRule, captionTicker?,
bounds? })`. It renders the header, then either `ExpirationStrikePicker` (with
  `onSelect={select}`) or the manual inputs (`LegDatePicker` for the expiration, `#<leg>-strike` /
  `#<leg>-expiration` ids kept), then `Pick from the chain`.
  - `select` writes the four `ContractSelection` fields (data-model § 2 table) and, with
    `pairRule`, calls `trigger('__pair__')`.
- `PmccLegFill({ leg, quote, fillLabel, pairRule, inlineDetails, children })`.
- `PmccLegSection` (sell) calls `usePmccLegChain`, owns `const [manual, setManual] =
useState(false)`, and renders `PmccLegPick` then `PmccLegFill inlineDetails`.
- Props types exactly as data-model § Type Design.

**Refactor — cleanup to consider:**

- Delete `QuoteStrip`, `quoteTime`, `easternDay` / `easternTime`, `legCashFlow` and
  `SHARES_PER_CONTRACT` if this area leaves them unused.
- Keep `LEG_COPY` the one place leg copy lives (chip, title, side, fill label).

**Acceptance criteria covered:**

- "The Sell Short Call sheet uses the same picker."
- "Picking a LEAPS fills its strike, expiration and fill."
- "A contract that is not listed can be entered by hand."

### 7. `FillDetails`

**Files to create or modify:**

- `src/renderer/src/components/FillDetails.tsx` (new).
- `src/renderer/src/components/FillDetails.test.tsx` (new).

**Red — tests to write** (in `FillDetails.test.tsx`, inside a `useForm` harness on
`PmccEntryFormValues` with today `2026-12-05`):

- Collapsed, it reads `Filled today · $0.00 fees` with an `Edit` button, and `#long-fees` is not in
  the document. Positive control: the summary text renders.
- `Edit` reveals `LEAPS fill date` `2026-12-05`, `Short fill date` `2026-12-05`, `LEAPS fees`
  `0.00` and `Short fees` `0.00`.
- After setting Short fees to `0.65` and LEAPS fill date to `2026-12-04`, then `Done`, it reads
  `Filled Dec 4 / Dec 5 · $0.65 fees`.
- With a `long.fees` error in `formState.errors`, it renders expanded with `Fees cannot be
negative.` beside `LEAPS fees`, and `Done` keeps it open.

**Green — implementation:**

- `FillDetails({ today })`, using `useFormContext<PmccEntryFormValues>`, `useWatch` on the four
  paths, `useState(open)`, and `forcedOpen = Boolean(errors.long?.fees || errors.short?.fees ||
errors.long?.fillDate || errors.short?.fillDate)`.
- The inputs are `NumberInput` / `LegDatePicker` with the ids `#long-fill-date`,
  `#short-fill-date`, `#long-fees` and `#short-fees`. The summary is `fillDetailsSummary`.

**Refactor — cleanup to consider:**

- `LegDatePicker` moves out of `PmccLegSection.tsx` into its own module if both files import it.

**Acceptance criteria covered:**

- "Fees and fill dates are one line until edited."

### 8. `PmccStepTabs`

**Files to create or modify:**

- `src/renderer/src/components/PmccStepTabs.tsx` (new).
- `src/renderer/src/components/PmccStepTabs.test.tsx` (new).

**Red — tests to write** (in `PmccStepTabs.test.tsx`):

- It renders a `navigation` named `Steps` with three buttons, `1 · LEAPS`, `2 · Short call` and
  `3 · Fills`, in order. The current one has `aria-current="step"` and the others none.
- With the long pick `Sep 17 '27 $90`, the first button's text is `1 · LEAPS` plus
  `Sep 17 '27 $90`. Unset, it is just `1 · LEAPS`.
- With `reachable = ['leaps', 'short']`, `3 · Fills` is `disabled`. Clicking `2 · Short call` calls
  `onStep('short')`.
- With `errors = { short: true }`, the second button's accessible name ends `, has an error`.

**Green — implementation:**

- `PmccStepTabs({ current, reachable, picks, errors, onStep })`. It is a `nav aria-label="Steps"`
  holding `button type="button"`s; the current one uses `text-wb-gold border-wb-gold`, and the
  error dot uses `bg-wb-red`.

**Refactor — cleanup to consider:**

- Check for duplication and naming consistency.

**Acceptance criteria covered:**

- "PMCC entry opens on the LEAPS step" (tabs).
- "Fills is only reachable once both legs are set" (disabled tab).
- "A rule broken on an earlier step sends the trader back to it" (error mark).

### 9. `PmccEntryForm` in steps

**Files to create or modify:**

- `src/renderer/src/components/PmccEntryForm.tsx`.
- `src/renderer/src/components/PmccEntryForm.test.tsx`: restructure by scenario.
- `src/renderer/src/components/NewPositionSheet.test.tsx`: the "hides, not unmounts" case.

**Red — tests to write** (in `PmccEntryForm.test.tsx`, with `today="2026-12-05"`, `window.api`
mocked to the § 6 chain and XYZ $104.20, ticker typed `XYZ` and fake timers past
`TICKER_SETTLE_MS`):

- Opens on the LEAPS step:
  - the `1 · LEAPS` tab is current;
  - `BUY TO OPEN` / `LEAPS call` / `180+ DTE · Δ 0.70–0.85` are shown;
  - `Cancel` and a disabled `Next` are shown;
  - no `combobox` (positive control: the expiration group renders).
- Picking `$90.00` under Sep 17 '27:
  - the tab reads `Sep 17 '27 $90`;
  - the `2 · Short call` tab is current, showing `SELL TO OPEN` / `20–45 DTE · Δ 0.25–0.35`;
  - `getValues('long')` includes strike `90.00`, expiration `2027-09-17` and fill `21.30`.
- Picking `$110.00` under Jan 15 '27:
  - `3 · Fills` shows the two rows of data-model § 3;
  - `#long-fill` reads `21.30` and `#short-fill` reads `2.40`;
  - `Filled today · $0.00 fees` and `Edit` are shown;
  - the cash flows read `$2,130.00` / `$240.00` / `$0.00`;
  - the footer reads `Initial net debit $1,890.00`, with `Back` and `Record PMCC`.
- Changing `#long-fill` to `21.45` reads `$2,145.00` / `$1,905.00`. `Record PMCC` sends a payload
  whose `long.fillPrice` is `21.45`.
- From Fills, clicking `1 · LEAPS`:
  - `Sep 17 '27` is pressed and the `$90.00` row is pressed;
  - picking `$85.00` sets `#long-fill` to `24.80` (read on Fills) and moves to `2 · Short call`
    with the `$110.00` row pressed.
- With only the LEAPS picked:
  - `3 · Fills` is disabled;
  - on `2 · Short call`, `Next` is disabled;
  - after manual Strike `110` and Expiration `2027-01-15`, `Next` is enabled.
- Manual LEAPS:
  - `Not listed? …` shows Strike and Expiration and no ladder, and `long.fillPrice` stays `''`;
  - `Next` is enabled once both are entered;
  - `Pick from the chain` brings the ladder back.
- Short expiring `2027-09-17` entered by hand, fills typed, then `Record PMCC`:
  - the `2 · Short call` tab is current and its name ends `, has an error`;
  - `Short call must expire before the LEAPS call.` shows on the short Expiration field, which has
    focus;
  - `createPmccPosition` was not called.
- An IPC rejection on `short.expiration` also lands on `2 · Short call`. An IPC `__pair__`
  rejection stays on `3 · Fills`, above the cash flows.
- An invalid `long.fees` on submit lands on `3 · Fills` with `FillDetails` expanded.
- Changing the ticker on `3 · Fills` returns to `1 · LEAPS`, with both tabs unset.
- `Back` on `2 · Short call` goes to `1 · LEAPS`, and `Back` on Fills goes to `2 · Short call`.
- Kept from US-101, re-pointed to Fills:
  - the submitted payload equals the contract example;
  - `Recording…` while pending;
  - the double-click guard;
  - `long.contracts` errors on Contracts per leg;
  - the internal-error recovery banner;
  - `onPendingChange`;
  - `defaultTicker`.
- In `NewPositionSheet.test.tsx`, switching to PMCC shows `#pmcc-ticker` and the `Steps`
  navigation (not `record-pmcc`, which now lives on step 3).

**Green — implementation:**

- In `PmccEntryForm`:
  - `const [step, setStep] = useState<PmccStep>('leaps')`;
  - `const [manual, setManual] = useState<Record<PmccLeg, boolean>>({ long: false, short: false
})`;
  - two `usePmccLegChain` calls (`active` passed through);
  - `useWatch` on `long.strike` / `long.expiration` / `short.strike` / `short.expiration`, feeding
    `reachableSteps` and `pickLabel`.
- Body: Ticker / Contracts, then `PmccStepTabs`, then:
  - `step === 'leaps'` → `PmccLegPick leg="long"`;
  - `'short'` → `PmccLegPick leg="short"`;
  - `'fills'` → two `PmccLegFill`, `FillDetails`, the pair alert, `PmccCashFlows` and Advanced.
  - The pick's `onPicked` advances the step.
- The footer follows data-model § 1. `Next` runs `trigger(STEP_FIELDS[step])` and advances only on
  `true`.
- Ticker `onChange` also calls `setStep('leaps')` and resets `manual`.
- `handleSubmit(onSubmit, onInvalid)`: `onInvalid` (and the `onError` after `applyIpcFieldErrors`)
  calls `setStep(stepWithError(...) ?? step)` and sets a `focusPath` state. A `useEffect` on
  `[step, focusPath]` then calls `setFocus(focusPath)`.
- `useForm` keeps `shouldUnregister` at its `false` default. Add a code comment saying why.

**Refactor — cleanup to consider:**

- Move the footer variants into a small `PmccStepFooter` only if the component passes ~300 lines.
- Check that `errorTarget` and `STEP_FIELDS` do not duplicate the path list (`FORM_PATHS`).

**Acceptance criteria covered:**

- Every OPT-34 scenario except the Sell Short Call one, at component level.

### 10. E2E helpers and the US-101 / US-115 spec port

**Files to create or modify:**

- `e2e/pmcc-helpers.ts`.
- `e2e/open-pmcc-position.spec.ts`.
- `e2e/pmcc-sell-short-helpers.ts`.
- `e2e/pmcc-sell-short.spec.ts`.

**Red — tests to write:**

- Run the two existing specs against the new UI. They fail on `#long-contract`, `selectOption`,
  `Enter manually` and the hidden fees/fill dates. That failure is the Red.

**Green — implementation:**

- In `e2e/pmcc-helpers.ts`, add:
  - `stepTab(page, step)`;
  - `goToStep(page, step)`, which clicks the tab and waits for `aria-current="step"`;
  - `nextStep(page)`;
  - `pickFromLadder(scope, contractId)`, which presses expiration chips until
    `[data-contract-id="…"]` exists, then clicks it;
  - `ladderContracts(scope)`;
  - `openFillDetails(page)`.
- Rewrite `selectContract` (go to the leg's step, then `pickFromLadder`), `switchLegToManual` (new
  link text) and `fillPmccLegs`. `fillPmccLegs` picks or enters both legs, then on `3 · Fills`
  types the fills and opens `FillDetails` only when the fixture's fees or dates differ from the
  defaults.
- In `open-pmcc-position.spec.ts`, keep every `it` title and re-point its steps. Restate exactly
  two cases, each with a `// [US-129]` comment saying why:
  - "the actual fill price remains a separate required input": the fills are pre-filled from the
    mid, so the test clears them, then asserts both errors;
  - "Select the two contracts independently": the `$80.00 · 368 DTE …` option text and the quote
    strip become the ladder row's `aria-label` and the step tab.
- The rejection outline's `kept` check reads each value on its own step.
- In `e2e/pmcc-sell-short-helpers.ts`, `pickContract` becomes `pickFromLadder(sellSheet(page),
symbol)` and `enterManually` uses the new link text. In `pmcc-sell-short.spec.ts`, the "picker is
  filtered" assertion reads `ladderContracts` instead of `<option>`s.

**Refactor — cleanup to consider:**

- Remove the helpers this area orphans (`#…-contract` locators).

**Acceptance criteria covered:**

- US-101 and US-115 keep passing (regression). OPT-34's Out of Scope says "Changing what is
  recorded, the validation rules or their messages — US-101".

### 11. E2e Tests

**Files to create or modify:**

- `e2e/pmcc-entry-steps-helpers.ts` (new):
  - `STORY_TODAY = '2026-12-05'` and `shift()`, the same as `pmcc-sell-short-helpers.ts`;
  - `stepsChain()`, the § 6 table as OCC-keyed snapshots;
  - `launchSteps()`, with XYZ quoted 104.20 through `WHEELBASE_MOCK_STOCK_QUOTES`;
  - `chip(iso)`, the shifted `MMM d ''yy`.
- `e2e/pmcc-entry-steps.spec.ts` (new): one `it` per outcome below. Each title mirrors the AC
  wording, and dates are `shift()`-ed.

**Red — tests to write.** AC Audit: OPT-34 has 13 scenarios and 35 outcomes, and each outcome is
one case.

1. **PMCC entry opens on the LEAPS step:**
   - the step tabs read "1 · LEAPS", "2 · Short call" and "3 · Fills", with "1 · LEAPS" current;
   - the step shows "BUY TO OPEN · LEAPS call" and the caption "180+ DTE · Δ 0.70–0.85";
   - there is no contract dropdown anywhere in the sheet (no `select`/`combobox` in the dialog;
     positive control: the expiration group);
   - the footer shows "Cancel" and a disabled "Next".
2. **Expirations are buttons and strikes are a ladder:**
   - after selecting "Sep 17 '27 · 286 DTE", the ladder lists $85.00 (Δ 0.83, 24.45 × 25.15, mid
     24.80), $90.00 (Δ 0.78, 21.00 × 21.60, mid 21.30) and $95.00 (Δ 0.72, 17.90 × 18.40, mid
     18.15);
   - it does not list $100.00, whose Δ 0.65 is outside the band (positive control: three rows).
3. **Picking a LEAPS fills its strike, expiration and fill, and moves on:**
   - the "1 · LEAPS" tab reads "Sep 17 '27 $90";
   - the sheet moves to "2 · Short call", showing "SELL TO OPEN · Short call" and the caption
     "20–45 DTE · Δ 0.25–0.35";
   - the LEAPS leg holds strike 90.00, expiration 2027-09-17 and fill 21.30. This is read from the
     recorded leg row (`sqlite`) after picking $110 and selecting Record PMCC, because a pick step
     shows no strike input.
4. **Picking the short call moves to Fills:**
   - the "2 · Short call" tab reads "Jan 15 '27 $110";
   - the sheet shows "3 · Fills" with the two rows (BUY / Sep 17 '27 $90 call / mid 21.30 · Δ 0.78
     / 21.30; SELL / Jan 15 '27 $110 call / mid 2.40 · Δ 0.34 / 2.40);
   - the line reads "Filled today · $0.00 fees", with an "Edit" button;
   - the Opening cash flows block reads LEAPS purchase cost $2,130.00, Short-call credit $240.00,
     Fees $0.00;
   - the footer reads "Initial net debit $1,890.00", with "Back" and "Record PMCC".
5. **The trader corrects a fill:**
   - after changing the LEAPS fill to "21.45", LEAPS purchase cost reads $2,145.00 and Initial net
     debit reads $1,905.00;
   - after "Record PMCC", the position's LEAPS leg has an actual fill of $21.45 (`sqlite`, `legs`
     `fill_price` `21.4500`).
6. **Fees and fill dates are one line until edited:**
   - "Edit" shows LEAPS fill date, Short fill date, LEAPS fees and Short fees, prefilled with today,
     today, 0.00 and 0.00;
   - after Short fees "0.65", LEAPS fill date today − 1 and "Done", the line reads
     "Filled <shifted Dec 4> / <shifted Dec 5> · $0.65 fees";
   - Initial net debit reads $1,890.65.
7. **Step tabs jump back without losing picks:**
   - after selecting the "1 · LEAPS" tab from "3 · Fills", the LEAPS step shows Sep 17 '27 selected
     and the $90.00 row selected;
   - picking the $85.00 row instead sets the LEAPS fill to 24.80 and moves to "2 · Short call",
     with the $110.00 short still selected.
8. **Fills is only reachable once both legs are set:**
   - with only the LEAPS picked, the "3 · Fills" tab is disabled;
   - on "2 · Short call", the footer's "Next" is disabled until a short call is picked or entered
     manually. Assert disabled, then enabled after the manual Strike and Expiration.
9. **A contract that is not listed can be entered by hand:**
   - after "Not listed? Enter strike and expiration" on the LEAPS step, Strike and Expiration
     inputs replace the ladder and the fill stays empty. The fill is checked by picking the short
     and reading `#long-fill` on Fills;
   - "Next" becomes available once both are entered;
   - "Pick from the chain" brings the ladder back.
10. **The chain's notice shows on the pick step** (`it.each`, 3 rows), each showing "<notice>" and
    the "Not listed? Enter strike and expiration" link:
    - in flight (`FAKE_OPTION_CHAIN_DELAY_MS`) → "Loading call contracts…";
    - fails (the existing market-data fault env) → "Quotes unavailable. Enter your filled trade
      manually.";
    - no in-band calls (a fixture of Δ 0.50 LEAPS-window calls only) → "No matching calls. Adjust
      filters or enter manually."
11. **A rule broken on an earlier step sends the trader back to it** (short entered by hand
    expiring the shifted 2027-09-17, then "Record PMCC" on "3 · Fills"):
    - the sheet returns to "2 · Short call", and its tab is marked with an error;
    - "Short call must expire before the LEAPS call." shows on the short call's expiration;
    - no position is recorded (`listPositions` is empty, and `tableCount('positions')` is 0).
12. **Switching to Standard and back keeps the PMCC draft and its step:**
    - the sheet is on "3 · Fills" with the same picks (tab texts) and fills (`#long-fill` 21.30,
      `#short-fill` 2.40).
13. **The Sell Short Call sheet uses the same picker.** The background is
    `seedLeapsOnlyPmcc(page, { leapsDte: 286, leapsStrike: 90, … })` (a LEAPS-only XYZ PMCC whose
    LEAPS is the $90 call 286 DTE out), then Sell Short Call:
    - the sheet shows the short call's expiration buttons and strike ladder instead of a dropdown,
      inside the LEAPS bounds US-115 applies. `ladderContracts` equals [$110.00, $112.50 under
      Jan 15 '27], and there is no `combobox`;
    - picking the $110.00 row under Jan 15 '27 sets strike 110.00, expiration 2027-01-15 and the
      fill to 2.40 without leaving the sheet. The fill is read from `#short-fill`, the strike and
      expiration by recording and reading the leg row, and the dialog is still open after the
      pick.

**Green — implementation:**

- No production code. If a case fails, the fix belongs in the area that owns the behaviour, with a
  unit test added there first.

**Refactor — cleanup to consider:**

- Share `shift()` between `pmcc-sell-short-helpers.ts` and the new helpers file if the two copies
  are identical apart from the story date (parameterise on the date).

**Acceptance criteria covered:**

- All 13 OPT-34 scenarios, 35 outcomes. AC Audit complete: every `Then`/`And` above has one
  case.

## After the plan completes

- `pnpm test`, `pnpm lint`, `pnpm typecheck`, `pnpm format`, then the e2e command in
  `quickstart.md`.
- `/update-spec us-129`. It updates `features/us-101-open-pmcc-position.md` ("The call-chain
  picker" and "The PMCC form"), `features/us-115-…` (the picker), the ADR
  `call-chain-picker-client-side-delta-band.md` (a pick now writes the fill) and the design-system
  page (step tabs, ladder).
- Record in the phase results anything Option D shows differently from this plan.
