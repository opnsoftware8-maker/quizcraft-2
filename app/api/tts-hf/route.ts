import { NextRequest, NextResponse } from "next/server";
import { verifyFirebaseIdToken } from "@/lib/server-firebase-auth";
import { isVoiceAccessAllowed } from "@/lib/voice-access";
import { DEFAULT_HF_SPACE_URL } from "@/lib/voice-storage";

export const dynamic = "force-dynamic";

const MAX_REF_AUDIO_BYTES = 15 * 1024 * 1024;
const MAX_TEXT_CHARS = 1200;
const MAX_REF_TEXT_CHARS = 500;

function parseSafeHfSpaceOrigin(rawUrl: unknown): string | null {
  const candidate =
    typeof rawUrl === "string" && rawUrl.trim()
      ? rawUrl.trim().replace(/\/+$/, "")
      : DEFAULT_HF_SPACE_URL;

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:") {
    return null;
  }
  if (parsed.username || parsed.password || parsed.port) {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host !== "paomailbox-voiceclone-th-api.hf.space" &&
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.hf\.space$/.test(host)
  ) {
    return null;
  }

  return parsed.origin;
}

function isSafeGeneratedAudioPath(rawPath: unknown): rawPath is string {
  if (typeof rawPath !== "string") return false;
  return /^\/files\/audio\/[a-zA-Z0-9_-]+\.wav$/.test(rawPath);
}

function isSafeVoiceId(rawId: unknown): rawId is string {
  if (typeof rawId !== "string") return false;
  return /^[a-zA-Z0-9_-]{4,64}$/.test(rawId);
}

export async function POST(req: NextRequest) {
  let uploadedVoiceId: string | null = null;
  let safeOrigin: string | null = null;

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
    safeOrigin = parseSafeHfSpaceOrigin(body?.hfSpaceUrl);
    if (!safeOrigin) {
      return NextResponse.json(
        {
          error:
            "ลิงก์ Hugging Face Space ไม่ถูกต้อง (ต้องเป็น https://xxxx.hf.space)",
        },
        { status: 400 }
      );
    }

    if (body?.action === "health") {
      try {
        const res = await fetch(`${safeOrigin}/api/v1/health`, {
          method: "GET",
          redirect: "error",
          signal: AbortSignal.timeout(15000),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || data?.status !== "ok") {
          return NextResponse.json(
            {
              ok: false,
              error:
                res.status === 503 || res.status === 502
                  ? "Hugging Face Space กำลังปลุกเครื่อง (รอประมาณ 30-60 วินาทีแล้วลองทดสอบอีกครั้ง)"
                  : `Hugging Face Space ตอบกลับผิดพลาด (HTTP ${res.status})`,
            },
            { status: 502 }
          );
        }

        return NextResponse.json({
          ok: true,
          engine: typeof data.engine === "string" ? data.engine : "F5-TTS-THAI",
          model: typeof data.model === "string" ? data.model : null,
          ready: Boolean(data.ready),
          loaded: Boolean(data.loaded),
        });
      } catch (err: unknown) {
        const isTimeout =
          err instanceof Error &&
          (err.name === "TimeoutError" || err.name === "AbortError");
        return NextResponse.json(
          {
            ok: false,
            error: isTimeout
              ? "Hugging Face Space กำลังตื่นตัว ใช้เวลาสักครู่ กรุณากดทดสอบอีกครั้งในอีก 15-30 วินาที"
              : "ไม่สามารถติดต่อ Hugging Face Space ได้ในขณะนี้",
          },
          { status: 502 }
        );
      }
    }

    const text =
      typeof body?.text === "string"
        ? body.text.trim().slice(0, MAX_TEXT_CHARS)
        : "";
    const refAudioBase64 =
      typeof body?.refAudioBase64 === "string" ? body.refAudioBase64.trim() : "";
    const refText =
      typeof body?.refText === "string"
        ? body.refText.trim().slice(0, MAX_REF_TEXT_CHARS)
        : "";
    const speed =
      typeof body?.speed === "number" && Number.isFinite(body.speed)
        ? Math.max(0.6, Math.min(1.3, body.speed))
        : 0.95;

    if (!text) {
      return NextResponse.json(
        { error: "ไม่มีข้อความภาษาไทยสำหรับพากย์เสียง" },
        { status: 400 }
      );
    }

    if (!refAudioBase64) {
      return NextResponse.json(
        { error: "กรุณาอัปโหลดไฟล์เสียงตัวละครต้นแบบก่อนพากย์เสียง" },
        { status: 400 }
      );
    }

    const audioBuffer = Buffer.from(refAudioBase64, "base64");
    if (audioBuffer.byteLength < 44 || audioBuffer.byteLength > MAX_REF_AUDIO_BYTES) {
      return NextResponse.json(
        { error: "ไฟล์เสียงต้นแบบมีขนาดไม่ถูกต้องหรือใหญ่เกิน 15 MB" },
        { status: 400 }
      );
    }

    // 1. Upload character voice temporarily to HF Space
    const form = new FormData();
    form.append(
      "sample",
      new Blob([audioBuffer], { type: "audio/wav" }),
      "ref_voice.wav"
    );
    form.append("name", `qc_${Date.now().toString(36)}`);
    form.append("language", "th");
    form.append("gender", "auto");
    form.append("ref_text", refText);

    const voiceRes = await fetch(`${safeOrigin}/api/v1/voices`, {
      method: "POST",
      body: form,
      redirect: "error",
      signal: AbortSignal.timeout(45000),
    });

    if (!voiceRes.ok) {
      const errText = await voiceRes.text().catch(() => "");
      return NextResponse.json(
        {
          error:
            voiceRes.status === 503 || voiceRes.status === 502
              ? "Hugging Face Space กำลังตื่นตัว กรุณารอ 30 วินาทีแล้วกดเล่นเสียงอีกครั้ง"
              : `ส่งเสียงต้นแบบไป Hugging Face Space ไม่สำเร็จ (${voiceRes.status})${
                  errText ? `: ${errText.slice(0, 140)}` : ""
                }`,
        },
        { status: 502 }
      );
    }

    const voiceData = await voiceRes.json().catch(() => null);
    if (!isSafeVoiceId(voiceData?.voice_id)) {
      return NextResponse.json(
        { error: "Hugging Face Space ตอบกลับรหัสเสียงไม่ถูกต้อง" },
        { status: 502 }
      );
    }
    uploadedVoiceId = voiceData.voice_id;

    // 2. Generate Thai voice clone audio
    const genRes = await fetch(`${safeOrigin}/api/v1/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        voice_id: uploadedVoiceId,
        text,
        emotion: "neutral",
        speed,
      }),
      redirect: "error",
      signal: AbortSignal.timeout(180000),
    });

    if (!genRes.ok) {
      const errText = await genRes.text().catch(() => "");
      return NextResponse.json(
        {
          error:
            genRes.status === 503
              ? "Hugging Face Space กำลังโหลดโมเดล F5-TTS-THAI กรุณาลองกดเล่นอีกครั้งในอีกสักครู่"
              : `สร้างเสียงบน Hugging Face Space ไม่สำเร็จ (${genRes.status})${
                  errText ? `: ${errText.slice(0, 140)}` : ""
                }`,
        },
        { status: 502 }
      );
    }

    const genData = await genRes.json().catch(() => null);
    if (!isSafeGeneratedAudioPath(genData?.audio_url)) {
      return NextResponse.json(
        { error: "ไม่พบไฟล์เสียงที่สร้างเสร็จจาก Hugging Face Space" },
        { status: 502 }
      );
    }

    // 3. Download generated WAV
    const audioRes = await fetch(`${safeOrigin}${genData.audio_url}`, {
      method: "GET",
      redirect: "error",
      signal: AbortSignal.timeout(30000),
    });

    if (!audioRes.ok) {
      return NextResponse.json(
        { error: `ดาวน์โหลดไฟล์เสียงพากย์ไม่สำเร็จ (${audioRes.status})` },
        { status: 502 }
      );
    }

    const wavBytes = await audioRes.arrayBuffer();
    return new NextResponse(wavBytes, {
      status: 200,
      headers: {
        "Content-Type": "audio/wav",
        "Cache-Control": "no-store",
      },
    });
  } catch (err: unknown) {
    const isTimeout =
      err instanceof Error &&
      (err.name === "TimeoutError" || err.name === "AbortError");
    const errMsg = err instanceof Error ? err.message : "";
    return NextResponse.json(
      {
        error: isTimeout
          ? "การสร้างเสียงบน Hugging Face Space ใช้เวลานานเกินกำหนด (รอบแรกอาจโหลดโมเดล 1-2 นาที) กรุณากดลองใหม่อีกครั้ง"
          : errMsg || "เกิดข้อผิดพลาดในการเชื่อมต่อ Hugging Face Space",
      },
      { status: 500 }
    );
  } finally {
    // Remove temporary character voice profile from public HF Space list
    if (safeOrigin && uploadedVoiceId && isSafeVoiceId(uploadedVoiceId)) {
      await fetch(
        `${safeOrigin}/api/v1/voices/${encodeURIComponent(uploadedVoiceId)}`,
        {
          method: "DELETE",
          redirect: "error",
          signal: AbortSignal.timeout(8000),
        }
      ).catch(() => {});
    }
  }
}
