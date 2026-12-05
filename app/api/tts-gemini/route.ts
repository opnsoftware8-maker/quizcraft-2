import { NextRequest, NextResponse } from "next/server";
import { verifyFirebaseIdToken } from "@/lib/server-firebase-auth";
import { isVoiceAccessAllowed } from "@/lib/voice-access";
import {
  getTtsAiClient,
  hasGeminiApiKey,
  isHighDemandError,
  isMissingGeminiKeyError,
} from "@/lib/gemini";

export const dynamic = "force-dynamic";

const ALLOWED_VOICES = new Set(["Kore", "Zephyr", "Puck", "Charon", "Fenrir"]);
const MAX_TEXT_CHARS = 900;
const MAX_STYLE_CHARS = 220;

export async function POST(req: NextRequest) {
  try {
    const authHeader = req.headers.get("authorization") || "";
    const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!bearerMatch?.[1]) {
      return NextResponse.json(
        { error: "ต้องเข้าสู่ระบบด้วยบัญชี Google ก่อนใช้งาน" },
        { status: 401 }
      );
    }

    const verifiedUser = await verifyFirebaseIdToken(bearerMatch[1]);
    if (!verifiedUser) {
      return NextResponse.json(
        { error: "โทเคนยืนยันตัวตนไม่ถูกต้องหรือหมดอายุ" },
        { status: 401 }
      );
    }

    const allowed = isVoiceAccessAllowed({
      uid: verifiedUser.uid,
      email: verifiedUser.email,
      emailVerified: verifiedUser.emailVerified,
      providerData: verifiedUser.signInProvider
        ? [{ providerId: verifiedUser.signInProvider }]
        : [],
    });
    if (!allowed) {
      return NextResponse.json(
        { error: "กรุณาเข้าสู่ระบบด้วยบัญชี Google ก่อนใช้งาน" },
        { status: 403 }
      );
    }

    const body = await req.json();
    const customApiKey =
      typeof body?.customApiKey === "string" && body.customApiKey.trim()
        ? body.customApiKey.trim()
        : req.headers.get("x-gemini-api-key")?.trim() || undefined;

    if (!hasGeminiApiKey(customApiKey)) {
      return NextResponse.json(
        {
          error:
            "ไม่พบ Gemini API Key กรุณาใส่ API Key ในเมนู 'Gemini API Key' ก่อนใช้เสียง AI ด่วน",
        },
        { status: 400 }
      );
    }

    const text =
      typeof body?.text === "string"
        ? body.text.trim().slice(0, MAX_TEXT_CHARS)
        : "";
    if (!text) {
      return NextResponse.json(
        { error: "ไม่มีข้อความภาษาไทยสำหรับพากย์เสียง" },
        { status: 400 }
      );
    }

    const rawVoice =
      typeof body?.voiceName === "string" ? body.voiceName.trim() : "Kore";
    const voiceName = ALLOWED_VOICES.has(rawVoice) ? rawVoice : "Kore";
    const voiceStyle =
      typeof body?.voiceStyle === "string"
        ? body.voiceStyle.trim().slice(0, MAX_STYLE_CHARS)
        : "";

    const ttsAi = getTtsAiClient(customApiKey);
    const modelsToTry = voiceStyle
      ? ["gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts"]
      : ["gemini-3.8-flash-lite-tts", "gemini-3.8-flash-tts"];

    let lastError: unknown = null;
    for (const model of modelsToTry) {
      try {
        const part: {
          text: string;
          speechMetadata?: { style: string };
        } = { text };
        if (voiceStyle) {
          part.speechMetadata = {
            style: `Speak Thai naturally: ${voiceStyle}`,
          };
        }

        const response = await ttsAi.models.generateContent({
          model,
          contents: [
            {
              role: "user",
              parts: [part],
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

        const base64Audio =
          response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
        if (base64Audio) {
          const wavBuffer = Buffer.from(base64Audio, "base64");
          return new NextResponse(wavBuffer, {
            status: 200,
            headers: {
              "Content-Type": "audio/wav",
              "Cache-Control": "no-store",
            },
          });
        }
      } catch (err) {
        lastError = err;
      }
    }

    if (isMissingGeminiKeyError(lastError)) {
      return NextResponse.json(
        { error: "ไม่พบ Gemini API Key กรุณาใส่คีย์ในเมนูตั้งค่า" },
        { status: 400 }
      );
    }
    if (isHighDemandError(lastError)) {
      return NextResponse.json(
        {
          error:
            "ระบบเสียง Gemini มีผู้ใช้งานหนาแน่นชั่วคราว กรุณากดเล่นใหม่อีกครั้งในอีกสักครู่",
        },
        { status: 503 }
      );
    }

    const errMsg =
      lastError instanceof Error ? lastError.message : String(lastError || "");
    if (
      errMsg.includes("API_KEY_INVALID") ||
      errMsg.includes("API key not valid") ||
      errMsg.includes("PERMISSION_DENIED") ||
      errMsg.includes("401") ||
      errMsg.includes("403")
    ) {
      return NextResponse.json(
        { error: "Gemini API Key ไม่ถูกต้องหรือไม่มีสิทธิ์ใช้งานเสียง TTS" },
        { status: 401 }
      );
    }

    return NextResponse.json(
      {
        error: errMsg
          ? `ไม่สามารถสร้างเสียง Gemini ได้ (${errMsg.slice(0, 140)})`
          : "ไม่สามารถสร้างเสียงผ่าน Gemini ได้ในขณะนี้",
      },
      { status: 502 }
    );
  } catch (err: unknown) {
    const errMsg = err instanceof Error ? err.message : "";
    return NextResponse.json(
      {
        error: errMsg || "เกิดข้อผิดพลาดในการสร้างเสียง Gemini",
      },
      { status: 500 }
    );
  }
}
