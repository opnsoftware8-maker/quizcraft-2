import { NextRequest, NextResponse } from "next/server";
import { verifyFirebaseIdToken } from "@/lib/server-firebase-auth";
import { isVoiceAccessAllowed } from "@/lib/voice-access";

export const dynamic = "force-dynamic";

function parseSafeColabUrl(rawUrl: unknown): URL | null {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim().replace(/\/+$/, "");
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:") {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  const bareHost = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
  if (
    !bareHost ||
    bareHost === "localhost" ||
    bareHost === "metadata.google.internal" ||
    bareHost.endsWith(".local") ||
    bareHost === "::" ||
    bareHost === "::1" ||
    bareHost === "0.0.0.0" ||
    bareHost.startsWith("127.") ||
    bareHost.startsWith("10.") ||
    bareHost.startsWith("192.168.") ||
    bareHost.startsWith("169.254.") ||
    bareHost.startsWith("fc") ||
    bareHost.startsWith("fd") ||
    bareHost.startsWith("fe80:") ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(bareHost)
  ) {
    return null;
  }

  return parsed;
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
    const safeUrl = parseSafeColabUrl(body?.colabUrl);
    if (!safeUrl) {
      return NextResponse.json(
        {
          error:
            "ลิงก์ Google Colab ไม่ถูกต้อง (ต้องเป็น https:// เช่น https://xxxx.trycloudflare.com)",
        },
        { status: 400 }
      );
    }

    const baseUrl = safeUrl.origin + safeUrl.pathname.replace(/\/+$/, "");

    if (body?.action === "health") {
      try {
        const res = await fetch(`${baseUrl}/health`, {
          method: "GET",
          redirect: "error",
          signal: AbortSignal.timeout(10000),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.ok) {
          return NextResponse.json(
            {
              ok: false,
              error: "เชื่อมต่อลิงก์ Colab ได้แต่เซิร์ฟเวอร์ยังไม่พร้อม (HTTP " + res.status + ")",
            },
            { status: 502 }
          );
        }
        return NextResponse.json({
          ok: true,
          engine: data.engine || "f5-tts-th",
          hasGpu: typeof data.has_gpu === "boolean" ? data.has_gpu : undefined,
          device: typeof data.device === "string" ? data.device : undefined,
          loadedModels: Array.isArray(data.loaded_models) ? data.loaded_models : [],
        });
      } catch (err: any) {
        return NextResponse.json(
          {
            ok: false,
            error:
              err?.name === "TimeoutError"
                ? "หมดเวลาการเชื่อมต่อ Colab (กรุณาเช็คว่า Cell 2 ยังรันอยู่)"
                : "ไม่สามารถติดต่อเซิร์ฟเวอร์ Google Colab ได้ (อาจหมดเวลาหรือยังไม่กดรัน Cell 2)",
          },
          { status: 502 }
        );
      }
    }

    const text = typeof body?.text === "string" ? body.text.trim() : "";
    const refAudioBase64 =
      typeof body?.refAudioBase64 === "string" ? body.refAudioBase64.trim() : "";
    const refText = typeof body?.refText === "string" ? body.refText.trim() : "";
    const model = body?.model === "v2" ? "v2" : "v1";
    const speed =
      typeof body?.speed === "number" && Number.isFinite(body.speed)
        ? Math.max(0.6, Math.min(1.3, body.speed))
        : 0.95;
    const step =
      typeof body?.step === "number" && Number.isFinite(body.step)
        ? Math.max(12, Math.min(40, Math.round(body.step)))
        : 20;
    const cfg =
      typeof body?.cfg === "number" && Number.isFinite(body.cfg)
        ? Math.max(1.0, Math.min(4.0, body.cfg))
        : 2.0;

    if (!text) {
      return NextResponse.json(
        { error: "ไม่มีข้อความสำหรับพากย์เสียง" },
        { status: 400 }
      );
    }

    if (text.length > 4000) {
      return NextResponse.json(
        { error: "ข้อความสำหรับพากย์เสียงยาวเกินกำหนด (สูงสุด 4,000 ตัวอักษรต่อครั้ง)" },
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
    if (audioBuffer.length === 0 || audioBuffer.length > 12 * 1024 * 1024) {
      return NextResponse.json(
        { error: "ไฟล์เสียงตัวละครต้นแบบมีขนาดไม่ถูกต้องหรือใหญ่เกินกำหนด" },
        { status: 400 }
      );
    }
    const form = new FormData();
    form.append("gen_text", text);
    form.append("ref_text", refText);
    form.append("model", model);
    form.append("speed", String(speed));
    form.append("step", String(step));
    form.append("cfg", String(cfg));
    form.append(
      "ref_audio",
      new Blob([audioBuffer], { type: "audio/wav" }),
      "ref_voice.wav"
    );

    const upstreamRes = await fetch(`${baseUrl}/tts`, {
      method: "POST",
      body: form,
      redirect: "error",
      signal: AbortSignal.timeout(180000),
    });

    if (!upstreamRes.ok) {
      const errText = await upstreamRes.text().catch(() => "");
      return NextResponse.json(
        {
          error: `เซิร์ฟเวอร์ Colab ตอบกลับผิดพลาด (${upstreamRes.status})${
            errText ? `: ${errText.slice(0, 180)}` : ""
          }`,
        },
        { status: 502 }
      );
    }

    const wavBytes = await upstreamRes.arrayBuffer();
    return new NextResponse(wavBytes, {
      status: 200,
      headers: {
        "Content-Type": "audio/wav",
        "Cache-Control": "no-store",
      },
    });
  } catch (err: any) {
    const isTimeout = err?.name === "TimeoutError" || err?.name === "AbortError";
    return NextResponse.json(
      {
        error: isTimeout
          ? "การสร้างเสียงบน Colab ใช้เวลานานเกินกำหนด กรุณาลองข้อความที่สั้นลง"
          : err?.message || "เกิดข้อผิดพลาดในการเชื่อมต่อระบบเสียงพากย์ Colab",
      },
      { status: 500 }
    );
  }
}
