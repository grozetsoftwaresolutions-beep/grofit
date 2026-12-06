import type { SupabaseClient } from '@supabase/supabase-js';
import {
  scaleFoodNutrients,
  calculateNutritionTotals,
  FoodItemBasis,
  NutritionTotalResult,
} from '@/lib/nutrition/domain';
import { VERIFIED_FOOD_SEEDS } from '@/lib/nutrition/seed-data';
import {
  calculateStreaks,
  getLocalCalendarDate,
  DEFAULT_TIMEZONE,
} from '@/lib/habits/domain';

/**
 * STRICTLY READ-ONLY FITNESS DATABASE CONTEXT SERVICE
 * Allowed operations: SELECT only, always scoped by authenticated userId.
 * Prohibited: INSERT, UPDATE, DELETE, UPSERT, RPC mutations, or arbitrary SQL.
 */

export interface ClientCalorieSnapshot {
  bmrKcalPerDay?: number | null;
  maintenanceKcalPerDay?: number | null;
  targetKcalPerDay?: number | null;
  goal?: 'lose' | 'maintain' | 'gain' | null;
  weightKg?: number | null;
  heightCm?: number | null;
  ageYears?: number | null;
  activityLevel?: string | null;
  calculatedAt?: string | null;
}

export interface UserProfileContext {
  id: string;
  displayName: string | null;
  timezone: string;
}

export interface MaintenanceCalorieContext {
  source: 'calorie_calculator_session' | 'meal_plan_target_only' | 'not_calculated';
  bmrKcalPerDay: number | null;
  maintenanceKcalPerDay: number | null;
  goalTargetKcalPerDay: number | null;
  goal: 'lose' | 'maintain' | 'gain' | null;
  weightKg: number | null;
  heightCm: number | null;
  ageYears: number | null;
  activityLevel: string | null;
  calculatedAt: string | null;
  limitationNote: string | null;
}

export interface WorkoutPlanEntryContext {
  id: string;
  exerciseId: string;
  exerciseName: string;
  muscleGroup: string | null;
  sets: number | null;
  reps: number | null;
  videoUrl: string | null;
}

export interface WorkoutPlanDayContext {
  id: string;
  dayNumber: number;
  name: string;
  entries: WorkoutPlanEntryContext[];
}

export interface UserWorkoutPlanContext {
  id: string;
  name: string;
  sourceTemplateName: string | null;
  days: WorkoutPlanDayContext[];
}

export interface WorkoutLogContext {
  id: string;
  exerciseId: string;
  exerciseName: string;
  muscleGroup: string | null;
  loggedOn: string;
  setsCompleted: number | null;
  repsCompleted: number | null;
  externalLoad: number | null;
  externalLoadUnit: string | null;
  isBodyweight: boolean;
  notes: string | null;
}

export interface MealPlanItemContext {
  id: string;
  foodId: string;
  foodName: string;
  mealSlot: string;
  quantity: number;
  quantityUnit: string;
  energyKcal: number | null;
  proteinG: number | null;
  carbohydratesG: number | null;
  fatG: number | null;
}

export interface UserMealPlanContext {
  id: string;
  name: string;
  targetKcal: number | null;
  items: MealPlanItemContext[];
  dailyTotals: NutritionTotalResult;
}

export interface UserHabitSummaryContext {
  totalActiveHabits: number;
  completedTodayCount: number;
  todayDate: string;
  habits: Array<{
    id: string;
    name: string;
    currentStreak: number;
    bestStreak: number;
    isCompletedToday: boolean;
    recentCompletionsLast14Days: number;
  }>;
}

export interface TodayConsumptionContext {
  hasPersistentDailyLogTable: boolean;
  date: string;
  timezone: string;
  loggedEntries: Array<{
    name: string;
    calories: number;
    proteinG: number;
    carbsG: number;
    fatG: number;
    source: 'database';
  }>;
  limitationNote: string;
}

export interface ReadOnlyFitnessSnapshot {
  retrievedAtIso: string;
  todayLocalDate: string;
  profile: UserProfileContext | null;
  calories: MaintenanceCalorieContext;
  workoutPlans: UserWorkoutPlanContext[];
  recentWorkoutLogs: WorkoutLogContext[];
  mealPlans: UserMealPlanContext[];
  habits: UserHabitSummaryContext;
  todayConsumption: TodayConsumptionContext;
  catalogueSampleCount: number;
}

export async function getAuthenticatedUserProfile(
  supabase: SupabaseClient,
  userId: string
): Promise<UserProfileContext | null> {
  const { data, error } = await supabase
    .from('profiles')
    .select('id, display_name, timezone')
    .eq('id', userId)
    .maybeSingle();

  if (error || !data) {
    return {
      id: userId,
      displayName: null,
      timezone: DEFAULT_TIMEZONE,
    };
  }

  return {
    id: data.id,
    displayName: data.display_name ?? null,
    timezone: data.timezone || DEFAULT_TIMEZONE,
  };
}

export async function getUserMaintenanceCalories(
  supabase: SupabaseClient,
  userId: string,
  clientCalcSnapshot?: ClientCalorieSnapshot | null
): Promise<MaintenanceCalorieContext> {
  // Check if user has a target_kcal saved on their most recently updated meal plan in Supabase
  const { data: latestMealPlan } = await supabase
    .from('meal_plans')
    .select('target_kcal')
    .eq('user_id', userId)
    .not('target_kcal', 'is', null)
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  const dbMealPlanTarget =
    latestMealPlan?.target_kcal !== null && latestMealPlan?.target_kcal !== undefined
      ? Number(latestMealPlan.target_kcal)
      : null;

  const hasClientMaintenance =
    typeof clientCalcSnapshot?.maintenanceKcalPerDay === 'number' &&
    Number.isFinite(clientCalcSnapshot.maintenanceKcalPerDay) &&
    clientCalcSnapshot.maintenanceKcalPerDay > 0;

  if (hasClientMaintenance && clientCalcSnapshot) {
    return {
      source: 'calorie_calculator_session',
      bmrKcalPerDay:
        typeof clientCalcSnapshot.bmrKcalPerDay === 'number'
          ? clientCalcSnapshot.bmrKcalPerDay
          : null,
      maintenanceKcalPerDay: clientCalcSnapshot.maintenanceKcalPerDay ?? null,
      goalTargetKcalPerDay:
        typeof clientCalcSnapshot.targetKcalPerDay === 'number'
          ? clientCalcSnapshot.targetKcalPerDay
          : dbMealPlanTarget,
      goal: clientCalcSnapshot.goal ?? null,
      weightKg:
        typeof clientCalcSnapshot.weightKg === 'number' ? clientCalcSnapshot.weightKg : null,
      heightCm:
        typeof clientCalcSnapshot.heightCm === 'number' ? clientCalcSnapshot.heightCm : null,
      ageYears:
        typeof clientCalcSnapshot.ageYears === 'number' ? clientCalcSnapshot.ageYears : null,
      activityLevel: clientCalcSnapshot.activityLevel ?? null,
      calculatedAt: clientCalcSnapshot.calculatedAt ?? null,
      limitationNote:
        'Maintenance (TDEE) is retrieved from your saved Calorie Calculator result on this device because the Calorie Calculator does not persist TDEE directly to Supabase.',
    };
  }

  if (dbMealPlanTarget !== null) {
    return {
      source: 'meal_plan_target_only',
      bmrKcalPerDay: null,
      maintenanceKcalPerDay: null,
      goalTargetKcalPerDay: dbMealPlanTarget,
      goal: null,
      weightKg: null,
      heightCm: null,
      ageYears: null,
      activityLevel: null,
      calculatedAt: null,
      limitationNote:
        'A meal plan target calorie value is saved in your database, but maintenance calories (TDEE) have not been calculated/saved yet. Run the Calorie Calculator once to enable exact maintenance comparisons.',
    };
  }

  return {
    source: 'not_calculated',
    bmrKcalPerDay: null,
    maintenanceKcalPerDay: null,
    goalTargetKcalPerDay: null,
    goal: null,
    weightKg: null,
    heightCm: null,
    ageYears: null,
    activityLevel: null,
    calculatedAt: null,
    limitationNote:
      'No saved maintenance calories (TDEE) or calorie target were found. Please run the Calorie Calculator in the app so I can compare your intake against your personalized maintenance.',
  };
}

export async function getUserWorkoutPlan(
  supabase: SupabaseClient,
  userId: string
): Promise<UserWorkoutPlanContext[]> {
  const { data: plans, error: planErr } = await supabase
    .from('workout_plans')
    .select('id, name, source_template_name_snapshot')
    .eq('user_id', userId)
    .order('updated_at', { ascending: false })
    .limit(3);

  if (planErr || !plans || plans.length === 0) {
    return [];
  }

  const planIds = plans.map((p) => p.id);

  const { data: days } = await supabase
    .from('workout_plan_days')
    .select('id, workout_plan_id, day_number, name, sort_order')
    .in('workout_plan_id', planIds)
    .eq('user_id', userId)
    .order('sort_order', { ascending: true });

  const dayIds = (days || []).map((d) => d.id);

  interface EntryRow {
    id: string;
    workout_plan_day_id: string;
    exercise_id: string;
    exercise_name_snapshot: string;
    sets: number | null;
    reps: number | null;
    video_url: string | null;
    sort_order: number;
    exercises: { muscle_group: string | null } | null;
  }

  let entries: EntryRow[] = [];
  if (dayIds.length > 0) {
    const { data: entriesData } = await supabase
      .from('workout_plan_entries')
      .select(
        'id, workout_plan_day_id, exercise_id, exercise_name_snapshot, sets, reps, video_url, sort_order, exercises(muscle_group)'
      )
      .in('workout_plan_day_id', dayIds)
      .eq('user_id', userId)
      .order('sort_order', { ascending: true });
    entries = (entriesData as unknown as EntryRow[]) || [];
  }

  return plans.map((plan) => {
    const planDays = (days || [])
      .filter((d) => d.workout_plan_id === plan.id)
      .map((d) => ({
        id: d.id,
        dayNumber: d.day_number,
        name: d.name,
        entries: entries
          .filter((e) => e.workout_plan_day_id === d.id)
          .map((e) => ({
            id: e.id,
            exerciseId: e.exercise_id,
            exerciseName: e.exercise_name_snapshot,
            muscleGroup: e.exercises?.muscle_group ?? null,
            sets: e.sets,
            reps: e.reps,
            videoUrl: e.video_url,
          })),
      }));

    return {
      id: plan.id,
      name: plan.name,
      sourceTemplateName: plan.source_template_name_snapshot ?? null,
      days: planDays,
    };
  });
}

export async function getRecentWorkoutLogs(
  supabase: SupabaseClient,
  userId: string,
  limit = 60
): Promise<WorkoutLogContext[]> {
  const safeLimit = Math.min(Math.max(1, limit), 120);
  const { data, error } = await supabase
    .from('workout_logs')
    .select(
      'id, exercise_id, logged_on, sets_completed, reps_completed, external_load, external_load_unit, is_bodyweight, notes, exercises:exercise_id(name, muscle_group)'
    )
    .eq('user_id', userId)
    .order('logged_on', { ascending: false })
    .limit(safeLimit);

  if (error || !data) return [];

  interface LogRow {
    id: string;
    exercise_id: string;
    logged_on: string;
    sets_completed: number | null;
    reps_completed: number | null;
    external_load: number | string | null;
    external_load_unit: string | null;
    is_bodyweight: boolean;
    notes: string | null;
    exercises: { name?: string; muscle_group?: string | null } | null;
  }

  return (data as unknown as LogRow[]).map((r) => ({
    id: r.id,
    exerciseId: r.exercise_id,
    exerciseName: r.exercises?.name || 'Exercise',
    muscleGroup: r.exercises?.muscle_group ?? null,
    loggedOn: r.logged_on,
    setsCompleted: r.sets_completed,
    repsCompleted: r.reps_completed,
    externalLoad: r.external_load !== null ? Number(r.external_load) : null,
    externalLoadUnit: r.external_load_unit,
    isBodyweight: Boolean(r.is_bodyweight),
    notes: r.notes,
  }));
}

export async function getUserMealPlan(
  supabase: SupabaseClient,
  userId: string
): Promise<UserMealPlanContext[]> {
  const { data: plans, error: planErr } = await supabase
    .from('meal_plans')
    .select('id, name, target_kcal')
    .eq('user_id', userId)
    .order('updated_at', { ascending: false })
    .limit(3);

  if (planErr || !plans || plans.length === 0) return [];

  const planIds = plans.map((p) => p.id);
  const { data: itemsData } = await supabase
    .from('meal_plan_items')
    .select('id, meal_plan_id, food_id, meal_slot, quantity, quantity_unit, sort_order, foods(*)')
    .in('meal_plan_id', planIds)
    .eq('user_id', userId)
    .order('sort_order', { ascending: true });

  interface MealItemRow {
    id: string;
    meal_plan_id: string;
    food_id: string;
    meal_slot: string;
    quantity: number | string;
    quantity_unit: string;
    foods: Record<string, unknown> | null;
  }

  const rows = (itemsData as unknown as MealItemRow[]) || [];

  return plans.map((plan) => {
    const planRows = rows.filter((r) => r.meal_plan_id === plan.id);
    const scaledItems: ReturnType<typeof scaleFoodNutrients>[] = [];
    const mappedItems: MealPlanItemContext[] = [];

    for (const row of planRows) {
      const f = row.foods;
      const seedFallback = VERIFIED_FOOD_SEEDS.find((s) => s.id === row.food_id);
      const basis: FoodItemBasis = f
        ? {
            id: String(f.id || row.food_id),
            name: String(f.name || seedFallback?.name || 'Food'),
            category: String(f.category || seedFallback?.category || 'other'),
            referenceQuantity: Number(f.reference_quantity ?? 100),
            referenceUnit: String(f.reference_unit ?? 'g'),
            energyKcal: f.energy_kcal !== null && f.energy_kcal !== undefined ? Number(f.energy_kcal) : null,
            proteinG: f.protein_g !== null && f.protein_g !== undefined ? Number(f.protein_g) : null,
            carbohydratesG:
              f.carbohydrates_g !== null && f.carbohydrates_g !== undefined
                ? Number(f.carbohydrates_g)
                : null,
            fatG: f.fat_g !== null && f.fat_g !== undefined ? Number(f.fat_g) : null,
            fibreG: f.fibre_g !== null && f.fibre_g !== undefined ? Number(f.fibre_g) : null,
            matchStatus: (f.match_status as FoodItemBasis['matchStatus']) || 'exact',
            valueMethod: (f.value_method as FoodItemBasis['valueMethod']) || 'source',
          }
        : seedFallback
          ? {
              id: seedFallback.id,
              name: seedFallback.name,
              category: seedFallback.category,
              referenceQuantity: seedFallback.referenceQuantity,
              referenceUnit: seedFallback.referenceUnit,
              energyKcal: seedFallback.energyKcal,
              proteinG: seedFallback.proteinG,
              carbohydratesG: seedFallback.carbohydratesG,
              fatG: seedFallback.fatG,
              fibreG: seedFallback.fibreG,
              matchStatus: seedFallback.matchStatus,
              valueMethod: seedFallback.valueMethod,
            }
          : {
              id: row.food_id,
              name: 'Food Item',
              category: 'other',
              referenceQuantity: 100,
              referenceUnit: row.quantity_unit,
              energyKcal: null,
              proteinG: null,
              carbohydratesG: null,
              fatG: null,
              fibreG: null,
            };

      const scaled = scaleFoodNutrients(basis, Number(row.quantity), row.quantity_unit);
      scaledItems.push(scaled);
      mappedItems.push({
        id: row.id,
        foodId: row.food_id,
        foodName: basis.name,
        mealSlot: row.meal_slot,
        quantity: Number(row.quantity),
        quantityUnit: row.quantity_unit,
        energyKcal: scaled.success ? scaled.data.energyKcal : null,
        proteinG: scaled.success ? scaled.data.proteinG : null,
        carbohydratesG: scaled.success ? scaled.data.carbohydratesG : null,
        fatG: scaled.success ? scaled.data.fatG : null,
      });
    }

    const validScaled = scaledItems
      .filter((s): s is Extract<typeof s, { success: true }> => s.success)
      .map((s) => s.data);

    return {
      id: plan.id,
      name: plan.name,
      targetKcal: plan.target_kcal !== null ? Number(plan.target_kcal) : null,
      items: mappedItems,
      dailyTotals: calculateNutritionTotals(validScaled),
    };
  });
}

export async function getFoodNutritionDetails(
  supabase: SupabaseClient,
  searchTerm?: string
): Promise<FoodItemBasis[]> {
  let query = supabase
    .from('foods')
    .select(
      'id, name, category, food_form, reference_quantity, reference_unit, energy_kcal, protein_g, carbohydrates_g, fat_g, fibre_g, source_name, source_record_id, source_reference, match_status, value_method'
    )
    .eq('is_active', true)
    .limit(50);

  if (searchTerm && searchTerm.trim()) {
    query = query.ilike('name', `%${searchTerm.trim()}%`);
  }

  const { data } = await query;
  const dbFoods: FoodItemBasis[] = (data || []).map((f) => ({
    id: f.id,
    name: f.name,
    category: f.category,
    foodForm: f.food_form,
    referenceQuantity: Number(f.reference_quantity),
    referenceUnit: f.reference_unit,
    energyKcal: f.energy_kcal !== null ? Number(f.energy_kcal) : null,
    proteinG: f.protein_g !== null ? Number(f.protein_g) : null,
    carbohydratesG: f.carbohydrates_g !== null ? Number(f.carbohydrates_g) : null,
    fatG: f.fat_g !== null ? Number(f.fat_g) : null,
    fibreG: f.fibre_g !== null ? Number(f.fibre_g) : null,
    sourceName: f.source_name,
    sourceRecordId: f.source_record_id,
    sourceReference: f.source_reference,
    matchStatus: f.match_status,
    valueMethod: f.value_method,
  }));

  const seen = new Set(dbFoods.map((f) => f.id));
  const lowerTerm = searchTerm?.trim().toLowerCase() || '';
  for (const s of VERIFIED_FOOD_SEEDS) {
    if (!seen.has(s.id) && s.isActive) {
      if (!lowerTerm || s.name.toLowerCase().includes(lowerTerm)) {
        dbFoods.push({
          id: s.id,
          name: s.name,
          category: s.category,
          foodForm: s.foodForm,
          referenceQuantity: s.referenceQuantity,
          referenceUnit: s.referenceUnit,
          energyKcal: s.energyKcal,
          proteinG: s.proteinG,
          carbohydratesG: s.carbohydratesG,
          fatG: s.fatG,
          fibreG: s.fibreG,
          sourceName: s.sourceName,
          sourceRecordId: s.sourceRecordId,
          sourceReference: s.sourceReference,
          matchStatus: s.matchStatus,
          valueMethod: s.valueMethod,
        });
      }
    }
  }

  return dbFoods.slice(0, 50);
}

export async function getTodayFoodConsumption(
  _supabase: SupabaseClient,
  _userId: string,
  dateStr: string,
  timezone: string
): Promise<TodayConsumptionContext> {
  // GroFit stores reusable meal_plans templates, not a persistent daily intake log table.
  // We report this transparently so the AI never falsely claims session items were saved to Supabase.
  return {
    hasPersistentDailyLogTable: false,
    date: dateStr,
    timezone,
    loggedEntries: [],
    limitationNote:
      'GroFit currently stores reusable Meal Plans rather than a persistent daily food intake log table. Foods you report in this chat are tracked accurately for your active session balance only.',
  };
}

export async function getUserHabitSummary(
  supabase: SupabaseClient,
  userId: string,
  timezone: string
): Promise<UserHabitSummaryContext> {
  const todayStr = getLocalCalendarDate(new Date(), timezone);

  const { data: habits } = await supabase
    .from('habits')
    .select('id, name, is_active')
    .eq('user_id', userId)
    .eq('is_active', true)
    .order('created_at', { ascending: true })
    .limit(30);

  if (!habits || habits.length === 0) {
    return {
      totalActiveHabits: 0,
      completedTodayCount: 0,
      todayDate: todayStr,
      habits: [],
    };
  }

  const { data: logs } = await supabase
    .from('habit_logs')
    .select('habit_id, completed_on')
    .eq('user_id', userId)
    .order('completed_on', { ascending: false })
    .limit(400);

  const logsByHabit = new Map<string, string[]>();
  for (const l of logs || []) {
    const arr = logsByHabit.get(l.habit_id) || [];
    arr.push(l.completed_on);
    logsByHabit.set(l.habit_id, arr);
  }

  // Compute 14-day cutoff date in user's timezone
  const cutoffDate = new Date();
  cutoffDate.setDate(cutoffDate.getDate() - 14);
  const cutoffStr = getLocalCalendarDate(cutoffDate, timezone);

  let completedTodayCount = 0;
  const summaries = habits.map((h) => {
    const dates = logsByHabit.get(h.id) || [];
    const { currentStreak, bestStreak } = calculateStreaks(dates, todayStr);
    const isCompletedToday = dates.includes(todayStr);
    if (isCompletedToday) completedTodayCount += 1;
    const recent14 = dates.filter((d) => d >= cutoffStr && d <= todayStr).length;

    return {
      id: h.id,
      name: h.name,
      currentStreak,
      bestStreak,
      isCompletedToday,
      recentCompletionsLast14Days: recent14,
    };
  });

  return {
    totalActiveHabits: habits.length,
    completedTodayCount,
    todayDate: todayStr,
    habits: summaries,
  };
}

export async function gatherReadOnlyFitnessSnapshot(
  supabase: SupabaseClient,
  userId: string,
  clientCalcSnapshot?: ClientCalorieSnapshot | null
): Promise<ReadOnlyFitnessSnapshot> {
  const profile = await getAuthenticatedUserProfile(supabase, userId);
  const timezone = profile?.timezone || DEFAULT_TIMEZONE;
  const todayLocalDate = getLocalCalendarDate(new Date(), timezone);

  const [calories, workoutPlans, recentWorkoutLogs, mealPlans, habits, todayConsumption] =
    await Promise.all([
      getUserMaintenanceCalories(supabase, userId, clientCalcSnapshot),
      getUserWorkoutPlan(supabase, userId),
      getRecentWorkoutLogs(supabase, userId, 60),
      getUserMealPlan(supabase, userId),
      getUserHabitSummary(supabase, userId, timezone),
      getTodayFoodConsumption(supabase, userId, todayLocalDate, timezone),
    ]);

  return {
    retrievedAtIso: new Date().toISOString(),
    todayLocalDate,
    profile,
    calories,
    workoutPlans,
    recentWorkoutLogs,
    mealPlans,
    habits,
    todayConsumption,
    catalogueSampleCount: VERIFIED_FOOD_SEEDS.length,
  };
}
