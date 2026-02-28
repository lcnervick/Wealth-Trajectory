
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, DragEvent } from 'react';
import { createDefaultPlannerState } from './planner/defaults';
import { clampPercent, formatCurrency, formatNumber, formatPercent, toNumber } from './planner/format';
import { getAccountEndBalances, getAccountRows, runProjection } from './planner/projection';
import { exportPlannerState, importPlannerState, loadPlannerState, savePlannerState } from './planner/storage';
import type { Account, BucketMode, ConsumablesMode, PlannerState, ProjectionRow, ScheduledEvent } from './planner/types';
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
  compoundingFrequency: 'monthly',
  monthlyContribution: 0,
  monthlyPayment: 0,
  snowballEnabled: false,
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
  endMonthIndex: 11,
});

const toNonNegativeInt = (value: number): number => Math.max(0, Math.round(value));
const toPositiveInt = (value: number): number => Math.max(1, Math.round(value));

const getEventDurationUnits = (event: ScheduledEvent, horizonMonths: number): number => {
  if (event.frequency === 'one_time') {
    return 1;
  }

  if (event.endMonthIndex === undefined) {
    return event.frequency === 'yearly' ? Math.max(1, Math.ceil(horizonMonths / 12)) : Math.max(1, horizonMonths);
  }

  const spanMonths = Math.max(1, event.endMonthIndex - event.startMonthIndex + 1);
  return event.frequency === 'yearly' ? Math.max(1, Math.ceil(spanMonths / 12)) : spanMonths;
};

const withEventDurationUnits = (
  event: ScheduledEvent,
  durationUnits: number,
  frequencyOverride?: ScheduledEvent['frequency'],
): ScheduledEvent => {
  const frequency = frequencyOverride ?? event.frequency;
  const start = toNonNegativeInt(event.startMonthIndex);
  const units = toPositiveInt(durationUnits);

  if (frequency === 'one_time') {
    const oneTimeMonthIndex = toNonNegativeInt(event.oneTimeMonthIndex ?? start);
    return {
      ...event,
      frequency,
      startMonthIndex: oneTimeMonthIndex,
      oneTimeMonthIndex,
      endMonthIndex: oneTimeMonthIndex,
    };
  }

  const spanMonths = frequency === 'yearly' ? units * 12 : units;

  return {
    ...event,
    frequency,
    startMonthIndex: start,
    endMonthIndex: start + spanMonths - 1,
  };
};

const withEventFrequency = (
  event: ScheduledEvent,
  nextFrequency: ScheduledEvent['frequency'],
  horizonMonths: number,
): ScheduledEvent => {
  if (event.frequency === nextFrequency) {
    return event;
  }

  if (nextFrequency === 'one_time') {
    const occurrenceMonth = toNonNegativeInt(event.startMonthIndex);
    return {
      ...event,
      frequency: 'one_time',
      startMonthIndex: occurrenceMonth,
      oneTimeMonthIndex: occurrenceMonth,
      endMonthIndex: occurrenceMonth,
    };
  }

  const currentDurationMonths =
    event.frequency === 'yearly'
      ? getEventDurationUnits(event, horizonMonths) * 12
      : getEventDurationUnits(event, horizonMonths);

  const nextDurationUnits =
    nextFrequency === 'yearly'
      ? Math.max(1, Math.ceil(currentDurationMonths / 12))
      : Math.max(1, currentDurationMonths);

  return withEventDurationUnits(
    {
      ...event,
      frequency: nextFrequency,
      monthOfYear: event.monthOfYear ?? 1,
      startMonthIndex: toNonNegativeInt(event.startMonthIndex),
    },
    nextDurationUnits,
    nextFrequency,
  );
};

const toPercentValue = (amount: number, income: number): number => {
  if (income <= 0) {
    return 0;
  }

  return clampPercent((amount / income) * 100);
};

const toAmountValue = (percent: number, income: number): number => income * (clampPercent(percent) / 100);

const getMonthlyAmount = (account: Account): number =>
  account.type === 'debt' ? account.monthlyPayment : account.monthlyContribution;

const withMonthlyAmount = (account: Account, amount: number): Account => {
  if (account.type === 'debt') {
    return {
      ...account,
      monthlyPayment: amount,
      monthlyContribution: 0,
    };
  }

  return {
    ...account,
    monthlyContribution: amount,
    monthlyPayment: 0,
  };
};

const withAccountType = (account: Account, nextType: Account['type']): Account => {
  const currentAmount = getMonthlyAmount(account);

  if (nextType === 'debt') {
    return {
      ...account,
      type: nextType,
      monthlyPayment: currentAmount,
      monthlyContribution: 0,
    };
  }

  return {
    ...account,
    type: nextType,
    monthlyContribution: currentAmount,
    monthlyPayment: 0,
  };
};

const reorderById = <T extends { id: string }>(items: T[], sourceId: string, targetId: string): T[] => {
  const sourceIndex = items.findIndex((item) => item.id === sourceId);
  const targetIndex = items.findIndex((item) => item.id === targetId);

  if (sourceIndex < 0 || targetIndex < 0 || sourceIndex === targetIndex) {
    return items;
  }

  const copy = [...items];
  const [moved] = copy.splice(sourceIndex, 1);
  copy.splice(targetIndex, 0, moved);
  return copy;
};

interface PopoverPosition {
  left: number;
  top: number;
}

type MetricsView = 'monthly' | 'quarterly' | 'annual';

const parseYearMonth = (dateLabel: string): { year: number; month: number } => {
  const [yearRaw, monthRaw] = dateLabel.split('-');
  const year = Number(yearRaw);
  const month = Number(monthRaw);
  return {
    year: Number.isFinite(year) ? year : 0,
    month: Number.isFinite(month) ? month : 1,
  };
};

const aggregateProjectionRows = (rows: ProjectionRow[], view: MetricsView): ProjectionRow[] => {
  if (view === 'monthly') {
    return rows;
  }

  const grouped: ProjectionRow[] = [];
  let currentKey = '';
  let currentRow: ProjectionRow | null = null;

  for (const row of rows) {
    const { year, month } = parseYearMonth(row.dateLabel);
    const quarter = Math.floor((Math.max(1, month) - 1) / 3) + 1;
    const nextKey = view === 'annual' ? `${year}` : `${year}-Q${quarter}`;
    const nextLabel = view === 'annual' ? `${year}` : `${year}-Q${quarter}`;

    if (nextKey !== currentKey || currentRow === null) {
      if (currentRow !== null) {
        grouped.push(currentRow);
      }

      currentKey = nextKey;
      currentRow = {
        ...row,
        dateLabel: nextLabel,
      };
      continue;
    }

    currentRow = {
      ...currentRow,
      monthIndex: row.monthIndex,
      interestDelta: currentRow.interestDelta + row.interestDelta,
      contributionOrPayment: currentRow.contributionOrPayment + row.contributionOrPayment,
      eventDelta: currentRow.eventDelta + row.eventDelta,
      endBalance: row.endBalance,
      endBalanceReal: row.endBalanceReal,
    };
  }

  if (currentRow !== null) {
    grouped.push(currentRow);
  }

  return grouped;
};

function App() {
  const [state, setState] = useState<PlannerState>(() => loadPlannerState());
  const [selectedAccountId, setSelectedAccountId] = useState<string>('');
  const [metricsView, setMetricsView] = useState<MetricsView>('monthly');
  const [importError, setImportError] = useState<string>('');
  const [draggedAccountId, setDraggedAccountId] = useState<string>('');
  const [dropTargetAccountId, setDropTargetAccountId] = useState<string>('');
  const [openMenuAccountId, setOpenMenuAccountId] = useState<string>('');
  const [menuPosition, setMenuPosition] = useState<PopoverPosition>({ left: 8, top: 8 });
  const menuRef = useRef<HTMLDivElement | null>(null);
  const menuButtonRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    setState((prev) => {
      let changed = false;
      const accounts = prev.accounts.map((account) => {
        const normalizedCompounding =
          account.compoundingFrequency === 'monthly' || account.compoundingFrequency === 'daily'
            ? account.compoundingFrequency
            : ('monthly' as const);
        const normalizedSnowball = typeof account.snowballEnabled === 'boolean' ? account.snowballEnabled : false;

        if (
          normalizedCompounding === account.compoundingFrequency &&
          normalizedSnowball === account.snowballEnabled
        ) {
          return account;
        }

        changed = true;
        return {
          ...account,
          compoundingFrequency: normalizedCompounding,
          snowballEnabled: normalizedSnowball,
        };
      });

      return changed ? { ...prev, accounts } : prev;
    });
  }, []);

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
    if (openMenuAccountId && !state.accounts.some((account) => account.id === openMenuAccountId)) {
      closeMenu();
    }
  }, [openMenuAccountId, state.accounts]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      savePlannerState(state);
    }, saveDelayMs);

    return () => window.clearTimeout(timer);
  }, [state]);

  const rows = useMemo(() => getAccountRows(projection, selectedAccountId), [projection, selectedAccountId]);
  const tableRows = useMemo(() => aggregateProjectionRows(rows, metricsView), [rows, metricsView]);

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
      events: prev.events.map((eventItem) => (eventItem.id === id ? updater(eventItem) : eventItem)),
    }));
  };

  const switchConsumablesMode = (nextMode: ConsumablesMode): void => {
    updateState((prev) => {
      if (prev.consumablesMode === nextMode) {
        return prev;
      }

      const nextValue =
        nextMode === 'percent_income'
          ? toPercentValue(prev.consumablesValue, prev.incomeMonthly)
          : toAmountValue(prev.consumablesValue, prev.incomeMonthly);

      return {
        ...prev,
        consumablesMode: nextMode,
        consumablesValue: nextValue,
      };
    });
  };

  const switchBucketMode = (nextMode: BucketMode): void => {
    updateState((prev) => {
      if (prev.bucketMode === nextMode) {
        return prev;
      }

      const nextValue =
        nextMode === 'percent_income'
          ? toPercentValue(prev.bucketValue, prev.incomeMonthly)
          : toAmountValue(prev.bucketValue, prev.incomeMonthly);

      return {
        ...prev,
        bucketMode: nextMode,
        bucketValue: nextValue,
      };
    });
  };

  const closeMenu = (): void => {
    setOpenMenuAccountId('');
  };

  useEffect(() => {
    if (!openMenuAccountId) {
      return;
    }

    const onPointerDown = (event: MouseEvent): void => {
      const target = event.target as Node;
      const button = menuButtonRefs.current[openMenuAccountId];

      if (menuRef.current?.contains(target) || button?.contains(target)) {
        return;
      }

      closeMenu();
    };

    const onEscape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        closeMenu();
      }
    };

    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onEscape);

    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onEscape);
    };
  }, [openMenuAccountId]);

  const toggleAccountMenu = (accountId: string): void => {
    if (openMenuAccountId === accountId) {
      closeMenu();
      return;
    }

    const anchor = menuButtonRefs.current[accountId];
    if (!anchor) {
      return;
    }

    const rect = anchor.getBoundingClientRect();
    const menuWidth = 224;
    const menuHeight = 250;
    const margin = 8;

    const preferredLeft = rect.right - menuWidth;
    const preferredTop = rect.bottom + margin;

    const left = Math.min(Math.max(preferredLeft, margin), window.innerWidth - menuWidth - margin);
    const top =
      preferredTop + menuHeight > window.innerHeight
        ? Math.max(rect.top - menuHeight - margin, margin)
        : preferredTop;

    setMenuPosition({ left, top });
    setOpenMenuAccountId(accountId);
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

  const onDragStart = (event: DragEvent<HTMLButtonElement>, accountId: string): void => {
    closeMenu();
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', accountId);
    setDraggedAccountId(accountId);
  };

  const onDragOver = (event: DragEvent<HTMLDivElement>, accountId: string): void => {
    event.preventDefault();
    setDropTargetAccountId(accountId);
  };

  const onDragLeave = (accountId: string): void => {
    if (dropTargetAccountId === accountId) {
      setDropTargetAccountId('');
    }
  };

  const onDrop = (event: DragEvent<HTMLDivElement>, targetId: string): void => {
    event.preventDefault();
    const sourceId = draggedAccountId || event.dataTransfer.getData('text/plain');

    if (!sourceId || sourceId === targetId) {
      setDraggedAccountId('');
      setDropTargetAccountId('');
      return;
    }

    updateState((prev) => ({
      ...prev,
      accounts: reorderById(prev.accounts, sourceId, targetId),
    }));

    setDraggedAccountId('');
    setDropTargetAccountId('');
  };

  const onDragEnd = (): void => {
    setDraggedAccountId('');
    setDropTargetAccountId('');
  };

  const moveAccountByOffset = (accountId: string, offset: number): void => {
    updateState((prev) => {
      const index = prev.accounts.findIndex((account) => account.id === accountId);
      if (index < 0) {
        return prev;
      }

      const targetIndex = index + offset;
      if (targetIndex < 0 || targetIndex >= prev.accounts.length) {
        return prev;
      }

      const accounts = [...prev.accounts];
      const [moved] = accounts.splice(index, 1);
      accounts.splice(targetIndex, 0, moved);
      return {
        ...prev,
        accounts,
      };
    });
  };

  const residualModeLabel = state.bucketMode === 'amount' ? 'Bucket target ($)' : 'Bucket target (% of income)';
  const projectionHorizonMonths = Math.max(1, state.projectionYears * 12);
  const selectedAccountName = accountLookup.get(selectedAccountId)?.name ?? 'Selected Account';
  const periodLabel = metricsView === 'monthly' ? 'Month' : metricsView === 'quarterly' ? 'Quarter' : 'Year';

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <div className="mx-auto max-w-[1550px] p-4 md:p-6">
        <header className="mb-5 rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
          <h1 className="text-2xl font-semibold tracking-tight">Wealth Trajectory Planner</h1>
          <p className="mt-2 text-sm text-slate-300">
            Monthly simulation with manual debt payments, growth buckets, and scheduled events.
          </p>
        </header>

        <section className="grid gap-5 xl:grid-cols-[2fr_1fr]">
          <div className="space-y-5">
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
              </div>

              <div className="mt-3 space-y-3">
                <ValueModeField
                  label="Consumables"
                  value={state.consumablesValue}
                  mode={state.consumablesMode}
                  onValueChange={(value) =>
                    updateState((prev) => ({
                      ...prev,
                      consumablesValue: prev.consumablesMode === 'percent_income' ? clampPercent(value) : value,
                    }))
                  }
                  onModeChange={switchConsumablesMode}
                />
                <ValueModeField
                  label="Growth Bucket"
                  value={state.bucketValue}
                  mode={state.bucketMode}
                  onValueChange={(value) =>
                    updateState((prev) => ({
                      ...prev,
                      bucketValue: prev.bucketMode === 'percent_income' ? clampPercent(value) : value,
                    }))
                  }
                  onModeChange={switchBucketMode}
                />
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

              <div className="space-y-2 overflow-x-auto">
                {state.accounts.map((account) => {
                  const amount = getMonthlyAmount(account);
                  const isDropTarget = dropTargetAccountId === account.id && draggedAccountId !== account.id;

                  return (
                    <div
                      key={account.id}
                      data-testid={`account-row-${account.id}`}
                      onDragOver={(event) => onDragOver(event, account.id)}
                      onDragLeave={() => onDragLeave(account.id)}
                      onDrop={(event) => onDrop(event, account.id)}
                      className={`rounded-xl border bg-slate-950/60 p-2 ${
                        isDropTarget ? 'border-cyan-400' : 'border-slate-800'
                      }`}
                    >
                      <div className="grid min-w-[980px] grid-cols-[auto_minmax(180px,1fr)_150px_120px_150px_auto] items-end gap-2">
                        <button
                          aria-label={`Drag ${account.name}`}
                          type="button"
                          draggable
                          onDragStart={(event) => onDragStart(event, account.id)}
                          onDragEnd={onDragEnd}
                          className="rounded-lg px-2 py-2 text-sm text-slate-300 hover:bg-slate-800"
                        >
                          ::
                        </button>
                        <label className="text-xs uppercase tracking-wide text-slate-400">
                          Name
                          <input
                            aria-label={`Account Name ${account.id}`}
                            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-2 text-sm text-slate-100"
                            value={account.name}
                            onChange={(event) => updateAccount(account.id, (prev) => ({ ...prev, name: event.target.value }))}
                          />
                        </label>
                        <label className="text-xs uppercase tracking-wide text-slate-400">
                          Starting Balance
                          <input
                            aria-label={`Starting Balance ${account.id}`}
                            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-2 text-sm text-slate-100"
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
                            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-2 text-sm text-slate-100"
                            type="number"
                            step="0.01"
                            value={account.annualRatePct}
                            onChange={(event) =>
                              updateAccount(account.id, (prev) => ({ ...prev, annualRatePct: toNumber(event.target.value) }))
                            }
                          />
                        </label>
                        <label className="text-xs uppercase tracking-wide text-slate-400">
                          Monthly Amount
                          <input
                            aria-label={`Monthly Amount ${account.id}`}
                            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-2 text-sm text-slate-100"
                            type="number"
                            step="0.01"
                            value={amount}
                            onChange={(event) =>
                              updateAccount(account.id, (prev) => withMonthlyAmount(prev, toNumber(event.target.value)))
                            }
                          />
                        </label>

                        <div className="relative mb-0.5">
                          <button
                            aria-label={`Account Actions ${account.id}`}
                            type="button"
                            ref={(node) => {
                              menuButtonRefs.current[account.id] = node;
                            }}
                            onClick={() => toggleAccountMenu(account.id)}
                            className="rounded-lg border border-slate-700 px-3 pb-3 text-center text-sm text-slate-300 hover:bg-slate-800"
                          >
                            <span className="flex flex-col items-center leading-[0.45rem]">
                              <span>.</span>
                              <span>.</span>
                              <span>.</span>
                            </span>
                          </button>
                          {openMenuAccountId === account.id ? (
                            <div
                              ref={menuRef}
                              style={{ left: menuPosition.left, top: menuPosition.top }}
                              className="fixed z-50 w-56 rounded-lg border border-slate-700 bg-slate-900 p-3 shadow-xl"
                            >
                            <label className="block text-xs uppercase tracking-wide text-slate-400">
                              Type
                              <select
                                aria-label={`Account Type ${account.id}`}
                                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm"
                                value={account.type}
                                onChange={(event) =>
                                  updateAccount(account.id, (prev) => withAccountType(prev, event.target.value as Account['type']))
                                }
                              >
                                <option value="debt">Debt</option>
                                <option value="asset">Asset</option>
                                <option value="bucket">Bucket</option>
                              </select>
                            </label>

                            <label className="mt-3 block text-xs uppercase tracking-wide text-slate-400">
                              Compounding
                              <select
                                aria-label={`Compounding ${account.id}`}
                                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm"
                                value={account.compoundingFrequency}
                                onChange={(event) =>
                                  updateAccount(account.id, (prev) => ({
                                    ...prev,
                                    compoundingFrequency: event.target.value as Account['compoundingFrequency'],
                                  }))
                                }
                              >
                                <option value="monthly">Monthly</option>
                                <option value="daily">Daily</option>
                              </select>
                            </label>

                            <label className="mt-3 flex items-center gap-2 text-sm text-slate-200">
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

                            <label className="mt-2 flex items-center gap-2 text-sm text-slate-200">
                              <input
                                aria-label={`Snowball ${account.id}`}
                                type="checkbox"
                                checked={account.snowballEnabled}
                                onChange={(event) =>
                                  updateAccount(account.id, (prev) => ({ ...prev, snowballEnabled: event.target.checked }))
                                }
                              />
                              Snowball
                            </label>

                            <div className="mt-3 grid grid-cols-2 gap-2">
                              <button
                                type="button"
                                aria-label={`Move Up ${account.id}`}
                                className="rounded-lg border border-slate-700 px-2 py-1.5 text-xs hover:bg-slate-800"
                                onClick={() => {
                                  moveAccountByOffset(account.id, -1);
                                  closeMenu();
                                }}
                              >
                                Move Up
                              </button>
                              <button
                                type="button"
                                aria-label={`Move Down ${account.id}`}
                                className="rounded-lg border border-slate-700 px-2 py-1.5 text-xs hover:bg-slate-800"
                                onClick={() => {
                                  moveAccountByOffset(account.id, 1);
                                  closeMenu();
                                }}
                              >
                                Move Down
                              </button>
                            </div>

                            <button
                              type="button"
                              className="mt-3 w-full rounded-lg border border-rose-800 px-2 py-1.5 text-sm text-rose-300 hover:bg-rose-950/40"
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
                          ) : null}
                        </div>
                      </div>
                    </div>
                  );
                })}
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
                                ...withEventFrequency(
                                  prev,
                                  event.target.value as ScheduledEvent['frequency'],
                                  projectionHorizonMonths,
                                ),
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
                            Occurs After (Months)
                            <input
                              aria-label={`Occurs After ${eventItem.id}`}
                              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
                              type="number"
                              min={0}
                              value={eventItem.oneTimeMonthIndex ?? 0}
                              onChange={(event) =>
                                updateEvent(eventItem.id, (prev) => ({
                                  ...withEventDurationUnits(
                                    {
                                      ...prev,
                                      oneTimeMonthIndex: toNonNegativeInt(toNumber(event.target.value)),
                                    },
                                    1,
                                    'one_time',
                                  ),
                                }))
                              }
                            />
                          </label>
                        ) : null}
                        {eventItem.frequency !== 'one_time' ? (
                          <label className="text-xs uppercase tracking-wide text-slate-400">
                            Start After (Months)
                            <input
                              aria-label={`Start After ${eventItem.id}`}
                              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
                              type="number"
                              min={0}
                              value={eventItem.startMonthIndex}
                              onChange={(event) =>
                                updateEvent(eventItem.id, (prev) => {
                                  const nextStart = toNonNegativeInt(toNumber(event.target.value));
                                  const durationUnits = getEventDurationUnits(prev, projectionHorizonMonths);
                                  return withEventDurationUnits(
                                    {
                                      ...prev,
                                      startMonthIndex: nextStart,
                                    },
                                    durationUnits,
                                  );
                                })
                              }
                            />
                          </label>
                        ) : null}
                        {eventItem.frequency !== 'one_time' ? (
                          <label className="text-xs uppercase tracking-wide text-slate-400">
                            {eventItem.frequency === 'yearly' ? 'For (Years)' : 'For (Months)'}
                            <input
                              aria-label={`Duration ${eventItem.id}`}
                              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
                              type="number"
                              min={1}
                              value={getEventDurationUnits(eventItem, projectionHorizonMonths)}
                              onChange={(event) =>
                                updateEvent(eventItem.id, (prev) =>
                                  withEventDurationUnits(prev, toPositiveInt(toNumber(event.target.value))),
                                )
                              }
                            />
                          </label>
                        ) : null}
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

            <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-lg font-medium">{selectedAccountName} Metrics</h2>
                <label className="text-xs uppercase tracking-wide text-slate-400">
                  View
                  <select
                    aria-label="Account Metrics View"
                    className="ml-2 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
                    value={metricsView}
                    onChange={(event) => setMetricsView(event.target.value as MetricsView)}
                  >
                    <option value="monthly">Monthly</option>
                    <option value="quarterly">Quarterly</option>
                    <option value="annual">Annual</option>
                  </select>
                </label>
              </div>
              <div className="mt-3 grid gap-3 md:grid-cols-3 xl:grid-cols-7">
                <MetricCard label="Start Balance" value={formatCurrency(metrics.startBalance)} />
                <MetricCard label="End Balance" value={formatCurrency(metrics.endBalance)} />
                <MetricCard label="End Balance (Real)" value={formatCurrency(metrics.endBalanceReal)} />
                <MetricCard label="Total Interest" value={formatCurrency(metrics.totalInterest)} />
                <MetricCard label="Total Contribution" value={formatCurrency(metrics.totalContribution)} />
                <MetricCard label="Total Events" value={formatCurrency(metrics.totalEvents)} />
                <MetricCard label="Net Delta" value={formatCurrency(metrics.delta)} />
              </div>

              <div className="mt-4 overflow-x-auto rounded-xl border border-slate-800">
                <table className="min-w-full divide-y divide-slate-800 text-sm">
                  <thead className="bg-slate-950/60 text-left text-xs uppercase tracking-wide text-slate-300">
                    <tr>
                      <th className="px-3 py-2">{periodLabel}</th>
                      <th className="px-3 py-2">Start</th>
                      <th className="px-3 py-2">Interest</th>
                      <th className="px-3 py-2">Contribution/Payment</th>
                      <th className="px-3 py-2">Event</th>
                      <th className="px-3 py-2">End</th>
                      <th className="px-3 py-2">End Real</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800 bg-slate-950/30">
                    {tableRows.map((row) => (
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
                    {tableRows.length === 0 ? (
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
                  <div className="text-xs uppercase tracking-wide text-slate-400">Average {periodLabel} Interest</div>
                  <div className="mt-1 text-lg font-semibold">
                    {formatCurrency(tableRows.length > 0 ? metrics.totalInterest / tableRows.length : 0)}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3">
                  <div className="text-xs uppercase tracking-wide text-slate-400">Average {periodLabel} Net Change</div>
                  <div className="mt-1 text-lg font-semibold">
                    {formatCurrency(tableRows.length > 0 ? metrics.delta / tableRows.length : 0)}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3">
                  <div className="text-xs uppercase tracking-wide text-slate-400">{periodLabel}s Simulated</div>
                  <div className="mt-1 text-lg font-semibold">{formatNumber(tableRows.length)}</div>
                </div>
              </div>
            </section>

            <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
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
            </section>

          </div>

          <aside className="space-y-5 xl:sticky xl:top-4 xl:self-start xl:max-h-[calc(100vh-2rem)] xl:overflow-y-auto">
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
              <div className="mb-3 flex items-center justify-between gap-3">
                <h2 className="text-lg font-medium">End Balances ({state.projectionYears}y)</h2>
                <label className="text-xs uppercase tracking-wide text-slate-400">
                  Years
                  <input
                    aria-label="Projection Years"
                    className="mt-1 w-24 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm"
                    type="number"
                    min={1}
                    value={state.projectionYears}
                    onChange={(event) =>
                      updateState((prev) => ({ ...prev, projectionYears: Math.max(1, Math.round(toNumber(event.target.value))) }))
                    }
                  />
                </label>
              </div>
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
                <li>Monthly cash-flow simulation with per-account monthly/daily compounding.</li>
                <li>Inflation fixed at 5%.</li>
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

      </div>
    </div>
  );
}

interface ValueModeFieldProps {
  label: string;
  value: number;
  mode: ConsumablesMode | BucketMode;
  onValueChange: (value: number) => void;
  onModeChange: (mode: 'amount' | 'percent_income') => void;
}

function ValueModeField({ label, value, mode, onValueChange, onModeChange }: ValueModeFieldProps) {
  const isPercent = mode === 'percent_income';

  return (
    <div>
      <label className="text-sm">
        {label}
        <div className="mt-1 grid grid-cols-[1fr_auto] gap-2">
          <input
            aria-label={label}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"
            type="number"
            step="0.01"
            value={value}
            onChange={(event) => onValueChange(toNumber(event.target.value))}
          />
          <div className="inline-flex overflow-hidden rounded-lg border border-slate-700">
            <button
              type="button"
              aria-label={`${label} Dollars`}
              className={`px-3 py-2 text-sm ${!isPercent ? 'bg-cyan-800 text-cyan-50' : 'bg-slate-900 hover:bg-slate-800'}`}
              onClick={() => onModeChange('amount')}
            >
              $
            </button>
            <button
              type="button"
              aria-label={`${label} Percent`}
              className={`px-3 py-2 text-sm ${isPercent ? 'bg-cyan-800 text-cyan-50' : 'bg-slate-900 hover:bg-slate-800'}`}
              onClick={() => onModeChange('percent_income')}
            >
              %
            </button>
          </div>
        </div>
      </label>
    </div>
  );
}

interface MetricCardProps {
  label: string;
  value: string;
}

function MetricCard({ label, value }: MetricCardProps) {
  return (
    <div className="rounded-xl flex flex-col justify-around border border-slate-800 bg-slate-950/50 p-3">
      <div className="text-xs uppercase tracking-wide text-slate-400">{label}</div>
      <div className="mt-1 text-lg font-semibold">{value}</div>
    </div>
  );
}

export default App;
