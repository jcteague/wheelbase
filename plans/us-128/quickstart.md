# US-128 — Quickstart and verification

No migration, seed data or new dependency. Build on `main` (US-118 and the dates spec page are merged).

## 1. Unit and integration tests

```bash
pnpm rebuild:node
pnpm test
```

The story's own suites can be run on their own while working an area:

```bash
pnpm test src/main/core/dte                                          # Area 1 (examples + properties)
pnpm test src/main/services                                          # Areas 2–3
pnpm test src/main/ipc/positions src/main/ipc/test-clock.test.ts     # Area 4, incl. the Chicago timezone file
pnpm test src/renderer/src/lib/app-clock                             # Area 5, incl. the Chicago timezone file
pnpm test src/renderer/src/lib/format.test.ts                        # Area 6, the evening DTE fix
```

Each `*.timezone.test.ts` sets `process.env.TZ = 'America/Chicago'` on its first line, before any
import, so the zone holds whatever zone the machine is in. Do not move that line below the imports.

Passing criteria: everything is green and `pnpm typecheck` is clean. `TodayOption` is required, so a
service call that forgets `today` is a type error rather than a silent local date.

## 2. Lint guard on the e2e folder

```bash
pnpm lint
```

After Area 7, `e2e/` may not contain `new Date()` with no arguments or `Date.now()`. The one exception is
the commented line in `e2e/quote-clock.ts`. A new spec that reads the real clock fails lint before it can
fail at 11 PM.

## 3. End-to-end

`e2e/setup.ts` pins the default run to `E2E_NOW` (`2027-07-14T16:00:00.000Z`, noon Eastern on a
Wednesday):

```bash
pnpm rebuild:electron
pnpm test:e2e
```

To run the story's spec on its own (each test launches with `TZ=America/Chicago` and its own instant):

```bash
pnpm build && pnpm vitest run --config vitest.e2e.config.ts e2e/one-clock.spec.ts
```

Passing criteria: every file passes. No spec reads the real clock, so the result is the same at 11:12 PM
Central on a Saturday as at noon on a Tuesday. The lint rule enforces that; the hour no longer enters any
expected value.

## 4. Manual check (optional)

Run `pnpm dev` on a Central-time machine in the evening:

1. **After 19:00 Central (18:00 in winter):** open a position with an open option. The cockpit's DTE
   matches the dashboard card's. Before this story, the cockpit read one fewer.
2. **Between 23:00 and midnight Central:**
   - Open the covered-call sheet on a wheel in HOLDING_SHARES. The fill date reads tomorrow's date,
     which is today's Eastern date.
   - A PMCC sheet shows the same default.

## 5. After the build

Run `/update-spec us-128`. It should:

- update `docs/spec/domain/dates-and-time.md`, removing the "Current state" departures this story fixes:
  host-local "today" and host-calendar DTE. `snapshot_at` stays.
- update `docs/spec/contracts/ipc-handlers.md` for `_test:clock-now` and the services' `{ today }`.

Then add one line to CLAUDE.md's Date Handling section: "today" is `etDateOf` of the injected clock
(`marketToday()` in the renderer), never the host's local date.
