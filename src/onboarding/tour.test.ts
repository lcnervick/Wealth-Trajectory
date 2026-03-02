import { describe, expect, it } from 'vitest';
import type { Account } from '../planner/types';
import { buildTourSteps } from './tour';

const debtAccount: Account = {
  id: 'debt-1',
  name: 'Debt',
  type: 'debt',
  startingBalance: 1000,
  annualRatePct: 6,
  compoundingFrequency: 'monthly',
  monthlyContribution: 0,
  monthlyPayment: 100,
  optimizerMinPaymentMonthly: 100,
  amortized: false,
  amortizedStartDate: undefined,
  escrowMonthly: 0,
  originationAmount: 1000,
  amortizationTermYears: 30,
  snowballEnabled: true,
  enabled: true,
};

const assetAccount: Account = {
  ...debtAccount,
  id: 'asset-1',
  name: 'Asset',
  type: 'asset',
  monthlyContribution: 100,
  monthlyPayment: 0,
  optimizerMinPaymentMonthly: undefined,
  amortized: false,
  snowballEnabled: false,
};

describe('buildTourSteps', () => {
  it('includes required fixed-step order', () => {
    const steps = buildTourSteps({ firstAccount: debtAccount });
    const ids = steps.map((step) => step.id);

    expect(ids[0]).toBe('cashflow-income');
    expect(ids).toContain('cashflow-consumables-mode');
    expect(ids).toContain('accounts-actions');
    expect(ids).toContain('accounts-optimize');
    expect(ids).toContain('events-frequency');
    expect(ids).toContain('balances-years');
    expect(ids[ids.length - 1]).toBe('accounts-optimize');
  });

  it('includes debt-only steps when first account is debt', () => {
    const ids = buildTourSteps({ firstAccount: debtAccount }).map((step) => step.id);

    expect(ids).toContain('account-menu-mortgage');
    expect(ids).toContain('account-menu-snowball');
  });

  it('skips debt-only and mortgage-only steps when first account is non-debt', () => {
    const ids = buildTourSteps({ firstAccount: assetAccount }).map((step) => step.id);

    expect(ids).not.toContain('account-menu-mortgage');
    expect(ids).not.toContain('account-menu-snowball');
  });
});
