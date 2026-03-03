import type { Account, ScheduledEvent } from '../planner/types';

export type TourSection = 'cashFlow' | 'accounts' | 'events' | 'balances';

export interface TourTarget {
  dataTourId?: string;
  ariaLabel?: string;
}

export interface TourBeforeEnter {
  section?: Exclude<TourSection, 'balances'>;
  openAccountMenu?: boolean;
  ensureFirstEvent?: boolean;
  eventFrequency?: ScheduledEvent['frequency'];
}

export interface TourStep {
  id: string;
  title: string;
  description: string;
  target: TourTarget;
  section: TourSection;
  required: boolean;
  beforeEnter?: TourBeforeEnter;
}

export interface TourBuildContext {
  firstAccount?: Account;
}

const step = (input: TourStep): TourStep => input;

export const buildTourSteps = (context: TourBuildContext): TourStep[] => {
  const firstAccount = context.firstAccount;
  const firstAccountIsDebt = Boolean(firstAccount?.type === 'debt');

  const steps: TourStep[] = [
    step({
      id: 'cashflow-income',
      title: 'Monthly Income',
      description: 'Enter your after-tax monthly income. This is the starting point for all allocations.',
      target: { dataTourId: 'tour-cashflow-monthly-income', ariaLabel: 'Monthly Income' },
      section: 'cashFlow',
      required: true,
      beforeEnter: { section: 'cashFlow' },
    }),
    step({
      id: 'cashflow-income-growth',
      title: 'Annual Income Growth',
      description: 'Set expected yearly income growth. The engine applies this monthly over time.',
      target: { dataTourId: 'tour-cashflow-income-growth', ariaLabel: 'Annual Income Growth %' },
      section: 'cashFlow',
      required: true,
      beforeEnter: { section: 'cashFlow' },
    }),
    step({
      id: 'cashflow-bills',
      title: 'Monthly Bills',
      description: 'Add recurring fixed bills that are paid before account allocations.',
      target: { dataTourId: 'tour-cashflow-monthly-bills', ariaLabel: 'Monthly Bills' },
      section: 'cashFlow',
      required: true,
      beforeEnter: { section: 'cashFlow' },
    }),
    step({
      id: 'cashflow-tithing',
      title: 'Tithing Percent',
      description: 'Set the income percentage taken out before debt and asset funding.',
      target: { dataTourId: 'tour-cashflow-tithing', ariaLabel: 'Tithing %' },
      section: 'cashFlow',
      required: true,
      beforeEnter: { section: 'cashFlow' },
    }),
    step({
      id: 'cashflow-consumables-value',
      title: 'Consumables Value',
      description: 'Set flexible lifestyle spending as dollars or percent of income.',
      target: { dataTourId: 'tour-cashflow-consumables-value', ariaLabel: 'Consumables' },
      section: 'cashFlow',
      required: true,
      beforeEnter: { section: 'cashFlow' },
    }),
    step({
      id: 'cashflow-consumables-mode',
      title: 'Consumables Dollar/Percent Toggle',
      description: 'Use these buttons to switch between dollar and percent mode for consumables.',
      target: { dataTourId: 'tour-cashflow-consumables-mode' },
      section: 'cashFlow',
      required: true,
      beforeEnter: { section: 'cashFlow' },
    }),
    step({
      id: 'accounts-name',
      title: 'Account Name',
      description: 'This is the display name used in cards, events, and table views.',
      target: { dataTourId: 'tour-account-row-0-name' },
      section: 'accounts',
      required: true,
      beforeEnter: { section: 'accounts' },
    }),
    step({
      id: 'accounts-balance',
      title: 'Current Balance',
      description: 'Enter the current account balance at the start of the projection.',
      target: { dataTourId: 'tour-account-row-0-balance' },
      section: 'accounts',
      required: true,
      beforeEnter: { section: 'accounts' },
    }),
    step({
      id: 'accounts-rate',
      title: 'Annual Rate',
      description: 'Set the annual interest or return rate used for this account.',
      target: { dataTourId: 'tour-account-row-0-rate' },
      section: 'accounts',
      required: true,
      beforeEnter: { section: 'accounts' },
    }),
    step({
      id: 'accounts-monthly-amount',
      title: 'Monthly Amount',
      description: 'For debts this is payment; for assets and buckets this is contribution.',
      target: { dataTourId: 'tour-account-row-0-monthly-amount' },
      section: 'accounts',
      required: true,
      beforeEnter: { section: 'accounts' },
    }),
    step({
      id: 'accounts-min-amount',
      title: 'Min Amount',
      description: 'This is the optimizer floor for this account when exploring candidates.',
      target: { dataTourId: 'tour-account-menu-0-min-amount' },
      section: 'accounts',
      required: true,
      beforeEnter: { section: 'accounts', openAccountMenu: true },
    }),
    step({
      id: 'accounts-actions',
      title: 'Account Actions Menu',
      description: 'Open the menu to change type, compounding, enabled status, and debt settings.',
      target: { dataTourId: 'tour-account-row-0-actions' },
      section: 'accounts',
      required: true,
      beforeEnter: { section: 'accounts' },
    }),
    step({
      id: 'account-menu-type',
      title: 'Account Type',
      description: 'Debt, asset, and bucket accounts use different calculation behavior.',
      target: { dataTourId: 'tour-account-menu-0-type' },
      section: 'accounts',
      required: true,
      beforeEnter: { section: 'accounts', openAccountMenu: true },
    }),
    step({
      id: 'account-menu-compounding',
      title: 'Compounding Frequency',
      description: 'Choose monthly or daily compounding for this account.',
      target: { dataTourId: 'tour-account-menu-0-compounding' },
      section: 'accounts',
      required: true,
      beforeEnter: { section: 'accounts', openAccountMenu: true },
    }),
    step({
      id: 'account-menu-enabled',
      title: 'Enabled Toggle',
      description: 'Enabled accounts are included in projections and totals.',
      target: { dataTourId: 'tour-account-menu-0-enabled' },
      section: 'accounts',
      required: true,
      beforeEnter: { section: 'accounts', openAccountMenu: true },
    }),
  ];

  if (firstAccountIsDebt) {
    steps.push(
      step({
        id: 'account-menu-mortgage',
        title: 'Mortgage Toggle',
        description:
          'Enable mortgage mode when this account is a mortgage. Required mortgage settings are start date, origination amount, term years, and escrow monthly.',
        target: { dataTourId: 'tour-account-menu-0-mortgage' },
        section: 'accounts',
        required: true,
        beforeEnter: { section: 'accounts', openAccountMenu: true },
      }),
      step({
        id: 'account-menu-snowball',
        title: 'Snowball Toggle',
        description: 'Debt accounts with snowball enabled can draw from the leftover debt pool.',
        target: { dataTourId: 'tour-account-menu-0-snowball' },
        section: 'accounts',
        required: true,
        beforeEnter: { section: 'accounts', openAccountMenu: true },
      }),
    );
  }

  steps.push(
    step({
      id: 'events-name',
      title: 'Scheduled Event Name',
      description: 'Name your event so you can identify reimbursements and one-time changes.',
      target: { dataTourId: 'tour-event-row-0-name' },
      section: 'events',
      required: true,
      beforeEnter: { section: 'events', ensureFirstEvent: true },
    }),
    step({
      id: 'events-target',
      title: 'Scheduled Event Target',
      description: 'Choose which account receives this event amount.',
      target: { dataTourId: 'tour-event-row-0-target' },
      section: 'events',
      required: true,
      beforeEnter: { section: 'events', ensureFirstEvent: true },
    }),
    step({
      id: 'events-kind',
      title: 'Scheduled Event Kind',
      description: 'Credit or debit determines direction for debt and asset balances.',
      target: { dataTourId: 'tour-event-row-0-kind' },
      section: 'events',
      required: true,
      beforeEnter: { section: 'events', ensureFirstEvent: true },
    }),
    step({
      id: 'events-amount',
      title: 'Scheduled Event Amount',
      description: 'Set the dollar amount to apply each time this event runs.',
      target: { dataTourId: 'tour-event-row-0-amount' },
      section: 'events',
      required: true,
      beforeEnter: { section: 'events', ensureFirstEvent: true },
    }),
    step({
      id: 'events-frequency',
      title: 'Scheduled Event Frequency',
      description:
        'Frequency can be switched between Monthly, Yearly, or One Time depending on how often you want the event to apply.',
      target: { dataTourId: 'tour-event-row-0-frequency' },
      section: 'events',
      required: true,
      beforeEnter: { section: 'events', ensureFirstEvent: true },
    }),
    step({
      id: 'balances-years',
      title: 'Projection Years',
      description:
        'This sets how far out the model runs. It also changes optimizer scoring and end balances because all outcomes use this horizon.',
      target: { dataTourId: 'tour-balances-years-input', ariaLabel: 'Projection Years' },
      section: 'balances',
      required: true,
    }),
    step({
      id: 'balances-selection',
      title: 'Balance Card Selection',
      description: 'Click a balance card to switch which account is shown in the table and metrics.',
      target: { dataTourId: 'tour-balance-card-0' },
      section: 'balances',
      required: true,
    }),
    step({
      id: 'accounts-optimize',
      title: 'Optimize Button',
      description:
        'Optimize runs candidate scenarios to rebalance monthly amounts and show stronger debt/asset tradeoffs before you apply.',
      target: { dataTourId: 'tour-accounts-optimize-button' },
      section: 'accounts',
      required: true,
      beforeEnter: { section: 'accounts' },
    }),
  );

  return steps;
};
