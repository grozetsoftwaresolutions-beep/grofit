import type { WorkoutLogContext } from './readonly-context';

export interface ExerciseTrendSummary {
  exerciseId: string;
  exerciseName: string;
  muscleGroup: string | null;
  sessionCount: number;
  latestDate: string;
  earliestDate: string;
  latestLoad: number | null;
  latestLoadUnit: string | null;
  latestReps: number | null;
  bestLoad: number | null;
  status: 'progressing' | 'stalled_potential_plateau' | 'declining' | 'insufficient_history';
  note: string;
}

export interface TrainingProgressAnalysis {
  totalLogsAnalyzed: number;
  distinctExercises: number;
  exercisesWithPlateauSignals: ExerciseTrendSummary[];
  exercisesProgressing: ExerciseTrendSummary[];
  insufficientDataCount: number;
  deloadConsideration: {
    recommendedToDiscuss: boolean;
    reason: string;
  };
}

/**
 * Deterministic plateau and deload signal detector over workout_logs.
 * Never classifies a single poor workout or < 3 comparable sessions as a plateau.
 */
export function analyzeTrainingProgress(logs: WorkoutLogContext[]): TrainingProgressAnalysis {
  if (!logs || logs.length === 0) {
    return {
      totalLogsAnalyzed: 0,
      distinctExercises: 0,
      exercisesWithPlateauSignals: [],
      exercisesProgressing: [],
      insufficientDataCount: 0,
      deloadConsideration: {
        recommendedToDiscuss: false,
        reason: 'No workout progress logs found yet. Log at least 3–4 sessions per lift to evaluate progression.',
      },
    };
  }

  const byExercise = new Map<string, WorkoutLogContext[]>();
  for (const log of logs) {
    const arr = byExercise.get(log.exerciseId) || [];
    arr.push(log);
    byExercise.set(log.exerciseId, arr);
  }

  const plateauSignals: ExerciseTrendSummary[] = [];
  const progressing: ExerciseTrendSummary[] = [];
  let insufficientDataCount = 0;

  for (const [exerciseId, exLogs] of byExercise.entries()) {
    // Sort chronological ascending
    const sorted = [...exLogs].sort((a, b) => a.loggedOn.localeCompare(b.loggedOn));
    const latest = sorted[sorted.length - 1];
    const earliest = sorted[0];
    const loads = sorted
      .map((l) => l.externalLoad)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    const bestLoad = loads.length > 0 ? Math.max(...loads) : null;

    if (sorted.length < 3) {
      insufficientDataCount += 1;
      continue;
    }

    // Compare last 3 sessions
    const last3 = sorted.slice(-3);
    const scores = last3.map((l) => {
      const load = l.externalLoad ?? 0;
      const reps = l.repsCompleted ?? 0;
      const sets = l.setsCompleted ?? 1;
      return load > 0 ? load * Math.max(1, reps) : reps * sets;
    });

    const firstScore = scores[0];
    const lastScore = scores[scores.length - 1];
    const maxRecent = Math.max(...scores);
    const minRecent = Math.min(...scores);

    let status: ExerciseTrendSummary['status'] = 'progressing';
    let note = 'Comparable sessions show upward progression.';

    if (lastScore > firstScore) {
      status = 'progressing';
      note = `Recent volume/load increased across ${sorted.length} logged sessions.`;
    } else if (maxRecent === minRecent && sorted.length >= 3) {
      status = 'stalled_potential_plateau';
      note = `Load and reps remained unchanged across the last 3 comparable sessions (${last3.map((x) => x.loggedOn).join(', ')}).`;
    } else if (lastScore < firstScore && scores[1] <= firstScore) {
      status = 'declining';
      note = 'Performance dipped across consecutive recent sessions at comparable loads.';
    } else {
      status = 'stalled_potential_plateau';
      note = 'No net progression observed over the last 3 logged sessions.';
    }

    const summary: ExerciseTrendSummary = {
      exerciseId,
      exerciseName: latest.exerciseName,
      muscleGroup: latest.muscleGroup,
      sessionCount: sorted.length,
      latestDate: latest.loggedOn,
      earliestDate: earliest.loggedOn,
      latestLoad: latest.externalLoad,
      latestLoadUnit: latest.externalLoadUnit,
      latestReps: latest.repsCompleted,
      bestLoad,
      status,
      note,
    };

    if (status === 'progressing') {
      progressing.push(summary);
    } else {
      plateauSignals.push(summary);
    }
  }

  const decliningCount = plateauSignals.filter((e) => e.status === 'declining').length;
  const deloadRecommended = plateauSignals.length >= 2 || decliningCount >= 1;

  return {
    totalLogsAnalyzed: logs.length,
    distinctExercises: byExercise.size,
    exercisesWithPlateauSignals: plateauSignals,
    exercisesProgressing: progressing,
    insufficientDataCount,
    deloadConsideration: {
      recommendedToDiscuss: deloadRecommended,
      reason: deloadRecommended
        ? `${plateauSignals.length} exercise(s) show stagnation or declining trend across >= 3 sessions; discussing a short deload (reducing volume 30–50% for 5–7 days) or progression adjustment may help.`
        : 'Current logged trends do not indicate widespread fatigue or multi-lift stagnation.',
    },
  };
}
