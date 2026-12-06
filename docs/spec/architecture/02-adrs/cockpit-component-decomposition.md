# ADR: Position Cockpit — one file per cockpit part

<!-- generated:from us-34,us-118 -->

## Decision

Eight new files live under `src/renderer/src/components/position-cockpit/`:

- `PnlBar.tsx` — progress bar.
- `DeltaGauge.tsx` — circular SVG gauge (108px, stroke 6, clockwise arc, optional `· TIGHT` label when `dte ≤ 7`).
- `DistanceThermo.tsx` — horizontal red→gold→green gradient track with strike marker + clamped underlying marker.
- `CollapsedDrawer.tsx` — shadcn-Collapsible wrapper with chevron + title + "N fields" right label.
- `ContextStrip.tsx` — four-column Theta / IV / Vega / Gamma strip inside `<SectionCard header="Context">`.
- `RiskSnapshot.tsx` — two-pane card composing `<DeltaGauge>` + `<DistanceThermo>` inside `<SectionCard header="Risk snapshot">`.
- `VerdictBlock.tsx` — tinted container with ticker, phase pill, key-facts strip, verdict pill, and `PnlSummary` sub-component built on `<PnlBar>`.
- `PositionCockpit.tsx` — top-level orchestrator that composes the seven above plus `<LegHistoryTable>`.

The PMCC cockpit (us-118) follows the same one-file-per-part split in the same directory:

- `PmccLane.tsx` — one lane (`role="region"`, `Short call lane` / `LEAPS lane`): title, facts, status pill (`lane-status`, `data-tone`) and reason (`lane-reason`).
- `PmccHero.tsx` — the tinted `PMCC status` region: ticker, teal `PMCC` pill (plus the raw phase when neutral), two `PmccLane`s and the Net / Final P&L row (`pmcc-net-pnl`, `pmcc-net-pnl-line`, `WidePnlMark`).
- `PmccGuardrails.tsx` — the four guardrail cells inside a `SectionCard` named `PMCC guardrails`, with the premium-recovered meter.
- `PmccCockpit.tsx` — renders `PmccHero` and `PmccGuardrails` from a `PmccCockpitModel`.
- `pmcc-cockpit-tones.ts` — the `LANE_TONE` and guardrail tone class maps shared by the lane, hero and strip.

`PositionCockpit`'s PMCC branch renders `PmccCockpit` above the PMCC drawers; its wheel branch is unchanged. The model is derived outside the components (`derivePmccCockpit` via `usePmccCockpit`), so they are presentational.

## Why

Each unit is testable in isolation against its own `*.spec.tsx`, and the decomposition mirrors the handoff prototype's structure (`plans/us-33/handoff/src/components/position-cockpit/*`) file-for-file so the visual reference maps cleanly. The split also enables parallel implementation — Layer 1 (foundation: gauge, thermo, drawer, pnlbar) has no cross-dependencies, so multiple agents can build it concurrently.

## Alternatives considered

- **One monolithic `PositionCockpit.tsx`** — harder to test individual visual pieces; merge conflicts likely during parallel work.
- **Two files** (one orchestrator, one "internals") — saves a few imports but loses per-piece test files and the visual file-for-file mapping to the handoff prototype.

## Source

- `plans/us-34/plan.md` (Areas 2–9)
- `plans/us-34/tasks.md` (layered build)
- Feature page: `../../features/us-34-position-cockpit.md`
- `plans/us-118/plan.md` (Area 9); feature page: `../../features/us-118-pmcc-detail-cockpit.md`
<!-- /generated -->
