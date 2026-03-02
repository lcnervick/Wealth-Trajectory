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
- Growth-bucket-driven snowballing for selected accounts.
- Account row reordering (drag handle + move up/down actions).
- Hybrid deep optimizer preview (`Debt Priority 0..100`) with apply + single-snapshot undo.
- Scheduled events (`monthly`, `yearly`, `one_time`) for reimbursements/lump sums.
- End-balance cards that filter the detailed monthly table.
- Mortgage-selected account table adds `Interest Paid` and `Principal Paid` columns.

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
- `Growth Bucket` value + mode toggle (`$` or `%`)

Mode toggles auto-convert the current value using monthly income at the time of switch.

- `%` conversion is rounded to the nearest hundredth.
- `$` conversion is floored to the nearest whole dollar.

Each of those rows also has `Auto-Calc`, which sets the selected input to:

- `monthly income - tithing - monthly bills - other row dollar amount`

`Other row dollar amount` is always treated in dollars (converted from `%` when needed).

### 2) Configure Accounts

Each account row contains:

- name
- current balance
- annual rate
- monthly amount
- optimizer min payment (debt rows)

Open the vertical kebab menu for:

- type (`debt`, `asset`, `bucket`)
- compounding (`monthly`, `daily`)
- mortgage toggle (debt only)
- amortization start date (shown when amortized is enabled)
- escrow monthly (shown when amortized is enabled)
- origination amount (shown when amortized is enabled)
- term years (shown when amortized is enabled)
- enabled toggle
- snowball toggle
- move up/down
- delete

Use the Accounts header controls for:

- `Optimize`: runs a deep hybrid search and opens a slider preview.
- `Apply`: commits selected candidate order/snowball/monthly amount settings.
- `Undo`: restores the most recent pre-apply snapshot.

Optimizer details:

- Slider = `Optimization Level` where:
  - `0` = lowest end-net-worth candidate found
  - `100` = highest end-net-worth candidate found
- The optimizer builds 25 candidate points, then orders them by end net worth for the slider.
- While sliding, account rows update live so you can inspect monthly amounts, ordering, and settings before applying.
- `Cancel` restores the exact pre-optimize snapshot.
- Ranking objective = highest time-weighted net worth (earlier gains are weighted higher).
- Additional metrics include debt/asset end totals, two simple 1-10 scores, and debt-free month.
- Search uses a two-phase approach:
  - fast surrogate phase with aggregated growth pool
  - full-model split-back and local refinement before final candidate ranking
- Only enabled accounts are changed; disabled accounts remain in place and unchanged.
- Debt accounts support `Min Payment` to enforce a baseline payment:
  - during optimization (floor constraint)
  - real projection uses configured monthly amounts + snowball pool math only
  - You can set this inline on debt rows or in the account menu.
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

### 5) Persist / Share

- State autosaves after edits.
- `Export JSON` downloads full planner state.
- `Import JSON` restores full state.
- Legacy imports with `bucketMode: percent_residual` are normalized to `percent_income`.

## Snowball Logic (Important)

When an account is snowball-enabled:

- Growth bucket becomes the monthly snowball pool.
- Accounts are processed in current list order.
- Snowball allocates each account’s monthly amount until pool is exhausted.
- Debt accounts at `0` are skipped.
- If debt balance is less than monthly amount, only remaining balance is applied, and leftover pool continues to next snowball account.

Non-snowball accounts keep their normal monthly amount behavior.

## Example Configurations

### 1) Debt Avalanche / Snowball Hybrid

- Set multiple debt accounts to `snowballEnabled=true`.
- Order by your payoff strategy (smallest balance first, highest APR first, etc.).
- Set growth bucket to a fixed `$` amount.

### 2) Reimbursement Program Modeling

- Add student loan as debt.
- Add yearly `credit` event (e.g., `40000`) with a bounded window (e.g., first 48 months).
- Optionally add temporary bridge-financing account/events.

### 3) Asset-First Compounding

- Keep debt accounts non-snowball with minimum monthly payments.
- Use growth bucket as `% of income`.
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
