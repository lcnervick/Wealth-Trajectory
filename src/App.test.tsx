import { fireEvent, render, screen } from '@testing-library/react';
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

  it('switches selected account when a balance card is clicked', async () => {
    const state = baseState();
    state.accounts = [
      {
        id: 'alpha',
        name: 'Alpha',
        type: 'asset',
        startingBalance: 100,
        annualRatePct: 0,
        monthlyContribution: 0,
        monthlyPayment: 0,
        enabled: true,
      },
      {
        id: 'beta',
        name: 'Beta',
        type: 'asset',
        startingBalance: 200,
        annualRatePct: 0,
        monthlyContribution: 0,
        monthlyPayment: 0,
        enabled: true,
      },
    ];
    seedState(state);

    const user = userEvent.setup();
    render(<App />);

    expect(screen.getByRole('heading', { name: /Alpha Monthly Metrics/i })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Balance Beta' }));

    expect(screen.getByRole('heading', { name: /Beta Monthly Metrics/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Balance Beta' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('adds an account and updates balances when inputs change', async () => {
    const state = baseState();
    seedState(state);

    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: /Add Account/i }));

    const nameInputs = screen.getAllByLabelText(/Account Name /i);
    const balanceInputs = screen.getAllByLabelText(/Starting Balance /i);
    const newNameInput = nameInputs[nameInputs.length - 1];
    const newBalanceInput = balanceInputs[balanceInputs.length - 1];

    await user.clear(newNameInput);
    await user.type(newNameInput, 'Bridge Fund');
    await user.clear(newBalanceInput);
    await user.type(newBalanceInput, '500');

    expect(screen.getByRole('button', { name: 'Balance Bridge Fund' })).toHaveTextContent('$500.00');
  });

  it('creates, edits, and deletes scheduled events with live projection updates', async () => {
    const state = baseState();
    state.accounts = [
      {
        id: 'growth',
        name: 'Growth',
        type: 'asset',
        startingBalance: 0,
        annualRatePct: 0,
        monthlyContribution: 0,
        monthlyPayment: 0,
        enabled: true,
      },
    ];
    seedState(state);

    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: /Add Event/i }));

    const amountInput = screen.getAllByLabelText(/Amount /i)[0];
    await user.clear(amountInput);
    await user.type(amountInput, '100');

    expect(screen.getByRole('button', { name: 'Balance Growth' })).toHaveTextContent('$1,200.00');

    const deleteButtons = screen.getAllByRole('button', { name: /^Delete$/i });
    await user.click(deleteButtons[deleteButtons.length - 1]);

    expect(screen.getByRole('button', { name: 'Balance Growth' })).toHaveTextContent('$0.00');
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
});
