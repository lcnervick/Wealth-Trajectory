
import { useEffect, useMemo, useState } from 'react';
import type { ChangeEvent } from 'react';
import { createDefaultPlannerState } from './planner/defaults';
import { clampPercent, formatCurrency, formatNumber, formatPercent, toNumber } from './planner/format';
import { getAccountEndBalances, getAccountRows, runProjection } from './planner/projection';
import { exportPlannerState, importPlannerState, loadPlannerState, savePlannerState } from './planner/storage';
import type { Account, PlannerState, ScheduledEvent } from './planner/types';
import { uid } from './planner/uid';
import { validatePlannerState } from './planner/validation';

const saveDelayMs = 300;

const accountTypeLabel: Record<Account['type'], string> = {
  debt: 'Debt',
  asset: 'Asset',
  bucket: 'Bucket',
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
  monthlyContribution: 0,
  monthlyPayment: 0,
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
  endMonthIndex: undefined,
});

function App() {
  const [state, setState] = useState<PlannerState>(() => loadPlannerState());
  const [selectedAccountId, setSelectedAccountId] = useState<string>('');
  const [importError, setImportError] = useState<string>('');

  const projection = useMemo(() => runProjection(state), [state]);

  const endBalances = useMemo(
    () => getAccountEndBalances(projection, state.projectionYears * 12),
    [projection, state.projectionYears],
  );

  useEffect(() => {
    const enabledIds = endBalances.map((item) => item.accountId);
    setSelectedAccountId((current) => ensureSelection(current, enabledIds));
  }, [endBalances]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      savePlannerState(state);
    }, saveDelayMs);

    return () => window.clearTimeout(timer);
  }, [state]);

  const rows = useMemo(() => getAccountRows(projection, selectedAccountId), [projection, selectedAccountId]);

  const metrics = useMemo(() => {
    if (rows.length === 0) {
      return {
        startBalance: 0,
        endBalance: 0,
        endBalanceReal: 0,
        totalInterest: 0,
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

    return {
      startBalance,
      endBalance,
      endBalanceReal,
      totalInterest,
      totalContribution,
      totalEvents,
      delta: endBalance - startBalance,
    };
  }, [rows]);

  const warnings = useMemo(() => {
    const allWarnings = [...validatePlannerState(state), ...projection.warnings];
    return [...new Set(allWarnings)];
  }, [state, projection.warnings]);

  const accountLookup = useMemo(
    () => new Map(state.accounts.map((account) => [account.id, account])),
    [state.accounts],
  );

  const updateState = (updater: (prev: PlannerState) => PlannerState): void => {
    setState((prev) => updater(prev));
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
      events: prev.events.map((event) => (event.id === id ? updater(event) : event)),
    }));
  };

  const onImportFile = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0];

    if (!file) {
      return;
    }

    try {
      const text = await file.text();
      const parsed = importPlannerState(text);
      setState(parsed);
      setImportError('');
    } catch {
      setImportError('Import failed. The file is not valid planner JSON.');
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
    setState(createDefaultPlannerState());
    setImportError('');
  };

  const residualModeLabel = state.bucketMode === 'amount' ? 'Residual $ Allocated' : 'Residual % Allocated';
  const selectedAccountName = accountLookup.get(selectedAccountId)?.name ?? 'Selected Account';

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <div className="mx-auto max-w-[1500px] p-4 md:p-6">
        <header className="mb-5 rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
          <h1 className="text-2xl font-semibold tracking-tight">Wealth Trajectory Planner</h1>
          <p className="mt-2 text-sm text-slate-300">
            Monthly simulation with manual debt payments, growth buckets, and scheduled events.
          </p>
        </header>

        <section className="grid gap-5 xl:grid-cols-[2fr_1fr]">
          <div className="space-y-5">
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
              <h2 className="mb-3 text-lg font-medium">Global Assumptions</h2>
              <div className="grid gap-3 md:grid-cols-2">
                <label className="text-sm">
                  Projection Years
                  <input
                    aria-label="Projection Years"
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"
                    type="number"
                    min={1}
                    value={state.projectionYears}
                    onChange={(event) =>
                      updateState((prev) => ({ ...prev, projectionYears: Math.max(1, Math.round(toNumber(event.target.value))) }))
                    }
                  />
                </label>
                <label className="text-sm">
                  Annual Inflation %
                  <input
                    aria-label="Annual Inflation %"
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"
                    type="number"
                    step="0.01"
                    value={state.annualInflationRatePct}
                    onChange={(event) =>
                      updateState((prev) => ({ ...prev, annualInflationRatePct: toNumber(event.target.value) }))
                    }
                  />
                </label>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
              <h2 className="mb-3 text-lg font-medium">Cash Flow Inputs</h2>
              <div className="grid gap-3 md:grid-cols-2">
                <label className="text-sm">
                  Monthly Income
                  <input
                    aria-label="Monthly Income"
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"
                    type="number"
                    step="0.01"
                    value={state.incomeMonthly}
                    onChange={(event) => updateState((prev) => ({ ...prev, incomeMonthly: toNumber(event.target.value) }))}
                  />
                </label>
                <label className="text-sm">
                  Annual Income Growth %
                  <input
                    aria-label="Annual Income Growth %"
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"
                    type="number"
                    step="0.01"
                    value={state.incomeAnnualGrowthPct}
                    onChange={(event) =>
                      updateState((prev) => ({ ...prev, incomeAnnualGrowthPct: toNumber(event.target.value) }))
                    }
                  />
                </label>
                <label className="text-sm">
                  Consumables Mode
                  <select
                    aria-label="Consumables Mode"
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"
                    value={state.consumablesMode}
                    onChange={(event) =>
                      updateState((prev) => ({
                        ...prev,
                        consumablesMode: event.target.value as PlannerState['consumablesMode'],
                      }))
                    }
                  >
                    <option value="amount">Amount ($)</option>
                    <option value="percent_income">Percent Income (%)</option>
                  </select>
                </label>
                <label className="text-sm">
                  Consumables Value
                  <input
                    aria-label="Consumables Value"
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"
                    type="number"
                    step="0.01"
                    value={state.consumablesValue}
                    onChange={(event) =>
                      updateState((prev) => ({
                        ...prev,
                        consumablesValue:
                          prev.consumablesMode === 'percent_income'
                            ? clampPercent(toNumber(event.target.value))
                            : toNumber(event.target.value),
                      }))
                    }
                  />
                </label>
                <label className="text-sm">
                  Monthly Bills
                  <input
                    aria-label="Monthly Bills"
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"
                    type="number"
                    step="0.01"
                    value={state.billsMonthly}
                    onChange={(event) => updateState((prev) => ({ ...prev, billsMonthly: toNumber(event.target.value) }))}
                  />
                </label>
                <label className="text-sm">
                  Tithing %
                  <input
                    aria-label="Tithing %"
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"
                    type="number"
                    step="0.01"
                    min={0}
                    max={100}
                    value={state.tithingPct}
                    onChange={(event) =>
                      updateState((prev) => ({ ...prev, tithingPct: clampPercent(toNumber(event.target.value)) }))
                    }
                  />
                </label>
                <label className="text-sm">
                  Growth Bucket Mode
                  <select
                    aria-label="Growth Bucket Mode"
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"
                    value={state.bucketMode}
                    onChange={(event) =>
                      updateState((prev) => ({
                        ...prev,
                        bucketMode: event.target.value as PlannerState['bucketMode'],
                      }))
                    }
                  >
                    <option value="amount">Amount ($)</option>
                    <option value="percent_residual">Percent Residual (%)</option>
                  </select>
                </label>
                <label className="text-sm">
                  Growth Bucket Value
                  <input
                    aria-label="Growth Bucket Value"
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"
                    type="number"
                    step="0.01"
                    value={state.bucketValue}
                    onChange={(event) =>
                      updateState((prev) => ({
                        ...prev,
                        bucketValue:
                          prev.bucketMode === 'percent_residual'
                            ? clampPercent(toNumber(event.target.value))
                            : toNumber(event.target.value),
                      }))
                    }
                  />
                </label>
              </div>
            </div>
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-lg font-medium">Accounts</h2>
                <button
                  className="rounded-lg border border-slate-600 px-3 py-1.5 text-sm hover:bg-slate-800"
                  type="button"
                  onClick={() => updateState((prev) => ({ ...prev, accounts: [...prev.accounts, createAccount()] }))}
                >
                  Add Account
                </button>
              </div>

              <div className="space-y-3">
                {state.accounts.map((account) => (
                  <div key={account.id} className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                    <div className="grid gap-3 md:grid-cols-4">
                      <label className="text-xs uppercase tracking-wide text-slate-400">
                        Name
                        <input
                          aria-label={`Account Name ${account.id}`}
                          className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
                          value={account.name}
                          onChange={(event) => updateAccount(account.id, (prev) => ({ ...prev, name: event.target.value }))}
                        />
                      </label>
                      <label className="text-xs uppercase tracking-wide text-slate-400">
                        Type
                        <select
                          aria-label={`Account Type ${account.id}`}
                          className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
                          value={account.type}
                          onChange={(event) =>
                            updateAccount(account.id, (prev) => ({
                              ...prev,
                              type: event.target.value as Account['type'],
                            }))
                          }
                        >
                          <option value="debt">Debt</option>
                          <option value="asset">Asset</option>
                          <option value="bucket">Bucket</option>
                        </select>
                      </label>
                      <label className="text-xs uppercase tracking-wide text-slate-400">
                        Starting Balance
                        <input
                          aria-label={`Starting Balance ${account.id}`}
                          className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
                          type="number"
                          step="0.01"
                          value={account.startingBalance}
                          onChange={(event) =>
                            updateAccount(account.id, (prev) => ({ ...prev, startingBalance: toNumber(event.target.value) }))
                          }
                        />
                      </label>
                      <label className="text-xs uppercase tracking-wide text-slate-400">
                        Annual Rate %
                        <input
                          aria-label={`Annual Rate ${account.id}`}
                          className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
                          type="number"
                          step="0.01"
                          value={account.annualRatePct}
                          onChange={(event) =>
                            updateAccount(account.id, (prev) => ({ ...prev, annualRatePct: toNumber(event.target.value) }))
                          }
                        />
                      </label>
                      <label className="text-xs uppercase tracking-wide text-slate-400">
                        Monthly Contribution
                        <input
                          aria-label={`Monthly Contribution ${account.id}`}
                          className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
                          type="number"
                          step="0.01"
                          value={account.monthlyContribution}
                          onChange={(event) =>
                            updateAccount(account.id, (prev) => ({ ...prev, monthlyContribution: toNumber(event.target.value) }))
                          }
                        />
                      </label>
                      <label className="text-xs uppercase tracking-wide text-slate-400">
                        Monthly Payment
                        <input
                          aria-label={`Monthly Payment ${account.id}`}
                          className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
                          type="number"
                          step="0.01"
                          value={account.monthlyPayment}
                          onChange={(event) =>
                            updateAccount(account.id, (prev) => ({ ...prev, monthlyPayment: toNumber(event.target.value) }))
                          }
                        />
                      </label>
                      <label className="flex items-center gap-2 text-xs uppercase tracking-wide text-slate-400">
                        <input
                          aria-label={`Enabled ${account.id}`}
                          type="checkbox"
                          checked={account.enabled}
                          onChange={(event) =>
                            updateAccount(account.id, (prev) => ({ ...prev, enabled: event.target.checked }))
                          }
                        />
                        Enabled
                      </label>
                      <div className="flex items-end justify-end">
                        <button
                          className="rounded-lg border border-rose-800 px-3 py-1.5 text-sm text-rose-300 hover:bg-rose-950/40"
                          type="button"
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
                    </div>
                  </div>
                ))}
              </div>
            </div>
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-lg font-medium">Scheduled Events</h2>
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

              {state.events.length === 0 ? (
                <p className="text-sm text-slate-400">No events configured.</p>
              ) : (
                <div className="space-y-3">
                  {state.events.map((eventItem) => (
                    <div key={eventItem.id} className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                      <div className="grid gap-3 md:grid-cols-4">
                        <label className="text-xs uppercase tracking-wide text-slate-400">
                          Name
                          <input
                            aria-label={`Event Name ${eventItem.id}`}
                            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
                            value={eventItem.name}
                            onChange={(event) => updateEvent(eventItem.id, (prev) => ({ ...prev, name: event.target.value }))}
                          />
                        </label>
                        <label className="text-xs uppercase tracking-wide text-slate-400">
                          Target Account
                          <select
                            aria-label={`Target Account ${eventItem.id}`}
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
                          Kind
                          <select
                            aria-label={`Kind ${eventItem.id}`}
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
                          Amount
                          <input
                            aria-label={`Amount ${eventItem.id}`}
                            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
                            type="number"
                            step="0.01"
                            value={eventItem.amount}
                            onChange={(event) => updateEvent(eventItem.id, (prev) => ({ ...prev, amount: toNumber(event.target.value) }))}
                          />
                        </label>
                        <label className="text-xs uppercase tracking-wide text-slate-400">
                          Frequency
                          <select
                            aria-label={`Frequency ${eventItem.id}`}
                            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
                            value={eventItem.frequency}
                            onChange={(event) =>
                              updateEvent(eventItem.id, (prev) => ({
                                ...prev,
                                frequency: event.target.value as ScheduledEvent['frequency'],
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
                            Month Of Year (1-12)
                            <input
                              aria-label={`Month Of Year ${eventItem.id}`}
                              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
                              type="number"
                              min={1}
                              max={12}
                              value={eventItem.monthOfYear ?? 1}
                              onChange={(event) =>
                                updateEvent(eventItem.id, (prev) => ({
                                  ...prev,
                                  monthOfYear: Math.min(12, Math.max(1, Math.round(toNumber(event.target.value)))),
                                }))
                              }
                            />
                          </label>
                        ) : null}
                        {eventItem.frequency === 'one_time' ? (
                          <label className="text-xs uppercase tracking-wide text-slate-400">
                            One Time Month Index
                            <input
                              aria-label={`One Time Month Index ${eventItem.id}`}
                              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
                              type="number"
                              min={0}
                              value={eventItem.oneTimeMonthIndex ?? 0}
                              onChange={(event) =>
                                updateEvent(eventItem.id, (prev) => ({
                                  ...prev,
                                  oneTimeMonthIndex: Math.max(0, Math.round(toNumber(event.target.value))),
                                }))
                              }
                            />
                          </label>
                        ) : null}
                        <label className="text-xs uppercase tracking-wide text-slate-400">
                          Start Month Index
                          <input
                            aria-label={`Start Month ${eventItem.id}`}
                            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
                            type="number"
                            min={0}
                            value={eventItem.startMonthIndex}
                            onChange={(event) =>
                              updateEvent(eventItem.id, (prev) => ({
                                ...prev,
                                startMonthIndex: Math.max(0, Math.round(toNumber(event.target.value))),
                              }))
                            }
                          />
                        </label>
                        <label className="text-xs uppercase tracking-wide text-slate-400">
                          End Month Index
                          <input
                            aria-label={`End Month ${eventItem.id}`}
                            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
                            type="number"
                            min={0}
                            value={eventItem.endMonthIndex ?? ''}
                            onChange={(event) =>
                              updateEvent(eventItem.id, (prev) => ({
                                ...prev,
                                endMonthIndex: event.target.value === '' ? undefined : Math.max(0, Math.round(toNumber(event.target.value))),
                              }))
                            }
                          />
                        </label>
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
              )}
            </div>
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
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
            </div>
          </div>

          <aside className="space-y-5">
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
              <h2 className="mb-2 text-lg font-medium">End Balances ({state.projectionYears}y)</h2>
              <p className="mb-3 text-xs text-slate-400">Click one balance to view detailed monthly table/metrics below.</p>
              <div className="space-y-2">
                {endBalances.map((item) => {
                  const active = item.accountId === selectedAccountId;
                  const typeName = accountTypeLabel[item.accountType];

                  return (
                    <button
                      key={item.accountId}
                      type="button"
                      aria-label={`Balance ${item.accountName}`}
                      aria-pressed={active}
                      className={`w-full rounded-xl border p-3 text-left transition ${
                        active
                          ? 'border-cyan-400 bg-cyan-950/30'
                          : 'border-slate-700 bg-slate-950/40 hover:border-slate-500'
                      }`}
                      onClick={() => setSelectedAccountId(item.accountId)}
                    >
                      <div className="text-sm text-slate-300">{typeName}</div>
                      <div className="text-base font-semibold text-slate-100">{item.accountName}</div>
                      <div className="mt-1 text-xl font-bold">{formatCurrency(item.endBalance)}</div>
                      <div className="text-xs text-slate-400">Real: {formatCurrency(item.endBalanceReal)}</div>
                    </button>
                  );
                })}
                {endBalances.length === 0 ? <p className="text-sm text-slate-400">No enabled accounts.</p> : null}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
              <h2 className="mb-2 text-lg font-medium">Assumptions</h2>
              <ul className="space-y-1 text-sm text-slate-300">
                <li>Monthly compounding and cash-flow simulation.</li>
                <li>Debt balances are positive amounts owed.</li>
                <li>Debt credits reduce debt and are floored at $0.</li>
                <li>{residualModeLabel}: {state.bucketMode === 'amount' ? formatCurrency(state.bucketValue) : formatPercent(state.bucketValue)}</li>
              </ul>
            </div>

            {warnings.length > 0 ? (
              <div className="rounded-2xl border border-amber-800 bg-amber-950/30 p-4">
                <h2 className="mb-2 text-lg font-medium text-amber-200">Warnings</h2>
                <ul className="space-y-1 text-sm text-amber-100">
                  {warnings.map((warning) => (
                    <li key={warning}>- {warning}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </aside>
        </section>
        <section className="mt-5 rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
          <h2 className="text-lg font-medium">{selectedAccountName} Monthly Metrics</h2>
          <div className="mt-3 grid gap-3 md:grid-cols-3 xl:grid-cols-7">
            <MetricCard label="Start Balance" value={formatCurrency(metrics.startBalance)} />
            <MetricCard label="End Balance" value={formatCurrency(metrics.endBalance)} />
            <MetricCard label="End Balance (Real)" value={formatCurrency(metrics.endBalanceReal)} />
            <MetricCard label="Total Interest" value={formatCurrency(metrics.totalInterest)} />
            <MetricCard label="Total Contribution/Payment" value={formatCurrency(metrics.totalContribution)} />
            <MetricCard label="Total Events" value={formatCurrency(metrics.totalEvents)} />
            <MetricCard label="Net Delta" value={formatCurrency(metrics.delta)} />
          </div>

          <div className="mt-4 overflow-x-auto rounded-xl border border-slate-800">
            <table className="min-w-full divide-y divide-slate-800 text-sm">
              <thead className="bg-slate-950/60 text-left text-xs uppercase tracking-wide text-slate-300">
                <tr>
                  <th className="px-3 py-2">Month</th>
                  <th className="px-3 py-2">Start</th>
                  <th className="px-3 py-2">Interest</th>
                  <th className="px-3 py-2">Contribution/Payment</th>
                  <th className="px-3 py-2">Event</th>
                  <th className="px-3 py-2">End</th>
                  <th className="px-3 py-2">End Real</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800 bg-slate-950/30">
                {rows.map((row) => (
                  <tr key={`${row.accountId}-${row.monthIndex}`}>
                    <td className="px-3 py-2 text-slate-300">{row.dateLabel}</td>
                    <td className="px-3 py-2">{formatCurrency(row.startBalance)}</td>
                    <td className="px-3 py-2">{formatCurrency(row.interestDelta)}</td>
                    <td className="px-3 py-2">{formatCurrency(row.contributionOrPayment)}</td>
                    <td className="px-3 py-2">{formatCurrency(row.eventDelta)}</td>
                    <td className="px-3 py-2">{formatCurrency(row.endBalance)}</td>
                    <td className="px-3 py-2">{formatCurrency(row.endBalanceReal)}</td>
                  </tr>
                ))}
                {rows.length === 0 ? (
                  <tr>
                    <td className="px-3 py-4 text-slate-400" colSpan={7}>
                      No monthly rows available.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>

          <div className="mt-3 grid gap-3 md:grid-cols-3">
            <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3">
              <div className="text-xs uppercase tracking-wide text-slate-400">Average Monthly Interest</div>
              <div className="mt-1 text-lg font-semibold">{formatCurrency(rows.length > 0 ? metrics.totalInterest / rows.length : 0)}</div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3">
              <div className="text-xs uppercase tracking-wide text-slate-400">Average Monthly Net Change</div>
              <div className="mt-1 text-lg font-semibold">{formatCurrency(rows.length > 0 ? metrics.delta / rows.length : 0)}</div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3">
              <div className="text-xs uppercase tracking-wide text-slate-400">Months Simulated</div>
              <div className="mt-1 text-lg font-semibold">{formatNumber(rows.length)}</div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

interface MetricCardProps {
  label: string;
  value: string;
}

function MetricCard({ label, value }: MetricCardProps) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3">
      <div className="text-xs uppercase tracking-wide text-slate-400">{label}</div>
      <div className="mt-1 text-lg font-semibold">{value}</div>
    </div>
  );
}

export default App;
