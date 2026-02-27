import { createDefaultPlannerState } from './defaults';
import type { PlannerState } from './types';

const STORAGE_KEY = 'wealth-trajectory-planner:v1';
const SCHEMA_VERSION = 1;

interface PersistedEnvelope {
  schemaVersion: number;
  savedAt: string;
  state: PlannerState;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const isPlannerState = (value: unknown): value is PlannerState => {
  if (!isObject(value)) {
    return false;
  }

  if (!Array.isArray(value.accounts) || !Array.isArray(value.events)) {
    return false;
  }

  return true;
};

export const getStorageKey = (): string => STORAGE_KEY;

export const loadPlannerState = (): PlannerState => {
  const fallback = createDefaultPlannerState();

  try {
    const raw = localStorage.getItem(STORAGE_KEY);

    if (!raw) {
      return fallback;
    }

    const parsed = JSON.parse(raw) as PersistedEnvelope;

    if (!isObject(parsed) || parsed.schemaVersion !== SCHEMA_VERSION || !isPlannerState(parsed.state)) {
      return fallback;
    }

    return parsed.state;
  } catch {
    return fallback;
  }
};

export const savePlannerState = (state: PlannerState): void => {
  const payload: PersistedEnvelope = {
    schemaVersion: SCHEMA_VERSION,
    savedAt: new Date().toISOString(),
    state,
  };

  localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
};

export const exportPlannerState = (state: PlannerState): string =>
  JSON.stringify(
    {
      schemaVersion: SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      state,
    },
    null,
    2,
  );

export const importPlannerState = (raw: string): PlannerState => {
  const parsed = JSON.parse(raw) as { schemaVersion?: number; state?: unknown };

  if (!isObject(parsed) || parsed.schemaVersion !== SCHEMA_VERSION || !isPlannerState(parsed.state)) {
    throw new Error('Invalid planner JSON schema.');
  }

  return parsed.state;
};
