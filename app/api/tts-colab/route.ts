import { NextRequest, NextResponse } from "next/server";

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
  if (
    !host ||
    host === "localhost" ||
    host === "metadata.google.internal" ||
    host.endsWith(".local") ||
    host === "::1" ||
    host.startsWith("127.") ||
    host.startsWith("10.") ||
    host.startsWith("192.168.") ||
    host.startsWith("169.254.") ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
  ) {
    return null;
  }

  return parsed;
}

export async function POST(req: NextRequest) {
  try {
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
        ? Math.max(12, Math.min(48, Math.round(body.step)))
        : 28;
    const cfg =
      typeof body?.cfg === "number" && Number.isFinite(body.cfg)
        ? Math.max(1.0, Math.min(4.0, body.cfg))
        : 2.0;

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
      signal: AbortSignal.timeout(90000),
    });

    if (!upstreamRes.ok) {
      const errText = await upstreamRes.text().catch(() => "");
      return NextResponse.json(
        {
          error: `Colab F5-TTS-THAI ตอบกลับผิดพลาด (${upstreamRes.status})${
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
