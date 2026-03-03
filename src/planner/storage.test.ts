import { describe, expect, it } from 'vitest';
import { exportPlannerState, importPlannerState, importPlannerStateWithReport } from './storage';
import { HARD_LIMITS } from './limits';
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
  bucketMode: 'percent_income',
  bucketValue: 50,
  optimizerSettings: {
    amountStep: 50,
    runtimeBudgetMs: 7000,
    objectiveMode: 'time_weighted_net_worth',
    residualPolicy: 'disallow_negative',
    bucketTargetMode: 'fixed',
  },
  accounts: [
    {
      id: 'acc-1',
      name: 'Student Loan',
      type: 'debt',
      startingBalance: 250000,
      annualRatePct: 7,
      compoundingFrequency: 'monthly',
      monthlyContribution: 0,
      monthlyPayment: 1575,
      optimizerMinPaymentMonthly: 1575,
      amortized: false,
      amortizedStartDate: undefined,
      escrowMonthly: 0,
      originationAmount: 250000,
      amortizationTermYears: 30,
      snowballEnabled: false,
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
      oneTimeMonthIndex: undefined,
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

  it('normalizes legacy percent_residual bucket mode on import', () => {
    const raw = JSON.stringify({
      schemaVersion: 1,
      state: {
        ...sampleState,
        bucketMode: 'percent_residual',
      },
    });

    const imported = importPlannerState(raw);

    expect(imported.bucketMode).toBe('percent_income');
  });

  it('defaults missing compounding and snowball settings on import', () => {
    const legacy = {
      ...sampleState,
      accounts: sampleState.accounts.map((account) => {
        const clone: Record<string, unknown> = { ...account };
        delete clone.compoundingFrequency;
        delete clone.snowballEnabled;
        return clone;
      }),
    };

    const raw = JSON.stringify({
      schemaVersion: 1,
      state: legacy,
    });

    const imported = importPlannerState(raw);
    expect(imported.accounts[0].compoundingFrequency).toBe('monthly');
    expect(imported.accounts[0].snowballEnabled).toBe(false);
  });

  it('normalizes optimizer settings and account floor defaults on import', () => {
    const raw = JSON.stringify({
      schemaVersion: 1,
      state: {
        ...sampleState,
        optimizerSettings: {
          amountStep: -10,
          runtimeBudgetMs: 10,
        },
        accounts: sampleState.accounts.map((account) => ({
          ...account,
          optimizerMinPaymentMonthly: -100,
        })),
      },
    });

    const imported = importPlannerState(raw);
    expect(imported.optimizerSettings?.amountStep).toBe(50);
    expect(imported.optimizerSettings?.runtimeBudgetMs).toBe(500);
    expect(imported.accounts[0].optimizerMinPaymentMonthly).toBe(0);
  });

  it('clamps unsafe ranges and reports adjustments on import', () => {
    const raw = JSON.stringify({
      schemaVersion: 1,
      state: {
        ...sampleState,
        projectionYears: 9999,
        incomeMonthly: 9_999_999_999,
        accounts: Array.from({ length: HARD_LIMITS.maxAccounts + 2 }, (_, index) => ({
          ...sampleState.accounts[0],
          id: `acc-${index}`,
          name: `Account ${index}`,
          annualRatePct: 9999,
        })),
      },
    });

    const imported = importPlannerStateWithReport(raw);
    expect(imported.state.projectionYears).toBe(HARD_LIMITS.maxProjectionYears);
    expect(imported.state.incomeMonthly).toBe(HARD_LIMITS.maxAbsMoney);
    expect(imported.state.accounts.length).toBe(HARD_LIMITS.maxAccounts);
    expect(imported.state.accounts[0].annualRatePct).toBe(HARD_LIMITS.maxAbsRatePct);
    expect(imported.notices.length).toBeGreaterThan(0);
  });

  it('rejects oversized import payloads', () => {
    const oversized = 'x'.repeat(HARD_LIMITS.maxImportBytes + 1);
    expect(() => importPlannerStateWithReport(oversized)).toThrow(/too large/i);
  });
});
