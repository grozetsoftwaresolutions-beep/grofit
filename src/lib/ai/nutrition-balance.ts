const DEFAULT_TIMEZONE = 'Asia/Kolkata';

function formatLocalDate(date: Date, timezone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: DEFAULT_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  }
}

export type FoodEntrySource = 'database' | 'conversation' | 'meal_photo';

export interface ConsumedFoodItem {
  id: string;
  name: string;
  normalizedName: string;
  date: string; // YYYY-MM-DD in user's local timezone
  mealSlot?: string;
  quantityLabel?: string;
  caloriesKcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  source: FoodEntrySource;
  isEstimate: boolean;
  confidence?: 'high' | 'medium' | 'low';
}

export type MaintenanceBalanceStatus =
  | 'deficit'
  | 'approx_maintenance'
  | 'surplus'
  | 'unknown';

export interface DailyCalorieBalanceResult {
  date: string;
  itemCount: number;
  totalCaloriesKcal: number;
  totalProteinG: number;
  totalCarbsG: number;
  totalFatG: number;
  maintenanceKcalPerDay: number | null;
  differenceFromMaintenance: number | null;
  maintenanceStatus: MaintenanceBalanceStatus;
  goalTargetKcalPerDay: number | null;
  remainingAgainstGoal: number | null;
  items: ConsumedFoodItem[];
  hasSessionOnlyEstimates: boolean;
}

export const MAINTENANCE_TOLERANCE_KCAL = 100;

export function normalizeFoodName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Resolves a natural date phrase ('today', 'yesterday', 'YYYY-MM-DD') in the user's timezone.
 */
export function resolveLocalDatePhrase(phrase?: string, timezone = DEFAULT_TIMEZONE): string {
  const now = new Date();
  const today = formatLocalDate(now, timezone);
  if (!phrase) return today;

  const lower = phrase.trim().toLowerCase();
  if (lower === 'today') return today;

  if (lower === 'yesterday') {
    const y = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    return formatLocalDate(y, timezone);
  }

  if (/^\d{4}-\d{2}-\d{2}$/.test(lower)) {
    return lower;
  }

  return today;
}

/**
 * Deduplicates consumed food items for a given date so database-backed items and
 * conversation/photo items representing the same meal/food are never double-counted.
 */
export function deduplicateConsumedItems(
  items: ConsumedFoodItem[],
  targetDate: string
): ConsumedFoodItem[] {
  const filtered = items.filter((item) => item.date === targetDate);
  const result: ConsumedFoodItem[] = [];
  const seenKeys = new Set<string>();

  // Prioritize database records first, then conversation/photo
  const sorted = [...filtered].sort((a, b) => {
    if (a.source === 'database' && b.source !== 'database') return -1;
    if (a.source !== 'database' && b.source === 'database') return 1;
    return 0;
  });

  for (const item of sorted) {
    const norm = normalizeFoodName(item.name);
    const slot = (item.mealSlot || 'unspecified').toLowerCase();
    const dedupKey = `${item.date}|${slot}|${norm}`;
    const looseKey = `${item.date}|${norm}|${Math.round(item.caloriesKcal)}`;

    if (seenKeys.has(dedupKey) || seenKeys.has(looseKey)) {
      continue;
    }

    seenKeys.add(dedupKey);
    seenKeys.add(looseKey);
    result.push({ ...item, normalizedName: norm });
  }

  return result;
}

/**
 * Deterministic daily calorie & macro balance calculator.
 * Never mixes up Maintenance (TDEE) with Goal Calorie Target.
 */
export function calculateDailyCalorieBalance(params: {
  date: string;
  items: ConsumedFoodItem[];
  maintenanceKcalPerDay: number | null;
  goalTargetKcalPerDay: number | null;
}): DailyCalorieBalanceResult {
  const deduped = deduplicateConsumedItems(params.items, params.date);

  let totalCalories = 0;
  let totalProtein = 0;
  let totalCarbs = 0;
  let totalFat = 0;
  let hasSessionOnly = false;

  for (const item of deduped) {
    if (Number.isFinite(item.caloriesKcal) && item.caloriesKcal >= 0) {
      totalCalories += item.caloriesKcal;
    }
    if (Number.isFinite(item.proteinG) && item.proteinG >= 0) {
      totalProtein += item.proteinG;
    }
    if (Number.isFinite(item.carbsG) && item.carbsG >= 0) {
      totalCarbs += item.carbsG;
    }
    if (Number.isFinite(item.fatG) && item.fatG >= 0) {
      totalFat += item.fatG;
    }
    if (item.source !== 'database') {
      hasSessionOnly = true;
    }
  }

  const totalCaloriesKcal = Math.round(totalCalories);
  const totalProteinG = Math.round(totalProtein * 10) / 10;
  const totalCarbsG = Math.round(totalCarbs * 10) / 10;
  const totalFatG = Math.round(totalFat * 10) / 10;

  const maint =
    typeof params.maintenanceKcalPerDay === 'number' &&
    Number.isFinite(params.maintenanceKcalPerDay) &&
    params.maintenanceKcalPerDay > 0
      ? Math.round(params.maintenanceKcalPerDay)
      : null;

  const target =
    typeof params.goalTargetKcalPerDay === 'number' &&
    Number.isFinite(params.goalTargetKcalPerDay) &&
    params.goalTargetKcalPerDay > 0
      ? Math.round(params.goalTargetKcalPerDay)
      : null;

  let differenceFromMaintenance: number | null = null;
  let maintenanceStatus: MaintenanceBalanceStatus = 'unknown';

  if (maint !== null) {
    differenceFromMaintenance = totalCaloriesKcal - maint;
    if (differenceFromMaintenance < -MAINTENANCE_TOLERANCE_KCAL) {
      maintenanceStatus = 'deficit';
    } else if (differenceFromMaintenance > MAINTENANCE_TOLERANCE_KCAL) {
      maintenanceStatus = 'surplus';
    } else {
      maintenanceStatus = 'approx_maintenance';
    }
  }

  const remainingAgainstGoal = target !== null ? target - totalCaloriesKcal : null;

  return {
    date: params.date,
    itemCount: deduped.length,
    totalCaloriesKcal,
    totalProteinG,
    totalCarbsG,
    totalFatG,
    maintenanceKcalPerDay: maint,
    differenceFromMaintenance,
    maintenanceStatus,
    goalTargetKcalPerDay: target,
    remainingAgainstGoal,
    items: deduped,
    hasSessionOnlyEstimates: hasSessionOnly,
  };
}
