# Wealth Trajectory Planner

Single-page planner for projecting debt, assets, and cash-flow behavior month by month.

## What The App Does

The app runs a monthly simulation over a selected horizon (default 5 years) and shows:

- End-of-horizon balances for each enabled account.
- Inflation-adjusted values (`Real`) using fixed 5% annual inflation.
- Per-month account rows:
  - start balance
  - interest delta
  - contribution/payment delta
  - scheduled event delta
- end balance
- end real balance

This is a planning tool, not tax/legal/investment advice.

On first launch for new users, the app now requires accepting a plain-language terms notice, then starts a guided setup tour.

## Core Features

- React + Vite + TypeScript + Tailwind.
- Single-page workflow with live recalculation.
- Local persistence (`localStorage`) plus JSON export/import.
- Flexible account model (`debt`, `asset`, `bucket`).
- Per-account compounding mode: `monthly` or `daily`.
- Optional debt amortization timing mode with start-date control.
- Optional amortized-loan escrow field.
- Optional amortization origination + term fields.
- Unified monthly amount field (mapped to payment for debts, contribution for non-debts).
- Leftover-pool-driven snowballing for selected debt accounts.
- Account row reordering (drag handle + move up/down actions).
- Hybrid deep optimizer preview (`Optimization Level 0..100`) with apply + single-snapshot undo.
- Scheduled events (`monthly`, `yearly`, `one_time`) for reimbursements/lump sums.
- End-balance cards that filter the detailed monthly table.
- Mortgage-selected account table adds `Interest Paid` and `Principal Paid` columns.
- First-run onboarding:
  - mandatory terms acceptance modal for new users
  - guided spotlight tour with Next/Back, Skip, and step counter
  - `Take Tour` button in header to relaunch anytime

## Quick Start

```bash
npm install
npm run dev
```

Optional:

```bash
npm run test:run
npm run build
```

## How To Use

### 1) Set Cash Flow Inputs

Configure:

- `Monthly Income`
- `Annual Income Growth %`
- `Monthly Bills`
- `Tithing %`
- `Consumables` value + mode toggle (`$` or `%`)
- Read-only allocation cards:
  - `Mortgage Amount`
  - `Asset Contributions`
  - `Left For Snowball`

Mode toggles auto-convert the current value using monthly income at the time of switch.

- `%` conversion is rounded to the nearest hundredth.
- `$` conversion is floored to the nearest whole dollar.

Base leftover is calculated as:

- `monthly income - tithing - monthly bills - consumables`

The cards then show projection-derived usage:

- Mortgage reserve/cash-out amount
- Asset/bucket contribution total
- Dynamic pool allocated to debt snowball

### Onboarding and Tour

- New users see a mandatory terms agreement before using the planner.
- After acceptance, a guided tour starts automatically.
- During tour mode:
  - only the highlighted field and tour controls are interactive
  - the rest of the UI is dimmed/blurred
  - you can type directly into highlighted inputs before moving to next step
- Tour controls:
  - `Back`
  - `Next` / `Finish`
  - `Skip Tour`
- Step counter appears at the bottom of the tour panel.
- `Take Tour` in the top-right header relaunches the walkthrough any time.

### 2) Configure Accounts

Each account row contains:

- name
- current balance
- annual rate
- monthly amount
- min amount (all account rows)
- badges for type, snowball, disabled status, and mortgage (when enabled)

Open the vertical kebab menu for:

- type (`debt`, `asset`, `bucket`)
- compounding (`monthly`, `daily`)
- mortgage toggle (debt only)
- amortization start date (shown when amortized is enabled)
- escrow monthly (shown when amortized is enabled)
- origination amount (shown when amortized is enabled)
- term years (shown when amortized is enabled)
- enabled toggle
- snowball toggle (debt only)
- move up/down
- delete

Use the Accounts header controls for:

- `Optimize`: runs a deep hybrid search and opens a slider preview.
- `Apply`: commits selected candidate monthly amount settings.
- `Undo`: restores the most recent pre-apply snapshot.

Optimizer details:

- Slider = `Optimization Level` where:
  - `0` = lowest end-net-worth candidate found
  - `100` = highest end-net-worth candidate found
- Optimizer keeps debt order exactly as listed and optimizes monthly amounts only.
- Non-debt optimization focuses on contribution splits/percentages across asset and bucket accounts.
- Optimized monthly amounts are rebalanced to the post-mortgage leftover pool so previews avoid unrealistic target values.
- Optimizer enforces non-zero allocation to each enabled non-mortgage account when pool size allows it.
- The optimizer builds 25 candidate points, then orders them by end net worth for the slider.
- While sliding, account rows update live so you can inspect monthly amounts/settings before applying.
- `Cancel` restores the exact pre-optimize snapshot.
- Ranking objective = highest time-weighted net worth (earlier gains are weighted higher).
- Additional metrics include debt/asset end totals, two simple 1-10 scores, and debt-free month.
- Search uses a two-phase approach:
  - fast surrogate phase with aggregated growth pool
  - full-model split-back and local refinement before final candidate ranking
- Only enabled accounts are changed; disabled accounts remain in place and unchanged.
- Accounts support `Min Amount` to enforce an optimization baseline:
  - during optimization (floor constraint)
  - real projection uses configured monthly amounts + snowball pool math only
  - Set this inline on the account row.
- For amortized debts, optimizer floor is escrow-aware so escrow cash flow remains included in leftover math.
- Optimizer amount moves use `$50` steps to keep runtime practical.
- During optimize, the UI shows a modal overlay with:
  - a fixed 7.5-second countdown status bar
  - exactly 3 randomly selected funny money phrases, changing every 2.5 seconds
- Phrase source is editable JSON: `src/data/optimizer-phrases.json` (20 starter phrases included).

### 3) Configure Events

Use Scheduled Events for reimbursements, bonuses, lump-sum payments, or one-off costs.

- `credit` lowers debt balances, raises asset/bucket balances
- `debit` raises debt balances, lowers asset/bucket balances
- yearly events support `monthOfYear`
- recurring events use `Start After (Months)` + `For (Months/Years)`
- one-time events use `Occurs After (Months)`

### 4) Read Results

- End Balances card block includes the projection years control in its header.
- Click a card to filter the monthly table/metrics to one account.
- `End` is nominal value.
- `End Real` adjusts nominal value for fixed 5% annual inflation:
  - `endBalanceReal = endBalance / (1 + monthlyInflation)^(monthIndex+1)`
  - `monthlyInflation = (1 + 0.05)^(1/12) - 1`
- `Show Snowball Debug` in Account Metrics reveals monthly pool target, pool allocated/remaining, mortgage reserve/extra, and per-account funded vs target values.

### 5) Persist / Share

- State autosaves after edits.
- `Export JSON` downloads full planner state.
- `Import JSON` restores full state.
- Legacy imports with `bucketMode: percent_residual` are normalized to `percent_income`.

## Snowball Logic (Important)

When a debt account is snowball-enabled:

- The leftover pool (`income - tithing - bills - consumables`) becomes the max dynamic snowball pool.
- Snowball allocation is capped by initial affordability, so annual income growth does not raise snowball allocation automatically.
- Snowball debt accounts are processed in current list order.
- Snowball allocates each debt account’s monthly amount until pool is exhausted.
- Mortgage accounts are special: their required payment is reserved first each month, regardless of list position.
- Mortgage required payment baseline comes from the configured monthly mortgage payment (minus escrow).
- After other snowball allocations, any leftover pool is added back to mortgage as extra principal.
- Debt accounts at `0` are skipped.
- If debt balance is less than monthly amount, only remaining balance is applied, and leftover pool continues to next snowball account.

Non-snowball accounts keep their normal monthly amount behavior.

## Example Configurations

### 1) Debt Avalanche / Snowball Hybrid

- Set multiple debt accounts to `snowballEnabled=true`.
- Order by your payoff strategy (smallest balance first, highest APR first, etc.).
- Tune `Consumables` to change leftover pool size.

### 2) Reimbursement Program Modeling

- Add student loan as debt.
- Add yearly `credit` event (e.g., `40000`) with a bounded window (e.g., first 48 months).
- Optionally add temporary bridge-financing account/events.

### 3) Asset-First Compounding

- Keep debt accounts non-snowball with minimum monthly payments.
- Keep higher fixed monthly amounts on growth accounts.
- Set `Growth Assets` and `Inflation Shield` as non-debt accounts with their own rates.

### 4) Business Reinvestment / Opportunity Bucket

- Use a `bucket` account such as `Income Expansion`.
- Keep annual rate at `0` if it is a pass-through allocation bucket.
- Add one-time debits for project spend and credits for expected paybacks.

## Notes

- Inflation is fixed at 5% in engine calculations (input hidden).
- Debt balances are stored as positive owed amounts and floored at `0`.
- Amortized debt mode uses your configured monthly payment and starts that payment at the configured start date.
- Amortized debt baseline payment is computed from:
  - `originationAmount`
  - `amortizationTermYears`
  - APR (standard monthly rate: `APR / 12`)
- For amortized debt:
  - `enteredPI = monthlyPayment - escrowMonthly`
  - `extraPrincipal = max(0, enteredPI - scheduledPI)`
  - balance-reducing payment = `scheduledPI + extraPrincipal`
  - total cash out = `balance-reducing payment + escrowMonthly`
  - escrow is not applied to principal/interest.
- Warning spam is deduplicated; debt-zero warning appears only for the first relevant overpay event date.
- `bucketMode` and `bucketValue` are retained in saved state for backward compatibility, but current projection math derives pool from leftover cash flow.
- `Debt Exposure Score` (1-10): simple relative score where 10 means less debt hanging around over time.
- `Asset Growth Score` (1-10): simple relative score where 10 means stronger asset buildup over time.
  - These scores are relative to the current optimizer candidate set, not universal grades.

## Code Map

- `src/App.tsx` - UI composition and interactions
- `src/planner/types.ts` - public planner types
- `src/planner/projection.ts` - monthly projection engine
- `src/planner/storage.ts` - load/save/import/export + normalization
- `src/planner/defaults.ts` - initial template state
- `src/planner/validation.ts` - input/state guardrails
- `src/*.test.tsx` and `src/planner/*.test.ts` - UI and engine tests
