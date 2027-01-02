"use client";

import React, { useMemo, useState } from "react";
import { scaleLinear, scalePoint } from "d3-scale";
import { line as d3Line, area as d3Area, curveMonotoneX } from "d3-shape";
import {
  TrendingUp,
  TrendingDown,
  Target,
  Flame,
  Clock,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  BookOpen,
  MessageSquare,
  RefreshCw,
  ArrowRight,
  BarChart3,
  Calendar,
  Check,
  Trash2,
} from "lucide-react";
import {
  AnalyticsSummary,
  MistakeBankItem,
  StudyPlan,
} from "@/types/study-plan";
import { diffDaysBetweenKeys, toLocalDateKey } from "@/lib/study-scheduler";
import { useLanguage } from "@/lib/language-context";

interface ProgressDashboardProps {
  analytics: AnalyticsSummary;
  activePlan: StudyPlan | null;
  mistakes: MistakeBankItem[];
  onGoToPlan: () => void;
  onRebalancePlan: (planId: string) => void;
  onAskTutor: (prompt: string) => void;
  onStartLearnPractice: (topicHint: string) => void;
  onRepairMistakes: (items: MistakeBankItem[]) => void;
  onToggleMistakeResolved: (mistakeId: string) => void;
  onDeleteMistake: (mistakeId: string) => void;
}

export function ProgressDashboard({
  analytics,
  activePlan,
  mistakes,
  onGoToPlan,
  onRebalancePlan,
  onAskTutor,
  onStartLearnPractice,
  onRepairMistakes,
  onToggleMistakeResolved,
  onDeleteMistake,
}: ProgressDashboardProps) {
  const { language } = useLanguage();
  const isEn = language === "en";
  const todayKey = toLocalDateKey();
  const unresolvedMistakes = mistakes.filter((m) => !m.resolved);

  const daysUntilExam = activePlan
    ? diffDaysBetweenKeys(todayKey, activePlan.examDateKey)
    : null;

  const [selectedSubject, setSelectedSubject] = useState<string>("__all__");
  const targetScore = activePlan?.targetScore ?? 80;

  const filteredScoreTrend = useMemo(() => {
    if (selectedSubject === "__all__") return analytics.scoreTrend;
    return analytics.scoreTrend.filter(
      (pt) => pt.subject.toLowerCase() === selectedSubject.toLowerCase()
    );
  }, [analytics.scoreTrend, selectedSubject]);

  // Build crisp SVG score trend chart using already-installed d3-scale / d3-shape
  const chart = useMemo(() => {
    const points = filteredScoreTrend;
    if (points.length === 0) return null;

    const width = 640;
    const height = 210;
    const margin = { top: 20, right: 24, bottom: 32, left: 38 };
    const innerW = width - margin.left - margin.right;
    const innerH = height - margin.top - margin.bottom;

    const xScale = scalePoint<number>()
      .domain(points.map((_, i) => i))
      .range([0, innerW])
      .padding(points.length === 1 ? 0.5 : 0.12);

    const yScale = scaleLinear().domain([0, 100]).range([innerH, 0]);

    const lineGen = d3Line<number>()
      .x((i) => xScale(i) ?? 0)
      .y((i) => yScale(points[i].score))
      .curve(curveMonotoneX);

    const areaGen = d3Area<number>()
      .x((i) => xScale(i) ?? 0)
      .y0(innerH)
      .y1((i) => yScale(points[i].score))
      .curve(curveMonotoneX);

    const indices = points.map((_, i) => i);
    const pathD = points.length >= 2 ? lineGen(indices) || "" : "";
    const areaD = points.length >= 2 ? areaGen(indices) || "" : "";

    return {
      width,
      height,
      margin,
      innerW,
      innerH,
      xScale,
      yScale,
      pathD,
      areaD,
      points,
    };
  }, [filteredScoreTrend]);

  const heatmapColorClass = (intensity: 0 | 1 | 2 | 3 | 4) => {
    switch (intensity) {
      case 0:
        return "bg-[#EFECE4] border-[#E5E3DC]";
      case 1:
        return "bg-[#D5D3C9] border-[#C9C6BA]";
      case 2:
        return "bg-[#9E9B91] border-[#8F8C82]";
      case 3:
        return "bg-[#57554F] border-[#4B4943]";
      case 4:
        return "bg-[#1F1E1D] border-[#1F1E1D]";
    }
  };

  const statusBadge = (status: "mastery" | "developing" | "focus") => {
    if (status === "mastery") {
      return {
        label: isEn ? "Mastery" : "แม่นแล้ว",
        className: "bg-[#E7F0EA] text-[#26543A] border-[#C6DDCE]",
        barClass: "bg-[#2E6B48]",
      };
    }
    if (status === "developing") {
      return {
        label: isEn ? "Developing" : "กำลังพัฒนา",
        className: "bg-[#F6EFE1] text-[#7D5313] border-[#E6D3B1]",
        barClass: "bg-[#A9701B]",
      };
    }
    return {
      label: isEn ? "Needs Focus" : "ควรเน้นเพิ่ม",
      className: "bg-[#F8E9E7] text-[#8E2B22] border-[#E6C5C1]",
      barClass: "bg-[#B53D32]",
    };
  };

  const formatDuration = (mins: number) => {
    if (mins < 60) return `${mins} ${isEn ? "m" : "นาที"}`;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m > 0
      ? `${h}${isEn ? "h" : " ชม."} ${m}${isEn ? "m" : " น."}`
      : `${h} ${isEn ? "h" : "ชม."}`;
  };

  const hasAnyRealData =
    analytics.totalAttempts > 0 ||
    analytics.activeDaysLast28 > 0 ||
    analytics.savedSummariesCount > 0 ||
    analytics.savedQuizzesCount > 0;

  return (
    <div className="space-y-5">
      {/* KPI Summary Row (100% Real Data) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-[#E5E3DC] rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-[#6B6A65]">
            <span>{isEn ? "Average Score" : "คะแนนเฉลี่ยรวม"}</span>
            <Target className="w-4 h-4 text-[#6B6A65]" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-semibold tracking-tight text-[#1F1E1D]">
              {analytics.avgScore !== null ? `${analytics.avgScore}%` : "—"}
            </span>
            {analytics.recentScoreDelta !== null &&
              analytics.recentScoreDelta !== 0 && (
                <span
                  className={`inline-flex items-center gap-0.5 text-[11px] font-medium ${
                    analytics.recentScoreDelta > 0
                      ? "text-[#26543A]"
                      : "text-[#8E2B22]"
                  }`}
                >
                  {analytics.recentScoreDelta > 0 ? (
                    <TrendingUp className="w-3 h-3" />
                  ) : (
                    <TrendingDown className="w-3 h-3" />
                  )}
                  {analytics.recentScoreDelta > 0 ? "+" : ""}
                  {analytics.recentScoreDelta}%
                </span>
              )}
          </div>
          <p className="text-[11px] text-[#8C8A84] mt-1">
            {analytics.totalAttempts > 0
              ? isEn
                ? `From ${analytics.totalAttempts} scored quiz${analytics.totalAttempts === 1 ? "" : "zes"}`
                : `จากข้อสอบที่ตรวจแล้ว ${analytics.totalAttempts} ชุด`
              : isEn
                ? "Complete a quiz to track"
                : "ทำข้อสอบ 1 ชุดเพื่อเริ่มวัดผล"}
          </p>
        </div>

        <div className="bg-white border border-[#E5E3DC] rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-[#6B6A65]">
            <span>{isEn ? "Questions Done" : "ข้อที่ฝึกทำแล้ว"}</span>
            <CheckCircle2 className="w-4 h-4 text-[#6B6A65]" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-semibold tracking-tight text-[#1F1E1D]">
              {analytics.totalQuestionsPracticed}
            </span>
          </div>
          <p className="text-[11px] text-[#8C8A84] mt-1">
            {isEn
              ? `${analytics.savedSummariesCount} summaries · ${analytics.savedQuizzesCount} saved`
              : `สรุป ${analytics.savedSummariesCount} · บันทึกข้อสอบ ${analytics.savedQuizzesCount}`}
          </p>
        </div>

        <div className="bg-white border border-[#E5E3DC] rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-[#6B6A65]">
            <span>{isEn ? "Study Streak" : "เรียนต่อเนื่อง"}</span>
            <Flame className="w-4 h-4 text-[#6B6A65]" />
          </div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="text-2xl font-semibold tracking-tight text-[#1F1E1D]">
              {analytics.currentStreakDays}
            </span>
            <span className="text-xs text-[#6B6A65]">
              {isEn ? "days" : "วัน"}
            </span>
          </div>
          <p className="text-[11px] text-[#8C8A84] mt-1">
            {isEn
              ? `${analytics.activeDaysLast7}/7 active days this week`
              : `สัปดาห์นี้เรียน ${analytics.activeDaysLast7}/7 วัน`}
          </p>
        </div>

        <div className="bg-white border border-[#E5E3DC] rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-[#6B6A65]">
            <span>
              {activePlan
                ? isEn
                  ? "Exam Countdown"
                  : "นับถอยหลังวันสอบ"
                : isEn
                  ? "Study Time"
                  : "เวลาฝึกสะสม"}
            </span>
            {activePlan ? (
              <Calendar className="w-4 h-4 text-[#6B6A65]" />
            ) : (
              <Clock className="w-4 h-4 text-[#6B6A65]" />
            )}
          </div>
          <div className="mt-2 flex items-baseline gap-1.5">
            {activePlan && daysUntilExam !== null ? (
              <>
                <span className="text-2xl font-semibold tracking-tight text-[#1F1E1D]">
                  {daysUntilExam > 0 ? daysUntilExam : 0}
                </span>
                <span className="text-xs text-[#6B6A65]">
                  {daysUntilExam === 0
                    ? isEn
                      ? "today!"
                      : "วันนี้!"
                    : isEn
                      ? "days left"
                      : "วัน"}
                </span>
              </>
            ) : (
              <span className="text-2xl font-semibold tracking-tight text-[#1F1E1D]">
                {formatDuration(analytics.totalStudyMinutes)}
              </span>
            )}
          </div>
          <p className="text-[11px] text-[#8C8A84] mt-1 truncate">
            {activePlan
              ? `${formatDuration(analytics.totalStudyMinutes)} · ${activePlan.examName}`
              : isEn
                ? "No active exam plan"
                : "ยังไม่ได้ตั้งวันสอบ"}
          </p>
        </div>
      </div>

      {/* Actionable SRL Insights (Appraisal -> Next Action) */}
      {analytics.insights.length > 0 && (
        <div className="space-y-2.5">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-[#6B6A65] px-0.5">
            {isEn ? "Actionable Recommendations" : "คำแนะนำจากข้อมูลจริงของคุณ"}
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {analytics.insights.map((ins) => {
              const Icon =
                ins.tone === "warning"
                  ? AlertTriangle
                  : ins.tone === "positive"
                    ? Sparkles
                    : ArrowRight;
              const badgeColor =
                ins.tone === "warning"
                  ? "bg-[#F6EFE1] text-[#7D5313] border-[#E6D3B1]"
                  : ins.tone === "positive"
                    ? "bg-[#E7F0EA] text-[#26543A] border-[#C6DDCE]"
                    : "bg-[#EFECE4] text-[#1F1E1D] border-[#DFDDD6]";

              return (
                <div
                  key={ins.id}
                  className="bg-white border border-[#E5E3DC] rounded-2xl p-4 flex flex-col justify-between gap-3"
                >
                  <div className="flex items-start gap-3">
                    <span
                      className={`w-8 h-8 rounded-xl border flex items-center justify-center shrink-0 ${badgeColor}`}
                    >
                      <Icon className="w-4 h-4" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-[#1F1E1D]">
                        {ins.title}
                      </p>
                      <p className="text-xs text-[#6B6A65] leading-relaxed mt-1">
                        {ins.detail}
                      </p>
                    </div>
                  </div>
                  {ins.ctaLabel && ins.ctaType && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          if (ins.ctaType === "open_plan") {
                            onGoToPlan();
                          } else if (
                            ins.ctaType === "rebalance" &&
                            ins.ctaTarget
                          ) {
                            onRebalancePlan(ins.ctaTarget);
                          } else if (
                            ins.ctaType === "ask_tutor" &&
                            ins.ctaTarget
                          ) {
                            onAskTutor(
                              isEn
                                ? `Help me strengthen my weak topic "${ins.ctaTarget}". Explain core concepts briefly and quiz me with 3 targeted practice questions with feedback.`
                                : `ช่วยติวหัวข้อ "${ins.ctaTarget}" ที่คะแนนฉันยังอ่อนหน่อย สรุปแก่นสำคัญแบบกระชับแล้วออกคำถามทดสอบ 3 ข้อพร้อมเฉลยอธิบายให้ฉันลองตอบทีละข้อ`
                            );
                          } else if (
                            ins.ctaType === "practice_subject" &&
                            ins.ctaTarget
                          ) {
                            onStartLearnPractice(ins.ctaTarget);
                          }
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#1F1E1D] hover:bg-[#33322F] text-white text-xs font-medium transition-colors cursor-pointer"
                      >
                        {ins.ctaType === "rebalance" && (
                          <RefreshCw className="w-3.5 h-3.5" />
                        )}
                        <span>{ins.ctaLabel}</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Score Trend Chart + 28-Day Spacing Heatmap */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 bg-white border border-[#E5E3DC] rounded-2xl p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div>
              <h3 className="text-sm font-semibold text-[#1F1E1D] flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-[#6B6A65]" />
                <span>
                  {isEn ? "Score Progression" : "พัฒนาการคะแนนสอบ"}
                </span>
              </h3>
              <p className="text-xs text-[#6B6A65] mt-0.5">
                {isEn
                  ? `Real quiz scores vs. ${targetScore}% target`
                  : `คะแนนสอบจริงเทียบกับเป้าหมาย ${targetScore}%`}
              </p>
            </div>
            <span className="text-[11px] text-[#6B6A65] bg-[#FAF9F5] border border-[#E5E3DC] px-2.5 py-1 rounded-full shrink-0">
              {isEn ? "Target" : "เป้า"} {targetScore}%
            </span>
          </div>

          {analytics.subjectStats.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-2 mb-2 no-scrollbar">
              <button
                type="button"
                onClick={() => setSelectedSubject("__all__")}
                className={`px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap border transition-colors cursor-pointer ${
                  selectedSubject === "__all__"
                    ? "bg-[#1F1E1D] text-white border-[#1F1E1D]"
                    : "bg-[#FAF9F5] text-[#6B6A65] border-[#E5E3DC] hover:text-[#1F1E1D]"
                }`}
              >
                {isEn ? "All subjects" : "ทุกวิชา"}
              </button>
              {analytics.subjectStats.map((stat) => (
                <button
                  key={stat.subject}
                  type="button"
                  onClick={() => setSelectedSubject(stat.subject)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap border transition-colors cursor-pointer ${
                    selectedSubject === stat.subject
                      ? "bg-[#1F1E1D] text-white border-[#1F1E1D]"
                      : "bg-[#FAF9F5] text-[#6B6A65] border-[#E5E3DC] hover:text-[#1F1E1D]"
                  }`}
                >
                  {stat.subject} ({stat.avgScore}%)
                </button>
              ))}
            </div>
          )}

          {chart ? (
            <div className="w-full overflow-x-auto">
              <svg
                viewBox={`0 0 ${chart.width} ${chart.height}`}
                className="w-full h-auto min-w-[360px]"
                role="img"
                aria-label={isEn ? "Score trend chart" : "กราฟพัฒนาการคะแนนสอบ"}
              >
                <g
                  transform={`translate(${chart.margin.left},${chart.margin.top})`}
                >
                  {/* Grid lines */}
                  {[0, 25, 50, 75, 100].map((tick) => (
                    <g key={tick}>
                      <line
                        x1={0}
                        x2={chart.innerW}
                        y1={chart.yScale(tick)}
                        y2={chart.yScale(tick)}
                        stroke="#ECEAE3"
                        strokeWidth={1}
                      />
                      <text
                        x={-8}
                        y={chart.yScale(tick) + 3.5}
                        textAnchor="end"
                        fontSize={10}
                        fill="#8C8A84"
                      >
                        {tick}
                      </text>
                    </g>
                  ))}

                  {/* Target line */}
                  <line
                    x1={0}
                    x2={chart.innerW}
                    y1={chart.yScale(targetScore)}
                    y2={chart.yScale(targetScore)}
                    stroke="#7D5313"
                    strokeWidth={1}
                    strokeDasharray="4 4"
                    opacity={0.75}
                  />

                  {/* Subtle area fill */}
                  {chart.areaD && (
                    <path d={chart.areaD} fill="#1F1E1D" opacity={0.06} />
                  )}

                  {/* Line */}
                  {chart.pathD && (
                    <path
                      d={chart.pathD}
                      fill="none"
                      stroke="#1F1E1D"
                      strokeWidth={2}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  )}

                  {/* Points & labels */}
                  {chart.points.map((pt, idx) => {
                    const cx = chart.xScale(idx) ?? 0;
                    const cy = chart.yScale(pt.score);
                    const showLabel =
                      chart.points.length <= 8 ||
                      idx === 0 ||
                      idx === chart.points.length - 1 ||
                      idx % Math.ceil(chart.points.length / 6) === 0;
                    return (
                      <g key={pt.id}>
                        <circle
                          cx={cx}
                          cy={cy}
                          r={4}
                          fill="#FAF9F5"
                          stroke="#1F1E1D"
                          strokeWidth={2}
                        >
                          <title>{`${pt.subject}: ${pt.score}% (${pt.label})`}</title>
                        </circle>
                        <text
                          x={cx}
                          y={Math.max(10, cy - 9)}
                          textAnchor="middle"
                          fontSize={10}
                          fontWeight={600}
                          fill="#1F1E1D"
                        >
                          {pt.score}%
                        </text>
                        {showLabel && (
                          <text
                            x={cx}
                            y={chart.innerH + 18}
                            textAnchor="middle"
                            fontSize={10}
                            fill="#8C8A84"
                          >
                            {pt.label}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </g>
              </svg>
            </div>
          ) : (
            <div className="h-[190px] rounded-xl bg-[#FAF9F5] border border-dashed border-[#DFDDD6] flex flex-col items-center justify-center text-center px-6 gap-2">
              <p className="text-sm font-medium text-[#1F1E1D]">
                {isEn
                  ? "No scored quizzes yet"
                  : "ยังไม่มีข้อมูลคะแนนสอบจริง"}
              </p>
              <p className="text-xs text-[#6B6A65] max-w-sm leading-relaxed">
                {isEn
                  ? "Finish a practice quiz in the Learn tab and your real score curve will appear here automatically."
                  : "เมื่อทำข้อสอบในแท็บ \"เรียนรู้\" เสร็จ ระบบจะบันทึกคะแนนและวาดกราฟพัฒนาการให้อัตโนมัติ (ไม่มีข้อมูลจำลอง)"}
              </p>
              <button
                type="button"
                onClick={() => onStartLearnPractice("")}
                className="mt-1 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1F1E1D] text-white text-xs font-medium cursor-pointer"
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span>{isEn ? "Go to Learn" : "ไปหน้าทำข้อสอบ"}</span>
              </button>
            </div>
          )}
        </div>

        {/* 28-Day Distributed Practice Heatmap */}
        <div className="bg-white border border-[#E5E3DC] rounded-2xl p-4 sm:p-5 flex flex-col justify-between">
          <div>
            <h3 className="text-sm font-semibold text-[#1F1E1D]">
              {isEn ? "28-Day Consistency" : "ความสม่ำเสมอ 28 วัน"}
            </h3>
            <p className="text-xs text-[#6B6A65] mt-0.5 leading-relaxed">
              {isEn
                ? "Spreading sessions beats cramming (Dunlosky et al., 2013)."
                : "การกระจายวันทบทวนช่วยจำได้ดีกว่าการอัดวันเดียว"}
            </p>

            <div className="grid grid-cols-7 gap-1.5 mt-4">
              {analytics.heatmap28.map((day) => (
                <div
                  key={day.dateKey}
                  title={`${day.dateKey}: ${day.sessions} ${isEn ? "session(s)" : "รอบ"}, ${day.minutes} ${isEn ? "min" : "นาที"}`}
                  className={`aspect-square rounded-md border flex items-center justify-center text-[9px] font-medium transition-colors ${heatmapColorClass(day.intensity)} ${
                    day.intensity >= 3
                      ? "text-white/90"
                      : "text-[#6B6A65]/80"
                  }`}
                >
                  {day.dayLabel}
                </div>
              ))}
            </div>
          </div>

          <div className="mt-4 pt-3 border-t border-[#ECEAE3] flex items-center justify-between text-[11px] text-[#6B6A65]">
            <span>
              {isEn
                ? `${analytics.activeDaysLast28}/28 active days`
                : `เรียน ${analytics.activeDaysLast28}/28 วัน`}
            </span>
            <div className="flex items-center gap-1">
              <span>{isEn ? "Less" : "น้อย"}</span>
              {([0, 1, 2, 3, 4] as const).map((lvl) => (
                <span
                  key={lvl}
                  className={`w-2.5 h-2.5 rounded-xs border ${heatmapColorClass(lvl)}`}
                />
              ))}
              <span>{isEn ? "More" : "มาก"}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Subject Mastery & Weak Concepts */}
      {hasAnyRealData && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Subject Breakdown */}
          <div className="bg-white border border-[#E5E3DC] rounded-2xl p-4 sm:p-5">
            <h3 className="text-sm font-semibold text-[#1F1E1D]">
              {isEn ? "Subject Mastery" : "ระดับความแม่นแยกรายวิชา"}
            </h3>
            <p className="text-xs text-[#6B6A65] mt-0.5 mb-3">
              {isEn
                ? "Sorted weakest-first so you know where to spend effort"
                : "เรียงจากวิชาที่คะแนนน้อยสุดก่อน เพื่อจัดลำดับความสำคัญได้ง่าย"}
            </p>

            {analytics.subjectStats.length === 0 ? (
              <p className="text-xs text-[#8C8A84] py-6 text-center">
                {isEn
                  ? "No subject quiz scores recorded yet."
                  : "ยังไม่มีคะแนนสอบแยกรายวิชา"}
              </p>
            ) : (
              <div className="space-y-3">
                {analytics.subjectStats.map((stat) => {
                  const badge = statusBadge(stat.status);
                  return (
                    <div
                      key={stat.subject}
                      className="rounded-xl border border-[#ECEAE3] bg-[#FAF9F5] p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <span className="text-sm font-medium text-[#1F1E1D] truncate block">
                            {stat.subject}
                          </span>
                          <span className="text-[11px] text-[#6B6A65]">
                            {isEn
                              ? `${stat.correctQuestions}/${stat.totalQuestions} correct · ${stat.attempts} quiz${stat.attempts === 1 ? "" : "zes"}`
                              : `ถูก ${stat.correctQuestions}/${stat.totalQuestions} ข้อ · ทำ ${stat.attempts} ชุด`}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span
                            className={`text-[11px] font-medium px-2 py-0.5 rounded-full border ${badge.className}`}
                          >
                            {badge.label}
                          </span>
                          <span className="text-sm font-semibold text-[#1F1E1D] w-10 text-right">
                            {stat.avgScore}%
                          </span>
                        </div>
                      </div>
                      <div className="mt-2 h-2 rounded-full bg-[#E5E3DC] overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${badge.barClass}`}
                          style={{ width: `${Math.max(2, stat.avgScore)}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Weak Concepts Drill List */}
          <div className="bg-white border border-[#E5E3DC] rounded-2xl p-4 sm:p-5">
            <h3 className="text-sm font-semibold text-[#1F1E1D]">
              {isEn ? "Weak Concepts to Drill" : "มโนทัศน์ที่ตอบผิดบ่อย"}
            </h3>
            <p className="text-xs text-[#6B6A65] mt-0.5 mb-3">
              {isEn
                ? "Automatically extracted from wrong quiz answers"
                : "ดึงจากข้อที่คุณตอบผิดจริงในแบบทดสอบ"}
            </p>

            {analytics.weakConcepts.length === 0 ? (
              <p className="text-xs text-[#8C8A84] py-6 text-center leading-relaxed">
                {isEn
                  ? "No missed concepts recorded yet. Once you complete a quiz with wrong answers, weak concepts will appear here for targeted drilling."
                  : "ยังไม่มีบันทึกจุดผิด เมื่อคุณทำแบบทดสอบใหม่ ระบบจะสรุปมโนทัศน์ที่ผิดบ่อยไว้ที่นี่ให้กดทบทวนได้ทันที"}
              </p>
            ) : (
              <div className="space-y-2.5">
                {analytics.weakConcepts.map((wc) => (
                  <div
                    key={`${wc.subject}::${wc.concept}`}
                    className="rounded-xl border border-[#ECEAE3] bg-[#FAF9F5] p-3 flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-medium text-[#1F1E1D]">
                          {wc.concept}
                        </span>
                        <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-[#F8E9E7] text-[#8E2B22] border border-[#E6C5C1]">
                          {isEn
                            ? `${wc.missCount} miss${wc.missCount === 1 ? "" : "es"}`
                            : `ผิด ${wc.missCount} ครั้ง`}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#6B6A65] mt-0.5">
                        {wc.subject}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        onAskTutor(
                          isEn
                            ? `I missed "${wc.concept}" (${wc.subject}) in a quiz. Explain why students commonly get this wrong, then give me 2 practice questions.`
                            : `ฉันตอบผิดเรื่อง "${wc.concept}" (วิชา ${wc.subject}) บ่อย ช่วยอธิบายจุดที่คนมักเข้าใจผิด แล้วลองออกโจทย์ฝึกให้ฉัน 2 ข้อหน่อย`
                        )
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#DFDDD6] bg-white hover:bg-[#EFECE4] text-[11px] font-medium text-[#1F1E1D] shrink-0 cursor-pointer"
                    >
                      <MessageSquare className="w-3 h-3" />
                      <span>{isEn ? "Drill" : "ติว"}</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Mistake Bank + Targeted Repair Quiz */}
      <div className="bg-white border border-[#E5E3DC] rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-[#1F1E1D] flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-[#8E2B22]" />
              <span>
                {isEn ? "Mistake Bank" : "คลังข้อผิดพลาดอัตโนมัติ"}
              </span>
              {unresolvedMistakes.length > 0 && (
                <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-[#F8E9E7] text-[#8E2B22] border border-[#E6C5C1]">
                  {unresolvedMistakes.length} {isEn ? "to fix" : "ข้อที่ต้องซ่อม"}
                </span>
              )}
            </h3>
            <p className="text-xs text-[#6B6A65] mt-0.5">
              {isEn
                ? "Automatically collects questions you missed so you can generate a targeted repair quiz."
                : "รวบรวมข้อที่เคยทำผิดจากทุกชุดไว้ที่เดียว เพื่อกดสร้างข้อสอบซ่อมเฉพาะจุดที่อ่อน"}
            </p>
          </div>

          {unresolvedMistakes.length > 0 && (
            <button
              type="button"
              onClick={() => onRepairMistakes(unresolvedMistakes.slice(0, 12))}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1F1E1D] hover:bg-[#33322F] text-white text-xs font-medium cursor-pointer shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>
                {isEn
                  ? `Repair Quiz (${Math.min(12, unresolvedMistakes.length)})`
                  : `สร้างข้อสอบซ่อมจุดที่ผิด (${Math.min(12, unresolvedMistakes.length)} ข้อ)`}
              </span>
            </button>
          )}
        </div>

        {mistakes.length === 0 ? (
          <div className="rounded-xl bg-[#FAF9F5] border border-dashed border-[#DFDDD6] p-6 text-center text-xs text-[#6B6A65]">
            {isEn
              ? "No missed questions saved yet. When you answer a quiz question incorrectly, it will be added here automatically."
              : "ยังไม่มีข้อผิดพลาดที่บันทึกไว้ เมื่อทำข้อสอบในแท็บ \"เรียนรู้\" แล้วมีข้อที่ตอบผิด ระบบจะเก็บมาไว้ที่นี่ให้อัตโนมัติ"}
          </div>
        ) : (
          <div className="space-y-2.5 max-h-[380px] overflow-y-auto pr-1">
            {mistakes.slice(0, 20).map((m) => (
              <div
                key={m.id}
                className={`rounded-xl border p-3.5 flex flex-col sm:flex-row sm:items-start justify-between gap-3 ${
                  m.resolved
                    ? "bg-[#F5F3EC] border-[#E5E3DC] opacity-65"
                    : "bg-[#FAF9F5] border-[#E5E3DC]"
                }`}
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-white border border-[#DFDDD6] text-[#1F1E1D]">
                      {m.subject}
                    </span>
                    {m.keyConcept && (
                      <span className="text-[11px] text-[#6B6A65]">
                        {m.keyConcept}
                      </span>
                    )}
                    <span className="text-[11px] font-medium text-[#8E2B22]">
                      {isEn
                        ? `Missed ${m.missCount}x`
                        : `ผิด ${m.missCount} ครั้ง`}
                    </span>
                  </div>
                  <p
                    className={`text-sm font-medium text-[#1F1E1D] leading-snug ${
                      m.resolved ? "line-through" : ""
                    }`}
                  >
                    {m.question}
                  </p>
                  {m.correctText && (
                    <p className="text-xs text-[#26543A]">
                      {isEn ? "Answer: " : "เฉลย: "}
                      {m.correctText}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      onAskTutor(
                        isEn
                          ? `I got this question wrong (${m.subject}): "${m.question}". Correct answer is "${m.correctText}". Explain clearly why, and test me with 1 similar question.`
                          : `ฉันทำข้อนี้ผิด (${m.subject}): "${m.question}" เฉลยคือ "${m.correctText}" ช่วยอธิบายให้เข้าใจง่ายๆ แล้วออกโจทย์คล้ายๆ กันอีก 1 ข้อให้ลองทำ`
                      )
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#DFDDD6] bg-white hover:bg-[#EFECE4] text-[11px] font-medium text-[#1F1E1D] cursor-pointer"
                  >
                    <MessageSquare className="w-3 h-3" />
                    <span>{isEn ? "Tutor" : "ติว"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleMistakeResolved(m.id)}
                    title={
                      m.resolved
                        ? isEn
                          ? "Mark unresolved"
                          : "ย้ายกลับไปทวน"
                        : isEn
                          ? "Mark mastered"
                          : "เข้าใจแล้ว"
                    }
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-medium cursor-pointer ${
                      m.resolved
                        ? "bg-[#E7F0EA] text-[#26543A] border-[#C6DDCE]"
                        : "bg-white hover:bg-[#EFECE4] text-[#1F1E1D] border-[#DFDDD6]"
                    }`}
                  >
                    <Check className="w-3 h-3" />
                    <span>
                      {m.resolved
                        ? isEn
                          ? "Fixed"
                          : "ซ่อมแล้ว"
                        : isEn
                          ? "Got it"
                          : "เข้าใจแล้ว"}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteMistake(m.id)}
                    aria-label={isEn ? "Delete mistake" : "ลบรายการ"}
                    className="p-1.5 rounded-lg text-[#8C8A84] hover:text-[#8E2B22] hover:bg-white cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
