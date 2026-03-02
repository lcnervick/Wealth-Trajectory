import type {
  Account,
  AccountEndBalance,
  CashFlowSnapshot,
  PlannerState,
  ProjectionResult,
  ProjectionRow,
  ScheduledEvent,
} from './types';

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

export const runProjection = (state: PlannerState, options?: ProjectionOptions): ProjectionResult => {
  const horizonMonths = Math.max(1, Math.round(state.projectionYears * 12));
  const startDate = options?.startDate ?? new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  const monthlyInflation = annualPctToMonthlyRate(FIXED_ANNUAL_INFLATION_PCT);
  const monthlyIncomeGrowth = annualPctToMonthlyRate(state.incomeAnnualGrowthPct);
  const warnings = new Set<string>();
  const debtZeroWarningAccounts = new Set<string>();

  const enabledAccounts = state.accounts.filter((account) => account.enabled);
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

  for (const account of enabledAccounts) {
    rowsByAccount[account.id] = [];
    balances.set(account.id, account.startingBalance);
  }

  if (enabledAccounts.length === 0) {
    uniqueWarning(warnings, 'No enabled accounts found. Enable at least one account to run a projection.');
  }

  const cashFlow: CashFlowSnapshot[] = [];

  for (let monthIndex = 0; monthIndex < horizonMonths; monthIndex += 1) {
    const monthDate = addMonths(startDate, monthIndex);
    const dateLabel = monthLabel(monthDate);

    const income = state.incomeMonthly * Math.pow(1 + monthlyIncomeGrowth, monthIndex);
    const consumables =
      state.consumablesMode === 'amount' ? state.consumablesValue : income * (state.consumablesValue / 100);
    const bills = state.billsMonthly;
    const tithing = income * (state.tithingPct / 100);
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

    const nonSnowballDebtPayments = enabledAccounts
      .filter((account) => account.type === 'debt' && !account.snowballEnabled)
      .reduce((sum, account) => sum + plannedDebtCashOutForMonth(account, monthIndex), 0);
    const snowballDebtEscrowPayments = enabledAccounts
      .filter((account) => account.type === 'debt' && account.snowballEnabled)
      .reduce((sum, account) => sum + plannedDebtEscrowForMonth(account, monthIndex), 0);

    const nonSnowballFixedContributions = enabledAccounts
      .filter((account) => account.type !== 'debt' && !account.snowballEnabled)
      .reduce((sum, account) => sum + Math.max(0, account.monthlyContribution), 0);

    const residualBeforeDynamic =
      income -
      consumables -
      bills -
      tithing -
      nonSnowballDebtPayments -
      snowballDebtEscrowPayments -
      nonSnowballFixedContributions;

    if (residualBeforeDynamic < 0) {
      uniqueWarning(
        warnings,
        `Negative residual cash flow starts at ${dateLabel}. Dynamic bucket allocation is skipped while residual is negative.`,
      );
    }

    let desiredSnowballPool = 0;

    if (residualBeforeDynamic > 0) {
      if (state.bucketMode === 'percent_income') {
        desiredSnowballPool = income * (clamp(state.bucketValue, 0, 100) / 100);
      } else {
        desiredSnowballPool = Math.max(0, state.bucketValue);
      }

      desiredSnowballPool = Math.min(desiredSnowballPool, residualBeforeDynamic);
    }

    const snowballAllocationByAccount = new Map<string, number>();
    let remainingSnowballPool = desiredSnowballPool;

    for (const account of enabledAccounts) {
      if (!account.snowballEnabled || remainingSnowballPool <= 0) {
        continue;
      }

      const startBalance = balances.get(account.id) ?? account.startingBalance;

      if (account.type === 'debt' && startBalance <= 0) {
        continue;
      }

      const plannedMonthlyAmount =
        account.type === 'debt'
          ? plannedDebtAppliedPaymentForMonth(account, monthIndex)
          : Math.max(0, account.monthlyContribution);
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
        maxFundableAmount = Math.min(plannedDynamicAmount, debtDueBeforePayment);
      }

      const fundedAmount = Math.min(maxFundableAmount, remainingSnowballPool);

      if (fundedAmount <= 0) {
        continue;
      }

      snowballAllocationByAccount.set(account.id, fundedAmount);
      remainingSnowballPool -= fundedAmount;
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
        account.snowballEnabled ? (snowballAllocationByAccount.get(account.id) ?? 0) : plannedMonthlyAmount;
      const fixedAmount = account.type === 'debt' ? -fundedMonthlyAmount : fundedMonthlyAmount;
      const baseContribution = fixedAmount;

      if (account.type === 'debt') {
        const debtCashOut = account.snowballEnabled
          ? fundedMonthlyAmount + plannedDebtEscrowForMonth(account, monthIndex)
          : plannedDebtCashOutForMonth(account, monthIndex);
        debtPayments += debtCashOut;
      } else {
        fixedContributions += fundedMonthlyAmount;
      }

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
    }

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
