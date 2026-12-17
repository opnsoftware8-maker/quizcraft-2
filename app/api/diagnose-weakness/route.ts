import { NextRequest, NextResponse } from "next/server";
import { generateContentWithMeta, isMissingGeminiKeyError } from "@/lib/gemini";
import { Type } from "@google/genai";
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
      "diagnose-weakness",
      customApiKey
    );
    if (!authCheck.ok) {
      return authCheck.response;
    }

    const body = await req.json();
    const subject =
      typeof body?.subject === "string" ? body.subject.slice(0, 200) : "";
    const examTitle =
      typeof body?.examTitle === "string" ? body.examTitle.slice(0, 200) : "";
    const scorePercentage = Number.isFinite(Number(body?.scorePercentage))
      ? Math.min(100, Math.max(0, Number(body.scorePercentage)))
      : 0;
    const incorrectQuestions = Array.isArray(body?.incorrectQuestions)
      ? body.incorrectQuestions.slice(0, 60)
      : [];

    const auditContext = await resolveRequestAuditContext(req, customApiKey);

    const weakPointsText = incorrectQuestions
      .filter((item: unknown): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
      .map(
        (item: Record<string, unknown>, i: number) =>
          `ข้อที่ ${i + 1}: ${String(item.question || "").slice(0, 800)}\n- มโนทัศน์ที่ทดสอบ: ${String(item.keyConcept || "").slice(0, 300)}\n- เฉลย: ${String(item.correctText || "").slice(0, 400)}\n- คำตอบของผู้เรียนที่ตอบผิด: ${String(item.userChoiceText || "").slice(0, 400)}\n- เหตุผล: ${String(item.explanation || "").slice(0, 800)}`
      )
      .join("\n\n");

    const prompt = `You are a Senior Academic Diagnostic Coach and Pedagogical Specialist.
Analyze the student's exam performance and diagnose their cognitive misconceptions, knowledge gaps, and provide a high-yield 3-step mastery revision strategy.

EXAM INFORMATION:
- Subject: ${subject || "บทเรียนทั่วไป"}
- Title: ${examTitle || "แบบทดสอบ"}
- Student Score: ${scorePercentage}%

STUDENT'S MISTAKES & WEAK CONCEPTS:
"""
${weakPointsText || "นักเรียนตอบถูกทุกข้อ หรือไม่มีข้อผิดพลาดรุนแรง"}
"""

Please return a structured JSON diagnostic report with:
1. 'cognitiveDiagnosis': A precise 2-3 sentence analysis of WHY the student made these mistakes (e.g. confusing related terms, speed-reading trap, formula misapplication).
2. 'criticalKnowledgeGaps': Array of 2 to 4 core knowledge gaps with title and specific explanation of what to review.
3. 'actionPlan': Exactly 3 concrete, high-yield actionable study steps the student should execute today.
4. 'encouragement': An empowering, realistic closing note.

LANGUAGE: Thai.`;

    const { response, model, usage } = await generateContentWithMeta({
      contents: prompt,
      apiKey: customApiKey,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            cognitiveDiagnosis: { type: Type.STRING },
            criticalKnowledgeGaps: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  gapTitle: { type: Type.STRING },
                  description: { type: Type.STRING },
                  remedy: { type: Type.STRING },
                },
                required: ["gapTitle", "description", "remedy"],
              },
            },
            actionPlan: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            encouragement: { type: Type.STRING },
          },
          required: [
            "cognitiveDiagnosis",
            "criticalKnowledgeGaps",
            "actionPlan",
            "encouragement",
          ],
        },
      },
    });

    await recordAndNotifyAiUsage({
      context: auditContext,
      endpoint: "diagnose-weakness",
      outcome: "success",
      modelsUsed: [model],
      usage,
      detailsNote: `วิเคราะห์จุดอ่อน: ${String(examTitle || subject || "-").slice(0, 80)}`,
      sendEmail: true,
    });

    const parsed = JSON.parse(response.text || "{}");
    return NextResponse.json(parsed);
  } catch (error: any) {
    if (isMissingGeminiKeyError(error)) {
      return NextResponse.json(
        { error: error.message, code: "MISSING_API_KEY" },
        { status: 400 }
      );
    }
    console.error("Diagnostic error:", error);
    return NextResponse.json(
      { error: error?.message || "เกิดข้อผิดพลาดในการวิเคราะห์จุดอ่อนด้วย AI" },
      { status: 500 }
    );
  }
}
