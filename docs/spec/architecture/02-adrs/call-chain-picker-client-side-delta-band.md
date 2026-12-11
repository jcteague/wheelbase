# ADR: Call-chain picker: chain IPC, client-side delta band, one-shot underlying snapshot

<!-- generated:from us-101,us-129 -->

> **Amended by [US-129](../../features/us-129-pmcc-entry-steps.md) (2026-12-11).** The chain IPC, the client-side delta band (`filterCallChain`, `LEAPS_PRESET`, `SHORT_PRESET`), the chain notices and the one-shot underlying snapshot all stand. Two things changed: the contract `<select>` (`CallContractPicker`) is deleted and `ExpirationStrikePicker` takes its place, and a pick now also writes the leg's fill. See [Amendment: US-129](#amendment-us-129-2026-12-11) below; the Decision text is corrected to match.

## Decision

**The `useCallChain` hook.** Each PMCC leg reads its chain through `useCallChain({ ticker, preset, underlyingPrice })`, which `usePmccLegChain` calls once per leg (US-129). The hook wraps a TanStack query on the existing `market-data:option-chain` IPC with `type: 'call'`, the preset's expiration window (`chainWindow`) and strike bounds (`strikeBounds`). It uses a 30 s `staleTime` and a 60 s `refetchInterval`, is enabled only for a valid ticker, and filters through `select: filterCallChain`. The presets are `LEAPS_PRESET` (180+ DTE, Δ 0.70–0.85, strikes below spot) and `SHORT_PRESET` (20–45 DTE, Δ 0.25–0.35, strikes above spot).

As shipped:

- **No `limit` on the request.** The adapter follows every page, because a 180+ DTE call window on a liquid name runs well past one 250-contract page. This supersedes research's single-page `limit: 250` plan and its truncation risk.
- **Delta band applied client-side.** Alpaca's chain filter has no delta parameter.
- **Greek-less contracts are kept** and shown as `Δ —`. `filterCallChain` returns them after the in-band contracts; the ladder then lists each expiration's strikes in ascending order, so a Greek-less row sits at its strike.
- **Adjusted contracts are dropped:** any quote whose OCC root is not the ticker never reaches the picker.
- **The selection survives refetches.** `filterCallChain` keeps the selected contract even when a refetch moves it out of the band. `usePmccLegChain` holds the last-seen selected quote, so the pressed ladder row, the fill row's `mid · Δ` hint and the stale notice survive a refetch that omits it. A quote the LEAPS bounds now exclude is not held.
- **`placeholderData` keeps the previous page for the same ticker** during a refetch. A different ticker does not inherit it.
- **Idle when there is no ticker.** A disabled chain query reports `idle`, so "Loading…" never shows before a ticker is typed.

Notices come from the pure `deriveChainNotice` in priority order `loading` → `unavailable` → `empty` → `stale`. A notice is `stale` when the selected quote is older than `STALE_QUOTE_MS` (5 min). The copy comes from `chainNoticeMessage`, the same derive/message split as `derivePromoteBanner`. A selection writes `contractId`, `strike`, `expiration` and `fillPrice` (the mid; see the amendment below). Fees and fill date are never written by a selection, and a refetch writes nothing. `Not listed? Enter strike and expiration` clears only `contractId` and shows the Strike and Expiration inputs; `Pick from the chain` clears the leg's strike, expiration and fill and brings the ladder back.

**The underlying price comes from `useUnderlyingPrice(ticker)`, not `useStockQuotes([ticker])`.** It is a one-shot `getStockQuotes` snapshot on its own query key, and it never touches the stock-quote subscription.

## Amendment: US-129 (2026-12-11)

**Expiration buttons and a strike ladder replace the contract dropdown.** `CallContractPicker` and `formatContractOption` are deleted. `ExpirationStrikePicker` renders the chain's expirations as buttons (`Sep 17 '27` over `286 DTE`) and the chosen expiration's contracts as a ladder of button rows with the columns Strike, Δ, Bid × Ask and Mid. Its view model is pure and lives beside the band in `src/renderer/src/lib/pmcc-entry.ts`: `groupChainByExpiration`, `defaultExpiration`, `toContractSelection`, `expirationChipLabel`, `ladderCells` and `ladderRowLabel`. The ladder lists what `filterCallChain` returns and nothing else: the in-band contracts, the kept selection, and contracts without Greeks. A strike outside the band is not listed. The picker opens on the picked contract's expiration, otherwise on the first expiration that holds a contract with Greeks, otherwise on the first. Tapping another expiration is local state and does not change the pick.

**A pick fills in the mid.** `toContractSelection` returns the quote's mid at 2 dp, rounded half up (`decimal.js` `ROUND_HALF_UP`), and `PmccLegPick` writes it to `${leg}.fillPrice` together with the contract, strike and expiration. A re-pick overwrites the fill, even one the trader typed. This holds for the entry form and for the Sell Short Call sheet.

- **Why:** The story requires one tap to fill all three fields, and the fill is still confirmed beside the mid and Δ before saving. A typed fill belongs to the contract it was typed for, so a new contract gets its own mid.
- **Alternatives considered:** Restyle the `<select>`; rejected because the story's acceptance criteria say the sheet has no contract dropdown. Keep a typed fill across a re-pick; rejected because that fill was for a different contract.
- **Open:** US-122 (OPT-28) expects an empty fill after a re-pick. The two are to be reconciled when US-122 is refined.

## Context / Why

- The `MarketDataProvider` abstraction already sits behind `market-data:option-chain`, so no new IPC or adapter method is needed.
- The 5-minute stale threshold matches the detail page's `SNAPSHOT_STALE_THRESHOLD_MS`.
- **Why not `useStockQuotes`, the single-subscription hazard:** `useStockQuotes` owns the main process's **single** stock-quote stream subscription. It calls `setStockQuoteTickers` on mount and `[]` on unmount. Mounting it inside the sheet replaced the positions list's live feed with the sheet's one ticker, then cleared the feed entirely when the sheet closed. The plan's assumption that "the query is shared" did not hold. Separately, a live price in the chain's query key would drop the selected contract on every tick, so the delta band is anchored on a one-shot price.
- An interim version polled on a 30 s stale / 60 s refetch. It was reduced to a one-shot snapshot because the band only needs a rough anchor.

## Alternatives considered

- **Reuse `services/candidate-chains.ts`.** Rejected: it is watchlist-shaped and put-only.
- **Single-contract re-quotes via `usePromotedQuote`.** Rejected here as the wrong shape for browsing; it is the right tool for US-122's promote.
- **`useStockQuotes([ticker])` for the underlying.** Rejected for the subscription hazard above.

## Consequences

- `useStockQuotes` is single-subscriber by design. A second concurrent live consumer would need a reference-counted subscription in the main process; this is tracked as tech debt. This ADR narrows [underlying-via-stockquotes](./underlying-via-stockquotes.md), which still holds for the list and cockpit.
- The picker stays usable with no market data. Every notice leaves manual entry open, so the app remains a journal without a live feed.

## Sources

- [extract: us-101](../../.extracts/us-101.md)
- [feature: us-101-open-pmcc-position](../../features/us-101-open-pmcc-position.md)
- [extract: us-129](../../.extracts/us-129.md)
- [feature: us-129-pmcc-entry-steps](../../features/us-129-pmcc-entry-steps.md)
<!-- /generated -->
