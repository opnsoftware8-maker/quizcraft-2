import {
  ExamAttemptRecord,
  StudyActivityRecord,
  StudyPlan,
} from "@/types/study-plan";

const ATTEMPTS_PREFIX = "quizcraft_exam_attempts_v1:";
const ACTIVITIES_PREFIX = "quizcraft_study_activities_v1:";
const PLANS_PREFIX = "quizcraft_study_plans_v1:";

const MAX_ATTEMPTS = 200;
const MAX_ACTIVITIES = 400;
const MAX_PLANS = 20;

function safeReadJson<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed as T;
  } catch {
    return fallback;
  }
}

function safeWriteJson<T>(key: string, value: T): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function loadExamAttempts(userId: string): ExamAttemptRecord[] {
  const data = safeReadJson<unknown>(`${ATTEMPTS_PREFIX}${userId}`, []);
  return Array.isArray(data) ? (data as ExamAttemptRecord[]) : [];
}

export function saveExamAttempts(
  userId: string,
  attempts: ExamAttemptRecord[]
): void {
  safeWriteJson(
    `${ATTEMPTS_PREFIX}${userId}`,
    attempts.slice(-MAX_ATTEMPTS)
  );
}

export function appendExamAttempt(
  userId: string,
  attempt: ExamAttemptRecord
): ExamAttemptRecord[] {
  const current = loadExamAttempts(userId);
  const next = [...current, attempt].slice(-MAX_ATTEMPTS);
  saveExamAttempts(userId, next);
  return next;
}

export function loadStudyActivities(userId: string): StudyActivityRecord[] {
  const data = safeReadJson<unknown>(`${ACTIVITIES_PREFIX}${userId}`, []);
  return Array.isArray(data) ? (data as StudyActivityRecord[]) : [];
}

export function saveStudyActivities(
  userId: string,
  activities: StudyActivityRecord[]
): void {
  safeWriteJson(
    `${ACTIVITIES_PREFIX}${userId}`,
    activities.slice(-MAX_ACTIVITIES)
  );
}

export function appendStudyActivity(
  userId: string,
  activity: StudyActivityRecord
): StudyActivityRecord[] {
  const current = loadStudyActivities(userId);
  const next = [...current, activity].slice(-MAX_ACTIVITIES);
  saveStudyActivities(userId, next);
  return next;
}

export function loadStudyPlans(userId: string): StudyPlan[] {
  const data = safeReadJson<unknown>(`${PLANS_PREFIX}${userId}`, []);
  return Array.isArray(data) ? (data as StudyPlan[]) : [];
}

export function saveStudyPlans(userId: string, plans: StudyPlan[]): void {
  safeWriteJson(`${PLANS_PREFIX}${userId}`, plans.slice(0, MAX_PLANS));
}

export function buildStudyDataExportPayload(userId: string): string {
  return JSON.stringify(
    {
      version: 1,
      exportedAt: new Date().toISOString(),
      plans: loadStudyPlans(userId),
      attempts: loadExamAttempts(userId),
      activities: loadStudyActivities(userId),
    },
    null,
    2
  );
}
