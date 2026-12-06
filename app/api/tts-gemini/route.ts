import { NextRequest, NextResponse } from "next/server";
import { verifyFirebaseIdToken } from "@/lib/server-firebase-auth";
import { isVoiceAccessAllowed } from "@/lib/voice-access";
import {
  getTtsAiClient,
  isHighDemandError,
  isMissingGeminiKeyError,
} from "@/lib/gemini";
import {
  GeminiVoiceName,
  VALID_GEMINI_VOICES,
} from "@/lib/voice-storage";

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
    const authHeader = req.headers.get("authorization") || "";
    const bearerMatch = /^Bearer\s+(.+)$/i.exec(authHeader);
    if (!bearerMatch || !bearerMatch[1]?.trim()) {
      return NextResponse.json(
        { error: "กรุณาเข้าสู่ระบบด้วยบัญชี Google ที่ได้รับอนุญาตก่อนใช้งานเสียงพากย์" },
        { status: 401 }
      );
    }

    const verifiedUser = await verifyFirebaseIdToken(bearerMatch[1]);
    if (!verifiedUser) {
      return NextResponse.json(
        { error: "เซสชันการเข้าสู่ระบบไม่ถูกต้องหรือหมดอายุ กรุณาเข้าสู่ระบบใหม่" },
        { status: 401 }
      );
    }

    if (!isVoiceAccessAllowed(verifiedUser)) {
      return NextResponse.json(
        {
          error:
            "บัญชี Google นี้ไม่ได้รับสิทธิ์ใช้งานฟีเจอร์พากย์เสียงโดย Gemini",
        },
        { status: 403 }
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

    const customApiKey: string | undefined =
      (typeof body.customApiKey === "string" && body.customApiKey.trim()) ||
      req.headers.get("x-gemini-api-key") ||
      undefined;

    const ttsAi = getTtsAiClient(customApiKey);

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
      return NextResponse.json(
        {
          error:
            "โมเดลเสียง Gemini กำลังมีผู้ใช้งานหนาแน่นชั่วคราว กรุณากดลองใหม่อีกครั้ง",
        },
        { status: 503 }
      );
    }

    console.error("Gemini TTS failed:", lastError);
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
