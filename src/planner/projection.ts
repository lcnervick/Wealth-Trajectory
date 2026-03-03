import type {
  Account,
  AccountEndBalance,
  CashFlowSnapshot,
  PlannerState,
  ProjectionResult,
  ProjectionRow,
  ScheduledEvent,
  SnowballDebugSnapshot,
} from './types';
import { HARD_LIMITS } from './limits';

const clamp = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), max);

const annualPctToMonthlyRate = (annualPct: number): number => Math.pow(1 + annualPct / 100, 1 / 12) - 1;
const nominalMonthlyRate = (annualPct: number): number => annualPct / 100 / 12;
const daysInYear = (year: number): number =>
  new Date(year, 1, 29).getMonth() === 1 ? 366 : 365;
const daysInMonth = (date: Date): number =>
  new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();

const accountMonthlyRate = (account: Account, monthDate: Date): number => {
  if (account.type === 'debt' && account.amortized) {
    return nominalMonthlyRate(account.annualRatePct);
  }

  if (account.compoundingFrequency === 'daily') {
    const yearlyRate = account.annualRatePct / 100;
    const dailyRate = yearlyRate / daysInYear(monthDate.getFullYear());
    return Math.pow(1 + dailyRate, daysInMonth(monthDate)) - 1;
  }

  return annualPctToMonthlyRate(account.annualRatePct);
};

const monthLabel = (date: Date): string => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
};

const addMonths = (date: Date, monthOffset: number): Date =>
  new Date(date.getFullYear(), date.getMonth() + monthOffset, 1);

const monthStart = (date: Date): Date => new Date(date.getFullYear(), date.getMonth(), 1);
const monthsBetween = (startInclusive: Date, endInclusive: Date): number =>
  (endInclusive.getFullYear() - startInclusive.getFullYear()) * 12 + (endInclusive.getMonth() - startInclusive.getMonth());
const parseIsoDate = (value: string): Date | null => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return null;
  }

  const parsed = new Date(`${value}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }

  return parsed;
};

const uniqueWarning = (warnings: Set<string>, message: string): void => {
  warnings.add(message);
};

interface AmortizationPlan {
  startMonthOffset: number;
  elapsedMonthsAtProjectionStart: number;
  termMonths: number;
  scheduledPiPayment: number;
}

const scheduledPaymentForTerm = (principal: number, monthlyRate: number, termMonths: number): number => {
  const normalizedPrincipal = Math.max(0, principal);
  const normalizedRate = Number.isFinite(monthlyRate) ? monthlyRate : 0;
  const normalizedTermMonths = Math.max(1, Math.round(termMonths));

  if (normalizedPrincipal <= 0) {
    return 0;
  }

  if (Math.abs(normalizedRate) < 1e-12) {
    return normalizedPrincipal / normalizedTermMonths;
  }

  return normalizedPrincipal * (normalizedRate / (1 - Math.pow(1 + normalizedRate, -normalizedTermMonths)));
};

const buildAmortizationPlans = (
  accounts: Account[],
  projectionStartDate: Date,
  warnings: Set<string>,
): Map<string, AmortizationPlan> => {
  const plans = new Map<string, AmortizationPlan>();
  const projectionStartMonth = monthStart(projectionStartDate);

  for (const account of accounts) {
    if (account.type !== 'debt' || !account.amortized) {
      continue;
    }

    if (!account.amortizedStartDate) {
      uniqueWarning(warnings, `Debt account "${account.name}" is amortized but missing a start date.`);
      continue;
    }

    const parsedStartDate = parseIsoDate(account.amortizedStartDate);
    if (!parsedStartDate) {
      uniqueWarning(
        warnings,
        `Debt account "${account.name}" has invalid amortization start date "${account.amortizedStartDate}".`,
      );
      continue;
    }

    const amortizationStartMonth = monthStart(parsedStartDate);
    const elapsedMonthsAtProjectionStart = Math.max(0, monthsBetween(amortizationStartMonth, projectionStartMonth));
    const startMonthOffset = Math.max(0, monthsBetween(projectionStartMonth, amortizationStartMonth));
    const termYears = Math.max(1, Math.round(account.amortizationTermYears ?? 30));
    const termMonths = termYears * 12;
    const monthlyRate = nominalMonthlyRate(account.annualRatePct);
    const scheduledPiPayment = scheduledPaymentForTerm(account.originationAmount ?? account.startingBalance, monthlyRate, termMonths);

    plans.set(account.id, {
      startMonthOffset,
      elapsedMonthsAtProjectionStart,
      termMonths,
      scheduledPiPayment,
    });
  }

  return plans;
};

const eventMatchesMonth = (event: ScheduledEvent, monthIndex: number, monthDate: Date): boolean => {
  if (monthIndex < event.startMonthIndex) {
    return false;
  }

  if (event.endMonthIndex !== undefined && monthIndex > event.endMonthIndex) {
    return false;
  }

  switch (event.frequency) {
    case 'monthly':
      return true;
    case 'yearly': {
      const monthOfYear = clamp(Math.round(event.monthOfYear ?? 1), 1, 12);
      return monthDate.getMonth() + 1 === monthOfYear;
    }
    case 'one_time': {
      const oneTimeMonthIndex = event.oneTimeMonthIndex ?? event.startMonthIndex;
      return monthIndex === oneTimeMonthIndex;
    }
    default:
      return false;
  }
};

const signedEventDelta = (accountType: Account['type'], kind: ScheduledEvent['kind'], amount: number): number => {
  const normalizedAmount = Math.abs(amount);

  if (accountType === 'debt') {
    return kind === 'credit' ? -normalizedAmount : normalizedAmount;
  }

  return kind === 'credit' ? normalizedAmount : -normalizedAmount;
};

const projectAccountMonth = (
  account: Account,
  startBalance: number,
  monthlyRate: number,
  baseContribution: number,
  eventDelta: number,
): { contributionOrPayment: number; endBalance: number; interestDelta: number } => {
  const interestDelta = startBalance * monthlyRate;
  let contributionOrPayment = baseContribution;
  let endBalance = startBalance + interestDelta + contributionOrPayment + eventDelta;

  if (account.type === 'debt' && endBalance < 0) {
    contributionOrPayment -= endBalance;
    endBalance = 0;
  }

  return { contributionOrPayment, endBalance, interestDelta };
};

export interface ProjectionOptions {
  startDate?: Date;
}

const FIXED_ANNUAL_INFLATION_PCT = 5;

interface MonthlyCashFlowBase {
  income: number;
  consumables: number;
  bills: number;
  tithing: number;
  availableBeforeAccounts: number;
}

const buildMonthlyCashFlowBase = (
  state: PlannerState,
  monthIndex: number,
  monthlyIncomeGrowth: number,
): MonthlyCashFlowBase => {
  const income = state.incomeMonthly * Math.pow(1 + monthlyIncomeGrowth, monthIndex);
  const consumables =
    state.consumablesMode === 'amount' ? state.consumablesValue : income * (state.consumablesValue / 100);
  const bills = state.billsMonthly;
  const tithing = income * (state.tithingPct / 100);

  return {
    income,
    consumables,
    bills,
    tithing,
    availableBeforeAccounts: income - consumables - bills - tithing,
  };
};

export interface LeftoverMoneyInfo {
  income: number;
  consumables: number;
  bills: number;
  tithing: number;
  leftoverBeforeAccounts: number;
}

export const getLeftoverMoneyInfo = (state: PlannerState, monthIndex = 0): LeftoverMoneyInfo => {
  const safeMonthIndex = Math.max(0, Math.round(monthIndex));
  const monthlyIncomeGrowth = annualPctToMonthlyRate(state.incomeAnnualGrowthPct);
  const base = buildMonthlyCashFlowBase(state, safeMonthIndex, monthlyIncomeGrowth);

  return {
    income: base.income,
    consumables: base.consumables,
    bills: base.bills,
    tithing: base.tithing,
    leftoverBeforeAccounts: base.availableBeforeAccounts,
  };
};

export const runProjection = (state: PlannerState, options?: ProjectionOptions): ProjectionResult => {
  const requestedHorizonMonths = Math.max(1, Math.round(state.projectionYears * 12));
  const maxHorizonMonths = HARD_LIMITS.maxProjectionYears * 12;
  const horizonMonths = Math.min(requestedHorizonMonths, maxHorizonMonths);
  const startDate = options?.startDate ?? new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  const monthlyInflation = annualPctToMonthlyRate(FIXED_ANNUAL_INFLATION_PCT);
  const monthlyIncomeGrowth = annualPctToMonthlyRate(state.incomeAnnualGrowthPct);
  const warnings = new Set<string>();
  const debtZeroWarningAccounts = new Set<string>();
  const isDebtSnowballAccount = (account: Account): boolean => account.type === 'debt' && account.snowballEnabled;

  const enabledAccounts = state.accounts.filter((account) => account.enabled);
  if (requestedHorizonMonths > maxHorizonMonths) {
    uniqueWarning(
      warnings,
      `Projection horizon was capped at ${HARD_LIMITS.maxProjectionYears} years for safety and performance.`,
    );
  }
  const amortizationPlans = buildAmortizationPlans(enabledAccounts, startDate, warnings);
  const isAmortizedActiveForMonth = (account: Account, monthIndex: number): boolean => {
    const amortizationPlan = amortizationPlans.get(account.id);
    if (!amortizationPlan) {
      return false;
    }

    return monthIndex >= amortizationPlan.startMonthOffset;
  };

  const plannedDebtCashOutForMonth = (account: Account, monthIndex: number): number => {
    const amortizationPlan = amortizationPlans.get(account.id);
    if (!amortizationPlan) {
      if (account.amortized) {
        return 0;
      }
      return Math.max(0, account.monthlyPayment);
    }

    if (monthIndex < amortizationPlan.startMonthOffset) {
      return 0;
    }

    const elapsedProjectionMonths = Math.max(0, monthIndex - amortizationPlan.startMonthOffset);
    const scheduleMonth = amortizationPlan.elapsedMonthsAtProjectionStart + elapsedProjectionMonths;
    if (scheduleMonth >= amortizationPlan.termMonths) {
      return 0;
    }

    const enteredCashOut = Math.max(0, account.monthlyPayment);
    const escrow = Math.min(enteredCashOut, Math.max(0, account.escrowMonthly ?? 0));
    const enteredPi = Math.max(0, enteredCashOut - escrow);
    const scheduledPi = amortizationPlan.scheduledPiPayment;
    const extraPrincipal = Math.max(0, enteredPi - scheduledPi);
    const appliedPi = scheduledPi + extraPrincipal;

    return appliedPi + escrow;
  };
  const plannedDebtEscrowForMonth = (account: Account, monthIndex: number): number => {
    if (!isAmortizedActiveForMonth(account, monthIndex)) {
      return 0;
    }

    const cashOut = plannedDebtCashOutForMonth(account, monthIndex);
    const escrow = Math.max(0, account.escrowMonthly ?? 0);
    return Math.min(cashOut, escrow);
  };
  const plannedDebtAppliedPaymentForMonth = (account: Account, monthIndex: number): number =>
    Math.max(0, plannedDebtCashOutForMonth(account, monthIndex) - plannedDebtEscrowForMonth(account, monthIndex));
  const configuredDebtAppliedPaymentForSnowball = (account: Account, monthIndex: number): number => {
    if (account.type !== 'debt') {
      return 0;
    }

    if (account.amortized && !isAmortizedActiveForMonth(account, monthIndex)) {
      return 0;
    }

    const cashOut = Math.max(0, account.monthlyPayment);
    const escrow = account.amortized ? Math.min(cashOut, Math.max(0, account.escrowMonthly ?? 0)) : 0;
    return Math.max(0, cashOut - escrow);
  };
  const scheduledPiForMonth = (account: Account, monthIndex: number): number => {
    const amortizationPlan = amortizationPlans.get(account.id);
    if (!amortizationPlan) {
      return 0;
    }

    if (monthIndex < amortizationPlan.startMonthOffset) {
      return 0;
    }

    const elapsedProjectionMonths = Math.max(0, monthIndex - amortizationPlan.startMonthOffset);
    const scheduleMonth = amortizationPlan.elapsedMonthsAtProjectionStart + elapsedProjectionMonths;
    if (scheduleMonth >= amortizationPlan.termMonths) {
      return 0;
    }

    return amortizationPlan.scheduledPiPayment;
  };
  const rowsByAccount: Record<string, ProjectionRow[]> = {};
  const balances = new Map<string, number>();
  const snowballDebug: SnowballDebugSnapshot[] = [];

  for (const account of enabledAccounts) {
    rowsByAccount[account.id] = [];
    balances.set(account.id, account.startingBalance);
  }

  if (enabledAccounts.length === 0) {
    uniqueWarning(warnings, 'No enabled accounts found. Enable at least one account to run a projection.');
  }

  const accountFundingBeforeSnowballForMonth = (monthIndex: number): {
    nonSnowballDebtPayments: number;
    snowballDebtEscrowPayments: number;
    nonSnowballFixedContributions: number;
    requiredBeforeSnowball: number;
  } => {
    const nonSnowballDebtPayments = enabledAccounts
      .filter((account) => account.type === 'debt' && !isDebtSnowballAccount(account))
      .reduce((sum, account) => sum + plannedDebtCashOutForMonth(account, monthIndex), 0);
    const snowballDebtEscrowPayments = enabledAccounts
      .filter((account) => isDebtSnowballAccount(account))
      .reduce((sum, account) => sum + plannedDebtEscrowForMonth(account, monthIndex), 0);
    const nonSnowballFixedContributions = enabledAccounts
      .filter((account) => account.type !== 'debt')
      .reduce((sum, account) => sum + Math.max(0, account.monthlyContribution), 0);

    return {
      nonSnowballDebtPayments,
      snowballDebtEscrowPayments,
      nonSnowballFixedContributions,
      requiredBeforeSnowball: nonSnowballDebtPayments + snowballDebtEscrowPayments + nonSnowballFixedContributions,
    };
  };

  const baseCashFlow = buildMonthlyCashFlowBase(state, 0, monthlyIncomeGrowth);
  const baseAccountFunding = accountFundingBeforeSnowballForMonth(0);
  const baseResidualBeforeDynamic = baseCashFlow.availableBeforeAccounts - baseAccountFunding.requiredBeforeSnowball;
  const lockedSnowballPoolCap = Math.max(0, baseResidualBeforeDynamic);

  const cashFlow: CashFlowSnapshot[] = [];

  for (let monthIndex = 0; monthIndex < horizonMonths; monthIndex += 1) {
    const monthDate = addMonths(startDate, monthIndex);
    const dateLabel = monthLabel(monthDate);

    const monthCashFlow = buildMonthlyCashFlowBase(state, monthIndex, monthlyIncomeGrowth);
    const { income, consumables, bills, tithing } = monthCashFlow;
    const eventDeltaByAccount = new Map<string, number>();

    for (const account of enabledAccounts) {
      const eventDelta = state.events
        .filter((event) => event.targetAccountId === account.id)
        .filter((event) => {
          if (event.endMonthIndex !== undefined && event.endMonthIndex < event.startMonthIndex) {
            uniqueWarning(warnings, `Event "${event.name}" has an invalid timing window and was ignored.`);
            return false;
          }

          return eventMatchesMonth(event, monthIndex, monthDate);
        })
        .reduce((sum, event) => sum + signedEventDelta(account.type, event.kind, event.amount), 0);

      eventDeltaByAccount.set(account.id, eventDelta);
    }

    const monthAccountFunding = accountFundingBeforeSnowballForMonth(monthIndex);
    const { requiredBeforeSnowball } = monthAccountFunding;
    const residualBeforeDynamic = monthCashFlow.availableBeforeAccounts - requiredBeforeSnowball;

    if (residualBeforeDynamic < 0) {
      uniqueWarning(
        warnings,
        `Negative residual cash flow starts at ${dateLabel}. Dynamic debt-pool allocation is skipped while residual is negative.`,
      );
    }

    let desiredSnowballPool = 0;

    if (residualBeforeDynamic > 0) {
      desiredSnowballPool = Math.min(lockedSnowballPoolCap, residualBeforeDynamic);
    }

    const snowballAllocationByAccount = new Map<string, number>();
    const snowballTargetByAccount = new Map<string, number>();
    const snowballCapacityByAccount = new Map<string, number>();
    const debtDueBeforePaymentByAccount = new Map<string, number>();
    let remainingSnowballPool = desiredSnowballPool;
    let mortgageReserved = 0;
    let mortgageExtra = 0;

    for (const account of enabledAccounts) {
      if (!isDebtSnowballAccount(account)) {
        continue;
      }

      const startBalance = balances.get(account.id) ?? account.startingBalance;

      if (account.type === 'debt' && startBalance <= 0) {
        continue;
      }

      const plannedMonthlyAmount = configuredDebtAppliedPaymentForSnowball(account, monthIndex);
      const plannedDynamicAmount = plannedMonthlyAmount;

      if (plannedDynamicAmount <= 0) {
        continue;
      }

      let maxFundableAmount = plannedDynamicAmount;

      if (account.type === 'debt') {
        const monthlyRate = accountMonthlyRate(account, monthDate);
        const interestDelta = startBalance * monthlyRate;
        const eventDelta = eventDeltaByAccount.get(account.id) ?? 0;
        const debtDueBeforePayment = Math.max(0, startBalance + interestDelta + eventDelta);
        debtDueBeforePaymentByAccount.set(account.id, debtDueBeforePayment);
        maxFundableAmount = Math.min(plannedDynamicAmount, debtDueBeforePayment);
      }

      snowballTargetByAccount.set(account.id, plannedDynamicAmount);
      snowballCapacityByAccount.set(account.id, Math.max(0, maxFundableAmount));
    }

    // Mortgages reserve their required payment first, regardless of list position.
    for (const account of enabledAccounts) {
      if (!isDebtSnowballAccount(account) || !account.amortized || remainingSnowballPool <= 0) {
        continue;
      }

      const targetAmount = snowballTargetByAccount.get(account.id) ?? 0;
      if (targetAmount <= 0) {
        continue;
      }

      const fundedAmount = Math.min(targetAmount, remainingSnowballPool);

      if (fundedAmount <= 0) {
        continue;
      }

      snowballAllocationByAccount.set(account.id, fundedAmount);
      remainingSnowballPool -= fundedAmount;
      mortgageReserved += fundedAmount;
    }

    // Then continue standard snowball allocation order for non-mortgage accounts.
    for (const account of enabledAccounts) {
      if (!isDebtSnowballAccount(account) || remainingSnowballPool <= 0) {
        continue;
      }

      if (account.amortized) {
        continue;
      }

      const targetAmount = snowballTargetByAccount.get(account.id) ?? 0;
      const capacityAmount = snowballCapacityByAccount.get(account.id) ?? 0;
      if (targetAmount <= 0 || capacityAmount <= 0) {
        continue;
      }

      const fundedAmount = Math.min(capacityAmount, remainingSnowballPool);
      if (fundedAmount <= 0) {
        continue;
      }

      const currentAllocation = snowballAllocationByAccount.get(account.id) ?? 0;
      snowballAllocationByAccount.set(account.id, currentAllocation + fundedAmount);
      remainingSnowballPool -= fundedAmount;
    }

    // Any leftover snowball dollars are rolled into mortgage extra principal.
    for (const account of enabledAccounts) {
      if (!isDebtSnowballAccount(account) || !account.amortized || remainingSnowballPool <= 0) {
        continue;
      }

      const startBalance = balances.get(account.id) ?? account.startingBalance;
      if (startBalance <= 0) {
        continue;
      }

      const currentAllocation = snowballAllocationByAccount.get(account.id) ?? 0;
      const debtDueBeforePayment =
        debtDueBeforePaymentByAccount.get(account.id) ??
        Math.max(0, startBalance + startBalance * accountMonthlyRate(account, monthDate) + (eventDeltaByAccount.get(account.id) ?? 0));
      const additionalCapacity = Math.max(0, debtDueBeforePayment - currentAllocation);

      if (additionalCapacity <= 0) {
        continue;
      }

      const additionalAmount = Math.min(additionalCapacity, remainingSnowballPool);
      snowballAllocationByAccount.set(account.id, currentAllocation + additionalAmount);
      remainingSnowballPool -= additionalAmount;
      mortgageExtra += additionalAmount;
    }

    const residualAllocated = desiredSnowballPool - remainingSnowballPool;
    const residualAfterDynamic = residualBeforeDynamic - residualAllocated;
    let debtPayments = 0;
    let fixedContributions = 0;

    for (const account of enabledAccounts) {
      const startBalance = balances.get(account.id) ?? account.startingBalance;
      const monthlyRate = accountMonthlyRate(account, monthDate);
      const plannedMonthlyAmount =
        account.type === 'debt'
          ? plannedDebtAppliedPaymentForMonth(account, monthIndex)
          : Math.max(0, account.monthlyContribution);
      const fundedMonthlyAmount =
        isDebtSnowballAccount(account) ? (snowballAllocationByAccount.get(account.id) ?? 0) : plannedMonthlyAmount;
      const fixedAmount = account.type === 'debt' ? -fundedMonthlyAmount : fundedMonthlyAmount;
      const baseContribution = fixedAmount;

      const eventDelta = eventDeltaByAccount.get(account.id) ?? 0;

      const { contributionOrPayment, endBalance, interestDelta } = projectAccountMonth(
        account,
        startBalance,
        monthlyRate,
        baseContribution,
        eventDelta,
      );

      if (
        account.type === 'debt' &&
        startBalance + interestDelta + baseContribution + eventDelta < 0 &&
        eventDelta !== 0 &&
        !debtZeroWarningAccounts.has(account.id)
      ) {
        uniqueWarning(
          warnings,
          `Debt account "${account.name}" reaches zero before all configured payments/events are applied in ${dateLabel}.`,
        );
        debtZeroWarningAccounts.add(account.id);
      }

      const inflationFactor = Math.pow(1 + monthlyInflation, monthIndex + 1);
      const paymentApplied = account.type === 'debt' ? Math.max(0, -contributionOrPayment) : 0;
      const interestPaid = account.type === 'debt' ? Math.min(paymentApplied, Math.max(0, interestDelta)) : 0;
      const totalPrincipalPaid = account.type === 'debt' ? Math.max(0, paymentApplied - interestPaid) : 0;
      const scheduledPi = account.type === 'debt' && account.amortized ? scheduledPiForMonth(account, monthIndex) : 0;
      const rawExtraPrincipalPaid = account.type === 'debt' ? Math.max(0, paymentApplied - scheduledPi) : 0;
      const extraPrincipalPaid = Math.min(totalPrincipalPaid, rawExtraPrincipalPaid);
      const principalPaid = Math.max(0, totalPrincipalPaid - extraPrincipalPaid);

      const row: ProjectionRow = {
        monthIndex,
        dateLabel,
        accountId: account.id,
        startBalance,
        interestDelta,
        contributionOrPayment,
        eventDelta,
        endBalance,
        endBalanceReal: endBalance / inflationFactor,
        paymentApplied,
        interestPaid,
        principalPaid,
        extraPrincipalPaid,
      };

      rowsByAccount[account.id].push(row);
      balances.set(account.id, endBalance);

      if (account.type === 'debt') {
        debtPayments += Math.max(0, -contributionOrPayment) + plannedDebtEscrowForMonth(account, monthIndex);
      } else {
        fixedContributions += Math.max(0, contributionOrPayment);
      }
    }

    const targetsByAccountId: Record<string, number> = {};
    const allocationsByAccountId: Record<string, number> = {};
    for (const account of enabledAccounts) {
      if (!isDebtSnowballAccount(account)) {
        continue;
      }

      targetsByAccountId[account.id] = snowballTargetByAccount.get(account.id) ?? 0;
      allocationsByAccountId[account.id] = snowballAllocationByAccount.get(account.id) ?? 0;
    }

    snowballDebug.push({
      monthIndex,
      dateLabel,
      desiredPool: desiredSnowballPool,
      allocatedPool: residualAllocated,
      remainingPool: remainingSnowballPool,
      mortgageReserved,
      mortgageExtra,
      targetsByAccountId,
      allocationsByAccountId,
    });

    cashFlow.push({
      monthIndex,
      dateLabel,
      income,
      consumables,
      bills,
      tithing,
      debtPayments,
      fixedContributions,
      residualBeforeDynamic,
      residualAllocated,
      residualAfterDynamic,
    });
  }

  return {
    rowsByAccount,
    cashFlow,
    snowballDebug,
    warnings: [...warnings],
    horizonMonths,
    accounts: enabledAccounts,
  };
};

export const getAccountEndBalances = (result: ProjectionResult, _horizonMonths: number): AccountEndBalance[] =>
  Object.entries(result.rowsByAccount).map(([accountId, rows]) => {
    const account = result.accounts.find((item) => item.id === accountId);
    const finalRow = rows[rows.length - 1];

    if (!finalRow) {
      return {
        accountId,
        accountName: account?.name ?? accountId,
        accountType: account?.type ?? 'asset',
        endBalance: 0,
        endBalanceReal: 0,
      };
    }

    return {
      accountId,
      accountName: account?.name ?? accountId,
      accountType: account?.type ?? 'asset',
      endBalance: finalRow.endBalance,
      endBalanceReal: finalRow.endBalanceReal,
    };
  });

export const getAccountRows = (result: ProjectionResult, accountId: string): ProjectionRow[] => result.rowsByAccount[accountId] ?? [];
