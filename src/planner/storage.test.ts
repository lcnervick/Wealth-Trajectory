import { describe, expect, it } from 'vitest';
import { exportPlannerState, importPlannerState } from './storage';
import type { PlannerState } from './types';

const sampleState: PlannerState = {
  projectionYears: 5,
  annualInflationRatePct: 3,
  incomeMonthly: 10000,
  incomeAnnualGrowthPct: 2,
  consumablesMode: 'amount',
  consumablesValue: 3000,
  billsMonthly: 2200,
  tithingPct: 10,
  bucketMode: 'percent_residual',
  bucketValue: 50,
  accounts: [
    {
      id: 'acc-1',
      name: 'Student Loan',
      type: 'debt',
      startingBalance: 250000,
      annualRatePct: 7,
      monthlyContribution: 0,
      monthlyPayment: 1575,
      enabled: true,
    },
  ],
  events: [
    {
      id: 'evt-1',
      name: 'Reimbursement',
      targetAccountId: 'acc-1',
      kind: 'credit',
      amount: 40000,
      frequency: 'yearly',
      monthOfYear: 12,
      startMonthIndex: 0,
      endMonthIndex: 47,
    },
  ],
};

describe('storage import/export', () => {
  it('round-trips planner state JSON', () => {
    const exported = exportPlannerState(sampleState);
    const imported = importPlannerState(exported);

    expect(imported).toEqual(sampleState);
  });
});
