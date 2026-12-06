# US-128 — Quickstart and verification

No migration, seed data or new dependency. Build on `main` after US-118 (PRs 33–36) has merged.

## 1. Unit and integration tests

```bash
pnpm test
```

The story's own suites, runnable on their own while working an area:

```bash
pnpm test src/main/core/dte                                  # Area 1 (examples + properties)
pnpm test src/main/core/screener.timezone.test.ts            # Area 1, host in Los Angeles
pnpm test src/main/services/wheel-today.timezone.test.ts     # Area 2, host in Los Angeles
pnpm test src/main/services/dte-reads.timezone.test.ts       # Area 3, host in UTC
pnpm test src/main/ipc/positions.test.ts src/main/ipc/test-clock.test.ts   # Area 4
pnpm test src/renderer/src/lib/app-clock                     # Area 5
pnpm test src/renderer/src/components/eastern-defaults.timezone.spec.tsx   # Area 6
```

Each `*.timezone.test.ts` sets `process.env.TZ` on its first line, before any import, so its zone holds
whatever zone the machine is in. Do not move that line below the imports.

Passing criteria: everything green, and `pnpm typecheck` clean. `TodayOption` is required, so a service
call that forgets `today` is a type error, not a silent local date.

## 2. Lint guard on the e2e folder

```bash
pnpm lint
```

After Area 7, `e2e/` may not contain `new Date()` with no arguments or `Date.now()`, except the one
commented line in `e2e/quote-clock.ts`. A new spec that reads the real clock fails lint before it can fail
at 11 PM.

## 3. End-to-end

The default run is pinned to `E2E_NOW` (`2027-07-16T16:00:00.000Z`, noon Eastern) by `e2e/setup.ts`:

```bash
pnpm test:e2e
```

The story's spec on its own (each test sets its own `TZ` and instant in the launch env):

```bash
pnpm build && pnpm vitest run --config vitest.e2e.config.ts e2e/eastern-today.spec.ts
```

The whole suite in all four zones (about four times as long; run before merging the build, not on every
change):

```bash
pnpm test:e2e:zones
```

Passing criteria: every file passes in every zone. Because no spec reads the real clock, the result is the
same at 11:12 PM Central on a Saturday as at noon on a Tuesday. To check that directly, run once with the
machine's clock late in the evening, or just trust the lint rule plus the zones run: the hour no longer
enters any expected value.

## 4. Manual check on a non-Eastern machine (optional)

```bash
TZ=America/Los_Angeles pnpm dev
```

Between 21:00 and 24:00 Pacific (midnight to 03:00 Eastern):

1. Open the covered-call sheet on a wheel in HOLDING_SHARES. The fill date reads tomorrow's Pacific date,
   which is today's Eastern date.
2. A put expiring next Friday shows one fewer DTE on its card than a Pacific calendar would give, and the
   cockpit shows the same number as the card.

`TZ=UTC pnpm dev` between 20:00 and 24:00 Eastern shows the opposite: tomorrow's UTC date is refused as a
fill date with "Fill date cannot be in the future".

## 5. After the build

Run `/update-spec us-128`. It should create `docs/spec/domain/dates-and-time.md` and
`docs/spec/architecture/02-adrs/eastern-civil-dates.md` (OPT-33 cites both; neither exists yet), and
update `docs/spec/contracts/ipc-handlers.md` for `_test:clock-now` and the services' `{ today }`. Add one
line to CLAUDE.md's Date Handling section: "today" is `etDateOf` of the injected clock, never the host's
local date.
