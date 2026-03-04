
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, DragEvent, FocusEvent } from 'react';
import { createDefaultPlannerState } from './planner/defaults';
import { clampPercent, formatCurrency, formatNumber, toNumber } from './planner/format';
import { buildOptimizeCandidates } from './planner/optimizer';
import { getAccountEndBalances, getAccountRows, runProjection } from './planner/projection';
import {
  exportPlannerState,
  getStorageKey,
  importPlannerStateWithReport,
  loadPlannerState,
  sanitizePlannerState,
  savePlannerState,
} from './planner/storage';
import type {
  Account,
  ConsumablesMode,
  PlannerState,
  ProjectionResult,
  ProjectionRow,
  ScheduledEvent,
} from './planner/types';
import { HARD_LIMITS } from './planner/limits';
import type { OptimizeCandidate } from './planner/optimizer';
import { uid } from './planner/uid';
import { validatePlannerState } from './planner/validation';
import optimizerPhrases from './data/optimizer-phrases.json';
import {
  ensureGrandfathering,
  ONBOARDING_STORAGE_KEY,
  saveOnboardingState,
  shouldAutoStartTour,
  shouldShowTerms,
} from './onboarding/storage';
import type { OnboardingState } from './onboarding/storage';
import { introContent } from './onboarding/intro-content';
import { buildTourSteps } from './onboarding/tour';
import type { TourStep } from './onboarding/tour';

const saveDelayMs = 300;
const themeStorageKey = 'wealth-planner-theme';
const plannerStorageKey = getStorageKey();
const tourTargetRetryAttempts = 10;
const tourTargetRetryDelayMs = 80;
const payoffProjectionMaxYears = 100;
const tourMinRecommendedWidthPx = 1080;
const appIconSrc = `${import.meta.env.BASE_URL}large_icon_small.png`;
const venmoPaySrc = `${import.meta.env.BASE_URL}venmo-pay.png`;

interface TourTargetRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

const accountTypeLabel: Record<Account['type'], string> = {
  debt: 'Debt',
  asset: 'Asset',
  bucket: 'Bucket',
};

const accountTypeBadgeClass: Record<Account['type'], string> = {
  debt: 'border-rose-700/70 bg-rose-950/40 text-rose-200',
  asset: 'border-emerald-700/70 bg-emerald-950/40 text-emerald-200',
  bucket: 'border-amber-700/70 bg-amber-950/40 text-amber-200',
};

interface InfoContent {
  title: string;
  details: string[];
}

const FIELD_INFO: Record<string, InfoContent> = {
  projection_years: {
    title: 'Projection Years',
    details: [
      'Sets how long the simulation runs in monthly steps.',
      'Longer horizons amplify compounding and long-term debt effects.',
    ],
  },
  monthly_income: {
    title: 'Monthly Income',
    details: [
      'Base monthly income used for cash-flow calculations.',
      'Higher income increases available residual for debt, assets, and buckets.',
    ],
  },
  income_growth_pct: {
    title: 'Annual Income Growth %',
    details: [
      'Annual income growth applied monthly as a compounded rate.',
      'Higher growth expands future cash flow and snowball capacity.',
    ],
  },
  monthly_bills: {
    title: 'Monthly Bills',
    details: [
      'Fixed monthly bills deducted before residual allocation.',
      'Higher bills reduce funds available for contributions and debt payoff.',
    ],
  },
  tithing_pct: {
    title: 'Tithing %',
    details: [
      'Percent of monthly income allocated before residual is calculated.',
      'Increasing this lowers remaining cash available to the planner.',
    ],
  },
  consumables_value: {
    title: 'Consumables',
    details: [
      'Flexible spending set as either a dollar amount or percent of income.',
      'This is deducted before account allocations each month.',
      'Use the $ / % buttons to switch between fixed dollars and percent of monthly income.',
    ],
  },
  growth_bucket_value: {
    title: 'Allocation Cards',
    details: [
      'These cards summarize how current cash flow is allocated using projection-engine math.',
      'Mortgage Amount shows required mortgage reserve for snowball mortgages plus any non-snowball mortgage cash outflows.',
      'Asset Contributions shows fixed monthly contributions to asset/bucket accounts.',
      'Left For Snowball shows dynamic pool dollars available for non-mortgage debt snowballing.',
    ],
  },
  left_for_snowball: {
    title: 'Left For Snowball',
    details: [
      'A debt snowball means you keep a fixed total debt pool each month and roll freed dollars forward as debts are paid off.',
      'In this planner, monthly cash starts as Income - Consumables - Bills - Tithing.',
      'From that amount, the engine reserves required mortgage payment behavior first, then fixed asset/bucket contributions.',
      'What remains is the snowball pool for debt accounts that have Snowball enabled.',
      'Snowball-enabled debts are funded in account list order (with mortgage-specific handling), and each debt draw is capped by that debt target and remaining balance.',
      'If a debt hits zero, unused dollars continue to the next eligible debt instead of disappearing.',
      'This card is a first-month snapshot; values can change over time if income growth, events, or account balances change.',
    ],
  },
  optimizer_preview: {
    title: 'Optimizer Preview',
    details: [
      'The slider is sorted by end-horizon net worth from lowest (0) to highest (100).',
      'Time-Weighted Score rewards net-worth gains that happen earlier in the timeline.',
      'Debt Exposure Score (1-10) summarizes debt burden over time; higher is better (less debt drag).',
      'Asset Growth Score (1-10) summarizes asset build-up over time; higher is better.',
    ],
  },
  account_name: {
    title: 'Account Name',
    details: [
      'Display label for this account across cards, tables, and events.',
      'Changing the name does not change calculations.',
    ],
  },
  account_starting_balance: {
    title: 'Current Balance',
    details: [
      'Beginning balance at month 0 of the projection.',
      'Debt balances are owed amounts; assets/buckets are owned balances.',
    ],
  },
  account_annual_rate: {
    title: 'Annual Rate %',
    details: [
      'Annual interest/return rate for this account.',
      'Debt rates grow owed balances; asset/bucket rates grow invested balances.',
    ],
  },
  account_monthly_amount: {
    title: 'Monthly Amount',
    details: [
      'For debt accounts this is monthly payment; for asset/bucket accounts this is monthly contribution.',
      'For debt accounts, if snowball is enabled, this acts as a target amount drawn from the leftover monthly pool.',
    ],
  },
  account_min_amount: {
    title: 'Min Amount',
    details: [
      'Optimizer floor used to prevent suggestions below this monthly amount.',
      'It does not directly force projection math outside optimizer logic.',
    ],
  },
  account_type: {
    title: 'Account Type',
    details: [
      'Chooses debt, asset, or bucket behavior.',
      'Type determines sign conventions and whether amounts are payments or contributions.',
    ],
  },
  account_compounding: {
    title: 'Compounding',
    details: [
      'Selects monthly or daily compounding for interest/returns.',
      'Daily uses month-length/day-count math and can change month-to-month results.',
    ],
  },
  account_amortized: {
    title: 'Mortgage',
    details: [
      'Debt-only option that applies mortgage-style amortization settings.',
      'Baseline payment is computed from origination amount, term years, and APR.',
      'Before the amortization start date, no payment is applied for that account.',
      'For snowballing, mortgage required payment is reserved first each month, and any leftover snowball dollars are applied back into mortgage extra principal.',
    ],
  },
  account_amortized_start_date: {
    title: 'Amortization Start Date',
    details: [
      'Start date that controls when amortized debt payments begin.',
      'From that month forward, the table uses the account monthly payment value.',
      'Format must be YYYY-MM-DD.',
    ],
  },
  account_escrow_monthly: {
    title: 'Escrow Monthly',
    details: [
      'Debt-only field for amortized loans where total payment includes escrow.',
      'Escrow is treated as cash outflow but does not reduce loan balance.',
      'Any amount above the baseline amortized P&I (after escrow) is treated as extra principal.',
    ],
  },
  account_origination_amount: {
    title: 'Origination Amount',
    details: [
      'Original loan amount used to compute scheduled amortized principal-and-interest payment.',
      'Used only for amortized debt accounts.',
    ],
  },
  account_amortization_term_years: {
    title: 'Term (Years)',
    details: [
      'Loan term in years for amortized schedule calculation (for example 30).',
      'Used with origination amount and APR to compute baseline amortized payment.',
    ],
  },
  account_enabled: {
    title: 'Enabled',
    details: [
      'Enabled accounts are included in projections and totals.',
      'Disabled accounts remain in the list but are ignored by simulation and optimizer edits.',
    ],
  },
  account_snowball: {
    title: 'Snowball',
    details: [
      'Debt-only setting: when enabled, this debt draws from the leftover monthly pool in payoff order.',
      'When disabled, the debt uses its fixed monthly amount outside snowball sequencing.',
    ],
  },
  metrics_view: {
    title: 'Metrics View',
    details: [
      'Changes the selected-account table aggregation to monthly, quarterly, or annual periods.',
      'The underlying simulation is still monthly; this only changes presentation.',
    ],
  },
  event_name: {
    title: 'Event Name',
    details: [
      'Label for the scheduled event.',
      'Name is descriptive only and does not affect calculations.',
    ],
  },
  event_target: {
    title: 'Target Account',
    details: [
      'The account that receives this event amount.',
      'Credits/debits are interpreted by account type using debt/asset sign rules.',
    ],
  },
  event_kind: {
    title: 'Event Kind',
    details: [
      'Credit or debit event direction.',
      'For debt accounts, credits reduce balance; debits increase balance.',
    ],
  },
  event_amount: {
    title: 'Event Amount',
    details: [
      'Absolute amount applied when the event is active for a month.',
      'Combined with frequency/timing to produce recurring or one-time balance changes.',
    ],
  },
  event_frequency: {
    title: 'Event Frequency',
    details: [
      'How often the event applies: monthly, yearly, or one-time.',
      'Frequency controls which extra timing fields are used.',
    ],
  },
  event_month_of_year: {
    title: 'Month Of Year',
    details: [
      'For yearly events, selects which calendar month receives the event.',
      'Value should be 1 through 12.',
    ],
  },
  event_occurs_after: {
    title: 'Occurs After (Months)',
    details: [
      'For one-time events, sets how many months after start the event occurs.',
      'Only one month is affected.',
    ],
  },
  event_start_after: {
    title: 'Start After (Months)',
    details: [
      'Sets when a recurring event begins relative to projection start.',
      'Useful for delayed reimbursements or planned future changes.',
    ],
  },
  event_duration: {
    title: 'Duration',
    details: [
      'Controls how long a recurring event remains active.',
      'Uses months for monthly frequency and years for yearly frequency.',
    ],
  },
};

const FIELD_DEFINITIONS: Record<string, string> = {
  projection_years: 'How many years into the future the planner will simulate.',
  monthly_income: 'Your starting take-home income per month before expenses and allocations.',
  income_growth_pct: 'How much you expect monthly income to grow each year.',
  monthly_bills: 'Recurring fixed monthly costs you must pay first.',
  tithing_pct: 'The percent of income set aside each month before other allocations.',
  consumables_value: 'Flexible lifestyle spending each month, entered as dollars or as a percent of income.',
  growth_bucket_value: 'Read-only allocation summary for mortgage reserve, asset contributions, and snowball pool.',
  left_for_snowball:
    'The part of available monthly cash left for snowball-enabled debt payments after required mortgage behavior and fixed contributions are reserved.',
  optimizer_preview: 'A what-if mode that shows candidate account settings before you apply them.',
  account_name: 'The label used to identify this account throughout the app.',
  account_starting_balance: 'The account balance right now at the start of the projection.',
  account_annual_rate: 'The yearly interest rate or return rate for this account.',
  account_monthly_amount: 'The planned monthly payment (debt) or contribution (asset/bucket) for this account.',
  account_min_amount: 'The minimum monthly amount the optimizer should not go below for this account.',
  account_type: 'Classifies the account as debt, asset, or bucket, which changes how math is applied.',
  account_compounding:
    'Compounding means interest builds on top of prior interest over time; this chooses whether that happens monthly or daily.',
  account_amortized: 'Turns debt into a mortgage-style schedule with principal and interest behavior.',
  account_amortized_start_date: 'The date the mortgage amortization schedule begins.',
  account_escrow_monthly: 'The escrow portion of a mortgage payment that does not reduce principal.',
  account_origination_amount: 'The original loan amount used to compute the mortgage payment schedule.',
  account_amortization_term_years: 'The mortgage length in years used for amortization math.',
  account_enabled: 'Whether this account is included in projections and optimizer runs.',
  account_snowball: 'Debt-only: whether this account receives dynamic money from the leftover monthly pool in payoff order.',
  metrics_view: 'How the table is grouped for display: monthly, quarterly, or yearly.',
  event_name: 'A label so you can recognize this scheduled event.',
  event_target: 'The account that this event adds to or subtracts from.',
  event_kind: 'Direction of the event: credit or debit.',
  event_amount: 'The dollar amount applied each time this event runs.',
  event_frequency: 'How often the event runs: monthly, yearly, or one time.',
  event_month_of_year: 'For yearly events, which month number (1-12) the event occurs in.',
  event_occurs_after: 'For one-time events, how many months from now it should occur.',
  event_start_after: 'For recurring events, how many months from now the event starts.',
  event_duration: 'How long a recurring event remains active once it starts.',
};

const ensureSelection = (currentId: string, fallbackIds: string[]): string => {
  if (fallbackIds.length === 0) {
    return '';
  }

  if (fallbackIds.includes(currentId)) {
    return currentId;
  }

  return fallbackIds[0];
};

const createAccount = (): Account => ({
  id: uid(),
  name: 'New Account',
  type: 'asset',
  startingBalance: 0,
  annualRatePct: 0,
  compoundingFrequency: 'monthly',
  monthlyContribution: 0,
  monthlyPayment: 0,
  optimizerMinPaymentMonthly: undefined,
  amortized: false,
  amortizedStartDate: undefined,
  escrowMonthly: undefined,
  originationAmount: undefined,
  amortizationTermYears: undefined,
  snowballEnabled: false,
  enabled: true,
});

const createEvent = (targetAccountId: string): ScheduledEvent => ({
  id: uid(),
  name: 'New Event',
  targetAccountId,
  kind: 'credit',
  amount: 0,
  frequency: 'monthly',
  monthOfYear: 1,
  oneTimeMonthIndex: 0,
  startMonthIndex: 0,
  endMonthIndex: 11,
});

const toNonNegativeInt = (value: number): number => Math.max(0, Math.round(value));
const toPositiveInt = (value: number): number => Math.max(1, Math.round(value));

const getEventDurationUnits = (event: ScheduledEvent, horizonMonths: number): number => {
  if (event.frequency === 'one_time') {
    return 1;
  }

  if (event.endMonthIndex === undefined) {
    return event.frequency === 'yearly' ? Math.max(1, Math.ceil(horizonMonths / 12)) : Math.max(1, horizonMonths);
  }

  const spanMonths = Math.max(1, event.endMonthIndex - event.startMonthIndex + 1);
  return event.frequency === 'yearly' ? Math.max(1, Math.ceil(spanMonths / 12)) : spanMonths;
};

const withEventDurationUnits = (
  event: ScheduledEvent,
  durationUnits: number,
  frequencyOverride?: ScheduledEvent['frequency'],
): ScheduledEvent => {
  const frequency = frequencyOverride ?? event.frequency;
  const start = toNonNegativeInt(event.startMonthIndex);
  const units = toPositiveInt(durationUnits);

  if (frequency === 'one_time') {
    const oneTimeMonthIndex = toNonNegativeInt(event.oneTimeMonthIndex ?? start);
    return {
      ...event,
      frequency,
      startMonthIndex: oneTimeMonthIndex,
      oneTimeMonthIndex,
      endMonthIndex: oneTimeMonthIndex,
    };
  }

  const spanMonths = frequency === 'yearly' ? units * 12 : units;

  return {
    ...event,
    frequency,
    startMonthIndex: start,
    endMonthIndex: start + spanMonths - 1,
  };
};

const withEventFrequency = (
  event: ScheduledEvent,
  nextFrequency: ScheduledEvent['frequency'],
  horizonMonths: number,
): ScheduledEvent => {
  if (event.frequency === nextFrequency) {
    return event;
  }

  if (nextFrequency === 'one_time') {
    const occurrenceMonth = toNonNegativeInt(event.startMonthIndex);
    return {
      ...event,
      frequency: 'one_time',
      startMonthIndex: occurrenceMonth,
      oneTimeMonthIndex: occurrenceMonth,
      endMonthIndex: occurrenceMonth,
    };
  }

  const currentDurationMonths =
    event.frequency === 'yearly'
      ? getEventDurationUnits(event, horizonMonths) * 12
      : getEventDurationUnits(event, horizonMonths);

  const nextDurationUnits =
    nextFrequency === 'yearly'
      ? Math.max(1, Math.ceil(currentDurationMonths / 12))
      : Math.max(1, currentDurationMonths);

  return withEventDurationUnits(
    {
      ...event,
      frequency: nextFrequency,
      monthOfYear: event.monthOfYear ?? 1,
      startMonthIndex: toNonNegativeInt(event.startMonthIndex),
    },
    nextDurationUnits,
    nextFrequency,
  );
};

const toPercentValue = (amount: number, income: number): number => {
  if (income <= 0) {
    return 0;
  }

  return Math.round(clampPercent((amount / income) * 100) * 100) / 100;
};

const toAmountValue = (percent: number, income: number): number => income * (clampPercent(percent) / 100);
const toAmountValueFloored = (percent: number, income: number): number => Math.floor(toAmountValue(percent, income));

const getMonthlyAmount = (account: Account): number =>
  account.type === 'debt' ? account.monthlyPayment : account.monthlyContribution;

const withMonthlyAmount = (account: Account, amount: number): Account => {
  if (account.type === 'debt') {
    return {
      ...account,
      monthlyPayment: amount,
      monthlyContribution: 0,
    };
  }

  return {
    ...account,
    monthlyContribution: amount,
    monthlyPayment: 0,
  };
};

const withAccountType = (account: Account, nextType: Account['type']): Account => {
  const currentAmount = getMonthlyAmount(account);

  if (nextType === 'debt') {
    return {
      ...account,
      type: nextType,
      monthlyPayment: currentAmount,
      monthlyContribution: 0,
      optimizerMinPaymentMonthly: account.optimizerMinPaymentMonthly ?? Math.max(0, currentAmount),
      amortized: account.amortized ?? false,
      escrowMonthly: Math.max(0, account.escrowMonthly ?? 0),
      originationAmount: Math.max(0, account.originationAmount ?? account.startingBalance),
      amortizationTermYears: Math.max(1, Math.round(account.amortizationTermYears ?? 30)),
      snowballEnabled: account.snowballEnabled,
    };
  }

  return {
    ...account,
    type: nextType,
    monthlyContribution: currentAmount,
    monthlyPayment: 0,
    optimizerMinPaymentMonthly: undefined,
    amortized: false,
    amortizedStartDate: undefined,
    escrowMonthly: undefined,
    originationAmount: undefined,
    amortizationTermYears: undefined,
    snowballEnabled: false,
  };
};

const reorderById = <T extends { id: string }>(items: T[], sourceId: string, targetId: string): T[] => {
  const sourceIndex = items.findIndex((item) => item.id === sourceId);
  const targetIndex = items.findIndex((item) => item.id === targetId);

  if (sourceIndex < 0 || targetIndex < 0 || sourceIndex === targetIndex) {
    return items;
  }

  const copy = [...items];
  const [moved] = copy.splice(sourceIndex, 1);
  copy.splice(targetIndex, 0, moved);
  return copy;
};

interface PopoverPosition {
  left: number;
  top: number;
}

interface MenuSize {
  width: number;
  height: number;
}

type MetricsView = 'monthly' | 'quarterly' | 'annual';

const parseYearMonth = (dateLabel: string): { year: number; month: number } => {
  const [yearRaw, monthRaw] = dateLabel.split('-');
  const year = Number(yearRaw);
  const month = Number(monthRaw);
  return {
    year: Number.isFinite(year) ? year : 0,
    month: Number.isFinite(month) ? month : 1,
  };
};

interface AccountTableRow extends ProjectionRow {
  paymentApplied: number;
  interestPaid: number;
  principalPaid: number;
  extraPrincipalPaid: number;
}

const buildAccountTableRows = (rows: ProjectionRow[]): AccountTableRow[] =>
  rows.map((row) => {
    const paymentApplied = row.paymentApplied ?? Math.max(0, -row.contributionOrPayment);
    const interestPaid = row.interestPaid ?? Math.min(paymentApplied, Math.max(0, row.interestDelta));
    const totalPrincipalPaid = Math.max(0, paymentApplied - interestPaid);
    const extraPrincipalPaid = Math.max(0, row.extraPrincipalPaid ?? 0);
    const principalPaid = Math.max(0, row.principalPaid ?? totalPrincipalPaid - extraPrincipalPaid);

    return {
      ...row,
      paymentApplied,
      interestPaid,
      principalPaid,
      extraPrincipalPaid,
    };
  });

const aggregateProjectionRows = (rows: AccountTableRow[], view: MetricsView): AccountTableRow[] => {
  if (view === 'monthly') {
    return rows;
  }

  const grouped: AccountTableRow[] = [];
  let currentKey = '';
  let currentRow: AccountTableRow | null = null;

  for (const row of rows) {
    const { year, month } = parseYearMonth(row.dateLabel);
    const quarter = Math.floor((Math.max(1, month) - 1) / 3) + 1;
    const nextKey = view === 'annual' ? `${year}` : `${year}-Q${quarter}`;
    const nextLabel = view === 'annual' ? `${year}` : `${year}-Q${quarter}`;

    if (nextKey !== currentKey || currentRow === null) {
      if (currentRow !== null) {
        grouped.push(currentRow);
      }

      currentKey = nextKey;
      currentRow = {
        ...row,
        dateLabel: nextLabel,
      };
      continue;
    }

    currentRow = {
      ...currentRow,
      monthIndex: row.monthIndex,
      interestDelta: currentRow.interestDelta + row.interestDelta,
      contributionOrPayment: currentRow.contributionOrPayment + row.contributionOrPayment,
      eventDelta: currentRow.eventDelta + row.eventDelta,
      endBalance: row.endBalance,
      endBalanceReal: row.endBalanceReal,
      paymentApplied: currentRow.paymentApplied + row.paymentApplied,
      interestPaid: currentRow.interestPaid + row.interestPaid,
      principalPaid: currentRow.principalPaid + row.principalPaid,
      extraPrincipalPaid: currentRow.extraPrincipalPaid + row.extraPrincipalPaid,
    };
  }

  if (currentRow !== null) {
    grouped.push(currentRow);
  }

  return grouped;
};

interface ProjectionTotals {
  totalDebt: number;
  totalAssets: number;
  netWorth: number;
  scoreTimeWeightedNetWorth: number;
  debtArea: number;
  assetArea: number;
  debtFreeMonth?: number;
}

interface OptimizePreviewState {
  candidates: OptimizeCandidate[];
  selectedIndex: number;
  sliderValue: number;
  baselineMetrics: ProjectionTotals;
}

const OPTIMIZER_SLIDER_MIN = 0;
const OPTIMIZER_CANDIDATE_POINTS = 25;
const OPTIMIZER_MODAL_DURATION_MS = import.meta.env.MODE === 'test' ? 30 : 7500;
const OPTIMIZER_PHRASE_COUNT = 3;
const OPTIMIZER_PHRASE_SEGMENT_MS = OPTIMIZER_MODAL_DURATION_MS / OPTIMIZER_PHRASE_COUNT;
const OPTIMIZER_STATUS_LINES: string[] = optimizerPhrases;

const clonePlannerState = (value: PlannerState): PlannerState => {
  if (typeof structuredClone === 'function') {
    return structuredClone(value);
  }

  return JSON.parse(JSON.stringify(value)) as PlannerState;
};

const getProjectionTotals = (result: ProjectionResult): ProjectionTotals => {
  let totalDebt = 0;
  let totalAssets = 0;
  let scoreTimeWeightedNetWorth = 0;
  let debtArea = 0;
  let assetArea = 0;
  let debtFreeMonth: number | undefined;

  for (let monthIndex = 0; monthIndex < Math.max(1, result.horizonMonths); monthIndex += 1) {
    const debtAtMonth = result.accounts
      .filter((account) => account.type === 'debt')
      .reduce((sum, account) => sum + (result.rowsByAccount[account.id]?.[monthIndex]?.endBalance ?? 0), 0);
    const assetsAtMonth = result.accounts
      .filter((account) => account.type !== 'debt')
      .reduce((sum, account) => sum + (result.rowsByAccount[account.id]?.[monthIndex]?.endBalance ?? 0), 0);
    const horizon = Math.max(1, result.horizonMonths);
    const weight = 1 + ((horizon - 1 - monthIndex) / Math.max(1, horizon - 1));
    const netWorthAtMonth = assetsAtMonth - debtAtMonth;

    scoreTimeWeightedNetWorth += weight * netWorthAtMonth;
    debtArea += debtAtMonth;
    assetArea += assetsAtMonth;

    if (debtFreeMonth === undefined && debtAtMonth <= 0) {
      debtFreeMonth = monthIndex;
    }
  }

  for (const account of result.accounts) {
    const rows = result.rowsByAccount[account.id] ?? [];
    const endBalance = rows[rows.length - 1]?.endBalance ?? 0;

    if (account.type === 'debt') {
      totalDebt += endBalance;
      continue;
    }

    totalAssets += endBalance;
  }

  return {
    totalDebt,
    totalAssets,
    netWorth: totalAssets - totalDebt,
    scoreTimeWeightedNetWorth,
    debtArea,
    assetArea,
    debtFreeMonth,
  };
};

const formatMetricNumber = (value: number): string =>
  new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(value);

const formatDeltaNumber = (value: number): string => {
  const abs = formatMetricNumber(Math.abs(value));
  return value >= 0 ? `+${abs}` : `-${abs}`;
};
const formatScore = (value: number): string =>
  new Intl.NumberFormat('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(value);
const signedValueClass = (value: number, invert = false): string => {
  if (Math.abs(value) < 0.000001) {
    return 'text-slate-100';
  }

  const isPositive = value > 0;
  const isGood = invert ? !isPositive : isPositive;
  return isGood ? 'text-emerald-300' : 'text-rose-300';
};

const levelPercentFromIndex = (index: number, totalCandidates: number): number => {
  if (totalCandidates <= 1) {
    return 100;
  }

  return Math.round((Math.max(0, Math.min(totalCandidates - 1, index)) / (totalCandidates - 1)) * 100);
};

const toTenPointScore = (value: number, min: number, max: number, invert = false): number => {
  if (!Number.isFinite(value) || !Number.isFinite(min) || !Number.isFinite(max)) {
    return 1;
  }

  if (max <= min) {
    return 10;
  }

  const ratio = (value - min) / (max - min);
  const normalized = invert ? 1 - ratio : ratio;
  const score = 1 + normalized * 9;
  return Math.round(Math.max(1, Math.min(10, score)) * 10) / 10;
};

const sampleCandidatesByNetWorth = (candidates: OptimizeCandidate[], points: number): OptimizeCandidate[] => {
  if (candidates.length <= points) {
    return [...candidates].sort((a, b) => a.netWorthEnd - b.netWorthEnd);
  }

  const ordered = [...candidates].sort((a, b) => a.netWorthEnd - b.netWorthEnd);
  const selectedIndexes = new Set<number>();

  for (let point = 0; point < points; point += 1) {
    const ratio = points <= 1 ? 0 : point / (points - 1);
    selectedIndexes.add(Math.round(ratio * (ordered.length - 1)));
  }

  const sampled = [...selectedIndexes]
    .sort((a, b) => a - b)
    .map((index) => ordered[index])
    .filter((candidate): candidate is OptimizeCandidate => candidate !== undefined);

  if (sampled.length >= points) {
    return sampled;
  }

  const missing = points - sampled.length;
  const pool = ordered.filter((candidate) => !sampled.includes(candidate));
  for (let i = 0; i < missing && i < pool.length; i += 1) {
    sampled.push(pool[i]);
  }

  return sampled.sort((a, b) => a.netWorthEnd - b.netWorthEnd);
};

const pickRandomPhrases = (source: string[], count: number): string[] => {
  const fallback = ['Optimizing your plan...', 'Crunching numbers...', 'Almost there...'];
  const pool = source.length > 0 ? [...source] : fallback;
  const picks: string[] = [];

  while (picks.length < count) {
    if (pool.length === 0) {
      picks.push(fallback[picks.length % fallback.length]);
      continue;
    }

    const index = Math.floor(Math.random() * pool.length);
    const [next] = pool.splice(index, 1);
    picks.push(next ?? fallback[picks.length % fallback.length]);
  }

  return picks;
};

const waitMs = (durationMs: number): Promise<void> =>
  new Promise((resolve) => {
    window.setTimeout(resolve, Math.max(0, durationMs));
  });

const buildOptimizeCandidatesAsync = async (plannerState: PlannerState): Promise<OptimizeCandidate[]> => {
  if (import.meta.env.MODE === 'test' || typeof Worker === 'undefined') {
    return buildOptimizeCandidates(plannerState);
  }

  return await new Promise<OptimizeCandidate[]>((resolve) => {
    const worker = new Worker(new URL('./workers/optimizer.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<{ candidates?: OptimizeCandidate[]; error?: string }>) => {
      worker.terminate();
      if (event.data?.error) {
        resolve(buildOptimizeCandidates(plannerState));
        return;
      }
      resolve(event.data?.candidates ?? []);
    };
    worker.onerror = () => {
      worker.terminate();
      resolve(buildOptimizeCandidates(plannerState));
    };
    worker.postMessage({ state: plannerState });
  });
};

const hasPersistedPlannerData = (): boolean => {
  try {
    return localStorage.getItem(plannerStorageKey) !== null;
  } catch {
    return false;
  }
};

const shouldShowFirstRunIntro = (): boolean => {
  try {
    const plannerExists = localStorage.getItem(plannerStorageKey) !== null;
    const onboardingExists = localStorage.getItem(ONBOARDING_STORAGE_KEY) !== null;
    return !plannerExists && !onboardingExists;
  } catch {
    return false;
  }
};

const findByAriaLabel = (label: string): HTMLElement | null => {
  const matches = document.querySelectorAll<HTMLElement>('[aria-label]');
  for (const match of matches) {
    if (match.getAttribute('aria-label') === label) {
      return match;
    }
  }
  return null;
};

const getTargetRect = (element: HTMLElement): TourTargetRect => {
  const rect = element.getBoundingClientRect();
  return {
    top: rect.top,
    left: rect.left,
    width: rect.width,
    height: rect.height,
  };
};

function App() {
  const initOnboarding = (): OnboardingState => ensureGrandfathering(hasPersistedPlannerData());
  const initShowIntroModal = (): boolean => shouldShowFirstRunIntro();
  const [themeMode, setThemeMode] = useState<'light' | 'dark'>(() => {
    const saved = localStorage.getItem(themeStorageKey);
    if (saved === 'light' || saved === 'dark') {
      return saved;
    }

    return 'dark';
  });
  const [onboarding, setOnboarding] = useState<OnboardingState>(initOnboarding);
  const [showIntroModal, setShowIntroModal] = useState<boolean>(initShowIntroModal);
  const [showTermsModal, setShowTermsModal] = useState<boolean>(
    () => shouldShowTerms(initOnboarding()) && !initShowIntroModal(),
  );
  const [showTourViewportWarningModal, setShowTourViewportWarningModal] = useState<boolean>(false);
  const [showDonateModal, setShowDonateModal] = useState<boolean>(false);
  const [pendingTourAfterTerms, setPendingTourAfterTerms] = useState<boolean>(() => shouldShowTerms(initOnboarding()));
  const [tourActive, setTourActive] = useState<boolean>(false);
  const [tourSteps, setTourSteps] = useState<TourStep[]>([]);
  const [tourStepIndex, setTourStepIndex] = useState<number>(0);
  const [tourTargetRect, setTourTargetRect] = useState<TourTargetRect | null>(null);
  const [tourNotices, setTourNotices] = useState<string[]>([]);
  const [tourAddedEventId, setTourAddedEventId] = useState<string | null>(null);
  const [state, setState] = useState<PlannerState>(() => loadPlannerState());
  const [warningSnapshot, setWarningSnapshot] = useState<PlannerState>(() => clonePlannerState(state));
  const [selectedAccountId, setSelectedAccountId] = useState<string>('');
  const [metricsView, setMetricsView] = useState<MetricsView>('monthly');
  const [optimizePreview, setOptimizePreview] = useState<OptimizePreviewState | null>(null);
  const [optimizeSourceSnapshot, setOptimizeSourceSnapshot] = useState<PlannerState | null>(null);
  const [isOptimizing, setIsOptimizing] = useState<boolean>(false);
  const [optimizerNotice, setOptimizerNotice] = useState<string>('');
  const [optimizerPhraseCycle, setOptimizerPhraseCycle] = useState<string[]>(() =>
    pickRandomPhrases(OPTIMIZER_STATUS_LINES, OPTIMIZER_PHRASE_COUNT),
  );
  const [optimizerPhraseIndex, setOptimizerPhraseIndex] = useState<number>(0);
  const [optimizerProgressStarted, setOptimizerProgressStarted] = useState<boolean>(false);
  const [undoSnapshot, setUndoSnapshot] = useState<PlannerState | null>(null);
  const [importError, setImportError] = useState<string>('');
  const [importNotice, setImportNotice] = useState<string>('');
  const [draggedAccountId, setDraggedAccountId] = useState<string>('');
  const [dropTargetAccountId, setDropTargetAccountId] = useState<string>('');
  const [openMenuAccountId, setOpenMenuAccountId] = useState<string>('');
  const [numberDrafts, setNumberDrafts] = useState<Record<string, string>>({});
  const [menuPosition, setMenuPosition] = useState<PopoverPosition>({ left: 8, top: 8 });
  const [menuSize, setMenuSize] = useState<MenuSize>({ width: 252, height: 315 });
  const [activeInfoKey, setActiveInfoKey] = useState<string | null>(null);
  const [dismissedWarnings, setDismissedWarnings] = useState<string[]>([]);
  const [isLargeScreen, setIsLargeScreen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1280 : true,
  );
  const [collapsedSections, setCollapsedSections] = useState<{
    cashFlow: boolean;
    accounts: boolean;
    events: boolean;
  }>({
    cashFlow: false,
    accounts: false,
    events: false,
  });
  const tourAutoStartRef = useRef<boolean>(false);
  const tourFocusElementRef = useRef<HTMLElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const menuButtonRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    setState((prev) => {
      let changed = false;
      const accounts = prev.accounts.map((account) => {
        const normalizedCompounding =
          account.compoundingFrequency === 'monthly' || account.compoundingFrequency === 'daily'
            ? account.compoundingFrequency
            : ('monthly' as const);
        const normalizedSnowball =
          account.type === 'debt' && typeof account.snowballEnabled === 'boolean' ? account.snowballEnabled : false;
        const normalizedFloor =
          account.optimizerMinPaymentMonthly === undefined
            ? undefined
            : Math.max(0, Number.isFinite(account.optimizerMinPaymentMonthly) ? account.optimizerMinPaymentMonthly : 0);
        const normalizedAmortized = account.type === 'debt' ? Boolean(account.amortized) : false;
        const normalizedAmortizedStartDate =
          normalizedAmortized && typeof account.amortizedStartDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(account.amortizedStartDate)
            ? account.amortizedStartDate
            : undefined;
        const normalizedEscrowMonthly =
          account.type === 'debt'
            ? Math.max(0, Number.isFinite(account.escrowMonthly) ? (account.escrowMonthly as number) : 0)
            : undefined;
        const normalizedOriginationAmount =
          account.type === 'debt'
            ? Math.max(0, Number.isFinite(account.originationAmount) ? (account.originationAmount as number) : account.startingBalance)
            : undefined;
        const normalizedAmortizationTermYears =
          account.type === 'debt'
            ? Math.max(1, Math.round(Number.isFinite(account.amortizationTermYears) ? (account.amortizationTermYears as number) : 30))
            : undefined;

        if (
          normalizedCompounding === account.compoundingFrequency &&
          normalizedSnowball === account.snowballEnabled &&
          normalizedFloor === account.optimizerMinPaymentMonthly &&
          normalizedAmortized === account.amortized &&
          normalizedAmortizedStartDate === account.amortizedStartDate &&
          normalizedEscrowMonthly === account.escrowMonthly &&
          normalizedOriginationAmount === account.originationAmount &&
          normalizedAmortizationTermYears === account.amortizationTermYears
        ) {
          return account;
        }

        changed = true;
        return {
          ...account,
          compoundingFrequency: normalizedCompounding,
          optimizerMinPaymentMonthly: normalizedFloor,
          amortized: normalizedAmortized,
          amortizedStartDate: normalizedAmortizedStartDate,
          escrowMonthly: normalizedEscrowMonthly,
          originationAmount: normalizedOriginationAmount,
          amortizationTermYears: normalizedAmortizationTermYears,
          snowballEnabled: normalizedSnowball,
        };
      });

      return changed ? { ...prev, accounts } : prev;
    });
  }, []);

  const projection = useMemo(() => runProjection(state), [state]);
  const warningProjection = useMemo(() => runProjection(warningSnapshot), [warningSnapshot]);

  const endBalances = useMemo(
    () => getAccountEndBalances(projection, state.projectionYears * 12),
    [projection, state.projectionYears],
  );

  useEffect(() => {
    const enabledIds = endBalances.map((item) => item.accountId);
    setSelectedAccountId((current) => ensureSelection(current, enabledIds));
  }, [endBalances]);

  useEffect(() => {
    if (openMenuAccountId && !state.accounts.some((account) => account.id === openMenuAccountId)) {
      closeMenu();
    }
  }, [openMenuAccountId, state.accounts]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      savePlannerState(state);
    }, saveDelayMs);

    return () => window.clearTimeout(timer);
  }, [state]);

  useEffect(() => {
    localStorage.setItem(themeStorageKey, themeMode);
    document.documentElement.setAttribute('data-theme', themeMode);
  }, [themeMode]);

  useEffect(() => {
    if (tourAutoStartRef.current || showTermsModal || tourActive) {
      return;
    }

    if (!shouldAutoStartTour(onboarding)) {
      return;
    }

    tourAutoStartRef.current = true;
    setPendingTourAfterTerms(false);
    requestTourStart();
  }, [onboarding, showTermsModal, tourActive]);

  useEffect(() => () => clearTourFocus(), []);

  useEffect(() => {
    if (!isOptimizing) {
      setOptimizerProgressStarted(false);
      setOptimizerPhraseIndex(0);
      return;
    }

    setOptimizerPhraseIndex(0);
    const phraseIntervalId = window.setInterval(() => {
      setOptimizerPhraseIndex((current) => Math.min(OPTIMIZER_PHRASE_COUNT - 1, current + 1));
    }, OPTIMIZER_PHRASE_SEGMENT_MS);

    const frame = window.requestAnimationFrame(() => {
      setOptimizerProgressStarted(true);
    });

    return () => {
      window.clearInterval(phraseIntervalId);
      window.cancelAnimationFrame(frame);
    };
  }, [isOptimizing]);

  useEffect(() => {
    if (!activeInfoKey) {
      return;
    }

    const onEscape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setActiveInfoKey(null);
      }
    };

    window.addEventListener('keydown', onEscape);
    return () => {
      window.removeEventListener('keydown', onEscape);
    };
  }, [activeInfoKey]);

  useEffect(() => {
    const onWheel = (): void => {
      const activeElement = document.activeElement;
      if (activeElement instanceof HTMLInputElement && activeElement.type === 'number') {
        activeElement.blur();
      }
    };

    window.addEventListener('wheel', onWheel, { capture: true });
    return () => {
      window.removeEventListener('wheel', onWheel, { capture: true });
    };
  }, []);

  useEffect(() => {
    const onResize = (): void => {
      setIsLargeScreen(window.innerWidth >= 1280);
    };

    onResize();
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
    };
  }, []);

  const selectedAccount = useMemo(
    () => state.accounts.find((account) => account.id === selectedAccountId),
    [selectedAccountId, state.accounts],
  );
  const isSelectedDebtAccount = Boolean(selectedAccount?.type === 'debt');
  const isSelectedMortgageAccount = Boolean(selectedAccount?.type === 'debt' && selectedAccount.amortized);
  const rows = useMemo(() => getAccountRows(projection, selectedAccountId), [projection, selectedAccountId]);
  const mortgageRows = useMemo(() => buildAccountTableRows(rows), [rows]);
  const tableRows = useMemo(() => aggregateProjectionRows(mortgageRows, metricsView), [mortgageRows, metricsView]);
  const debtPayoffDateLabel = useMemo(() => {
    if (!isSelectedDebtAccount || !selectedAccount) {
      return 'Not Reached';
    }

    const payoffInVisibleHorizon = rows.find((row) => row.endBalance <= 0.000001);
    if (payoffInVisibleHorizon) {
      return payoffInVisibleHorizon.dateLabel;
    }

    const extendedYears = Math.max(state.projectionYears, payoffProjectionMaxYears);
    if (extendedYears === state.projectionYears) {
      return 'Not Reached';
    }

    const extendedProjection = runProjection({
      ...state,
      projectionYears: extendedYears,
    });
    const extendedRows = getAccountRows(extendedProjection, selectedAccount.id);
    const payoffInExtendedHorizon = extendedRows.find((row) => row.endBalance <= 0.000001);
    return payoffInExtendedHorizon?.dateLabel ?? 'Not Reached';
  }, [isSelectedDebtAccount, selectedAccount, rows, state]);
  const monthOneAllocationCards = useMemo(() => {
    const monthOneCashFlow = projection.cashFlow[0];
    const monthOneSnowball = projection.snowballDebug[0];
    const firstMonthMortgageAmount = state.accounts
      .filter((account) => account.enabled && account.type === 'debt' && account.amortized)
      .reduce((sum, account) => {
        const escrow = Math.min(Math.max(0, account.monthlyPayment), Math.max(0, account.escrowMonthly ?? 0));

        if (account.snowballEnabled) {
          const targetAppliedPayment = monthOneSnowball?.targetsByAccountId[account.id] ?? 0;
          return sum + targetAppliedPayment + escrow;
        }

        const row = projection.rowsByAccount[account.id]?.[0];
        if (!row) {
          return sum;
        }

        const paymentApplied = Math.max(0, -(row.contributionOrPayment ?? 0));
        return sum + paymentApplied + escrow;
      }, 0);

    const leftForSnowball = Math.max(
      0,
      (monthOneSnowball?.desiredPool ?? monthOneCashFlow?.residualAllocated ?? 0) - (monthOneSnowball?.mortgageReserved ?? 0),
    );

    return {
      mortgageAmount: firstMonthMortgageAmount,
      assetContributions: monthOneCashFlow?.fixedContributions ?? 0,
      leftForSnowball,
    };
  }, [projection.cashFlow, projection.rowsByAccount, projection.snowballDebug, state.accounts]);

  const metrics = useMemo(() => {
    if (rows.length === 0) {
      return {
        startBalance: 0,
        endBalance: 0,
        endBalanceReal: 0,
        totalInterest: 0,
        totalInterestPaid: 0,
        totalPrincipalPaid: 0,
        totalPaymentApplied: 0,
        totalContribution: 0,
        totalEvents: 0,
        delta: 0,
      };
    }

    const startBalance = rows[0].startBalance;
    const endBalance = rows[rows.length - 1].endBalance;
    const endBalanceReal = rows[rows.length - 1].endBalanceReal;
    const totalInterest = rows.reduce((sum, row) => sum + row.interestDelta, 0);
    const totalContribution = rows.reduce((sum, row) => sum + row.contributionOrPayment, 0);
    const totalEvents = rows.reduce((sum, row) => sum + row.eventDelta, 0);
    const totalPaymentApplied = mortgageRows.reduce((sum, row) => sum + row.paymentApplied, 0);
    const totalInterestPaid = mortgageRows.reduce((sum, row) => sum + row.interestPaid, 0);
    const totalPrincipalPaid = mortgageRows.reduce((sum, row) => sum + row.principalPaid + row.extraPrincipalPaid, 0);

    return {
      startBalance,
      endBalance,
      endBalanceReal,
      totalInterest,
      totalInterestPaid,
      totalPrincipalPaid,
      totalPaymentApplied,
      totalContribution,
      totalEvents,
      delta: endBalance - startBalance,
    };
  }, [mortgageRows, rows]);

  const warnings = useMemo(() => {
    const allWarnings = [...validatePlannerState(warningSnapshot), ...warningProjection.warnings];
    return [...new Set(allWarnings)];
  }, [warningSnapshot, warningProjection.warnings]);
  const notificationMessages = useMemo(() => [...warnings, ...tourNotices], [warnings, tourNotices]);
  const visibleWarnings = useMemo(
    () => (tourActive ? [] : notificationMessages.filter((warning) => !dismissedWarnings.includes(warning))),
    [tourActive, notificationMessages, dismissedWarnings],
  );

  useEffect(() => {
    setDismissedWarnings((prev) => prev.filter((warning) => notificationMessages.includes(warning)));
  }, [notificationMessages]);

  const updateOnboarding = (updater: (prev: OnboardingState) => OnboardingState): void => {
    setOnboarding((prev) => {
      const next = updater(prev);
      saveOnboardingState(next);
      return next;
    });
  };

  const clearTourFocus = (): void => {
    const previous = tourFocusElementRef.current;
    if (previous) {
      previous.classList.remove('tour-focus');
    }
    tourFocusElementRef.current = null;
  };

  const closeTour = (status?: 'skipped' | 'completed'): void => {
    clearTourFocus();
    if (tourAddedEventId) {
      setState((prev) =>
        sanitizePlannerState({
          ...prev,
          events: prev.events.filter((eventItem) => eventItem.id !== tourAddedEventId),
        }),
      );
    }
    setTourAddedEventId(null);
    setTourActive(false);
    setTourSteps([]);
    setTourStepIndex(0);
    setTourTargetRect(null);
    if (status) {
      updateOnboarding((prev) => ({
        ...prev,
        tourStatus: status,
        tourStartedAt: prev.tourStartedAt ?? new Date().toISOString(),
      }));
    }
  };

  const openTour = (): void => {
    const steps = buildTourSteps({ firstAccount: state.accounts[0] });
    if (steps.length === 0) {
      return;
    }

    closeMenu();
    setActiveInfoKey(null);
    if (optimizePreview) {
      closeOptimizerPreview();
    }
    updateOnboarding((prev) => ({
      ...prev,
      tourStartedAt: prev.tourStartedAt ?? new Date().toISOString(),
    }));
    setTourSteps(steps);
    setTourStepIndex(0);
    setTourTargetRect(null);
    setTourAddedEventId(null);
    setTourActive(true);
  };

  const shouldWarnForTourViewport = (): boolean =>
    import.meta.env.MODE !== 'test' && window.innerWidth < tourMinRecommendedWidthPx;

  const requestTourStart = (): void => {
    if (shouldWarnForTourViewport()) {
      setShowTourViewportWarningModal(true);
      return;
    }

    openTour();
  };

  const addTourNotice = (message: string): void => {
    setTourNotices((prev) => (prev.includes(message) ? prev : [...prev, message]));
  };

  const dismissTourNotice = (message: string): void => {
    setTourNotices((prev) => prev.filter((item) => item !== message));
  };

  const projectionTotals = useMemo(() => getProjectionTotals(projection), [projection]);
  const selectedOptimizeCandidate = useMemo(() => {
    if (!optimizePreview) {
      return null;
    }

    return optimizePreview.candidates[optimizePreview.selectedIndex] ?? null;
  }, [optimizePreview]);
  const optimizeDebtAreaScore = useMemo(() => {
    if (!optimizePreview || !selectedOptimizeCandidate) {
      return 1;
    }

    const debtAreas = optimizePreview.candidates.map((candidate) => candidate.debtArea);
    return toTenPointScore(
      selectedOptimizeCandidate.debtArea,
      Math.min(...debtAreas),
      Math.max(...debtAreas),
      true,
    );
  }, [optimizePreview, selectedOptimizeCandidate]);
  const optimizeAssetAreaScore = useMemo(() => {
    if (!optimizePreview || !selectedOptimizeCandidate) {
      return 1;
    }

    const assetAreas = optimizePreview.candidates.map((candidate) => candidate.assetArea);
    return toTenPointScore(
      selectedOptimizeCandidate.assetArea,
      Math.min(...assetAreas),
      Math.max(...assetAreas),
    );
  }, [optimizePreview, selectedOptimizeCandidate]);

  const updateState = (updater: (prev: PlannerState) => PlannerState): void => {
    setState((prev) => sanitizePlannerState(updater(prev)));
  };

  const getNumberInputValue = (draftKey: string, value: number): string | number =>
    Object.prototype.hasOwnProperty.call(numberDrafts, draftKey) ? numberDrafts[draftKey] ?? '' : value;

  const clearNumberInputDraft = (draftKey: string): void => {
    setNumberDrafts((prev) => {
      if (!Object.prototype.hasOwnProperty.call(prev, draftKey)) {
        return prev;
      }

      const next = { ...prev };
      delete next[draftKey];
      return next;
    });
  };

  const onNumberInputChange = (draftKey: string, rawValue: string, commit: (nextValue: number) => void): void => {
    setNumberDrafts((prev) => (prev[draftKey] === rawValue ? prev : { ...prev, [draftKey]: rawValue }));
    commit(toNumber(rawValue));
  };

  const commitWarningSnapshot = (): void => {
    setWarningSnapshot(clonePlannerState(state));
  };

  const handleInputBlurCapture = (event: FocusEvent<HTMLDivElement>): void => {
    const target = event.target;
    if (
      target instanceof HTMLInputElement ||
      target instanceof HTMLSelectElement ||
      target instanceof HTMLTextAreaElement
    ) {
      commitWarningSnapshot();
    }
  };

  const updateAccount = (id: string, updater: (account: Account) => Account): void => {
    updateState((prev) => ({
      ...prev,
      accounts: prev.accounts.map((account) => (account.id === id ? updater(account) : account)),
    }));
  };

  const updateEvent = (id: string, updater: (event: ScheduledEvent) => ScheduledEvent): void => {
    updateState((prev) => ({
      ...prev,
      events: prev.events.map((eventItem) => (eventItem.id === id ? updater(eventItem) : eventItem)),
    }));
  };

  const switchConsumablesMode = (nextMode: ConsumablesMode): void => {
    updateState((prev) => {
      if (prev.consumablesMode === nextMode) {
        return prev;
      }

      const nextValue =
        nextMode === 'percent_income'
          ? toPercentValue(prev.consumablesValue, prev.incomeMonthly)
          : toAmountValueFloored(prev.consumablesValue, prev.incomeMonthly);

      return {
        ...prev,
        consumablesMode: nextMode,
        consumablesValue: nextValue,
      };
    });
  };

  const applyCandidateAccounts = (candidate: OptimizeCandidate): void => {
    setNumberDrafts({});
    setState((prev) =>
      sanitizePlannerState({
        ...prev,
        accounts: candidate.accounts.map((account) => ({ ...account })),
      }),
    );
  };

  const openOptimizerPreview = async (): Promise<void> => {
    if (isOptimizing) {
      return;
    }

    const startedAt = Date.now();
    const sourceSnapshot = clonePlannerState(state);
    const baselineMetrics = projectionTotals;
    setOptimizeSourceSnapshot(sourceSnapshot);
    setOptimizerPhraseCycle(pickRandomPhrases(OPTIMIZER_STATUS_LINES, OPTIMIZER_PHRASE_COUNT));
    setOptimizerPhraseIndex(0);
    setOptimizerProgressStarted(false);
    setOptimizerNotice('');
    setIsOptimizing(true);

    await waitMs(import.meta.env.MODE === 'test' ? 0 : 20);

    try {
      const allCandidates = await buildOptimizeCandidatesAsync(sourceSnapshot);
      if (allCandidates.length === 0) {
        const elapsed = Date.now() - startedAt;
        if (elapsed < OPTIMIZER_MODAL_DURATION_MS) {
          await waitMs(OPTIMIZER_MODAL_DURATION_MS - elapsed);
        }
        setOptimizePreview(null);
        setOptimizeSourceSnapshot(null);
        setOptimizerNotice('No feasible optimized candidates found under current constraints.');
        return;
      }

      const candidates = sampleCandidatesByNetWorth(allCandidates, OPTIMIZER_CANDIDATE_POINTS);
      const selectedIndex = Math.max(0, candidates.length - 1);
      const selectedCandidate = candidates[selectedIndex];
      if (!selectedCandidate) {
        const elapsed = Date.now() - startedAt;
        if (elapsed < OPTIMIZER_MODAL_DURATION_MS) {
          await waitMs(OPTIMIZER_MODAL_DURATION_MS - elapsed);
        }
        setOptimizePreview(null);
        setOptimizeSourceSnapshot(null);
        setOptimizerNotice('Optimizer returned an empty selection. Try relaxing constraints.');
        return;
      }

      const elapsed = Date.now() - startedAt;
      if (elapsed < OPTIMIZER_MODAL_DURATION_MS) {
        await waitMs(OPTIMIZER_MODAL_DURATION_MS - elapsed);
      }

      setOptimizePreview({
        candidates,
        selectedIndex,
        sliderValue: selectedIndex,
        baselineMetrics,
      });
      applyCandidateAccounts(selectedCandidate);
    } finally {
      setIsOptimizing(false);
    }
  };

  const applyOptimizerPreview = (): void => {
    if (!optimizePreview || !optimizeSourceSnapshot) {
      return;
    }

    setUndoSnapshot(clonePlannerState(optimizeSourceSnapshot));
    setOptimizeSourceSnapshot(null);
    setOptimizerNotice('');
    setOptimizePreview(null);
  };

  const undoOptimizer = (): void => {
    if (!undoSnapshot) {
      return;
    }

    setState(sanitizePlannerState(clonePlannerState(undoSnapshot)));
    setUndoSnapshot(null);
    setOptimizeSourceSnapshot(null);
    setOptimizerNotice('');
    setOptimizePreview(null);
  };

  const closeOptimizerPreview = (): void => {
    if (optimizeSourceSnapshot) {
      setState(sanitizePlannerState(clonePlannerState(optimizeSourceSnapshot)));
    }
    setOptimizeSourceSnapshot(null);
    setOptimizerNotice('');
    setOptimizePreview(null);
  };

  const setOptimizePriority = (sliderValueRaw: number): void => {
    setOptimizePreview((prev) => {
      if (!prev) {
        return prev;
      }

      const sliderMax = Math.max(OPTIMIZER_SLIDER_MIN, prev.candidates.length - 1);
      const selectedIndex = Math.max(OPTIMIZER_SLIDER_MIN, Math.min(sliderMax, Math.round(sliderValueRaw)));
      const candidate = prev.candidates[selectedIndex];
      if (!candidate) {
        return prev;
      }

      applyCandidateAccounts(candidate);

      return {
        ...prev,
        sliderValue: selectedIndex,
        selectedIndex,
      };
    });
  };

  const currentTourStep = tourActive ? tourSteps[tourStepIndex] : null;

  const goToNextTourStep = (): void => {
    if (!tourActive) {
      return;
    }

    if (tourStepIndex >= tourSteps.length - 1) {
      closeTour('completed');
      return;
    }

    setTourStepIndex((prev) => Math.min(prev + 1, tourSteps.length - 1));
  };

  const goToPreviousTourStep = (): void => {
    if (!tourActive) {
      return;
    }

    setTourStepIndex((prev) => Math.max(0, prev - 1));
  };

  const skipTour = (): void => {
    closeTour('skipped');
  };

  const acceptTermsAndContinue = (): void => {
    updateOnboarding((prev) => ({
      ...prev,
      termsAcceptedAt: prev.termsAcceptedAt ?? new Date().toISOString(),
    }));
    setShowTermsModal(false);

    if (pendingTourAfterTerms || shouldAutoStartTour({ ...onboarding, termsAcceptedAt: new Date().toISOString() })) {
      setPendingTourAfterTerms(false);
      requestTourStart();
    }
  };

  const continueIntroToTerms = (): void => {
    setShowIntroModal(false);
    if (shouldShowTerms(onboarding)) {
      setShowTermsModal(true);
    }
  };

  const openTakeTour = (): void => {
    setPendingTourAfterTerms(true);
    if (shouldShowTerms(onboarding)) {
      setShowTermsModal(true);
      return;
    }
    requestTourStart();
  };

  const closeMenu = (): void => {
    setOpenMenuAccountId('');
  };

  const getAccountMenuSize = (account: Account | undefined): MenuSize => {
    if (account?.type === 'debt' && account.amortized) {
      return { width: 405, height: 465 };
    }

    return { width: 252, height: 330 };
  };

  const positionAccountMenu = (accountId: string): void => {
    const anchor = menuButtonRefs.current[accountId];
    if (!anchor) {
      return;
    }

    const account = state.accounts.find((item) => item.id === accountId);
    const size = getAccountMenuSize(account);
    const rect = anchor.getBoundingClientRect();
    const margin = 8;
    const measuredHeight = menuRef.current?.offsetHeight ?? size.height;
    const preferredLeft = rect.right - size.width;
    const preferredTop = rect.bottom - measuredHeight;
    const maxLeft = Math.max(margin, window.innerWidth - size.width - margin);
    const maxTop = Math.max(margin, window.innerHeight - measuredHeight - margin);

    const left = Math.min(Math.max(preferredLeft, margin), maxLeft);
    const top = Math.min(Math.max(preferredTop, margin), maxTop);

    setMenuSize(size);
    setMenuPosition({ left, top });
  };

  const openInfo = (key: string): void => {
    if (tourActive) {
      return;
    }
    setActiveInfoKey(key);
  };

  const closeInfo = (): void => {
    setActiveInfoKey(null);
  };

  const dismissWarning = (warning: string): void => {
    setDismissedWarnings((prev) => (prev.includes(warning) ? prev : [...prev, warning]));
    dismissTourNotice(warning);
  };

  const toggleSection = (section: 'cashFlow' | 'accounts' | 'events'): void => {
    setCollapsedSections((prev) => ({ ...prev, [section]: !prev[section] }));
  };

  const ensureSectionOpen = (section: 'cashFlow' | 'accounts' | 'events'): void => {
    setCollapsedSections((prev) => (prev[section] ? { ...prev, [section]: false } : prev));
  };

  const runTourBeforeEnter = (step: TourStep): void => {
    if (!step.beforeEnter) {
      return;
    }

    if (step.beforeEnter.section) {
      ensureSectionOpen(step.beforeEnter.section);
    }

    if (step.beforeEnter.ensureFirstEvent) {
      if (state.events.length === 0) {
        const targetAccountId = state.accounts[0]?.id;
        if (targetAccountId) {
          const helperEvent = createEvent(targetAccountId);
          setTourAddedEventId(helperEvent.id);
          setState((prev) =>
            sanitizePlannerState({
              ...prev,
              events: [...prev.events, helperEvent],
            }),
          );
        }
      }
    }

    if (step.beforeEnter.eventFrequency) {
      setState((prev) => {
        if (prev.events.length === 0) {
          return prev;
        }

        const [firstEvent, ...rest] = prev.events;
        const updatedFirst = withEventFrequency(firstEvent, step.beforeEnter?.eventFrequency ?? firstEvent.frequency, prev.projectionYears * 12);
        return sanitizePlannerState({
          ...prev,
          events: [updatedFirst, ...rest],
        });
      });
    }

    if (step.beforeEnter.openAccountMenu) {
      const firstAccountId = state.accounts[0]?.id;
      if (firstAccountId) {
        if (openMenuAccountId !== firstAccountId) {
          setOpenMenuAccountId(firstAccountId);
        }
        window.setTimeout(() => {
          positionAccountMenu(firstAccountId);
        }, 0);
      }
    }

  };

  const resolveTourTarget = async (step: TourStep): Promise<HTMLElement | null> => {
    for (let attempt = 0; attempt < tourTargetRetryAttempts; attempt += 1) {
      if (step.target.dataTourId) {
        const byDataId = document.querySelector<HTMLElement>(`[data-tour-id=\"${step.target.dataTourId}\"]`);
        if (byDataId) {
          return byDataId;
        }
      }

      if (step.target.ariaLabel) {
        const byAria = findByAriaLabel(step.target.ariaLabel);
        if (byAria) {
          return byAria;
        }
      }

      await waitMs(tourTargetRetryDelayMs);
    }

    return null;
  };

  useEffect(() => {
    if (!tourActive) {
      setTourTargetRect(null);
      clearTourFocus();
      return;
    }

    const step = tourSteps[tourStepIndex];
    if (!step) {
      closeTour('completed');
      return;
    }

    let canceled = false;
    const focusStep = async (): Promise<void> => {
      runTourBeforeEnter(step);
      await waitMs(tourTargetRetryDelayMs);
      if (canceled) {
        return;
      }

      const target = await resolveTourTarget(step);
      if (canceled) {
        return;
      }

      if (!target) {
        addTourNotice(`Tour skipped step "${step.title}" because the target field was not found.`);
        if (tourStepIndex < tourSteps.length - 1) {
          setTourStepIndex((prev) => prev + 1);
        } else {
          closeTour('completed');
        }
        return;
      }

      clearTourFocus();
      target.classList.add('tour-focus');
      tourFocusElementRef.current = target;
      if (typeof target.scrollIntoView === 'function') {
        target.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
      }
      setTourTargetRect(getTargetRect(target));
    };

    focusStep();

    return () => {
      canceled = true;
    };
  }, [tourActive, tourStepIndex, tourSteps]);

  useEffect(() => {
    if (!tourActive) {
      return;
    }

    const refreshRect = (): void => {
      const target = tourFocusElementRef.current;
      if (!target) {
        return;
      }

      setTourTargetRect(getTargetRect(target));
    };

    refreshRect();
    window.addEventListener('resize', refreshRect);
    window.addEventListener('scroll', refreshRect, true);

    return () => {
      window.removeEventListener('resize', refreshRect);
      window.removeEventListener('scroll', refreshRect, true);
    };
  }, [tourActive, menuPosition, menuSize]);

  useEffect(() => {
    if (!openMenuAccountId) {
      return;
    }

    const onPointerDown = (event: MouseEvent): void => {
      if (activeInfoKey) {
        return;
      }

      const target = event.target as Node;
      const button = menuButtonRefs.current[openMenuAccountId];

      if (menuRef.current?.contains(target) || button?.contains(target)) {
        return;
      }

      closeMenu();
    };

    const onEscape = (event: KeyboardEvent): void => {
      if (activeInfoKey) {
        return;
      }

      if (event.key === 'Escape') {
        closeMenu();
      }
    };

    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onEscape);

    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onEscape);
    };
  }, [activeInfoKey, openMenuAccountId]);

  const toggleAccountMenu = (accountId: string): void => {
    if (openMenuAccountId === accountId) {
      closeMenu();
      return;
    }

    positionAccountMenu(accountId);
    setOpenMenuAccountId(accountId);
  };

  useEffect(() => {
    if (!openMenuAccountId) {
      return;
    }

    const updatePosition = (): void => {
      positionAccountMenu(openMenuAccountId);
    };

    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);

    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [openMenuAccountId, state.accounts]);

  const onImportFile = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0];

    if (!file) {
      return;
    }

    if (file.size > HARD_LIMITS.maxImportBytes) {
      setImportError(`Import failed. File exceeds ${formatNumber(HARD_LIMITS.maxImportBytes)} bytes.`);
      setImportNotice('');
      event.target.value = '';
      return;
    }

    try {
      const text = await file.text();
      const { state: parsed, notices } = importPlannerStateWithReport(text);
      setState(parsed);
      setWarningSnapshot(clonePlannerState(parsed));
      setImportNotice(notices.length > 0 ? `Import completed with adjustments: ${notices.join(' ')}` : '');
      setImportError('');
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'The file is not valid planner JSON.';
      setImportError(`Import failed. ${detail}`);
      setImportNotice('');
    } finally {
      event.target.value = '';
    }
  };

  const downloadExport = (): void => {
    const blob = new Blob([exportPlannerState(state)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `wealth-planner-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  };

  const resetDefaults = (): void => {
    const defaults = sanitizePlannerState(createDefaultPlannerState());
    setState(defaults);
    setWarningSnapshot(clonePlannerState(defaults));
    setImportError('');
    setImportNotice('');
  };

  const onDragStart = (event: DragEvent<HTMLButtonElement>, accountId: string): void => {
    closeMenu();
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', accountId);
    setDraggedAccountId(accountId);
  };

  const onDragOver = (event: DragEvent<HTMLDivElement>, accountId: string): void => {
    event.preventDefault();
    setDropTargetAccountId(accountId);
  };

  const onDragLeave = (accountId: string): void => {
    if (dropTargetAccountId === accountId) {
      setDropTargetAccountId('');
    }
  };

  const onDrop = (event: DragEvent<HTMLDivElement>, targetId: string): void => {
    event.preventDefault();
    const sourceId = draggedAccountId || event.dataTransfer.getData('text/plain');

    if (!sourceId || sourceId === targetId) {
      setDraggedAccountId('');
      setDropTargetAccountId('');
      return;
    }

    updateState((prev) => ({
      ...prev,
      accounts: reorderById(prev.accounts, sourceId, targetId),
    }));

    setDraggedAccountId('');
    setDropTargetAccountId('');
  };

  const onDragEnd = (): void => {
    setDraggedAccountId('');
    setDropTargetAccountId('');
  };

  const moveAccountByOffset = (accountId: string, offset: number): void => {
    updateState((prev) => {
      const index = prev.accounts.findIndex((account) => account.id === accountId);
      if (index < 0) {
        return prev;
      }

      const targetIndex = index + offset;
      if (targetIndex < 0 || targetIndex >= prev.accounts.length) {
        return prev;
      }

      const accounts = [...prev.accounts];
      const [moved] = accounts.splice(index, 1);
      accounts.splice(targetIndex, 0, moved);
      return {
        ...prev,
        accounts,
      };
    });
  };

  const projectionHorizonMonths = Math.max(1, state.projectionYears * 12);
  const selectedAccountName = selectedAccount?.name ?? 'Selected Account';
  const periodLabel = metricsView === 'monthly' ? 'Month' : metricsView === 'quarterly' ? 'Quarter' : 'Year';
  const optimizeScoreDelta =
    selectedOptimizeCandidate && optimizePreview
      ? selectedOptimizeCandidate.scoreTimeWeightedNetWorth - optimizePreview.baselineMetrics.scoreTimeWeightedNetWorth
      : 0;
  const plannerModeLabel = optimizePreview ? 'Optimize Preview Mode' : 'Real Mode';
  const plannerModeClassName = optimizePreview
    ? `border-cyan-700 bg-cyan-950/30 ${themeMode === 'light' ? 'text-slate-900' : 'text-cyan-100'}`
    : `border-emerald-700 bg-emerald-950/30 ${themeMode === 'light' ? 'text-slate-900' : 'text-emerald-100'}`;
  const optimizerActivePhrase = optimizerPhraseCycle[optimizerPhraseIndex] ?? 'Optimizing your plan...';
  const activeInfo = activeInfoKey ? FIELD_INFO[activeInfoKey] : null;
  const activeInfoDefinition = activeInfoKey
    ? FIELD_DEFINITIONS[activeInfoKey] ?? 'This field controls how the planner uses this value in calculations.'
    : '';
  const isTourDataTarget = (dataTourId: string): boolean =>
    Boolean(tourActive && currentTourStep?.target.dataTourId === dataTourId);
  const balanceSectionFocused = Boolean(tourActive && currentTourStep?.section === 'balances');

  return (
    <div
      className={`min-h-screen ${themeMode === 'light' ? 'theme-light bg-slate-100 text-slate-900' : 'bg-slate-950 text-slate-100'} ${tourActive ? 'tour-active-root' : ''}`}
      onBlurCapture={handleInputBlurCapture}
    >
      {optimizePreview ? <div aria-hidden="true" className="optimize-preview-glow" /> : null}
      <div className="mx-auto max-w-[1550px] p-4 md:p-6">
        <header className="mb-5 rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <img
                src={appIconSrc}
                alt="Synaptic Software logo"
                className="h-[3.75rem] w-auto rounded-md object-contain"
              />
              <div>
                <h1 className="text-2xl font-semibold tracking-tight">Wealth Trajectory Planner</h1>
                <p className="mt-2 text-sm text-slate-300">
                  Monthly simulation with unified cash-flow allocation, debt snowballing, and scheduled events.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="Take Tour"
                className="rounded-lg border border-cyan-700 bg-cyan-950/30 px-3 py-1.5 text-sm text-cyan-100 hover:bg-cyan-900/40"
                onClick={openTakeTour}
              >
                Take Tour
              </button>
              <button
                type="button"
                aria-label="Toggle Theme"
                className="rounded-lg border border-slate-700 bg-slate-950/60 px-3 py-1.5 text-sm text-slate-100 hover:bg-slate-800"
                onClick={() => setThemeMode((prev) => (prev === 'dark' ? 'light' : 'dark'))}
              >
                {themeMode === 'dark' ? 'Light Mode' : 'Dark Mode'}
              </button>
              <button
                type="button"
                aria-label="Open Donate Modal"
                className={`rounded-lg border border-emerald-700 bg-emerald-950/30 px-3 py-1.5 text-sm hover:bg-emerald-900/40 ${
                  themeMode === 'light' ? 'text-slate-900' : 'text-emerald-100'
                }`}
                onClick={() => setShowDonateModal(true)}
              >
                $ Donate
              </button>
            </div>
          </div>
        </header>

        {visibleWarnings.length > 0 ? (
          <div className="fixed left-1/2 top-3 z-[55] flex w-[min(900px,calc(100%-1rem))] -translate-x-1/2 flex-col gap-2">
            {visibleWarnings.map((warning) => (
              <div key={warning} className="rounded-xl border border-amber-700 bg-amber-950/90 px-3 py-2 text-sm text-amber-100 shadow-lg">
                <div className="flex items-start justify-between gap-3">
                  <p>{warning}</p>
                  <button
                    type="button"
                    aria-label={`Dismiss warning: ${warning}`}
                    className="rounded-md border border-amber-600 px-2 py-0.5 text-xs text-amber-100 hover:bg-amber-900/70"
                    onClick={() => dismissWarning(warning)}
                  >
                    Close
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : null}

        <section className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_250px] xl:grid-cols-[minmax(0,1fr)_300px]">
          <div className="order-2 space-y-5 lg:order-1">
            <div className="min-w-[250px] rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
              <button
                type="button"
                className="mb-3 flex items-center gap-2 text-left"
                onClick={() => toggleSection('cashFlow')}
                aria-expanded={!collapsedSections.cashFlow}
                aria-controls="cash-flow-section"
              >
                <span className="text-slate-300">{collapsedSections.cashFlow ? '▸' : '▾'}</span>
                <h2 className="text-lg font-medium">Cash Flow Inputs</h2>
              </button>
              {!collapsedSections.cashFlow ? (
                <div id="cash-flow-section">
                  <div className="grid gap-3 md:grid-cols-2">
                <label className="text-xs xl:text-sm">
                  <span className="flex items-start justify-between gap-2">
                    <span>Monthly Income (after taxes)</span>
                    <InfoButton onClick={() => openInfo('monthly_income')} ariaLabel="Monthly Income info" />
                  </span>
                  <input
                    aria-label="Monthly Income"
                    data-tour-id="tour-cashflow-monthly-income"
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"
                    type="number"
                    step="1"
                    value={getNumberInputValue('incomeMonthly', state.incomeMonthly)}
                    onChange={(event) =>
                      onNumberInputChange('incomeMonthly', event.target.value, (value) =>
                        updateState((prev) => ({ ...prev, incomeMonthly: value })),
                      )
                    }
                    onBlur={() => clearNumberInputDraft('incomeMonthly')}
                  />
                </label>
                <label className="text-xs xl:text-sm">
                  <span className="flex items-start justify-between gap-2">
                    <span>Annual Income Growth %</span>
                    <InfoButton onClick={() => openInfo('income_growth_pct')} ariaLabel="Annual Income Growth info" />
                  </span>
                  <input
                    aria-label="Annual Income Growth %"
                    data-tour-id="tour-cashflow-income-growth"
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"
                    type="number"
                    step="1"
                    value={getNumberInputValue('incomeAnnualGrowthPct', state.incomeAnnualGrowthPct)}
                    onChange={(event) =>
                      onNumberInputChange('incomeAnnualGrowthPct', event.target.value, (value) =>
                        updateState((prev) => ({ ...prev, incomeAnnualGrowthPct: value })),
                      )
                    }
                    onBlur={() => clearNumberInputDraft('incomeAnnualGrowthPct')}
                  />
                </label>
                <label className="text-xs xl:text-sm">
                  <span className="flex items-start justify-between gap-2">
                    <span>Monthly Bills (not including debts)</span>
                    <InfoButton onClick={() => openInfo('monthly_bills')} ariaLabel="Monthly Bills info" />
                  </span>
                  <input
                    aria-label="Monthly Bills"
                    data-tour-id="tour-cashflow-monthly-bills"
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"
                    type="number"
                    step="1"
                    value={getNumberInputValue('billsMonthly', state.billsMonthly)}
                    onChange={(event) =>
                      onNumberInputChange('billsMonthly', event.target.value, (value) =>
                        updateState((prev) => ({ ...prev, billsMonthly: value })),
                      )
                    }
                    onBlur={() => clearNumberInputDraft('billsMonthly')}
                  />
                </label>
                <label className="text-xs xl:text-sm">
                  <span className="flex items-start justify-between gap-2">
                    <span>Tithing %</span>
                    <InfoButton onClick={() => openInfo('tithing_pct')} ariaLabel="Tithing info" />
                  </span>
                  <input
                    aria-label="Tithing %"
                    data-tour-id="tour-cashflow-tithing"
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"
                    type="number"
                    step="1"
                    min={0}
                    max={100}
                    value={getNumberInputValue('tithingPct', state.tithingPct)}
                    onChange={(event) =>
                      onNumberInputChange('tithingPct', event.target.value, (value) =>
                        updateState((prev) => ({ ...prev, tithingPct: clampPercent(value) })),
                      )
                    }
                    onBlur={() => clearNumberInputDraft('tithingPct')}
                  />
                </label>
              </div>

                  <div className="mt-3 space-y-3">
                <ValueModeField
                  label="Consumables"
                  value={getNumberInputValue('consumablesValue', state.consumablesValue)}
                  mode={state.consumablesMode}
                  inputDataTourId="tour-cashflow-consumables-value"
                  modeDataTourId="tour-cashflow-consumables-mode"
                  onValueChange={(rawValue) =>
                    onNumberInputChange('consumablesValue', rawValue, (value) =>
                      updateState((prev) => ({
                        ...prev,
                        consumablesValue: prev.consumablesMode === 'percent_income' ? clampPercent(value) : value,
                      })),
                    )
                  }
                  onValueBlur={() => clearNumberInputDraft('consumablesValue')}
                  onModeChange={switchConsumablesMode}
                  onInfo={() => openInfo('consumables_value')}
                />
                    <div className="grid gap-2 md:grid-cols-3">
                      <div className="rounded-xl border border-cyan-900/70 bg-slate-950/50 p-3" data-testid="month1-mortgage-card">
                        <div className="flex items-start justify-between gap-2">
                          <div className="text-xs uppercase tracking-wide text-cyan-300">Mortgage Amount</div>
                          <InfoButton onClick={() => openInfo('growth_bucket_value')} ariaLabel="Allocation Cards info" />
                        </div>
                        <div className={`mt-1 text-xl font-semibold ${signedValueClass(monthOneAllocationCards.mortgageAmount)}`} data-testid="month1-mortgage-amount">
                          {formatCurrency(monthOneAllocationCards.mortgageAmount)}
                        </div>
                      </div>
                      <div className="rounded-xl border border-cyan-900/70 bg-slate-950/50 p-3" data-testid="month1-asset-card">
                        <div className="text-xs uppercase tracking-wide text-cyan-300">Asset Contributions</div>
                        <div className={`mt-1 text-xl font-semibold ${signedValueClass(monthOneAllocationCards.assetContributions)}`} data-testid="month1-asset-contributions">
                          {formatCurrency(monthOneAllocationCards.assetContributions)}
                        </div>
                      </div>
                      <div className="rounded-xl border border-cyan-900/70 bg-slate-950/50 p-3" data-testid="month1-snowball-card">
                        <div className="flex items-start justify-between gap-2">
                          <div className="text-xs uppercase tracking-wide text-cyan-300">Left For Snowball</div>
                          <InfoButton onClick={() => openInfo('left_for_snowball')} ariaLabel="Left For Snowball info" />
                        </div>
                        <div className={`mt-1 text-xl font-semibold ${signedValueClass(monthOneAllocationCards.leftForSnowball)}`} data-testid="month1-left-for-snowball">
                          {formatCurrency(monthOneAllocationCards.leftForSnowball)}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              ) : null}
              </div>
            

            <div className="sticky top-4 z-20 rounded-2xl border border-cyan-800 bg-cyan-950/20 p-4 backdrop-blur">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <h2 className="text-lg font-medium text-cyan-100">Portfolio Totals</h2>
                  <span className={`rounded-full border px-2 py-0.5 text-xs ${plannerModeClassName}`}>
                    {plannerModeLabel}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="text-xs text-cyan-300">Horizon: {state.projectionYears}y</div>
                </div>
              </div>
              <div className="mt-3 grid gap-3 md:grid-cols-3">
                <div className="rounded-xl border border-cyan-900/70 bg-slate-950/50 p-3">
                  <div className="text-xs uppercase tracking-wide text-cyan-300">Total Debt</div>
                  <div
                    className={`mt-1 text-xl font-semibold ${signedValueClass(projectionTotals.totalDebt, true)}`}
                    data-testid="real-total-debt-value"
                  >
                    {formatCurrency(projectionTotals.totalDebt)}
                  </div>
                </div>
                <div className="rounded-xl border border-cyan-900/70 bg-slate-950/50 p-3">
                  <div className="text-xs uppercase tracking-wide text-cyan-300">Total Assets</div>
                  <div
                    className={`mt-1 text-xl font-semibold ${signedValueClass(projectionTotals.totalAssets)}`}
                    data-testid="real-total-assets-value"
                  >
                    {formatCurrency(projectionTotals.totalAssets)}
                  </div>
                </div>
                <div className="rounded-xl border border-cyan-900/70 bg-slate-950/50 p-3">
                  <div className="text-xs uppercase tracking-wide text-cyan-300">Net Worth</div>
                  <div
                    className={`mt-1 text-xl font-semibold ${signedValueClass(projectionTotals.netWorth)}`}
                    data-testid="real-net-worth-value"
                  >
                    {formatCurrency(projectionTotals.netWorth)}
                  </div>
                </div>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
              <div className="mb-3 grid items-center gap-2 md:grid-cols-[1fr_auto_1fr]">
                <button
                  type="button"
                  className="flex items-center gap-2 text-left md:justify-self-start"
                  onClick={() => toggleSection('accounts')}
                  aria-expanded={!collapsedSections.accounts}
                  aria-controls="accounts-section"
                >
                  <span className="text-slate-300">{collapsedSections.accounts ? '▸' : '▾'}</span>
                  <h2 className="text-lg font-medium">Accounts</h2>
                  <span className={`rounded-full border px-2 py-0.5 text-xs ${plannerModeClassName}`}>
                    {plannerModeLabel}
                  </span>
                </button>
                <div className="flex items-center justify-center gap-4 md:justify-self-center">
                  <button
                    data-tour-id="tour-accounts-optimize-button"
                    className="rounded-lg border border-cyan-700 px-3 py-1.5 text-sm text-cyan-200 hover:bg-cyan-950/30 disabled:cursor-not-allowed disabled:opacity-40"
                    type="button"
                    onClick={openOptimizerPreview}
                    disabled={isOptimizing}
                  >
                    {isOptimizing ? '⚡ Optimizing...' : '⚡ Optimize'}
                  </button>
                  <button
                    className="rounded-lg border border-amber-700 px-3 py-1.5 text-sm text-amber-200 hover:bg-amber-950/30 disabled:cursor-not-allowed disabled:opacity-40"
                    type="button"
                    onClick={undoOptimizer}
                    disabled={!undoSnapshot}
                  >
                    ⚡ Undo Last Optimize
                  </button>
                </div>
                <div className="md:justify-self-end">
                  <button
                    className="rounded-lg border border-slate-600 px-3 py-1.5 text-sm hover:bg-slate-800"
                    type="button"
                    onClick={() => updateState((prev) => ({ ...prev, accounts: [...prev.accounts, createAccount()] }))}
                  >
                    Add Account
                  </button>
                </div>
              </div>
              {!collapsedSections.accounts && optimizerNotice ? (
                <div className="mb-3 rounded-lg border border-amber-700 bg-amber-950/30 px-3 py-2 text-xs text-amber-200">
                  {optimizerNotice}
                </div>
              ) : null}

              {!collapsedSections.accounts && optimizePreview && selectedOptimizeCandidate ? (
                <div className="mb-3 rounded-xl border border-cyan-800 bg-cyan-950/20 p-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 text-sm font-medium text-cyan-100">
                        <span>Optimizer Preview</span>
                        <InfoButton onClick={() => openInfo('optimizer_preview')} ariaLabel="Optimizer Preview info" />
                      </div>
                      <div className="text-xs text-cyan-300">
                        Slider is ordered by end net worth: 0 = lowest candidate, 100 = highest candidate.
                      </div>
                    </div>
                    <div className="text-xs text-cyan-200" data-testid="optimizer-selected-priority">
                      Optimization Level:{' '}
                      <span className="font-semibold">
                        {levelPercentFromIndex(optimizePreview.selectedIndex, optimizePreview.candidates.length)}
                      </span>
                    </div>
                  </div>

                  <div className="mt-3">
                    <input
                      aria-label="Optimization Level Slider"
                      className="w-full accent-cyan-500"
                      type="range"
                      min={OPTIMIZER_SLIDER_MIN}
                      max={Math.max(OPTIMIZER_SLIDER_MIN, optimizePreview.candidates.length - 1)}
                      step={1}
                      value={optimizePreview.sliderValue}
                      onChange={(event) => setOptimizePriority(toNumber(event.target.value))}
                    />
                    <div className="mt-1 flex items-center justify-between text-[11px] text-cyan-300">
                      <span>0: Lowest Net Worth</span>
                      <span>
                        Candidate {optimizePreview.selectedIndex + 1} / {optimizePreview.candidates.length}
                      </span>
                      <span>100: Highest Net Worth</span>
                    </div>
                  </div>

                  <div className="mt-3 grid gap-2 md:grid-cols-2 xl:grid-cols-4">
                    <div className="rounded-lg border border-cyan-900/70 bg-slate-950/40 p-2">
                      <div className="text-[11px] uppercase tracking-wide text-cyan-300">Time-Weighted Score</div>
                      <div className="text-sm font-semibold">
                        {formatMetricNumber(selectedOptimizeCandidate.scoreTimeWeightedNetWorth)}
                      </div>
                      <div className={`text-xs ${optimizeScoreDelta >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
                        {formatDeltaNumber(optimizeScoreDelta)} vs current
                      </div>
                    </div>
                    <div className="rounded-lg border border-cyan-900/70 bg-slate-950/40 p-2">
                      <div className="text-[11px] uppercase tracking-wide text-cyan-300">Debt Exposure Score</div>
                      <div className="text-sm font-semibold">{formatScore(optimizeDebtAreaScore)} / 10</div>
                      <div className="text-xs text-cyan-200">
                        10 means lower debt burden across the whole timeline.
                      </div>
                    </div>
                    <div className="rounded-lg border border-cyan-900/70 bg-slate-950/40 p-2">
                      <div className="text-[11px] uppercase tracking-wide text-cyan-300">Asset Growth Score</div>
                      <div className="text-sm font-semibold">{formatScore(optimizeAssetAreaScore)} / 10</div>
                      <div className="text-xs text-cyan-200">
                        10 means stronger asset build-up across the whole timeline.
                      </div>
                    </div>
                    <div className="rounded-lg border border-cyan-900/70 bg-slate-950/40 p-2">
                      <div className="text-[11px] uppercase tracking-wide text-cyan-300">Debt-Free Month</div>
                      <div className="text-sm font-semibold">
                        {selectedOptimizeCandidate.debtFreeMonth === undefined
                          ? 'Not Reached'
                          : formatNumber(selectedOptimizeCandidate.debtFreeMonth + 1)}
                      </div>
                      <div className="text-xs text-cyan-200">Month count from projection start</div>
                    </div>
                  </div>

                  <div className="mt-3 flex items-center justify-end gap-2">
                    <button
                      type="button"
                      className="rounded-lg border border-cyan-700 px-3 py-1.5 text-sm text-cyan-200 hover:bg-cyan-950/30"
                      onClick={applyOptimizerPreview}
                    >
                      Apply
                    </button>
                    <button
                      type="button"
                      className="rounded-lg border border-slate-600 px-3 py-1.5 text-sm hover:bg-slate-800"
                      onClick={closeOptimizerPreview}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : null}

              {!collapsedSections.accounts ? (
              <div id="accounts-section" className="space-y-2 overflow-x-auto">
                {state.accounts.map((account, accountIndex) => {
                  const amount = getMonthlyAmount(account);
                  const minAmount =
                    account.optimizerMinPaymentMonthly ??
                    (account.type === 'debt' ? account.monthlyPayment : account.monthlyContribution);
                  const isDropTarget = dropTargetAccountId === account.id && draggedAccountId !== account.id;
                  const typeBadgeClass = accountTypeBadgeClass[account.type];
                  const isDisabledAccount = !account.enabled;
                  const rowLabelClass = `text-xs uppercase tracking-wide ${
                    isDisabledAccount ? 'text-slate-500' : 'text-slate-400'
                  }`;
                  const rowInputClass = `mt-1 w-full rounded-lg border px-2 py-2 text-sm ${
                    isDisabledAccount
                      ? 'border-slate-700 bg-slate-900/50 text-slate-400'
                      : 'border-slate-700 bg-slate-950 text-slate-100'
                  }`;
                  const rowActionButtonClass = `rounded-lg bg-transparent px-2 py-2 text-sm ${
                    isDisabledAccount ? 'text-slate-500 hover:text-slate-300' : 'text-slate-300 hover:text-slate-100'
                  }`;
                  const rowMenuButtonClass = `rounded-lg bg-transparent px-3 pb-3 text-center text-sm ${
                    isDisabledAccount ? 'text-slate-500 hover:text-slate-300' : 'text-slate-300 hover:text-slate-100'
                  }`;
                  const useMortgageSplitMenu = account.type === 'debt' && Boolean(account.amortized);
                  const accountRowGridClass = isLargeScreen
                    ? 'grid min-w-[1000px] grid-cols-[auto_minmax(260px,1fr)_150px_120px_150px_150px_auto] items-end gap-2'
                    : 'grid min-w-[715px] grid-cols-[auto_minmax(225px,1fr)_120px_120px_120px_auto] items-end gap-2';

                  return (
                    <div
                      key={account.id}
                      data-testid={`account-row-${account.id}`}
                      onDragOver={(event) => onDragOver(event, account.id)}
                      onDragLeave={() => onDragLeave(account.id)}
                      onDrop={(event) => onDrop(event, account.id)}
                      className={`rounded-xl border p-2 transition-colors ${
                        isDropTarget
                          ? 'border-cyan-400 bg-cyan-950/20'
                          : account.enabled
                            ? 'border-slate-800 bg-slate-950/60'
                            : 'border-slate-800 bg-slate-950/15'
                      }`}
                    >
                      <div className={accountRowGridClass}>
                        <button
                          aria-label={`Drag ${account.name}`}
                          type="button"
                          draggable
                          onDragStart={(event) => onDragStart(event, account.id)}
                          onDragEnd={onDragEnd}
                          className={rowActionButtonClass}
                        >
                          ::
                        </button>
                        <label className={rowLabelClass}>
                          <span className="flex items-start justify-between gap-2">
                            <span className="flex items-center gap-2">
                              <span>Name</span>
                              <span className={`rounded-md border px-1.5 py-0 text-[10px] font-medium normal-case tracking-normal ${typeBadgeClass}`}>
                                {accountTypeLabel[account.type]}
                              </span>
                              {account.type === 'debt' && account.amortized ? (
                                <span className="rounded-md border border-indigo-700/70 bg-indigo-950/40 px-1.5 py-0 text-[10px] font-medium normal-case tracking-normal text-indigo-200">
                                  Mortgage
                                </span>
                              ) : null}
                              {account.type === 'debt' && account.snowballEnabled ? (
                                <span className="rounded-md border border-cyan-700/70 bg-cyan-950/40 px-1.5 py-0 text-[10px] font-medium normal-case tracking-normal text-cyan-200">
                                  Snowball
                                </span>
                              ) : null}
                              {!account.enabled ? (
                                <span className="rounded-md border border-slate-600 bg-slate-900/70 px-1.5 py-0 text-[10px] font-medium normal-case tracking-normal text-slate-300">
                                  Disabled
                                </span>
                              ) : null}
                            </span>
                          </span>
                          <input
                            aria-label={`Account Name ${account.id}`}
                            data-tour-id={`tour-account-row-${accountIndex}-name`}
                            className={rowInputClass}
                            value={account.name}
                            onChange={(event) => updateAccount(account.id, (prev) => ({ ...prev, name: event.target.value }))}
                          />
                        </label>
                        <label className={rowLabelClass}>
                          <span className="flex items-start justify-between gap-2">
                            <span>Current Balance</span>
                            <InfoButton onClick={() => openInfo('account_starting_balance')} ariaLabel="Current Balance info" />
                          </span>
                          <input
                            aria-label={`Current Balance ${account.id}`}
                            data-tour-id={`tour-account-row-${accountIndex}-balance`}
                            className={rowInputClass}
                            type="number"
                            step="1"
                            value={getNumberInputValue(`account-${account.id}-starting-balance`, account.startingBalance)}
                            onChange={(event) =>
                              onNumberInputChange(`account-${account.id}-starting-balance`, event.target.value, (value) =>
                                updateAccount(account.id, (prev) => ({ ...prev, startingBalance: value })),
                              )
                            }
                            onBlur={() => clearNumberInputDraft(`account-${account.id}-starting-balance`)}
                          />
                        </label>
                        <label className={rowLabelClass}>
                          <span className="flex items-start justify-between gap-2">
                            <span>Annual Rate %</span>
                            <InfoButton onClick={() => openInfo('account_annual_rate')} ariaLabel="Annual Rate info" />
                          </span>
                          <input
                            aria-label={`Annual Rate ${account.id}`}
                            data-tour-id={`tour-account-row-${accountIndex}-rate`}
                            className={rowInputClass}
                            type="number"
                            step="1"
                            value={getNumberInputValue(`account-${account.id}-annual-rate`, account.annualRatePct)}
                            onChange={(event) =>
                              onNumberInputChange(`account-${account.id}-annual-rate`, event.target.value, (value) =>
                                updateAccount(account.id, (prev) => ({ ...prev, annualRatePct: value })),
                              )
                            }
                            onBlur={() => clearNumberInputDraft(`account-${account.id}-annual-rate`)}
                          />
                        </label>
                        <label className={rowLabelClass}>
                          <span className="flex items-start justify-between gap-2">
                            <span>Monthly Amount</span>
                            <InfoButton onClick={() => openInfo('account_monthly_amount')} ariaLabel="Monthly Amount info" />
                          </span>
                          <input
                            aria-label={`Monthly Amount ${account.id}`}
                            data-tour-id={`tour-account-row-${accountIndex}-monthly-amount`}
                            className={rowInputClass}
                            type="number"
                            step="1"
                            value={getNumberInputValue(`account-${account.id}-monthly-amount`, amount)}
                            onChange={(event) =>
                              onNumberInputChange(`account-${account.id}-monthly-amount`, event.target.value, (value) =>
                                updateAccount(account.id, (prev) => withMonthlyAmount(prev, value)),
                              )
                            }
                            onBlur={() => clearNumberInputDraft(`account-${account.id}-monthly-amount`)}
                          />
                        </label>
                        {isLargeScreen ? (
                          <label className={rowLabelClass}>
                            <span className="flex items-start justify-between gap-2">
                              <span>Min Amount</span>
                              <InfoButton onClick={() => openInfo('account_min_amount')} ariaLabel="Min Amount info" />
                            </span>
                            <input
                              aria-label={`Min Amount Inline ${account.id}`}
                              className={rowInputClass}
                              type="number"
                              min={0}
                              step="1"
                              value={getNumberInputValue(`account-${account.id}-min-amount`, minAmount)}
                              onChange={(event) =>
                                onNumberInputChange(`account-${account.id}-min-amount`, event.target.value, (value) =>
                                  updateAccount(account.id, (prev) => ({
                                    ...prev,
                                    optimizerMinPaymentMonthly: Math.max(0, value),
                                  })),
                                )
                              }
                              onBlur={() => clearNumberInputDraft(`account-${account.id}-min-amount`)}
                            />
                          </label>
                        ) : null}
                        <div className="relative mb-0.5">
                          <button
                            aria-label={`Account Actions ${account.id}`}
                            data-tour-id={`tour-account-row-${accountIndex}-actions`}
                            type="button"
                            ref={(node) => {
                              menuButtonRefs.current[account.id] = node;
                            }}
                            onClick={() => toggleAccountMenu(account.id)}
                            className={rowMenuButtonClass}
                          >
                            <span className="flex flex-col items-center leading-[0.45rem]">
                              <span>.</span>
                              <span>.</span>
                              <span>.</span>
                            </span>
                          </button>
                          {openMenuAccountId === account.id ? (
                            <div
                              ref={menuRef}
                              style={{ left: menuPosition.left, top: menuPosition.top, width: menuSize.width }}
                              className={`fixed max-h-[calc(100vh-16px)] overflow-y-auto overscroll-contain rounded-lg border border-slate-700 bg-slate-900 p-3 shadow-xl ${tourActive ? 'z-[93]' : 'z-50'}`}
                            >
                            <div className="mb-3 flex items-center justify-between gap-2 border-b border-slate-700 pb-2">
                              <div className="min-w-0 truncate text-sm font-semibold text-slate-100">{account.name || 'Account'}</div>
                              <button
                                type="button"
                                aria-label={`Close Account Menu ${account.id}`}
                                className="rounded-lg border border-slate-700 px-2 py-1 text-xs text-slate-200 hover:bg-slate-800"
                                onClick={closeMenu}
                              >
                                Close
                              </button>
                            </div>
                            <div className={useMortgageSplitMenu ? 'grid grid-cols-2 gap-3' : ''}>
                            <div>
                            <label className="block text-xs uppercase tracking-wide text-slate-400">
                              <span className="flex items-start justify-between gap-2">
                                <span>Type</span>
                                <InfoButton onClick={() => openInfo('account_type')} ariaLabel="Account Type info" />
                              </span>
                              <select
                                aria-label={`Account Type ${account.id}`}
                                data-tour-id={`tour-account-menu-${accountIndex}-type`}
                                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm"
                                value={account.type}
                                onChange={(event) =>
                                  updateAccount(account.id, (prev) => withAccountType(prev, event.target.value as Account['type']))
                                }
                              >
                                <option value="debt">Debt</option>
                                <option value="asset">Asset</option>
                                <option value="bucket">Bucket</option>
                              </select>
                            </label>

                            <label className="mt-3 block text-xs uppercase tracking-wide text-slate-400">
                              <span className="flex items-start justify-between gap-2">
                                <span>Compounding</span>
                                <InfoButton onClick={() => openInfo('account_compounding')} ariaLabel="Compounding info" />
                              </span>
                              <select
                                aria-label={`Compounding ${account.id}`}
                                data-tour-id={`tour-account-menu-${accountIndex}-compounding`}
                                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm"
                                value={account.compoundingFrequency}
                                onChange={(event) =>
                                  updateAccount(account.id, (prev) => ({
                                    ...prev,
                                    compoundingFrequency: event.target.value as Account['compoundingFrequency'],
                                  }))
                                }
                              >
                                <option value="monthly">Monthly</option>
                                <option value="daily">Daily</option>
                              </select>
                            </label>

                            <div className="mt-3 flex items-center justify-between gap-2 text-sm text-slate-200">
                              <label className="flex items-center gap-2">
                                <input
                                  aria-label={`Enabled ${account.id}`}
                                  data-tour-id={`tour-account-menu-${accountIndex}-enabled`}
                                  type="checkbox"
                                  checked={account.enabled}
                                  onChange={(event) =>
                                    updateAccount(account.id, (prev) => ({ ...prev, enabled: event.target.checked }))
                                  }
                                />
                                Enabled
                              </label>
                              <InfoButton onClick={() => openInfo('account_enabled')} ariaLabel="Enabled info" />
                            </div>

                            {!isLargeScreen ? (
                              <label className="mt-3 block text-xs uppercase tracking-wide text-slate-400">
                                <span className="flex items-start justify-between gap-2">
                                  <span>Min Amount</span>
                                  <InfoButton onClick={() => openInfo('account_min_amount')} ariaLabel="Min Amount info" />
                                </span>
                                <input
                                  aria-label={`Min Amount ${account.id}`}
                                  data-tour-id={`tour-account-menu-${accountIndex}-min-amount`}
                                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm"
                                  type="number"
                                  min={0}
                                  step="1"
                                  value={getNumberInputValue(`account-${account.id}-min-amount`, minAmount)}
                                  onChange={(event) =>
                                    onNumberInputChange(`account-${account.id}-min-amount`, event.target.value, (value) =>
                                      updateAccount(account.id, (prev) => ({
                                        ...prev,
                                        optimizerMinPaymentMonthly: Math.max(0, value),
                                      })),
                                    )
                                  }
                                  onBlur={() => clearNumberInputDraft(`account-${account.id}-min-amount`)}
                                />
                              </label>
                            ) : null}

                            {account.type === 'debt' ? (
                              <div className="mt-2 flex items-center justify-between gap-2 text-sm text-slate-200">
                                <label className="flex items-center gap-2">
                                  <input
                                    aria-label={`Mortgage ${account.id}`}
                                    data-tour-id={`tour-account-menu-${accountIndex}-mortgage`}
                                    type="checkbox"
                                    checked={Boolean(account.amortized)}
                                    onChange={(event) =>
                                      updateAccount(account.id, (prev) => ({
                                        ...prev,
                                        amortized: event.target.checked,
                                      }))
                                    }
                                  />
                                  Mortgage
                                </label>
                                <InfoButton onClick={() => openInfo('account_amortized')} ariaLabel="Mortgage info" />
                              </div>
                            ) : null}

                            {account.type === 'debt' && account.amortized && !useMortgageSplitMenu ? (
                              <>
                                <label className="mt-3 block text-xs uppercase tracking-wide text-slate-400">
                                  <span className="flex items-start justify-between gap-2">
                                    <span>Start Date</span>
                                    <InfoButton
                                      onClick={() => openInfo('account_amortized_start_date')}
                                      ariaLabel="Amortization Start Date info"
                                    />
                                  </span>
                                  <input
                                    aria-label={`Amortization Start Date ${account.id}`}
                                    data-tour-id={`tour-account-menu-${accountIndex}-start-date`}
                                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm"
                                    type="date"
                                    value={account.amortizedStartDate ?? ''}
                                    onChange={(event) =>
                                      updateAccount(account.id, (prev) => ({
                                        ...prev,
                                        amortizedStartDate: event.target.value || undefined,
                                      }))
                                    }
                                  />
                                </label>
                                <label className="mt-3 block text-xs uppercase tracking-wide text-slate-400">
                                  <span className="flex items-start justify-between gap-2">
                                    <span>Origination Amount</span>
                                    <InfoButton
                                      onClick={() => openInfo('account_origination_amount')}
                                      ariaLabel="Origination Amount info"
                                    />
                                  </span>
                                  <input
                                    aria-label={`Origination Amount ${account.id}`}
                                    data-tour-id={`tour-account-menu-${accountIndex}-origination`}
                                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm"
                                    type="number"
                                    min={0}
                                    step="1"
                                    value={getNumberInputValue(
                                      `account-${account.id}-origination-amount`,
                                      account.originationAmount ?? account.startingBalance,
                                    )}
                                    onChange={(event) =>
                                      onNumberInputChange(`account-${account.id}-origination-amount`, event.target.value, (value) =>
                                        updateAccount(account.id, (prev) => ({
                                          ...prev,
                                          originationAmount: Math.max(0, value),
                                        })),
                                      )
                                    }
                                    onBlur={() => clearNumberInputDraft(`account-${account.id}-origination-amount`)}
                                  />
                                </label>
                                <label className="mt-3 block text-xs uppercase tracking-wide text-slate-400">
                                  <span className="flex items-start justify-between gap-2">
                                    <span>Term (Years)</span>
                                    <InfoButton
                                      onClick={() => openInfo('account_amortization_term_years')}
                                      ariaLabel="Amortization Term info"
                                    />
                                  </span>
                                  <input
                                    aria-label={`Term Years ${account.id}`}
                                    data-tour-id={`tour-account-menu-${accountIndex}-term-years`}
                                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm"
                                    type="number"
                                    min={1}
                                    step="1"
                                    value={getNumberInputValue(`account-${account.id}-term-years`, account.amortizationTermYears ?? 30)}
                                    onChange={(event) =>
                                      onNumberInputChange(`account-${account.id}-term-years`, event.target.value, (value) =>
                                        updateAccount(account.id, (prev) => ({
                                          ...prev,
                                          amortizationTermYears: Math.max(1, Math.round(value)),
                                        })),
                                      )
                                    }
                                    onBlur={() => clearNumberInputDraft(`account-${account.id}-term-years`)}
                                  />
                                </label>
                                <label className="mt-3 block text-xs uppercase tracking-wide text-slate-400">
                                  <span className="flex items-start justify-between gap-2">
                                    <span>Escrow Monthly</span>
                                    <InfoButton
                                      onClick={() => openInfo('account_escrow_monthly')}
                                      ariaLabel="Escrow Monthly info"
                                    />
                                  </span>
                                  <input
                                    aria-label={`Escrow Monthly ${account.id}`}
                                    data-tour-id={`tour-account-menu-${accountIndex}-escrow`}
                                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm"
                                    type="number"
                                    min={0}
                                    step="1"
                                    value={getNumberInputValue(`account-${account.id}-escrow-monthly`, account.escrowMonthly ?? 0)}
                                    onChange={(event) =>
                                      onNumberInputChange(`account-${account.id}-escrow-monthly`, event.target.value, (value) =>
                                        updateAccount(account.id, (prev) => ({
                                          ...prev,
                                          escrowMonthly: Math.max(0, value),
                                        })),
                                      )
                                    }
                                    onBlur={() => clearNumberInputDraft(`account-${account.id}-escrow-monthly`)}
                                  />
                                </label>
                              </>
                            ) : null}

                            {account.type === 'debt' ? (
                              <div className="mt-2 flex items-center justify-between gap-2 text-sm text-slate-200">
                                <label className="flex items-center gap-2">
                                  <input
                                    aria-label={`Snowball ${account.id}`}
                                    data-tour-id={`tour-account-menu-${accountIndex}-snowball`}
                                    type="checkbox"
                                    checked={account.snowballEnabled}
                                    onChange={(event) =>
                                      updateAccount(account.id, (prev) => ({ ...prev, snowballEnabled: event.target.checked }))
                                    }
                                  />
                                  Snowball
                                </label>
                                <InfoButton onClick={() => openInfo('account_snowball')} ariaLabel="Snowball info" />
                              </div>
                            ) : null}

                            <div className="mt-3 grid grid-cols-2 gap-2">
                              <button
                                type="button"
                                aria-label={`Move Up ${account.id}`}
                                className="rounded-lg border border-slate-700 px-2 py-1.5 text-xs hover:bg-slate-800"
                                onClick={() => {
                                  moveAccountByOffset(account.id, -1);
                                  closeMenu();
                                }}
                              >
                                Move Up
                              </button>
                              <button
                                type="button"
                                aria-label={`Move Down ${account.id}`}
                                className="rounded-lg border border-slate-700 px-2 py-1.5 text-xs hover:bg-slate-800"
                                onClick={() => {
                                  moveAccountByOffset(account.id, 1);
                                  closeMenu();
                                }}
                              >
                                Move Down
                              </button>
                            </div>

                            <button
                              type="button"
                              className="mt-3 w-full rounded-lg border border-rose-800 px-2 py-1.5 text-sm text-rose-300 hover:bg-rose-950/40"
                              onClick={() =>
                                updateState((prev) => ({
                                  ...prev,
                                  accounts: prev.accounts.filter((item) => item.id !== account.id),
                                  events: prev.events.filter((eventItem) => eventItem.targetAccountId !== account.id),
                                }))
                              }
                            >
                              Delete
                            </button>
                            </div>

                            {useMortgageSplitMenu ? (
                              <div className="border-l border-slate-700 pl-3">
                                <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-300">
                                  Mortgage Settings
                                </div>
                                <label className="mt-2 block text-xs uppercase tracking-wide text-slate-400">
                                  <span className="flex items-start justify-between gap-2">
                                    <span>Start Date</span>
                                    <InfoButton
                                      onClick={() => openInfo('account_amortized_start_date')}
                                      ariaLabel="Amortization Start Date info"
                                    />
                                  </span>
                                  <input
                                    aria-label={`Amortization Start Date ${account.id}`}
                                    data-tour-id={`tour-account-menu-${accountIndex}-start-date`}
                                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm"
                                    type="date"
                                    value={account.amortizedStartDate ?? ''}
                                    onChange={(event) =>
                                      updateAccount(account.id, (prev) => ({
                                        ...prev,
                                        amortizedStartDate: event.target.value || undefined,
                                      }))
                                    }
                                  />
                                </label>
                                <label className="mt-3 block text-xs uppercase tracking-wide text-slate-400">
                                  <span className="flex items-start justify-between gap-2">
                                    <span>Origination Amount</span>
                                    <InfoButton
                                      onClick={() => openInfo('account_origination_amount')}
                                      ariaLabel="Origination Amount info"
                                    />
                                  </span>
                                  <input
                                    aria-label={`Origination Amount ${account.id}`}
                                    data-tour-id={`tour-account-menu-${accountIndex}-origination`}
                                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm"
                                    type="number"
                                    min={0}
                                    step="1"
                                    value={getNumberInputValue(
                                      `account-${account.id}-origination-amount`,
                                      account.originationAmount ?? account.startingBalance,
                                    )}
                                    onChange={(event) =>
                                      onNumberInputChange(`account-${account.id}-origination-amount`, event.target.value, (value) =>
                                        updateAccount(account.id, (prev) => ({
                                          ...prev,
                                          originationAmount: Math.max(0, value),
                                        })),
                                      )
                                    }
                                    onBlur={() => clearNumberInputDraft(`account-${account.id}-origination-amount`)}
                                  />
                                </label>
                                <label className="mt-3 block text-xs uppercase tracking-wide text-slate-400">
                                  <span className="flex items-start justify-between gap-2">
                                    <span>Term (Years)</span>
                                    <InfoButton
                                      onClick={() => openInfo('account_amortization_term_years')}
                                      ariaLabel="Amortization Term info"
                                    />
                                  </span>
                                  <input
                                    aria-label={`Term Years ${account.id}`}
                                    data-tour-id={`tour-account-menu-${accountIndex}-term-years`}
                                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm"
                                    type="number"
                                    min={1}
                                    step="1"
                                    value={getNumberInputValue(`account-${account.id}-term-years`, account.amortizationTermYears ?? 30)}
                                    onChange={(event) =>
                                      onNumberInputChange(`account-${account.id}-term-years`, event.target.value, (value) =>
                                        updateAccount(account.id, (prev) => ({
                                          ...prev,
                                          amortizationTermYears: Math.max(1, Math.round(value)),
                                        })),
                                      )
                                    }
                                    onBlur={() => clearNumberInputDraft(`account-${account.id}-term-years`)}
                                  />
                                </label>
                                <label className="mt-3 block text-xs uppercase tracking-wide text-slate-400">
                                  <span className="flex items-start justify-between gap-2">
                                    <span>Escrow Monthly</span>
                                    <InfoButton
                                      onClick={() => openInfo('account_escrow_monthly')}
                                      ariaLabel="Escrow Monthly info"
                                    />
                                  </span>
                                  <input
                                    aria-label={`Escrow Monthly ${account.id}`}
                                    data-tour-id={`tour-account-menu-${accountIndex}-escrow`}
                                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm"
                                    type="number"
                                    min={0}
                                    step="1"
                                    value={getNumberInputValue(`account-${account.id}-escrow-monthly`, account.escrowMonthly ?? 0)}
                                    onChange={(event) =>
                                      onNumberInputChange(`account-${account.id}-escrow-monthly`, event.target.value, (value) =>
                                        updateAccount(account.id, (prev) => ({
                                          ...prev,
                                          escrowMonthly: Math.max(0, value),
                                        })),
                                      )
                                    }
                                    onBlur={() => clearNumberInputDraft(`account-${account.id}-escrow-monthly`)}
                                  />
                                </label>
                              </div>
                            ) : null}
                            </div>
                            </div>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
              ) : null}
            </div>

            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
              <div className="mb-3 flex items-center justify-between">
                <button
                  type="button"
                  className="flex items-center gap-2 text-left"
                  onClick={() => toggleSection('events')}
                  aria-expanded={!collapsedSections.events}
                  aria-controls="events-section"
                >
                  <span className="text-slate-300">{collapsedSections.events ? '▸' : '▾'}</span>
                  <h2 className="text-lg font-medium">Scheduled Events</h2>
                </button>
                <button
                  className="rounded-lg border border-slate-600 px-3 py-1.5 text-sm hover:bg-slate-800"
                  type="button"
                  onClick={() => {
                    const target = state.accounts[0]?.id;
                    if (!target) {
                      return;
                    }

                    updateState((prev) => ({ ...prev, events: [...prev.events, createEvent(target)] }));
                  }}
                >
                  Add Event
                </button>
              </div>

              {!collapsedSections.events ? state.events.length === 0 ? (
                <p className="text-sm text-slate-400">No events configured.</p>
              ) : (
                <div id="events-section" className="space-y-3">
                  {state.events.map((eventItem, eventIndex) => (
                    <div key={eventItem.id} className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                      <div className="grid gap-3 md:grid-cols-4">
                        <label className="text-xs uppercase tracking-wide text-slate-400">
                          Name
                          <input
                            aria-label={`Event Name ${eventItem.id}`}
                            data-tour-id={`tour-event-row-${eventIndex}-name`}
                            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
                            value={eventItem.name}
                            onChange={(event) => updateEvent(eventItem.id, (prev) => ({ ...prev, name: event.target.value }))}
                          />
                        </label>
                        <label className="text-xs uppercase tracking-wide text-slate-400">
                          <span className="flex items-start justify-between gap-2">
                            <span>Target Account</span>
                            <InfoButton onClick={() => openInfo('event_target')} ariaLabel="Target Account info" />
                          </span>
                          <select
                            aria-label={`Target Account ${eventItem.id}`}
                            data-tour-id={`tour-event-row-${eventIndex}-target`}
                            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
                            value={eventItem.targetAccountId}
                            onChange={(event) =>
                              updateEvent(eventItem.id, (prev) => ({ ...prev, targetAccountId: event.target.value }))
                            }
                          >
                            {state.accounts.map((account) => (
                              <option key={account.id} value={account.id}>
                                {account.name}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="text-xs uppercase tracking-wide text-slate-400">
                          <span className="flex items-start justify-between gap-2">
                            <span>Kind</span>
                            <InfoButton onClick={() => openInfo('event_kind')} ariaLabel="Event Kind info" />
                          </span>
                          <select
                            aria-label={`Kind ${eventItem.id}`}
                            data-tour-id={`tour-event-row-${eventIndex}-kind`}
                            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
                            value={eventItem.kind}
                            onChange={(event) =>
                              updateEvent(eventItem.id, (prev) => ({ ...prev, kind: event.target.value as ScheduledEvent['kind'] }))
                            }
                          >
                            <option value="credit">Credit</option>
                            <option value="debit">Debit</option>
                          </select>
                        </label>
                        <label className="text-xs uppercase tracking-wide text-slate-400">
                          <span className="flex items-start justify-between gap-2">
                            <span>Amount</span>
                            <InfoButton onClick={() => openInfo('event_amount')} ariaLabel="Event Amount info" />
                          </span>
                          <input
                            aria-label={`Amount ${eventItem.id}`}
                            data-tour-id={`tour-event-row-${eventIndex}-amount`}
                            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
                            type="number"
                            step="1"
                            value={getNumberInputValue(`event-${eventItem.id}-amount`, eventItem.amount)}
                            onChange={(event) =>
                              onNumberInputChange(`event-${eventItem.id}-amount`, event.target.value, (value) =>
                                updateEvent(eventItem.id, (prev) => ({ ...prev, amount: value })),
                              )
                            }
                            onBlur={() => clearNumberInputDraft(`event-${eventItem.id}-amount`)}
                          />
                        </label>
                        <label className="text-xs uppercase tracking-wide text-slate-400">
                          <span className="flex items-start justify-between gap-2">
                            <span>Frequency</span>
                            <InfoButton onClick={() => openInfo('event_frequency')} ariaLabel="Event Frequency info" />
                          </span>
                          <select
                            aria-label={`Frequency ${eventItem.id}`}
                            data-tour-id={`tour-event-row-${eventIndex}-frequency`}
                            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
                            value={eventItem.frequency}
                            onChange={(event) =>
                              updateEvent(eventItem.id, (prev) => ({
                                ...withEventFrequency(
                                  prev,
                                  event.target.value as ScheduledEvent['frequency'],
                                  projectionHorizonMonths,
                                ),
                              }))
                            }
                          >
                            <option value="monthly">Monthly</option>
                            <option value="yearly">Yearly</option>
                            <option value="one_time">One Time</option>
                          </select>
                        </label>
                        {eventItem.frequency === 'yearly' ? (
                          <label className="text-xs uppercase tracking-wide text-slate-400">
                            <span className="flex items-start justify-between gap-2">
                              <span>Month Of Year (1-12)</span>
                              <InfoButton onClick={() => openInfo('event_month_of_year')} ariaLabel="Event Month Of Year info" />
                            </span>
                            <input
                              aria-label={`Month Of Year ${eventItem.id}`}
                              data-tour-id={`tour-event-row-${eventIndex}-month-of-year`}
                              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
                              type="number"
                              step="1"
                              min={1}
                              max={12}
                              value={getNumberInputValue(`event-${eventItem.id}-month-of-year`, eventItem.monthOfYear ?? 1)}
                              onChange={(event) =>
                                onNumberInputChange(`event-${eventItem.id}-month-of-year`, event.target.value, (value) =>
                                  updateEvent(eventItem.id, (prev) => ({
                                    ...prev,
                                    monthOfYear: Math.min(12, Math.max(1, Math.round(value))),
                                  })),
                                )
                              }
                              onBlur={() => clearNumberInputDraft(`event-${eventItem.id}-month-of-year`)}
                            />
                          </label>
                        ) : null}
                        {eventItem.frequency === 'one_time' ? (
                          <label className="text-xs uppercase tracking-wide text-slate-400">
                            <span className="flex items-start justify-between gap-2">
                              <span>Occurs After (Months)</span>
                              <InfoButton onClick={() => openInfo('event_occurs_after')} ariaLabel="Event Occurs After info" />
                            </span>
                            <input
                              aria-label={`Occurs After ${eventItem.id}`}
                              data-tour-id={`tour-event-row-${eventIndex}-occurs-after`}
                              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
                              type="number"
                              step="1"
                              min={0}
                              value={getNumberInputValue(`event-${eventItem.id}-occurs-after`, eventItem.oneTimeMonthIndex ?? 0)}
                              onChange={(event) =>
                                onNumberInputChange(`event-${eventItem.id}-occurs-after`, event.target.value, (value) =>
                                  updateEvent(eventItem.id, (prev) => ({
                                    ...withEventDurationUnits(
                                      {
                                        ...prev,
                                        oneTimeMonthIndex: toNonNegativeInt(value),
                                      },
                                      1,
                                      'one_time',
                                    ),
                                  })),
                                )
                              }
                              onBlur={() => clearNumberInputDraft(`event-${eventItem.id}-occurs-after`)}
                            />
                          </label>
                        ) : null}
                        {eventItem.frequency !== 'one_time' ? (
                          <label className="text-xs uppercase tracking-wide text-slate-400">
                            <span className="flex items-start justify-between gap-2">
                              <span>Start After (Months)</span>
                              <InfoButton onClick={() => openInfo('event_start_after')} ariaLabel="Event Start After info" />
                            </span>
                            <input
                              aria-label={`Start After ${eventItem.id}`}
                              data-tour-id={`tour-event-row-${eventIndex}-start-after`}
                              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
                              type="number"
                              step="1"
                              min={0}
                              value={getNumberInputValue(`event-${eventItem.id}-start-after`, eventItem.startMonthIndex)}
                              onChange={(event) =>
                                onNumberInputChange(`event-${eventItem.id}-start-after`, event.target.value, (value) =>
                                  updateEvent(eventItem.id, (prev) => {
                                    const nextStart = toNonNegativeInt(value);
                                    const durationUnits = getEventDurationUnits(prev, projectionHorizonMonths);
                                    return withEventDurationUnits(
                                      {
                                        ...prev,
                                        startMonthIndex: nextStart,
                                      },
                                      durationUnits,
                                    );
                                  }),
                                )
                              }
                              onBlur={() => clearNumberInputDraft(`event-${eventItem.id}-start-after`)}
                            />
                          </label>
                        ) : null}
                        {eventItem.frequency !== 'one_time' ? (
                          <label className="text-xs uppercase tracking-wide text-slate-400">
                            <span className="flex items-start justify-between gap-2">
                              <span>{eventItem.frequency === 'yearly' ? 'For (Years)' : 'For (Months)'}</span>
                              <InfoButton onClick={() => openInfo('event_duration')} ariaLabel="Event Duration info" />
                            </span>
                            <input
                              aria-label={`Duration ${eventItem.id}`}
                              data-tour-id={`tour-event-row-${eventIndex}-duration`}
                              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
                              type="number"
                              step="1"
                              min={1}
                              value={getNumberInputValue(
                                `event-${eventItem.id}-duration`,
                                getEventDurationUnits(eventItem, projectionHorizonMonths),
                              )}
                              onChange={(event) =>
                                onNumberInputChange(`event-${eventItem.id}-duration`, event.target.value, (value) =>
                                  updateEvent(eventItem.id, (prev) => withEventDurationUnits(prev, toPositiveInt(value))),
                                )
                              }
                              onBlur={() => clearNumberInputDraft(`event-${eventItem.id}-duration`)}
                            />
                          </label>
                        ) : null}
                        <div className="flex items-end justify-end">
                          <button
                            className="rounded-lg border border-rose-800 px-3 py-1.5 text-sm text-rose-300 hover:bg-rose-950/40"
                            type="button"
                            onClick={() =>
                              updateState((prev) => ({
                                ...prev,
                                events: prev.events.filter((item) => item.id !== eventItem.id),
                              }))
                            }
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>

            <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-lg font-medium">{selectedAccountName} Metrics</h2>
                <div className="flex items-end gap-4">
                  <label className="text-xs uppercase tracking-wide text-slate-400">
                    <span className="flex items-start justify-between gap-2">
                      <span>View</span>
                      <InfoButton onClick={() => openInfo('metrics_view')} ariaLabel="Metrics View info" />
                    </span>
                    <select
                      aria-label="Account Metrics View"
                      className="mt-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
                      value={metricsView}
                      onChange={(event) => setMetricsView(event.target.value as MetricsView)}
                    >
                      <option value="monthly">Monthly</option>
                      <option value="quarterly">Quarterly</option>
                      <option value="annual">Annual</option>
                    </select>
                  </label>
                </div>
              </div>
              <div className={`mt-3 grid gap-3 md:grid-cols-3 ${isSelectedDebtAccount ? 'xl:grid-cols-8' : 'xl:grid-cols-7'}`}>
                <MetricCard label="Start Balance" value={formatCurrency(metrics.startBalance)} />
                <MetricCard label="End Balance" value={formatCurrency(metrics.endBalance)} />
                <MetricCard label="End Balance (Real)" value={formatCurrency(metrics.endBalanceReal)} />
                <MetricCard label="Total Events" value={formatCurrency(metrics.totalEvents)} />
                {isSelectedDebtAccount ? <MetricCard label="Payoff Date" value={debtPayoffDateLabel} /> : null}
                {!isSelectedMortgageAccount ? (
                  <>
                    <MetricCard label="Total Interest" value={formatCurrency(metrics.totalInterest)} />
                    <MetricCard label="Total Contribution" value={formatCurrency(metrics.totalContribution)} />
                    <MetricCard label="Net Delta" value={formatCurrency(metrics.delta)} />
                  </>
                ) : null}
                {isSelectedMortgageAccount ? (
                  <>
                    <MetricCard label="Interest Paid" value={formatCurrency(metrics.totalInterestPaid)} />
                    <MetricCard label="Principal Paid" value={formatCurrency(metrics.totalPrincipalPaid)} />
                    <MetricCard label="Payment Applied" value={formatCurrency(metrics.totalPaymentApplied)} />
                  </>
                ) : null}
              </div>

              <div className="mt-4 overflow-x-auto rounded-xl border border-slate-800">
                <table className="min-w-full divide-y divide-slate-800 text-sm">
                  <thead className="bg-slate-950/60 text-left text-xs uppercase tracking-wide text-slate-300">
                    <tr>
                      <th className="px-3 py-2">{periodLabel}</th>
                      <th className="px-3 py-2">Start</th>
                      {!isSelectedMortgageAccount ? <th className="px-3 py-2">Interest</th> : null}
                      <th className="px-3 py-2">Payment</th>
                      {isSelectedMortgageAccount ? (
                        <>
                          <th className="px-3 py-2">Interest Paid</th>
                          <th className="px-3 py-2">Principal Paid</th>
                          <th className="px-3 py-2">Extra Principal Paid</th>
                        </>
                      ) : null}
                      <th className="px-3 py-2">Event</th>
                      <th className="px-3 py-2">End</th>
                      <th className="hidden px-3 py-2 xl:table-cell">End Real</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800 bg-slate-950/30">
                    {tableRows.map((row) => (
                      <tr key={`${row.accountId}-${row.monthIndex}`}>
                        <td className="px-3 py-2 text-slate-300 text-nowrap">{row.dateLabel}</td>
                        <td className="px-3 py-2">{formatCurrency(row.startBalance)}</td>
                        {!isSelectedMortgageAccount ? <td className="px-3 py-2">{formatCurrency(row.interestDelta)}</td> : null}
                        <td className="px-3 py-2">{formatCurrency(row.contributionOrPayment)}</td>
                        {isSelectedMortgageAccount ? (
                          <>
                            <td className="px-3 py-2">{formatCurrency(row.interestPaid)}</td>
                            <td className="px-3 py-2">{formatCurrency(row.principalPaid)}</td>
                            <td className="px-3 py-2">{formatCurrency(row.extraPrincipalPaid)}</td>
                          </>
                        ) : null}
                        <td className="px-3 py-2">{formatCurrency(row.eventDelta)}</td>
                        <td className="px-3 py-2">{formatCurrency(row.endBalance)}</td>
                        <td className="hidden px-3 py-2 xl:table-cell">{formatCurrency(row.endBalanceReal)}</td>
                      </tr>
                    ))}
                    {tableRows.length === 0 ? (
                      <tr>
                        <td className="px-3 py-4 text-slate-400" colSpan={isSelectedMortgageAccount ? 9 : 7}>
                          No monthly rows available.
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>

              <div className="mt-3 grid gap-3 md:grid-cols-3">
                <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3">
                  <div className="text-xs uppercase tracking-wide text-slate-400">Average {periodLabel} Interest</div>
                  <div className="mt-1 text-lg font-semibold">
                    {formatCurrency(tableRows.length > 0 ? metrics.totalInterest / tableRows.length : 0)}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3">
                  <div className="text-xs uppercase tracking-wide text-slate-400">Average {periodLabel} Net Change</div>
                  <div className="mt-1 text-lg font-semibold">
                    {formatCurrency(tableRows.length > 0 ? metrics.delta / tableRows.length : 0)}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3">
                  <div className="text-xs uppercase tracking-wide text-slate-400">{periodLabel}s Simulated</div>
                  <div className="mt-1 text-lg font-semibold">{formatNumber(tableRows.length)}</div>
                </div>
              </div>
            </section>

            <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
              <h2 className="mb-2 text-lg font-medium">Assumptions</h2>
              <ul className="space-y-1 text-sm text-slate-300">
                <li>Monthly cash-flow simulation with per-account monthly/daily compounding.</li>
                <li>Inflation fixed at 5%.</li>
                <li>Debt balances are positive amounts owed.</li>
                <li>Debt credits reduce debt and are floored at $0.</li>
                <li>Debt pool starts from leftover cash flow: Income - Tithing - Bills - Consumables.</li>
              </ul>
            </section>

            <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
              <h2 className="mb-3 text-lg font-medium">Persistence</h2>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="rounded-lg border border-slate-600 px-3 py-1.5 text-sm hover:bg-slate-800"
                  onClick={downloadExport}
                >
                  Export JSON
                </button>
                <label className="cursor-pointer rounded-lg border border-slate-600 px-3 py-1.5 text-sm hover:bg-slate-800">
                  Import JSON
                  <input className="hidden" type="file" accept="application/json" onChange={onImportFile} />
                </label>
                <button
                  type="button"
                  className="rounded-lg border border-amber-700 px-3 py-1.5 text-sm text-amber-300 hover:bg-amber-950/30"
                  onClick={resetDefaults}
                >
                  Reset Defaults
                </button>
              </div>
              {importError ? <p className="mt-2 text-sm text-rose-300">{importError}</p> : null}
              {importNotice ? <p className="mt-2 text-sm text-amber-200">{importNotice}</p> : null}
            </section>

          </div>

          <aside className="order-1 space-y-5 lg:order-2 lg:sticky lg:top-4 lg:self-start lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto lg:w-full">
            <div className={`rounded-2xl border border-slate-800 bg-slate-900/60 p-4 ${balanceSectionFocused ? 'tour-focus' : ''}`}>
              <div className="mb-3 flex items-center justify-between gap-3">
                <h2 className="text-lg font-medium">End Balances ({state.projectionYears}y)</h2>
                <label
                  className={`text-xs uppercase tracking-wide text-slate-400 ${
                    isTourDataTarget('tour-balances-years-input') ? 'tour-focus' : ''
                  }`}
                >
                  <span className="flex items-start justify-between gap-2">
                    <span>Years</span>
                    <InfoButton onClick={() => openInfo('projection_years')} ariaLabel="Projection Years info" />
                  </span>
                  <input
                    aria-label="Projection Years"
                    data-tour-id="tour-balances-years-input"
                    className={`mt-1 w-24 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm ${isTourDataTarget('tour-balances-years-input') ? 'tour-focus' : ''}`}
                    type="number"
                    step="1"
                    min={1}
                    max={HARD_LIMITS.maxProjectionYears}
                    value={getNumberInputValue('projectionYears', state.projectionYears)}
                    onChange={(event) =>
                      onNumberInputChange('projectionYears', event.target.value, (value) =>
                        updateState((prev) => ({ ...prev, projectionYears: Math.max(1, Math.round(value)) })),
                      )
                    }
                    onBlur={() => clearNumberInputDraft('projectionYears')}
                  />
                </label>
              </div>
              <p className="mb-3 text-xs text-slate-400">Click one balance to view detailed monthly table/metrics below.</p>
              <div className="space-y-2">
                {endBalances.map((item, balanceIndex) => {
                  const active = item.accountId === selectedAccountId;
                  const typeClass = accountTypeBadgeClass[item.accountType];
                  const endBalanceClass = signedValueClass(item.endBalance, item.accountType === 'debt');
                  const endRealClass = signedValueClass(item.endBalanceReal, item.accountType === 'debt');

                  return (
                    <button
                      key={item.accountId}
                      type="button"
                      aria-label={`Balance ${item.accountName}`}
                      data-tour-id={`tour-balance-card-${balanceIndex}`}
                      aria-pressed={active}
                      className={`w-full rounded-xl border p-3 text-left transition ${
                        active
                          ? 'border-cyan-400 bg-cyan-950/30'
                          : 'border-slate-700 bg-slate-950/40 hover:border-slate-500'
                      } ${isTourDataTarget(`tour-balance-card-${balanceIndex}`) ? 'tour-focus' : ''}`}
                      onClick={() => setSelectedAccountId(item.accountId)}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="text-base font-semibold text-slate-100">{item.accountName}</div>
                        <span className={`rounded-md border px-1.5 py-0 text-[10px] font-medium normal-case tracking-normal ${typeClass}`}>
                          {accountTypeLabel[item.accountType]}
                        </span>
                      </div>
                      <div className={`mt-1 text-xl font-bold ${endBalanceClass}`}>{formatCurrency(item.endBalance)}</div>
                      <div className={`text-xs ${endRealClass}`}>Real: {formatCurrency(item.endBalanceReal)}</div>
                    </button>
                  );
                })}
                {endBalances.length === 0 ? <p className="text-sm text-slate-400">No enabled accounts.</p> : null}
              </div>
            </div>

          </aside>
        </section>

        <footer className="mt-6 border-t border-slate-800/70 pt-4 text-center text-xs text-slate-400">
          Copyright © {new Date().getFullYear()} Synaptic Software. All rights reserved.
        </footer>

        {showIntroModal ? (
          <div className="fixed inset-0 z-[91] flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-sm">
            <div className="w-full max-w-4xl rounded-2xl border border-cyan-800 bg-slate-900 p-6 shadow-2xl">
              <h2 className="text-2xl font-semibold text-cyan-100">{introContent.title}</h2>
              <p className="mt-2 text-sm text-slate-200">{introContent.subtitle}</p>

              <div className="mt-4 rounded-xl border border-cyan-900/70 bg-cyan-950/20 p-4">
                <div className="text-xs uppercase tracking-wide text-cyan-300">{introContent.flowTitle}</div>
                <div className="mt-3 grid gap-2 md:grid-cols-3">
                  {introContent.flowSteps.map((step, index) => (
                    <div key={step} className="rounded-lg border border-cyan-900/60 bg-slate-950/50 p-3">
                      <div className="text-[11px] uppercase tracking-wide text-cyan-300">Step {index + 1}</div>
                      <div className="mt-1 text-sm font-medium text-slate-100">{step}</div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="mt-4 grid gap-3 md:grid-cols-3">
                {introContent.cards.map((card) => (
                  <div key={card.title} className="rounded-xl border border-slate-800 bg-slate-950/50 p-4">
                    <div className="text-sm font-semibold text-cyan-100">{card.title}</div>
                    <div className="mt-1 text-xs text-cyan-300">{card.summary}</div>
                    <ul className="mt-3 list-disc space-y-1 pl-4 text-sm text-slate-200">
                      {card.points.map((point) => (
                        <li key={point}>{point}</li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>

              <p className="mt-4 text-sm text-slate-300">{introContent.footerNote}</p>
              <div className="mt-5 flex justify-end">
                <button
                  type="button"
                  className="rounded-lg border border-cyan-700 bg-cyan-900/30 px-4 py-2 text-sm text-cyan-100 hover:bg-cyan-900/50"
                  onClick={continueIntroToTerms}
                >
                  {introContent.continueLabel}
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {showTermsModal ? (
          <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
            <div className="w-full max-w-2xl rounded-2xl border border-cyan-800 bg-slate-900 p-6 shadow-2xl">
              <h2 className="text-xl font-semibold text-cyan-100">Before You Use This Planner</h2>
              <p className="mt-2 text-sm text-slate-200">
                This app helps you model scenarios, but it does not replace your loan paperwork, lender terms, or professional advice.
              </p>
              <ul className="mt-4 list-disc space-y-2 pl-5 text-sm text-slate-200">
                <li>This tool is for planning and education only.</li>
                <li>Rates, loan rules, reimbursement programs, and account terms can change over time.</li>
                <li>You are responsible for verifying all balances, payment terms, and assumptions with your providers.</li>
                <li>Use your own judgment before making financial decisions.</li>
                <li>By continuing, you agree the app cannot be held liable for outcomes from your inputs or decisions.</li>
              </ul>
              <div className="mt-5 flex justify-end">
                <button
                  type="button"
                  className="rounded-lg border border-cyan-700 bg-cyan-900/30 px-4 py-2 text-sm text-cyan-100 hover:bg-cyan-900/50"
                  onClick={acceptTermsAndContinue}
                >
                  I Understand and Continue
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {showTourViewportWarningModal ? (
          <div className="fixed inset-0 z-[89] flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm">
            <div className="w-full max-w-xl rounded-2xl border border-amber-700 bg-slate-900 p-6 shadow-2xl">
              <h2 className="text-lg font-semibold text-amber-200">Best On Larger Screens</h2>
              <p className="mt-2 text-sm text-slate-200">
                This tool needs a larger footprint and is best viewed on a desktop browser or tablet.
              </p>
              <p className="mt-2 text-sm text-slate-300">
                Your current screen width is below {tourMinRecommendedWidthPx}px, so parts of the guided tour may be harder to use.
              </p>
              <div className="mt-5 flex items-center justify-end gap-2">
                <button
                  type="button"
                  className="rounded-lg border border-slate-600 px-3 py-1.5 text-sm text-slate-200 hover:bg-slate-800"
                  onClick={() => setShowTourViewportWarningModal(false)}
                >
                  Cancel Tour
                </button>
                <button
                  type="button"
                  className="rounded-lg border border-amber-700 bg-amber-950/30 px-3 py-1.5 text-sm text-amber-200 hover:bg-amber-900/40"
                  onClick={() => {
                    setShowTourViewportWarningModal(false);
                    openTour();
                  }}
                >
                  Continue Anyway
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {showDonateModal ? (
          <div className="fixed inset-0 z-[89] flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm" onClick={() => setShowDonateModal(false)}>
            <div
              className="w-full max-w-xl rounded-2xl border border-emerald-700 bg-slate-900 p-6 shadow-2xl"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold text-emerald-200">Support This Project</h2>
                  <p className="mt-1 text-sm text-slate-300">
                    Venmo: <a href="https://venmo.com/Synaptic-Software" target="_blank" rel="noreferrer" className="text-emerald-300 underline">@Synaptic-Software</a>
                  </p>
                  <p className="mt-3 max-w-lg text-sm text-slate-300">
                    If this planner is helpful for you, consider donating. It is free for everyone to use, and support helps keep it free, useful, and ad-free.
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Close Donate Modal"
                  className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
                  onClick={() => setShowDonateModal(false)}
                >
                  Close
                </button>
              </div>
              <img
                src={venmoPaySrc}
                alt="Venmo QR for Synaptic Software"
                className="mx-auto mt-4 w-1/2 rounded-xl border border-slate-700 bg-slate-950 object-contain"
              />
            </div>
          </div>
        ) : null}

        {tourActive && currentTourStep ? (
          <>
            <div className={`pointer-events-none fixed inset-0 z-[75] ${balanceSectionFocused ? 'bg-slate-950/25' : 'bg-slate-950/45'}`} />
            {tourTargetRect ? (
              <div
                className="pointer-events-none fixed z-[94] rounded-lg border-2 border-cyan-300 shadow-[0_0_0_9999px_rgba(2,6,23,0.35)]"
                style={{
                  top: Math.max(0, tourTargetRect.top - 6),
                  left: Math.max(0, tourTargetRect.left - 6),
                  width: Math.max(0, tourTargetRect.width + 12),
                  height: Math.max(0, tourTargetRect.height + 12),
                }}
              />
            ) : null}
            <div className="tour-panel fixed inset-x-0 bottom-4 z-[95] flex justify-center px-4">
              <div className="w-full max-w-3xl rounded-2xl border border-cyan-800 bg-slate-900 p-4 shadow-2xl">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <div className="text-xs uppercase tracking-wide text-cyan-300">Guided Setup</div>
                    <h3 className="mt-1 text-lg font-semibold text-cyan-100">{currentTourStep.title}</h3>
                    <p className="mt-1 text-sm text-slate-200">{currentTourStep.description}</p>
                  </div>
                  <button
                    type="button"
                    className="rounded-lg border border-amber-700 px-3 py-1.5 text-xs text-amber-200 hover:bg-amber-950/30"
                    onClick={skipTour}
                  >
                    Skip Tour
                  </button>
                </div>
                <div className="mt-4 flex items-center justify-between gap-3">
                  <div className="text-xs text-slate-300">
                    Step {tourStepIndex + 1} of {tourSteps.length}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      className="rounded-lg border border-slate-600 px-3 py-1.5 text-sm hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
                      onClick={goToPreviousTourStep}
                      disabled={tourStepIndex === 0}
                    >
                      Back
                    </button>
                    <button
                      type="button"
                      className="rounded-lg border border-cyan-700 px-3 py-1.5 text-sm text-cyan-100 hover:bg-cyan-900/40"
                      onClick={goToNextTourStep}
                    >
                      {tourStepIndex >= tourSteps.length - 1 ? 'Finish' : 'Next'}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </>
        ) : null}

        {activeInfo ? (
          <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm" onClick={closeInfo}>
            <div
              className="w-full max-w-xl rounded-2xl border border-cyan-800 bg-slate-900 p-5 shadow-2xl"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3">
                <h3 className="text-lg font-semibold text-cyan-100">{activeInfo.title}</h3>
                <button
                  type="button"
                  aria-label="Close Info"
                  className="rounded-lg border border-slate-700 px-2 py-1 text-sm text-slate-200 hover:bg-slate-800"
                  onClick={closeInfo}
                >
                  Close
                </button>
              </div>
              <div className="mt-3 rounded-lg border border-cyan-800/60 bg-cyan-950/20 p-3">
                <div className="text-xs uppercase tracking-wide text-cyan-300">What This Means</div>
                <p className="mt-1 text-sm text-cyan-50">{activeInfoDefinition}</p>
              </div>
              <div className="mt-3 space-y-2 text-sm text-slate-200">
                {activeInfo.details.map((detail) => (
                  <p key={detail}>{detail}</p>
                ))}
              </div>
            </div>
          </div>
        ) : null}

        {isOptimizing ? (
          <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/70 backdrop-blur-sm">
            <div className="w-full max-w-md rounded-2xl border border-cyan-800 bg-slate-900 p-6 text-center shadow-2xl">
              <div className="text-sm uppercase tracking-wide text-cyan-300">Optimizer Working</div>
              <div className="mt-3 text-xl font-semibold text-cyan-100">
                {optimizerActivePhrase}
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className="h-full origin-left bg-cyan-500"
                  style={{
                    transform: optimizerProgressStarted ? 'scaleX(0)' : 'scaleX(1)',
                    transition: `transform ${OPTIMIZER_MODAL_DURATION_MS}ms linear`,
                  }}
                />
              </div>
              <div className="mt-4 text-sm text-slate-300">Exploring monthly amount allocations using your current account order and snowball settings...</div>
            </div>
          </div>
        ) : null}

      </div>
    </div>
  );
}

interface ValueModeFieldProps {
  label: string;
  value: number | string;
  mode: ConsumablesMode;
  inputDataTourId?: string;
  modeDataTourId?: string;
  onValueChange: (rawValue: string) => void;
  onValueBlur?: () => void;
  onModeChange: (mode: 'amount' | 'percent_income') => void;
  onInfo: () => void;
}

function ValueModeField({
  label,
  value,
  mode,
  inputDataTourId,
  modeDataTourId,
  onValueChange,
  onValueBlur,
  onModeChange,
  onInfo,
}: ValueModeFieldProps) {
  const isPercent = mode === 'percent_income';
  const inputId = `${label.toLowerCase().replace(/\s+/g, '-')}-value-input`;

  return (
    <div className="text-xs xl:text-sm">
      <div className="flex items-start justify-between gap-2">
        <label htmlFor={inputId}>{label}</label>
        <InfoButton onClick={onInfo} ariaLabel={`${label} info`} />
      </div>
      <div className="mt-1 grid grid-cols-[1fr_auto] gap-2">
          <input
            id={inputId}
            aria-label={label}
            data-tour-id={inputDataTourId}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"
            type="number"
            step="1"
            value={value}
            onChange={(event) => onValueChange(event.target.value)}
            onBlur={onValueBlur}
          />
          <div className="flex items-center gap-2">
            <div data-tour-id={modeDataTourId} className="inline-flex overflow-hidden rounded-lg border border-slate-700">
              <button
                type="button"
                aria-label={`${label} Dollars`}
                className={`px-3 py-2 text-sm ${!isPercent ? 'bg-cyan-800 text-cyan-50' : 'bg-slate-900 hover:bg-slate-800'}`}
                onClick={() => onModeChange('amount')}
              >
                $
              </button>
              <button
                type="button"
                aria-label={`${label} Percent`}
                className={`px-3 py-2 text-sm ${isPercent ? 'bg-cyan-800 text-cyan-50' : 'bg-slate-900 hover:bg-slate-800'}`}
                onClick={() => onModeChange('percent_income')}
              >
                %
              </button>
            </div>
          </div>
        </div>
    </div>
  );
}

interface InfoButtonProps {
  onClick: () => void;
  ariaLabel: string;
}

function InfoButton({ onClick, ariaLabel }: InfoButtonProps) {
  return (
    <button
      type="button"
      aria-label="Open info"
      title={ariaLabel}
      className="info-button inline-flex h-4 w-4 items-center justify-center rounded-full border border-cyan-700/70 bg-cyan-950/30 text-[8px] font-semibold text-cyan-200 hover:bg-cyan-900/40"
      onClick={onClick}
    >
      i
    </button>
  );
}

interface MetricCardProps {
  label: string;
  value: string;
}

function MetricCard({ label, value }: MetricCardProps) {
  return (
    <div className="rounded-xl flex flex-col justify-around border border-slate-800 bg-slate-950/50 p-3">
      <div className="text-xs uppercase tracking-wide text-slate-400">{label}</div>
      <div className="mt-1 text-lg font-semibold">{value}</div>
    </div>
  );
}

export default App;
