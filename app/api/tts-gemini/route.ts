import { NextRequest, NextResponse } from "next/server";
import { verifyFirebaseIdToken } from "@/lib/server-firebase-auth";
import { isValidGeminiApiKeyFormat } from "@/lib/custom-key";
import { cleanEnvValue } from "@/lib/resend-mailer";
import {
  extractUsageMetadata,
  getCustomOnlyTtsAiClient,
  isHighDemandError,
  isMissingGeminiKeyError,
} from "@/lib/gemini";
import {
  GeminiVoiceName,
  VALID_GEMINI_VOICES,
} from "@/lib/voice-storage";
import {
  resolveRequestAuditContext,
  recordAndNotifyAiUsage,
} from "@/lib/server-usage-audit";

export const dynamic = "force-dynamic";

const TTS_MODELS = [
  "gemini-3.8-flash-lite-tts",
  "gemini-3.8-flash-tts",
] as const;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildSpeechStyle(
  personaDescription?: string,
  speakingStyleMode?: string
): string | undefined {
  if (speakingStyleMode === "neutral") {
    return "Clear, natural, warm, easy-to-understand speaking voice.";
  }
  const desc = (personaDescription || "").trim();
  if (!desc) {
    return "Warm, natural, polite, and articulate speaking voice.";
  }
  const compact = desc.replace(/\s+/g, " ").slice(0, 260);
  return `Speak naturally in Thai or the text's language matching this character tone: ${compact}`;
}

export async function POST(req: NextRequest) {
  try {
    const headerCustomKey = req.headers.get("x-gemini-api-key") || undefined;
    const authHeader = req.headers.get("authorization") || "";
    const bearerMatch = /^Bearer\s+(.+)$/i.exec(authHeader);
    if (!bearerMatch || !bearerMatch[1]?.trim()) {
      const deniedCtx = await resolveRequestAuditContext(req, headerCustomKey);
      await recordAndNotifyAiUsage({
        context: deniedCtx,
        endpoint: "tts-gemini",
        outcome: "blocked_401",
        voiceStats: {
          httpStatus: 401,
          denyReason: "Missing Authorization Bearer token",
        },
        sendEmail: true,
      });
      return NextResponse.json(
        { error: "กรุณาเข้าสู่ระบบด้วยบัญชี Google ที่ได้รับอนุญาตก่อนใช้งานเสียงพากย์" },
        { status: 401 }
      );
    }

    const verifiedUser = await verifyFirebaseIdToken(bearerMatch[1]);
    if (!verifiedUser || !verifiedUser.emailVerified) {
      const deniedCtx = await resolveRequestAuditContext(req, headerCustomKey);
      await recordAndNotifyAiUsage({
        context: deniedCtx,
        endpoint: "tts-gemini",
        outcome: !verifiedUser ? "blocked_401" : "blocked_403",
        voiceStats: {
          httpStatus: !verifiedUser ? 401 : 403,
          denyReason: !verifiedUser
            ? "Invalid or expired Firebase ID token"
            : "Unverified Firebase email address",
        },
        sendEmail: true,
      });
      return NextResponse.json(
        {
          error: !verifiedUser
            ? "เซสชันการเข้าสู่ระบบไม่ถูกต้องหรือหมดอายุ กรุณาเข้าสู่ระบบใหม่"
            : "บัญชีของคุณยังไม่ได้ยืนยันอีเมล กรุณายืนยันอีเมลก่อนใช้งาน",
        },
        { status: !verifiedUser ? 401 : 403 }
      );
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { error: "รูปแบบคำขอไม่ถูกต้อง" },
        { status: 400 }
      );
    }

    const rawText = typeof body.text === "string" ? body.text.trim() : "";
    if (!rawText) {
      return NextResponse.json(
        { error: "ไม่พบข้อความสำหรับสร้างเสียงพากย์" },
        { status: 400 }
      );
    }

    const text = rawText.slice(0, 2500);
    const requestedVoice =
      typeof body.voiceName === "string" ? body.voiceName.trim() : "Kore";
    const voiceName: GeminiVoiceName = VALID_GEMINI_VOICES.has(
      requestedVoice as GeminiVoiceName
    )
      ? (requestedVoice as GeminiVoiceName)
      : "Kore";

    const personaDescription =
      typeof body.personaDescription === "string"
        ? body.personaDescription
        : undefined;
    const speakingStyleMode =
      typeof body.speakingStyleMode === "string"
        ? body.speakingStyleMode
        : "auto";
    const style = buildSpeechStyle(personaDescription, speakingStyleMode);

    const rawCustomKey =
      (typeof body.customApiKey === "string" && body.customApiKey.trim()) ||
      headerCustomKey ||
      "";
    const customApiKey = cleanEnvValue(rawCustomKey);

    if (!customApiKey) {
      const deniedCtx = await resolveRequestAuditContext(req, undefined);
      await recordAndNotifyAiUsage({
        context: deniedCtx,
        endpoint: "tts-gemini",
        outcome: "blocked_403",
        voiceStats: {
          voiceName,
          speakingStyleMode,
          textChars: text.length,
          httpStatus: 403,
          denyReason: "Missing custom Gemini API key (custom-key-only mode)",
        },
        sendEmail: true,
      });
      return NextResponse.json(
        {
          error:
            "การใช้งานระบบพากย์เสียงต้องระบุ Gemini API Key ส่วนตัวของคุณเองเท่านั้น กรุณาเพิ่มคีย์ที่เมนู Gemini API Key ก่อนใช้งาน",
          code: "CUSTOM_KEY_REQUIRED",
        },
        { status: 403 }
      );
    }

    if (!isValidGeminiApiKeyFormat(customApiKey)) {
      const invalidKeyCtx = await resolveRequestAuditContext(req, customApiKey);
      await recordAndNotifyAiUsage({
        context: invalidKeyCtx,
        endpoint: "tts-gemini",
        outcome: "error",
        voiceStats: {
          voiceName,
          speakingStyleMode,
          textChars: text.length,
          httpStatus: 400,
        },
        errorMessage: "Invalid custom Gemini API key format",
        sendEmail: true,
      });
      return NextResponse.json(
        {
          error:
            "รูปแบบ Gemini API Key ส่วนตัวไม่ถูกต้อง กรุณาตรวจสอบหรือแก้ไขคีย์ของคุณในเมนู Gemini API Key",
          code: "INVALID_CUSTOM_KEY",
        },
        { status: 400 }
      );
    }

    const auditContext = await resolveRequestAuditContext(req, customApiKey);
    const ttsAi = getCustomOnlyTtsAiClient(customApiKey);

    let lastError: unknown = null;
    const retryDelays = [0, 800];

    for (let pass = 0; pass < retryDelays.length; pass++) {
      if (pass > 0) {
        await sleep(retryDelays[pass]);
      }

      for (const model of TTS_MODELS) {
        try {
          const response = await ttsAi.models.generateContent({
            model,
            contents: [
              {
                role: "user",
                parts: [
                  {
                    text,
                    ...(style ? { speechMetadata: { style } } : {}),
                  },
                ],
              },
            ],
            config: {
              responseModalities: ["AUDIO"],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName },
                },
              },
            },
          });

          const parts = response.candidates?.[0]?.content?.parts || [];
          const audioPart = parts.find((p) => Boolean(p?.inlineData?.data));
          const audioBase64 = audioPart?.inlineData?.data;
          const mimeType = audioPart?.inlineData?.mimeType || "audio/wav";

          if (audioBase64) {
            await recordAndNotifyAiUsage({
              context: auditContext,
              endpoint: "tts-gemini",
              outcome: "success",
              modelsUsed: [model],
              usage: extractUsageMetadata(response),
              voiceStats: {
                voiceName,
                speakingStyleMode,
                textChars: text.length,
                textPreview: text.replace(/\s+/g, " ").slice(0, 120),
                httpStatus: 200,
              },
              sendEmail: true,
            });
            return NextResponse.json({
              audioBase64,
              mimeType,
              voiceName,
              model,
            });
          }
        } catch (err) {
          lastError = err;
          if (!isHighDemandError(err)) {
            const msg = String((err as Error)?.message || "").toLowerCase();
            if (
              msg.includes("api_key_invalid") ||
              msg.includes("api key not valid") ||
              msg.includes("permission_denied")
            ) {
              await recordAndNotifyAiUsage({
                context: auditContext,
                endpoint: "tts-gemini",
                outcome: "error",
                modelsUsed: [model],
                voiceStats: {
                  voiceName,
                  speakingStyleMode,
                  textChars: text.length,
                  httpStatus: 400,
                },
                errorMessage: String((err as Error)?.message || "API key invalid"),
                sendEmail: true,
              });
              return NextResponse.json(
                {
                  error:
                    "Gemini API Key ไม่ถูกต้องหรือไม่มีสิทธิ์เข้าถึงโมเดลเสียง",
                },
                { status: 400 }
              );
            }
          }
        }
      }
    }

    if (lastError && isHighDemandError(lastError)) {
      await recordAndNotifyAiUsage({
        context: auditContext,
        endpoint: "tts-gemini",
        outcome: "error",
        modelsUsed: [...TTS_MODELS],
        voiceStats: {
          voiceName,
          speakingStyleMode,
          textChars: text.length,
          httpStatus: 503,
        },
        errorMessage: "Model high demand (503/429)",
        sendEmail: true,
      });
      return NextResponse.json(
        {
          error:
            "โมเดลเสียง Gemini กำลังมีผู้ใช้งานหนาแน่นชั่วคราว กรุณากดลองใหม่อีกครั้ง",
        },
        { status: 503 }
      );
    }

    console.error("Gemini TTS failed:", lastError);
    await recordAndNotifyAiUsage({
      context: auditContext,
      endpoint: "tts-gemini",
      outcome: "error",
      modelsUsed: [...TTS_MODELS],
      voiceStats: {
        voiceName,
        speakingStyleMode,
        textChars: text.length,
        httpStatus: 500,
      },
      errorMessage:
        (lastError as Error)?.message ||
        "ไม่สามารถสร้างเสียงพากย์ด้วย Gemini ได้ในขณะนี้",
      sendEmail: true,
    });
    return NextResponse.json(
      {
        error:
          (lastError as Error)?.message ||
          "ไม่สามารถสร้างเสียงพากย์ด้วย Gemini ได้ในขณะนี้",
      },
      { status: 500 }
    );
  } catch (err: unknown) {
    if (isMissingGeminiKeyError(err)) {
      return NextResponse.json(
        { error: (err as Error).message, code: "MISSING_API_KEY" },
        { status: 400 }
      );
    }
    console.error("TTS route error:", err);
    return NextResponse.json(
      {
        error:
          (err as Error)?.message ||
          "เกิดข้อผิดพลาดระหว่างสร้างเสียงพากย์ Gemini",
      },
      { status: 500 }
    );
  }
}
