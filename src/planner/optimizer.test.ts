import { describe, expect, it } from 'vitest';
import {
  aggregateGrowthPoolEvents,
  buildGrowthPoolSurrogate,
  buildOptimizeCandidates,
  computeOptimizerSplitPoolBudget,
  orderDebtIdsByPriority,
  pickBestCandidate,
  pickNearestCandidateByPriority,
} from './optimizer';
import type { PlannerState } from './types';

const baseState = (): PlannerState => ({
  projectionYears: 2,
  annualInflationRatePct: 5,
  incomeMonthly: 15000,
  incomeAnnualGrowthPct: 0,
  consumablesMode: 'amount',
  consumablesValue: 2500,
  billsMonthly: 2500,
  tithingPct: 0,
  bucketMode: 'amount',
  bucketValue: 3000,
  optimizerSettings: {
    amountStep: 50,
    runtimeBudgetMs: 1000,
    objectiveMode: 'time_weighted_net_worth',
    residualPolicy: 'disallow_negative',
    bucketTargetMode: 'fixed',
  },
  accounts: [],
  events: [],
});

describe('optimizer hybrid engine', () => {
  it('builds weighted growth pool monthly approximation', () => {
    const state = baseState();
    state.accounts = [
      {
        id: 'asset-a',
        name: 'Asset A',
        type: 'asset',
        startingBalance: 1000,
        annualRatePct: 6,
        compoundingFrequency: 'monthly',
        monthlyContribution: 400,
        monthlyPayment: 0,
        optimizerMinPaymentMonthly: undefined,
        snowballEnabled: false,
        enabled: true,
      },
      {
        id: 'asset-b',
        name: 'Asset B',
        type: 'asset',
        startingBalance: 3000,
        annualRatePct: 12,
        compoundingFrequency: 'daily',
        monthlyContribution: 100,
        monthlyPayment: 0,
        optimizerMinPaymentMonthly: undefined,
        snowballEnabled: false,
        enabled: true,
      },
    ];

    const growthPool = buildGrowthPoolSurrogate(state.accounts);
    expect(growthPool.account.startingBalance).toBe(4000);
    expect(growthPool.account.annualRatePct).toBeGreaterThan(6);
    expect(growthPool.account.annualRatePct).toBeLessThan(12.5);
  });

  it('keeps debt order intact regardless of optimizer priority', () => {
    const debts = [
      {
        id: 'd-fast-small',
        name: 'Fast Small',
        type: 'debt' as const,
        startingBalance: 2000,
        annualRatePct: 14,
        compoundingFrequency: 'monthly' as const,
        monthlyContribution: 0,
        monthlyPayment: 100,
        snowballEnabled: true,
        enabled: true,
      },
      {
        id: 'd-slow-tiny',
        name: 'Slow Tiny',
        type: 'debt' as const,
        startingBalance: 500,
        annualRatePct: 4,
        compoundingFrequency: 'monthly' as const,
        monthlyContribution: 0,
        monthlyPayment: 100,
        snowballEnabled: true,
        enabled: true,
      },
    ];

    const highPriorityOrder = orderDebtIdsByPriority(debts, 100);
    const lowPriorityOrder = orderDebtIdsByPriority(debts, 0);

    expect(highPriorityOrder).toEqual(debts.map((account) => account.id));
    expect(lowPriorityOrder).toEqual(debts.map((account) => account.id));
  });

  it('aggregates growth-targeted events into growth pool', () => {
    const events = [
      {
        id: 'evt-growth',
        name: 'Growth Credit',
        targetAccountId: 'asset-a',
        kind: 'credit' as const,
        amount: 100,
        frequency: 'monthly' as const,
        startMonthIndex: 0,
      },
      {
        id: 'evt-debt',
        name: 'Debt Credit',
        targetAccountId: 'debt-a',
        kind: 'credit' as const,
        amount: 100,
        frequency: 'monthly' as const,
        startMonthIndex: 0,
      },
    ];

    const aggregated = aggregateGrowthPoolEvents(events, new Set(['asset-a']), 1);
    expect(aggregated).toHaveLength(1);
    expect(aggregated[0].targetAccountId).toBe('__optimizer_growth_pool__');
  });

  it('respects debt floors and step snapping', () => {
    const state = baseState();
    state.accounts = [
      {
        id: 'debt-a',
        name: 'Debt A',
        type: 'debt',
        startingBalance: 40000,
        annualRatePct: 9,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 150,
        optimizerMinPaymentMonthly: 175,
        snowballEnabled: false,
        enabled: true,
      },
      {
        id: 'asset-a',
        name: 'Asset A',
        type: 'asset',
        startingBalance: 1000,
        annualRatePct: 6,
        compoundingFrequency: 'monthly',
        monthlyContribution: 100,
        monthlyPayment: 0,
        optimizerMinPaymentMonthly: undefined,
        snowballEnabled: false,
        enabled: true,
      },
    ];

    const candidates = buildOptimizeCandidates(state);
    expect(candidates.length).toBeGreaterThan(0);

    for (const candidate of candidates) {
      const debt = candidate.accounts.find((account) => account.id === 'debt-a');
      expect(debt).toBeDefined();
      expect((debt?.monthlyPayment ?? 0) % 50).toBe(0);
      expect(debt?.monthlyPayment ?? 0).toBeGreaterThanOrEqual(175);
    }
  });

  it('keeps amortized debt payment floor at least escrow for optimizer runs', () => {
    const state = baseState();
    state.accounts = [
      {
        id: 'mortgage-a',
        name: 'Mortgage A',
        type: 'debt',
        startingBalance: 250000,
        annualRatePct: 6.5,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 2300,
        optimizerMinPaymentMonthly: 100,
        amortized: true,
        amortizedStartDate: '2026-01-01',
        escrowMonthly: 700,
        originationAmount: 275000,
        amortizationTermYears: 30,
        snowballEnabled: true,
        enabled: true,
      },
      {
        id: 'asset-a',
        name: 'Asset A',
        type: 'asset',
        startingBalance: 2000,
        annualRatePct: 7,
        compoundingFrequency: 'monthly',
        monthlyContribution: 300,
        monthlyPayment: 0,
        optimizerMinPaymentMonthly: undefined,
        snowballEnabled: false,
        enabled: true,
      },
    ];

    const candidates = buildOptimizeCandidates(state);
    expect(candidates.length).toBeGreaterThan(0);

    for (const candidate of candidates) {
      const mortgage = candidate.accounts.find((account) => account.id === 'mortgage-a');
      expect(mortgage).toBeDefined();
      expect(mortgage?.monthlyPayment ?? 0).toBeGreaterThanOrEqual(700);
    }
  });

  it('keeps disabled account unchanged and in original slot', () => {
    const state = baseState();
    state.accounts = [
      {
        id: 'disabled-a',
        name: 'Disabled A',
        type: 'asset',
        startingBalance: 500,
        annualRatePct: 4,
        compoundingFrequency: 'monthly',
        monthlyContribution: 30,
        monthlyPayment: 0,
        optimizerMinPaymentMonthly: undefined,
        snowballEnabled: false,
        enabled: false,
      },
      {
        id: 'debt-a',
        name: 'Debt A',
        type: 'debt',
        startingBalance: 25000,
        annualRatePct: 8,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 200,
        optimizerMinPaymentMonthly: 200,
        snowballEnabled: false,
        enabled: true,
      },
      {
        id: 'asset-a',
        name: 'Asset A',
        type: 'asset',
        startingBalance: 1000,
        annualRatePct: 6,
        compoundingFrequency: 'monthly',
        monthlyContribution: 100,
        monthlyPayment: 0,
        optimizerMinPaymentMonthly: undefined,
        snowballEnabled: false,
        enabled: true,
      },
    ];

    const candidates = buildOptimizeCandidates(state);
    expect(candidates.length).toBeGreaterThan(0);
    expect(candidates[0].accounts[0]).toEqual(state.accounts[0]);
  });

  it('produces ranking metrics and deterministic best candidate selection', () => {
    const state = baseState();
    state.accounts = [
      {
        id: 'debt-a',
        name: 'Debt A',
        type: 'debt',
        startingBalance: 70000,
        annualRatePct: 10,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 300,
        optimizerMinPaymentMonthly: 300,
        snowballEnabled: false,
        enabled: true,
      },
      {
        id: 'asset-a',
        name: 'Asset A',
        type: 'asset',
        startingBalance: 5000,
        annualRatePct: 7,
        compoundingFrequency: 'monthly',
        monthlyContribution: 250,
        monthlyPayment: 0,
        optimizerMinPaymentMonthly: undefined,
        snowballEnabled: false,
        enabled: true,
      },
      {
        id: 'bucket-a',
        name: 'Bucket A',
        type: 'bucket',
        startingBalance: 0,
        annualRatePct: 2,
        compoundingFrequency: 'monthly',
        monthlyContribution: 100,
        monthlyPayment: 0,
        optimizerMinPaymentMonthly: undefined,
        snowballEnabled: false,
        enabled: true,
      },
    ];

    const candidates = buildOptimizeCandidates(state);
    expect(candidates.length).toBeGreaterThan(0);
    const best = pickBestCandidate(candidates);

    expect(best.scoreTimeWeightedNetWorth).toBeGreaterThan(-Number.MAX_SAFE_INTEGER);
    expect(best.netWorthEnd).toBeCloseTo(best.totalAssetsEnd - best.totalDebtEnd, 8);
  });

  it('returns nearest candidate by seed priority', () => {
    const candidates = [
      {
        seedPriority: 10,
        accounts: [],
        scoreTimeWeightedNetWorth: 10,
        netWorthEnd: 10,
        totalDebtEnd: 90,
        totalAssetsEnd: 100,
        debtArea: 1000,
        assetArea: 2000,
      },
      {
        seedPriority: 80,
        accounts: [],
        scoreTimeWeightedNetWorth: 12,
        netWorthEnd: 20,
        totalDebtEnd: 80,
        totalAssetsEnd: 100,
        debtArea: 900,
        assetArea: 2100,
      },
    ];

    expect(pickNearestCandidateByPriority(candidates, 5)?.seedPriority).toBe(10);
    expect(pickNearestCandidateByPriority(candidates, 90)?.seedPriority).toBe(80);
  });

  it('preserves debt snowball settings and keeps non-debt snowball disabled', () => {
    const state = baseState();
    state.accounts = [
      {
        id: 'debt-a',
        name: 'Debt A',
        type: 'debt',
        startingBalance: 15000,
        annualRatePct: 8,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 300,
        optimizerMinPaymentMonthly: 300,
        snowballEnabled: true,
        enabled: true,
      },
      {
        id: 'asset-high',
        name: 'Asset High',
        type: 'asset',
        startingBalance: 0,
        annualRatePct: 10,
        compoundingFrequency: 'monthly',
        monthlyContribution: 400,
        monthlyPayment: 0,
        optimizerMinPaymentMonthly: undefined,
        snowballEnabled: false,
        enabled: true,
      },
      {
        id: 'asset-low',
        name: 'Asset Low',
        type: 'asset',
        startingBalance: 0,
        annualRatePct: 1,
        compoundingFrequency: 'monthly',
        monthlyContribution: 100,
        monthlyPayment: 0,
        optimizerMinPaymentMonthly: undefined,
        snowballEnabled: true,
        enabled: true,
      },
    ];

    const best = pickBestCandidate(buildOptimizeCandidates(state));
    expect(best.accounts.length).toBe(state.accounts.length);
    for (const account of best.accounts) {
      const original = state.accounts.find((item) => item.id === account.id);
      expect(original).toBeDefined();
      if (account.type === 'debt') {
        expect(account.snowballEnabled).toBe(original?.snowballEnabled);
      } else {
        expect(account.snowballEnabled).toBe(false);
      }
    }
  });

  it('rebalances optimized monthly amounts to the post-mortgage pool and gives each enabled non-mortgage account a share', () => {
    const state = baseState();
    state.incomeMonthly = 10000;
    state.consumablesMode = 'amount';
    state.consumablesValue = 1000;
    state.billsMonthly = 2000;
    state.tithingPct = 10;
    state.accounts = [
      {
        id: 'mortgage-a',
        name: 'Mortgage A',
        type: 'debt',
        startingBalance: 250000,
        annualRatePct: 6.5,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 2300,
        optimizerMinPaymentMonthly: 100,
        amortized: true,
        amortizedStartDate: '2026-01-01',
        escrowMonthly: 700,
        originationAmount: 275000,
        amortizationTermYears: 30,
        snowballEnabled: true,
        enabled: true,
      },
      {
        id: 'debt-a',
        name: 'Debt A',
        type: 'debt',
        startingBalance: 15000,
        annualRatePct: 9,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 300,
        optimizerMinPaymentMonthly: 100,
        snowballEnabled: true,
        enabled: true,
      },
      {
        id: 'asset-a',
        name: 'Asset A',
        type: 'asset',
        startingBalance: 2000,
        annualRatePct: 8,
        compoundingFrequency: 'monthly',
        monthlyContribution: 200,
        monthlyPayment: 0,
        optimizerMinPaymentMonthly: 100,
        snowballEnabled: false,
        enabled: true,
      },
      {
        id: 'bucket-a',
        name: 'Bucket A',
        type: 'bucket',
        startingBalance: 1000,
        annualRatePct: 5,
        compoundingFrequency: 'monthly',
        monthlyContribution: 100,
        monthlyPayment: 0,
        optimizerMinPaymentMonthly: 100,
        snowballEnabled: false,
        enabled: true,
      },
    ];

    const best = pickBestCandidate(buildOptimizeCandidates(state));
    const splitAccounts = best.accounts.filter((account) => account.enabled && !(account.type === 'debt' && account.amortized));
    const pool = computeOptimizerSplitPoolBudget(state, best.accounts);
    const splitTotal = splitAccounts.reduce(
      (sum, account) => sum + (account.type === 'debt' ? Math.max(0, account.monthlyPayment) : Math.max(0, account.monthlyContribution)),
      0,
    );

    expect(splitAccounts.length).toBeGreaterThan(0);
    for (const account of splitAccounts) {
      const value = account.type === 'debt' ? account.monthlyPayment : account.monthlyContribution;
      expect(value).toBeGreaterThan(0);
    }
    expect(splitTotal).toBeLessThanOrEqual(pool + 1e-6);
  });
});
