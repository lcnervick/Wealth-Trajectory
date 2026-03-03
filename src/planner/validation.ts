import type { PlannerState } from './types';
import { EXTREME_ASSUMPTION_LIMITS } from './limits';

const finite = (value: number): boolean => Number.isFinite(value);

export const validatePlannerState = (state: PlannerState): string[] => {
  const warnings: string[] = [];

  const scalarChecks: Array<[string, number]> = [
    ['Projection years', state.projectionYears],
    ['Income monthly', state.incomeMonthly],
    ['Income annual growth', state.incomeAnnualGrowthPct],
    ['Consumables value', state.consumablesValue],
    ['Bills monthly', state.billsMonthly],
    ['Tithing percent', state.tithingPct],
  ];

  if (state.optimizerSettings) {
    scalarChecks.push(['Optimizer amount step', state.optimizerSettings.amountStep]);
    scalarChecks.push(['Optimizer runtime budget', state.optimizerSettings.runtimeBudgetMs]);
  }

  for (const [label, value] of scalarChecks) {
    if (!finite(value)) {
      warnings.push(`${label} must be a finite number.`);
    }
  }

  if (state.projectionYears <= 0) {
    warnings.push('Projection years must be greater than 0.');
  }

  if (state.tithingPct < 0 || state.tithingPct > 100) {
    warnings.push('Tithing percent should be between 0 and 100.');
  }

  if (state.consumablesMode === 'percent_income' && (state.consumablesValue < 0 || state.consumablesValue > 100)) {
    warnings.push('Consumables percent should be between 0 and 100.');
  }

  if (state.projectionYears >= EXTREME_ASSUMPTION_LIMITS.projectionYears) {
    warnings.push(
      `Projection horizon is very long (${state.projectionYears} years). Long-range results can be highly sensitive to assumptions.`,
    );
  }

  if (Math.abs(state.incomeAnnualGrowthPct) >= EXTREME_ASSUMPTION_LIMITS.incomeAnnualGrowthPct) {
    warnings.push(
      `Annual income growth is extreme (${state.incomeAnnualGrowthPct}%). Verify this assumption because it strongly impacts results.`,
    );
  }

  if (
    Math.abs(state.incomeMonthly) >= EXTREME_ASSUMPTION_LIMITS.monthlyCashFlow ||
    Math.abs(state.billsMonthly) >= EXTREME_ASSUMPTION_LIMITS.monthlyCashFlow
  ) {
    warnings.push('One or more monthly cash-flow values are extremely large. Double-check for extra zeros or unit mistakes.');
  }

  for (const account of state.accounts) {
    const values = [account.startingBalance, account.annualRatePct, account.monthlyContribution, account.monthlyPayment];

    if (!values.every(finite)) {
      warnings.push(`Account "${account.name}" has invalid numeric values.`);
    }

    if (account.optimizerMinPaymentMonthly !== undefined && !finite(account.optimizerMinPaymentMonthly)) {
      warnings.push(`Account "${account.name}" has invalid optimizer minimum payment.`);
    }

    if (account.optimizerMinPaymentMonthly !== undefined && account.optimizerMinPaymentMonthly < 0) {
      warnings.push(`Account "${account.name}" optimizer minimum payment must be >= 0.`);
    }

    if (account.compoundingFrequency !== 'monthly' && account.compoundingFrequency !== 'daily') {
      warnings.push(`Account "${account.name}" has invalid compounding frequency.`);
    }

    if (account.amortized !== undefined && typeof account.amortized !== 'boolean') {
      warnings.push(`Account "${account.name}" has invalid amortized setting.`);
    }

    if (account.type !== 'debt' && account.amortized) {
      warnings.push(`Only debt accounts can use amortization. Account "${account.name}" is not debt.`);
    }

    if (account.type === 'debt' && account.amortized) {
      if (typeof account.amortizedStartDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(account.amortizedStartDate)) {
        warnings.push(`Debt account "${account.name}" needs a valid amortization start date (YYYY-MM-DD).`);
      }

      if (!finite(account.originationAmount ?? NaN) || (account.originationAmount ?? 0) <= 0) {
        warnings.push(`Debt account "${account.name}" needs a valid origination amount for amortization.`);
      }

      if (!finite(account.amortizationTermYears ?? NaN) || (account.amortizationTermYears ?? 0) <= 0) {
        warnings.push(`Debt account "${account.name}" needs a valid amortization term (years).`);
      }
    }

    if (account.escrowMonthly !== undefined && !finite(account.escrowMonthly)) {
      warnings.push(`Account "${account.name}" has invalid escrow monthly amount.`);
    }

    if (account.escrowMonthly !== undefined && account.escrowMonthly < 0) {
      warnings.push(`Account "${account.name}" escrow monthly amount must be >= 0.`);
    }

    if (typeof account.snowballEnabled !== 'boolean') {
      warnings.push(`Account "${account.name}" has invalid snowball setting.`);
    }

    if (Math.abs(account.annualRatePct) >= EXTREME_ASSUMPTION_LIMITS.absRatePct) {
      warnings.push(`Account "${account.name}" has an extreme annual rate (${account.annualRatePct}%). Verify this assumption.`);
    }

    if (Math.abs(account.startingBalance) >= EXTREME_ASSUMPTION_LIMITS.accountBalance) {
      warnings.push(
        `Account "${account.name}" has a very large balance (${account.startingBalance}). Verify account scale and currency units.`,
      );
    }
  }

  for (const event of state.events) {
    if (event.endMonthIndex !== undefined && event.endMonthIndex < event.startMonthIndex) {
      warnings.push(`Event "${event.name}" has an invalid timing window: end occurs before start.`);
    }

    if (event.frequency === 'yearly' && event.monthOfYear !== undefined && (event.monthOfYear < 1 || event.monthOfYear > 12)) {
      warnings.push(`Event "${event.name}" monthOfYear should be in 1-12.`);
    }

    if (event.frequency === 'one_time' && event.oneTimeMonthIndex !== undefined && event.oneTimeMonthIndex < 0) {
      warnings.push(`Event "${event.name}" one-time offset must be 0 or greater.`);
    }

    if (Math.abs(event.amount) >= EXTREME_ASSUMPTION_LIMITS.eventAmount) {
      warnings.push(`Event "${event.name}" amount is extremely large. Confirm value and frequency are intentional.`);
    }
  }

  return warnings;
};
