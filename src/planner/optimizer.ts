import { DEFAULT_OPTIMIZER_SETTINGS } from './defaults';
import { runProjection } from './projection';
import type { Account, OptimizerSettings, PlannerState, ProjectionResult, ScheduledEvent } from './types';

const GROWTH_POOL_ID = '__optimizer_growth_pool__';
const PHASE_ONE_BUDGET_RATIO = 0.55;
const SPLIT_MOVE_STEP = 0.05;
const MAX_SPLIT_REFINEMENT_PASSES = 8;
const MAX_LOCAL_REFINEMENT_PASSES = 3;
const OPTIMIZER_SEED_POINTS = 25;
const SURROGATE_SEED_TARGET = 80;

export interface OptimizeGenome {
  seedPriority: number;
  order: string[];
  snowballEnabledById: Record<string, boolean>;
  monthlyAmountById: Record<string, number>;
}

export interface OptimizeCandidate {
  seedPriority: number;
  accounts: Account[];
  scoreTimeWeightedNetWorth: number;
  netWorthEnd: number;
  totalDebtEnd: number;
  totalAssetsEnd: number;
  debtArea: number;
  assetArea: number;
  debtFreeMonth?: number;
}

interface OptimizeMetrics {
  scoreTimeWeightedNetWorth: number;
  netWorthEnd: number;
  totalDebtEnd: number;
  totalAssetsEnd: number;
  debtArea: number;
  assetArea: number;
  debtFreeMonth?: number;
}

interface EvaluatedGenome {
  genome: OptimizeGenome;
  metrics: OptimizeMetrics;
}

interface GrowthPoolSurrogate {
  account: Account;
  sourceGrowthAccounts: Account[];
  baselineWeights: number[];
}

interface SplitResult {
  percentages: number[];
  amounts: number[];
}

const clone = <T>(value: T): T => {
  if (typeof structuredClone === 'function') {
    return structuredClone(value);
  }

  return JSON.parse(JSON.stringify(value)) as T;
};

const clamp = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), max);
const finiteOr = (value: number | undefined, fallback: number): number =>
  Number.isFinite(value) ? (value as number) : fallback;
const roundToStep = (value: number, step: number): number => Math.max(0, Math.round(value / step) * step);
const accountMinAmount = (account: Account): number =>
  Math.max(
    0,
    finiteOr(
      account.optimizerMinPaymentMonthly,
      account.type === 'debt' ? Math.max(0, account.monthlyPayment) : Math.max(0, account.monthlyContribution),
    ),
  );
const debtOptimizerFloor = (account: Account): number => {
  const baseFloor = accountMinAmount(account);
  if (account.type !== 'debt') {
    return baseFloor;
  }

  const escrowFloor = account.amortized ? Math.max(0, account.escrowMonthly ?? 0) : 0;
  return Math.max(baseFloor, escrowFloor);
};

const annualPctToMonthlyRate = (annualPct: number): number => Math.pow(1 + annualPct / 100, 1 / 12) - 1;
const monthlyRateToAnnualPct = (monthlyRate: number): number => (Math.pow(1 + monthlyRate, 12) - 1) * 100;
const dailyApproxMonthlyRate = (annualPct: number): number => {
  const dailyRate = annualPct / 100 / 365;
  return Math.pow(1 + dailyRate, 365 / 12) - 1;
};

const estimateMonthlyRate = (account: Account): number =>
  account.compoundingFrequency === 'daily'
    ? dailyApproxMonthlyRate(account.annualRatePct)
    : annualPctToMonthlyRate(account.annualRatePct);

const compareAccountSort = (a: Account, b: Account): number => {
  if (b.annualRatePct !== a.annualRatePct) {
    return b.annualRatePct - a.annualRatePct;
  }

  if (b.startingBalance !== a.startingBalance) {
    return b.startingBalance - a.startingBalance;
  }

  const byName = a.name.localeCompare(b.name);
  if (byName !== 0) {
    return byName;
  }

  return a.id.localeCompare(b.id);
};

const getOptimizerSettings = (state: PlannerState): OptimizerSettings => ({
  ...DEFAULT_OPTIMIZER_SETTINGS,
  ...(state.optimizerSettings ?? {}),
  amountStep: Math.max(25, Math.round(finiteOr(state.optimizerSettings?.amountStep, DEFAULT_OPTIMIZER_SETTINGS.amountStep))),
  runtimeBudgetMs: Math.max(
    500,
    Math.round(finiteOr(state.optimizerSettings?.runtimeBudgetMs, DEFAULT_OPTIMIZER_SETTINGS.runtimeBudgetMs)),
  ),
  objectiveMode: 'time_weighted_net_worth',
  residualPolicy: 'disallow_negative',
  bucketTargetMode: 'fixed',
});

export const sortDebtAccounts = (accounts: Account[]): Account[] =>
  accounts.filter((account) => account.type === 'debt').sort(compareAccountSort);

export const sortGrowthAccounts = (accounts: Account[]): Account[] =>
  accounts.filter((account) => account.type !== 'debt').sort(compareAccountSort);

const normalizeWeights = (weights: number[]): number[] => {
  const positive = weights.map((value) => Math.max(0, value));
  const sum = positive.reduce((acc, value) => acc + value, 0);
  if (sum <= 0) {
    return positive.map(() => (positive.length === 0 ? 0 : 1 / positive.length));
  }
  return positive.map((value) => value / sum);
};

const buildBaselineGrowthWeights = (growthAccounts: Account[]): number[] => {
  const contributionWeights = growthAccounts.map((account) => Math.max(0, account.monthlyContribution));
  const contributionTotal = contributionWeights.reduce((sum, value) => sum + value, 0);
  if (contributionTotal > 0) {
    return normalizeWeights(contributionWeights);
  }

  return normalizeWeights(growthAccounts.map((account) => Math.max(0, account.annualRatePct) + 1));
};

export const aggregateGrowthPoolEvents = (
  events: ScheduledEvent[],
  growthAccountIds: Set<string>,
  monthOfYearFallback: number,
): ScheduledEvent[] =>
  events
    .filter((event) => growthAccountIds.has(event.targetAccountId))
    .map((event) => ({
      ...event,
      id: `${event.id}-agg-${Math.random().toString(36).slice(2, 10)}`,
      targetAccountId: GROWTH_POOL_ID,
      monthOfYear: event.monthOfYear ?? monthOfYearFallback,
    }));

export const buildGrowthPoolSurrogate = (growthAccounts: Account[]): GrowthPoolSurrogate => {
  const baselineWeights = buildBaselineGrowthWeights(growthAccounts);
  const startingBalance = growthAccounts.reduce((sum, account) => sum + account.startingBalance, 0);
  const weightedMonthlyRate = growthAccounts.reduce(
    (sum, account, index) => sum + estimateMonthlyRate(account) * (baselineWeights[index] ?? 0),
    0,
  );

  const growthPoolAnnualRate = monthlyRateToAnnualPct(weightedMonthlyRate);

  return {
    account: {
      id: GROWTH_POOL_ID,
      name: 'Growth Pool',
      type: 'asset',
      startingBalance,
      annualRatePct: growthPoolAnnualRate,
      compoundingFrequency: 'monthly',
      monthlyContribution: growthAccounts.reduce((sum, account) => sum + Math.max(0, account.monthlyContribution), 0),
      monthlyPayment: 0,
      optimizerMinPaymentMonthly: undefined,
      snowballEnabled: false,
      enabled: true,
    },
    sourceGrowthAccounts: growthAccounts,
    baselineWeights,
  };
};

const buildDebtFloors = (debtAccounts: Account[]): Record<string, number> =>
  Object.fromEntries(
    debtAccounts.map((account) => [account.id, debtOptimizerFloor(account)]),
  );

export const orderDebtIdsByPriority = (debts: Account[], _priority: number): string[] =>
  debts.map((account) => account.id);

const buildOrderForPriority = (debts: Account[], priority: number): string[] => [
  ...orderDebtIdsByPriority(debts, priority),
  GROWTH_POOL_ID,
];

const serializeGenome = (genome: OptimizeGenome): string =>
  JSON.stringify({
    seedPriority: genome.seedPriority,
    order: genome.order,
    snowballEnabledById: genome.snowballEnabledById,
    monthlyAmountById: genome.monthlyAmountById,
  });

const hasNegativeResidualMonth = (result: ProjectionResult): boolean =>
  result.cashFlow.some((row) => row.residualBeforeDynamic < 0);

const computeMetricsFromProjection = (result: ProjectionResult, alpha = 1): OptimizeMetrics => {
  const debtAccounts = result.accounts.filter((account) => account.type === 'debt');
  const assetAccounts = result.accounts.filter((account) => account.type !== 'debt');
  const horizonMonths = Math.max(1, result.horizonMonths);
  let scoreTimeWeightedNetWorth = 0;
  let debtArea = 0;
  let assetArea = 0;
  let debtFreeMonth: number | undefined;

  for (let monthIndex = 0; monthIndex < horizonMonths; monthIndex += 1) {
    const totalDebt = debtAccounts.reduce(
      (sum, account) => sum + (result.rowsByAccount[account.id]?.[monthIndex]?.endBalance ?? 0),
      0,
    );
    const totalAssets = assetAccounts.reduce(
      (sum, account) => sum + (result.rowsByAccount[account.id]?.[monthIndex]?.endBalance ?? 0),
      0,
    );
    const netWorth = totalAssets - totalDebt;
    const weight = 1 + alpha * ((horizonMonths - 1 - monthIndex) / Math.max(1, horizonMonths - 1));
    scoreTimeWeightedNetWorth += weight * netWorth;
    debtArea += totalDebt;
    assetArea += totalAssets;

    if (debtFreeMonth === undefined && totalDebt <= 0) {
      debtFreeMonth = monthIndex;
    }
  }

  const finalDebt = debtAccounts.reduce(
    (sum, account) => sum + (result.rowsByAccount[account.id]?.[horizonMonths - 1]?.endBalance ?? 0),
    0,
  );
  const finalAssets = assetAccounts.reduce(
    (sum, account) => sum + (result.rowsByAccount[account.id]?.[horizonMonths - 1]?.endBalance ?? 0),
    0,
  );

  return {
    scoreTimeWeightedNetWorth,
    netWorthEnd: finalAssets - finalDebt,
    totalDebtEnd: finalDebt,
    totalAssetsEnd: finalAssets,
    debtArea,
    assetArea,
    debtFreeMonth,
  };
};

const compareMetrics = (a: OptimizeMetrics, b: OptimizeMetrics): number => {
  if (b.scoreTimeWeightedNetWorth !== a.scoreTimeWeightedNetWorth) {
    return b.scoreTimeWeightedNetWorth - a.scoreTimeWeightedNetWorth;
  }

  if (b.netWorthEnd !== a.netWorthEnd) {
    return b.netWorthEnd - a.netWorthEnd;
  }

  if (a.totalDebtEnd !== b.totalDebtEnd) {
    return a.totalDebtEnd - b.totalDebtEnd;
  }

  if (b.totalAssetsEnd !== a.totalAssetsEnd) {
    return b.totalAssetsEnd - a.totalAssetsEnd;
  }

  return a.debtArea - b.debtArea;
};

const compareEvaluated = (a: EvaluatedGenome, b: EvaluatedGenome): number => compareMetrics(a.metrics, b.metrics);

const compareCandidates = (a: OptimizeCandidate, b: OptimizeCandidate): number => compareMetrics(a, b);

const randomChoice = <T>(items: T[]): T => items[Math.floor(Math.random() * items.length)];

const monthOneConsumables = (state: PlannerState): number =>
  state.consumablesMode === 'amount'
    ? state.consumablesValue
    : state.incomeMonthly * (state.consumablesValue / 100);

const monthOneTithing = (state: PlannerState): number => state.incomeMonthly * (state.tithingPct / 100);

export const computeOptimizerSplitPoolBudget = (state: PlannerState, accounts: Account[]): number => {
  const baseLeftover = state.incomeMonthly - monthOneConsumables(state) - state.billsMonthly - monthOneTithing(state);
  const mortgageCashOut = accounts
    .filter((account) => account.enabled && account.type === 'debt' && account.amortized)
    .reduce((sum, account) => sum + Math.max(0, account.monthlyPayment), 0);
  return Math.max(0, baseLeftover - mortgageCashOut);
};

const buildSeedPriorities = (points: number): number[] => {
  if (points <= 1) {
    return [50];
  }

  const values = new Set<number>();
  for (let index = 0; index < points; index += 1) {
    values.add(Math.round((index / (points - 1)) * 100));
  }

  return [...values].sort((a, b) => a - b);
};

const buildPriorityVisitOrder = (priorities: number[]): number[] => {
  if (priorities.length <= 1) {
    return priorities;
  }

  const ordered = [...priorities].sort((a, b) => a - b);
  const result: number[] = [];
  const queue: Array<{ min: number; max: number }> = [{ min: 0, max: ordered.length - 1 }];

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current) {
      continue;
    }

    if (current.min > current.max) {
      continue;
    }

    const mid = Math.floor((current.min + current.max) / 2);
    result.push(ordered[mid]);
    queue.push({ min: current.min, max: mid - 1 });
    queue.push({ min: mid + 1, max: current.max });
  }

  return result;
};

const buildSurrogateState = (
  state: PlannerState,
  debts: Account[],
  growthPool: GrowthPoolSurrogate,
  genome: OptimizeGenome,
): PlannerState => {
  const growthPoolAccount = growthPool.account;
  const orderedAccounts: Account[] = debts.map((debt) => ({
    ...debt,
    monthlyPayment: genome.monthlyAmountById[debt.id] ?? debt.monthlyPayment,
    monthlyContribution: 0,
    snowballEnabled: debt.snowballEnabled,
  }));
  orderedAccounts.push({
    ...growthPoolAccount,
    monthlyContribution: genome.monthlyAmountById[GROWTH_POOL_ID] ?? growthPoolAccount.monthlyContribution,
    snowballEnabled: false,
  });

  const growthIds = new Set(growthPool.sourceGrowthAccounts.map((account) => account.id));
  const surrogateEvents = [
    ...state.events.filter((event) => !growthIds.has(event.targetAccountId)),
    ...aggregateGrowthPoolEvents(state.events, growthIds, 1),
  ];

  return {
    ...state,
    accounts: orderedAccounts,
    events: surrogateEvents,
  };
};

const evaluateSurrogateGenome = (
  state: PlannerState,
  debts: Account[],
  growthPool: GrowthPoolSurrogate,
  genome: OptimizeGenome,
): EvaluatedGenome | null => {
  const surrogateState = buildSurrogateState(state, debts, growthPool, genome);
  const result = runProjection(surrogateState);
  if (hasNegativeResidualMonth(result)) {
    return null;
  }

  return {
    genome,
    metrics: computeMetricsFromProjection(result),
  };
};

const makeSeedGenome = (
  priority: number,
  debts: Account[],
  growthPool: GrowthPoolSurrogate,
  floors: Record<string, number>,
  step: number,
): OptimizeGenome => {
  const order = buildOrderForPriority(debts, priority);
  const monthlyAmountById: Record<string, number> = {
    [GROWTH_POOL_ID]: roundToStep(Math.max(floors[GROWTH_POOL_ID] ?? 0, growthPool.account.monthlyContribution), step),
  };
  const snowballEnabledById: Record<string, boolean> = {
    [GROWTH_POOL_ID]: growthPool.account.snowballEnabled,
  };

  for (const debt of debts) {
    monthlyAmountById[debt.id] = roundToStep(Math.max(floors[debt.id] ?? 0, debt.monthlyPayment), step);
    snowballEnabledById[debt.id] = debt.snowballEnabled;
  }

  return {
    seedPriority: priority,
    order,
    snowballEnabledById,
    monthlyAmountById,
  };
};

const mutateGenome = (
  genome: OptimizeGenome,
  debtIds: string[],
  floors: Record<string, number>,
  step: number,
): OptimizeGenome => {
  const next = clone(genome);
  const mutationCount = Math.max(1, Math.floor(Math.random() * 4));
  const adjustableIds = [...debtIds, GROWTH_POOL_ID];

  for (let i = 0; i < mutationCount; i += 1) {
    const mutationType = randomChoice(['amount', 'transfer'] as const);

    if (mutationType === 'amount') {
      const id = randomChoice(adjustableIds);
      const direction = Math.random() > 0.5 ? 1 : -1;
      const magnitude = (Math.floor(Math.random() * 5) + 1) * step;
      const floor = floors[id] ?? 0;
      const current = next.monthlyAmountById[id] ?? floor;
      next.monthlyAmountById[id] = roundToStep(Math.max(floor, current + direction * magnitude), step);
      continue;
    }

    if (mutationType === 'transfer') {
      if (adjustableIds.length < 2) {
        continue;
      }
      const from = randomChoice(adjustableIds);
      const toChoices = adjustableIds.filter((id) => id !== from);
      if (toChoices.length === 0) {
        continue;
      }
      const to = randomChoice(toChoices);
      const available = next.monthlyAmountById[from] ?? 0;
      const floor = floors[from] ?? 0;
      const maxTransfer = Math.max(0, available - floor);
      if (maxTransfer < step) {
        continue;
      }

      const transfer = Math.max(step, Math.floor(Math.random() * (maxTransfer / step)) * step);
      next.monthlyAmountById[from] = roundToStep(Math.max(floor, available - transfer), step);
      next.monthlyAmountById[to] = roundToStep((next.monthlyAmountById[to] ?? 0) + transfer, step);
    }
  }

  return next;
};

const crossoverGenome = (a: OptimizeGenome, b: OptimizeGenome, debtIds: string[]): OptimizeGenome => {
  const child = clone(a);
  child.seedPriority = Math.round((a.seedPriority + b.seedPriority) / 2);

  for (const id of [...debtIds, GROWTH_POOL_ID]) {
    if (Math.random() < 0.5) {
      child.monthlyAmountById[id] = b.monthlyAmountById[id] ?? child.monthlyAmountById[id];
    }
  }

  return child;
};

const buildSurrogateCandidates = (
  state: PlannerState,
  debts: Account[],
  growthPool: GrowthPoolSurrogate,
  settings: OptimizerSettings,
): EvaluatedGenome[] => {
  const floors = buildDebtFloors(debts);
  floors[GROWTH_POOL_ID] = growthPool.sourceGrowthAccounts.reduce((sum, account) => sum + accountMinAmount(account), 0);
  const step = settings.amountStep;
  const adjustableDebtIds = debts.filter((account) => !account.amortized).map((account) => account.id);
  const phaseBudgetMs = Math.round(settings.runtimeBudgetMs * PHASE_ONE_BUDGET_RATIO);
  const startedAt = Date.now();
  const seeds: OptimizeGenome[] = [];
  const priorities = buildSeedPriorities(OPTIMIZER_SEED_POINTS);

  for (const priority of priorities) {
    seeds.push(makeSeedGenome(priority, debts, growthPool, floors, step));
  }

  while (seeds.length < SURROGATE_SEED_TARGET) {
    const base = randomChoice(seeds);
    seeds.push(mutateGenome(base, adjustableDebtIds, floors, step));
  }

  const seen = new Set<string>();
  const evaluated: EvaluatedGenome[] = [];

  const tryEvaluate = (genome: OptimizeGenome): void => {
    const key = serializeGenome(genome);
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    const result = evaluateSurrogateGenome(state, debts, growthPool, genome);
    if (result) {
      evaluated.push(result);
    }
  };

  seeds.forEach(tryEvaluate);

  while (Date.now() - startedAt < phaseBudgetMs) {
    evaluated.sort(compareEvaluated);
    const elites = evaluated.slice(0, Math.min(12, evaluated.length));
    if (elites.length === 0) {
      break;
    }

    const children: OptimizeGenome[] = [];
    for (let i = 0; i < 48; i += 1) {
      const parentA = randomChoice(elites).genome;
      if (Math.random() < 0.35 && elites.length > 1) {
        const parentB = randomChoice(elites).genome;
        children.push(crossoverGenome(parentA, parentB, adjustableDebtIds));
      } else {
        children.push(mutateGenome(parentA, adjustableDebtIds, floors, step));
      }
    }

    children.forEach(tryEvaluate);
  }

  return evaluated.sort(compareEvaluated);
};

const buildInitialGrowthSplit = (growthPool: GrowthPoolSurrogate): number[] => [...growthPool.baselineWeights];

const reconcileRoundedAmounts = (amounts: number[], total: number, step: number): number[] => {
  const rounded = amounts.map((value) => roundToStep(value, step));
  let delta = roundToStep(total, step) - rounded.reduce((sum, value) => sum + value, 0);
  if (delta === 0 || rounded.length === 0) {
    return rounded;
  }

  const direction = delta > 0 ? 1 : -1;
  while (Math.abs(delta) >= step) {
    let adjusted = false;
    for (let i = 0; i < rounded.length && Math.abs(delta) >= step; i += 1) {
      if (direction < 0 && rounded[i] <= 0) {
        continue;
      }
      rounded[i] = Math.max(0, rounded[i] + direction * step);
      delta -= direction * step;
      adjusted = true;
    }

    if (!adjusted) {
      break;
    }
  }

  return rounded;
};

const splitGrowthContribution = (
  totalGrowthContribution: number,
  percentages: number[],
  step: number,
): number[] => {
  const normalized = normalizeWeights(percentages);
  const raw = normalized.map((pct) => totalGrowthContribution * pct);
  return reconcileRoundedAmounts(raw, totalGrowthContribution, step);
};

const rebalanceOptimizedPoolAcrossAccounts = (
  state: PlannerState,
  accounts: Account[],
  step: number,
): Account[] => {
  const poolBudget = computeOptimizerSplitPoolBudget(state, accounts);
  const splitTargets = accounts.filter(
    (account) => account.enabled && !(account.type === 'debt' && account.amortized),
  );

  if (splitTargets.length === 0) {
    return accounts;
  }

  const minimumShares = splitTargets.map((account) =>
    account.type === 'debt'
      ? Math.max(debtOptimizerFloor(account), Math.min(step, poolBudget))
      : Math.max(accountMinAmount(account), Math.min(step, poolBudget)),
  );
  const minTotal = minimumShares.reduce((sum, value) => sum + value, 0);
  const referenceWeights = normalizeWeights(
    splitTargets.map((account) =>
      account.type === 'debt' ? Math.max(0, account.monthlyPayment) : Math.max(0, account.monthlyContribution),
    ),
  );

  let rawAllocations: number[];
  if (poolBudget <= 0) {
    rawAllocations = splitTargets.map(() => 0);
  } else if (minTotal >= poolBudget) {
    rawAllocations = normalizeWeights(minimumShares).map((weight) => poolBudget * weight);
  } else {
    const remainder = poolBudget - minTotal;
    rawAllocations = minimumShares.map((floorValue, index) => floorValue + remainder * (referenceWeights[index] ?? 0));
  }

  const rounded = reconcileRoundedAmounts(rawAllocations, poolBudget, step);
  if (poolBudget >= step * splitTargets.length) {
    for (let i = 0; i < rounded.length; i += 1) {
      if (rounded[i] > 0) {
        continue;
      }

      const donorIndex = rounded.findIndex((value) => value >= step * 2);
      if (donorIndex < 0) {
        break;
      }

      rounded[donorIndex] -= step;
      rounded[i] += step;
    }
  }

  const allocationById = new Map(splitTargets.map((account, index) => [account.id, Math.max(0, rounded[index] ?? 0)]));

  return accounts.map((account) => {
    const allocation = allocationById.get(account.id);
    if (allocation === undefined) {
      return account;
    }

    if (account.type === 'debt') {
      return {
        ...account,
        monthlyPayment: allocation,
        monthlyContribution: 0,
      };
    }

    return {
      ...account,
      monthlyContribution: allocation,
      monthlyPayment: 0,
      snowballEnabled: false,
    };
  });
};

const buildFullAccountsFromGenome = (
  state: PlannerState,
  genome: OptimizeGenome,
  growthPool: GrowthPoolSurrogate,
  split: SplitResult,
): Account[] => {
  const growthAccounts = growthPool.sourceGrowthAccounts;
  const growthAmountById = new Map<string, number>(
    growthAccounts.map((account, index) => [account.id, split.amounts[index] ?? 0]),
  );
  return state.accounts.map((account) => {
    if (!account.enabled) {
      return account;
    }

    if (account.type === 'debt') {
      return {
        ...account,
        monthlyContribution: 0,
        monthlyPayment: genome.monthlyAmountById[account.id] ?? account.monthlyPayment,
        snowballEnabled: account.snowballEnabled,
      };
    }

    return {
      ...account,
      monthlyPayment: 0,
      monthlyContribution: growthAmountById.get(account.id) ?? account.monthlyContribution,
      snowballEnabled: false,
    };
  });
};

const evaluateFullAccounts = (state: PlannerState, accounts: Account[]): OptimizeMetrics | null => {
  const result = runProjection({
    ...state,
    accounts,
  });

  if (hasNegativeResidualMonth(result)) {
    return null;
  }

  return computeMetricsFromProjection(result);
};

const refineSplitPercentages = (
  state: PlannerState,
  genome: OptimizeGenome,
  growthPool: GrowthPoolSurrogate,
  basePercentages: number[],
  totalGrowth: number,
  step: number,
  deadlineMs: number,
): SplitResult => {
  let currentPercentages = [...basePercentages];
  let currentAmounts = splitGrowthContribution(totalGrowth, currentPercentages, step);
  let currentMetrics = evaluateFullAccounts(
    state,
    buildFullAccountsFromGenome(state, genome, growthPool, {
      percentages: currentPercentages,
      amounts: currentAmounts,
    }),
  );

  for (let pass = 0; pass < MAX_SPLIT_REFINEMENT_PASSES; pass += 1) {
    if (Date.now() > deadlineMs) {
      break;
    }

    let improved = false;
    for (let from = 0; from < currentPercentages.length; from += 1) {
      for (let to = 0; to < currentPercentages.length; to += 1) {
        if (from === to || currentPercentages[from] < SPLIT_MOVE_STEP) {
          continue;
        }

        const trialPercentages = [...currentPercentages];
        trialPercentages[from] -= SPLIT_MOVE_STEP;
        trialPercentages[to] += SPLIT_MOVE_STEP;
        const trialAmounts = splitGrowthContribution(totalGrowth, trialPercentages, step);
        const trialMetrics = evaluateFullAccounts(
          state,
          buildFullAccountsFromGenome(state, genome, growthPool, {
            percentages: trialPercentages,
            amounts: trialAmounts,
          }),
        );

        if (!trialMetrics || !currentMetrics) {
          continue;
        }

        const comparison = compareMetrics(trialMetrics, currentMetrics);
        if (comparison < 0) {
          currentPercentages = trialPercentages;
          currentAmounts = trialAmounts;
          currentMetrics = trialMetrics;
          improved = true;
        }
      }
    }

    if (!improved) {
      break;
    }
  }

  return {
    percentages: normalizeWeights(currentPercentages),
    amounts: currentAmounts,
  };
};

const buildAccountFloorsForState = (state: PlannerState): Record<string, number> =>
  Object.fromEntries(
    state.accounts
      .filter((account) => account.enabled)
      .map((account) => [account.id, account.type === 'debt' ? debtOptimizerFloor(account) : accountMinAmount(account)]),
  );

const refineFullCandidateLocally = (
  state: PlannerState,
  accounts: Account[],
  step: number,
  deadlineMs: number,
): { accounts: Account[]; metrics: OptimizeMetrics | null } => {
  let currentAccounts = clone(accounts);
  let currentMetrics = evaluateFullAccounts(state, currentAccounts);
  if (!currentMetrics) {
    return { accounts: currentAccounts, metrics: null };
  }

  const floors = buildAccountFloorsForState(state);

  for (let pass = 0; pass < MAX_LOCAL_REFINEMENT_PASSES; pass += 1) {
    if (Date.now() > deadlineMs) {
      break;
    }

    let improved = false;
    for (let i = 0; i < currentAccounts.length; i += 1) {
      const account = currentAccounts[i];
      if (!account.enabled) {
        continue;
      }

      const directions = [-1, 1];
      for (const direction of directions) {
        const trialAccounts = clone(currentAccounts);
        const trial = trialAccounts[i];
        if (trial.type === 'debt' && trial.amortized) {
          continue;
        }
        if (trial.type === 'debt') {
          const floor = floors[trial.id] ?? 0;
          trial.monthlyPayment = roundToStep(Math.max(floor, trial.monthlyPayment + direction * step), step);
          trial.monthlyContribution = 0;
        } else {
          const floor = floors[trial.id] ?? 0;
          trial.monthlyContribution = roundToStep(Math.max(floor, trial.monthlyContribution + direction * step), step);
          trial.monthlyPayment = 0;
        }

        const trialMetrics = evaluateFullAccounts(state, trialAccounts);
        if (!trialMetrics) {
          continue;
        }

        if (compareMetrics(trialMetrics, currentMetrics) < 0) {
          currentAccounts = trialAccounts;
          currentMetrics = trialMetrics;
          improved = true;
        }
      }
    }

    if (!improved) {
      break;
    }
  }

  return {
    accounts: currentAccounts,
    metrics: currentMetrics,
  };
};

const buildCandidateFromSurrogate = (
  state: PlannerState,
  evaluated: EvaluatedGenome,
  growthPool: GrowthPoolSurrogate,
  settings: OptimizerSettings,
  deadlineMs: number,
): OptimizeCandidate | null => {
  const step = settings.amountStep;
  const totalGrowth = evaluated.genome.monthlyAmountById[GROWTH_POOL_ID] ?? 0;
  const initialPercentages = buildInitialGrowthSplit(growthPool);
  const split = refineSplitPercentages(state, evaluated.genome, growthPool, initialPercentages, totalGrowth, step, deadlineMs);
  const fullAccounts = buildFullAccountsFromGenome(state, evaluated.genome, growthPool, split);
  const refined = refineFullCandidateLocally(state, fullAccounts, step, deadlineMs);
  if (!refined.metrics) {
    return null;
  }

  const rebalancedAccounts = rebalanceOptimizedPoolAcrossAccounts(state, refined.accounts, step);
  const rebalancedMetrics = evaluateFullAccounts(state, rebalancedAccounts);
  if (!rebalancedMetrics) {
    return null;
  }

  return {
    seedPriority: evaluated.genome.seedPriority,
    accounts: rebalancedAccounts,
    ...rebalancedMetrics,
  };
};

export const buildOptimizeCandidates = (state: PlannerState): OptimizeCandidate[] => {
  const settings = getOptimizerSettings(state);
  const enabledAccounts = state.accounts.filter((account) => account.enabled);
  const debts = enabledAccounts.filter((account) => account.type === 'debt');
  const growthAccounts = enabledAccounts.filter((account) => account.type !== 'debt');
  const startedAt = Date.now();
  const deadlineMs = startedAt + settings.runtimeBudgetMs;

  if (enabledAccounts.length === 0 || growthAccounts.length === 0) {
    return [];
  }

  const growthPool = buildGrowthPoolSurrogate(growthAccounts);
  const surrogateEvaluated = buildSurrogateCandidates(state, debts, growthPool, settings);
  const bestByPriority = new Map<number, EvaluatedGenome>();
  for (const evaluated of surrogateEvaluated) {
    const existing = bestByPriority.get(evaluated.genome.seedPriority);
    if (!existing || compareEvaluated(evaluated, existing) < 0) {
      bestByPriority.set(evaluated.genome.seedPriority, evaluated);
    }
  }

  const priorities = [...bestByPriority.keys()];
  const visitOrder = buildPriorityVisitOrder(priorities);
  const surrogateQueue = visitOrder
    .map((priority) => bestByPriority.get(priority))
    .filter((candidate): candidate is EvaluatedGenome => candidate !== undefined);
  const candidates: OptimizeCandidate[] = [];

  for (const evaluated of surrogateQueue) {
    if (Date.now() > deadlineMs) {
      break;
    }

    const candidate = buildCandidateFromSurrogate(state, evaluated, growthPool, settings, deadlineMs);
    if (candidate) {
      candidates.push(candidate);
    }
  }

  if (candidates.length === 0) {
    return [];
  }

  return candidates.sort(compareCandidates);
};

export const pickBestCandidate = (candidates: OptimizeCandidate[]): OptimizeCandidate => {
  if (candidates.length === 0) {
    throw new Error('No optimization candidates available.');
  }

  return [...candidates].sort(compareCandidates)[0];
};

export const pickNearestCandidateByPriority = (candidates: OptimizeCandidate[], priority: number): OptimizeCandidate | null => {
  if (candidates.length === 0) {
    return null;
  }

  const clampedPriority = clamp(Math.round(priority), 0, 100);
  const ranked = [...candidates].sort((a, b) => {
    const aDiff = Math.abs(a.seedPriority - clampedPriority);
    const bDiff = Math.abs(b.seedPriority - clampedPriority);
    if (aDiff !== bDiff) {
      return aDiff - bDiff;
    }
    return compareCandidates(a, b);
  });

  return ranked[0];
};
