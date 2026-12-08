# Architecture Decision Records

Each ADR captures one architectural choice that emerged from a plan/story. Decisions are grouped below by theme; many ADRs are referenced by multiple feature pages.

<!-- generated:from us-2,us-4,us-5,us-6,us-7,us-8,us-8-pct-fix,us-9,us-12,us-12-refactor,us-31,us-32,us-33,us-34,us-35,us-37,us-44,us-50,us-51,us-53-54-55,us-57-58,us-97,us-98,us-99,us-101,us-121,us-103,us-106,us-107,us-18,missing-ac,us-120,us-118,us-123 -->

## Engine & architecture

- [ivr-collector-per-ticker-failure-isolation](./ivr-collector-per-ticker-failure-isolation.md) — Each ticker's fetch-and-persist is wrapped in `try/catch` (pacing stays outside it), because the scraper _throws_ on a non-JSON body and a rejected handler aborts the run — so one bad ticker used to lose every ticker after it. Logged under `err`, the only key pino serializes an Error for.
- [pure-core-engines](./pure-core-engines.md) — Lifecycle and cost-basis engines are pure functions with no DB/broker imports.
- [named-lifecycle-functions](./named-lifecycle-functions.md) — One named pure function per wheel-phase transition; same shape for cost basis.
- [single-step-phase-transitions](./single-step-phase-transitions.md) — No synthetic `*_PENDING` / `*_EXPIRED` intermediate phases.
- [standalone-service-per-operation](./standalone-service-per-operation.md) — One service file per mutation operation under `src/main/services/`.
- [save-verified-alpaca-service](./save-verified-alpaca-service.md) — Test-then-save orchestration for Alpaca credentials lives in its own service, not in the IPC handler.
- [decimal-money-math](./decimal-money-math.md) — `decimal.js` with `ROUND_HALF_UP` at 4 dp; stored as TEXT.
- [runtime-broker-provider-refresh](./runtime-broker-provider-refresh.md) — Broker settings changes recreate broker state at runtime without an app restart; amended by US-99 so the same change also restarts the stock-quote stream (shared Alpaca credentials).
- [occ-symbol-pure-leaf](./occ-symbol-pure-leaf.md) — Build (and, since US-99, parse) OCC symbols in the pure `src/shared/option-symbol.ts` leaf; no `contract_id` column.
- [pnl-math-in-costbasis](./pnl-math-in-costbasis.md) — `computeUnrealizedPnl` lives in `costbasis.ts`; 4 dp decimal strings; pnlPercent on 0–100 scale.
- [spread-no-bid-renderer-predicates](./spread-no-bid-renderer-predicates.md) — `isWideSpread` and `hasNoBid` as pure renderer predicates.
- [verdict-pure-compute](./verdict-pure-compute.md) — Verdict routing as a pure function in `src/renderer/src/lib/verdict.ts`.
- [verdict-precedence-chain](./verdict-precedence-chain.md) — Six-rule first-match-wins precedence chain.
- [dte-aware-delta-severity](./dte-aware-delta-severity.md) — Delta-severity thresholds drop by 0.05 when DTE ≤ 7; gauge appends `· TIGHT`.
- [pmcc-cockpit-two-lane-registries](./pmcc-cockpit-two-lane-registries.md) — A PMCC's detail hero is two ordered, first-match lane registries (SHORT CALL, LEAPS) in pure `pmcc-cockpit.ts`; every threshold imported from its owner, `isLeapsBroken` the only new predicate; EXPIRING ≤ 5; an expired short read from the stock; hero tint = worse lane (US-118).
- [shared-pure-pmcc-opening-debit](./shared-pure-pmcc-opening-debit.md) — One pure `calculatePmccOpeningDebit` in `costbasis.ts` feeds the service, list, detail and form preview; list/detail recompute the debit from the legs, never from the rounded basis (US-101).
- [pmcc-validation-pure-engine-mirrored-by-form-schema](./pmcc-validation-pure-engine-mirrored-by-form-schema.md) — `openPmcc` owns the entry rules with dotted `PmccField` paths and a typed `__pair__` slot; the renderer schema mirrors them in the same order; four rules are boundary-only; `handleIpcCall` joins Zod paths with `.` (US-101).
- [pure-pmcc-ledger-engine](./pure-pmcc-ledger-engine.md) — One pure `calculatePmccLedger` folds signed per-share contributions (positive = cash out) in dollars and divides once; it never sees legs, roles or strike deltas (US-103).
- [pmcc-contributions-by-role-and-action](./pmcc-contributions-by-role-and-action.md) — Side comes from the leg role via an exhaustive `PMCC_LEG_SIDE` record, sign from the action; each roll chain is one contribution netted by action (US-103); the `LEAPS_CLOSE` sale is a settlement leg with no contribution, keyed out by `PmccBasisLegRole` (US-120).
- [shared-roll-chain-helper](./shared-roll-chain-helper.md) — `groupRollChains` in `services/roll-chains.ts` nets `SELL − BUY` for both wheel and PMCC (replacing the assignment service's private copy); `leg-rows.ts` is the one legs reader, replacing `readPmccOpeningLegs` (US-103).
- [pmcc-effective-share-cost-anchors-on-newest-long-buy](./pmcc-effective-share-cost-anchors-on-newest-long-buy.md) — `Effective share cost` uses the strike of the newest long-side BUY leg (`LEAPS_OPEN` or a LEAPS roll's `ROLL_TO`); no strike-delta term in the basis (US-103).

## Persistence & data model

- [append-only-cost-basis-snapshots](./append-only-cost-basis-snapshots.md) — Snapshots are inserted, never mutated; CC close/expire don't write one.
- [rolls-as-linked-leg-pairs](./rolls-as-linked-leg-pairs.md) — Rolls record ROLL_FROM + ROLL_TO legs sharing a `roll_chain_id`; original leg never mutated.
- [event-marker-legs](./event-marker-legs.md) — EXPIRE and ASSIGN legs are audit markers; `fill_price = NULL`, `activeLeg = null` for HOLDING_SHARES.
- [instrument-type-rename](./instrument-type-rename.md) — `OptionType` → `InstrumentType` adding `STOCK`; migration 003.
- [active-leg-resolution](./active-leg-resolution.md) — Phase-aware `activeLegSubquery()` shared by list and detail queries.
- [profit-target-nullable-column](./profit-target-nullable-column.md) — Nullable `profit_target_percent` column + hard-coded default constant.
- [active-leg-metadata-via-positions-list](./active-leg-metadata-via-positions-list.md) — `PositionListItem` extended with active-leg metadata via the existing subquery.
- [shared-massive-app-configuration](./shared-massive-app-configuration.md) — **Superseded by alpaca-sole-market-data-vendor (US-99).** Massive credentials stayed in shared app configuration; settings stored Alpaca only.
- [fill-migration-gap-with-007](./fill-migration-gap-with-007.md) — Use migration `007_create_ivr_snapshot.sql` to fill the open numbering gap between `006` and `008`.
- [ivr-same-day-overwrite-delete-then-insert](./ivr-same-day-overwrite-delete-then-insert.md) — **Superseded by ivr-collector-idempotent-over-missing-sessions (US-121).** Same-session IVR refreshes deleted the prior row in the session window, then inserted the fresh snapshot.
- [active-ivr-targets-from-positions](./active-ivr-targets-from-positions.md) — **Superseded by union-ivr-targets-positions-and-watchlist (US-97).** IVR collection targets come from distinct active `positions.ticker` values, not renderer list projections.
- [union-ivr-targets-positions-and-watchlist](./union-ivr-targets-positions-and-watchlist.md) — IVR collection targets are the `UNION` of open-position tickers and every watchlist row, superseding the positions-only rule; the existing uppercase/`Set`/sort pipeline is what makes a held-and-watchlisted ticker fetch exactly once.
- [pmcc-phase-and-leg-role-names](./pmcc-phase-and-leg-role-names.md) — `PMCC_OPEN` phase plus `LEAPS_OPEN` / `SHORT_CALL_OPEN` roles on the shared enums; later PMCC phases and roles reserved by name, not added (US-101); `PMCC_CLOSED` added as the one terminal PMCC phase and `LEAPS_CLOSE` first written (US-120).
- [per-leg-fees-on-legs-table](./per-leg-fees-on-legs-table.md) — Migration 017 adds `legs.fees` (4-dp TEXT, default `'0.0000'`); fees attach to their own leg, never to the snapshot or the fill price (US-101).
- [pmcc-opening-snapshot-ledger-convention](./pmcc-opening-snapshot-ledger-convention.md) — One `PMCC_OPEN` snapshot in US-103's convention (basis per share includes fees; premium = short credit after fees); displayed debit is recomputed from legs (US-101).
- [pmcc-list-item-discriminated-union](./pmcc-list-item-discriminated-union.md) — `WheelListItem | PmccListItem` on `strategyType`; typed-null wheel fields let the calendar, polling and row display skip PMCC; wheel-only jobs untouched (US-101).
- [pmcc-snapshot-single-writer-in-caller-transaction](./pmcc-snapshot-single-writer-in-caller-transaction.md) — `appendPmccSnapshot` is the only PMCC snapshot writer; it re-reads legs and inserts one row inside the caller's `db.transaction`, owning none of its own; `createPmccPosition` now uses it (US-103); a terminal trigger (`PMCC_LEAPS_CLOSED`) requires and records `final_pnl`, typed per trigger (US-120).
- [pmcc-ledger-recomputed-from-legs](./pmcc-ledger-recomputed-from-legs.md) — Detail `pmccLedger` and list `basisPerShare` / `basisTotal` are recomputed from legs server-side on every read; snapshots are the audit chain; the renderer formats only (US-103); a closed PMCC still reads from legs because the sale moves no basis (US-120).

## IPC contracts

- [ipc-envelope-contract](./ipc-envelope-contract.md) — All handlers return `{ ok: true, ... } | { ok: false, errors: [...] }`; never throw.
- [deeplink-in-ipc-error-envelope](./deeplink-in-ipc-error-envelope.md) — `deeplink` as a top-level field on broker auth-failed error envelopes (US-47).
- [ipc-channel-naming](./ipc-channel-naming.md) — `{domain}:{verb}-{noun}` channel pattern (`positions:close-csp`, `market-data:stock-quotes`, ...).
- [zod-payload-validation](./zod-payload-validation.md) — Zod schemas in `src/main/schemas.ts` validate every IPC payload at the boundary.
- [error-field-naming-convention](./error-field-naming-convention.md) — `__root__`, `__phase__`, or literal field name; canonical `code` vocabulary.
- [renderer-snake-case-adapter](./renderer-snake-case-adapter.md) — Renderer uses snake_case; adapters translate to/from IPC camelCase.
- [dedicated-ivr-ipc-surface](./dedicated-ivr-ipc-surface.md) — Manual IVR collection lives on a dedicated `ivr:*` IPC namespace instead of `settings:*`.

## Renderer & UI

- [sheet-component-pattern](./sheet-component-pattern.md) — Right-side portal sheets with form→success states for every mutation.
- [tanstack-query-mutation-hooks](./tanstack-query-mutation-hooks.md) — `useMutation` + invalidate `positionQueryKeys.all` on success.
- [react-hook-form-zod](./react-hook-form-zod.md) — All renderer forms use RHF + `zodResolver(schema)`; no hand-managed form state.
- [vendor-scoped-query-keys](./vendor-scoped-query-keys.md) — Broker and market queries use distinct prefixes so settings invalidation stays vendor-scoped.
- [client-side-pnl-preview](./client-side-pnl-preview.md) — Form previews compute locally with `decimal.js`; no IPC round-trip.
- [pct-of-max-formula](./pct-of-max-formula.md) — `(openPremium − closePrice) / openPremium × 100` ("% of max captured") for CC close.
- [action-buttons-phase-gated](./action-buttons-phase-gated.md) — UI hides mutation buttons when phase (and DTE) don't permit the action; a PMCC's come from `pmccActionsFor` (US-118).
- [pmcc-header-action-map](./pmcc-header-action-map.md) — `pmccActionsFor({ phase, short })` filters one global action order by the short's state (`NONE` / `OPEN` / `EXPIRED`); `[]` outside `PMCC_OPEN`; buttons bound by a partial handler map that keeps every testid (US-118).
- [soft-client-side-warnings](./soft-client-side-warnings.md) — Future-date / zero-premium / cost-basis-guardrail warnings are non-blocking; backend doesn't reject.
- [wouter-hash-routing-query-prefill](./wouter-hash-routing-query-prefill.md) — `wouter` with `useHashLocation` for Electron; query string for cross-page pre-fill.
- [positions-list-active-closed-grouping](./positions-list-active-closed-grouping.md) — Active and Closed sections on the list page; opacity for closed.
- [server-side-dte-and-derived-fields](./server-side-dte-and-derived-fields.md) — DTE, sort order, and derived fields computed server-side; `null` for no-active-option.
- [subsume-greeks-into-cockpit](./subsume-greeks-into-cockpit.md) — Original Greeks-panel story superseded by the Position Cockpit.
- [underlying-via-stockquotes](./underlying-via-stockquotes.md) — Underlying price sourced via `useStockQuotes`, not `OptionSnapshot`.
- [shadcn-collapsible-drawers](./shadcn-collapsible-drawers.md) — Cockpit drawers wrap the shadcn `Collapsible` primitive.
- [leg-history-in-cost-basis-drawer](./leg-history-in-cost-basis-drawer.md) — Leg-history table lives inside the cockpit's cost-basis drawer.
- [no-active-leg-cockpit-branch](./no-active-leg-cockpit-branch.md) — No-active-leg branch renders verdict + cost-basis drawer only.
- [cockpit-component-decomposition](./cockpit-component-decomposition.md) — Eight files under `position-cockpit/`; one per cockpit part; the PMCC cockpit adds `PmccCockpit` / `PmccHero` / `PmccLane` / `PmccGuardrails` (US-118).
- [settings-market-data-action-placement](./settings-market-data-action-placement.md) — "Refresh IVR now" extends the Settings page Market Data section with inline feedback instead of a new page/panel.
- [new-route-is-list-with-sheet-open](./new-route-is-list-with-sheet-open.md) — `#/new` renders the positions list with the New position sheet open via one RegExp route; no remount, refetch on close; `NewWheelPage` deleted (US-101).
- [standard-mode-is-new-wheel-form](./standard-mode-is-new-wheel-form.md) — Standard mode is the shipped `NewWheelForm`, with its success card and redirect kept; `onCancel` adds a sheet-mode footer (US-101).
- [draft-retention-both-forms-mounted](./draft-retention-both-forms-mounted.md) — Both entry forms stay mounted (`hidden`); an imperative handle carries ticker and contracts across the toggle; toggle disabled while pending; focus returns to the opener (US-101).
- [position-card-primitives-shared-across-strategies](./position-card-primitives-shared-across-strategies.md) — One `CardShell` / `ActionStrip` / `LegBlock` set in `components/position-card/`, typed on plain props, builds both the wheel card and the minimal PMCC card (replaced by US-108); `WheelCardDisplay` is a `closed | shares | option` union so impossible card states don't type-check; the table cells were deleted, not wrapped (US-18).

## Market data

- [market-data-stream-with-rest-seed](./market-data-stream-with-rest-seed.md) — Stream-first with one-shot REST seed for `prevClose`.
- [market-data-provider-lifecycle](./market-data-provider-lifecycle.md) — Singleton provider, connect-on-demand, disconnect on `before-quit`.
- [market-data-push-events](./market-data-push-events.md) — Two push channels: `market-data:stock-quote` (tick) and `market-data:stream-error`.
- [market-data-tanstack-cache](./market-data-tanstack-cache.md) — Single TanStack Query cache merges REST seeds and stream ticks via `setQueryData`.
- [market-status-pill](./market-status-pill.md) — LIVE/EXT/CLOSED/DELAYED pill polled at 60 s; `deriveMarketStatusDisplay` is pure.
- [market-data-stale-detection](./market-data-stale-detection.md) — `Date.now() - dataUpdatedAt > 5 min` → DELAYED banner + pill override.
- [alpaca-sdk-rest-only](./alpaca-sdk-rest-only.md) — Alpaca SDK for the working broker REST endpoints only; market data (REST + websocket) uses raw `fetch` and `ws`.
- [ws-package-streaming](./ws-package-streaming.md) — Raw `ws` package; two dedicated sockets (stock JSON / option MessagePack).
- [rxjs-observables-for-streaming](./rxjs-observables-for-streaming.md) — `stream()` returns RxJS `Observable<StreamEvent<…>>`; REST stays on Promises.
- [msgpack-option-streaming](./msgpack-option-streaming.md) — `@msgpack/msgpack` `decodeMulti()` for Alpaca option frames.
- [marketdataerror-structured-codes](./marketdataerror-structured-codes.md) — `MarketDataError` with discriminating `code`; thrown not returned; HTTP-status and websocket-code mapping, never message text.
- [market-session-derivation](./market-session-derivation.md) — `session` derived client-side from clock + calendar.
- [option-data-availability](./option-data-availability.md) — Greeks/IV REST-only; `openInterest`/`volume` always null from Alpaca.
- [market-data-provider-interface](./market-data-provider-interface.md) — Provider-agnostic `MarketDataProvider` type + `marketDataFactory`; has survived two vendor swaps unchanged.
- [option-snapshots-rest-polling](./option-snapshots-rest-polling.md) — REST polling at 60 s, disabled when market closed; no stream bridge.
- [renderer-builds-occ-symbols](./renderer-builds-occ-symbols.md) — Renderer builds OCC symbols from active legs; no server-side building.
- [ipc-returns-full-option-snapshot](./ipc-returns-full-option-snapshot.md) — `market-data:option-snapshots` returns the full `OptionSnapshot` shape.
- [barchart-as-canonical-ivr-source](./barchart-as-canonical-ivr-source.md) — **Superseded by barchart-retired-from-code-and-schema (US-121).** IVR collection built on the Barchart scraper and persisted `source='barchart'`.
- [ivr-collector-throttle-boundary](./ivr-collector-throttle-boundary.md) — The IVR collector enforces the 1 request/second batch throttle, even though the scraper also rate-limits.
- [trading-calendar-fetched-and-cached](./trading-calendar-fetched-and-cached.md) — Exchange sessions are facts fetched through `MarketDataProvider.getMarketCalendar` (US-116) and cached in `trading_session`; closures stored explicitly; reads never fetch. US-121 widens reads to 400 days back / 70 ahead for the IV-rank window.
- [alpaca-sole-market-data-vendor](./alpaca-sole-market-data-vendor.md) — Alpaca's free data plan is the only market-data vendor (US-99); Massive removed; supersedes shared-massive-app-configuration.
- [market-data-lazy-credentials-stream-restart](./market-data-lazy-credentials-stream-restart.md) — One provider instance resolving credentials on every call; the factory never throws; a broker-credential change restarts only the stock stream.
- [iex-feed-for-seed-and-stream](./iex-feed-for-seed-and-stream.md) — One batched IEX snapshot seeds; the IEX `bars` websocket streams; same feed for both so ticks never jump against the seed; real bid/ask carried, not faked.
- [per-symbol-ws-subscription-reconciliation](./per-symbol-ws-subscription-reconciliation.md) — `stream()` sends only the unsubscribe/subscribe diff against a remembered set; 405/406 surface as `StreamError`s; socket-identity guard and a fresh `Subject` per fault.
- [open-interest-from-contracts-endpoint](./open-interest-from-contracts-endpoint.md) — OI joined from the trading API's contracts endpoint by symbol, degrading to `null` with a warning so the screener's OI floor stays honest.
- [alpaca-credentials-runtime-env-only](./alpaca-credentials-runtime-env-only.md) — The shared dev-fallback loader reads `process.env` only; `.env` can never configure keys because `electron-vite` inlines `MAIN_VITE_*` into the bundle.
- [call-chain-picker-client-side-delta-band](./call-chain-picker-client-side-delta-band.md) — `useCallChain` requests every page (no `limit`) and applies the delta band client-side, keeping the selection across refetches; the underlying comes from a one-shot `useUnderlyingPrice`, not the single-subscriber `useStockQuotes` (US-101).

## IV history & IV rank (US-121)

- [iv30-from-daily-bar-vwap](./iv30-from-daily-bar-vwap.md) — IV30 is Black–Scholes inverted from Alpaca daily option-bar VWAP against the SIP daily VWAP (r = 0.045, q = 0, stored), call/put averaged, interpolated to 30 days in total variance; one engine for history and today; vendor IV never used.
- [iv30-contract-selection](./iv30-contract-selection.md) — Weekly Fridays then third-Friday monthlies bracketing 30 DTE, DTE ≥ 7, nearest strike whose legs both traded and both invert; one-sided brackets use the nearest expiration alone, never extrapolate.
- [iv30-series-with-inputs-metrics-on-read](./iv30-series-with-inputs-metrics-on-read.md) — `iv30_reading` stores each session's IV30 with every input; rank, percentile and range are derived on read, never stored.
- [iv30-gap-rows-except-newest-session](./iv30-gap-rows-except-newest-session.md) — Unreadable sessions are `iv30_gap` rows that count against coverage and are not re-probed; the newest session is never gapped.
- [iv-rank-window-252-before-anchor](./iv-rank-window-252-before-anchor.md) — Rank/percentile/range over the 252 sessions strictly before the latest reading, published only at ≥ 200 coverage; flat window → null rank, percentile kept.
- [iv30-engine-version-recompute](./iv30-engine-version-recompute.md) — `engine_version` behind current → recompute `iv30` from stored inputs before each collect; no provider call.
- [daily-bars-on-market-data-provider](./daily-bars-on-market-data-provider.md) — `getOptionDailyBars` / `getStockDailyBars` on `MarketDataProvider`; the adapter hides 100-symbol batches and paging; the service guarantees `end` never names today.
- [ivr-collector-idempotent-over-missing-sessions](./ivr-collector-idempotent-over-missing-sessions.md) — Each ticker fetches only missing settled sessions (close + 45 min); weekend runs are `up_to_date` with no request; supersedes the closed-day guard and the same-day overwrite.
- [ivr-auth-failure-aborts-as-skip](./ivr-auth-failure-aborts-as-skip.md) — `auth_failed` (incl. from the calendar refresh) aborts the run as `market_data_unavailable` and marks every target `no_market_data`; everything else is per-ticker `failed`.
- [iv-rank-absence-reason-in-memory-run-state](./iv-rank-absence-reason-in-memory-run-state.md) — Exactly one of `ivRank` / `ivRankAbsence` (a union end to end); `pending`/`no_market_data`/`failed` from in-memory run state, `insufficient_history` derived; display-only; on-demand pushes per settle, batch pushes once.
- [fake-provider-synthesises-bars-from-iv-series](./fake-provider-synthesises-bars-from-iv-series.md) — The e2e seam prices bars with the real pricer from a programmed IV series (`WHEELBASE_FAKE_IV_SERIES`) and records every bar request.
- [barchart-retired-from-code-and-schema](./barchart-retired-from-code-and-schema.md) — Scraper, fake, seam and `ivr_snapshot` deleted (migration 016); `ivr-collect`, `ivr:*` names kept; supersedes barchart-as-canonical-ivr-source.

## Background polling & assignment detection

- [polling-scheduler-settimeout-chain](./polling-scheduler-settimeout-chain.md) — PollingScheduler uses a setTimeout chain, not setInterval.
- [polling-scheduler-stateless](./polling-scheduler-stateless.md) — Scheduler keeps no persisted state; handlers own their own watermarks.
- [assignment-polling-cadence](./assignment-polling-cadence.md) — 60s regular, 5min extended, parked overnight; first poll on next market open.
- [assignment-watermark-poll-start](./assignment-watermark-poll-start.md) — Stamp `assignments_last_poll_at` at the start of the poll to avoid the read-then-update race.
- [pending-assignments-table-as-notification](./pending-assignments-table-as-notification.md) — A pending row in `pending_assignments` IS the renderer notification; survives restart.
- [pending-assignments-compound-unique](./pending-assignments-compound-unique.md) — Compound `UNIQUE(activity_id, position_id)` so one OPASN can fan out across colliding CSPs.
- [scheduler-singleton-safe-broker](./scheduler-singleton-safe-broker.md) — Module-level singleton scheduler with a safe-broker stub when credentials are missing.
- [park-wake-reuses-scheduletick](./park-wake-reuses-scheduletick.md) — Park-wake timer reuses `scheduleTick`; stale `nextOpen` falls back to `marketOpenMs` (US-49).
- [consolidated-before-quit](./consolidated-before-quit.md) — Single `before-quit` handler awaits scheduler + market-data shutdown concurrently.
- [dev-only-test-scheduler-ipc](./dev-only-test-scheduler-ipc.md) — `_test:scheduler-*` channels guarded by `NODE_ENV === 'test'` for e2e introspection.
- [ivr-non-trading-day-guard-in-collector](./ivr-non-trading-day-guard-in-collector.md) — **Superseded by ivr-collector-idempotent-over-missing-sessions (US-121).** The collector owned the weekend/holiday guard (calendar verdict since US-98, scoped by trigger since US-100); `market_closed` no longer exists.
- [alert-evaluation-job-cadence](./alert-evaluation-job-cadence.md) — `alert-evaluation` reuses the US-46 scheduler with a 60 s / 5 min interval cadence; parked overnight; not broker-gated.

## Management alerts

- [alert-engine-pure-matches-skips](./alert-engine-pure-matches-skips.md) — `evaluatePosition` is a pure function returning `{ matches, skipped }`; missing data is skipped, never thrown; the service logs skips.
- [alert-rule-registry](./alert-rule-registry.md) — Rules are an ordered open/closed registry; precedence via exclusive DTE ranges; management-window threshold as a defaulted parameter.
- [alert-compute-then-persist](./alert-compute-then-persist.md) — Compute all matches/skips outside any transaction, then upsert + resolve in one `db.transaction`; no partial writes.
- [alert-resolution-global](./alert-resolution-global.md) — Every open alert neither re-matched nor skipped for missing data this run resolves, including alerts for now-unevaluable (closed) positions.
- [alerts-partial-unique-open](./alerts-partial-unique-open.md) — Partial unique index `(position_id, rule_code) WHERE status='open'` allows one open alert per pair plus historical resolved rows.
- [shared-dte-helper](./shared-dte-helper.md) — `computeDte` extracted into a pure `src/main/core/dte.ts` shared by the positions list and the alert engine.
- [management-queue-read-path](./management-queue-read-path.md) — `listManagementQueue` joins open alerts to positions and sorts by urgency tier then `triggered_at`; dedicated `ManagementQueueItem` view-model leaves `listOpenAlerts` untouched; US-123 limits it to alerts of active positions.
- [wheel-card-strip-mirrors-management-queue](./wheel-card-strip-mirrors-management-queue.md) — A wheel card's action strip mirrors its open queue rows (summary verbatim, dismissals free) via `ruleCode` on `ManagementQueueItem` and a `RuleCode`-keyed lane registry (lanes 0/3 reserved for US-108); `STRIKE_PROXIMITY` tone comes from the live quote, so it can briefly disagree with the last-evaluated summary near the strike (US-18).
- [alert-evaluation-failure-isolation](./alert-evaluation-failure-isolation.md) — Batch evaluation isolates per-item failures and degrades boundary I/O (market-data prefetch, symbol building) to empty + log, never aborting the run; callers guard throwing pure helpers.
- [configurable-alert-thresholds](./configurable-alert-thresholds.md) — Shared override→global-default→constant resolution precedence for both alert thresholds.
- [pmcc-alerts-select-current-short-by-ledger-replay](./pmcc-alerts-select-current-short-by-ledger-replay.md) — PMCC rows are selected by replaying legs with `currentShortCallLeg`, not by broadening the wheel active-leg SQL; a replay failure keeps the alerts open rather than resolving them; the generic short-leg rules evaluate the short call, never the LEAPS; closure comes only from the ledger (US-106). Amended by US-107: a PMCC is selected whenever its LEAPS is open, via `pmccOpenLegs`, with nullable short-leg fields.
- [alert-rules-declare-their-leg](./alert-rules-declare-their-leg.md) — Every registry rule declares the leg it reads (`short` / `leaps`); a rule whose leg is absent is inapplicable — neither a match nor a skip — so its stale alert resolves instead of being held open by the keep-open set; LEAPS presence is keyed on `PMCC_OPEN` so an unreadable LEAPS expiration still skips (US-107); US-123 moves the mapping into the exported `RULE_LEG` table, which the queue badge reads.

## Testing seams (e2e)

- [fake-provider-option-chain-delay](./fake-provider-option-chain-delay.md) — `FAKE_OPTION_CHAIN_DELAY_MS` delays only the fake's `getOptionChainSnapshot`, so the chain-loading notice is assertable (US-101).
- [storage-failure-e2e-via-sqlite-trigger](./storage-failure-e2e-via-sqlite-trigger.md) — A `BEFORE INSERT … RAISE(ABORT)` trigger on `cost_basis_snapshots` replaces `chmod`; it fails the transaction's last write, so a pass proves the rollback (US-101).
- [dev-only-pmcc-leg-event-ipc](./dev-only-pmcc-leg-event-ipc.md) — `_test:pmcc-record-leg-event` (behind `NODE_ENV === 'test'`) inserts legs and calls the real writer in one transaction so e2e can land post-entry events before their stories ship (US-103).

<!-- /generated -->

<!-- generated:from us-70 -->

## Candidate screening

- [earnings-four-state-lookup](./earnings-four-state-lookup.md) — `EarningsLookup` / `CandidateEarnings` unions replace a nullable date and a boolean flag; the pure engine owns the types and the Finnhub module re-exports them.
- [earnings-persisted-per-ticker](./earnings-persisted-per-ticker.md) — One current `earnings_date` row per ticker in SQLite is the cache; only failure backoff stays in memory. Supersedes US-56's transient per-run cache.
- [earnings-tier-before-score](./earnings-tier-before-score.md) — Earnings certainty is the outer ranking key in both `rankCandidates` and `screenTicker`; score never rescues a tier.
- [unknown-earnings-never-excludes](./unknown-earnings-never-excludes.md) — A data gap is not a risk verdict; unknown/unavailable caution and demote but never exclude, in either handling mode.
- [ivr-freshness-in-completed-sessions](./ivr-freshness-in-completed-sessions.md) — An IV rank ages in completed exchange sessions, not calendar days; four tiers with usability derived from the state, not carried beside it.
- [earnings-invalidates-ivr-before-expiry](./earnings-invalidates-ivr-before-expiry.md) — A known print after the reading's session makes it unusable however new it is; date-only feeds cannot order a same-day print, and absence of an override is never a safety claim.
- [usable-ivr-only-reaches-the-engine](./usable-ivr-only-reaches-the-engine.md) — Only fresh/aging readings are fed to `screenTicker`, so `iv_rank_floor` never fires on data the app cannot vouch for; the assessed reading is overlaid on ranked rows afterwards.
- [ivr-assessment-three-state-result](./ivr-assessment-three-state-result.md) — `assessIvRank` returns assessed/expired/unreadable so a corrupt row is logged rather than rendering as an ordinary absent reading.

<!-- /generated -->

## Hand-written

- [eastern-civil-dates](./eastern-civil-dates.md) — Business dates are `YYYY-MM-DD` civil dates on the New York calendar; "today" is the Eastern date of an injected clock, never the host's local date; within a day the only order is recording order.
