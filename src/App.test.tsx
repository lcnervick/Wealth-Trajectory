import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from './App';
import { getStorageKey } from './planner/storage';
import type { PlannerState } from './planner/types';

const seedState = (state: PlannerState): void => {
  localStorage.setItem(
    getStorageKey(),
    JSON.stringify({
      schemaVersion: 1,
      savedAt: '2026-01-01T00:00:00.000Z',
      state,
    }),
  );
};

const baseState = (): PlannerState => ({
  projectionYears: 1,
  annualInflationRatePct: 0,
  incomeMonthly: 0,
  incomeAnnualGrowthPct: 0,
  consumablesMode: 'amount',
  consumablesValue: 0,
  billsMonthly: 0,
  tithingPct: 0,
  bucketMode: 'amount',
  bucketValue: 0,
  accounts: [],
  events: [],
});

describe('App', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('shows projection years control in end balances header and removes global assumptions section', () => {
    const state = baseState();
    state.accounts = [
      {
        id: 'alpha',
        name: 'Alpha',
        type: 'asset',
        startingBalance: 100,
        annualRatePct: 0,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 0,
        snowballEnabled: false,
        enabled: true,
      },
    ];
    seedState(state);

    render(<App />);

    expect(screen.getByRole('heading', { name: /End Balances \(1y\)/i })).toBeInTheDocument();
    expect(screen.getByLabelText('Projection Years')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /Global Assumptions/i })).not.toBeInTheDocument();
  });

  it('converts consumables and growth bucket values when mode toggles between $ and %', async () => {
    const state = baseState();
    state.incomeMonthly = 10000;
    state.consumablesValue = 2000;
    state.bucketValue = 500;
    state.accounts = [
      {
        id: 'alpha',
        name: 'Alpha',
        type: 'asset',
        startingBalance: 0,
        annualRatePct: 0,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 0,
        snowballEnabled: false,
        enabled: true,
      },
    ];
    seedState(state);

    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: 'Consumables Percent' }));
    expect(screen.getByLabelText('Consumables')).toHaveValue(20);

    await user.click(screen.getByRole('button', { name: 'Consumables Dollars' }));
    expect(screen.getByLabelText('Consumables')).toHaveValue(2000);

    await user.click(screen.getByRole('button', { name: 'Growth Bucket Percent' }));
    expect(screen.getByLabelText('Growth Bucket')).toHaveValue(5);

    await user.click(screen.getByRole('button', { name: 'Growth Bucket Dollars' }));
    expect(screen.getByLabelText('Growth Bucket')).toHaveValue(500);
  });

  it('uses a unified monthly amount field and supports kebab actions', async () => {
    const state = baseState();
    state.accounts = [
      {
        id: 'alpha',
        name: 'Alpha',
        type: 'debt',
        startingBalance: 0,
        annualRatePct: 0,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 100,
        snowballEnabled: false,
        enabled: true,
      },
    ];
    seedState(state);

    const user = userEvent.setup();
    render(<App />);

    expect(screen.getByLabelText('Monthly Amount alpha')).toBeInTheDocument();
    expect(screen.queryByLabelText('Compounding alpha')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Monthly Payment alpha')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Monthly Contribution alpha')).not.toBeInTheDocument();

    const actionsButton = screen.getByRole('button', { name: 'Account Actions alpha' });
    fireEvent.click(actionsButton);

    expect(screen.getByLabelText('Compounding alpha')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Account Type alpha'), 'asset');

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Balance Alpha' })).toHaveTextContent('$1,200.00');
    });

    await user.click(screen.getByRole('button', { name: 'Delete' }));
    expect(screen.queryByRole('button', { name: 'Balance Alpha' })).not.toBeInTheDocument();
  });

  it('reorders accounts via drag-and-drop', () => {
    const state = baseState();
    state.accounts = [
      {
        id: 'alpha',
        name: 'Alpha',
        type: 'asset',
        startingBalance: 100,
        annualRatePct: 0,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 0,
        snowballEnabled: false,
        enabled: true,
      },
      {
        id: 'beta',
        name: 'Beta',
        type: 'asset',
        startingBalance: 200,
        annualRatePct: 0,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 0,
        snowballEnabled: false,
        enabled: true,
      },
    ];
    seedState(state);

    render(<App />);

    const source = screen.getByRole('button', { name: 'Drag Alpha' });
    const target = screen.getByTestId('account-row-beta');

    const dataTransfer = {
      data: '',
      setData: (_type: string, value: string) => {
        dataTransfer.data = value;
      },
      getData: () => dataTransfer.data,
      effectAllowed: 'move',
    };

    fireEvent.dragStart(source, { dataTransfer });
    fireEvent.dragOver(target, { dataTransfer });
    fireEvent.drop(target, { dataTransfer });
    fireEvent.dragEnd(source, { dataTransfer });

    const balanceButtons = screen.getAllByRole('button', { name: /^Balance /i });
    expect(balanceButtons[0]).toHaveAttribute('aria-label', 'Balance Beta');
    expect(balanceButtons[1]).toHaveAttribute('aria-label', 'Balance Alpha');
  });

  it('shows import validation error for invalid JSON file', async () => {
    const state = baseState();
    seedState(state);

    render(<App />);

    const input = document.querySelector('input[type="file"]') as HTMLInputElement | null;
    expect(input).not.toBeNull();

    const file = new File(['{"invalid": true}'], 'bad.json', { type: 'application/json' });
    fireEvent.change(input as HTMLInputElement, { target: { files: [file] } });

    expect(await screen.findByText(/Import failed/i)).toBeInTheDocument();
  });

  it('switches account metrics table between monthly, quarterly, and annual views', async () => {
    const state = baseState();
    state.projectionYears = 1;
    state.accounts = [
      {
        id: 'alpha',
        name: 'Alpha',
        type: 'asset',
        startingBalance: 0,
        annualRatePct: 0,
        compoundingFrequency: 'monthly',
        monthlyContribution: 100,
        monthlyPayment: 0,
        snowballEnabled: false,
        enabled: true,
      },
    ];
    seedState(state);

    const user = userEvent.setup();
    render(<App />);

    expect(screen.getByRole('columnheader', { name: 'Month' })).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Account Metrics View'), 'quarterly');
    expect(screen.getByRole('columnheader', { name: 'Quarter' })).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Account Metrics View'), 'annual');
    expect(screen.getByRole('columnheader', { name: 'Year' })).toBeInTheDocument();
  });

  it('uses duration-based event inputs instead of raw month-index end fields', async () => {
    const state = baseState();
    state.accounts = [
      {
        id: 'student-loan',
        name: 'Student Loan',
        type: 'debt',
        startingBalance: 1000,
        annualRatePct: 0,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 0,
        snowballEnabled: false,
        enabled: true,
      },
    ];
    state.events = [
      {
        id: 'evt-1',
        name: 'Reimbursement',
        targetAccountId: 'student-loan',
        kind: 'credit',
        amount: 40000,
        frequency: 'yearly',
        monthOfYear: 11,
        startMonthIndex: 0,
        endMonthIndex: 47,
      },
    ];
    seedState(state);

    const user = userEvent.setup();
    render(<App />);

    expect(screen.getByLabelText('Start After evt-1')).toBeInTheDocument();
    expect(screen.getByLabelText('Duration evt-1')).toHaveValue(4);
    expect(screen.queryByLabelText('End Month evt-1')).not.toBeInTheDocument();
    expect(screen.queryByText(/Start Month Index/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/End Month Index/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/One Time Month Index/i)).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Frequency evt-1'), 'one_time');
    expect(screen.getByLabelText('Occurs After evt-1')).toBeInTheDocument();
    expect(screen.queryByLabelText('Start After evt-1')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Duration evt-1')).not.toBeInTheDocument();
  });
});
