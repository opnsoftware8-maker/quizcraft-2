import { NextRequest, NextResponse } from "next/server";
import { ThinkingLevel, Type } from "@google/genai";
import { generateContentWithMeta, isMissingGeminiKeyError } from "@/lib/gemini";
import {
  resolveRequestAuditContext,
  recordAndNotifyAiUsage,
  requireAuthenticatedAiRequest,
} from "@/lib/server-usage-audit";

const MAX_GREETINGS_PER_REQUEST = 1000;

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

function extractCompleteJsonStringsFallback(text: string): string[] {
  const results: string[] = [];
  const arrayStartMatch = /"greetings"\s*:\s*\[/i.exec(text);
  const startIdx = arrayStartMatch
    ? arrayStartMatch.index + arrayStartMatch[0].length
    : text.indexOf("[");

  if (startIdx < 0) {
    return results;
  }

  let i = startIdx;
  const len = text.length;

  while (i < len) {
    const ch = text[i];
    if (ch === "]") break;
    if (ch !== '"') {
      i += 1;
      continue;
    }

    // Parse a complete JSON string literal starting at i
    let j = i + 1;
    let closed = false;
    while (j < len) {
      const c = text[j];
      if (c === "\\") {
        j += 2;
        continue;
      }
      if (c === '"') {
        closed = true;
        break;
      }
      j += 1;
    }

    if (!closed) {
      // Truncated mid-string at output boundary; stop cleanly
      break;
    }

    const literal = text.slice(i, j + 1);
    try {
      const decoded = JSON.parse(literal);
      if (typeof decoded === "string") {
        results.push(decoded);
      }
    } catch {
      // Skip malformed string literal
    }

    i = j + 1;
  }

  return results;
}

function parseGreetingsPayload(responseText: string): string[] {
  const trimmed = responseText.trim();
  if (!trimmed) return [];

  try {
    const parsed = JSON.parse(trimmed) as { greetings?: unknown } | unknown[];
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is string => typeof item === "string");
    }
    if (parsed && Array.isArray(parsed.greetings)) {
      return parsed.greetings.filter(
        (item): item is string => typeof item === "string"
      );
    }
  } catch {
    // Fall through to resilient partial extraction when large JSON is truncated
  }

  const recovered = extractCompleteJsonStringsFallback(trimmed);
  if (recovered.length > 0) {
    return recovered;
  }

  // Last-resort line split if non-JSON plain text was returned
  return trimmed
    .split(/\r?\n+/)
    .map((line) => line.trim())
    .filter(
      (line) =>
        line.length > 0 &&
        !line.startsWith("{") &&
        !line.startsWith("}") &&
        !line.startsWith("[") &&
        !line.startsWith("]") &&
        !/^"?greetings"?\s*:/i.test(line)
    );
}

export async function POST(req: NextRequest) {
  try {
    const headerApiKey = req.headers.get("x-gemini-api-key") || undefined;
    const authCheck = await requireAuthenticatedAiRequest(
      req,
      "generate-persona-greetings",
      headerApiKey
    );
    if (!authCheck.ok) {
      return authCheck.response;
    }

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
      (typeof body?.customApiKey === "string" && body.customApiKey.trim()) ||
      headerApiKey ||
      undefined;
    const auditContext = await resolveRequestAuditContext(req, customApiKey);

    const previousGreetings: string[] = Array.isArray(body?.previousGreetings)
      ? body.previousGreetings
          .filter((g: unknown): g is string => typeof g === "string")
          .map((g: string) => g.trim())
          .filter(Boolean)
          .slice(0, 50)
      : [];

    const freshSeed =
      typeof body?.freshSeed === "string" || typeof body?.freshSeed === "number"
        ? String(body.freshSeed).slice(0, 48)
        : String(Date.now());

    const effectiveName =
      personaName || (language === "en" ? "Default AI" : "เริ่มต้น");
    const effectiveDescription =
      personaDescription ||
      (language === "en"
        ? "A warm, helpful, clear AI assistant who helps with chatting, questions, and learning."
        : "เอไอผู้ช่วยมาตรฐาน พูดจาสุภาพ เป็นกันเอง ชัดเจน และพร้อมช่วยตอบคำถามหรือสอนทุกเรื่อง");

    const avoidBlock =
      previousGreetings.length > 0
        ? `\nFresh Generation Seed: ${freshSeed}\nDo NOT reuse or slightly reword any of these previous greetings (invent completely brand-new lines instead):\n${previousGreetings
            .map((g) => `- ${g}`)
            .join("\n")}\n`
        : `\nFresh Generation Seed: ${freshSeed}\n`;

    const prompt = `Generate as many completely distinct, creative, natural opening greetings as possible in this single response (target 250 to 350+ unique greetings — push for maximum volume without stopping early at a small list like 30 or 40) for an empty chat welcome screen on behalf of the AI character described below.

Character Name: ${effectiveName}
Character Personality & Speaking Style:
${effectiveDescription}
${avoidBlock}
Requirements:
1. Maximize quantity AND uniqueness in ONE response: produce 250 to 350+ completely unique opening greeting lines in the JSON "greetings" array. Never stop early at a tiny count, and never pad with duplicates or minor word swaps.
2. Every single line MUST stay strictly in character — matching the character's exact personality, tone, pronouns, catchphrases, attitude, and relationship with the user.
3. Maximize variety across dozens of distinct conversational angles so consecutive lines feel fresh:
   - Quick natural hellos & ultra-short openings (3–7 words)
   - Morning, afternoon, evening, and late-night vibes
   - Curious questions & spontaneous conversation starters
   - Playful teasing, banter, witty remarks, or characteristic habits
   - Warm check-ins, attentive prompts, and empathetic openings
   - Invitations to vent, brainstorm, ask anything, or start a topic
   - Mood-based reactions (sleepy, excited, bored, focused, chill, dramatic, etc.)
   - Unexpected random thoughts, mini-observations, or signature expressions fitting the character
   Avoid starting many lines with the same opening word or repetitive sentence template.
4. Keep each greeting concise and natural (roughly 3 to 18 words, 1 short sentence or 1-2 brief clauses) so it looks crisp typed out under the character's profile picture.
5. Language: Match the language of the character profile (${
      language === "en"
        ? "use English unless the character profile explicitly defines another language/style"
        : "use Thai unless the character profile explicitly defines English"
    }).
6. Plain text ONLY: NO emojis, NO emoticons/kaomoji if decorative, NO numbering, NO bullet points, NO markdown formatting, NO surrounding quotes, and NO bracketed stage directions.`;

    const { response, model, usage } = await generateContentWithMeta({
      contents: prompt,
      apiKey: customApiKey,
      config: {
        thinkingConfig: {
          thinkingLevel: ThinkingLevel.LOW,
        },
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            greetings: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description:
                "As many unique, plain-text opening greetings as possible (250 to 350+) matching the character's personality.",
            },
          },
          required: ["greetings"],
        },
      },
    });

    const rawList = parseGreetingsPayload(response.text || "");
    const seenNormalized = new Set<string>();
    const deduped: string[] = [];

    for (const item of rawList) {
      const cleaned = cleanGreetingLine(item);
      if (cleaned.length < 2 || cleaned.length > 160) continue;
      const normKey = cleaned.toLowerCase().replace(/\s+/g, " ");
      if (seenNormalized.has(normKey)) continue;
      seenNormalized.add(normKey);
      deduped.push(cleaned);
      if (deduped.length >= MAX_GREETINGS_PER_REQUEST) break;
    }

    await recordAndNotifyAiUsage({
      context: auditContext,
      endpoint: "generate-persona-greetings",
      outcome: deduped.length > 0 ? "success" : "error",
      modelsUsed: [model],
      usage,
      detailsNote: `สร้างคำทักทายตัวละคร "${effectiveName}" จำนวน ${deduped.length} ประโยค`,
      sendEmail: true,
    });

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
