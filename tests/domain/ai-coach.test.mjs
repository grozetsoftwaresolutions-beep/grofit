import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  GROQ_MODELS,
  DEFAULT_CHAT_MODEL,
  CHAT_MODEL_CATALOGUE,
  resolveChatModel,
} from '../../src/lib/ai/groq-config.ts';
import {
  calculateDailyCalorieBalance,
  deduplicateConsumedItems,
  resolveLocalDatePhrase,
} from '../../src/lib/ai/nutrition-balance.ts';
import { analyzeTrainingProgress } from '../../src/lib/ai/training-intelligence.ts';
import {
  checkUserRateLimit,
  isAllowedAudioMime,
  isAllowedImageMime,
  safeErrorMessage,
} from '../../src/lib/ai/security.ts';

test('Groq model configuration & capability guards', () => {
  assert.equal(DEFAULT_CHAT_MODEL, 'openai/gpt-oss-120b');
  assert.equal(GROQ_MODELS.PRIMARY, 'openai/gpt-oss-120b');
  assert.equal(GROQ_MODELS.SECONDARY, 'qwen/qwen3.8-27b');
  assert.equal(GROQ_MODELS.FALLBACK, 'openai/gpt-oss-20b');
  assert.equal(GROQ_MODELS.TRANSCRIPTION, 'whisper-large-v3-turbo');

  assert.equal(CHAT_MODEL_CATALOGUE[GROQ_MODELS.PRIMARY].supportsBrowserSearch, true);
  assert.equal(CHAT_MODEL_CATALOGUE[GROQ_MODELS.SECONDARY].supportsBrowserSearch, false);
  assert.equal(CHAT_MODEL_CATALOGUE[GROQ_MODELS.SECONDARY].supportsVision, true);
  assert.equal(resolveChatModel('unknown-model').id, GROQ_MODELS.PRIMARY);
});

test('External research trigger detection in groq-client', () => {
  const clientSrc = readFileSync(
    resolve(process.cwd(), 'src/lib/ai/groq-client.ts'),
    'utf8'
  );
  assert.equal(clientSrc.includes("type: 'browser_search'"), true);
  assert.equal(clientSrc.includes('needsExternalResearch'), true);
});

test('Deterministic daily calorie balance separates maintenance and goal target', () => {
  const date = '2026-12-06';
  const result = calculateDailyCalorieBalance({
    date,
    maintenanceKcalPerDay: 2400,
    goalTargetKcalPerDay: 1900,
    items: [
      {
        id: '1',
        name: '3 Idlis and Sambar',
        normalizedName: '3 idlis and sambar',
        date,
        mealSlot: 'breakfast',
        caloriesKcal: 450,
        proteinG: 14,
        carbsG: 80,
        fatG: 6,
        source: 'conversation',
        isEstimate: true,
      },
      {
        id: '2',
        name: 'Chicken Rice Bowl',
        normalizedName: 'chicken rice bowl',
        date,
        mealSlot: 'lunch',
        caloriesKcal: 1250,
        proteinG: 65,
        carbsG: 140,
        fatG: 35,
        source: 'conversation',
        isEstimate: true,
      },
    ],
  });

  assert.equal(result.totalCaloriesKcal, 1700);
  assert.equal(result.maintenanceKcalPerDay, 2400);
  assert.equal(result.differenceFromMaintenance, -700);
  assert.equal(result.maintenanceStatus, 'deficit');
  assert.equal(result.goalTargetKcalPerDay, 1900);
  assert.equal(result.remainingAgainstGoal, 200);
});

test('Deduplication prevents double-counting and isolates dates', () => {
  const today = '2026-12-06';
  const yesterday = '2026-12-05';
  const deduped = deduplicateConsumedItems(
    [
      {
        id: 'db-1',
        name: '3 Idlis',
        normalizedName: '3 idlis',
        date: today,
        mealSlot: 'breakfast',
        caloriesKcal: 300,
        proteinG: 9,
        carbsG: 60,
        fatG: 2,
        source: 'database',
        isEstimate: false,
      },
      {
        id: 'chat-dup',
        name: '3 Idlis',
        normalizedName: '3 idlis',
        date: today,
        mealSlot: 'breakfast',
        caloriesKcal: 310,
        proteinG: 9,
        carbsG: 60,
        fatG: 2,
        source: 'conversation',
        isEstimate: true,
      },
      {
        id: 'yest-1',
        name: 'Chicken Biryani',
        normalizedName: 'chicken biryani',
        date: yesterday,
        mealSlot: 'lunch',
        caloriesKcal: 700,
        proteinG: 30,
        carbsG: 80,
        fatG: 25,
        source: 'conversation',
        isEstimate: true,
      },
    ],
    today
  );

  assert.equal(deduped.length, 1);
  assert.equal(deduped[0].source, 'database');
  assert.match(resolveLocalDatePhrase('today', 'Asia/Kolkata'), /^\d{4}-\d{2}-\d{2}$/);
});

test('Plateau detection requires >= 3 sessions and detects stagnation', () => {
  const insufficient = analyzeTrainingProgress([
    {
      id: '1',
      exerciseId: 'ex-1',
      exerciseName: 'Bench Press',
      muscleGroup: 'Chest',
      loggedOn: '2026-12-01',
      setsCompleted: 3,
      repsCompleted: 8,
      externalLoad: 60,
      externalLoadUnit: 'kg',
      isBodyweight: false,
      notes: null,
    },
  ]);
  assert.equal(insufficient.exercisesWithPlateauSignals.length, 0);
  assert.equal(insufficient.insufficientDataCount, 1);

  const stalled = analyzeTrainingProgress([
    {
      id: '1',
      exerciseId: 'ex-1',
      exerciseName: 'Bench Press',
      muscleGroup: 'Chest',
      loggedOn: '2026-11-20',
      setsCompleted: 3,
      repsCompleted: 8,
      externalLoad: 60,
      externalLoadUnit: 'kg',
      isBodyweight: false,
      notes: null,
    },
    {
      id: '2',
      exerciseId: 'ex-1',
      exerciseName: 'Bench Press',
      muscleGroup: 'Chest',
      loggedOn: '2026-11-27',
      setsCompleted: 3,
      repsCompleted: 8,
      externalLoad: 60,
      externalLoadUnit: 'kg',
      isBodyweight: false,
      notes: null,
    },
    {
      id: '3',
      exerciseId: 'ex-1',
      exerciseName: 'Bench Press',
      muscleGroup: 'Chest',
      loggedOn: '2026-12-04',
      setsCompleted: 3,
      repsCompleted: 8,
      externalLoad: 60,
      externalLoadUnit: 'kg',
      isBodyweight: false,
      notes: null,
    },
  ]);
  assert.equal(stalled.exercisesWithPlateauSignals.length, 1);
  assert.equal(stalled.exercisesWithPlateauSignals[0].status, 'stalled_potential_plateau');
});

test('Read-only DB context contains zero mutation calls and security helpers redact keys', () => {
  const readonlySrc = readFileSync(
    resolve(process.cwd(), 'src/lib/ai/readonly-context.ts'),
    'utf8'
  );
  assert.equal(/\.(insert|update|delete|upsert|rpc)\s*\(/.test(readonlySrc), false);

  const redacted = safeErrorMessage('Auth failed with key gsk_1234567890abcdef');
  assert.equal(redacted.includes('gsk_1234567890abcdef'), false);
  assert.equal(redacted.includes('[REDACTED_KEY]'), true);

  assert.equal(isAllowedAudioMime('audio/webm;codecs=opus'), true);
  assert.equal(isAllowedAudioMime('text/plain'), false);
  assert.equal(isAllowedImageMime('image/jpeg'), true);
  assert.equal(isAllowedImageMime('image/svg+xml'), false);

  const r1 = checkUserRateLimit('test-user-rate', 'unit-test', 2, 60_000);
  const r2 = checkUserRateLimit('test-user-rate', 'unit-test', 2, 60_000);
  const r3 = checkUserRateLimit('test-user-rate', 'unit-test', 2, 60_000);
  assert.equal(r1.allowed, true);
  assert.equal(r2.allowed, true);
  assert.equal(r3.allowed, false);
});
