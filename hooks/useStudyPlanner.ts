"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import { StudyHistoryItem } from "@/lib/firestore-study-history";
import { getFirebaseAuthHeaders } from "@/lib/auth-headers";
import { getCustomApiHeaders } from "@/lib/custom-key";
import {
  ExamAttemptRecord,
  MistakeBankItem,
  StudyActivityRecord,
  StudyPlan,
  StudyTopicInput,
} from "@/types/study-plan";
import {
  appendExamAttempt,
  appendStudyActivity,
  buildStudyDataExportPayload,
  loadExamAttempts,
  loadMistakeBank,
  loadStudyActivities,
  loadStudyPlans,
  saveMistakeBank,
  saveStudyPlans,
  upsertMistakesFromAttempt,
} from "@/lib/study-storage";
import {
  buildEvidenceBasedStudyPlan,
  describeSpacingRatio,
  diffDaysBetweenKeys,
  rebalanceStudyPlan,
  toLocalDateKey,
} from "@/lib/study-scheduler";
import { computeRealAnalytics } from "@/lib/study-analytics";

interface CreatePlanParams {
  examName: string;
  subject: string;
  examDateKey: string;
  dailyMinutes: number;
  targetScore: number;
  includeRestDays: boolean;
  topics: StudyTopicInput[];
  enrichWithAi: boolean;
  sourceNotes?: string;
}

export function useStudyPlanner(params: {
  userId: string;
  historyItems: StudyHistoryItem[];
  customApiKey: string | null;
  language: "th" | "en";
}) {
  const { userId, historyItems, customApiKey, language } = params;

  const [liveAttempts, setLiveAttempts] = useState<ExamAttemptRecord[]>([]);
  const [activities, setActivities] = useState<StudyActivityRecord[]>([]);
  const [plans, setPlans] = useState<StudyPlan[]>([]);
  const [mistakes, setMistakes] = useState<MistakeBankItem[]>([]);
  const [isHydrated, setIsHydrated] = useState(false);
  const [isEnrichingPlanId, setIsEnrichingPlanId] = useState<string | null>(null);
  const [plannerError, setPlannerError] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setLiveAttempts(loadExamAttempts(userId));
      setActivities(loadStudyActivities(userId));
      setPlans(loadStudyPlans(userId));
      setMistakes(loadMistakeBank(userId));
      setIsHydrated(true);
    }, 0);
    return () => clearTimeout(timer);
  }, [userId]);

  const analytics = useMemo(
    () =>
      computeRealAnalytics({
        liveAttempts,
        activities,
        historyItems,
        plans,
        language,
      }),
    [liveAttempts, activities, historyItems, plans, language]
  );

  const recordExamAttempt = useCallback(
    (attempt: Omit<ExamAttemptRecord, "id" | "source" | "createdAtMs">) => {
      const now = Date.now();
      const record: ExamAttemptRecord = {
        ...attempt,
        id: `live_${now}_${Math.random().toString(36).slice(2, 7)}`,
        source: "live",
        createdAtMs: now,
      };
      const nextAttempts = appendExamAttempt(userId, record);
      setLiveAttempts(nextAttempts);

      const nextMistakes = upsertMistakesFromAttempt(userId, record);
      setMistakes(nextMistakes);

      const estMins =
        attempt.timeSpentSeconds > 0
          ? Math.max(2, Math.round(attempt.timeSpentSeconds / 60))
          : Math.max(3, Math.round(attempt.totalQuestions * 1.2));
      const nextActivities = appendStudyActivity(userId, {
        id: `act_quiz_${now}`,
        kind: "quiz",
        subject: attempt.subject || "General",
        title: attempt.examTitle || "Quiz",
        durationMinutes: estMins,
        itemCount: attempt.totalQuestions,
        createdAtMs: now,
      });
      setActivities(nextActivities);
    },
    [userId]
  );

  const recordStudyActivity = useCallback(
    (input: Omit<StudyActivityRecord, "id" | "createdAtMs">) => {
      const now = Date.now();
      const nextActivities = appendStudyActivity(userId, {
        ...input,
        id: `act_${input.kind}_${now}_${Math.random().toString(36).slice(2, 6)}`,
        createdAtMs: now,
      });
      setActivities(nextActivities);
    },
    [userId]
  );

  const persistPlans = useCallback(
    (nextPlans: StudyPlan[]) => {
      setPlans(nextPlans);
      saveStudyPlans(userId, nextPlans);
    },
    [userId]
  );

  const enrichPlanWithAi = useCallback(
    async (plan: StudyPlan, currentPlans?: StudyPlan[]) => {
      setIsEnrichingPlanId(plan.id);
      setPlannerError(null);
      const todayKey = toLocalDateKey();
      const daysUntilExam = Math.max(
        1,
        diffDaysBetweenKeys(todayKey, plan.examDateKey)
      );

      try {
        const authHeaders = await getFirebaseAuthHeaders();
        const res = await fetch("/api/generate-study-plan", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...authHeaders,
            ...getCustomApiHeaders(customApiKey),
          },
          body: JSON.stringify({
            language,
            examName: plan.examName,
            subject: plan.subject,
            daysUntilExam,
            optimalGapDays: plan.optimalGapDays,
            dailyMinutes: plan.dailyMinutes,
            targetScore: plan.targetScore,
            topics: plan.topics,
            weakConcepts: analytics.weakConcepts.map((w) => w.concept),
            tasks: plan.tasks
              .filter((t) => !t.completed)
              .slice(0, 28)
              .map((t) => ({
                id: t.id,
                dateKey: t.dateKey,
                kind: t.kind,
                topicLabel: t.topicLabel,
              })),
          }),
        });

        const data = await res.json();
        if (!res.ok) {
          throw new Error(
            data?.error ||
              (language === "en"
                ? "AI enrichment failed; keeping evidence-based schedule."
                : "ไม่สามารถเสริมคำแนะนำด้วย AI ได้ แต่แผนการทบทวนถูกสร้างเรียบร้อยแล้ว")
          );
        }

        const enrichmentMap = new Map<
          string,
          { tip: string; trapWarning: string; recallPrompt: string }
        >();
        if (Array.isArray(data?.taskEnrichments)) {
          for (const item of data.taskEnrichments) {
            if (item && typeof item.taskId === "string") {
              enrichmentMap.set(item.taskId, {
                tip: String(item.tip || ""),
                trapWarning: String(item.trapWarning || ""),
                recallPrompt: String(item.recallPrompt || ""),
              });
            }
          }
        }

        const enrichedPlan: StudyPlan = {
          ...plan,
          updatedAtMs: Date.now(),
          tasks: plan.tasks.map((t) => {
            const hit = enrichmentMap.get(t.id);
            if (!hit) return t;
            return {
              ...t,
              aiTip: hit.tip || t.aiTip,
              aiTrapWarning: hit.trapWarning || t.aiTrapWarning,
              aiRecallPrompt: hit.recallPrompt || t.aiRecallPrompt,
            };
          }),
          aiMeta: {
            generatedAtMs: Date.now(),
            strategySummary: String(data?.strategySummary || ""),
            examDayTip: String(data?.examDayTip || ""),
            spacingRationale:
              String(data?.spacingRationale || "") ||
              describeSpacingRatio(daysUntilExam, plan.optimalGapDays, language),
            language,
          },
        };

        const base = currentPlans || loadStudyPlans(userId);
        const updated = base.map((p) => (p.id === plan.id ? enrichedPlan : p));
        persistPlans(updated);
        return enrichedPlan;
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : language === "en"
              ? "Unable to enrich plan with AI right now."
              : "ไม่สามารถเชื่อมต่อ AI เพื่อเสริมคำแนะนำได้ในขณะนี้";
        setPlannerError(message);
        return null;
      } finally {
        setIsEnrichingPlanId(null);
      }
    },
    [analytics.weakConcepts, customApiKey, language, persistPlans, userId]
  );

  const createPlan = useCallback(
    async (input: CreatePlanParams): Promise<StudyPlan> => {
      setPlannerError(null);
      // Seed real historical accuracy when topic name matches a subject in QuizCraft
      const seededTopics = input.topics.map((topic) => {
        const match = analytics.subjectStats.find((stat) => {
          const a = stat.subject.toLowerCase();
          const b = topic.name.trim().toLowerCase();
          return a === b || a.includes(b) || b.includes(a);
        });
        return match ? { ...topic, knownAccuracy: match.avgScore } : topic;
      });

      const created = buildEvidenceBasedStudyPlan({
        examName: input.examName,
        subject: input.subject,
        examDateKey: input.examDateKey,
        dailyMinutes: input.dailyMinutes,
        targetScore: input.targetScore,
        includeRestDays: input.includeRestDays,
        topics: seededTopics,
        language,
        sourceNotes: input.sourceNotes,
      });

      const nextPlans = [created, ...plans];
      persistPlans(nextPlans);

      if (input.enrichWithAi) {
        await enrichPlanWithAi(created, nextPlans);
      }

      return created;
    },
    [analytics.subjectStats, enrichPlanWithAi, language, persistPlans, plans]
  );

  const toggleTaskCompleted = useCallback(
    (planId: string, taskId: string) => {
      let toggledCompletedTask: {
        title: string;
        subject: string;
        durationMinutes: number;
      } | null = null;

      const nextPlans = plans.map((plan) => {
        if (plan.id !== planId) return plan;
        const nextTasks = plan.tasks.map((task) => {
          if (task.id !== taskId) return task;
          const nextDone = !task.completed;
          if (nextDone) {
            toggledCompletedTask = {
              title: task.title,
              subject: plan.subject,
              durationMinutes: task.durationMinutes,
            };
          }
          return {
            ...task,
            completed: nextDone,
            completedAtMs: nextDone ? Date.now() : undefined,
          };
        });
        return { ...plan, tasks: nextTasks, updatedAtMs: Date.now() };
      });

      persistPlans(nextPlans);

      if (toggledCompletedTask) {
        const done = toggledCompletedTask as {
          title: string;
          subject: string;
          durationMinutes: number;
        };
        recordStudyActivity({
          kind: "planner_task",
          subject: done.subject,
          title: done.title,
          durationMinutes: done.durationMinutes,
          itemCount: 1,
        });
      }
    },
    [persistPlans, plans, recordStudyActivity]
  );

  const rebalancePlan = useCallback(
    (planId: string) => {
      const target = plans.find((p) => p.id === planId);
      if (!target) return { movedCount: 0, droppedLowUtilityCount: 0 };
      const result = rebalanceStudyPlan(target);
      if (result.movedCount > 0 || result.droppedLowUtilityCount > 0) {
        const nextPlans = plans.map((p) =>
          p.id === planId ? result.plan : p
        );
        persistPlans(nextPlans);
      }
      return {
        movedCount: result.movedCount,
        droppedLowUtilityCount: result.droppedLowUtilityCount,
      };
    },
    [persistPlans, plans]
  );

  const deletePlan = useCallback(
    (planId: string) => {
      persistPlans(plans.filter((p) => p.id !== planId));
    },
    [persistPlans, plans]
  );

  const exportStudyDataJson = useCallback(() => {
    const payload = buildStudyDataExportPayload(userId);
    const blob = new Blob([payload], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `quizcraft-study-plan-${toLocalDateKey()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }, [userId]);

  const toggleMistakeResolved = useCallback(
    (mistakeId: string) => {
      const next = mistakes.map((m) =>
        m.id === mistakeId ? { ...m, resolved: !m.resolved } : m
      );
      setMistakes(next);
      saveMistakeBank(userId, next);
    },
    [mistakes, userId]
  );

  const deleteMistake = useCallback(
    (mistakeId: string) => {
      const next = mistakes.filter((m) => m.id !== mistakeId);
      setMistakes(next);
      saveMistakeBank(userId, next);
    },
    [mistakes, userId]
  );

  return {
    isHydrated,
    plans,
    mistakes,
    liveAttempts,
    activities,
    analytics,
    isEnrichingPlanId,
    plannerError,
    setPlannerError,
    recordExamAttempt,
    recordStudyActivity,
    createPlan,
    enrichPlanWithAi,
    toggleTaskCompleted,
    rebalancePlan,
    deletePlan,
    toggleMistakeResolved,
    deleteMistake,
    exportStudyDataJson,
  };
}
