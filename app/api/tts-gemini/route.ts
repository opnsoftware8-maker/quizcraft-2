import { NextRequest, NextResponse } from "next/server";
import { verifyFirebaseIdToken } from "@/lib/server-firebase-auth";
import { isVoiceAccessAllowed } from "@/lib/voice-access";
import {
  getTtsAiClient,
  hasGeminiApiKey,
  isMissingGeminiKeyError,
} from "@/lib/gemini";

import { VALID_GEMINI_VOICES } from "@/lib/voice-storage";

export const dynamic = "force-dynamic";

const MAX_TEXT_CHARS = 900;
const MAX_STYLE_CHARS = 140;
const TTS_MODELS = [
  "gemini-3.8-flash-lite-tts",
  "gemini-3.8-flash-tts",
] as const;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sanitizeVoiceStyle(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/[*_`#>\[\]{}|\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_STYLE_CHARS);
}

function extractReadableErrorMessage(err: unknown): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : String(err || "");
  const trimmed = raw.trim();
  if (!trimmed) return "";

  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as {
        error?: { message?: string };
        message?: string;
      };
      const inner = parsed?.error?.message || parsed?.message;
      if (typeof inner === "string" && inner.trim()) {
        return inner.trim();
      }
    } catch {
      // keep trimmed
    }
  }
  return trimmed;
}

interface ParsedTtsError {
  statusCode: number | null;
  message: string;
  lower: string;
  isAuth: boolean;
  isHardQuota: boolean;
  isRateLimit: boolean;
  isUnavailable: boolean;
  isInvalidArg: boolean;
  isNotFound: boolean;
  retryDelayMs: number | null;
}

function parseTtsError(err: unknown): ParsedTtsError {
  const anyErr = err as {
    status?: unknown;
    code?: unknown;
    error?: { code?: unknown; status?: unknown };
  };
  const rawCode =
    anyErr?.status ?? anyErr?.code ?? anyErr?.error?.code ?? null;
  const numericCode =
    typeof rawCode === "number"
      ? rawCode
      : typeof rawCode === "string" && /^\d{3}$/.test(rawCode)
        ? Number(rawCode)
        : null;

  const message = extractReadableErrorMessage(err);
  const lower = message.toLowerCase();

  const isAuth =
    numericCode === 401 ||
    numericCode === 403 ||
    lower.includes("api_key_invalid") ||
    lower.includes("api key not valid") ||
    lower.includes("permission_denied") ||
    lower.includes("unauthenticated");

  const mentionsQuotaOr429 =
    numericCode === 429 ||
    lower.includes("resource_exhausted") ||
    lower.includes("resource exhausted") ||
    lower.includes("too many requests") ||
    lower.includes("quota");

  const isHardQuota =
    mentionsQuotaOr429 &&
    (lower.includes("limit: 0") || lower.includes("limit:0"));

  const isRateLimit = mentionsQuotaOr429 && !isHardQuota;

  const isUnavailable =
    numericCode === 503 ||
    lower.includes("unavailable") ||
    lower.includes("high demand") ||
    lower.includes("overloaded");

  const isInvalidArg =
    numericCode === 400 || lower.includes("invalid_argument");
  const isNotFound =
    numericCode === 404 || lower.includes("not_found");

  let retryDelayMs: number | null = null;
  const retryMatch = message.match(
    /retry\s+(?:in|after)\s+(\d+(?:\.\d+)?)\s*s/i
  );
  if (retryMatch?.[1]) {
    const sec = Number(retryMatch[1]);
    if (Number.isFinite(sec) && sec > 0 && sec <= 4.5) {
      retryDelayMs = Math.ceil(sec * 1000) + 150;
    }
  }

  return {
    statusCode: numericCode,
    message,
    lower,
    isAuth,
    isHardQuota,
    isRateLimit,
    isUnavailable,
    isInvalidArg,
    isNotFound,
    retryDelayMs,
  };
}

function extractAudioBase64(response: unknown): {
  base64Audio: string | null;
  finishReason: string | null;
} {
  const resp = response as {
    candidates?: Array<{
      finishReason?: string;
      content?: {
        parts?: Array<{
          inlineData?: { data?: string };
        }>;
      };
    }>;
  };
  const candidates = Array.isArray(resp?.candidates) ? resp.candidates : [];
  let finishReason: string | null = null;
  for (const cand of candidates) {
    if (!finishReason && cand?.finishReason) {
      finishReason = String(cand.finishReason);
    }
    const parts = Array.isArray(cand?.content?.parts) ? cand.content.parts : [];
    for (const part of parts) {
      const data = part?.inlineData?.data;
      if (typeof data === "string" && data.length > 0) {
        return { base64Audio: data, finishReason };
      }
    }
  }
  return { base64Audio: null, finishReason };
}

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
    const voiceName = VALID_GEMINI_VOICES.has(rawVoice) ? rawVoice : "Kore";
    const voiceStyle = sanitizeVoiceStyle(body?.voiceStyle);

    const ttsAi = getTtsAiClient(customApiKey);

    const invokeTtsModel = async (
      model: string,
      useStyle: boolean
    ): Promise<{ base64Audio: string; model: string }> => {
      const part: {
        text: string;
        speechMetadata?: { style: string };
      } = { text };
      if (useStyle && voiceStyle) {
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

      const { base64Audio, finishReason } = extractAudioBase64(response);
      if (!base64Audio) {
        throw new Error(
          `โมเดล ${model} ตอบกลับโดยไม่มีข้อมูลเสียง${finishReason ? ` (${finishReason})` : ""}`
        );
      }
      return { base64Audio, model };
    };

    const retryDelaysMs = [0, 1100, 2300];
    let attempts = 0;
    let lastParsedError: ParsedTtsError | null = null;
    let primaryModelError: ParsedTtsError | null = null;
    let stopAllRetries = false;

    for (let pass = 0; pass < retryDelaysMs.length && !stopAllRetries; pass++) {
      if (pass > 0) {
        const waitMs =
          lastParsedError?.retryDelayMs ?? retryDelaysMs[pass];
        await sleep(waitMs);
      }

      const modelsThisPass =
        pass < 2 ? TTS_MODELS : ([TTS_MODELS[0]] as const);

      for (const model of modelsThisPass) {
        attempts += 1;
        try {
          const result = await invokeTtsModel(model, Boolean(voiceStyle));
          const wavBuffer = Buffer.from(result.base64Audio, "base64");
          return new NextResponse(wavBuffer, {
            status: 200,
            headers: {
              "Content-Type": "audio/wav",
              "Cache-Control": "no-store",
              "X-TTS-Model": result.model,
              "X-TTS-Attempts": String(attempts),
            },
          });
        } catch (err) {
          if (isMissingGeminiKeyError(err)) {
            return NextResponse.json(
              { error: "ไม่พบ Gemini API Key กรุณาใส่คีย์ในเมนูตั้งค่า" },
              { status: 400 }
            );
          }

          let parsed = parseTtsError(err);

          // If speechMetadata triggered a 400 INVALID_ARGUMENT, retry immediately without speechMetadata
          if (parsed.isInvalidArg && voiceStyle) {
            attempts += 1;
            try {
              const fallbackResult = await invokeTtsModel(model, false);
              const wavBuffer = Buffer.from(
                fallbackResult.base64Audio,
                "base64"
              );
              return new NextResponse(wavBuffer, {
                status: 200,
                headers: {
                  "Content-Type": "audio/wav",
                  "Cache-Control": "no-store",
                  "X-TTS-Model": fallbackResult.model,
                  "X-TTS-Attempts": String(attempts),
                },
              });
            } catch (plainErr) {
              parsed = parseTtsError(plainErr);
            }
          }

          lastParsedError = parsed;
          if (model === TTS_MODELS[0] && !primaryModelError) {
            primaryModelError = parsed;
          }

          if (parsed.isAuth) {
            stopAllRetries = true;
            break;
          }
        }
      }

      // Stop retrying immediately if hard quota (limit: 0) or non-retryable error;
      // for 429 quota/RPM, allow at most 1 retry pass unless a short retryDelay was given.
      if (
        lastParsedError &&
        !lastParsedError.isUnavailable &&
        !lastParsedError.isRateLimit
      ) {
        break;
      }
      if (lastParsedError?.isRateLimit && pass >= 1) {
        break;
      }
    }

    const reportError =
      primaryModelError &&
      (lastParsedError?.isHardQuota || lastParsedError?.isNotFound)
        ? primaryModelError
        : lastParsedError || primaryModelError;

    const rawDetail = reportError?.message
      ? reportError.message.slice(0, 160)
      : "ไม่ทราบสาเหตุ";

    if (reportError?.isAuth) {
      return NextResponse.json(
        {
          error: `Gemini API Key ไม่ถูกต้องหรือไม่มีสิทธิ์ใช้งานเสียง TTS (${rawDetail})`,
        },
        { status: 401 }
      );
    }

    if (reportError?.isHardQuota) {
      return NextResponse.json(
        {
          error: `API Key นี้ถูกจำกัดโควตาเสียง Gemini TTS เป็น 0 (429: ${rawDetail}) — ลองสร้างคีย์ใหม่จากโปรเจกต์/บัญชีอื่น หรือใช้โหมด Colab T4 GPU`,
        },
        { status: 429 }
      );
    }

    if (reportError?.isRateLimit) {
      return NextResponse.json(
        {
          error: `โควตาฟรีของเสียง Gemini TTS ในคีย์นี้เต็มแล้ว (429: ${rawDetail}) — คีย์ฟรีกดพากย์ได้จำกัดต่อนาทีและต่อวัน หากกดหลายรอบจนครบโควตาวันแล้ว ต้องรอรีเซ็ต (เวลา ~15:00 น. ไทย) หรือใช้คีย์จากบัญชี/โปรเจกต์ Google อื่น หรือสลับไปโหมด Colab T4 GPU`,
        },
        { status: 429 }
      );
    }

    if (reportError?.isUnavailable) {
      return NextResponse.json(
        {
          error: `ส่งคำขอจริงไปยัง Gemini TTS แล้ว ${attempts} ครั้ง แต่เซิร์ฟเวอร์ Gemini ตอบกลับ 503 Unavailable (${rawDetail}) กรุณากดลองใหม่อีกครั้ง`,
        },
        { status: 503 }
      );
    }

    if (reportError?.isNotFound) {
      return NextResponse.json(
        {
          error: `ไม่พบโมเดลเสียง Gemini TTS สำหรับ API Key นี้ (404: ${rawDetail})`,
        },
        { status: 502 }
      );
    }

    return NextResponse.json(
      {
        error: `ไม่สามารถสร้างเสียง Gemini ได้หลังจากลองส่ง ${attempts} ครั้ง (${rawDetail})`,
      },
      { status: 502 }
    );
  } catch (err: unknown) {
    const errMsg = extractReadableErrorMessage(err);
    return NextResponse.json(
      {
        error: errMsg || "เกิดข้อผิดพลาดในการสร้างเสียง Gemini",
      },
      { status: 500 }
    );
  }
}
