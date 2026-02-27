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
- Unified monthly amount field (mapped to payment for debts, contribution for non-debts).
- Growth-bucket-driven snowballing for selected accounts.
- Account row reordering (drag handle + move up/down actions).
- Scheduled events (`monthly`, `yearly`, `one_time`) for reimbursements/lump sums.
- End-balance cards that filter the detailed monthly table.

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

### 2) Configure Accounts

Each account row contains:

- name
- starting balance
- annual rate
- monthly amount

Open the vertical kebab menu for:

- type (`debt`, `asset`, `bucket`)
- compounding (`monthly`, `daily`)
- enabled toggle
- snowball toggle
- move up/down
- delete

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
- Warning spam is deduplicated; debt-zero warning appears only for the first relevant overpay event date.

## Code Map

- `src/App.tsx` - UI composition and interactions
- `src/planner/types.ts` - public planner types
- `src/planner/projection.ts` - monthly projection engine
- `src/planner/storage.ts` - load/save/import/export + normalization
- `src/planner/defaults.ts` - initial template state
- `src/planner/validation.ts` - input/state guardrails
- `src/*.test.tsx` and `src/planner/*.test.ts` - UI and engine tests
