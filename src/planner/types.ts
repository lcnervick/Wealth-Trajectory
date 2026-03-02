export type ConsumablesMode = 'amount' | 'percent_income';
export type BucketMode = 'amount' | 'percent_income';
export type AccountType = 'debt' | 'asset' | 'bucket';
export type CompoundingFrequency = 'monthly' | 'daily';
export type EventKind = 'credit' | 'debit';
export type EventFrequency = 'monthly' | 'yearly' | 'one_time';
export type OptimizerObjectiveMode = 'time_weighted_net_worth';
export type OptimizerResidualPolicy = 'disallow_negative';
export type OptimizerBucketTargetMode = 'fixed';

export interface OptimizerSettings {
  amountStep: number;
  runtimeBudgetMs: number;
  objectiveMode: OptimizerObjectiveMode;
  residualPolicy: OptimizerResidualPolicy;
  bucketTargetMode: OptimizerBucketTargetMode;
}

export interface Account {
  id: string;
  name: string;
  type: AccountType;
  startingBalance: number;
  annualRatePct: number;
  compoundingFrequency: CompoundingFrequency;
  monthlyContribution: number;
  monthlyPayment: number;
  optimizerMinPaymentMonthly?: number;
  amortized?: boolean;
  amortizedStartDate?: string;
  escrowMonthly?: number;
  originationAmount?: number;
  amortizationTermYears?: number;
  snowballEnabled: boolean;
  enabled: boolean;
}

export interface ScheduledEvent {
  id: string;
  name: string;
  targetAccountId: string;
  kind: EventKind;
  amount: number;
  frequency: EventFrequency;
  monthOfYear?: number;
  oneTimeMonthIndex?: number;
  startMonthIndex: number;
  endMonthIndex?: number;
}

export interface PlannerState {
  projectionYears: number;
  annualInflationRatePct: number;
  incomeMonthly: number;
  incomeAnnualGrowthPct: number;
  consumablesMode: ConsumablesMode;
  consumablesValue: number;
  billsMonthly: number;
  tithingPct: number;
  bucketMode: BucketMode;
  bucketValue: number;
  optimizerSettings?: OptimizerSettings;
  accounts: Account[];
  events: ScheduledEvent[];
}

export interface ProjectionRow {
  monthIndex: number;
  dateLabel: string;
  accountId: string;
  startBalance: number;
  interestDelta: number;
  contributionOrPayment: number;
  eventDelta: number;
  endBalance: number;
  endBalanceReal: number;
  paymentApplied?: number;
  interestPaid?: number;
  principalPaid?: number;
  extraPrincipalPaid?: number;
}

export interface CashFlowSnapshot {
  monthIndex: number;
  dateLabel: string;
  income: number;
  consumables: number;
  bills: number;
  tithing: number;
  debtPayments: number;
  fixedContributions: number;
  residualBeforeDynamic: number;
  residualAllocated: number;
  residualAfterDynamic: number;
}

export interface SnowballDebugSnapshot {
  monthIndex: number;
  dateLabel: string;
  desiredPool: number;
  allocatedPool: number;
  remainingPool: number;
  mortgageReserved: number;
  mortgageExtra: number;
  targetsByAccountId: Record<string, number>;
  allocationsByAccountId: Record<string, number>;
}

export interface AccountEndBalance {
  accountId: string;
  accountName: string;
  accountType: AccountType;
  endBalance: number;
  endBalanceReal: number;
}

export interface ProjectionResult {
  rowsByAccount: Record<string, ProjectionRow[]>;
  cashFlow: CashFlowSnapshot[];
  snowballDebug: SnowballDebugSnapshot[];
  warnings: string[];
  horizonMonths: number;
  accounts: Account[];
}
