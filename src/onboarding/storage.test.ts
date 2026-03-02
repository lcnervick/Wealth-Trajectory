import { describe, expect, it, beforeEach, vi } from 'vitest';
import {
  ONBOARDING_STORAGE_KEY,
  TERMS_VERSION,
  createDefaultOnboardingState,
  ensureGrandfathering,
  loadOnboardingState,
  saveOnboardingState,
  shouldAutoStartTour,
  shouldShowTerms,
} from './storage';

describe('onboarding storage', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useRealTimers();
  });

  it('shows terms for new users', () => {
    const state = loadOnboardingState();
    expect(shouldShowTerms(state)).toBe(true);
    expect(shouldAutoStartTour(state)).toBe(false);
  });

  it('grandfathers existing users with planner data', () => {
    const state = ensureGrandfathering(true);
    expect(state.termsVersion).toBe(TERMS_VERSION);
    expect(state.termsAcceptedAt).toBeDefined();
    expect(state.tourStatus).toBe('skipped');
    expect(shouldShowTerms(state)).toBe(false);
    expect(shouldAutoStartTour(state)).toBe(false);
  });

  it('persists accepted terms and not_started tour for auto-start', () => {
    const next = {
      termsVersion: TERMS_VERSION,
      termsAcceptedAt: new Date('2026-03-02T10:00:00Z').toISOString(),
      tourStatus: 'not_started' as const,
      tourStartedAt: undefined,
    };

    saveOnboardingState(next);
    const loaded = loadOnboardingState();

    expect(loaded).toEqual(next);
    expect(shouldShowTerms(loaded)).toBe(false);
    expect(shouldAutoStartTour(loaded)).toBe(true);
  });

  it('keeps skipped/completed statuses as non-auto-start', () => {
    const skipped = {
      ...createDefaultOnboardingState(),
      termsAcceptedAt: new Date().toISOString(),
      tourStatus: 'skipped' as const,
    };
    saveOnboardingState(skipped);
    expect(shouldAutoStartTour(loadOnboardingState())).toBe(false);

    const completed = {
      ...skipped,
      tourStatus: 'completed' as const,
    };
    saveOnboardingState(completed);
    expect(shouldAutoStartTour(loadOnboardingState())).toBe(false);
  });

  it('does not overwrite existing onboarding on grandfather check', () => {
    const existing = {
      termsVersion: TERMS_VERSION,
      termsAcceptedAt: new Date('2026-03-02T10:00:00Z').toISOString(),
      tourStatus: 'completed' as const,
      tourStartedAt: new Date('2026-03-02T10:01:00Z').toISOString(),
    };

    localStorage.setItem(ONBOARDING_STORAGE_KEY, JSON.stringify(existing));
    const loaded = ensureGrandfathering(true);

    expect(loaded).toEqual(existing);
  });
});
