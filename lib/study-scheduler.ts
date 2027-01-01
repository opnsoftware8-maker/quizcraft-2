import {
  StudyPhase,
  StudyPlan,
  StudyPlanTask,
  StudyTaskKind,
  StudyTopicInput,
  StudyUtilityLevel,
} from "@/types/study-plan";

/** Returns local YYYY-MM-DD key for a Date object (avoids UTC shift issues for Thailand UTC+7). */
export function toLocalDateKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function parseLocalDateKey(dateKey: string): Date {
  const parts = dateKey.split("-").map(Number);
  const y = parts[0] || 1970;
  const m = (parts[1] || 1) - 1;
  const d = parts[2] || 1;
  return new Date(y, m, d, 0, 0, 0, 0);
}

export function addDaysToDateKey(dateKey: string, deltaDays: number): string {
  const dt = parseLocalDateKey(dateKey);
  dt.setDate(dt.getDate() + deltaDays);
  return toLocalDateKey(dt);
}

export function diffDaysBetweenKeys(fromKey: string, toKey: string): number {
  const from = parseLocalDateKey(fromKey).getTime();
  const to = parseLocalDateKey(toKey).getTime();
  return Math.round((to - from) / (1000 * 60 * 60 * 24));
}

export function formatShortDate(
  dateKey: string,
  language: "th" | "en"
): string {
  try {
    const dt = parseLocalDateKey(dateKey);
    return new Intl.DateTimeFormat(language === "en" ? "en-US" : "th-TH", {
      weekday: "short",
      month: "short",
      day: "numeric",
    }).format(dt);
  } catch {
    return dateKey;
  }
}

/**
 * Cepeda et al. (2008) temporal ridgeline approximation:
 * "Spacing effects in learning: a temporal ridgeline of optimal retention"
 * (Psychological Science, 19(11), 1095-1102, N > 1,350).
 *
 * Optimal inter-study gap declines as a proportion of test delay (RI):
 *  - ~7 days delay  -> ~20-40% of RI (1-2 days)
 *  - ~21-35 days    -> ~20% of RI    (4-7 days)
 *  - ~105 days      -> ~10-12% of RI (10-13 days)
 *  - ~365 days      -> ~5-10% of RI  (18-28 days)
 */
export function computeOptimalSpacingGapDays(daysUntilExam: number): number {
  const d = Math.max(1, Math.floor(daysUntilExam));
  if (d <= 2) return 1;
  if (d <= 7) return Math.max(1, Math.round(d * 0.28));
  if (d <= 21) return Math.max(2, Math.round(d * 0.22));
  if (d <= 45) return Math.max(4, Math.round(d * 0.19));
  if (d <= 120) return Math.max(7, Math.round(d * 0.12));
  return Math.min(28, Math.max(12, Math.round(d * 0.08)));
}

export function describeSpacingRatio(
  daysUntilExam: number,
  gapDays: number,
  language: "th" | "en"
): string {
  const pct =
    daysUntilExam > 0 ? Math.round((gapDays / daysUntilExam) * 100) : 100;
  if (language === "en") {
    return `With ${daysUntilExam} day${daysUntilExam === 1 ? "" : "s"} until exam, spacing reviews ~${gapDays} day${gapDays === 1 ? "" : "s"} apart (~${pct}% of retention horizon) aligns with Cepeda et al. (2008).`;
  }
  return `เมื่อเหลือเวลาสอบ ${daysUntilExam} วัน การเว้นระยะทบทวนห่างกันราว ${gapDays} วัน (~${pct}% ของระยะรอสอบ) สอดคล้องกับงานวิจัย Cepeda et al. (2008)`;
}

/** Higher priority = weaker mastery (or lower confidence) + higher exam weight. */
export function computeTopicPriorityScore(topic: StudyTopicInput): number {
  const confidenceGap = 6 - topic.confidence; // 1..5 (5 = weakest)
  const accuracyPenalty =
    typeof topic.knownAccuracy === "number"
      ? (100 - Math.max(0, Math.min(100, topic.knownAccuracy))) / 20 // 0..5
      : confidenceGap;
  const blendedGap =
    typeof topic.knownAccuracy === "number"
      ? accuracyPenalty * 0.6 + confidenceGap * 0.4
      : confidenceGap;
  return Number((blendedGap * (0.7 + topic.weight * 0.35)).toFixed(2));
}

function getUtilityForKind(kind: StudyTaskKind): StudyUtilityLevel {
  if (kind === "retrieval" || kind === "mock_exam") return "high";
  if (kind === "interleave" || kind === "explain" || kind === "taper") {
    return "moderate";
  }
  return "foundation";
}

function getSuggestedActionForKind(
  kind: StudyTaskKind
): StudyPlanTask["suggestedAction"] {
  switch (kind) {
    case "encode":
      return "summary";
    case "retrieval":
      return "quiz";
    case "interleave":
      return "quiz";
    case "explain":
      return "subjective";
    case "mock_exam":
      return "quiz";
    case "taper":
      return "flashcards";
  }
}

function makeTaskId(prefix: string, idx: number): string {
  return `${prefix}_${idx}_${Math.random().toString(36).slice(2, 7)}`;
}

interface BuildPlanInput {
  examName: string;
  subject: string;
  examDateKey: string;
  dailyMinutes: number;
  targetScore: number;
  includeRestDays: boolean;
  topics: StudyTopicInput[];
  language: "th" | "en";
  todayKey?: string;
  sourceNotes?: string;
}

/**
 * Generates an evidence-based backward-designed study schedule:
 * - Phase 1 (Foundation): Brief encoding (capped low-utility) + immediate baseline retrieval practice
 * - Phase 2 (Spaced Mastery): Cepeda (2008) distributed checkpoints + interleaved practice + self-explanation
 * - Phase 3 (Simulation & Taper): Timed mock exams + targeted weak-topic repair + light pre-exam taper
 */
export function buildEvidenceBasedStudyPlan(input: BuildPlanInput): StudyPlan {
  const todayKey = input.todayKey || toLocalDateKey();
  const rawHorizon = diffDaysBetweenKeys(todayKey, input.examDateKey);
  const daysUntilExam = Math.max(1, rawHorizon);
  const safeDailyMinutes = Math.max(20, Math.min(480, Math.round(input.dailyMinutes)));
  const optimalGapDays = computeOptimalSpacingGapDays(daysUntilExam);
  const isEn = input.language === "en";

  const cleanTopics = input.topics
    .map((t) => ({ ...t, name: t.name.trim() }))
    .filter((t) => t.name.length > 0);

  const sortedTopics = [...cleanTopics].sort(
    (a, b) => computeTopicPriorityScore(b) - computeTopicPriorityScore(a)
  );

  // Study days go from today up to the day BEFORE exam (exam day itself is test day)
  const studyDayCount = Math.max(1, Math.min(daysUntilExam, 90));
  const studyDays: string[] = [];
  for (let i = 0; i < studyDayCount; i++) {
    const dk = addDaysToDateKey(todayKey, i);
    if (dk < input.examDateKey || studyDayCount === 1) {
      studyDays.push(dk);
    }
  }
  if (studyDays.length === 0) {
    studyDays.push(todayKey);
  }

  const totalDays = studyDays.length;
  const dayMinutesUsed = new Map<string, number>();
  const dayTaskCount = new Map<string, number>();
  const tasks: StudyPlanTask[] = [];
  let seq = 1;

  // Optional lighter buffer day every 7th day on longer horizons (>= 14 days)
  const isBufferDay = (idx: number) =>
    input.includeRestDays &&
    totalDays >= 14 &&
    idx > 0 &&
    idx < totalDays - 2 &&
    (idx + 1) % 7 === 0;

  const getDayBudget = (idx: number) =>
    isBufferDay(idx)
      ? Math.max(15, Math.round(safeDailyMinutes * 0.35))
      : safeDailyMinutes;

  const pushTask = (
    dayIdx: number,
    phase: StudyPhase,
    kind: StudyTaskKind,
    topicsForTask: StudyTopicInput[],
    duration: number,
    title: string,
    description: string,
    reviewRound?: number
  ) => {
    const clampedIdx = Math.max(0, Math.min(totalDays - 1, dayIdx));
    const dateKey = studyDays[clampedIdx];
    const dur = Math.max(10, Math.round(duration));
    tasks.push({
      id: makeTaskId("task", seq++),
      dateKey,
      phase,
      kind,
      utility: getUtilityForKind(kind),
      topicIds: topicsForTask.map((t) => t.id),
      topicLabel: topicsForTask.map((t) => t.name).join(" · "),
      title,
      description,
      durationMinutes: dur,
      completed: false,
      reviewRound,
      suggestedAction: getSuggestedActionForKind(kind),
    });
    dayMinutesUsed.set(dateKey, (dayMinutesUsed.get(dateKey) || 0) + dur);
    dayTaskCount.set(dateKey, (dayTaskCount.get(dateKey) || 0) + 1);
  };

  // Helper to pick best day around targetIdx with available budget
  const pickDayWithCapacity = (
    preferredIdx: number,
    minIdx: number,
    maxIdx: number,
    neededMinutes: number
  ): number => {
    const lo = Math.max(0, Math.min(totalDays - 1, minIdx));
    const hi = Math.max(lo, Math.min(totalDays - 1, maxIdx));
    const pref = Math.max(lo, Math.min(hi, preferredIdx));

    // Try outward from preferredIdx to find a day that fits within daily budget
    for (let offset = 0; offset <= hi - lo; offset++) {
      const candidates = offset === 0 ? [pref] : [pref + offset, pref - offset];
      for (const idx of candidates) {
        if (idx < lo || idx > hi) continue;
        if (isBufferDay(idx) && offset < hi - lo) continue;
        const used = dayMinutesUsed.get(studyDays[idx]) || 0;
        if (used + neededMinutes <= getDayBudget(idx) + 5) {
          return idx;
        }
      }
    }

    // Fallback: least-loaded non-buffer day in [lo..hi]
    let bestIdx = pref;
    let bestUsed = Infinity;
    for (let idx = lo; idx <= hi; idx++) {
      const used = dayMinutesUsed.get(studyDays[idx]) || 0;
      const effectiveUsed = isBufferDay(idx) ? used + 999 : used;
      if (effectiveUsed < bestUsed) {
        bestUsed = effectiveUsed;
        bestIdx = idx;
      }
    }
    return bestIdx;
  };

  // --- CASE A: Triage mode (1-2 days left) ---
  if (totalDays <= 2) {
    const topWeak = sortedTopics.slice(0, Math.min(4, sortedTopics.length));
    const perTopicDur = Math.max(
      15,
      Math.floor((safeDailyMinutes * 0.7) / Math.max(1, topWeak.length))
    );

    topWeak.forEach((topic) => {
      pushTask(
        0,
        "simulation_taper",
        "retrieval",
        [topic],
        perTopicDur,
        isEn
          ? `Rapid retrieval drill: ${topic.name}`
          : `ฝึกทำโจทย์ดึงความจำด่วน: ${topic.name}`,
        isEn
          ? "High-yield quiz with immediate feedback on weak areas — skip passive rereading."
          : "เน้นทำข้อสอบพร้อมตรวจเฉลยทันทีในหัวข้อที่อ่อน เลี่ยงการอ่านผ่านๆ แบบไม่ทดสอบ",
        1
      );
    });

    const lastIdx = totalDays - 1;
    if (totalDays === 2) {
      pushTask(
        lastIdx,
        "simulation_taper",
        "mock_exam",
        sortedTopics.slice(0, Math.min(5, sortedTopics.length)),
        Math.max(20, Math.round(safeDailyMinutes * 0.55)),
        isEn ? "Timed mini mock exam" : "จำลองสอบจับเวลา (ชุดย่อ)",
        isEn
          ? "Simulate real exam pacing across priority topics, then inspect every mistake."
          : "ฝึกทำโจทย์รวมหลายหัวข้อแบบจับเวลาจริง แล้ววิเคราะห์จุดผิดทุกข้อ"
      );
    }

    pushTask(
      lastIdx,
      "simulation_taper",
      "taper",
      sortedTopics.slice(0, Math.min(3, sortedTopics.length)),
      Math.max(15, Math.round(safeDailyMinutes * 0.25)),
      isEn ? "Light recall & sleep readiness" : "ทบทวนเบาๆ ก่อนสอบ & เตรียมพักผ่อน",
      isEn
        ? "Quick flashcard pass on key traps only. Stop early and protect 7-8 hours of sleep for memory consolidation."
        : "ทบทวนแฟลชการ์ดเฉพาะจุดหลอกสำคัญ แล้วหยุดอ่านเร็วเพื่อให้นอนพอ 7-8 ชม. (ช่วยล็อกความจำ)",
      2
    );
  } else {
    // --- CASE B: Full Evidence-Based 3-Phase Backward Design ---
    const taperStartIdx = totalDays - 1;
    const simDaysCount = totalDays >= 10 ? Math.max(2, Math.round(totalDays * 0.18)) : 1;
    const simStartIdx = Math.max(1, totalDays - 1 - simDaysCount);
    const foundationEndIdx = Math.max(
      0,
      Math.min(simStartIdx - 1, Math.floor(totalDays * 0.42))
    );

    const foundationDur = Math.max(
      15,
      Math.min(35, Math.round(safeDailyMinutes * 0.4))
    );
    const retrievalDur = Math.max(
      15,
      Math.min(40, Math.round(safeDailyMinutes * 0.45))
    );

    // 1) Phase 1: Foundation (capped brief encoding + immediate retrieval test)
    const firstPassDayByTopic = new Map<string, number>();

    sortedTopics.forEach((topic, tIdx) => {
      const targetIdx =
        sortedTopics.length <= 1
          ? 0
          : Math.round((tIdx / Math.max(1, sortedTopics.length - 1)) * foundationEndIdx);
      const needsEncoding =
        topic.confidence <= 3 ||
        (typeof topic.knownAccuracy === "number" && topic.knownAccuracy < 70);

      if (needsEncoding) {
        const encDay = pickDayWithCapacity(
          targetIdx,
          0,
          foundationEndIdx,
          foundationDur
        );
        pushTask(
          encDay,
          "foundation",
          "encode",
          [topic],
          Math.min(25, foundationDur),
          isEn
            ? `Core outline: ${topic.name}`
            : `สรุปแก่นสำคัญ: ${topic.name}`,
          isEn
            ? "Brief active outline (max 25 min) to build mental structure before testing yourself."
            : "สรุปโครงสร้างหลักแบบกระชับ (ไม่เกิน 25 นาที) เพื่อปูพื้นก่อนเริ่มฝึกทำโจทย์จริง",
          1
        );
        const testDay = pickDayWithCapacity(
          encDay,
          encDay,
          Math.min(simStartIdx - 1, encDay + 1),
          retrievalDur
        );
        pushTask(
          testDay,
          "foundation",
          "retrieval",
          [topic],
          Math.min(30, retrievalDur),
          isEn
            ? `Baseline quiz: ${topic.name}`
            : `ทดสอบพื้นฐาน (พร้อมเฉลย): ${topic.name}`,
          isEn
            ? "High-utility retrieval practice with corrective feedback right after encoding."
            : "ดึงความจำทันทีหลังสรุปพร้อมดูเฉลยอธิบาย ช่วยจำได้ดีกว่าการอ่านซ้ำอย่างมีนัยสำคัญ",
          1
        );
        firstPassDayByTopic.set(topic.id, testDay);
      } else {
        // Stronger topic: skip passive encoding, go straight to retrieval check!
        const testDay = pickDayWithCapacity(
          targetIdx,
          0,
          foundationEndIdx,
          retrievalDur
        );
        pushTask(
          testDay,
          "foundation",
          "retrieval",
          [topic],
          Math.min(25, retrievalDur),
          isEn
            ? `Diagnostic check: ${topic.name}`
            : `เช็กความแม่นยำ: ${topic.name}`,
          isEn
            ? "Since your confidence is higher here, skip rereading and test recall directly."
            : "หัวข้อนี้มีพื้นฐานดีแล้ว ข้ามการอ่านซ้ำไปทำโจทย์เช็กความแม่นได้เลย",
          1
        );
        firstPassDayByTopic.set(topic.id, testDay);
      }
    });

    // 2) Phase 2: Spaced Retrieval Checkpoints (Cepeda et al., 2008 expanding intervals)
    const maxReviewDayIdx = Math.max(foundationEndIdx, simStartIdx - 1);
    const reviewDur = Math.max(15, Math.min(35, Math.round(safeDailyMinutes * 0.42)));

    sortedTopics.forEach((topic) => {
      const startIdx = firstPassDayByTopic.get(topic.id) ?? 0;
      const priority = computeTopicPriorityScore(topic);
      // Weak/high-weight topics get tighter spacing multiplier & up to 3 checkpoints
      const baseGap =
        priority >= 3.5
          ? Math.max(1, Math.round(optimalGapDays * 0.8))
          : optimalGapDays;
      const maxRounds = priority >= 3.5 ? 3 : 2;

      let prevIdx = startIdx;
      let currentGap = baseGap;

      for (let round = 2; round <= maxRounds + 1; round++) {
        const candidateIdx = prevIdx + currentGap;
        if (candidateIdx > maxReviewDayIdx) break;

        const chosenIdx = pickDayWithCapacity(
          candidateIdx,
          Math.max(prevIdx + 1, candidateIdx - 1),
          Math.min(maxReviewDayIdx, candidateIdx + 2),
          reviewDur
        );
        if (chosenIdx <= prevIdx) break;

        const useSelfExplain = round === 2 && priority >= 3.5;
        pushTask(
          chosenIdx,
          "spaced_mastery",
          useSelfExplain ? "explain" : "retrieval",
          [topic],
          reviewDur,
          isEn
            ? useSelfExplain
              ? `Explain & fix gaps: ${topic.name}`
              : `Spaced review #${round - 1}: ${topic.name}`
            : useSelfExplain
              ? `อธิบายเหตุผล & อุดช่องว่าง: ${topic.name}`
              : `ทบทวนเว้นระยะ รอบ ${round - 1}: ${topic.name}`,
          isEn
            ? useSelfExplain
              ? "Answer a free-response question or explain 'why' wrong answers failed (self-explanation)."
              : `Scheduled ~${chosenIdx - prevIdx} day(s) after prior review (Cepeda optimal spacing curve).`
            : useSelfExplain
              ? "ฝึกเขียนอธิบายหรือถามตัวเองว่า 'ทำไมข้อผิดถึงผิด' (Self-Explanation) เพื่อแก้ความเข้าใจคลาดเคลื่อน"
              : `เว้นระยะจากรอบก่อน ${chosenIdx - prevIdx} วัน ตามช่วงห่างที่เหมาะกับวันสอบ (Cepeda et al., 2008)`,
          round
        );

        prevIdx = chosenIdx;
        currentGap = Math.max(currentGap + 1, Math.round(currentGap * 1.45));
      }
    });

    // Interleaving blocks (Dunlosky moderate utility): mix 2-3 topics in single session
    if (sortedTopics.length >= 2 && totalDays >= 5) {
      const interleaveStart = Math.min(totalDays - 2, foundationEndIdx + 1);
      const interleaveEnd = Math.max(interleaveStart, simStartIdx - 1);
      const interleaveCount = Math.max(
        1,
        Math.min(4, Math.floor((interleaveEnd - interleaveStart + 1) / 3))
      );

      for (let i = 0; i < interleaveCount; i++) {
        const preferred =
          interleaveCount === 1
            ? Math.round((interleaveStart + interleaveEnd) / 2)
            : interleaveStart +
              Math.round(
                (i / Math.max(1, interleaveCount - 1)) *
                  (interleaveEnd - interleaveStart)
              );
        const pickOffset = (i * 2) % sortedTopics.length;
        const mix: StudyTopicInput[] = [];
        for (let k = 0; k < Math.min(3, sortedTopics.length); k++) {
          mix.push(sortedTopics[(pickOffset + k) % sortedTopics.length]);
        }
        const dayIdx = pickDayWithCapacity(
          preferred,
          interleaveStart,
          interleaveEnd,
          30
        );
        pushTask(
          dayIdx,
          "spaced_mastery",
          "interleave",
          mix,
          Math.min(35, Math.max(20, Math.round(safeDailyMinutes * 0.45))),
          isEn
            ? `Interleaved mixed drill (${mix.length} topics)`
            : `โจทย์ผสมสลับหัวข้อ (${mix.length} เรื่อง)`,
          isEn
            ? "Mix related topics inside one practice block so your brain learns to choose the right method on exam day."
            : "ผสมหลายหัวข้อในชุดเดียว (Interleaving) เพื่อฝึกแยกแยะและเลือกสูตร/หลักการให้ถูกตอนสอบจริง"
        );
      }
    }

    // 3) Phase 3: Timed Mock Exam Simulation
    const mockCount = totalDays >= 12 ? 2 : 1;
    for (let m = 0; m < mockCount; m++) {
      const mIdx =
        mockCount === 1
          ? Math.max(1, taperStartIdx - 1)
          : Math.min(
              taperStartIdx - 1,
              simStartIdx + Math.round(m * ((taperStartIdx - 1 - simStartIdx) / 1))
            );
      const mockTopics = sortedTopics.slice(0, Math.min(6, sortedTopics.length));
      pushTask(
        mIdx,
        "simulation_taper",
        "mock_exam",
        mockTopics,
        Math.min(90, Math.max(30, Math.round(safeDailyMinutes * 0.75))),
        isEn
          ? `Full timed mock exam #${m + 1}`
          : `สอบจำลองจับเวลา ชุดที่ ${m + 1}`,
        isEn
          ? `Target ${input.targetScore}% under realistic time limits. Immediately review every mistake afterward.`
          : `ตั้งเป้าให้ได้ ${input.targetScore}% ภายใต้เวลาจริง หลังสอบเสร็จทบทวนข้อที่ผิดและจุดหลอกทันที`
      );
    }

    // 4) Pre-exam Taper (Day before exam)
    pushTask(
      taperStartIdx,
      "simulation_taper",
      "taper",
      sortedTopics.slice(0, Math.min(3, sortedTopics.length)),
      Math.min(40, Math.max(15, Math.round(safeDailyMinutes * 0.35))),
      isEn
        ? "Pre-exam light recall & sleep taper"
        : "ทบทวนเบาๆ วันก่อนสอบ & นอนพักให้พอ",
      isEn
        ? "Quick flashcard review of formulas & past mistakes only. Avoid new heavy topics and prioritize 7-8 hours of sleep."
        : "พลิกแฟลชการ์ดทบทวนสูตร/จุดพลาดเก่าแบบเบาๆ งดอัดเนื้อหาใหม่หนักๆ และเข้านอนเร็วเพื่อความจำที่พร้อมที่สุด"
    );
  }

  // Sort chronologically, with encoding before retrieval on the same day
  const kindOrder: Record<StudyTaskKind, number> = {
    encode: 0,
    retrieval: 1,
    explain: 2,
    interleave: 3,
    mock_exam: 4,
    taper: 5,
  };
  tasks.sort((a, b) => {
    if (a.dateKey !== b.dateKey) return a.dateKey.localeCompare(b.dateKey);
    return kindOrder[a.kind] - kindOrder[b.kind];
  });

  const now = Date.now();
  return {
    id: `plan_${now}_${Math.random().toString(36).slice(2, 7)}`,
    examName: input.examName.trim(),
    subject: input.subject.trim() || input.examName.trim(),
    examDateKey: input.examDateKey,
    createdAtMs: now,
    updatedAtMs: now,
    dailyMinutes: safeDailyMinutes,
    targetScore: Math.max(50, Math.min(100, Math.round(input.targetScore))),
    includeRestDays: input.includeRestDays,
    optimalGapDays,
    topics: sortedTopics,
    tasks,
    sourceNotes: input.sourceNotes,
  };
}

/**
 * Adaptive Rescheduler:
 * Moves incomplete overdue tasks forward into available days before exam date,
 * prioritizing high-utility retrieval tasks and weaker topics. Drops duplicate
 * passive encoding tasks if time runs critically tight.
 */
export function rebalanceStudyPlan(
  plan: StudyPlan,
  todayKey: string = toLocalDateKey()
): { plan: StudyPlan; movedCount: number; droppedLowUtilityCount: number } {
  const overdueTasks = plan.tasks.filter(
    (t) => !t.completed && t.dateKey < todayKey
  );
  if (overdueTasks.length === 0) {
    return { plan, movedCount: 0, droppedLowUtilityCount: 0 };
  }

  const remainingDays: string[] = [];
  const daysLeft = Math.max(1, diffDaysBetweenKeys(todayKey, plan.examDateKey));
  for (let i = 0; i < Math.min(daysLeft, 90); i++) {
    const dk = addDaysToDateKey(todayKey, i);
    if (dk < plan.examDateKey || daysLeft === 1) {
      remainingDays.push(dk);
    }
  }
  if (remainingDays.length === 0) {
    remainingDays.push(todayKey);
  }

  const keptTasks = plan.tasks.filter(
    (t) => t.completed || t.dateKey >= todayKey
  );
  const loadByDay = new Map<string, number>();
  keptTasks.forEach((t) => {
    if (!t.completed && t.dateKey >= todayKey) {
      loadByDay.set(t.dateKey, (loadByDay.get(t.dateKey) || 0) + t.durationMinutes);
    }
  });

  const topicPriorityMap = new Map<string, number>();
  plan.topics.forEach((t) =>
    topicPriorityMap.set(t.id, computeTopicPriorityScore(t))
  );

  const priorityOfTask = (t: StudyPlanTask) => {
    const utilityScore =
      t.kind === "mock_exam"
        ? 5
        : t.kind === "retrieval"
          ? 4
          : t.kind === "interleave"
            ? 3.5
            : t.kind === "explain"
              ? 3
              : t.kind === "taper"
                ? 2.5
                : 1;
    const topicScore = t.topicIds.reduce(
      (max, id) => Math.max(max, topicPriorityMap.get(id) || 2),
      2
    );
    return utilityScore * 2 + topicScore;
  };

  const sortedOverdue = [...overdueTasks].sort(
    (a, b) => priorityOfTask(b) - priorityOfTask(a)
  );

  const rescheduled: StudyPlanTask[] = [];
  let movedCount = 0;
  let droppedLowUtilityCount = 0;

  for (const task of sortedOverdue) {
    // If very tight on time (<= 2 days) and it's passive encoding, drop it to protect high-utility retrieval
    if (remainingDays.length <= 2 && task.kind === "encode") {
      droppedLowUtilityCount++;
      continue;
    }

    // Place onto the earliest day before taper with room; fallback to least-loaded day
    const lastNonTaperIdx = Math.max(0, remainingDays.length - 1);
    let chosenKey = remainingDays[0];
    let foundRoom = false;

    for (let i = 0; i <= lastNonTaperIdx; i++) {
      const dk = remainingDays[i];
      const used = loadByDay.get(dk) || 0;
      if (used + task.durationMinutes <= plan.dailyMinutes + 10) {
        chosenKey = dk;
        foundRoom = true;
        break;
      }
    }

    if (!foundRoom) {
      let minUsed = Infinity;
      for (const dk of remainingDays) {
        const used = loadByDay.get(dk) || 0;
        if (used < minUsed) {
          minUsed = used;
          chosenKey = dk;
        }
      }
    }

    rescheduled.push({
      ...task,
      dateKey: chosenKey,
      rescheduledFrom: task.rescheduledFrom || task.dateKey,
    });
    loadByDay.set(
      chosenKey,
      (loadByDay.get(chosenKey) || 0) + task.durationMinutes
    );
    movedCount++;
  }

  const nextTasks = [...keptTasks, ...rescheduled].sort((a, b) =>
    a.dateKey.localeCompare(b.dateKey)
  );

  return {
    plan: {
      ...plan,
      tasks: nextTasks,
      updatedAtMs: Date.now(),
    },
    movedCount,
    droppedLowUtilityCount,
  };
}
