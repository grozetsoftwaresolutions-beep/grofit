'use client';

import type { ClientCalorieSnapshot } from './readonly-context';

export const CALORIE_CALC_STORAGE_KEY = 'grofit_calorie_calc_snapshot_v1';
export const OPEN_AI_COACH_EVENT = 'grofit:open-ai-coach';

export interface OpenAiCoachEventDetail {
  prompt: string;
  pageContext?: string;
}

export function saveClientCalorieSnapshot(snapshot: ClientCalorieSnapshot): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CALORIE_CALC_STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignore storage quota / private browsing errors
  }
}

export function loadClientCalorieSnapshot(): ClientCalorieSnapshot | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(CALORIE_CALC_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ClientCalorieSnapshot;
    if (
      parsed &&
      typeof parsed === 'object' &&
      typeof parsed.maintenanceKcalPerDay === 'number' &&
      parsed.maintenanceKcalPerDay > 0
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function openAiCoachWithPrompt(prompt: string, pageContext?: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<OpenAiCoachEventDetail>(OPEN_AI_COACH_EVENT, {
      detail: { prompt, pageContext },
    })
  );
}
