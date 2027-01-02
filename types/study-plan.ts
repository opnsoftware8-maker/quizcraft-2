export type StudyTaskKind =
  | "encode"       // Low-utility foundation (capped brief summary/notes reading)
  | "retrieval"    // High-utility practice testing (quiz / flashcards with feedback)
  | "interleave"   // Moderate-utility mixed-topic retrieval practice
  | "explain"      // Moderate-utility self-explanation / elaborative interrogation
  | "mock_exam"    // Full timed simulation matching real exam conditions
  | "taper";       // Pre-exam light recall + rest/sleep readiness

export type StudyUtilityLevel = "high" | "moderate" | "foundation";

export type StudyPhase = "foundation" | "spaced_mastery" | "simulation_taper";

export type StudyActivityKind =
  | "quiz"
  | "summary"
  | "flashcards"
  | "subjective"
  | "planner_task";

export interface ExamAttemptIncorrectItem {
  question: string;
  keyConcept: string;
  correctText: string;
  userChoiceText: string;
}

export interface MistakeBankItem {
  id: string;
  subject: string;
  examTitle: string;
  question: string;
  keyConcept: string;
  correctText: string;
  userChoiceText: string;
  missCount: number;
  lastMissedMs: number;
  resolved: boolean;
}

export interface ExamAttemptRecord {
  id: string;
  source: "live" | "history";
  subject: string;
  examTitle: string;
  correctCount: number;
  totalQuestions: number;
  scorePercentage: number; // 0..100
  timeSpentSeconds: number;
  weakConcepts: string[];
  incorrectItems?: ExamAttemptIncorrectItem[];
  createdAtMs: number;
}

export interface StudyActivityRecord {
  id: string;
  kind: StudyActivityKind;
  subject: string;
  title: string;
  durationMinutes: number;
  itemCount: number;
  createdAtMs: number;
}

export interface StudyTopicInput {
  id: string;
  name: string;
  confidence: 1 | 2 | 3 | 4 | 5; // 1 = weakest, 5 = strongest
  weight: 1 | 2 | 3;             // 1 = normal, 2 = important, 3 = high-yield exam topic
  knownAccuracy?: number | null; // Seeded from real QuizCraft attempts if available
}

export interface StudyPlanTask {
  id: string;
  dateKey: string;               // YYYY-MM-DD (local date)
  phase: StudyPhase;
  kind: StudyTaskKind;
  utility: StudyUtilityLevel;
  topicIds: string[];            // Multiple when interleaved / mock exam
  topicLabel: string;
  title: string;
  description: string;
  durationMinutes: number;
  completed: boolean;
  completedAtMs?: number;
  rescheduledFrom?: string;
  reviewRound?: number;          // 1 = initial, 2+ = spaced checkpoint
  aiTip?: string;                // Optional Gemini enrichment
  aiTrapWarning?: string;        // Optional Gemini exam trap
  aiRecallPrompt?: string;       // Optional self-explanation prompt
  suggestedAction: "quiz" | "flashcards" | "summary" | "chat" | "subjective";
}

export interface StudyPlanAiMeta {
  generatedAtMs: number;
  strategySummary: string;
  examDayTip: string;
  spacingRationale: string;
  language: "th" | "en";
}

export interface StudyPlan {
  id: string;
  examName: string;
  subject: string;
  examDateKey: string;           // YYYY-MM-DD
  createdAtMs: number;
  updatedAtMs: number;
  dailyMinutes: number;
  targetScore: number;           // e.g., 80
  includeRestDays: boolean;      // Weekly lighter/buffer day when horizon >= 14 days
  optimalGapDays: number;        // Computed from Cepeda et al. (2008) ridgeline
  topics: StudyTopicInput[];
  tasks: StudyPlanTask[];
  aiMeta?: StudyPlanAiMeta;
  sourceNotes?: string;
}

export interface SubjectMasteryStat {
  subject: string;
  attempts: number;
  totalQuestions: number;
  correctQuestions: number;
  avgScore: number;
  latestScore: number;
  lastStudiedMs: number;
  status: "mastery" | "developing" | "focus";
}

export interface WeakConceptStat {
  concept: string;
  subject: string;
  missCount: number;
  lastMissedMs: number;
  sampleQuestion?: string;
}

export interface ScoreTrendPoint {
  id: string;
  label: string;
  subject: string;
  score: number;
  timestampMs: number;
  source: "live" | "history";
}

export interface HeatmapDay {
  dateKey: string;
  dayLabel: string;
  sessions: number;
  minutes: number;
  intensity: 0 | 1 | 2 | 3 | 4;
}

export interface ActionableInsight {
  id: string;
  tone: "positive" | "warning" | "action";
  title: string;
  detail: string;
  ctaLabel?: string;
  ctaType?: "open_plan" | "practice_subject" | "ask_tutor" | "rebalance";
  ctaTarget?: string;
}

export interface AnalyticsSummary {
  totalAttempts: number;
  scoredAttempts: number;
  totalQuestionsPracticed: number;
  avgScore: number | null;
  recentScoreDelta: number | null; // Difference between recent avg and earlier avg
  totalStudyMinutes: number;
  currentStreakDays: number;
  activeDaysLast7: number;
  activeDaysLast28: number;
  spacingScore: number | null;     // 0..100 indicator of distributed vs massed study
  subjectStats: SubjectMasteryStat[];
  weakConcepts: WeakConceptStat[];
  scoreTrend: ScoreTrendPoint[];
  heatmap28: HeatmapDay[];
  insights: ActionableInsight[];
  savedSummariesCount: number;
  savedQuizzesCount: number;
}
