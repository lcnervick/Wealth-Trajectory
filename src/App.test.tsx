import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from './App';
import { getStorageKey } from './planner/storage';
import type { PlannerState } from './planner/types';
import { ONBOARDING_STORAGE_KEY, TERMS_VERSION } from './onboarding/storage';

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

const seedOnboarding = (payload: Partial<{ termsAcceptedAt: string; tourStatus: 'not_started' | 'skipped' | 'completed'; tourStartedAt: string }>): void => {
  localStorage.setItem(
    ONBOARDING_STORAGE_KEY,
    JSON.stringify({
      termsVersion: TERMS_VERSION,
      termsAcceptedAt: payload.termsAcceptedAt,
      tourStatus: payload.tourStatus ?? 'not_started',
      tourStartedAt: payload.tourStartedAt,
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
  optimizerSettings: {
    amountStep: 25,
    runtimeBudgetMs: 400,
    objectiveMode: 'time_weighted_net_worth',
    residualPolicy: 'disallow_negative',
    bucketTargetMode: 'fixed',
  },
  accounts: [],
  events: [],
});

describe('App', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('shows first-run intro before terms on first load with no prior planner state', () => {
    render(<App />);
    expect(screen.getByText('What This Tool Does')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeInTheDocument();
    expect(screen.queryByText('Before You Use This Planner')).not.toBeInTheDocument();
  });

  it('accepting terms starts the guided setup tour for new users', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Before You Use This Planner')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'I Understand and Continue' }));
    expect(await screen.findByText('Guided Setup')).toBeInTheDocument();
    expect(screen.getByText(/Step 1 of/i)).toBeInTheDocument();
  });

  it('does not force onboarding for existing users with saved planner state', () => {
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

    expect(screen.queryByText('Before You Use This Planner')).not.toBeInTheDocument();
    expect(screen.queryByText('Guided Setup')).not.toBeInTheDocument();
  });

  it('starts tour from the Take Tour button in the header', async () => {
    const state = baseState();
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
    seedOnboarding({
      termsAcceptedAt: new Date('2026-03-02T00:00:00.000Z').toISOString(),
      tourStatus: 'completed',
    });

    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: 'Take Tour' }));
    expect(await screen.findByText('Guided Setup')).toBeInTheDocument();
  });

  it('auto-opens account menu and events section during relevant tour steps', async () => {
    const state = baseState();
    state.accounts = [
      {
        id: 'debt-1',
        name: 'Debt One',
        type: 'debt',
        startingBalance: 15000,
        annualRatePct: 6,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 500,
        optimizerMinPaymentMonthly: 100,
        amortized: false,
        amortizedStartDate: undefined,
        escrowMonthly: 0,
        originationAmount: 15000,
        amortizationTermYears: 30,
        snowballEnabled: false,
        enabled: true,
      },
    ];
    seedState(state);
    seedOnboarding({
      termsAcceptedAt: new Date('2026-03-02T00:00:00.000Z').toISOString(),
      tourStatus: 'completed',
    });

    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Take Tour' }));

    for (let i = 0; i < 20; i += 1) {
      if (screen.queryByLabelText('Account Type debt-1')) {
        break;
      }
      fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    }
    expect(screen.getByLabelText('Account Type debt-1')).toBeInTheDocument();

    for (let i = 0; i < 25; i += 1) {
      if (screen.queryByLabelText(/Event Name/i)) {
        break;
      }
      fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    }
    expect(await screen.findByLabelText(/Event Name/i)).toBeInTheDocument();
  }, 15000);

  it('does not include mortgage settings field steps in the tour', async () => {
    const state = baseState();
    state.accounts = [
      {
        id: 'debt-1',
        name: 'Debt One',
        type: 'debt',
        startingBalance: 15000,
        annualRatePct: 6,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 500,
        optimizerMinPaymentMonthly: 100,
        amortized: false,
        amortizedStartDate: undefined,
        escrowMonthly: 0,
        originationAmount: 15000,
        amortizationTermYears: 30,
        snowballEnabled: false,
        enabled: true,
      },
    ];
    seedState(state);
    seedOnboarding({
      termsAcceptedAt: new Date('2026-03-02T00:00:00.000Z').toISOString(),
      tourStatus: 'completed',
    });

    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Take Tour' }));

    for (let i = 0; i < 40; i += 1) {
      if (screen.queryByText('Optimize Button')) {
        break;
      }
      fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    }

    expect(screen.queryByLabelText('Amortization Start Date debt-1')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Origination Amount debt-1')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Term Years debt-1')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Escrow Monthly debt-1')).not.toBeInTheDocument();
  }, 15000);

  it('removes tour-added helper event when tour ends', async () => {
    const state = baseState();
    state.accounts = [
      {
        id: 'debt-1',
        name: 'Debt One',
        type: 'debt',
        startingBalance: 15000,
        annualRatePct: 6,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 500,
        optimizerMinPaymentMonthly: 100,
        amortized: false,
        amortizedStartDate: undefined,
        escrowMonthly: 0,
        originationAmount: 15000,
        amortizationTermYears: 30,
        snowballEnabled: false,
        enabled: true,
      },
    ];
    seedState(state);
    seedOnboarding({
      termsAcceptedAt: new Date('2026-03-02T00:00:00.000Z').toISOString(),
      tourStatus: 'completed',
    });

    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Take Tour' }));

    for (let i = 0; i < 25; i += 1) {
      if (screen.queryByLabelText(/Event Name/i)) {
        break;
      }
      fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    }

    expect(await screen.findByLabelText(/Event Name/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Skip Tour' }));
    expect(screen.queryByLabelText(/Event Name/i)).not.toBeInTheDocument();
    expect(screen.getByText('No events configured.')).toBeInTheDocument();
  }, 15000);

  it('supports next/back and skip controls in the tour panel', async () => {
    const state = baseState();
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
    seedOnboarding({
      termsAcceptedAt: new Date('2026-03-02T00:00:00.000Z').toISOString(),
      tourStatus: 'not_started',
    });

    const user = userEvent.setup();
    render(<App />);

    expect(await screen.findByText('Guided Setup')).toBeInTheDocument();
    expect(screen.getByText(/Step \d+ of \d+/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText(/Step \d+ of \d+/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByText(/Step \d+ of \d+/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Skip Tour' }));
    expect(screen.queryByText('Guided Setup')).not.toBeInTheDocument();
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

  it('converts consumables values when mode toggles between $ and %', async () => {
    const state = baseState();
    state.incomeMonthly = 10000;
    state.consumablesValue = 2000;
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
  });

  it('shows and updates mortgage, asset, and snowball allocation cards', async () => {
    const state = baseState();
    state.incomeMonthly = 10000;
    state.tithingPct = 10;
    state.billsMonthly = 2000;
    state.consumablesMode = 'amount';
    state.consumablesValue = 2000;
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

    render(<App />);

    expect(screen.getByTestId('month1-mortgage-amount')).toHaveTextContent('$0.00');
    expect(screen.getByTestId('month1-asset-contributions')).toHaveTextContent('$0.00');
    expect(screen.getByTestId('month1-left-for-snowball')).toHaveTextContent('$5,000.00');

    fireEvent.change(screen.getByLabelText('Consumables'), { target: { value: '3000' } });
    expect(screen.getByTestId('month1-left-for-snowball')).toHaveTextContent('$4,000.00');
  });

  it('removes auto-calc buttons from cash-flow value controls', () => {
    const state = baseState();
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

    render(<App />);
    expect(screen.queryByRole('button', { name: /Auto-Calc/i })).not.toBeInTheDocument();
  });

  it('rounds mode-switch conversions to hundredth percent and floored dollars', async () => {
    const state = baseState();
    state.incomeMonthly = 9999;
    state.consumablesMode = 'amount';
    state.consumablesValue = 1234;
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
    expect(screen.getByLabelText('Consumables')).toHaveValue(12.34);

    await user.click(screen.getByRole('button', { name: 'Consumables Dollars' }));
    expect(screen.getByLabelText('Consumables')).toHaveValue(1233);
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
    expect(screen.getByLabelText('Mortgage alpha')).toBeInTheDocument();
    expect(screen.queryByLabelText('Amortization Start Date alpha')).not.toBeInTheDocument();

    await user.click(screen.getByLabelText('Mortgage alpha'));
    expect(screen.getByLabelText('Amortization Start Date alpha')).toBeInTheDocument();
    expect(screen.getByLabelText('Origination Amount alpha')).toBeInTheDocument();
    expect(screen.getByLabelText('Term Years alpha')).toBeInTheDocument();
    expect(screen.getByLabelText('Escrow Monthly alpha')).toBeInTheDocument();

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

  it('shows payoff date metric for debt accounts', () => {
    const state = baseState();
    state.projectionYears = 1;
    state.incomeMonthly = 5000;
    state.accounts = [
      {
        id: 'debt-a',
        name: 'Debt A',
        type: 'debt',
        startingBalance: 300,
        annualRatePct: 0,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 300,
        snowballEnabled: false,
        enabled: true,
      },
    ];
    seedState(state);

    render(<App />);

    const payoffLabel = screen.getByText('Payoff Date');
    expect(payoffLabel).toBeInTheDocument();
    const payoffValue = payoffLabel.nextElementSibling;
    expect(payoffValue).not.toBeNull();
    expect((payoffValue as HTMLElement).textContent?.trim().length).toBeGreaterThan(0);
  });

  it('shows payoff date for debt even when payoff is beyond selected years', () => {
    const state = baseState();
    state.projectionYears = 1;
    state.accounts = [
      {
        id: 'debt-long',
        name: 'Debt Long',
        type: 'debt',
        startingBalance: 2400,
        annualRatePct: 0,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 100,
        snowballEnabled: false,
        enabled: true,
      },
    ];
    seedState(state);

    render(<App />);

    const payoffLabel = screen.getByText('Payoff Date');
    const payoffValue = payoffLabel.nextElementSibling as HTMLElement | null;
    expect(payoffValue).not.toBeNull();
    expect(payoffValue?.textContent).toMatch(/\d{4}-\d{2}/);
    expect(payoffValue?.textContent).not.toBe('Not Reached');
  });

  it('opens optimizer preview and defaults slider to best candidate', async () => {
    const state = baseState();
    state.projectionYears = 2;
    state.incomeMonthly = 12000;
    state.bucketMode = 'amount';
    state.bucketValue = 2500;
    state.accounts = [
      {
        id: 'debt-a',
        name: 'Debt A',
        type: 'debt',
        startingBalance: 40000,
        annualRatePct: 9,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 150,
        snowballEnabled: false,
        enabled: true,
      },
      {
        id: 'asset-a',
        name: 'Asset A',
        type: 'asset',
        startingBalance: 1000,
        annualRatePct: 6,
        compoundingFrequency: 'monthly',
        monthlyContribution: 75,
        monthlyPayment: 0,
        snowballEnabled: false,
        enabled: true,
      },
      {
        id: 'bucket-a',
        name: 'Bucket A',
        type: 'bucket',
        startingBalance: 200,
        annualRatePct: 3,
        compoundingFrequency: 'monthly',
        monthlyContribution: 40,
        monthlyPayment: 0,
        snowballEnabled: false,
        enabled: true,
      },
    ];
    seedState(state);

    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: /^⚡ Optimize/ }));
    await waitFor(() => {
      expect(screen.getByText('Optimizer Preview')).toBeInTheDocument();
    });
    expect(screen.getByText(/Slider is ordered by end net worth/i)).toBeInTheDocument();
    const slider = screen.getByLabelText('Optimization Level Slider') as HTMLInputElement;
    expect(slider).toHaveValue(slider.max);
  });

  it('updates optimizer preview metrics when slider priority changes', async () => {
    const state = baseState();
    state.projectionYears = 2;
    state.incomeMonthly = 12000;
    state.bucketMode = 'amount';
    state.bucketValue = 3000;
    state.accounts = [
      {
        id: 'debt-a',
        name: 'Debt A',
        type: 'debt',
        startingBalance: 60000,
        annualRatePct: 10,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 150,
        snowballEnabled: false,
        enabled: true,
      },
      {
        id: 'asset-a',
        name: 'Asset A',
        type: 'asset',
        startingBalance: 20000,
        annualRatePct: 7,
        compoundingFrequency: 'monthly',
        monthlyContribution: 75,
        monthlyPayment: 0,
        snowballEnabled: false,
        enabled: true,
      },
      {
        id: 'bucket-a',
        name: 'Bucket A',
        type: 'bucket',
        startingBalance: 1000,
        annualRatePct: 0,
        compoundingFrequency: 'monthly',
        monthlyContribution: 40,
        monthlyPayment: 0,
        snowballEnabled: false,
        enabled: true,
      },
    ];
    seedState(state);

    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: /^⚡ Optimize/ }));
    await waitFor(() => {
      expect(screen.getByText('Optimizer Preview')).toBeInTheDocument();
    });
    const initialPriorityText = screen.getByTestId('optimizer-selected-priority').textContent ?? '';
    const initialPriorityMatch = initialPriorityText.match(/Optimization Level:\s*(\d+)/);
    const initialPriority = initialPriorityMatch ? Number(initialPriorityMatch[1]) : 0;
    const slider = screen.getByLabelText('Optimization Level Slider') as HTMLInputElement;
    const sliderMax = Number(slider.max);
    const targetStep = initialPriority === 100 ? 0 : sliderMax;

    fireEvent.change(slider, { target: { value: String(targetStep) } });

    const expectedLevel = targetStep === 0 ? 0 : 100;
    expect(screen.getByTestId('optimizer-selected-priority')).toHaveTextContent(`Optimization Level: ${expectedLevel}`);
    expect(screen.getByTestId('real-net-worth-value')).toHaveTextContent(/\$-?[\d,]+(?:\.\d{2})?/);
    expect(screen.getByTestId('real-total-debt-value')).toHaveTextContent(/\$-?[\d,]+(?:\.\d{2})?/);
    expect(screen.getByTestId('real-total-assets-value')).toHaveTextContent(/\$-?[\d,]+(?:\.\d{2})?/);
  });

  it('applies optimizer candidate and undo restores pre-apply snapshot', async () => {
    const state = baseState();
    state.projectionYears = 2;
    state.incomeMonthly = 11000;
    state.bucketMode = 'amount';
    state.bucketValue = 2500;
    state.accounts = [
      {
        id: 'disabled-asset',
        name: 'Disabled Asset',
        type: 'asset',
        startingBalance: 500,
        annualRatePct: 4,
        compoundingFrequency: 'monthly',
        monthlyContribution: 33,
        monthlyPayment: 0,
        snowballEnabled: false,
        enabled: false,
      },
      {
        id: 'debt-a',
        name: 'Debt A',
        type: 'debt',
        startingBalance: 25000,
        annualRatePct: 8,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 111,
        optimizerMinPaymentMonthly: 500,
        snowballEnabled: false,
        enabled: true,
      },
      {
        id: 'asset-a',
        name: 'Asset A',
        type: 'asset',
        startingBalance: 1000,
        annualRatePct: 6,
        compoundingFrequency: 'monthly',
        monthlyContribution: 222,
        monthlyPayment: 0,
        snowballEnabled: false,
        enabled: true,
      },
    ];
    seedState(state);

    const user = userEvent.setup();
    render(<App />);

    const initialOrder = Array.from(document.querySelectorAll('[data-testid^="account-row-"]')).map((node) =>
      node.getAttribute('data-testid'),
    );

    await user.click(screen.getByRole('button', { name: /^⚡ Optimize/ }));
    await waitFor(() => {
      expect(screen.getByText('Optimizer Preview')).toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: 'Apply' }));

    expect(screen.getByRole('button', { name: /^⚡ Undo Last Optimize$/ })).toBeEnabled();
    expect(Number((screen.getByLabelText('Monthly Amount debt-a') as HTMLInputElement).value)).toBeGreaterThanOrEqual(500);
    expect(screen.getByLabelText('Monthly Amount debt-a')).not.toHaveValue(111);
    expect(screen.getByLabelText('Monthly Amount disabled-asset')).toHaveValue(33);

    await user.click(screen.getByRole('button', { name: /^⚡ Undo Last Optimize$/ }));

    expect(screen.getByRole('button', { name: /^⚡ Undo Last Optimize$/ })).toBeDisabled();
    expect(screen.getByLabelText('Monthly Amount debt-a')).toHaveValue(111);
    expect(screen.getByLabelText('Monthly Amount asset-a')).toHaveValue(222);

    const restoredOrder = Array.from(document.querySelectorAll('[data-testid^="account-row-"]')).map((node) =>
      node.getAttribute('data-testid'),
    );
    expect(restoredOrder).toEqual(initialOrder);
  });

  it('keeps undo through manual edits and replaces snapshot on next optimize apply', async () => {
    const state = baseState();
    state.projectionYears = 2;
    state.incomeMonthly = 11000;
    state.bucketMode = 'amount';
    state.bucketValue = 2500;
    state.accounts = [
      {
        id: 'debt-a',
        name: 'Debt A',
        type: 'debt',
        startingBalance: 25000,
        annualRatePct: 8,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 111,
        optimizerMinPaymentMonthly: 500,
        snowballEnabled: false,
        enabled: true,
      },
      {
        id: 'asset-a',
        name: 'Asset A',
        type: 'asset',
        startingBalance: 1000,
        annualRatePct: 6,
        compoundingFrequency: 'monthly',
        monthlyContribution: 222,
        monthlyPayment: 0,
        snowballEnabled: false,
        enabled: true,
      },
    ];
    seedState(state);

    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: /^⚡ Optimize/ }));
    await waitFor(() => {
      expect(screen.getByText('Optimizer Preview')).toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: 'Apply' }));
    expect(screen.getByRole('button', { name: /^⚡ Undo Last Optimize$/ })).toBeEnabled();

    fireEvent.change(screen.getByLabelText('Monthly Amount debt-a'), { target: { value: '777' } });
    expect(screen.getByLabelText('Monthly Amount debt-a')).toHaveValue(777);
    expect(screen.getByRole('button', { name: /^⚡ Undo Last Optimize$/ })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: /^⚡ Optimize/ }));
    await waitFor(() => {
      expect(screen.getByText('Optimizer Preview')).toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: 'Apply' }));
    expect(screen.getByLabelText('Monthly Amount debt-a')).not.toHaveValue(777);

    await user.click(screen.getByRole('button', { name: /^⚡ Undo Last Optimize$/ }));
    expect(screen.getByLabelText('Monthly Amount debt-a')).toHaveValue(777);
  });

  it('supports debt-specific optimizer minimum payment input', async () => {
    const state = baseState();
    state.accounts = [
      {
        id: 'debt-a',
        name: 'Debt A',
        type: 'debt',
        startingBalance: 12000,
        annualRatePct: 8,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 200,
        optimizerMinPaymentMonthly: 450,
        snowballEnabled: false,
        enabled: true,
      },
    ];
    seedState(state);

    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: 'Account Actions debt-a' }));
    const floorInput = await screen.findByLabelText('Min Amount debt-a');
    expect(floorInput).toHaveValue(450);

    await user.clear(floorInput);
    await user.type(floorInput, '625');
    expect(floorInput).toHaveValue(625);
  });

  it('keeps the account menu open when closing an info modal launched from the menu', async () => {
    const state = baseState();
    state.accounts = [
      {
        id: 'alpha',
        name: 'Alpha',
        type: 'debt',
        startingBalance: 12000,
        annualRatePct: 8,
        compoundingFrequency: 'monthly',
        monthlyContribution: 0,
        monthlyPayment: 200,
        snowballEnabled: false,
        enabled: true,
      },
    ];
    seedState(state);

    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: 'Account Actions alpha' }));
    expect(screen.getByLabelText('Account Type alpha')).toBeInTheDocument();

    await user.click(screen.getByTitle('Account Type info'));
    expect(screen.getByText('Account Type')).toBeInTheDocument();
    await user.click(screen.getByLabelText('Close Info'));

    expect(screen.getByLabelText('Account Type alpha')).toBeInTheDocument();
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
