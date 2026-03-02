# AGENTS.md

## Purpose

This file gives future coding agents the project context, non-negotiable rules, and implementation logic needed to update the app safely.

Repository: `wealth-trajectory-planner`  
Stack: React + Vite + TypeScript + Tailwind (client-only)

## What Has Been Implemented

The planner currently supports:

- Monthly projection engine across a year-based horizon.
- End-balance cards with account selection filtering for detailed monthly table/metrics.
- Fixed inflation at 5% in calculations (`annualInflationRatePct` remains in state for compatibility but is ignored by engine).
- Cash-flow inputs with `$ / %` segmented toggle for consumables.
- Read-only allocation cards in Cash Flow section:
  - Mortgage Amount
  - Asset Contributions
  - Left For Snowball
- Mode toggle conversion based on current monthly income.
- Compact one-line account rows with:
  - drag handle reordering
  - unified monthly amount input
  - vertical kebab menu actions
- Account menu controls for:
  - account type (`debt`, `asset`, `bucket`)
  - compounding (`monthly`, `daily`)
  - amortized toggle + amortization start date (debt only)
  - enable/disable
  - snowball opt-in
  - move up/down
  - delete
- Snowballing logic uses a capped leftover pool (initial affordability cap) and processes debt accounts in list order.
- Scheduled events (monthly/yearly/one-time) with account-level credit/debit effects.
- Warning deduplication and debt-zero warning noise reduction.
- First-run onboarding workflow:
  - mandatory terms modal for new users
  - guided setup tour with spotlight/focus lock
  - header `Take Tour` relaunch button
- Hybrid optimizer workflow:
  - phase 1 surrogate search with aggregated growth pool
  - phase 2 split-back + full-model refinement
  - time-weighted net-worth ranking
  - slider-based preview ordered by end net worth (`0` lowest -> `100` highest)
  - optimizer does not reorder accounts; debt order remains user-defined
  - non-debt side is optimized via contribution split percentages
  - final candidate amounts are rebalanced to the post-mortgage leftover pool
  - when pool allows, each enabled non-mortgage account receives a non-zero optimized share
  - live account-value preview while sliding
  - cancel restores pre-optimize snapshot
  - apply + single-snapshot undo
  - optimize modal with fixed 7.5-second countdown/progress bar and 3 phrase slots (2.5s each)
- Optimizer floor:
  - per-account `optimizerMinPaymentMonthly` used as optimizer monthly amount floor
  - amortized debt floors are escrow-aware (cannot optimize below escrow)
  - real projection does not automatically apply optimizer floor as baseline payment
- Persistence:
  - debounced localStorage autosave
  - JSON export/import
  - normalization for legacy/invalid fields (including optimizer settings)

## Core Domain Logic (Must Preserve)

### Account Behavior

- `debt` accounts:
  - balance is positive amount owed
  - interest increases balance
  - payments are negative deltas
  - balance floors at `0`
- `asset` and `bucket` accounts:
  - interest usually increases balance (depends on rate sign)
  - contributions are positive deltas

### Compounding

- Per-account `compoundingFrequency`:
  - `monthly`: effective monthly conversion from annual rate
  - `daily`: daily-rate approximation over actual days in current month/year

### Amortization

- Debt accounts may enable `amortized` mode.
- When enabled with a valid `amortizedStartDate`, projection starts payments at that date.
- Baseline amortized P&I payment is computed from:
  - `originationAmount`
  - `amortizationTermYears`
  - APR using standard monthly rate (`APR/12`)
- If configured `monthlyPayment - escrowMonthly` exceeds baseline P&I, delta is treated as extra principal.
- Optional `escrowMonthly` (amortized debt) is treated as cash outflow only:
  - debt balance reduction uses amortized scheduled P&I plus any extra principal
  - escrow does not reduce principal.

### Leftover Pool + Snowball

- Dynamic pool is derived from leftover cash flow and capped by monthly residual (`<= residualBeforeDynamic`, never below zero).
- If account `snowballEnabled`:
  - it draws from pool in account list order
  - debt at zero is skipped
  - debt draw is capped to remaining debt balance; leftover continues to next account

### Optimizer (Hybrid)

- Objective is fixed to `time_weighted_net_worth`.
- Candidate feasibility requires no negative `residualBeforeDynamic` month.
- Enabled accounts are optimizer scope; disabled accounts remain unchanged and in place.
- Optimizer rewrites monthly amounts only; it preserves account order, debt snowball toggles, and non-debt snowball disabled behavior.
- Final candidate metrics are always produced from full per-account projection (not surrogate only).
- UI exposes debt/asset area as simplified 1-10 relative scores for readability.

### Real Values

- Real values are inflation-adjusted purchasing-power estimates:
  - fixed inflation = 5% annual
  - `monthlyInflation = (1 + 0.05)^(1/12) - 1`
  - `endBalanceReal = endBalance / (1 + monthlyInflation)^(monthIndex + 1)`

## Compatibility Rules

- Keep persisted schema backward compatible wherever possible.
- Continue normalizing legacy `bucketMode: percent_residual -> percent_income`.
- `bucketMode` and `bucketValue` remain persisted for compatibility but are no longer user-driven inputs in current UI/engine flow.
- Keep `annualInflationRatePct` on state type/storage payload unless a versioned migration is explicitly introduced.
- Keep `optimizerSettings` persisted and normalized with safe defaults.
- Keep `optimizerMinPaymentMonthly` optional on accounts and normalize to `>= 0` or `undefined`.
- Keep onboarding metadata in separate localStorage key:
  - `wealth-trajectory-planner:onboarding:v1`
- Keep onboarding metadata out of planner export/import payloads.
- When adding account fields, provide defaults in:
  - `defaults.ts`
  - `storage.ts` normalization
  - UI create-account helper(s)
  - tests/fixtures

## Engineering Rules For Future Agents

Apply these principles explicitly in every change:

- `DRY`: do not duplicate business logic across UI and engine.
- `KISS`: prefer straightforward implementations over abstraction-heavy patterns.
- `YAGNI`: do not add features/speculation not required by accepted behavior.
- `SOLID`:
  - keep projection math separate from rendering concerns
  - isolate persistence/normalization from view logic
- `SLAP` (Single Level of Abstraction Principle):
  - keep functions focused at one abstraction level
  - split mixed UI+domain logic into helpers when needed
- `TSR` (Testability, Safety, Readability):
  - Testability: every behavior change should be covered by unit/component tests.
  - Safety: preserve data compatibility and avoid destructive state migrations.
  - Readability: prefer clear names and predictable control flow.

## Change Process Checklist

Before coding:

1. Confirm whether change belongs in UI only, engine only, or both.
2. Identify compatibility impact on persisted JSON/localStorage.
3. Identify test updates needed.

While coding:

1. Keep projection logic in `src/planner/projection.ts`.
2. Keep state/load/import normalization in `src/planner/storage.ts`.
3. Keep UI event handling in `src/App.tsx`.
4. Reuse existing helpers (`toNumber`, `clampPercent`, etc.).

After coding:

1. Run `npm run test:run`.
2. Run `npm run build`.
3. Update `README.md` if user-facing behavior changed.
4. If schema/behavior changed materially, update this `AGENTS.md`.

## Known UX/Behavior Expectations

- Account menu should render as a popover and close on:
  - same-button toggle
  - outside click
  - `Escape`
- Drag handle should be visually minimal (no handle border).
- Persistence controls belong at the bottom of the page.
- Warnings should be concise and deduplicated, not spammed per month.
- Guided tour should:
  - auto-open required sections/menu targets
  - allow editing highlighted controls
  - lock pointer interaction to highlighted target + tour panel
  - auto-create one starter event row if event-targeted steps need it

## File Map

- `src/App.tsx`: main UI and interaction orchestration
- `src/data/optimizer-phrases.json`: editable phrase list used by optimizer modal
- `src/onboarding/storage.ts`: onboarding localStorage state + terms/tour gating helpers
- `src/onboarding/tour.ts`: guided tour step catalog and metadata
- `src/planner/types.ts`: domain types/interfaces
- `src/planner/projection.ts`: simulation engine
- `src/planner/storage.ts`: load/save/import/export + normalization
- `src/planner/defaults.ts`: default state and seeded accounts
- `src/planner/validation.ts`: warning/guardrails
- `src/planner/*.test.ts`, `src/App.test.tsx`: regression coverage
