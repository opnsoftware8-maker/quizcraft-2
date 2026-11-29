import { NextRequest, NextResponse } from "next/server";
import { Type } from "@google/genai";
import { generateContentWithFallback, isMissingGeminiKeyError } from "@/lib/gemini";

const EMOJI_STRIP_REGEX =
  /(?:\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*)|[\u{1F1E6}-\u{1F1FF}]|[\u2600-\u27BF]\uFE0F?|\d\uFE0F?\u20E3|\uFE0F/gu;

function cleanGreetingLine(raw: string): string {
  return raw
    .replace(EMOJI_STRIP_REGEX, "")
    .replace(/^\s*(?:\d+[.):\-]\s*|[-*•]\s*)/, "")
    .replace(/^["'`“”‘’]+|["'`“”‘’]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const personaName =
      typeof body?.personaName === "string"
        ? body.personaName.trim().slice(0, 120)
        : "";
    const personaDescription =
      typeof body?.personaDescription === "string"
        ? body.personaDescription.trim().slice(0, 12000)
        : "";
    const language = body?.language === "en" ? "en" : "th";
    const customApiKey: string | undefined =
      body?.customApiKey || req.headers.get("x-gemini-api-key") || undefined;

    const effectiveName =
      personaName || (language === "en" ? "Default AI" : "เริ่มต้น");
    const effectiveDescription =
      personaDescription ||
      (language === "en"
        ? "A warm, helpful, clear AI assistant who helps with chatting, questions, and learning."
        : "เอไอผู้ช่วยมาตรฐาน พูดจาสุภาพ เป็นกันเอง ชัดเจน และพร้อมช่วยตอบคำถามหรือสอนทุกเรื่อง");

    const prompt = `Generate exactly 40 distinct, creative, natural opening greetings for an empty chat welcome screen on behalf of the AI character described below.

Character Name: ${effectiveName}
Character Personality & Speaking Style:
${effectiveDescription}

Requirements:
1. Return EXACTLY 40 unique opening greeting lines in the JSON "greetings" array.
2. Every single line MUST stay strictly in character — matching the character's exact personality, tone, pronouns, catchphrases, attitude, and relationship with the user.
3. Vary the 40 greetings widely across different styles: casual hellos, asking what the user needs help with, inviting the user to talk or ask a question, playful/characteristic remarks, gentle check-ins, curiosity prompts, etc. Do NOT start many lines with the same word or template.
4. Keep each greeting concise and natural (roughly 4 to 18 words, 1 short sentence or 1-2 brief clauses) so it looks great typed out under the character's profile picture.
5. Language: Match the language of the character profile (${
      language === "en"
        ? "use English unless the character profile explicitly defines another language/style"
        : "use Thai unless the character profile explicitly defines English"
    }).
6. Plain text ONLY: NO emojis, NO numbering, NO bullet points, NO markdown formatting, NO surrounding quotes, and NO bracketed stage directions.`;

    const response = await generateContentWithFallback({
      contents: prompt,
      apiKey: customApiKey,
      config: {
        temperature: 0.95,
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            greetings: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description:
                "Exactly 40 unique, plain-text opening greetings matching the character's personality.",
            },
          },
          required: ["greetings"],
        },
      },
    });

    const parsed = JSON.parse(response.text || "{}") as {
      greetings?: unknown;
    };
    const rawList = Array.isArray(parsed?.greetings) ? parsed.greetings : [];

    const deduped = Array.from(
      new Set(
        rawList
          .filter((item): item is string => typeof item === "string")
          .map(cleanGreetingLine)
          .filter((line) => line.length >= 2 && line.length <= 160)
      )
    ).slice(0, 40);

    if (deduped.length === 0) {
      return NextResponse.json(
        { error: "ไม่สามารถสร้างคำทักทายได้ กรุณาลองใหม่อีกครั้ง" },
        { status: 500 }
      );
    }

    return NextResponse.json({ greetings: deduped });
  } catch (err: any) {
    if (isMissingGeminiKeyError(err)) {
      return NextResponse.json(
        { error: err.message, code: "MISSING_API_KEY" },
        { status: 400 }
      );
    }
    console.error("Generate persona greetings error:", err);
    return NextResponse.json(
      {
        error:
          err?.message ||
          "เกิดข้อผิดพลาดระหว่างสร้างคำทักทายของตัวละคร",
      },
      { status: 500 }
    );
  }
}
