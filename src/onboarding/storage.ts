export const ONBOARDING_STORAGE_KEY = 'wealth-trajectory-planner:onboarding:v1';
export const TERMS_VERSION = '2026-03-02' as const;

export type TourStatus = 'not_started' | 'skipped' | 'completed';

export interface OnboardingState {
  termsVersion: typeof TERMS_VERSION;
  termsAcceptedAt?: string;
  tourStatus: TourStatus;
  tourStartedAt?: string;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const normalizeDate = (value: unknown): string | undefined => {
  if (typeof value !== 'string') {
    return undefined;
  }

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return undefined;
  }

  return parsed.toISOString();
};

const normalizeTourStatus = (value: unknown): TourStatus => {
  if (value === 'completed' || value === 'skipped' || value === 'not_started') {
    return value;
  }

  return 'not_started';
};

export const createDefaultOnboardingState = (): OnboardingState => ({
  termsVersion: TERMS_VERSION,
  termsAcceptedAt: undefined,
  tourStatus: 'not_started',
  tourStartedAt: undefined,
});

const normalizeOnboardingState = (value: unknown): OnboardingState => {
  if (!isObject(value)) {
    return createDefaultOnboardingState();
  }

  const termsAcceptedAt = normalizeDate(value.termsAcceptedAt);

  return {
    termsVersion: TERMS_VERSION,
    termsAcceptedAt,
    tourStatus: normalizeTourStatus(value.tourStatus),
    tourStartedAt: normalizeDate(value.tourStartedAt),
  };
};

export const loadOnboardingState = (): OnboardingState => {
  try {
    const raw = localStorage.getItem(ONBOARDING_STORAGE_KEY);
    if (!raw) {
      return createDefaultOnboardingState();
    }

    return normalizeOnboardingState(JSON.parse(raw));
  } catch {
    return createDefaultOnboardingState();
  }
};

export const saveOnboardingState = (state: OnboardingState): void => {
  localStorage.setItem(ONBOARDING_STORAGE_KEY, JSON.stringify(state));
};

export const shouldShowTerms = (state: OnboardingState): boolean => !state.termsAcceptedAt;

export const shouldAutoStartTour = (state: OnboardingState): boolean => !shouldShowTerms(state) && state.tourStatus === 'not_started';

export const ensureGrandfathering = (hasPlannerData: boolean): OnboardingState => {
  const current = loadOnboardingState();

  const onboardingExists = localStorage.getItem(ONBOARDING_STORAGE_KEY) !== null;
  if (onboardingExists) {
    return current;
  }

  if (!hasPlannerData) {
    return current;
  }

  const grandfathered: OnboardingState = {
    termsVersion: TERMS_VERSION,
    termsAcceptedAt: new Date().toISOString(),
    tourStatus: 'skipped',
    tourStartedAt: undefined,
  };

  saveOnboardingState(grandfathered);
  return grandfathered;
};
