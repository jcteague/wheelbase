# US-129: Record a PMCC in three steps with an expiration and strike ladder

<!-- generated:from us-129 -->

## Summary

The PMCC branch of the New position sheet ([US-101](./us-101-open-pmcc-position.md)) is three
steps: `1 · LEAPS`, `2 · Short call` and `3 · Fills`, all inside one form. Each pick step replaces
the contract dropdown with expiration buttons and a strike ladder. Tapping a ladder row writes the
leg's strike, expiration and fill (the quote's mid), then moves to the next step. The Fills step
confirms both fills, with fees and fill dates folded behind one `Filled … · $… fees · Edit` line.
The Sell Short Call sheet ([US-115](./us-115-sell-subsequent-pmcc-short-call.md)) uses the same
picker on its single screen. Story: Linear OPT-34. Shipped to `main` on 2026-12-11.

Nothing recorded or validated changed. The work is renderer only: no migration, table, IPC channel,
preload method or main-process schema change, and the create payload is the same as before.
`CallContractPicker` and `formatContractOption` are deleted; `ExpirationStrikePicker` replaces the
picker.

## Acceptance criteria

The verbatim Gherkin lives in Linear OPT-34 (13 scenarios, 35 outcomes); the list below paraphrases
the plan's audit. Background: today is 2026-12-05 and XYZ last traded at $104.20.

1. **PMCC entry opens on the LEAPS step** — three step tabs with `1 · LEAPS` current; header
   `BUY TO OPEN · LEAPS call`, caption `180+ DTE · Δ 0.70–0.85`; no contract dropdown anywhere;
   footer `Cancel` and a disabled `Next`.
2. **Expirations are buttons and strikes are a ladder** — under `Sep 17 '27 · 286 DTE` the ladder
   lists $85, $90 and $95 with Δ, bid × ask and mid; it does not list $100, whose Δ 0.65 is outside
   the band.
3. **Picking a LEAPS fills its strike, expiration and fill, and moves on** — tab reads
   `Sep 17 '27 $90`; the leg holds 90.00, 2027-09-17, fill 21.30; the sheet is on `2 · Short call`.
4. **Picking the short call moves to Fills** — two fill rows with mid and Δ hints,
   `Filled today · $0.00 fees`, the opening cash flows, `Initial net debit $1,890.00`.
5. **The trader corrects a fill** — LEAPS fill 21.45 → net debit $1,905.00; the recorded leg's fill
   is 21.45.
6. **Fees and fill dates are one line until edited** — `Edit` shows the four fields prefilled;
   after changes and `Done` the line reads `Filled Dec 4 / Dec 5 · $0.65 fees`.
7. **Step tabs jump back without losing picks** — returning to step 1 shows the earlier pick
   selected; a re-pick sets the new mid and keeps the short call.
8. **Fills is only reachable once both legs are set.**
9. **A contract that is not listed can be entered by hand** — Strike and Expiration inputs replace
   the ladder, the fill stays empty, `Pick from the chain` brings the ladder back.
10. **The chain's notice shows on the pick step** — loading, unavailable and no-matching-calls, each
    with the manual-entry link.
11. **A rule broken on an earlier step sends the trader back to it** — the sheet returns to that
    step, its tab is marked, the message shows, nothing is recorded.
12. **Switching to Standard and back keeps the PMCC draft and its step.**
13. **The Sell Short Call sheet uses the same picker** — ladder inside the LEAPS bounds; a pick sets
    strike, expiration and fill without leaving the sheet.

## What was built

### Steps

`PmccEntryForm` keeps its single React Hook Form instance and adds a step as render state. The step
decides only what renders. Fields on other steps unmount but keep their values, and the Zod resolver
still validates the whole entry on `Record PMCC`. Ticker and contracts sit above the steps and
belong to none.

`src/renderer/src/lib/pmcc-entry-steps.ts` holds the step rules as pure functions:

- `STEP_FIELDS` — which form paths each step owns. It is the single source for `Next`'s validation,
  error routing and the tab error marks. `leaps` and `short` own their leg's contract, strike and
  expiration; `fills` owns both fills, fees, fill dates, the pair rule, thesis and notes.
- `legIsSet` — a leg is set when its strike is a positive decimal and its expiration is a decided
  ISO date. A contract id is not required, so a hand-entered leg counts.
- `reachableSteps` — a step is reachable when every earlier pick step's leg is set.
- `stepWithError` / `stepErrorFlags` — the first step whose paths carry an error, and the per-tab
  marks. A path no step owns routes to `fills`, where the pair rule and the save alert show.
- `pickLabel` — the tab's pick text (`Sep 17 '27 $90`); `null` for an unset leg.
- `fillDetailsSummary` — the collapsed fees-and-dates line.

Moving between steps:

- Picking a ladder row advances by itself. A manual entry advances only through `Next`, which is
  disabled until the leg is set and validates the step's own paths first.
- `Record PMCC` validates the whole entry. The first step holding an error becomes current, its tab
  is marked and the field is focused. A rejection from the main process is routed the same way.
- A strike or expiration rule broken after a ladder pick has no input to sit beside, so it shows
  above the ladder as an alert that takes focus.
- A changed contract re-checks the other leg's pick fields that hold an error. A ticker change
  returns to step 1 with both legs unset and clears every error.
- Manual mode is per leg and owned by the form, so it survives a step change.

`PmccStepTabs` renders the three tabs in a `Steps` navigation. The current tab has
`aria-current="step"`; a set leg's tab shows its pick; an unreachable tab is disabled; a tab with an
error carries a red dot and an accessible-name suffix.

### The picker

`ExpirationStrikePicker` is presentational: a row of expiration buttons (date over DTE), a strike
ladder of real buttons with columns Strike, Δ, Bid × Ask and Mid, the chain notice in a status
region, and the `Not listed? Enter strike and expiration` link. The chosen expiration is local
state, so tapping another expiration does not change the pick. Pressed state uses `aria-pressed`
and the gold `wb-*` tokens.

Its view model is pure, in `src/renderer/src/lib/pmcc-entry.ts`:

- `groupChainByExpiration` — expirations ascending, strikes ascending, each contract once.
- `defaultExpiration` — the selected contract's expiration when it is in the chain; otherwise the
  first expiration with a contract that has Greeks; otherwise the first expiration.
- `toContractSelection` — what a pick writes, including the mid as the fill.
- `expirationChipLabel`, `ladderCells`, `ladderRowLabel` — button, cell and accessible-name text.

The ladder shows the contracts the chain hook returns, and `useCallChain` still filters to the
leg's delta band with `filterCallChain`. The presets, `withinLeapsBounds` and `deriveChainNotice`
are reused unchanged, so the band and the notices behave as the
[call-chain picker ADR](../architecture/02-adrs/call-chain-picker-client-side-delta-band.md)
records.

### A pick fills in the mid

Picking a contract writes the leg's contract id, strike, expiration **and fill price**:

```
fillPrice = round(quote.mid, 2 dp, half up)
```

A re-pick overwrites the fill, even one the trader typed. A refetch never writes anything. This
applies to the entry form and to the Sell Short Call sheet. It supersedes the part of the call-chain
picker ADR that said a pick leaves the fill for the trader.

### Leg chains and sections

`usePmccLegChain` (`src/renderer/src/hooks/usePmccLegChain.ts`) holds what the leg section used to:
the ticker debounce, the underlying price, the chain poll and the "hold the last-seen selected
quote" rule. It returns the chain and the selected quote. The entry form calls it once per leg, and
both chains keep polling whatever the step, because the Fills step shows both quotes.

`PmccLegSection.tsx` exports three components:

- `PmccLegPick` — header chip, title, band caption, and either the picker or the manual Strike and
  Expiration inputs. Entering manually keeps the leg's values and clears only the contract id;
  `Pick from the chain` clears the leg's strike, expiration and fill.
- `PmccLegFill` — one fill row: side, contract, `mid · Δ` hint and the fill input. With inline
  details it also renders fees and fill date.
- `PmccLegSection` — the Sell Short Call composition: pick, then fill with inline details, then the
  sheet's own fields. It stays on one screen and owns its one leg's manual mode.

Field ids for strike, expiration, fill, fees and fill date are unchanged on both forms.

### Fees and fill dates

`FillDetails` shows the summary line and an `Edit` button when collapsed, and the two fill dates,
the two fees and a `Done` button when expanded. It opens by itself while any of its four fields has
an error, and `Done` does not close it until the error is gone; otherwise a rejected fee would sit
inside a closed disclosure. The fee total is formatted through `src/shared/money-text.ts`.

`fmtStrikeShort` (same shared module) formats a strike for labels: whole dollars drop the cents
(`$90`), anything else keeps two places (`$107.50`).

### Supporting changes

- `LegDatePicker` moved into its own module and passes its ref, so focus can reach it after a step
  change. `ui/date-picker.tsx` takes a ref for its trigger button.
- `ui/LinkButton.tsx` is the teal text-link button used by the picker, the leg section and
  `FillDetails`.
- The form's `today` defaults to `marketToday()`, the app clock from
  [US-128](./us-128-one-clock-for-today-and-dte.md). New components take `today` as a prop and never
  read a clock.
- Gone from the entry form: each leg's quote strip, its per-leg opening cash flow line, and the
  always-visible Strike / Expiration inputs (now manual mode).

### Open questions

- **Out-of-band strikes on the ladder — undecided.** The design (Option D) shows out-of-band
  strikes dimmed, with a dot and brighter text on in-band rows. What shipped lists only in-band
  strikes, as the story's acceptance criteria say (AC 2). The design artifact could not be read
  during planning, so the UI was built from the story text, and no comparison between the design and
  the build has been recorded. Neither behaviour has been chosen as the intended one.
- **US-122 conflict.** OPT-28's scenario "Replacing a promoted contract drops its promoted mark"
  expects an empty fill after a re-pick; this story fills in the mid. To be reconciled when US-122
  is refined.
- **Defaults the story was silent on.** Reachability of step 2, tab text for an unset leg, the
  short strike label, what the manual-entry and pick-from-chain links clear, and the reset on a
  ticker change were planned as assumptions pending confirmation. They shipped as described above;
  no explicit confirmation is recorded.

## Architecture decisions

- **Steps are render state inside the one form.** A step is not a value the trader records. This is
  the smallest change: no new form, no schema change, the payload builder untouched. Rejected:
  keeping every step mounted and hiding the inactive ones (hidden inputs stay in the tab order and
  the accessibility tree); one form per step (the cross-leg rules need both legs in one resolver).
  The sheet's hide-don't-unmount rule is unchanged, so the step survives a Standard round trip; see
  [draft-retention-both-forms-mounted](../architecture/02-adrs/draft-retention-both-forms-mounted.md).
- **A pick fills in the mid.** The story requires one tap to fill three fields, and the fill is
  still confirmed on its own step beside the mid and Δ. A typed fill belongs to the contract it was
  typed for, so a new contract gets its own mid. See
  [call-chain-picker-client-side-delta-band](../architecture/02-adrs/call-chain-picker-client-side-delta-band.md).
- **Each leg's chain is lifted into the form.** The Fills step needs both legs' quotes while
  neither pick step is mounted. A hook inside a step-scoped component would lose its held quote on
  every step change. Rejected: pushing the quote up through a callback (a copy that goes stale).
- **`ExpirationStrikePicker` replaces `CallContractPicker`.** The story says there is no contract
  dropdown anywhere in the sheet, so restyling the `<select>` was rejected.
- **`PmccLegSection` is split into a pick part and a fill part,** shared by both forms. Rejected: a
  sell-only fork, which would let the two forms drift.
- **Step reachability and error routing are pure functions.** They are the decisions the criteria
  test, and the tabs need the same logic for their error marks. React Hook Form cannot focus a field
  whose step is not mounted, so the form focuses after the step change.
- **Fees and fill dates fold into one disclosure that opens on error.**
- **No property tests.** These are renderer view models, not core engines. The one invariant worth
  a property (the ladder holds every chain contract exactly once, grouped and sorted) has an example
  test with shuffled input.

Design-system additions (step tabs, expiration buttons, strike ladder, link button) belong in
[the design system page](../architecture/03-design-system.md). All new components use Tailwind
classes and `wb-*` tokens only.

## Contracts touched

No IPC, preload, Zod or database contract was added or changed
([contracts/ipc-handlers.md](../contracts/ipc-handlers.md) and
[contracts/zod-schemas.md](../contracts/zod-schemas.md) are unaffected). `positions:create-pmcc`
and `positions:sell-pmcc-short` receive the same payloads as before.

Renderer-internal shape that changed: `ContractSelection` gained `fillPrice`, and the picker's
select callback no longer carries `null` for "enter manually" (that is a separate callback).

Related: [US-101 open PMCC position](./us-101-open-pmcc-position.md),
[US-115 sell a subsequent PMCC short call](./us-115-sell-subsequent-pmcc-short-call.md),
[US-128](./us-128-one-clock-for-today-and-dte.md).

## Source files

- `src/renderer/src/components/PmccEntryForm.tsx`
- `src/renderer/src/components/PmccStepTabs.tsx` (new)
- `src/renderer/src/components/ExpirationStrikePicker.tsx` (new; replaces the deleted
  `CallContractPicker.tsx`)
- `src/renderer/src/components/PmccLegSection.tsx`
- `src/renderer/src/components/FillDetails.tsx` (new)
- `src/renderer/src/components/LegDatePicker.tsx` (moved out of `PmccLegSection`)
- `src/renderer/src/components/ui/LinkButton.tsx` (new)
- `src/renderer/src/components/ui/date-picker.tsx`
- `src/renderer/src/components/SellPmccShortForm.tsx`
- `src/renderer/src/hooks/usePmccLegChain.ts` (new)
- `src/renderer/src/lib/pmcc-entry-steps.ts` (new)
- `src/renderer/src/lib/pmcc-entry.ts`
- `src/shared/money-text.ts`
- `e2e/pmcc-entry-steps.spec.ts` (new; one case per OPT-34 outcome)
- `e2e/pmcc-entry-steps-helpers.ts` (new). The story's dates are shifted by
  `E2E_TODAY − 2026-12-05`, so day counts and dollar figures stay the story's literals on the
  suite's pinned clock; only the formatted dates differ from the story text.
- `e2e/pmcc-helpers.ts` (step and ladder helpers; `shiftFrom`)
- `e2e/open-pmcc-position.spec.ts`, `e2e/pmcc-sell-short.spec.ts`,
  `e2e/pmcc-sell-short-helpers.ts` (US-101 and US-115 suites run through the new UI; two US-101
  cases are restated, each marked `// [US-129]`)

<!-- /generated -->

<!-- Hand-written notes below this line are preserved across regeneration. -->
