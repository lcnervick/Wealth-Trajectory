import { createDefaultPlannerState, DEFAULT_OPTIMIZER_SETTINGS } from './defaults';
import { HARD_LIMITS, clamp, clampAbs } from './limits';
import type { PlannerState } from './types';

const STORAGE_KEY = 'wealth-trajectory-planner:v1';
const SCHEMA_VERSION = 1;

interface PersistedEnvelope {
  schemaVersion: number;
  savedAt: string;
  state: PlannerState;
}

export interface ImportPlannerReport {
  state: PlannerState;
  notices: string[];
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

const pushNotice = (notices: string[] | undefined, message: string): void => {
  if (!notices) {
    return;
  }

  if (!notices.includes(message)) {
    notices.push(message);
  }
};

export const sanitizePlannerState = (state: PlannerState, notices?: string[]): PlannerState => {
  const defaults = createDefaultPlannerState();
  const optimizerSettingsRaw = (state as unknown as { optimizerSettings?: Record<string, unknown> }).optimizerSettings;
  const normalizedProjectionYears = clamp(
    Math.round(finiteOr(state.projectionYears, defaults.projectionYears)),
    1,
    HARD_LIMITS.maxProjectionYears,
  );
  if (normalizedProjectionYears !== Math.round(finiteOr(state.projectionYears, defaults.projectionYears))) {
    pushNotice(notices, `Projection years was clamped to ${HARD_LIMITS.maxProjectionYears} or less.`);
  }

  const normalizedAccountsInput = state.accounts.slice(0, HARD_LIMITS.maxAccounts);
  if (normalizedAccountsInput.length !== state.accounts.length) {
    pushNotice(notices, `Account list was truncated to ${HARD_LIMITS.maxAccounts} accounts.`);
  }

  const normalizedEventsInput = state.events.slice(0, HARD_LIMITS.maxEvents);
  if (normalizedEventsInput.length !== state.events.length) {
    pushNotice(notices, `Event list was truncated to ${HARD_LIMITS.maxEvents} events.`);
  }

  const clampMoney = (value: number): number => clampAbs(value, HARD_LIMITS.maxAbsMoney);
  const clampRatePct = (value: number): number => clampAbs(value, HARD_LIMITS.maxAbsRatePct);
  const clampMonthIndex = (value: number): number => clamp(Math.round(value), 0, HARD_LIMITS.maxEventMonthIndex);

  const normalizedOptimizerSettings = {
    amountStep: clamp(
      Math.round(finiteOr(optimizerSettingsRaw?.amountStep, DEFAULT_OPTIMIZER_SETTINGS.amountStep)),
      HARD_LIMITS.minOptimizerAmountStep,
      HARD_LIMITS.maxOptimizerAmountStep,
    ),
    runtimeBudgetMs: clamp(
      Math.round(finiteOr(optimizerSettingsRaw?.runtimeBudgetMs, DEFAULT_OPTIMIZER_SETTINGS.runtimeBudgetMs)),
      HARD_LIMITS.minOptimizerRuntimeMs,
      HARD_LIMITS.maxOptimizerRuntimeMs,
    ),
    objectiveMode: 'time_weighted_net_worth' as const,
    residualPolicy: 'disallow_negative' as const,
    bucketTargetMode: 'fixed' as const,
  };

  return {
    projectionYears: normalizedProjectionYears,
    annualInflationRatePct: clampRatePct(finiteOr(state.annualInflationRatePct, defaults.annualInflationRatePct)),
    incomeMonthly: clampMoney(finiteOr(state.incomeMonthly, defaults.incomeMonthly)),
    incomeAnnualGrowthPct: clampRatePct(finiteOr(state.incomeAnnualGrowthPct, defaults.incomeAnnualGrowthPct)),
    consumablesMode: state.consumablesMode === 'percent_income' ? 'percent_income' : 'amount',
    consumablesValue:
      state.consumablesMode === 'percent_income'
        ? clamp(finiteOr(state.consumablesValue, defaults.consumablesValue), 0, 100)
        : clampMoney(finiteOr(state.consumablesValue, defaults.consumablesValue)),
    billsMonthly: clampMoney(finiteOr(state.billsMonthly, defaults.billsMonthly)),
    tithingPct: clamp(finiteOr(state.tithingPct, defaults.tithingPct), 0, 100),
    bucketMode: normalizeBucketMode((state as unknown as { bucketMode?: unknown }).bucketMode),
    bucketValue: clampMoney(finiteOr(state.bucketValue, defaults.bucketValue)),
    optimizerSettings: normalizedOptimizerSettings,
    accounts: normalizedAccountsInput.map((account) => ({
      ...account,
      name: typeof account.name === 'string' ? account.name : 'Account',
      startingBalance: Math.max(0, clampMoney(finiteOr(account.startingBalance, 0))),
      annualRatePct: clampRatePct(finiteOr(account.annualRatePct, 0)),
      compoundingFrequency: account.compoundingFrequency === 'daily' ? 'daily' : 'monthly',
      monthlyContribution: Math.max(0, clampMoney(finiteOr(account.monthlyContribution, 0))),
      monthlyPayment: Math.max(0, clampMoney(finiteOr(account.monthlyPayment, 0))),
      optimizerMinPaymentMonthly:
        account.optimizerMinPaymentMonthly === undefined
          ? undefined
          : Math.max(0, clampMoney(finiteOr(account.optimizerMinPaymentMonthly, 0))),
      amortized: account.type === 'debt' ? Boolean(account.amortized) : false,
      amortizedStartDate: account.type === 'debt' ? normalizeDateValue(account.amortizedStartDate) : undefined,
      escrowMonthly: account.type === 'debt' ? Math.max(0, clampMoney(finiteOr(account.escrowMonthly, 0))) : undefined,
      originationAmount:
        account.type === 'debt'
          ? Math.max(0, clampMoney(finiteOr(account.originationAmount, account.startingBalance)))
          : undefined,
      amortizationTermYears: account.type === 'debt' ? clamp(Math.round(finiteOr(account.amortizationTermYears, 30)), 1, 50) : undefined,
      snowballEnabled: account.type === 'debt' ? Boolean(account.snowballEnabled) : false,
      enabled: Boolean(account.enabled),
    })),
    events: normalizedEventsInput.map((event) => ({
      ...event,
      name: typeof event.name === 'string' ? event.name : 'Event',
      amount: Math.max(0, clampMoney(finiteOr(event.amount, 0))),
      monthOfYear: event.monthOfYear === undefined ? undefined : clamp(Math.round(finiteOr(event.monthOfYear, 1)), 1, 12),
      oneTimeMonthIndex: event.oneTimeMonthIndex === undefined ? undefined : clampMonthIndex(finiteOr(event.oneTimeMonthIndex, 0)),
      startMonthIndex: clampMonthIndex(finiteOr(event.startMonthIndex, 0)),
      endMonthIndex: event.endMonthIndex === undefined ? undefined : clampMonthIndex(finiteOr(event.endMonthIndex, 0)),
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

    return sanitizePlannerState(parsed.state);
  } catch {
    return fallback;
  }
};

export const savePlannerState = (state: PlannerState): void => {
  const payload: PersistedEnvelope = {
    schemaVersion: SCHEMA_VERSION,
    savedAt: new Date().toISOString(),
    state: sanitizePlannerState(state),
  };

  localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
};

export const exportPlannerState = (state: PlannerState): string =>
  JSON.stringify(
    {
      schemaVersion: SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      state: sanitizePlannerState(state),
    },
    null,
    2,
  );

export const importPlannerStateWithReport = (raw: string): ImportPlannerReport => {
  if (raw.length > HARD_LIMITS.maxImportBytes) {
    throw new Error(`Import file is too large. Maximum allowed size is ${HARD_LIMITS.maxImportBytes} bytes.`);
  }

  const parsed = JSON.parse(raw) as { schemaVersion?: number; state?: unknown };

  if (!isObject(parsed) || parsed.schemaVersion !== SCHEMA_VERSION || !isPlannerState(parsed.state)) {
    throw new Error('Invalid planner JSON schema.');
  }

  const notices: string[] = [];
  return {
    state: sanitizePlannerState(parsed.state, notices),
    notices,
  };
};

export const importPlannerState = (raw: string): PlannerState => importPlannerStateWithReport(raw).state;
