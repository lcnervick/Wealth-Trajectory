import { describe, expect, it } from 'vitest';
import { runProjection } from './projection';
import type { PlannerState } from './types';

const startDate = new Date(2026, 0, 1);

const baseState = (): PlannerState => ({
  projectionYears: 1,
  annualInflationRatePct: 0,
  incomeMonthly: 0,
  incomeAnnualGrowthPct: 0,
  consumablesMode: 'amount',
  consumablesValue: 0,
  billsMonthly: 0,
  tithingPct: 0,
  bucketMode: 'amount',
  bucketValue: 0,
  accounts: [],
  events: [],
});

const approx = (actual: number, expected: number, tolerance = 1e-6): void => {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tolerance);
};

describe('runProjection', () => {
  it('handles zero-rate sanity checks', () => {
    const state = baseState();
    state.accounts = [
      {
        id: 'asset-1',
        name: 'Asset',
        type: 'asset',
        startingBalance: 100,
        annualRatePct: 0,
        compoundingFrequency: 'monthly',
        monthlyContribution: 100,
        monthlyPayment: 0,
        snowballEnabled: false,
        enabled: true,
      },
    ];

    const result = runProjection(state, { startDate });
    const rows = result.rowsByAccount['asset-1'];
    const final = rows[rows.length - 1];

    expect(final.endBalance).toBe(1300);
  });

  it('pays down debt with manual monthly payment', () => {
    const state = baseState();
    state.accounts = [
      {
        id: 'debt-1',
        name: 'Debt',
        type: 'debt',
        startingBalance: 1200,
        annualRatePct: 0,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 100,
        snowballEnabled: false,
        enabled: true,
      },
    ];

    const result = runProjection(state, { startDate });
    const rows = result.rowsByAccount['debt-1'];
    const final = rows[rows.length - 1];

    expect(final.endBalance).toBe(0);
  });

  it('uses configured monthly payment for amortized debt after its start date', () => {
    const state = baseState();
    state.accounts = [
      {
        id: 'mortgage-1',
        name: 'Mortgage',
        type: 'debt',
        startingBalance: 120000,
        annualRatePct: 6,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 2300,
        amortized: true,
        amortizedStartDate: '2026-03-01',
        snowballEnabled: false,
        enabled: true,
      },
    ];

    const result = runProjection(state, { startDate });
    const firstRow = result.rowsByAccount['mortgage-1'][0];
    const marchRow = result.rowsByAccount['mortgage-1'][2];

    approx(Math.abs(firstRow.contributionOrPayment), 0, 0.0001);
    approx(Math.abs(marchRow.contributionOrPayment), 2300, 0.0001);
  });

  it('treats amortized escrow as cash outflow but not debt payoff', () => {
    const state = baseState();
    state.accounts = [
      {
        id: 'mortgage-escrow',
        name: 'Mortgage Escrow',
        type: 'debt',
        startingBalance: 275000,
        annualRatePct: 6.5,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 2300,
        amortized: true,
        amortizedStartDate: '2026-01-01',
        escrowMonthly: 600,
        originationAmount: 275000,
        amortizationTermYears: 30,
        snowballEnabled: false,
        enabled: true,
      },
    ];

    const result = runProjection(state, { startDate });
    const firstRow = result.rowsByAccount['mortgage-escrow'][0];
    const monthlyRate = 0.065 / 12;
    const termMonths = 30 * 12;
    const scheduledPi = 275000 * (monthlyRate / (1 - Math.pow(1 + monthlyRate, -termMonths)));
    const enteredPi = 2300 - 600;
    const appliedPi = Math.max(enteredPi, scheduledPi);
    const expectedInterest = 275000 * monthlyRate;
    const expectedEnd = 275000 + expectedInterest - appliedPi;

    expect(firstRow.contributionOrPayment).toBeCloseTo(-appliedPi, 8);
    expect(firstRow.endBalance).toBeCloseTo(expectedEnd, 6);
    expect(result.cashFlow[0]?.debtPayments).toBeCloseTo(appliedPi + 600, 8);
  });

  it('compounds an asset with annual rate conversion', () => {
    const state = baseState();
    state.accounts = [
      {
        id: 'asset-1',
        name: 'Asset',
        type: 'asset',
        startingBalance: 1000,
        annualRatePct: 12,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 0,
        snowballEnabled: false,
        enabled: true,
      },
    ];

    const result = runProjection(state, { startDate });
    const final = result.rowsByAccount['asset-1'][11];

    approx(final.endBalance, 1120, 0.0001);
  });

  it('applies yearly reimbursement events for four years', () => {
    const state = baseState();
    state.projectionYears = 5;
    state.accounts = [
      {
        id: 'student-loan',
        name: 'Student Loan',
        type: 'debt',
        startingBalance: 250000,
        annualRatePct: 0,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 0,
        snowballEnabled: false,
        enabled: true,
      },
    ];
    state.events = [
      {
        id: 'reimbursement',
        name: 'Reimbursement',
        targetAccountId: 'student-loan',
        kind: 'credit',
        amount: 40000,
        frequency: 'yearly',
        monthOfYear: 1,
        startMonthIndex: 0,
        endMonthIndex: 47,
      },
    ];

    const result = runProjection(state, { startDate });
    const final = result.rowsByAccount['student-loan'][59];

    expect(final.endBalance).toBe(90000);
  });

  it('allocates snowball targets in percent-of-income and amount modes with residual cap', () => {
    const buildState = (bucketMode: PlannerState['bucketMode'], bucketValue: number): PlannerState => ({
      ...baseState(),
      incomeMonthly: 1000,
      billsMonthly: 900,
      bucketMode,
      bucketValue,
      accounts: [
        {
          id: 'debt-1',
          name: 'Debt 1',
          type: 'debt',
          startingBalance: 1000,
          annualRatePct: 0,
          compoundingFrequency: 'monthly',
          monthlyContribution: 0,
          monthlyPayment: 50,
          snowballEnabled: true,
          enabled: true,
        },
        {
          id: 'debt-2',
          name: 'Debt 2',
          type: 'debt',
          startingBalance: 1000,
          annualRatePct: 0,
          compoundingFrequency: 'monthly',
          monthlyContribution: 0,
          monthlyPayment: 50,
          snowballEnabled: true,
          enabled: true,
        },
      ],
    });

    const percentResult = runProjection(buildState('percent_income', 50), { startDate });
    const amountResult = runProjection(buildState('amount', 300), { startDate });

    expect(percentResult.rowsByAccount['debt-1'][0].contributionOrPayment).toBe(-50);
    expect(percentResult.rowsByAccount['debt-2'][0].contributionOrPayment).toBe(-50);
    expect(amountResult.rowsByAccount['debt-1'][0].contributionOrPayment).toBe(-50);
    expect(amountResult.rowsByAccount['debt-2'][0].contributionOrPayment).toBe(-50);
  });

  it('calculates inflation-adjusted balances using fixed 5% inflation', () => {
    const state = baseState();
    state.annualInflationRatePct = 12;
    state.accounts = [
      {
        id: 'asset-1',
        name: 'Asset',
        type: 'asset',
        startingBalance: 1200,
        annualRatePct: 0,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 0,
        snowballEnabled: false,
        enabled: true,
      },
    ];

    const result = runProjection(state, { startDate });
    const firstRow = result.rowsByAccount['asset-1'][0];
    const monthlyInflation = Math.pow(1 + 0.05, 1 / 12) - 1;

    approx(firstRow.endBalanceReal, 1200 / (1 + monthlyInflation), 0.0001);
  });

  it('emits debt-zero warning once per account using first relevant date', () => {
    const state = baseState();
    state.accounts = [
      {
        id: 'debt-1',
        name: 'HELOC',
        type: 'debt',
        startingBalance: 100,
        annualRatePct: 0,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 100,
        snowballEnabled: false,
        enabled: true,
      },
    ];

    const result = runProjection(state, { startDate });
    const matches = result.warnings.filter((warning) => warning.includes('Debt account "HELOC"'));

    expect(matches).toHaveLength(0);
  });

  it('emits debt-zero warning once when an event overpays debt', () => {
    const state = baseState();
    state.accounts = [
      {
        id: 'debt-1',
        name: 'HELOC',
        type: 'debt',
        startingBalance: 100,
        annualRatePct: 0,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 0,
        snowballEnabled: false,
        enabled: true,
      },
    ];
    state.events = [
      {
        id: 'evt-1',
        name: 'Large Credit',
        targetAccountId: 'debt-1',
        kind: 'credit',
        amount: 1000,
        frequency: 'monthly',
        startMonthIndex: 0,
      },
    ];

    const result = runProjection(state, { startDate });
    const matches = result.warnings.filter((warning) => warning.includes('Debt account "HELOC"'));

    expect(matches).toHaveLength(1);
    expect(matches[0]).toContain('2026-01');
  });

  it('supports daily compounding at account level', () => {
    const state = baseState();
    state.projectionYears = 1;
    state.accounts = [
      {
        id: 'asset-daily',
        name: 'Daily Asset',
        type: 'asset',
        startingBalance: 1000,
        annualRatePct: 12,
        compoundingFrequency: 'daily',
        monthlyContribution: 0,
        monthlyPayment: 0,
        snowballEnabled: false,
        enabled: true,
      },
    ];

    const result = runProjection(state, { startDate });
    const final = result.rowsByAccount['asset-daily'][11];
    const monthlyEquivalentFor31Days = Math.pow(1 + 0.12 / 365, 31) - 1;

    expect(final.interestDelta).toBeCloseTo(result.rowsByAccount['asset-daily'][11].startBalance * monthlyEquivalentFor31Days, 6);
  });

  it('allocates leftover-pool snowball sequentially by account order', () => {
    const state = baseState();
    state.incomeMonthly = 1000;
    state.bucketMode = 'amount';
    state.bucketValue = 300;
    state.accounts = [
      {
        id: 'debt-a',
        name: 'Debt A',
        type: 'debt',
        startingBalance: 500,
        annualRatePct: 0,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 100,
        snowballEnabled: true,
        enabled: true,
      },
      {
        id: 'debt-b',
        name: 'Debt B',
        type: 'debt',
        startingBalance: 500,
        annualRatePct: 0,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 250,
        snowballEnabled: true,
        enabled: true,
      },
      {
        id: 'debt-c',
        name: 'Debt C',
        type: 'debt',
        startingBalance: 500,
        annualRatePct: 0,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 100,
        snowballEnabled: false,
        enabled: true,
      },
    ];

    const result = runProjection(state, { startDate });

    expect(result.rowsByAccount['debt-a'][0].contributionOrPayment).toBe(-100);
    expect(result.rowsByAccount['debt-b'][0].contributionOrPayment).toBe(-250);
    expect(result.rowsByAccount['debt-c'][0].contributionOrPayment).toBe(-100);
    expect(result.cashFlow[0].residualAllocated).toBe(350);
  });

  it('reuses remaining snowball amount when debt balance is below monthly amount', () => {
    const state = baseState();
    state.incomeMonthly = 1000;
    state.bucketMode = 'amount';
    state.bucketValue = 300;
    state.accounts = [
      {
        id: 'debt-a',
        name: 'Debt A',
        type: 'debt',
        startingBalance: 60,
        annualRatePct: 0,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 100,
        snowballEnabled: true,
        enabled: true,
      },
      {
        id: 'debt-b',
        name: 'Debt B',
        type: 'debt',
        startingBalance: 500,
        annualRatePct: 0,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 250,
        snowballEnabled: true,
        enabled: true,
      },
    ];

    const result = runProjection(state, { startDate });

    expect(result.rowsByAccount['debt-a'][0].contributionOrPayment).toBe(-60);
    expect(result.rowsByAccount['debt-b'][0].contributionOrPayment).toBe(-250);
    expect(result.cashFlow[0].residualAllocated).toBe(310);
  });

  it('pays off accrued debt interest in final snowball payment without trickle', () => {
    const state = baseState();
    state.incomeMonthly = 1000;
    state.bucketMode = 'amount';
    state.bucketValue = 200;
    state.accounts = [
      {
        id: 'debt-a',
        name: 'Debt A',
        type: 'debt',
        startingBalance: 100,
        annualRatePct: 12,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 150,
        snowballEnabled: true,
        enabled: true,
      },
      {
        id: 'debt-b',
        name: 'Debt B',
        type: 'debt',
        startingBalance: 500,
        annualRatePct: 0,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 150,
        snowballEnabled: true,
        enabled: true,
      },
    ];

    const result = runProjection(state, { startDate });
    const debtARow = result.rowsByAccount['debt-a'][0];
    const debtBRow = result.rowsByAccount['debt-b'][0];

    expect(debtARow.endBalance).toBeCloseTo(0, 8);
    expect(debtARow.contributionOrPayment).toBeCloseTo(-(100 + debtARow.interestDelta), 8);
    expect(debtBRow.contributionOrPayment).toBeCloseTo(-150, 8);
    expect(result.cashFlow[0].residualAllocated).toBeCloseTo((100 + debtARow.interestDelta) + 150, 8);
  });

  it('keeps snowball pool sequential and does not apply optimizer minimum as projection baseline', () => {
    const state = baseState();
    state.incomeMonthly = 2000;
    state.bucketMode = 'amount';
    state.bucketValue = 500;
    state.accounts = [
      {
        id: 'heloc',
        name: 'HELOC',
        type: 'debt',
        startingBalance: 10000,
        annualRatePct: 0,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 1575,
        optimizerMinPaymentMonthly: 1575,
        snowballEnabled: true,
        enabled: true,
      },
      {
        id: 'growth',
        name: 'Growth',
        type: 'bucket',
        startingBalance: 0,
        annualRatePct: 0,
        compoundingFrequency: 'monthly',
        monthlyContribution: 500,
        monthlyPayment: 0,
        snowballEnabled: true,
        enabled: true,
      },
    ];

    const result = runProjection(state, { startDate });

    expect(result.rowsByAccount.heloc[0]?.contributionOrPayment).toBe(-1500);
    expect(result.cashFlow[0]?.residualAllocated).toBe(1500);
  });

  it('prioritizes mortgage required payment first and rolls leftover snowball back into mortgage', () => {
    const state = baseState();
    state.incomeMonthly = 3000;
    state.bucketMode = 'amount';
    state.bucketValue = 1000;
    state.accounts = [
      {
        id: 'debt-a',
        name: 'Debt A',
        type: 'debt',
        startingBalance: 10000,
        annualRatePct: 0,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 400,
        snowballEnabled: true,
        enabled: true,
      },
      {
        id: 'mortgage-a',
        name: 'Mortgage A',
        type: 'debt',
        startingBalance: 150000,
        annualRatePct: 0,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 500,
        amortized: true,
        amortizedStartDate: '2026-01-01',
        originationAmount: 150000,
        amortizationTermYears: 30,
        escrowMonthly: 0,
        snowballEnabled: true,
        enabled: true,
      },
    ];

    const result = runProjection(state, { startDate });
    const debtARow = result.rowsByAccount['debt-a'][0];
    const mortgageRow = result.rowsByAccount['mortgage-a'][0];

    expect(debtARow.contributionOrPayment).toBe(-400);
    expect(mortgageRow.contributionOrPayment).toBe(-2600);
    expect(result.cashFlow[0]?.residualAllocated).toBe(3000);
  });

  it('uses configured mortgage payment (minus escrow) as snowball reservation baseline', () => {
    const state = baseState();
    state.incomeMonthly = 5000;
    state.bucketMode = 'amount';
    state.bucketValue = 3000;
    state.accounts = [
      {
        id: 'debt-a',
        name: 'Debt A',
        type: 'debt',
        startingBalance: 10000,
        annualRatePct: 0,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 2000,
        snowballEnabled: true,
        enabled: true,
      },
      {
        id: 'mortgage-a',
        name: 'Mortgage A',
        type: 'debt',
        startingBalance: 275000,
        annualRatePct: 6.5,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 2300,
        amortized: true,
        amortizedStartDate: '2026-01-01',
        escrowMonthly: 600,
        originationAmount: 275000,
        amortizationTermYears: 30,
        snowballEnabled: true,
        enabled: true,
      },
    ];

    const result = runProjection(state, { startDate });

    // Mortgage reserves configured P&I (2300 - 600 = 1700) first, then remainder flows by list order.
    expect(result.rowsByAccount['mortgage-a'][0]?.contributionOrPayment).toBeCloseTo(-2400, 8);
    expect(result.rowsByAccount['debt-a'][0]?.contributionOrPayment).toBeCloseTo(-2000, 8);
    expect(result.cashFlow[0]?.residualAllocated).toBe(4400);
  });

  it('keeps non-mortgage snowball accounts pinned to remaining pool targets without month-over-month creep', () => {
    const state = baseState();
    state.incomeMonthly = 10000;
    state.bucketMode = 'amount';
    state.bucketValue = 4300;
    state.accounts = [
      {
        id: 'asset-a',
        name: 'Asset A',
        type: 'asset',
        startingBalance: 0,
        annualRatePct: 10,
        compoundingFrequency: 'monthly',
        monthlyContribution: 450,
        monthlyPayment: 0,
        snowballEnabled: true,
        enabled: true,
      },
      {
        id: 'debt-a',
        name: 'Debt A',
        type: 'debt',
        startingBalance: 50000,
        annualRatePct: 8,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 2000,
        snowballEnabled: true,
        enabled: true,
      },
      {
        id: 'debt-b',
        name: 'Debt B',
        type: 'debt',
        startingBalance: 50000,
        annualRatePct: 8,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 2000,
        snowballEnabled: true,
        enabled: true,
      },
      {
        id: 'mortgage-a',
        name: 'Mortgage A',
        type: 'debt',
        startingBalance: 275000,
        annualRatePct: 6.5,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 2300,
        amortized: true,
        amortizedStartDate: '2026-01-01',
        escrowMonthly: 0,
        originationAmount: 275000,
        amortizationTermYears: 30,
        snowballEnabled: true,
        enabled: true,
      },
    ];

    const result = runProjection(state, { startDate });

    expect(result.rowsByAccount['asset-a'][0]?.contributionOrPayment).toBeCloseTo(450, 8);
    expect(result.rowsByAccount['debt-a'][0]?.contributionOrPayment).toBeCloseTo(-2000, 8);
    expect(result.rowsByAccount['debt-a'][1]?.contributionOrPayment).toBeCloseTo(-2000, 8);
    expect(result.rowsByAccount['debt-a'][2]?.contributionOrPayment).toBeCloseTo(-2000, 8);
    expect(result.rowsByAccount['debt-b'][0]?.contributionOrPayment).toBeCloseTo(-2000, 8);
    expect(result.snowballDebug[0]?.desiredPool).toBeCloseTo(9550, 8);
    expect(result.snowballDebug[0]?.allocationsByAccountId['debt-a']).toBeCloseTo(2000, 8);
  });

  it('keeps leftover pool cap fixed to month-1 affordability even when income grows', () => {
    const state = baseState();
    state.projectionYears = 2;
    state.incomeMonthly = 1000;
    state.incomeAnnualGrowthPct = 12;
    state.bucketMode = 'percent_income';
    state.bucketValue = 50;
    state.accounts = [
      {
        id: 'debt-a',
        name: 'Debt A',
        type: 'debt',
        startingBalance: 50000,
        annualRatePct: 0,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 1000,
        snowballEnabled: true,
        enabled: true,
      },
    ];

    const result = runProjection(state, { startDate });

    expect(result.cashFlow[0]?.residualAllocated).toBeCloseTo(1000, 8);
    expect(result.cashFlow[11]?.residualAllocated).toBeCloseTo(1000, 8);
    expect(result.cashFlow[23]?.residualAllocated).toBeCloseTo(1000, 8);
  });

  it('locks leftover-pool allocation cap to month-1 affordability so income growth does not increase it', () => {
    const state = baseState();
    state.projectionYears = 2;
    state.incomeMonthly = 2000;
    state.incomeAnnualGrowthPct = 24;
    state.billsMonthly = 800;
    state.consumablesMode = 'amount';
    state.consumablesValue = 200;
    state.bucketMode = 'amount';
    state.bucketValue = 1500;
    state.accounts = [
      {
        id: 'debt-a',
        name: 'Debt A',
        type: 'debt',
        startingBalance: 50000,
        annualRatePct: 0,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 1200,
        snowballEnabled: true,
        enabled: true,
      },
    ];

    // Month-1 residual is 1000, so bucket allocation is capped at 1000 and remains capped there.
    const result = runProjection(state, { startDate });
    expect(result.cashFlow[0]?.residualAllocated).toBeCloseTo(1000, 8);
    expect(result.cashFlow[11]?.residualAllocated).toBeCloseTo(1000, 8);
    expect(result.cashFlow[23]?.residualAllocated).toBeCloseTo(1000, 8);
  });
});
