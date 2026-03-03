export const HARD_LIMITS = {
  maxProjectionYears: 60,
  maxAbsMoney: 100_000_000,
  maxAbsRatePct: 250,
  maxAccounts: 150,
  maxEvents: 300,
  maxImportBytes: 1_000_000,
  minOptimizerAmountStep: 50,
  maxOptimizerAmountStep: 5_000,
  minOptimizerRuntimeMs: 500,
  maxOptimizerRuntimeMs: 15_000,
  maxEventMonthIndex: 720,
} as const;

export const EXTREME_ASSUMPTION_LIMITS = {
  projectionYears: 40,
  absRatePct: 80,
  incomeAnnualGrowthPct: 25,
  monthlyCashFlow: 1_000_000,
  eventAmount: 5_000_000,
  accountBalance: 50_000_000,
} as const;

export const clamp = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), max);

export const clampAbs = (value: number, maxAbs: number): number => clamp(value, -maxAbs, maxAbs);
