import { NextRequest, NextResponse } from "next/server";
import { Type } from "@google/genai";
import { generateContentWithMeta, isMissingGeminiKeyError } from "@/lib/gemini";
import {
  resolveRequestAuditContext,
  recordAndNotifyAiUsage,
  requireAuthenticatedAiRequest,
} from "@/lib/server-usage-audit";

export async function POST(req: NextRequest) {
  try {
    const customApiKey = req.headers.get("x-gemini-api-key") || undefined;
    const authCheck = await requireAuthenticatedAiRequest(
      req,
      "generate-study-plan",
      customApiKey
    );
    if (!authCheck.ok) {
      return authCheck.response;
    }

    const body = await req.json();
    const language: "th" | "en" = body?.language === "en" ? "en" : "th";
    const examName =
      typeof body?.examName === "string" ? body.examName.slice(0, 160) : "";
    const subject =
      typeof body?.subject === "string" ? body.subject.slice(0, 160) : "";
    const daysUntilExam = Number.isFinite(Number(body?.daysUntilExam))
      ? Math.max(1, Math.min(365, Math.round(Number(body.daysUntilExam))))
      : 14;
    const optimalGapDays = Number.isFinite(Number(body?.optimalGapDays))
      ? Math.max(1, Math.min(60, Math.round(Number(body.optimalGapDays))))
      : 3;
    const dailyMinutes = Number.isFinite(Number(body?.dailyMinutes))
      ? Math.max(15, Math.min(480, Math.round(Number(body.dailyMinutes))))
      : 60;
    const targetScore = Number.isFinite(Number(body?.targetScore))
      ? Math.max(50, Math.min(100, Math.round(Number(body.targetScore))))
      : 80;

    const rawTopics = Array.isArray(body?.topics) ? body.topics.slice(0, 20) : [];
    const topicsSummary = rawTopics
      .filter((t: unknown): t is Record<string, unknown> => Boolean(t && typeof t === "object"))
      .map((t: Record<string, unknown>, i: number) => {
        const name = String(t.name || "").slice(0, 120);
        const confidence = Number(t.confidence) || 3;
        const weight = Number(t.weight) || 2;
        const knownAcc =
          typeof t.knownAccuracy === "number"
            ? `${Math.round(t.knownAccuracy)}% real quiz avg`
            : "no quiz history yet";
        return `${i + 1}. ${name} (confidence: ${confidence}/5, exam weight: ${weight}/3, performance: ${knownAcc})`;
      })
      .join("\n");

    const weakConcepts = Array.isArray(body?.weakConcepts)
      ? body.weakConcepts
          .slice(0, 12)
          .map((c: unknown) => String(c || "").slice(0, 120))
          .filter(Boolean)
          .join(", ")
      : "";

    const rawTasks = Array.isArray(body?.tasks) ? body.tasks.slice(0, 30) : [];
    const taskListText = rawTasks
      .filter((t: unknown): t is Record<string, unknown> => Boolean(t && typeof t === "object"))
      .map(
        (t: Record<string, unknown>) =>
          `- id: ${String(t.id || "").slice(0, 80)} | date: ${String(t.dateKey || "").slice(0, 20)} | kind: ${String(t.kind || "").slice(0, 30)} | topic: ${String(t.topicLabel || "").slice(0, 160)}`
      )
      .join("\n");

    const langLabel = language === "en" ? "English" : "Thai";

    const prompt = `You are an Evidence-Based Learning Scientist and Exam Preparation Coach.
Your recommendations MUST strictly follow real cognitive science findings:
- Retrieval practice / practice testing with corrective feedback (Dunlosky et al., 2013 — high utility; Roediger & Karpicke, 2006)
- Distributed practice / Cepeda et al. (2008) spacing curve (~${optimalGapDays}-day gap for a ${daysUntilExam}-day exam horizon)
- Interleaving related problem types (Dunlosky et al., 2013 — moderate utility)
- Self-explanation & elaborative interrogation ("why" questions)
- Avoid recommending long passive rereading, highlighting, or late-night cramming before exam day.

EXAM CONTEXT:
- Exam: ${examName || subject || "Upcoming Exam"}
- Subject: ${subject || examName || "General"}
- Days remaining: ${daysUntilExam} days
- Daily study budget: ${dailyMinutes} minutes/day
- Target score: ${targetScore}%
- Known weak concepts from student's actual past quizzes: ${weakConcepts || "None logged yet"}

TOPICS:
${topicsSummary || "- General exam topics"}

SCHEDULED TASKS TO ENRICH (use exact matching taskId values):
${taskListText || "None"}

Generate concise, practical, realistic enrichment in ${langLabel}:
1. 'strategySummary': 2-3 sentences tailored to this countdown, weak topics, and daily budget.
2. 'examDayTip': 1-2 sentences covering tapering/sleep the night before and pacing during the exam.
3. 'spacingRationale': 1 concise sentence explaining why the ~${optimalGapDays}-day spacing gap fits ${daysUntilExam} days until exam.
4. 'taskEnrichments': array with concrete study coaching for the provided tasks (match 'taskId' exactly). Each item has:
   - 'tip': 1 crisp, specific actionable tactic for that topic/task kind (never generic filler).
   - 'trapWarning': 1 common exam misconception or trap to watch out for on that topic.
   - 'recallPrompt': 1 self-explanation question the student should answer without looking at notes.`;

    const auditContext = await resolveRequestAuditContext(req, customApiKey);

    const { response, model, usage } = await generateContentWithMeta({
      contents: prompt,
      apiKey: customApiKey,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            strategySummary: { type: Type.STRING },
            examDayTip: { type: Type.STRING },
            spacingRationale: { type: Type.STRING },
            taskEnrichments: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  taskId: { type: Type.STRING },
                  tip: { type: Type.STRING },
                  trapWarning: { type: Type.STRING },
                  recallPrompt: { type: Type.STRING },
                },
                required: ["taskId", "tip", "trapWarning", "recallPrompt"],
              },
            },
          },
          required: [
            "strategySummary",
            "examDayTip",
            "spacingRationale",
            "taskEnrichments",
          ],
        },
      },
    });

    await recordAndNotifyAiUsage({
      context: auditContext,
      endpoint: "generate-study-plan",
      outcome: "success",
      modelsUsed: [model],
      usage,
      detailsNote: `แผนอ่านหนังสือสอบ: ${String(examName || subject || "-").slice(0, 80)} (${daysUntilExam} วัน)`,
      sendEmail: false,
    });

    const parsed = JSON.parse(response.text || "{}");
    return NextResponse.json(parsed);
  } catch (error: unknown) {
    if (isMissingGeminiKeyError(error)) {
      return NextResponse.json(
        { error: (error as Error).message, code: "MISSING_API_KEY" },
        { status: 400 }
      );
    }
    console.error("Study plan generation error:", error);
    const msg =
      error instanceof Error
        ? error.message
        : "ไม่สามารถปรับแต่งแผนการอ่านหนังสือด้วย AI ได้";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
