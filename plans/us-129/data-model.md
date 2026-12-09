# Data Model: US-129 — Record a PMCC one step at a time

**Renderer only.** No migration, table, IPC channel, preload method or main-process schema
changes. `pmccEntrySchema`, `EMPTY_PMCC_DEFAULTS`, `toCreatePmccPayload`, rule 16 on `__pair__`,
`applyIpcFieldErrors`, `filterCallChain`, `LEAPS_PRESET` / `SHORT_PRESET`, `withinLeapsBounds`,
`deriveChainNotice` and `useCallChain` are unchanged. The form's values are exactly
`PmccEntryFormValues` as today, and the payload is byte-for-byte the same.

What is new is view state and the pure functions that derive it.

## 1. The steps

| Step id | Tab text (unset) | Tab text (set)                       | Owns form paths                                                                                                                  | Footer                                                                                          |
| ------- | ---------------- | ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `leaps` | `1 · LEAPS`      | `1 · LEAPS` + `Sep 17 '27 $90`       | `long.contractId`, `long.strike`, `long.expiration`                                                                              | `Cancel` · `Next`                                                                               |
| `short` | `2 · Short call` | `2 · Short call` + `Jan 15 '27 $110` | `short.contractId`, `short.strike`, `short.expiration`                                                                           | `Back` · `Next`                                                                                 |
| `fills` | `3 · Fills`      | `3 · Fills`                          | `long.fillPrice`, `short.fillPrice`, `long.fees`, `short.fees`, `long.fillDate`, `short.fillDate`, `__pair__`, `thesis`, `notes` | `Initial net debit $…` · `Back` · `Record PMCC` · `Uses your actual fills. No order is placed.` |

`ticker` and `contracts` sit above the steps and belong to none. An error on them shows in place.

### Reachability

- A leg is **set** when its `strike` parses as a positive decimal and its `expiration` is a decided
  ISO date (`legIsSet`). Whether a `contractId` is present does not matter, so a hand-entered leg
  counts.
- `leaps` is always reachable. `short` is reachable once the LEAPS is set (research assumption 1).
  `fills` is reachable once both legs are set.
- An unreachable step's tab is `disabled`. `Next` on a pick step is `disabled` until that step's
  leg is set. On click, it runs `trigger(STEP_FIELDS[step])` and advances only when that resolves
  `true`.
- **Picking a ladder row advances by itself:** `leaps` → `short`, `short` → `fills`. A manual
  entry advances only through `Next`.
- A ticker change sends the step back to `leaps` (research assumption 5).

### Error routing

- **On a failed submit,** client (`handleSubmit`'s `onInvalid`) or server (after
  `applyIpcFieldErrors`), the form computes `stepWithError(paths)`. That is the first step, in
  `PMCC_STEPS` order, owning one of the error paths. If no path maps to a step, it returns
  `fills`, which is where `__pair__` and the save alert show. The form then sets that step and
  focuses the first error path inside it.
- **A tab carries an error mark** (a `wb-red` dot and an `aria-label` suffix `, has an error`)
  while any of its owned paths has an error in `formState.errors`.

## 2. The pick step (`PmccLegPick` + `ExpirationStrikePicker`)

The step reads top to bottom:

1. **Header:** the chip `BUY TO OPEN` / `SELL TO OPEN`, the title, and the band caption. The AC
   reads this as "`BUY TO OPEN · LEAPS call`" and "`SELL TO OPEN · Short call`".
   - The titles change from `Buy LEAPS call` / `Sell short call` to `LEAPS call` / `Short call`,
     since the chip already says buy or sell.
   - The caption is `presetCaption` as today: `180+ DTE · Δ 0.70–0.85`,
     `20–45 DTE · Δ 0.25–0.35`, and the US-115 bounded form for the sell sheet.
2. **The chain notice,** `role="status"`, from `deriveChainNotice` as today. There is still exactly
   one status region per leg.
3. **Ladder mode:**
   - **Expiration buttons** in a `role="group"` labelled `<Leg> expiration`. Each button shows
     `MMM d ''yy` over `N DTE`, has the accessible name `Sep 17 '27 · 286 DTE`, and carries
     `aria-pressed`.
   - **The strike ladder** for the pressed expiration, sorted by strike ascending. The column heads
     are `Strike`, `Δ`, `Bid × Ask` and `Mid`. Each row is a `<button type="button">` with:
     - `aria-pressed` when its `contractId` is the leg's;
     - `aria-label` `Sep 17 '27 · $90.00 · Δ 0.78 · mid 21.30`;
     - `data-contract-id` (the OCC symbol, for e2e);
     - the cells `$90.00` · `0.78` · `21.00 × 21.60` · `21.30`. A Greek-less row shows `—` for Δ.
   - **A link-styled button,** `Not listed? Enter strike and expiration`.
4. **Manual mode:** the Strike (`#<leg>-strike`) and Expiration (`#<leg>-expiration`, a
   `LegDatePicker` with its DTE hint) inputs replace the expiration buttons and the ladder, and a
   `Pick from the chain` button sits below them.

**The default expiration** when the step mounts:

1. the leg's selected contract's expiration, when that contract is in the chain;
2. otherwise, the first expiration (ascending) that has a contract with Greeks — an in-band one,
   since `filterCallChain` keeps no out-of-band Greek contract except the kept selection;
3. otherwise, the first expiration.

The picker keeps this choice in local state, so tapping another expiration does not change the
pick.

**Picking a row** calls `onSelect(toContractSelection(quote))`, which writes:

| path                | value                                                             |
| ------------------- | ----------------------------------------------------------------- |
| `${leg}.contractId` | the quote's `contractId`                                          |
| `${leg}.strike`     | `Decimal(quote.strike).toFixed(2)`                                |
| `${leg}.expiration` | `quote.expiration`                                                |
| `${leg}.fillPrice`  | `Decimal(quote.mid).toDecimalPlaces(2, ROUND_HALF_UP).toFixed(2)` |

All four are set with `{ shouldValidate: true, shouldDirty: true }`. In the entry form, `__pair__`
is then re-triggered, as a fill blur does today.

## 3. The Fills step

One `PmccLegFill` row per leg (`role="group"`, labelled `Buy LEAPS call` / `Sell short call`):

| part     | long                               | short                             |
| -------- | ---------------------------------- | --------------------------------- |
| side     | `BUY`                              | `SELL`                            |
| contract | `Sep 17 '27 $90 call`              | `Jan 15 '27 $110 call`            |
| hint     | `mid 21.30 · Δ 0.78`               | `mid 2.40 · Δ 0.34`               |
| input    | `Bought at / share` → `#long-fill` | `Sold at / share` → `#short-fill` |

- The contract text is `pickLabel(leg)` followed by ` call`.
- The hint comes from the leg's `usePmccLegChain` `quote`. With no quote (a hand-entered leg, or the
  chain is down), there is no hint.
- The fill input keeps its `onBlur: trigger('__pair__')`.

Then come `FillDetails` (§ 4), the `__pair__` `ErrorAlert`, `PmccCashFlows` (unchanged) and the
`Advanced · Thesis and notes` disclosure.

Gone from the entry form: each leg's quote strip, its `Opening cash flow` line, its
`Total leg fees` and `Fill date` fields (moved to `FillDetails`), and the always-visible
Strike/Expiration (moved to manual mode).

## 4. `FillDetails`

| state     | content                                                                                                                                                       |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| collapsed | `fillDetailsSummary(...)` text plus an `Edit` button                                                                                                          |
| expanded  | `LEAPS fill date` (`#long-fill-date`), `Short fill date` (`#short-fill-date`), `LEAPS fees` (`#long-fees`), `Short fees` (`#short-fees`), and a `Done` button |

It is forced open while any of the four fields has an error, and `Done` is then still allowed. It
closes only when the fields are valid on blur.

`fillDetailsSummary({ longFillDate, shortFillDate, longFees, shortFees, today })`:

| input                                               | output                              |
| --------------------------------------------------- | ----------------------------------- |
| both dates = today, fees 0.00 / 0.00                | `Filled today · $0.00 fees`         |
| long 2026-12-04, short 2026-12-05, fees 0.00 / 0.65 | `Filled Dec 4 / Dec 5 · $0.65 fees` |
| both 2026-12-04, fees 1.00 / 1.00                   | `Filled Dec 4 · $2.00 fees`         |
| a fee not yet a decimal (`''`, `-`)                 | the fee part reads `— fees`         |
| a fill date not yet decided                         | that date reads `—`                 |

The fee total is `Decimal(longFees).plus(shortFees)` through `fmtMoneyGrouped`
(`src/shared/money-text.ts`), and the dates use `format(parseISO(d), 'MMM d')`.

## 5. Sell Short Call sheet (`form: 'sell'`)

The layout is one screen, as today:

1. the coverage card;
2. `PmccLegSection`: the `PmccLegPick` ladder for the short leg inside the LEAPS bounds, then
   `PmccLegFill` with `inlineDetails`;
3. the fill (`Actual sale price / share`), Total leg fees and Fill date inline;
4. the sheet's Contracts field (`children`);
5. the preview;
6. the footer.

Picking a row sets strike, expiration and fill (the mid) and stays on the sheet. There is no
`__pair__` re-trigger. The field ids `#short-strike`, `#short-expiration`, `#short-fill`,
`#short-fees` and `#short-fill-date` stay the same.

## 6. Test literals (from OPT-34's Background)

Today is 2026-12-05 and XYZ last traded at $104.20.

| expiration | strike | Δ    | bid   | ask   | mid   | LEAPS ladder     | short ladder  |
| ---------- | ------ | ---- | ----- | ----- | ----- | ---------------- | ------------- |
| 2027-06-18 | 90.00  | 0.80 | 18.90 | 19.50 | 19.20 | ✓ (default exp.) | —             |
| 2027-09-17 | 85.00  | 0.83 | 24.45 | 25.15 | 24.80 | ✓                | —             |
| 2027-09-17 | 90.00  | 0.78 | 21.00 | 21.60 | 21.30 | ✓                | —             |
| 2027-09-17 | 95.00  | 0.72 | 17.90 | 18.40 | 18.15 | ✓                | —             |
| 2027-09-17 | 100.00 | 0.65 | 15.10 | 15.60 | 15.35 | ✗ out of band    | —             |
| 2027-01-15 | 107.50 | 0.42 | 3.20  | 3.30  | 3.25  | —                | ✗ out of band |
| 2027-01-15 | 110.00 | 0.34 | 2.35  | 2.45  | 2.40  | —                | ✓             |
| 2027-01-15 | 112.50 | 0.27 | 1.70  | 1.80  | 1.75  | —                | ✓             |
| 2027-01-15 | 115.00 | 0.20 | 1.15  | 1.25  | 1.20  | —                | ✗ out of band |

The e2e fixture shifts every date by (New York today − 2026-12-05), so the DTEs (195, 286, 41) and
every dollar figure hold on any run day. Only the formatted dates move.

## Type Design

Each type below uses the simplest construct that encodes its rule.

| Type                      | File                                       | Construct                                                                                                                                                                 | What it buys                                                                                                                                                      |
| ------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PMCC_STEPS` / `PmccStep` | `lib/pmcc-entry-steps.ts`                  | `as const` tuple; `PmccStep = (typeof PMCC_STEPS)[number]`                                                                                                                | Step order and the step union come from one list, so a fourth step cannot be added to one and not the other.                                                      |
| `STEP_FIELDS`             | `lib/pmcc-entry-steps.ts`                  | `as const satisfies Record<PmccStep, readonly FieldPath<PmccEntryFormValues>[]>`                                                                                          | Every step must own a path list, and every path is a real form path. A renamed field breaks this map at compile time. `trigger(STEP_FIELDS[step])` needs no cast. |
| `PickStep`                | `lib/pmcc-entry-steps.ts`                  | `Exclude<PmccStep, 'fills'>`, with `PICK_STEP_LEG: Record<PickStep, PmccLeg>`                                                                                             | Only the two pick steps map to a leg; `PICK_STEP_LEG.fills` does not type-check.                                                                                  |
| `ContractSelection`       | `lib/pmcc-entry.ts` (existing)             | Plain object type, gains `fillPrice: string`                                                                                                                              | A pick carries the four values it writes. `null` (enter manually) is no longer part of `onSelect`, which now takes `ContractSelection`.                           |
| `ExpirationGroup`         | `lib/pmcc-entry.ts`                        | Plain type `{ expiration: string; dte: number; contracts: OptionChainQuote[] }`                                                                                           | Plain types — no advanced constructs needed.                                                                                                                      |
| `LegPickValues`           | `lib/pmcc-entry-steps.ts`                  | `Pick<PmccEntryFormValues['long'], 'strike' \| 'expiration'>`                                                                                                             | `legIsSet` and `pickLabel` read exactly the two fields a pick sets, derived from the form so they cannot drift.                                                   |
| `FillDetailsInput`        | `lib/pmcc-entry-steps.ts`                  | Plain type with `longFillDate`, `shortFillDate`, `longFees`, `shortFees`, `today`                                                                                         | Plain types — no advanced constructs needed.                                                                                                                      |
| `UsePmccLegChainResult`   | `hooks/usePmccLegChain.ts`                 | `{ chain: UseCallChainResult; quote: OptionChainQuote \| undefined }`                                                                                                     | `UseCallChainResult` is reused, not copied.                                                                                                                       |
| `PmccLegSectionProps`     | `components/PmccLegSection.tsx` (existing) | Now a plain props type for the sell composition only (`leg: 'short'`, `ticker`, `bounds` required). The `form: 'entry'` arm goes, since the entry form renders the parts. | The sell sheet still cannot omit `ticker` or `bounds`, and the discriminant is no longer needed.                                                                  |
| `PmccLegSectionValues`    | `components/PmccLegSection.tsx` (existing) | Unchanged: `PmccLegFormSlice & Partial<Pick<PmccEntryFormValues, 'long' \| 'ticker' \| '__pair__'>>`                                                                      | `PmccLegPick` and `PmccLegFill` bind `long.*` in the entry form and `short.*` in both forms, so they keep the shared slice type.                                  |
| `PmccLegFillProps`        | `components/PmccLegSection.tsx`            | Plain props, with `leg`, `quote`, `fillLabel`, `pairRule: boolean` and `inlineDetails: boolean`                                                                           | Plain types — no advanced constructs needed. `pairRule` replaces reading `form === 'entry'`.                                                                      |
| `PmccLegPickProps`        | `components/PmccLegSection.tsx`            | Plain props, with `leg: PmccLeg`, `chain`, `manual: boolean` and `onManualChange`                                                                                         | Plain types — no advanced constructs needed.                                                                                                                      |

The research ADRs record why the step is `useState` rather than a form field: a step is not a value
the trader records.
