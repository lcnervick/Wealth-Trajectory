import { createDefaultPlannerState, DEFAULT_OPTIMIZER_SETTINGS } from './defaults';
import type { PlannerState } from './types';

const STORAGE_KEY = 'wealth-trajectory-planner:v1';
const SCHEMA_VERSION = 1;

interface PersistedEnvelope {
  schemaVersion: number;
  savedAt: string;
  state: PlannerState;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const isPlannerState = (value: unknown): value is PlannerState => {
  if (!isObject(value)) {
    return false;
  }

  if (!Array.isArray(value.accounts) || !Array.isArray(value.events)) {
    return false;
  }

  return true;
};

const finiteOr = (value: unknown, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;
const normalizeDateValue = (value: unknown): string | undefined => {
  if (typeof value !== 'string') {
    return undefined;
  }

  const trimmed = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return undefined;
  }

  const parsed = new Date(`${trimmed}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) {
    return undefined;
  }

  return trimmed;
};

const normalizeBucketMode = (value: unknown): PlannerState['bucketMode'] => {
  if (value === 'amount' || value === 'percent_income') {
    return value;
  }

  if (value === 'percent_residual') {
    return 'percent_income';
  }

  return 'amount';
};

const normalizePlannerState = (state: PlannerState): PlannerState => {
  const defaults = createDefaultPlannerState();
  const optimizerSettingsRaw = (state as unknown as { optimizerSettings?: Record<string, unknown> }).optimizerSettings;
  const normalizedOptimizerSettings = {
    amountStep: Math.max(50, Math.round(finiteOr(optimizerSettingsRaw?.amountStep, DEFAULT_OPTIMIZER_SETTINGS.amountStep))),
    runtimeBudgetMs: Math.max(
      500,
      Math.round(finiteOr(optimizerSettingsRaw?.runtimeBudgetMs, DEFAULT_OPTIMIZER_SETTINGS.runtimeBudgetMs)),
    ),
    objectiveMode: 'time_weighted_net_worth' as const,
    residualPolicy: 'disallow_negative' as const,
    bucketTargetMode: 'fixed' as const,
  };

  return {
    projectionYears: Math.max(1, Math.round(finiteOr(state.projectionYears, defaults.projectionYears))),
    annualInflationRatePct: finiteOr(state.annualInflationRatePct, defaults.annualInflationRatePct),
    incomeMonthly: finiteOr(state.incomeMonthly, defaults.incomeMonthly),
    incomeAnnualGrowthPct: finiteOr(state.incomeAnnualGrowthPct, defaults.incomeAnnualGrowthPct),
    consumablesMode: state.consumablesMode === 'percent_income' ? 'percent_income' : 'amount',
    consumablesValue: finiteOr(state.consumablesValue, defaults.consumablesValue),
    billsMonthly: finiteOr(state.billsMonthly, defaults.billsMonthly),
    tithingPct: finiteOr(state.tithingPct, defaults.tithingPct),
    bucketMode: normalizeBucketMode((state as unknown as { bucketMode?: unknown }).bucketMode),
    bucketValue: finiteOr(state.bucketValue, defaults.bucketValue),
    optimizerSettings: normalizedOptimizerSettings,
    accounts: state.accounts.map((account) => ({
      ...account,
      name: typeof account.name === 'string' ? account.name : 'Account',
      startingBalance: finiteOr(account.startingBalance, 0),
      annualRatePct: finiteOr(account.annualRatePct, 0),
      compoundingFrequency: account.compoundingFrequency === 'daily' ? 'daily' : 'monthly',
      monthlyContribution: finiteOr(account.monthlyContribution, 0),
      monthlyPayment: finiteOr(account.monthlyPayment, 0),
      optimizerMinPaymentMonthly:
        account.optimizerMinPaymentMonthly === undefined
          ? undefined
          : Math.max(0, finiteOr(account.optimizerMinPaymentMonthly, 0)),
      amortized: account.type === 'debt' ? Boolean(account.amortized) : false,
      amortizedStartDate: account.type === 'debt' ? normalizeDateValue(account.amortizedStartDate) : undefined,
      escrowMonthly: account.type === 'debt' ? Math.max(0, finiteOr(account.escrowMonthly, 0)) : undefined,
      originationAmount: account.type === 'debt' ? Math.max(0, finiteOr(account.originationAmount, account.startingBalance)) : undefined,
      amortizationTermYears: account.type === 'debt' ? Math.max(1, Math.round(finiteOr(account.amortizationTermYears, 30))) : undefined,
      snowballEnabled: account.type === 'debt' ? Boolean(account.snowballEnabled) : false,
      enabled: Boolean(account.enabled),
    })),
    events: state.events.map((event) => ({
      ...event,
      name: typeof event.name === 'string' ? event.name : 'Event',
      amount: finiteOr(event.amount, 0),
      monthOfYear: event.monthOfYear === undefined ? undefined : Math.max(1, Math.min(12, Math.round(finiteOr(event.monthOfYear, 1)))),
      oneTimeMonthIndex:
        event.oneTimeMonthIndex === undefined ? undefined : Math.max(0, Math.round(finiteOr(event.oneTimeMonthIndex, 0))),
      startMonthIndex: Math.max(0, Math.round(finiteOr(event.startMonthIndex, 0))),
      endMonthIndex:
        event.endMonthIndex === undefined ? undefined : Math.max(0, Math.round(finiteOr(event.endMonthIndex, 0))),
    })),
  };
};

export const getStorageKey = (): string => STORAGE_KEY;

export const loadPlannerState = (): PlannerState => {
  const fallback = createDefaultPlannerState();

  try {
    const raw = localStorage.getItem(STORAGE_KEY);

    if (!raw) {
      return fallback;
    }

    const parsed = JSON.parse(raw) as PersistedEnvelope;

    if (!isObject(parsed) || parsed.schemaVersion !== SCHEMA_VERSION || !isPlannerState(parsed.state)) {
      return fallback;
    }

    return normalizePlannerState(parsed.state);
  } catch {
    return fallback;
  }
};

export const savePlannerState = (state: PlannerState): void => {
  const payload: PersistedEnvelope = {
    schemaVersion: SCHEMA_VERSION,
    savedAt: new Date().toISOString(),
    state,
  };

  localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
};

export const exportPlannerState = (state: PlannerState): string =>
  JSON.stringify(
    {
      schemaVersion: SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      state: normalizePlannerState(state),
    },
    null,
    2,
  );

export const importPlannerState = (raw: string): PlannerState => {
  const parsed = JSON.parse(raw) as { schemaVersion?: number; state?: unknown };

  if (!isObject(parsed) || parsed.schemaVersion !== SCHEMA_VERSION || !isPlannerState(parsed.state)) {
    throw new Error('Invalid planner JSON schema.');
  }

  return normalizePlannerState(parsed.state);
};
