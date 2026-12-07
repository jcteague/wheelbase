# Option Wheel Manager — Claude Context

Codex should also read and follow [CLAUDE.md](/Users/johnteague/my-stuff/wheelbase/CLAUDE.md) for this repo. If `AGENTS.md` and `CLAUDE.md` overlap, treat them as complementary; if they ever conflict, prefer the more specific instruction closest to the task.

## What This App Is

A single-user trading journal and management tool for the **options wheel strategy**. Traders sell cash-secured puts (CSPs), accept assignment into shares, then sell covered calls (CCs) until the shares are called away — repeating the cycle. The app tracks every leg, maintains accurate cost basis through rolls and premiums, and fires management alerts.

Two-layer architecture (Electron desktop app):

- **Renderer** — React 19 SPA (electron-vite, TypeScript, TanStack Query, React Hook Form, Zod, wouter)
- **Main process** — TypeScript, better-sqlite3 + custom SQL migrations, IPC handlers, pure core engines

Alpaca is the broker integration (read-only through Phase 3, order execution in Phase 4).

---

## Key Domain Concepts

- **Wheel** — a position that progresses through phases: `CSP_OPEN → HOLDING_SHARES → CC_OPEN → (repeat or exit)`
- **Leg** — a single option transaction (open or close) attached to a position
- **Roll** — closing one leg and opening another; stored as a linked `roll_from`/`roll_to` pair, never mutated in place
- **Cost basis** — recalculated after every leg event: `assignment_strike − CSP_premiums − CC_premiums + roll_debits − roll_credits`
- **Phase** — the lifecycle state of a wheel; the Lifecycle Engine enforces valid transitions and rejects illegal ones

---

## Tech Stack

| Concern                | Choice                                                                           |
| ---------------------- | -------------------------------------------------------------------------------- |
| App shell              | Electron + electron-vite                                                         |
| Renderer framework     | React 19 + TypeScript                                                            |
| Routing                | wouter (hash-based — required for Electron `file://` URLs)                       |
| Server state / polling | TanStack Query                                                                   |
| Forms                  | React Hook Form + Zod resolver                                                   |
| Schema validation      | **Zod v4** (IPC payload validation + inferred TS types)                          |
| UI components          | shadcn/ui                                                                        |
| Main process           | TypeScript (Node)                                                                |
| Database               | SQLite via `better-sqlite3`; custom migration runner in `src/main/db/migrate.ts` |
| Money math             | `decimal.js` with `ROUND_HALF_UP`, stored as TEXT (4 dp)                         |
| Logging                | `pino` (`silent` in Vitest, `info` in production)                                |
| Broker                 | Alpaca REST/WebSocket, isolated in `src/main/integrations/alpaca-*.ts`           |
| Testing                | Vitest (unit + integration), Playwright `_electron` (E2E)                        |

---

## Key File Locations

| Purpose                   | Path                                |
| ------------------------- | ----------------------------------- |
| Electron main entry       | `src/main/index.ts`                 |
| IPC handlers              | `src/main/ipc/`                     |
| Service layer (DB + core) | `src/main/services/`                |
| Core engines (pure)       | `src/main/core/`                    |
| Alpaca integration        | `src/main/integrations/alpaca-*.ts` |
| DB init + migrations      | `src/main/db/`                      |
| Preload / contextBridge   | `src/preload/index.ts`              |
| Renderer entry            | `src/renderer/src/main.tsx`         |
| API adapter (IPC → hooks) | `src/renderer/src/api/positions.ts` |
| SQL migrations            | `migrations/`                       |
| E2E tests                 | `e2e/`                              |

---

---

## Where User Stories Live

**User stories live in Linear. That is where you read them, and the only place you edit
them.** Do not write a story's acceptance criteria into a markdown file and do not edit a
story by editing a file — an edit that is not in Linear is invisible to everyone else.

|              |                                                                     |
| ------------ | ------------------------------------------------------------------- |
| Workspace    | `linear.app/optionswheel`                                           |
| Team         | **Optionswheel** (issue prefix `OPT-`)                              |
| Epics        | Linear **projects**, named `Epic NN — <title>`                      |
| Story issues | titled `US-<N>: <title>`, so a story ID is searchable as plain text |

Use the Linear MCP tools: `list_issues` (filter by `project`, or `query` the title),
`get_issue` for the full body, and `save_issue` to create or update one. A skill that needs a
story's acceptance criteria reads the Linear issue, not a file.

### The markdown files under `docs/epics/*-stories/` are an archive

72 story files predate the move; only the unstarted ones were ported. Treat the rest as a
**historical record of stories that already shipped** — useful for understanding why
something was built, and still linked from the epic documents and the spec wiki.

Two rules follow:

- **Never change a story by editing its markdown file.** If the story is still live work, it
  is in Linear; edit it there. If it is not in Linear, it has already shipped and its
  behaviour is now described by `docs/spec/`, not by the story.
- **When a story exists in both places, Linear wins.** Several archived files describe
  surfaces that no longer exist — US-69's criteria named a watchlist table that US-96
  replaced with cards. The ported Linear issue carries the reconciled version.

### Numbering a new story

Linear assigns its own `OPT-` identifier, but the `US-<N>` prefix is still the shared
vocabulary across plans, mockups, spec pages and e2e test names. Before claiming a number,
check **both** places, because neither alone is sufficient:

```bash
grep -rho "US-[0-9]*" docs/epics/ | sort -u -t- -k2 -n | tail
```

plus a Linear search. Numbers can be reserved in prose without a file ever existing — epic 09
reserves US-101 through US-115 for PMCC in its story list, which is why the next free number
after US-100 was US-116.

## Engineering Standards

### Test-Driven Development (required)

Every task follows the **Red → Green → Refactor** cycle:

1. **Red** — write a failing test that defines the expected behaviour
2. **Green** — write the minimum code to make it pass
3. **Refactor** — clean up without breaking the test

All tests must pass before a task is considered done.

### Property-Based Tests (core engines)

The pure engines in `src/main/core/` also carry **property tests** with `fast-check`, in
`<engine>.property.test.ts` beside the example-based `<engine>.test.ts`. A property states an
invariant that must hold for _every_ generated input — an algebraic identity (basis + premium =
strike), a round-trip (`buildOccSymbol` ∘ `parseOccSymbol`), a bound (put–call parity, rank in
0..100), or a guard (every phase but the required one is rejected) — rather than one worked
example.

- Shared generators live in `src/main/core/test-fixtures/arbitraries.ts` (`positiveMoney`,
  `contracts`, `isoDay`, `orderedDays`, `wheelPhase`, `ticker`). Money is generated as 4-dp
  strings so properties can assert exact `Decimal` equality instead of float tolerances.
- Compare against an **independent formula** (the documented cost-basis formula, `date-fns`, a
  sibling engine function), never by re-running the function under test.
- Put constraints in the generator, not in `fc.pre` — a `pre` that discards more than a few
  percent of draws wastes the run budget and hides how narrow the test really is.
- Engines return values **rounded to 4 dp**, so an "iff" over a rounded output is usually
  wrong: a tiny spread over a long cycle annualises to `0.0000`, and a mid of `0.0001` on a
  large premium rounds to `100.0000`. Assert the implication that survives rounding, or a
  property rounding cannot break (contract scale-invariance, order independence).
- The default 100 runs draw a fresh seed each run. Before trusting a float tolerance or a
  new property, stress it: `fc.configureGlobal({ numRuns: 500, seed })` in a scratch setup
  file across a handful of seeds, with `endOnFailure: true` so a failure prints instead of
  shrinking for minutes.
- When a new pure engine lands, add a property file for its invariants alongside its examples.
- A failure prints `Counterexample:` plus a seed; replay it with
  `fc.assert(fc.property(...), { seed, path })` while fixing, then drop the seed.

### Test Quality Checklist

Every test must be able to fail. A test that still passes when the code returns a
plausible wrong value is worse than no test: it reports coverage that is not there. The
TDD skills (`/red`, `/green`, `/refactor`, `/implement-plan`) all apply this list.

- **Assert the value you know.** `toBeDefined`, `toBeTruthy`, a bare `toHaveBeenCalled()`,
  `length > 0`, or a shape regex (`/^\d+\.\d{4}$/`) is allowed only when existence _is_ the
  behaviour. Otherwise assert the literal, or `toEqual` / `expect.objectContaining` with
  the fields that matter (urgency, summary, `code`, `field`).
- **Errors.** Use `expect(() => …).toThrow(…)` or `catchValidation`, never a `try/catch`
  without `expect.fail`. An `{ ok: false }` envelope assertion names the `code` and `field`
  — `errors).toBeDefined()` passes for any failure.
- **Boundaries.** Every `<`, `<=`, `>`, `>=` gets a test _at_ the threshold and one either
  side (1% strike proximity, 50% profit target, DTE 21/22).
- **Rounding.** A test that claims to exercise rounding uses an input whose fifth decimal
  is 5 and asserts the literal result. A name must not claim behaviour the inputs do not
  exercise.
- **Time.** Never read the real clock. Pin it (`vi.useFakeTimers({ toFake: ['Date'] })` +
  `vi.setSystemTime`) or inject `today`, and write fixture dates as literals — a fixture
  relative to `new Date()` changes every day and silently goes vacuous when it passes.
- **Expected values** are literals or an independent formula, never the output of the
  function under test.
- **Renderer.** Query by role and label (`getByRole('button', { name })`), not test IDs, for
  anything a user sees. Loading, error and empty states assert their copy, not just a role.
  A `queryBy… not.toBeInTheDocument()` needs a positive control proving the region rendered;
  text a mocked child or placeholder also renders cannot be the assertion.
- **Mocks** sit at real boundaries (`window.api`, market data, Finnhub, the clock), typed
  so the test needs no `as unknown as`. Assert observable results over mock-call internals.
- **No engine calls at collection time.** Code in a `describe` body or at module level
  runs while Vitest collects the file. If it throws, the file fails with zero tests run —
  and a mutation run counts that as a _surviving_ mutant, hiding a real kill. Build shared
  fixtures that call `src/main/` code (including `makeTradingCalendar`, which runs
  `etInstantAt`) in `beforeAll` / `beforeEach` or inside the `it`; plain object literals
  are fine anywhere.
- **One reason to fail.** A happy-path test does not re-assert what a dedicated test
  covers; one regression should fail one test.
- **No red-phase scaffolding** survives the refactor: no `{ fn?: … }` casts, `?.()` calls,
  "exports X" tests, `// RED:` / "TypeScript will error here until…" comments, or
  abandoned working-out.

### Mutation Testing (core engines)

`pnpm test:mutation` runs [StrykerJS](https://stryker-mutator.io) over `src/main/core/`: it
flips operators, rounding modes and guards one at a time and reruns the core suites
(`vitest.mutation.config.ts`, property seeds pinned). A **surviving mutant** is a change no
test noticed — usually a missing boundary test or a weak assertion.

- Scope a run to the files you changed: `pnpm test:mutation --mutate src/main/core/alerts.ts`.
  Runs are incremental (`reports/mutation/stryker-incremental.json`), so unchanged mutants
  are reused.
- The HTML report is `reports/mutation/index.html`; survivors are listed by file and line.
- **Kill a survivor with a test**, not by changing the code. If the mutant is _equivalent_
  (cannot change behaviour, e.g. `contracts < 1` vs `<= 0` on an integer), record it in the
  phase results with the reason — or mark it in source with
  `// Stryker disable next-line <Mutator>: <reason>`.
- **A survivor must be reproducible before you act on it.** `timeoutMS` is 30 s because
  Stryker counts a timeout as a kill: at the default budget, parallel workers starved for
  CPU timed out on mutants no test detects (an error-message string flipping between
  `Timeout` and `Survived` run to run). A `Timeout` on a mutant that cannot loop is
  suspect, not a kill.
- Mutation testing cannot see missing code (an unvalidated input with no guard at all), so
  it complements the checklist above rather than replacing it.

### Post-Change Checklist

After every code change, run in order:

1. `pnpm test` — all must pass
2. `pnpm lint` — fix any lint errors
3. `pnpm typecheck` — no TypeScript errors permitted
4. `pnpm format` — run prettier to format code
5. **Logging** — INFO for business events, DEBUG for inputs/checkpoints

When a **plan or story completes** (not every code change), run `/update-spec <plan-name>` so the work is captured into `docs/spec/` before its plan docs age out — the spec drifts otherwise.

### Functional Programming Style

- Prefer pure functions and immutable data; avoid mutation
- Use `map`, `filter`, `reduce` over imperative loops
- Avoid classes in TypeScript; use plain functions and types
- Keep side effects at the boundaries (IPC calls, DB writes); keep core logic pure

### Date Handling

- Use `date-fns` helpers for date parsing and calendar comparisons instead of string slicing timestamps.
- Do not use patterns like `timestamp.slice(0, 10)` to decide same-day behavior; make the timezone basis explicit, especially for UTC-vs-local checks.

### International Ready

Version 1 targets US traders, but the app must be correct on a computer set to any time zone (London, Tokyo, a UTC server).

- **The market's day is New York's.** Every calendar day ("today", DTE, fill dates, future-date checks) comes from the injected clock through `etDateOf` / `Intl` with `America/New_York`. Never read the computer's time zone, and never use a fixed UTC offset, because US and UK clocks change on different dates. See [dates and time](docs/spec/domain/dates-and-time.md).
- **Prove host-zone independence** in `*.zones.test.*` files, which run once per zone (Los Angeles, Chicago, London, Tokyo, UTC). Test zones on both sides of UTC, because each one exposes a different date-parsing bug.
- **Format money with `src/shared/money-text.ts`.** Never build `$…` strings by hand or call `toLocaleString('en-US')` directly. US-131 (OPT-36) will make that formatter locale-aware, and every hand-built string is one more to retrofit.

### Logging Standards

Library: `pino`. Configured in `src/main/logger.ts`.

- **INFO:** key business events — what was created, what failed validation, what phase transitioned
- **DEBUG:** There should be enough debug logging statements to track workflows and track down issues. api requests and responses, inputs before processing, results from pure-function calls, DB transaction checkpoints
- Never add logging to `src/main/core/` engines — they are pure functions with no I/O imports

---

## Architecture Rules

- `src/main/core/` engines (`lifecycle.ts`, `costbasis.ts`) have **no DB or broker imports** — they take plain values and return results
- All Alpaca HTTP/WebSocket calls live exclusively in `src/main/integrations/alpaca-*.ts` (`alpaca-broker.ts`, `alpaca-market-data.ts`); nothing else talks to Alpaca directly
- IPC handlers never throw to the renderer — always return `{ ok: true, ...result } | { ok: false, errors: [...] }`
- IPC handlers must be thin: Zod parse + single service call, wrapped in `handleIpcCall` (from `src/main/ipc/utils.ts`). No business logic, orchestration, or branching in handler files — push it into the service layer. `handleIpcCall` is the only path that produces the `{ ok, errors }` envelope; bypassing it leaks `ZodError`/`ValidationError`/`BrokerError` to the renderer
- **The broker is optional; the app must be fully usable as a journal without one.** `BrokerProvider` answers facts about _your account_ — `getAccountInfo`, `getActivities` — and nothing else may depend on it. Facts about _the market_ (which days were exchange sessions, whether the exchange is open, quotes, chains, IV) belong on `MarketDataProvider`, even when the vendor happens to serve them from a broker-flavoured host and even when a second upstream or service is needed to answer them. One capability, one port: the adapter hides how many calls it takes. Putting a market fact behind the broker silently gates a feature on credentials it does not need — which is how IV rank, sourced from a credential-free scrape, ended up dead on any install without a broker
- Rolls are **always** stored as linked leg pairs, never in-place updates
- SQLite is the source of truth; Alpaca is the execution layer only
- Wouter **must** use hash-based routing (`useHashLocation`) — browser-history routing breaks in packaged Electron
- All renderer forms **must** use React Hook Form + Zod resolver — no hand-managed `useState` form state; use `useForm({ resolver: zodResolver(...) })`, `register`, `Controller` for custom inputs, and `useWatch` for reactive derived values
- Renderer components **must** use Tailwind utility classes and `wb-*` design tokens (`text-wb-green`, `bg-wb-gold`, `animate-wb-pulse`, etc.) — never raw inline styles for color, spacing, or animation; inline `style` is only acceptable for values that cannot be expressed as a Tailwind class (e.g. a truly dynamic numeric value not in the scale)
- Scheduled batch jobs (e.g. `evaluateAlerts`) **must isolate per-item failures**: evaluate each item in its own `try/catch`, and make boundary I/O (market-data prefetch, symbol building) **degrade to empty + log** rather than reject the whole run — one bad item or a provider outage must not suppress the others' results. Callers of pure helpers that **throw** on invalid input (e.g. `computeUnrealizedPnl`) must validate before calling, not rely on a downstream catch that would drop the item's other results. Rationale + the incident that motivated this: [alert-evaluation-failure-isolation ADR](docs/spec/architecture/02-adrs/alert-evaluation-failure-isolation.md)

---

## 1. Think Before Coding

**Don't assume. Don't hide confusion. Surface tradeoffs.**

Before implementing:

- State your assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them - don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, stop. Name what's confusing. Ask.

## 2. Simplicity First

**Minimum code that solves the problem. Nothing speculative.**

- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If you write 200 lines and it could be 50, rewrite it.

Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

## 3. Continually Improve the code

When making checking for possible refactors (during refactor phase of TDD), look for improvements that can be made code that keeps the application

- Adhere to Architecture Standards.
- Reduces duplication acrorss the entire application.
- Reduces complexity

When editing existing code:

- Match existing style, even if you'd do it differently.
- If you notice unrelated dead code, mention it - don't delete it.

When your changes create orphans:

- Remove imports/variables/functions that YOUR changes made unused.
- Don't remove pre-existing dead code unless asked.

## 4. Goal-Driven Execution

**Define success criteria. Loop until verified.**

Transform tasks into verifiable goals:

- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Write a test that reproduces it, then make it pass"
- "Refactor X" → "Ensure tests pass before and after"

For multi-step tasks, state a brief plan:

```
1. [Step] → verify: [check]
2. [Step] → verify: [check]
3. [Step] → verify: [check]
```

## Strong success criteria let you loop independently. Weak criteria ("make it work") require constant clarification.

## Running the App

```bash
pnpm dev          # development mode (hot reload)
pnpm test         # unit + integration tests (Vitest)
pnpm test:e2e     # E2E tests — builds the Electron app, then runs Playwright/Vitest against out/main/index.js
pnpm typecheck    # tsc type-check
pnpm lint         # ESLint
pnpm build        # production build
```

> **Note:** `better-sqlite3` is built against one Node ABI at a time, and the two test
> commands need different ones. **The rebuild is manual** — pnpm 10+ refuses to run a
> dependency's build scripts without approval, so a `pretest` hook that shelled out to
> `pnpm rebuild` failed the whole run before a single test executed. Switch ABI with:
>
> ```bash
> pnpm rebuild:electron   # Electron ABI — pnpm dev / build / test:e2e
> pnpm rebuild:node       # system Node ABI — pnpm test (Vitest)
> ```
>
> Run the matching one whenever you swap between `pnpm test` and `pnpm test:e2e`. The
> symptom of the wrong ABI is `NODE_MODULE_VERSION <n> … requires <m>` from Vitest, or a
> hang on `waiting for event 'window'` from an e2e launch.
>
> If an e2e run reports `Electron failed to install correctly`, its postinstall was skipped
> (same build-script policy): `node node_modules/electron/install.js`, then
> `pnpm rebuild:electron`.

---

## Build Phases (summary)

| Phase | Focus                                                                                         |
| ----- | --------------------------------------------------------------------------------------------- |
| 1     | Core engines + manual trade entry. No broker connection. Full unit test coverage. ✅ Complete |
| 2     | Alpaca read integration — live prices, Greeks, assignment detection via polling               |
| 3     | Alert engine + candidate screener                                                             |
| 4     | Order execution via Alpaca write API                                                          |
| 5     | Analytics dashboard                                                                           |
