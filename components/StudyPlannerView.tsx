"use client";

import React, { useState, useMemo } from "react";
import {
  Calendar,
  BarChart3,
  Plus,
  Check,
  Sparkles,
  RefreshCw,
  Trash2,
  Download,
  Clock,
  Info,
  Loader2,
  MessageSquare,
  BookOpen,
  Layers,
  PenTool,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Target,
  Brain,
  ShieldCheck,
} from "lucide-react";
import {
  AnalyticsSummary,
  MistakeBankItem,
  StudyPhase,
  StudyPlan,
  StudyPlanTask,
  StudyTaskKind,
  StudyTopicInput,
} from "@/types/study-plan";
import {
  addDaysToDateKey,
  computeOptimalSpacingGapDays,
  describeSpacingRatio,
  diffDaysBetweenKeys,
  formatShortDate,
  toLocalDateKey,
} from "@/lib/study-scheduler";
import { useLanguage } from "@/lib/language-context";
import { ProgressDashboard } from "@/components/ProgressDashboard";

interface StudyPlannerViewProps {
  plans: StudyPlan[];
  mistakes: MistakeBankItem[];
  analytics: AnalyticsSummary;
  isEnrichingPlanId: string | null;
  plannerError: string | null;
  hasCustomKey: boolean;
  onDismissError: () => void;
  onCreatePlan: (params: {
    examName: string;
    subject: string;
    examDateKey: string;
    dailyMinutes: number;
    targetScore: number;
    includeRestDays: boolean;
    topics: StudyTopicInput[];
    enrichWithAi: boolean;
    sourceNotes?: string;
  }) => Promise<StudyPlan>;
  onEnrichPlan: (plan: StudyPlan) => Promise<StudyPlan | null>;
  onToggleTask: (planId: string, taskId: string) => void;
  onRebalancePlan: (planId: string) => {
    movedCount: number;
    droppedLowUtilityCount: number;
  };
  onDeletePlan: (planId: string) => void;
  onToggleMistakeResolved: (mistakeId: string) => void;
  onDeleteMistake: (mistakeId: string) => void;
  onRepairMistakes: (items: MistakeBankItem[]) => void;
  onExportJson: () => void;
  onAskTutor: (prompt: string) => void;
  onStartLearnPractice: (
    topicHint: string,
    options?: {
      suggestedAction?: StudyPlanTask["suggestedAction"];
      subject?: string;
      sourceNotes?: string;
      autoStart?: boolean;
    }
  ) => void;
  onOpenApiKeyModal: () => void;
}

export function StudyPlannerView({
  plans,
  mistakes,
  analytics,
  isEnrichingPlanId,
  plannerError,
  onDismissError,
  onCreatePlan,
  onEnrichPlan,
  onToggleTask,
  onRebalancePlan,
  onDeletePlan,
  onToggleMistakeResolved,
  onDeleteMistake,
  onRepairMistakes,
  onExportJson,
  onAskTutor,
  onStartLearnPractice,
  onOpenApiKeyModal,
}: StudyPlannerViewProps) {
  const { language } = useLanguage();
  const isEn = language === "en";
  const todayKey = toLocalDateKey();

  const [subTab, setSubTab] = useState<"plan" | "dashboard">("plan");
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(null);
  const [isCreatorOpen, setIsCreatorOpen] = useState(plans.length === 0);
  const [showScienceInfo, setShowScienceInfo] = useState(false);
  const [feedbackBanner, setFeedbackBanner] = useState<string | null>(null);
  const [expandedTaskIds, setExpandedTaskIds] = useState<Record<string, boolean>>(
    {}
  );

  // Plan creator state
  const defaultExamDate = addDaysToDateKey(todayKey, 14);
  const [examName, setExamName] = useState("");
  const [subject, setSubject] = useState("");
  const [examDateKey, setExamDateKey] = useState(defaultExamDate);
  const [dailyMinutes, setDailyMinutes] = useState(60);
  const [targetScore, setTargetScore] = useState(80);
  const [includeRestDays, setIncludeRestDays] = useState(true);
  const [enrichWithAi, setEnrichWithAi] = useState(true);
  const [sourceNotes, setSourceNotes] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [draftTopics, setDraftTopics] = useState<StudyTopicInput[]>([
    { id: "t_init_1", name: "", confidence: 2, weight: 3 },
    { id: "t_init_2", name: "", confidence: 3, weight: 2 },
  ]);

  const activePlan = useMemo(() => {
    if (selectedPlanId) {
      const found = plans.find((p) => p.id === selectedPlanId);
      if (found) return found;
    }
    return plans.find((p) => p.examDateKey >= todayKey) || plans[0] || null;
  }, [plans, selectedPlanId, todayKey]);

  const previewHorizon = Math.max(
    1,
    diffDaysBetweenKeys(todayKey, examDateKey)
  );
  const previewGap = computeOptimalSpacingGapDays(previewHorizon);

  const planMetrics = useMemo(() => {
    if (!activePlan) return null;
    const daysLeft = diffDaysBetweenKeys(todayKey, activePlan.examDateKey);
    const total = activePlan.tasks.length;
    const done = activePlan.tasks.filter((t) => t.completed).length;
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;
    const overdue = activePlan.tasks.filter(
      (t) => !t.completed && t.dateKey < todayKey
    );
    const todayTasks = activePlan.tasks.filter((t) => t.dateKey === todayKey);
    const upcomingTasks = activePlan.tasks.filter((t) => t.dateKey > todayKey);
    const todayMinutes = todayTasks.reduce(
      (s, t) => s + (t.completed ? 0 : t.durationMinutes),
      0
    );

    const byPhase: Record<StudyPhase, StudyPlanTask[]> = {
      foundation: [],
      spaced_mastery: [],
      simulation_taper: [],
    };
    activePlan.tasks.forEach((t) => byPhase[t.phase].push(t));

    return {
      daysLeft,
      total,
      done,
      pct,
      overdue,
      todayTasks,
      upcomingTasks,
      todayMinutes,
      byPhase,
    };
  }, [activePlan, todayKey]);

  const addTopicRow = (prefillName = "") => {
    setDraftTopics((prev) => [
      ...prev,
      {
        id: `t_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: prefillName,
        confidence: 3,
        weight: 2,
      },
    ]);
  };

  const updateTopicRow = (
    id: string,
    patch: Partial<Pick<StudyTopicInput, "name" | "confidence" | "weight">>
  ) => {
    setDraftTopics((prev) =>
      prev.map((t) => (t.id === id ? { ...t, ...patch } : t))
    );
  };

  const removeTopicRow = (id: string) => {
    setDraftTopics((prev) =>
      prev.length <= 1 ? prev : prev.filter((t) => t.id !== id)
    );
  };

  const handleSubmitPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    const validTopics = draftTopics
      .map((t) => ({ ...t, name: t.name.trim() }))
      .filter((t) => t.name.length > 0);
    if (!examName.trim() || validTopics.length === 0) return;

    setIsCreating(true);
    setFeedbackBanner(null);
    try {
      const created = await onCreatePlan({
        examName: examName.trim(),
        subject: subject.trim() || examName.trim(),
        examDateKey,
        dailyMinutes,
        targetScore,
        includeRestDays,
        topics: validTopics,
        enrichWithAi,
        sourceNotes: sourceNotes.trim()
          ? sourceNotes.trim().slice(0, 12000)
          : undefined,
      });
      setSelectedPlanId(created.id);
      setIsCreatorOpen(false);
      setExamName("");
      setSubject("");
      setSourceNotes("");
      setDraftTopics([
        { id: `t_${Date.now()}_1`, name: "", confidence: 2, weight: 3 },
        { id: `t_${Date.now()}_2`, name: "", confidence: 3, weight: 2 },
      ]);
      setFeedbackBanner(
        isEn
          ? `Created evidence-based plan with ${created.tasks.length} spaced sessions.`
          : `สร้างแผนอ่านหนังสือแบบอิงงานวิจัยแล้ว (${created.tasks.length} รอบการทบทวน)`
      );
    } finally {
      setIsCreating(false);
    }
  };

  const handleRebalanceClick = (planId: string) => {
    const res = onRebalancePlan(planId);
    if (res.movedCount > 0 || res.droppedLowUtilityCount > 0) {
      setFeedbackBanner(
        isEn
          ? `Rescheduled ${res.movedCount} overdue task(s)${res.droppedLowUtilityCount > 0 ? ` and dropped ${res.droppedLowUtilityCount} low-utility passive block(s)` : ""} to fit your remaining days.`
          : `จัดตารางใหม่แล้ว: ย้ายงานค้าง ${res.movedCount} รายการ${res.droppedLowUtilityCount > 0 ? ` (ตัดช่วงอ่านสรุปเบาๆ ${res.droppedLowUtilityCount} รายการเพื่อรักษาเวลาทำโจทย์)` : ""}`
      );
    }
  };

  const getKindMeta = (kind: StudyTaskKind) => {
    switch (kind) {
      case "retrieval":
        return {
          label: isEn ? "Retrieval Quiz" : "ทดสอบดึงความจำ",
          utility: isEn ? "High Utility" : "ประสิทธิภาพสูง",
          badgeClass: "bg-[#E7F0EA] text-[#26543A] border-[#C6DDCE]",
          icon: Target,
        };
      case "mock_exam":
        return {
          label: isEn ? "Mock Exam" : "จำลองสอบจับเวลา",
          utility: isEn ? "High Utility" : "ประสิทธิภาพสูง",
          badgeClass: "bg-[#E7F0EA] text-[#26543A] border-[#C6DDCE]",
          icon: Clock,
        };
      case "interleave":
        return {
          label: isEn ? "Interleaved Mix" : "โจทย์ผสมสลับบท",
          utility: isEn ? "Moderate Utility" : "เสริมแยกแยะโจทย์",
          badgeClass: "bg-[#F6EFE1] text-[#7D5313] border-[#E6D3B1]",
          icon: Layers,
        };
      case "explain":
        return {
          label: isEn ? "Self-Explanation" : "อธิบายเหตุผล",
          utility: isEn ? "Moderate Utility" : "เสริมความเข้าใจ",
          badgeClass: "bg-[#F6EFE1] text-[#7D5313] border-[#E6D3B1]",
          icon: PenTool,
        };
      case "taper":
        return {
          label: isEn ? "Pre-Exam Taper" : "ผ่อนแรงก่อนสอบ",
          utility: isEn ? "Readiness" : "พร้อมสอบ & นอนพอ",
          badgeClass: "bg-[#EAEAF3] text-[#353766] border-[#CECEE6]",
          icon: ShieldCheck,
        };
      case "encode":
        return {
          label: isEn ? "Brief Outline" : "สรุปโครงสร้างย่อ",
          utility: isEn ? "Foundation" : "ปูพื้นฐานสั้นๆ",
          badgeClass: "bg-[#EFECE4] text-[#57554F] border-[#DFDDD6]",
          icon: BookOpen,
        };
    }
  };

  const phaseTitle = (phase: StudyPhase) => {
    if (phase === "foundation") {
      return isEn
        ? "Phase 1 · Foundation & Baseline Test"
        : "ระยะที่ 1 · ปูพื้นกระชับ & ทดสอบตั้งต้น";
    }
    if (phase === "spaced_mastery") {
      return isEn
        ? "Phase 2 · Spaced & Interleaved Mastery"
        : "ระยะที่ 2 · ทบทวนเว้นระยะ & ฝึกโจทย์ผสม";
    }
    return isEn
      ? "Phase 3 · Mock Simulation & Pre-Exam Taper"
      : "ระยะที่ 3 · สอบจำลองจับเวลา & พักพร้อมสอบ";
  };

  const renderTaskRow = (plan: StudyPlan, task: StudyPlanTask) => {
    const meta = getKindMeta(task.kind);
    const Icon = meta.icon;
    const isExpanded = Boolean(expandedTaskIds[task.id]);
    const hasAiNotes = Boolean(
      task.aiTip || task.aiTrapWarning || task.aiRecallPrompt
    );
    const isOverdue = !task.completed && task.dateKey < todayKey;
    const isToday = task.dateKey === todayKey;

    return (
      <div
        key={task.id}
        className={`rounded-xl border p-3.5 transition-colors ${
          task.completed
            ? "bg-[#F5F3EC] border-[#E5E3DC] opacity-70"
            : isOverdue
              ? "bg-[#FDF8F6] border-[#E6C5C1]"
              : isToday
                ? "bg-white border-[#1F1E1D]/30"
                : "bg-white border-[#E5E3DC]"
        }`}
      >
        <div className="flex items-start gap-3">
          <button
            type="button"
            onClick={() => onToggleTask(plan.id, task.id)}
            aria-label={
              task.completed
                ? isEn
                  ? "Mark incomplete"
                  : "ยกเลิกทำเสร็จ"
                : isEn
                  ? "Mark completed"
                  : "ทำเสร็จแล้ว"
            }
            className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 mt-0.5 transition-colors cursor-pointer ${
              task.completed
                ? "bg-[#1F1E1D] border-[#1F1E1D] text-white"
                : "bg-white border-[#B9B6AE] hover:border-[#1F1E1D] text-transparent"
            }`}
          >
            <Check className="w-3.5 h-3.5" />
          </button>

          <div className="flex-1 min-w-0">
            <div className="flex items-start justify-between gap-2 flex-wrap">
              <p
                className={`text-sm font-medium ${
                  task.completed
                    ? "line-through text-[#6B6A65]"
                    : "text-[#1F1E1D]"
                }`}
              >
                {task.title}
              </p>
              <span className="text-[11px] text-[#6B6A65] shrink-0">
                {formatShortDate(task.dateKey, language)} ·{" "}
                {task.durationMinutes} {isEn ? "m" : "นาที"}
              </span>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap mt-1.5">
              <span
                className={`inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full border ${meta.badgeClass}`}
              >
                <Icon className="w-3 h-3" />
                <span>{meta.label}</span>
              </span>
              <span className="text-[10px] text-[#6B6A65] bg-[#FAF9F5] border border-[#E5E3DC] px-2 py-0.5 rounded-full">
                {meta.utility}
              </span>
              {isOverdue && (
                <span className="text-[10px] font-medium text-[#8E2B22] bg-[#F8E9E7] border border-[#E6C5C1] px-2 py-0.5 rounded-full">
                  {isEn ? "Overdue" : "ค้างส่ง"}
                </span>
              )}
              {task.rescheduledFrom && (
                <span className="text-[10px] text-[#6B6A65]">
                  ({isEn ? "moved from" : "เลื่อนจาก"}{" "}
                  {formatShortDate(task.rescheduledFrom, language)})
                </span>
              )}
            </div>

            <p className="text-xs text-[#6B6A65] leading-relaxed mt-1.5">
              {task.description}
            </p>

            {/* Quick Action Buttons */}
            <div className="flex items-center flex-wrap gap-2 mt-2.5">
              {!task.completed && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      onStartLearnPractice(task.topicLabel, {
                        suggestedAction: task.suggestedAction,
                        subject: plan.subject,
                        sourceNotes: plan.sourceNotes,
                        autoStart: true,
                      })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#1F1E1D] hover:bg-[#33322F] text-white text-[11px] font-medium cursor-pointer"
                  >
                    <BookOpen className="w-3 h-3" />
                    <span>
                      {task.suggestedAction === "summary"
                        ? isEn
                          ? "Summarize"
                          : "ไปสรุปย่อ"
                        : task.suggestedAction === "flashcards"
                          ? isEn
                            ? "Auto Flashcards"
                            : "สุ่มแฟลชการ์ด"
                          : task.suggestedAction === "subjective"
                            ? isEn
                              ? "Written Drill"
                              : "ฝึกข้อเขียน"
                            : isEn
                              ? "Auto Quiz"
                              : "สุ่มข้อสอบ"}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onAskTutor(
                        isEn
                          ? `Help me execute this study task: "${task.title}" (topics: ${task.topicLabel}, mode: ${meta.label}). ${task.aiRecallPrompt ? `Start with this question: "${task.aiRecallPrompt}".` : "Quiz me step by step with corrective feedback."}`
                          : `ช่วยพาฉันทำภารกิจทบทวนนี้: "${task.title}" (หัวข้อ: ${task.topicLabel}, วิธี: ${meta.label}) ${task.aiRecallPrompt ? `เริ่มจากคำถามนี้: "${task.aiRecallPrompt}"` : "ออกโจทย์ทีละข้อพร้อมอธิบายจุดพลาดหลังฉันตอบ"}`
                      )
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#DFDDD6] bg-[#FAF9F5] hover:bg-[#EFECE4] text-[#1F1E1D] text-[11px] font-medium cursor-pointer"
                  >
                    <MessageSquare className="w-3 h-3" />
                    <span>{isEn ? "Tutor Mode" : "ให้ติวเตอร์ช่วย"}</span>
                  </button>
                </>
              )}

              {hasAiNotes && (
                <button
                  type="button"
                  onClick={() =>
                    setExpandedTaskIds((prev) => ({
                      ...prev,
                      [task.id]: !prev[task.id],
                    }))
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#DFDDD6] bg-white hover:bg-[#EFECE4] text-[#1F1E1D] text-[11px] font-medium cursor-pointer"
                >
                  <Sparkles className="w-3 h-3" />
                  <span>{isEn ? "AI Coach Tips" : "คำแนะนำ AI"}</span>
                  {isExpanded ? (
                    <ChevronUp className="w-3 h-3" />
                  ) : (
                    <ChevronDown className="w-3 h-3" />
                  )}
                </button>
              )}
            </div>

            {hasAiNotes && isExpanded && (
              <div className="mt-2.5 rounded-xl bg-[#FAF9F5] border border-[#E5E3DC] p-3 space-y-2 text-xs">
                {task.aiTip && (
                  <p className="text-[#1F1E1D] leading-relaxed">
                    <span className="font-semibold">
                      {isEn ? "Focus tactic: " : "เทคนิคเน้นย้ำ: "}
                    </span>
                    {task.aiTip}
                  </p>
                )}
                {task.aiTrapWarning && (
                  <p className="text-[#7D5313] leading-relaxed">
                    <span className="font-semibold">
                      {isEn ? "Exam trap: " : "กับดักข้อสอบ: "}
                    </span>
                    {task.aiTrapWarning}
                  </p>
                )}
                {task.aiRecallPrompt && (
                  <p className="text-[#26543A] leading-relaxed">
                    <span className="font-semibold">
                      {isEn ? "Self-test question: " : "คำถามเช็กความจำ: "}
                    </span>
                    {task.aiRecallPrompt}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-4 sm:px-6 py-5 sm:py-7">
      <div className="w-full max-w-5xl mx-auto space-y-5">
        {/* Top Header & Sub-Tab Switcher */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-[#1F1E1D]">
              {isEn ? "Exam Prep & Progress" : "เตรียมสอบ & สถิติการเรียน"}
            </h1>
            <p className="text-xs sm:text-sm text-[#6B6A65] mt-0.5">
              {isEn
                ? "Evidence-based spaced scheduling (Cepeda et al., 2008 · Dunlosky et al., 2013)"
                : "ตารางอ่านหนังสือแบบเว้นระยะอิงงานวิจัยจริง และสถิติจากผลสอบของคุณ"}
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <div className="inline-flex rounded-xl bg-[#EFECE4] p-1 border border-[#E2DFD7]">
              <button
                type="button"
                onClick={() => setSubTab("plan")}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  subTab === "plan"
                    ? "bg-[#1F1E1D] text-white"
                    : "text-[#6B6A65] hover:text-[#1F1E1D]"
                }`}
              >
                <Calendar className="w-3.5 h-3.5" />
                <span>{isEn ? "Study Plan" : "แผนอ่านหนังสือ"}</span>
              </button>
              <button
                type="button"
                onClick={() => setSubTab("dashboard")}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  subTab === "dashboard"
                    ? "bg-[#1F1E1D] text-white"
                    : "text-[#6B6A65] hover:text-[#1F1E1D]"
                }`}
              >
                <BarChart3 className="w-3.5 h-3.5" />
                <span>{isEn ? "Analytics" : "สถิติการเรียน"}</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowScienceInfo((v) => !v)}
              title={
                isEn
                  ? "Why this schedule works"
                  : "หลักฐานงานวิจัยเบื้องหลังระบบนี้"
              }
              className="p-2 rounded-xl border border-[#E2DFD7] bg-white hover:bg-[#EFECE4] text-[#6B6A65] hover:text-[#1F1E1D] transition-colors cursor-pointer"
            >
              <Info className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={onExportJson}
              title={isEn ? "Export plan & logs (JSON)" : "ส่งออกข้อมูล JSON"}
              className="p-2 rounded-xl border border-[#E2DFD7] bg-white hover:bg-[#EFECE4] text-[#6B6A65] hover:text-[#1F1E1D] transition-colors cursor-pointer"
            >
              <Download className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Evidence-Based Science Note (Collapsible) */}
        {showScienceInfo && (
          <div className="bg-[#EFECE4] border border-[#DFDDD6] rounded-2xl p-4 space-y-2 text-xs text-[#1F1E1D]">
            <p className="font-semibold flex items-center gap-1.5">
              <Brain className="w-4 h-4" />
              <span>
                {isEn
                  ? "Research principles behind QuizCraft Study Planner"
                  : "หลักการทางวิทยาศาสตร์การเรียนรู้ที่ใช้ในระบบนี้"}
              </span>
            </p>
            <ul className="space-y-1.5 text-[#4A4945] leading-relaxed list-disc list-inside">
              <li>
                <strong>Cepeda et al. (2008)</strong> —{" "}
                {isEn
                  ? "Optimal inter-study gap scales with your exam countdown (~20–30% for 1–3 weeks, ~10–15% for multi-month prep)."
                  : "ระยะเว้นทบทวนที่เหมาะสมขึ้นอยู่กับเวลาที่เหลือก่อนสอบ (~20–30% เมื่อเหลือ 1–3 สัปดาห์ และ ~10–15% เมื่อเตรียมตัวหลายเดือน)"}
              </li>
              <li>
                <strong>Dunlosky et al. (2013)</strong> —{" "}
                {isEn
                  ? "Prioritizes Practice Testing (high utility) and Distributed Practice over passive rereading/highlighting (low utility)."
                  : "เน้นทำข้อสอบฝึกหัดพร้อมเฉลย (High Utility) และการกระจายวันอ่าน แทนการอ่านซ้ำ/ไฮไลต์เฉยๆ (Low Utility)"}
              </li>
              <li>
                <strong>Roediger & Karpicke (2006)</strong> —{" "}
                {isEn
                  ? "Active recall with feedback improves delayed test recall substantially compared to restudying (61% vs 40% after 1 week)."
                  : "การดึงความจำด้วยการทดสอบตัวเองให้ผลจำระยะยาวดีกว่าการอ่านซ้ำอย่างมาก (61% เทียบกับ 40% หลังผ่าน 1 สัปดาห์)"}
              </li>
              <li>
                <strong>{isEn ? "Interleaving & Taper" : "โจทย์ผสม & ผ่อนแรงก่อนสอบ"}</strong> —{" "}
                {isEn
                  ? "Later sessions mix topics so you practice choosing the right method, and the final day tapers for sleep consolidation."
                  : "ช่วงกลางจะสลับหลายหัวข้อในรอบเดียว (Interleaving) และวันก่อนสอบจะลดความหนักเพื่อให้นอนพักพอ"}
              </li>
            </ul>
            <p className="text-[11px] text-[#6B6A65] pt-1">
              {isEn
                ? "Note: Study plans and live quiz analytics are stored locally per account on this device (no risk of Firestore permission errors). Use JSON export anytime for backup."
                : "หมายเหตุ: แผนอ่านหนังสือและสถิติข้อสอบเชิงลึกบันทึกไว้ในเครื่องแยกตามบัญชีของคุณ และสามารถกดส่งออก JSON สำรองไว้ได้ตลอดเวลา"}
            </p>
          </div>
        )}

        {/* Banners */}
        {plannerError && (
          <div className="bg-[#F8E9E7] border border-[#E6C5C1] rounded-2xl px-4 py-3 flex items-center justify-between gap-3 text-xs text-[#8E2B22]">
            <span>{plannerError}</span>
            <div className="flex items-center gap-3 shrink-0">
              {/api\s*key/i.test(plannerError) && (
                <button
                  type="button"
                  onClick={onOpenApiKeyModal}
                  className="font-medium underline cursor-pointer"
                >
                  {isEn ? "Set API Key" : "ตั้งค่า API Key"}
                </button>
              )}
              <button
                type="button"
                onClick={onDismissError}
                className="font-medium underline cursor-pointer"
              >
                {isEn ? "Dismiss" : "ปิด"}
              </button>
            </div>
          </div>
        )}

        {feedbackBanner && (
          <div className="bg-[#E7F0EA] border border-[#C6DDCE] rounded-2xl px-4 py-3 flex items-center justify-between gap-3 text-xs text-[#26543A]">
            <span>{feedbackBanner}</span>
            <button
              type="button"
              onClick={() => setFeedbackBanner(null)}
              className="font-medium underline cursor-pointer shrink-0"
            >
              {isEn ? "OK" : "ตกลง"}
            </button>
          </div>
        )}

        {subTab === "dashboard" ? (
          <ProgressDashboard
            analytics={analytics}
            activePlan={activePlan}
            mistakes={mistakes}
            onGoToPlan={() => setSubTab("plan")}
            onRebalancePlan={handleRebalanceClick}
            onAskTutor={onAskTutor}
            onStartLearnPractice={onStartLearnPractice}
            onRepairMistakes={onRepairMistakes}
            onToggleMistakeResolved={onToggleMistakeResolved}
            onDeleteMistake={onDeleteMistake}
          />
        ) : (
          <div className="space-y-5">
            {/* Plan Selector Bar */}
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2 overflow-x-auto pb-1">
                {plans.map((p) => {
                  const selected = activePlan?.id === p.id;
                  const days = diffDaysBetweenKeys(todayKey, p.examDateKey);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setSelectedPlanId(p.id);
                        setIsCreatorOpen(false);
                      }}
                      className={`px-3.5 py-2 rounded-xl border text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                        selected
                          ? "bg-[#1F1E1D] text-white border-[#1F1E1D]"
                          : "bg-white text-[#1F1E1D] border-[#E5E3DC] hover:bg-[#EFECE4]"
                      }`}
                    >
                      <span>{p.examName}</span>
                      <span className="ml-2 opacity-75">
                        {days > 0
                          ? isEn
                            ? `${days}d`
                            : `${days}ว.`
                          : isEn
                            ? "Today"
                            : "วันนี้"}
                      </span>
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => setIsCreatorOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1F1E1D] hover:bg-[#33322F] text-white text-xs font-medium cursor-pointer shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{isEn ? "New Exam Plan" : "สร้างแผนสอบใหม่"}</span>
              </button>
            </div>

            {/* Plan Creator Form */}
            {isCreatorOpen && (
              <form
                onSubmit={handleSubmitPlan}
                className="bg-white border border-[#E5E3DC] rounded-2xl p-5 space-y-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="text-base font-semibold text-[#1F1E1D]">
                      {isEn
                        ? "Build an Evidence-Based Study Plan"
                        : "ตั้งค่าแผนเตรียมสอบอัจฉริยะ"}
                    </h2>
                    <p className="text-xs text-[#6B6A65] mt-0.5">
                      {describeSpacingRatio(
                        previewHorizon,
                        previewGap,
                        language
                      )}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                  <label className="space-y-1 text-xs sm:col-span-2">
                    <span className="font-medium text-[#1F1E1D]">
                      {isEn ? "Exam Name" : "ชื่อการสอบ"} *
                    </span>
                    <input
                      type="text"
                      required
                      value={examName}
                      onChange={(e) => setExamName(e.target.value)}
                      placeholder={
                        isEn
                          ? "e.g. Calculus Midterm, TGAT, JLPT N3"
                          : "เช่น สอบกลางภาคแคลคูลัส, A-Level ฟิสิกส์"
                      }
                      className="w-full rounded-xl border border-[#DFDDD6] bg-[#FAF9F5] px-3 py-2 text-sm text-[#1F1E1D] focus:outline-none focus:border-[#1F1E1D]"
                    />
                  </label>

                  <label className="space-y-1 text-xs">
                    <span className="font-medium text-[#1F1E1D]">
                      {isEn ? "Exam Date" : "สอบวันไหน"} *
                    </span>
                    <input
                      type="date"
                      required
                      min={addDaysToDateKey(todayKey, 1)}
                      value={examDateKey}
                      onChange={(e) => setExamDateKey(e.target.value)}
                      className="w-full rounded-xl border border-[#DFDDD6] bg-[#FAF9F5] px-3 py-2 text-sm text-[#1F1E1D] focus:outline-none focus:border-[#1F1E1D]"
                    />
                  </label>

                  <label className="space-y-1 text-xs">
                    <span className="font-medium text-[#1F1E1D]">
                      {isEn ? "Days Left" : "เหลือกี่วัน"}
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={365}
                      value={previewHorizon}
                      onChange={(e) => {
                        const raw = Number(e.target.value);
                        if (!Number.isFinite(raw)) return;
                        const clamped = Math.max(1, Math.min(365, Math.round(raw)));
                        setExamDateKey(addDaysToDateKey(todayKey, clamped));
                      }}
                      className="w-full rounded-xl border border-[#DFDDD6] bg-[#FAF9F5] px-3 py-2 text-sm text-[#1F1E1D] focus:outline-none focus:border-[#1F1E1D]"
                    />
                  </label>

                  <label className="space-y-1 text-xs">
                    <span className="font-medium text-[#1F1E1D]">
                      {isEn ? "Minutes / Day" : "เวลาอ่านต่อวัน (นาที)"}
                    </span>
                    <input
                      type="number"
                      min={20}
                      max={480}
                      step={10}
                      value={dailyMinutes}
                      onChange={(e) =>
                        setDailyMinutes(Number(e.target.value) || 60)
                      }
                      className="w-full rounded-xl border border-[#DFDDD6] bg-[#FAF9F5] px-3 py-2 text-sm text-[#1F1E1D] focus:outline-none focus:border-[#1F1E1D]"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="space-y-1 text-xs">
                    <span className="font-medium text-[#1F1E1D]">
                      {isEn ? "Main Subject (optional)" : "วิชาหลัก (ถ้ามี)"}
                    </span>
                    <input
                      type="text"
                      value={subject}
                      onChange={(e) => setSubject(e.target.value)}
                      placeholder={
                        isEn ? "e.g. Mathematics" : "เช่น คณิตศาสตร์ / ชีววิทยา"
                      }
                      className="w-full rounded-xl border border-[#DFDDD6] bg-[#FAF9F5] px-3 py-2 text-sm text-[#1F1E1D] focus:outline-none focus:border-[#1F1E1D]"
                    />
                  </label>

                  <label className="space-y-1 text-xs">
                    <span className="font-medium text-[#1F1E1D]">
                      {isEn ? "Target Score (%)" : "เป้าหมายคะแนน (%)"}
                    </span>
                    <input
                      type="number"
                      min={50}
                      max={100}
                      value={targetScore}
                      onChange={(e) =>
                        setTargetScore(
                          Math.min(100, Math.max(50, Number(e.target.value) || 80))
                        )
                      }
                      className="w-full rounded-xl border border-[#DFDDD6] bg-[#FAF9F5] px-3 py-2 text-sm text-[#1F1E1D] focus:outline-none focus:border-[#1F1E1D]"
                    />
                  </label>
                </div>

                {/* Topics List */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-xs font-medium text-[#1F1E1D]">
                      {isEn
                        ? "Topics to Cover (rate confidence 1–5 & exam weight)"
                        : "หัวข้อที่ต้องสอบ (ระบุความมั่นใจ 1–5 และน้ำหนักข้อสอบ)"}
                    </span>
                    {analytics.subjectStats.length > 0 && (
                      <div className="flex items-center gap-1 flex-wrap">
                        <span className="text-[11px] text-[#6B6A65]">
                          {isEn ? "Quick add:" : "ดึงจากประวัติ:"}
                        </span>
                        {analytics.subjectStats.slice(0, 3).map((s) => (
                          <button
                            key={s.subject}
                            type="button"
                            onClick={() => addTopicRow(s.subject)}
                            className="text-[11px] px-2 py-0.5 rounded-full bg-[#EFECE4] hover:bg-[#E2DFD7] text-[#1F1E1D] cursor-pointer"
                          >
                            + {s.subject} ({s.avgScore}%)
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="space-y-2">
                    {draftTopics.map((topic, idx) => (
                      <div
                        key={topic.id}
                        className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center bg-[#FAF9F5] border border-[#ECEAE3] rounded-xl p-2.5"
                      >
                        <input
                          type="text"
                          value={topic.name}
                          onChange={(e) =>
                            updateTopicRow(topic.id, { name: e.target.value })
                          }
                          placeholder={
                            isEn
                              ? `Topic ${idx + 1} (e.g. Derivatives)`
                              : `หัวข้อที่ ${idx + 1} (เช่น อนุพันธ์, กลศาสตร์)`
                          }
                          className="sm:col-span-6 rounded-lg border border-[#DFDDD6] bg-white px-2.5 py-1.5 text-sm text-[#1F1E1D] focus:outline-none focus:border-[#1F1E1D]"
                        />

                        <label className="sm:col-span-3 flex items-center gap-1.5 text-[11px] text-[#6B6A65]">
                          <span className="shrink-0">
                            {isEn ? "Conf:" : "มั่นใจ:"}
                          </span>
                          <select
                            value={topic.confidence}
                            onChange={(e) =>
                              updateTopicRow(topic.id, {
                                confidence: Number(e.target.value) as
                                  | 1
                                  | 2
                                  | 3
                                  | 4
                                  | 5,
                              })
                            }
                            className="w-full rounded-lg border border-[#DFDDD6] bg-white px-2 py-1 text-xs text-[#1F1E1D]"
                          >
                            <option value={1}>
                              1 - {isEn ? "Very weak" : "อ่อนมาก"}
                            </option>
                            <option value={2}>
                              2 - {isEn ? "Weak" : "ยังไม่แม่น"}
                            </option>
                            <option value={3}>
                              3 - {isEn ? "Medium" : "ปานกลาง"}
                            </option>
                            <option value={4}>
                              4 - {isEn ? "Good" : "ค่อนข้างแม่น"}
                            </option>
                            <option value={5}>
                              5 - {isEn ? "Strong" : "แม่นแล้ว"}
                            </option>
                          </select>
                        </label>

                        <div className="sm:col-span-3 flex items-center gap-1.5">
                          <select
                            value={topic.weight}
                            onChange={(e) =>
                              updateTopicRow(topic.id, {
                                weight: Number(e.target.value) as 1 | 2 | 3,
                              })
                            }
                            className="flex-1 rounded-lg border border-[#DFDDD6] bg-white px-2 py-1 text-xs text-[#1F1E1D]"
                          >
                            <option value={1}>
                              {isEn ? "Low wt" : "ออกน้อย"}
                            </option>
                            <option value={2}>
                              {isEn ? "Normal wt" : "ออกปานกลาง"}
                            </option>
                            <option value={3}>
                              {isEn ? "High yield" : "ออกสอบหนัก"}
                            </option>
                          </select>
                          <button
                            type="button"
                            onClick={() => removeTopicRow(topic.id)}
                            disabled={draftTopics.length <= 1}
                            className="p-1.5 rounded-lg text-[#8C8A84] hover:text-[#1F1E1D] disabled:opacity-30 cursor-pointer"
                            aria-label="Remove topic"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => addTopicRow("")}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#1F1E1D] hover:underline cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{isEn ? "Add topic" : "เพิ่มหัวข้อ"}</span>
                  </button>
                </div>

                {/* Optional Source Notes for Auto Daily Quiz/Flashcards */}
                <label className="block space-y-1 text-xs">
                  <span className="font-medium text-[#1F1E1D]">
                    {isEn
                      ? "Reference notes for daily quizzes & flashcards (optional)"
                      : "โน้ต/เนื้อหาอ้างอิงสำหรับสุ่มข้อสอบและแฟลชการ์ดประจำวัน (ถ้ามี)"}
                  </span>
                  <textarea
                    rows={3}
                    value={sourceNotes}
                    onChange={(e) => setSourceNotes(e.target.value)}
                    placeholder={
                      isEn
                        ? "Paste key notes here so clicking a daily task automatically generates a quiz or flashcard deck. If left blank, QuizCraft will try matching your saved Study History."
                        : "วางเนื้อหาบทเรียนที่นี่เพื่อให้กดภารกิจประจำวันแล้วสุ่มข้อสอบ/แฟลชการ์ดอัตโนมัติได้ทันที (หากเว้นว่าง ระบบจะดึงจากประวัติการเรียนที่ตรงวิชาให้อัตโนมัติ)"
                    }
                    className="w-full rounded-xl border border-[#DFDDD6] bg-[#FAF9F5] px-3 py-2 text-xs text-[#1F1E1D] focus:outline-none focus:border-[#1F1E1D] resize-y"
                  />
                </label>

                {/* Options */}
                <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-[#1F1E1D]">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeRestDays}
                      onChange={(e) => setIncludeRestDays(e.target.checked)}
                      className="accent-[#1F1E1D]"
                    />
                    <span>
                      {isEn
                        ? "Lighter weekly buffer day (for plans ≥ 14 days)"
                        : "เว้นวันผ่อนเบาประจำสัปดาห์ (สำหรับแผน ≥ 14 วัน)"}
                    </span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={enrichWithAi}
                      onChange={(e) => setEnrichWithAi(e.target.checked)}
                      className="accent-[#1F1E1D]"
                    />
                    <span>
                      {isEn
                        ? "Add AI coaching tips & exam traps"
                        : "เสริมเทคนิคและคำถามเช็กความจำด้วย AI"}
                    </span>
                  </label>
                </div>

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#ECEAE3]">
                  {plans.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setIsCreatorOpen(false)}
                      className="px-4 py-2 rounded-xl border border-[#DFDDD6] bg-white hover:bg-[#EFECE4] text-xs font-medium text-[#1F1E1D] cursor-pointer"
                    >
                      {isEn ? "Cancel" : "ยกเลิก"}
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={
                      isCreating ||
                      !examName.trim() ||
                      draftTopics.every((t) => !t.name.trim())
                    }
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1F1E1D] hover:bg-[#33322F] disabled:bg-[#DFDDD6] disabled:text-[#8C8A84] text-white text-xs font-medium cursor-pointer"
                  >
                    {isCreating ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {isCreating
                        ? isEn
                          ? "Building schedule..."
                          : "กำลังจัดตาราง..."
                        : isEn
                          ? "Generate Study Plan"
                          : "สร้างแผนอ่านหนังสือ"}
                    </span>
                  </button>
                </div>
              </form>
            )}

            {/* Active Plan View */}
            {activePlan && planMetrics ? (
              <div className="space-y-5">
                {/* Countdown & Progress Hero */}
                <div className="bg-white border border-[#E5E3DC] rounded-2xl p-5 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h2 className="text-lg font-semibold text-[#1F1E1D]">
                          {activePlan.examName}
                        </h2>
                        <span className="text-xs font-medium px-2.5 py-0.5 rounded-full bg-[#EFECE4] text-[#1F1E1D] border border-[#DFDDD6]">
                          {planMetrics.daysLeft > 0
                            ? isEn
                              ? `${planMetrics.daysLeft} days left`
                              : `เหลือ ${planMetrics.daysLeft} วัน`
                            : planMetrics.daysLeft === 0
                              ? isEn
                                ? "Exam Day!"
                                : "วันสอบวันนี้!"
                              : isEn
                                ? "Completed"
                                : "ผ่านวันสอบแล้ว"}
                        </span>
                      </div>
                      <p className="text-xs text-[#6B6A65] mt-1">
                        {formatShortDate(activePlan.examDateKey, language)} ·{" "}
                        {activePlan.dailyMinutes}{" "}
                        {isEn ? "min/day" : "นาที/วัน"} ·{" "}
                        {isEn ? "Target" : "เป้า"} {activePlan.targetScore}% ·{" "}
                        {isEn ? "Spacing gap" : "เว้นระยะ"} ~
                        {activePlan.optimalGapDays} {isEn ? "d" : "วัน"}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 flex-wrap">
                      <button
                        type="button"
                        disabled={isEnrichingPlanId === activePlan.id}
                        onClick={() => void onEnrichPlan(activePlan)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#DFDDD6] bg-[#FAF9F5] hover:bg-[#EFECE4] text-xs font-medium text-[#1F1E1D] cursor-pointer disabled:opacity-60"
                      >
                        {isEnrichingPlanId === activePlan.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Sparkles className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {activePlan.aiMeta
                            ? isEn
                              ? "Refresh AI Tips"
                              : "อัปเดตคำแนะนำ AI"
                            : isEn
                              ? "Add AI Tips"
                              : "เสริมคำแนะนำ AI"}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          onDeletePlan(activePlan.id);
                          setSelectedPlanId(null);
                        }}
                        className="p-2 rounded-xl border border-[#DFDDD6] bg-white hover:bg-[#F8E9E7] text-[#6B6A65] hover:text-[#8E2B22] cursor-pointer"
                        title={isEn ? "Delete plan" : "ลบแผนนี้"}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Completion bar */}
                  <div>
                    <div className="flex items-center justify-between text-xs mb-1.5">
                      <span className="text-[#6B6A65]">
                        {isEn
                          ? `${planMetrics.done}/${planMetrics.total} tasks completed`
                          : `ทำเสร็จแล้ว ${planMetrics.done}/${planMetrics.total} รอบ`}
                      </span>
                      <span className="font-semibold text-[#1F1E1D]">
                        {planMetrics.pct}%
                      </span>
                    </div>
                    <div className="h-2.5 rounded-full bg-[#EFECE4] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#1F1E1D] transition-all"
                        style={{ width: `${planMetrics.pct}%` }}
                      />
                    </div>
                  </div>

                  {/* AI Strategy Meta */}
                  {activePlan.aiMeta && (
                    <div className="rounded-xl bg-[#FAF9F5] border border-[#ECEAE3] p-3.5 space-y-1.5 text-xs">
                      <p className="font-semibold text-[#1F1E1D] flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>
                          {isEn ? "AI Exam Strategy" : "กลยุทธ์แนะนำจาก AI"}
                        </span>
                      </p>
                      <p className="text-[#4A4945] leading-relaxed">
                        {activePlan.aiMeta.strategySummary}
                      </p>
                      <p className="text-[#6B6A65] leading-relaxed">
                        <strong>
                          {isEn ? "Before exam: " : "วันก่อนสอบ: "}
                        </strong>
                        {activePlan.aiMeta.examDayTip}
                      </p>
                    </div>
                  )}
                </div>

                {/* Adaptive Rebalance Banner for Overdue Tasks */}
                {planMetrics.overdue.length > 0 && (
                  <div className="bg-[#FDF8F6] border border-[#E6C5C1] rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <AlertTriangle className="w-5 h-5 text-[#8E2B22] shrink-0 mt-0.5" />
                      <div>
                        <p className="text-sm font-medium text-[#8E2B22]">
                          {isEn
                            ? `You have ${planMetrics.overdue.length} missed session(s)`
                            : `มีรอบทบทวนค้าง ${planMetrics.overdue.length} รายการ`}
                        </p>
                        <p className="text-xs text-[#6B6A65] mt-0.5">
                          {isEn
                            ? "Don't cram everything tonight. Rebalance to spread priority retrieval tasks across remaining days."
                            : "ไม่ต้องอัดทุกอย่างคืนเดียว กดปรับตารางเพื่อกระจายงานสำคัญไปยังวันที่เหลือตามเวลาที่ไหว"}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRebalanceClick(activePlan.id)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#8E2B22] hover:bg-[#73211A] text-white text-xs font-medium cursor-pointer shrink-0"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>
                        {isEn ? "Rebalance Schedule" : "ปรับตารางอัตโนมัติ"}
                      </span>
                    </button>
                  </div>
                )}

                {/* Today's Queue */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-[#1F1E1D]">
                      {isEn
                        ? `Today's Queue (${formatShortDate(todayKey, language)})`
                        : `ภารกิจวันนี้ (${formatShortDate(todayKey, language)})`}
                    </h3>
                    <span className="text-xs text-[#6B6A65]">
                      {planMetrics.todayMinutes > 0
                        ? isEn
                          ? `${planMetrics.todayMinutes} min remaining`
                          : `เหลืออีก ${planMetrics.todayMinutes} นาที`
                        : isEn
                          ? "All caught up!"
                          : "ครบตามเป้าวันนี้แล้ว"}
                    </span>
                  </div>
                  {planMetrics.todayTasks.length === 0 ? (
                    <div className="bg-white border border-dashed border-[#DFDDD6] rounded-2xl p-4 text-xs text-[#6B6A65]">
                      {isEn
                        ? "No sessions scheduled today. Check your upcoming spaced checkpoints below or review weak concepts in Analytics."
                        : "วันนี้ไม่มีภารกิจที่กำหนดไว้ สามารถพักผ่อนหรือดูรอบทบทวนถัดไปด้านล่างได้"}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {planMetrics.todayTasks.map((t) =>
                        renderTaskRow(activePlan, t)
                      )}
                    </div>
                  )}
                </div>

                {/* Full Phased Timeline */}
                <div className="space-y-4">
                  {(
                    [
                      "foundation",
                      "spaced_mastery",
                      "simulation_taper",
                    ] as StudyPhase[]
                  ).map((phase) => {
                    const phaseTasks = planMetrics.byPhase[phase];
                    if (phaseTasks.length === 0) return null;
                    const pDone = phaseTasks.filter((t) => t.completed).length;
                    return (
                      <div key={phase} className="space-y-2.5">
                        <div className="flex items-center justify-between border-b border-[#E5E3DC] pb-1.5">
                          <h3 className="text-xs font-semibold uppercase tracking-wide text-[#4A4945]">
                            {phaseTitle(phase)}
                          </h3>
                          <span className="text-[11px] text-[#6B6A65]">
                            {pDone}/{phaseTasks.length}
                          </span>
                        </div>
                        <div className="space-y-2">
                          {phaseTasks.map((t) => renderTaskRow(activePlan, t))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              !isCreatorOpen && (
                <div className="bg-white border border-dashed border-[#DFDDD6] rounded-2xl p-10 text-center space-y-2">
                  <p className="text-sm font-medium text-[#1F1E1D]">
                    {isEn
                      ? "No exam study plan yet"
                      : "ยังไม่มีแผนการอ่านหนังสือสอบ"}
                  </p>
                  <button
                    type="button"
                    onClick={() => setIsCreatorOpen(true)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1F1E1D] text-white text-xs font-medium cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{isEn ? "Create Plan" : "สร้างแผนแรกเลย"}</span>
                  </button>
                </div>
              )
            )}
          </div>
        )}
      </div>
    </div>
  );
}
