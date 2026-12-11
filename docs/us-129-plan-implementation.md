# US-129 — Record a PMCC one step at a time: LEAPS, short call, then fills

**Story:** Linear [OPT-34](https://linear.app/optionswheel/issue/OPT-34) · Epic 09 — PMCC
**Plan:** `plans/us-129/plan.md` · **Tasks:** `plans/us-129/tasks.md`

## What shipped

The PMCC branch of **New position** used to be one long form: a `<select>` per leg listing
every in-band contract as a line of text, a quote strip under it, then the fill, fees and fill
date for each leg. It is now three steps inside the same form:

| Step             | Shows                                                                                                | Footer                                 |
| ---------------- | ---------------------------------------------------------------------------------------------------- | -------------------------------------- |
| `1 · LEAPS`      | `BUY TO OPEN · LEAPS call`, the band caption, expiration buttons, a strike ladder, "Not listed?"     | Cancel · Next                          |
| `2 · Short call` | `SELL TO OPEN · Short call`, the same picker over the short band                                     | Back · Next                            |
| `3 · Fills`      | a BUY and a SELL row (contract, mid · Δ, the fill), one "Filled today · $0.00 fees" line, cash flows | Initial net debit · Back · Record PMCC |

- **Expirations are buttons, strikes are a ladder.** Each expiration button reads
  `Sep 17 '27 · 286 DTE`; the ladder under it lists that expiration's in-band strikes with Δ,
  bid × ask and mid. There is no dropdown anywhere in the sheet.
- **A pick fills the leg and moves on.** Picking a row writes the strike, the expiration and
  the mid (2 dp, half up) as the fill, then moves to the next step. The tab reads the pick
  (`Sep 17 '27 $90`).
- **The fill is still the trader's.** Fills shows the mid as the starting fill; the trader
  confirms or corrects it. Fees and fill dates fold into one line with **Edit**, and open by
  themselves when one of them has an error.
- **Tabs jump without losing picks.** All values live in one React Hook Form instance
  (`shouldUnregister` stays `false`), so a step's fields unmount but keep their values.
  `2 · Short call` is reachable once the LEAPS is set; `3 · Fills` once both are.
- **Errors go to their step.** Record PMCC validates the whole entry; the first step holding an
  error becomes current, its tab is marked, and the field is focused. An IPC rejection is
  routed the same way. A strike or expiration rule broken after a ladder pick has no input to
  sit beside, so it shows above the ladder as an alert that takes focus. A changed contract
  re-checks the other leg's pick fields that hold an error; a ticker change clears every error.
- **"Not listed? Enter strike and expiration"** swaps the ladder for Strike and Expiration
  inputs and keeps what was picked; "Pick from the chain" clears the leg and brings the ladder
  back.
- **The Sell Short Call sheet (US-115) uses the same picker** on its single screen, inside the
  LEAPS bounds; a pick there also fills the price with the mid.

What is recorded, the validation rules and their messages are unchanged (US-101 owns them).

## Architecture

```mermaid
flowchart TD
  subgraph form["PmccEntryForm (one useForm, step = useState)"]
    TABS["PmccStepTabs<br/>reachableSteps · pickLabel · stepErrorFlags"]
    PICK["PmccLegPick leg=long|short"]
    FILLS["Fills: PmccLegFill ×2 · FillDetails · PmccCashFlows"]
  end
  subgraph pick["Pick step"]
    ESP["ExpirationStrikePicker<br/>groupChainByExpiration · ladderCells"]
    MANUAL["Strike + LegDatePicker<br/>(manual, per leg)"]
  end
  LONG["usePmccLegChain(LEAPS_PRESET)"] --> PICK
  SHORT["usePmccLegChain(SHORT_PRESET)"] --> PICK
  LONG --> FILLS
  SHORT --> FILLS
  PICK --> ESP
  PICK --> MANUAL
  ESP -- "toContractSelection: strike, expiration, mid → fill" --> form
  form -- "Next: trigger(STEP_FIELDS[step])" --> TABS
  form -- "handleSubmit(onSubmit, onInvalid)" --> ROUTE["stepWithError → setStep + setFocus"]
  form -- "IPC errors → errorTarget" --> ROUTE
  SELL["Sell Short Call: PmccLegSection leg=short"] --> PICK
  SELL --> FILL1["PmccLegFill inlineDetails"]
```

## Key files

| File                                                     | Role                                                                                                                 |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `src/renderer/src/components/PmccEntryForm.tsx`          | The three steps, Next / Back, error routing and focus, ticker change returns to `1 · LEAPS`                          |
| `src/renderer/src/components/PmccStepTabs.tsx`           | The step tabs: current, reachable, pick, error mark                                                                  |
| `src/renderer/src/components/ExpirationStrikePicker.tsx` | Expiration buttons, the strike ladder, the chain notice, the "Not listed?" link                                      |
| `src/renderer/src/components/PmccLegSection.tsx`         | `PmccLegPick` (picker or manual inputs), `PmccLegFill` (one fill row), `PmccLegSection` (the sell sheet's short leg) |
| `src/renderer/src/components/FillDetails.tsx`            | Fees and fill dates folded into one line                                                                             |
| `src/renderer/src/components/LegDatePicker.tsx`          | A leg's date field (moved out of `PmccLegSection`), passes its ref so `setFocus` reaches it                          |
| `src/renderer/src/components/ui/LinkButton.tsx`          | The teal text-link button                                                                                            |
| `src/renderer/src/components/ui/date-picker.tsx`         | Takes a `ref` for its trigger button                                                                                 |
| `src/renderer/src/hooks/usePmccLegChain.ts`              | One leg's chain request, debounced ticker and held quote, lifted out of the old picker                               |
| `src/renderer/src/lib/pmcc-entry-steps.ts`               | Pure step logic: `STEP_FIELDS`, `reachableSteps`, `stepWithError`, `pickLabel`, `fillDetailsSummary`                 |
| `src/renderer/src/lib/pmcc-entry.ts`                     | Ladder view model: `groupChainByExpiration`, `defaultExpiration`, `toContractSelection`, `ladderCells`, chip labels  |
| `src/shared/money-text.ts`                               | `fmtStrikeShort` — `$90`, `$107.50`                                                                                  |
| `CallContractPicker.tsx` (deleted)                       | The `<select>` picker and its `formatContractOption`                                                                 |

## Decisions (research.md defaults)

| #   | Decision                                                          | Where it lives                                                    |
| --- | ----------------------------------------------------------------- | ----------------------------------------------------------------- |
| 1   | `2 · Short call` is reachable only once the LEAPS is set          | `reachableSteps` in `lib/pmcc-entry-steps.ts`                     |
| 2   | A tab whose leg is unset shows only its name                      | `pickLabel` returns `null`; `PmccStepTabs` renders no pick        |
| 3   | Whole-dollar strikes read `$90`, others `$107.50`                 | `fmtStrikeShort` in `src/shared/money-text.ts`                    |
| 4   | "Not listed?" keeps the values; "Pick from the chain" clears them | `enterManually` / `pickFromChain` in `PmccLegPick`                |
| 5   | A ticker change returns to `1 · LEAPS` with both legs unset       | `restartLegs` in `PmccEntryForm` (ticker `onChange`, `setShared`) |
| 6   | Manual mode is per leg and owned by the form                      | `manual` state in `PmccEntryForm`; the sell section owns its own  |
| 7   | Both legs' chains keep polling whatever the step                  | the two `usePmccLegChain` calls in `PmccEntryForm`                |
| 8   | `today` stays `localToday()`                                      | `PmccEntryForm`'s default prop; new code takes `today` as a prop  |

## Tests

- Unit: `pmcc-entry-steps.test.ts`, `pmcc-entry.test.ts`, `money-text.test.ts`,
  `usePmccLegChain.test.tsx`, `ExpirationStrikePicker.test.tsx`, `PmccStepTabs.test.tsx`,
  `FillDetails.test.tsx`, `PmccLegSection.test.tsx`, `PmccEntryForm.test.tsx` (restructured by
  scenario over the OPT-34 chain), `date-picker.test.tsx`.
- E2E: `e2e/pmcc-entry-steps.spec.ts` — one case per OPT-34 outcome, on the § 6 chain shifted to
  the run day. `e2e/open-pmcc-position.spec.ts` (US-101) and `e2e/pmcc-sell-short.spec.ts`
  (US-115) run through the new UI via the step and ladder helpers in `e2e/pmcc-helpers.ts`.
