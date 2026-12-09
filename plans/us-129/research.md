# Research: US-129 — Record a PMCC one step at a time

Story: Linear [OPT-34](https://linear.app/optionswheel/issue/OPT-34) (`US-129`), Epic 09. Linear
is the source; there is no story file.

## Sources read

- OPT-34 (description, AC, UI Changes, Technical Notes; no comments).
- `docs/spec/features/us-101-open-pmcc-position.md`, `us-115-sell-subsequent-pmcc-short-call.md`.
- ADR `call-chain-picker-client-side-delta-band.md`, `draft-retention-both-forms-mounted.md`,
  `pmcc-validation-pure-engine-mirrored-by-form-schema.md`.
- Source: `PmccEntryForm.tsx`, `PmccLegSection.tsx`, `CallContractPicker.tsx`,
  `lib/pmcc-entry.ts`, `hooks/useCallChain.ts`, `schemas/pmcc-entry.ts`, `NewPositionSheet.tsx`,
  `SellPmccShortForm.tsx`, `SellPmccShortSheet.tsx`, `PmccCashFlows.tsx`, `shared/money-text.ts`.
- E2E: `e2e/pmcc-helpers.ts`, `e2e/pmcc-sell-short-helpers.ts`, `e2e/pmcc-card-helpers.ts`,
  `e2e/open-pmcc-position.spec.ts`, `e2e/pmcc-sell-short.spec.ts`.

**Design.** The story points at Option D on the `US-101 PMCC Entry - Simpler Drafts` page of the
wheelbase design artifact (`claude.ai/artifact/MYyqJjoFyLukMgmB4tMAdZ`). It could not be read
from this session (the artifact API answers "not found", the public frame answers 403). There is
no `mockups/us-129-*.mdx`. This plan builds from the story's **UI Changes** section, which names
every control, its copy and its ARIA state. Check the plan against Option D before Green on the
UI areas.

## Story facts checked

Every AC figure checks out against the Background chain and today 2026-12-05:

| Fact                                   | Check                                                                                                                        |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `Sep 17 '27 · 286 DTE`                 | 2026-12-05 → 2027-09-17 = 286 calendar days                                                                                  |
| `Jan 15 '27 · 41 DTE`                  | 2026-12-05 → 2027-01-15 = 41 days, inside 20–45                                                                              |
| LEAPS ladder under Sep 17 '27          | Δ 0.83, 0.78, 0.72 in 0.70–0.85; 0.65 out                                                                                    |
| Short ladder under Jan 15 '27          | Δ 0.34, 0.27 in 0.25–0.35; 0.42 and 0.20 out → $110.00, $112.50                                                              |
| LEAPS step's default expiration        | Jun 18 '27 (195 DTE, Δ 0.80 in band) is the first with an in-band contract, so the AC's "selects Sep 17 '27" is a real click |
| Strike bounds at XYZ $104.20           | LEAPS strikes ≤ 104.20 (85–100), short strikes ≥ 104.20 (107.50–115): every row in the table survives `strikeBounds`         |
| Cash flows at 21.30 / 2.40             | 2,130.00 − 240.00 = **1,890.00**                                                                                             |
| Corrected fill 21.45                   | 2,145.00 − 240.00 = **1,905.00**                                                                                             |
| Short fees 0.65                        | 1,890.00 + 0.65 = **1,890.65**                                                                                               |
| Re-pick $85.00                         | fill becomes its mid **24.80**                                                                                               |
| Hand-entered short expiring 2027-09-17 | equal to the LEAPS expiration → rule 10 `Short call must expire before the LEAPS call.` on `short.expiration`                |

## Architecture Decisions

### ADR: A pick fills in the mid (supersedes part of call-chain-picker-client-side-delta-band)

- **Decision:** Picking a contract writes `${leg}.contractId`, `strike`, `expiration` **and
  `fillPrice`** (the quote's mid at 2 dp, `decimal.js` `ROUND_HALF_UP`, `shouldDirty`). A re-pick
  overwrites the fill, even one the trader typed. A refetch never writes anything. This applies
  to both the entry form and the Sell Short Call sheet.
- **Why:** The story requires it ("One tap fills three fields"; the Sell Short Call AC sets the fill
  to 2.40). The fill is still confirmed on its own step, beside the mid and Δ. A typed fill belongs
  to the contract it was typed for, so a new contract gets its own mid.
- **Alternatives considered:** Keep a typed fill across a re-pick, because the trader may already
  have typed the real fill. Rejected: the typed fill was for a different contract, and the Fills
  step shows the new mid beside the input for checking.

### ADR: Steps are render state inside the one form

- **Decision:** `PmccEntryForm` keeps its single `useForm` and adds
  `const [step, setStep] = useState<PmccStep>('leaps')`. The step decides only what renders.
  Fields on other steps unmount, but React Hook Form keeps their values
  (`shouldUnregister: false`, the default), and the zod resolver validates the whole value object.
  The sheet's hide-don't-unmount rule (ADR `draft-retention-both-forms-mounted`) is unchanged: the
  whole form stays mounted under `hidden`, so its step survives a Standard round trip.
- **Why:** The story's technical notes ask for this. It is the smallest change: no new form, no
  schema change, and `toCreatePmccPayload` stays as it is.
- **Alternatives considered:**
  - Keep every step mounted and hide the inactive ones with CSS. Rejected: the hidden steps' inputs
    stay in the tab order and the accessibility tree.
  - One `useForm` per step. Rejected: rule 16 and the cross-leg rules need both legs in one
    resolver.

### ADR: Lift each leg's chain into the form (`usePmccLegChain`)

- **Decision:** The chain logic `PmccLegSection` holds today moves into
  `hooks/usePmccLegChain.ts`: the ticker debounce, `useUnderlyingPrice`, `useCallChain` and the
  "hold the last-seen selected quote" rule. The hook returns `{ chain, quote }`. `PmccEntryForm`
  calls it once per leg. The pick step renders the ladder from `chain`, and the Fills step reads
  `quote` for the `mid 21.30 · Δ 0.78` hint. The Sell Short Call sheet's `PmccLegSection` calls
  it once.
- **Why:** The Fills step needs both legs' quotes while neither pick step is mounted. With the hook
  inside a step-scoped component, its held quote would be lost on every step change, and the
  ladder would forget the kept selection after a refetch.
- **Alternatives considered:** Keep the hook in the pick part and push the quote up through a
  callback. Rejected: that copies state into a parent, and the copy goes stale whenever the pick
  part is unmounted.

### ADR: `ExpirationStrikePicker` replaces `CallContractPicker`

- **Decision:** Add a new presentational `ExpirationStrikePicker` with these parts:
  - a row of expiration buttons (`Sep 17 '27` over `286 DTE`, `aria-pressed`);
  - a strike ladder of real `<button>` rows (`aria-pressed`, `aria-label` with the expiration,
    strike, Δ and mid), with the columns Strike, Δ, Bid × Ask and Mid;
  - the chain notice (`role="status"`) and the manual-entry link.

  Its rows come from a new pure helper, `groupChainByExpiration` in `lib/pmcc-entry.ts`. Its
  default expiration comes from another, `defaultExpiration`. `CallContractPicker.tsx`, its test
  and `formatContractOption` are deleted, because this change orphans them.

- **Why:** This is what the story asks for. `filterCallChain`, the presets, `withinLeapsBounds`
  and `deriveChainNotice` are reused unchanged, so the delta band and the notices keep their
  ADR-recorded behaviour.
- **Alternatives considered:** Restyle the `<select>`. Rejected: the story's AC says "there is no
  contract dropdown anywhere in the sheet".

### ADR: Split `PmccLegSection` into a pick part and a fill part

- **Decision:** `PmccLegSection.tsx` exports three components:
  - `PmccLegPick`: the header chip, title, band caption, and either the picker or the manual
    Strike and Expiration inputs;
  - `PmccLegFill`: one fill row (side, contract, hint, fill input). With `inlineDetails`, it also
    renders the fees and fill date inline;
  - `PmccLegSection`: the Sell Short Call composition, which calls `usePmccLegChain` and renders
    the pick part, then the fill part with inline details, then `children`. It stays on one
    screen.

  The entry form renders `PmccLegPick` on steps 1 and 2, and two `PmccLegFill` rows plus
  `FillDetails` on step 3.

- **Why:** The story names this split. The sell sheet keeps its single screen and its fee and
  fill-date fields.
- **Alternatives considered:** Fork a sell-only section. Rejected: the two forms would drift, and
  US-115 deliberately shares this section.

### ADR: Step reachability and error routing are pure functions

- **Decision:** `lib/pmcc-entry-steps.ts` holds:
  - `PMCC_STEPS`;
  - `STEP_FIELDS`, which maps each step to the form paths it owns;
  - `legIsSet(leg)`: strike and expiration both decided;
  - `reachableSteps(values)`;
  - `stepWithError(errorPaths)`: the first step whose paths carry an error;
  - `fillDetailsSummary(...)`.

  The form uses them on `Next`, on a failed client submit (`handleSubmit`'s `onInvalid`) and after
  `applyIpcFieldErrors` on a server rejection. Once the step has changed, it calls
  `setFocus(firstErrorPath)`.

- **Why:** These are the decisions the AC tests, and pure functions can be tested without
  rendering. React Hook Form's own `shouldFocusError` cannot focus a field whose step is not
  mounted, so the form focuses after the step change instead.
- **Alternatives considered:** Inline the logic in the component. Rejected: it would be harder to
  test, and the step tabs would need the same logic again for their error marks.

### ADR: Fees and fill dates fold into `FillDetails`

- **Decision:** `components/FillDetails.tsx` is owned by the entry form. Collapsed, it shows the
  summary line `Filled today · $0.00 fees` and an `Edit` button. Expanded, it shows LEAPS fill
  date, Short fill date, LEAPS fees, Short fees and a `Done` button. It **opens by itself** while
  any of its four fields carries an error.
  - The summary's date part comes from `date-fns` `MMM d`. It reads `today` when both fill dates
    are today, one date when the two match, and `Dec 4 / Dec 5` (LEAPS / short) otherwise.
  - The fee total is `decimal.js` `long.fees + short.fees`, formatted with `fmtMoneyGrouped` from
    `src/shared/money-text.ts`.
  - The field ids stay `#long-fees`, `#short-fees`, `#long-fill-date` and `#short-fill-date`.
- **Why:** The story asks for this. Opening on error is needed because otherwise a rejected fee
  would be invisible (US-101's rejection outline has a `Fees −1` row and two fill-date rows).
- **Alternatives considered:** Leave it closed and rely on the tab's error mark. Rejected: the
  message would sit inside a closed disclosure.

## Assumptions (taken as defaults, pending John)

The story is silent on these. Each one below is the default the plan uses. None of them blocks
Phase 1.

1. **The `2 · Short call` tab is disabled until the LEAPS is set**, the same way `3 · Fills` waits
   for both legs. The general rule: a step is reachable when every earlier pick step's leg is set.
2. **An unset step tab shows only its name** (`1 · LEAPS`). The AC's first scenario reads the tabs
   as exactly the three names. Once a leg is set, its tab shows the name plus the pick
   (`Sep 17 '27 $90`). A hand-entered leg shows its pick the same way.
3. **The pick label's strike drops `.00`:** `$90`, but `$107.50`. A new `fmtStrikeShort` in
   `src/shared/money-text.ts` does this, following CLAUDE.md's rule that money is formatted there.
4. **`Not listed? Enter strike and expiration` keeps the leg's values and clears only
   `contractId`**, as `Enter manually` does today. **`Pick from the chain` clears the leg's
   strike, expiration and fill**, so the ladder never shows "no row selected" while a hand-entered
   contract is still recorded. The leg is unset until a row is picked.
5. **A ticker change returns the sheet to `1 · LEAPS`.** It already clears both legs'
   ticker-bound fields, which leaves steps 2 and 3 unreachable.
6. **The manual/ladder mode is per leg and owned by the form** (`useState<Record<PmccLeg,
boolean>>`), so it survives a step change. The sell sheet owns its one leg's mode.
7. **Both legs' chains keep polling while the PMCC form is active**, whatever the step, as both do
   today. The Fills step's hints need both quotes.
8. **`today` stays `localToday()` in `PmccEntryForm`.** CLAUDE.md's new International Ready rule
   wants New York's day (`newYorkToday`), which `SellPmccShortSheet` already uses. Changing the
   entry form's clock is outside this story ("changing what is recorded, the validation rules" is
   out of scope). This should be a follow-up. New code takes `today` as a prop and never reads the
   clock.

## Open Questions

- **US-122 conflict.** OPT-28's "Replacing a promoted contract drops its promoted mark" expects an
  empty fill after a re-pick. This story fills in the mid. The story says to reconcile them when
  US-122 is refined; nothing to do here.
- **Option D drift.** If the design differs from the story's UI Changes (column order, chip copy),
  the story wins, as Linear is the source of record. Note any difference in the phase results.

## Testing approach

- **Pure helpers.** Example tests in `lib/pmcc-entry.test.ts` and `lib/pmcc-entry-steps.test.ts`,
  with literal inputs and a pinned `today`. No property tests: these are renderer view models, not
  `src/main/core` engines. The one invariant worth a property, "the ladder holds every chain
  contract exactly once, grouped by expiration and sorted by strike", gets an example test with
  shuffled input instead.
- **Components.** Testing Library, queried by role and label, with `window.api` mocked at the
  boundary as the current `PmccEntryForm.test.tsx` does.
- **E2E.**
  - A new `e2e/pmcc-entry-steps.spec.ts` has one `it` per `Then` in OPT-34. Its chain fixture is
    the AC table, shifted from 2026-12-05 to the run day with the `shift()` pattern from
    `pmcc-sell-short-helpers.ts`. XYZ is quoted at $104.20 through `WHEELBASE_MOCK_STOCK_QUOTES`.
  - `e2e/open-pmcc-position.spec.ts` (US-101, 40 cases) and `e2e/pmcc-sell-short.spec.ts` (US-115)
    are ported through their helpers.
  - Two US-101 cases are deliberately **restated**, not just ported, because US-129 changes their
    behaviour:
    - "the actual fill price remains a separate required input": a pick now fills the mid, so the
      test clears the fills first.
    - "Select the two contracts independently": the quote strip is gone, so the test reads the
      ladder row and the step tab instead.
