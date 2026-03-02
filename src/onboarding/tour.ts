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
  ensureMortgageFields?: boolean;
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
      target: { dataTourId: 'tour-account-row-0-min-amount' },
      section: 'accounts',
      required: true,
      beforeEnter: { section: 'accounts' },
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
        description: 'Enable mortgage mode to use amortization schedule settings.',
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
      step({
        id: 'account-menu-start-date',
        title: 'Mortgage Start Date',
        description: 'Sets when amortization starts for mortgage calculations.',
        target: { dataTourId: 'tour-account-menu-0-start-date' },
        section: 'accounts',
        required: false,
        beforeEnter: { section: 'accounts', openAccountMenu: true, ensureMortgageFields: true },
      }),
      step({
        id: 'account-menu-origination',
        title: 'Origination Amount',
        description: 'Original loan amount used to calculate the amortization schedule.',
        target: { dataTourId: 'tour-account-menu-0-origination' },
        section: 'accounts',
        required: false,
        beforeEnter: { section: 'accounts', openAccountMenu: true, ensureMortgageFields: true },
      }),
      step({
        id: 'account-menu-term-years',
        title: 'Term Years',
        description: 'Mortgage length in years used by amortization math.',
        target: { dataTourId: 'tour-account-menu-0-term-years' },
        section: 'accounts',
        required: false,
        beforeEnter: { section: 'accounts', openAccountMenu: true, ensureMortgageFields: true },
      }),
      step({
        id: 'account-menu-escrow',
        title: 'Escrow Monthly',
        description: 'Escrow cash outflow is tracked separately from principal and interest.',
        target: { dataTourId: 'tour-account-menu-0-escrow' },
        section: 'accounts',
        required: false,
        beforeEnter: { section: 'accounts', openAccountMenu: true, ensureMortgageFields: true },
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
      description: 'Frequency controls which timing fields are used.',
      target: { dataTourId: 'tour-event-row-0-frequency' },
      section: 'events',
      required: true,
      beforeEnter: { section: 'events', ensureFirstEvent: true },
    }),
    step({
      id: 'events-start-after',
      title: 'Start After',
      description: 'For recurring events, this sets how many months from now the event starts.',
      target: { dataTourId: 'tour-event-row-0-start-after' },
      section: 'events',
      required: false,
      beforeEnter: { section: 'events', ensureFirstEvent: true, eventFrequency: 'monthly' },
    }),
    step({
      id: 'events-duration',
      title: 'Duration',
      description: 'Controls how long a recurring event remains active.',
      target: { dataTourId: 'tour-event-row-0-duration' },
      section: 'events',
      required: false,
      beforeEnter: { section: 'events', ensureFirstEvent: true, eventFrequency: 'monthly' },
    }),
    step({
      id: 'events-month-of-year',
      title: 'Month Of Year',
      description: 'For yearly events, choose the month in which the event occurs.',
      target: { dataTourId: 'tour-event-row-0-month-of-year' },
      section: 'events',
      required: false,
      beforeEnter: { section: 'events', ensureFirstEvent: true, eventFrequency: 'yearly' },
    }),
    step({
      id: 'events-occurs-after',
      title: 'Occurs After',
      description: 'For one-time events, choose the month offset from the projection start.',
      target: { dataTourId: 'tour-event-row-0-occurs-after' },
      section: 'events',
      required: false,
      beforeEnter: { section: 'events', ensureFirstEvent: true, eventFrequency: 'one_time' },
    }),
    step({
      id: 'balances-selection',
      title: 'Balance Card Selection',
      description: 'Click a balance card to switch which account is shown in the table and metrics.',
      target: { dataTourId: 'tour-balance-card-0' },
      section: 'balances',
      required: true,
    }),
  );

  return steps;
};
