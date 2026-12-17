import { NextRequest, NextResponse } from "next/server";
import {
  cleanEnvValue,
  getLastResendAttempt,
  resolveNotificationConfig,
  sendResendEmailWithRetry,
  sendWebhookSafe,
} from "@/lib/resend-mailer";
import { requireVerifiedFirebaseUser } from "@/lib/server-firebase-auth";
import { isVoiceOwnerAdmin } from "@/lib/voice-access";

const ALLOWED_EVENT_TYPES = new Set([
  "visit",
  "name_registered",
  "summary_started",
  "exam_started",
  "feedback",
  "test",
] as const);

const MAX_THROTTLE_ENTRIES = 2000;

// Keep recent notification logs in memory so admin can view them on the dashboard
interface NotificationRecord {
  id: string;
  timestamp: string;
  eventType:
    | "visit"
    | "name_registered"
    | "summary_started"
    | "exam_started"
    | "feedback"
    | "test";
  userName: string;
  visitorId: string;
  device: string;
  source: string;
  actionDetails: string;
  emailSent: boolean;
  emailDestination: string;
  deliveryStatus: string;
}

declare global {
  var __notificationLogs: NotificationRecord[] | undefined;
  var __lastNotifiedTimeMap: Record<string, number> | undefined;
}

function getNotificationLogs(): NotificationRecord[] {
  if (!globalThis.__notificationLogs) {
    globalThis.__notificationLogs = [];
  }
  return globalThis.__notificationLogs;
}

function getLastNotifiedMap(): Record<string, number> {
  if (!globalThis.__lastNotifiedTimeMap) {
    globalThis.__lastNotifiedTimeMap = {};
  }
  return globalThis.__lastNotifiedTimeMap;
}

function pruneThrottleMap(map: Record<string, number>, nowMs: number): void {
  const keys = Object.keys(map);
  if (keys.length < MAX_THROTTLE_ENTRIES) return;

  const maxAgeMs = 10 * 60 * 1000;
  for (const key of keys) {
    if (nowMs - map[key] > maxAgeMs) {
      delete map[key];
    }
  }

  const remainingKeys = Object.keys(map);
  if (remainingKeys.length >= MAX_THROTTLE_ENTRIES) {
    remainingKeys.sort((a, b) => map[a] - map[b]);
    const deleteCount = remainingKeys.length - MAX_THROTTLE_ENTRIES + 200;
    for (let i = 0; i < deleteCount; i++) {
      delete map[remainingKeys[i]];
    }
  }
}

function getClientIp(req: NextRequest): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first.slice(0, 64);
  }
  const realIp = req.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp.slice(0, 64);
  return "unknown";
}

function detectDevice(userAgent: string): string {
  const ua = (userAgent || "").toLowerCase();
  if (/ipad|tablet|(android(?!.*mobile))/i.test(ua)) {
    return "แท็บเล็ต (Tablet)";
  }
  if (/mobile|iphone|ipod|android|blackberry|opera mini|iemobile/i.test(ua)) {
    return "สมาร์ตโฟน (Mobile)";
  }
  return "คอมพิวเตอร์ (Desktop)";
}

function categorizeReferrer(referrer: string): string {
  if (!referrer || referrer.trim() === "") {
    return "เข้าชมโดยตรง (Direct Link)";
  }
  const ref = referrer.toLowerCase();
  if (ref.includes("tiktok.")) return "TikTok";
  if (ref.includes("t.co") || ref.includes("twitter.") || ref.includes("x.com")) return "X (Twitter)";
  if (ref.includes("facebook.") || ref.includes("fb.")) return "Facebook";
  if (ref.includes("instagram.")) return "Instagram";
  if (ref.includes("google.")) return "Google Search";
  if (ref.includes("youtube.")) return "YouTube";
  return `ลิงก์แนะนำ (${ref.substring(0, 30)})`;
}

// Format date to Thai localized format
function formatThaiTime(date: Date = new Date()): string {
  return new Intl.DateTimeFormat("th-TH", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(date);
}

// Escape HTML special characters before interpolating user-provided text into email HTML
function escapeHtml(text: string): string {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export async function GET(req: NextRequest) {
  const authCheck = await requireVerifiedFirebaseUser(req);
  if (!authCheck.ok) {
    return NextResponse.json(
      { error: authCheck.error, code: authCheck.code },
      { status: authCheck.status }
    );
  }
  if (!isVoiceOwnerAdmin(authCheck.user)) {
    return NextResponse.json(
      {
        error: "เฉพาะผู้ดูแลระบบเท่านั้นที่สามารถเข้าถึงบันทึกการแจ้งเตือนได้",
        code: "ADMIN_REQUIRED",
      },
      { status: 403 }
    );
  }

  const logs = getNotificationLogs();
  const cfg = resolveNotificationConfig();
  const hasGeminiKey = Boolean(cleanEnvValue(process.env.GEMINI_API_KEY));

  return NextResponse.json({
    configuredEmail: cfg.primaryRecipient,
    recipientCount: cfg.recipients.length,
    usingCustomFromDomain: Boolean(cfg.customFromEmail),
    hasResendKey: Boolean(cfg.resendApiKey),
    hasGeminiKey,
    hasWebhook: Boolean(cfg.webhookUrl),
    lastResendAttempt: getLastResendAttempt(),
    recentLogs: logs.slice(0, 30),
    totalLogged: logs.length,
  });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { error: "รูปแบบคำขอไม่ถูกต้อง" },
        { status: 400 }
      );
    }

    const rawEventType =
      typeof body.eventType === "string" ? body.eventType.trim() : "visit";
    const eventType: NotificationRecord["eventType"] = ALLOWED_EVENT_TYPES.has(
      rawEventType as NotificationRecord["eventType"]
    )
      ? (rawEventType as NotificationRecord["eventType"])
      : "visit";
    const userName =
      typeof body.userName === "string" ? body.userName.slice(0, 120) : "";
    const visitorId =
      typeof body.visitorId === "string"
        ? body.visitorId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64)
        : "";
    const referrer =
      typeof body.referrer === "string" ? body.referrer.slice(0, 300) : "";
    const actionDetails =
      typeof body.actionDetails === "string" && body.actionDetails.trim()
        ? body.actionDetails.trim().slice(0, 240)
        : "เปิดเข้าชมหน้าแรก";
    const feedbackMessage =
      typeof body.feedbackMessage === "string" ? body.feedbackMessage : "";
    const isTest = body.isTest === true;

    let authenticatedUid: string | null = null;
    if (isTest || eventType === "test") {
      const authCheck = await requireVerifiedFirebaseUser(req);
      if (!authCheck.ok) {
        return NextResponse.json(
          { error: authCheck.error, code: authCheck.code },
          { status: authCheck.status }
        );
      }
      if (!isVoiceOwnerAdmin(authCheck.user)) {
        return NextResponse.json(
          {
            error: "เฉพาะผู้ดูแลระบบเท่านั้นที่สามารถทดสอบส่งการแจ้งเตือนได้",
            code: "ADMIN_REQUIRED",
          },
          { status: 403 }
        );
      }
      authenticatedUid = authCheck.user.uid;
    } else if (
      eventType === "feedback" ||
      eventType === "summary_started" ||
      eventType === "exam_started" ||
      eventType === "name_registered"
    ) {
      const authCheck = await requireVerifiedFirebaseUser(req);
      if (!authCheck.ok) {
        return NextResponse.json(
          { error: authCheck.error, code: authCheck.code },
          { status: authCheck.status }
        );
      }
      authenticatedUid = authCheck.user.uid;
    }

    if (eventType === "feedback") {
      if (typeof feedbackMessage !== "string" || !feedbackMessage.trim()) {
        return NextResponse.json(
          { error: "กรุณาระบุข้อความคำแนะนำก่อนส่ง" },
          { status: 400 }
        );
      }
    }

    const userAgent = req.headers.get("user-agent") || "";
    const detectedDevice = detectDevice(userAgent);
    const detectedSource = categorizeReferrer(referrer || req.headers.get("referer") || "");
    const now = new Date();
    const thaiFormattedTime = formatThaiTime(now);
    const clientIp = getClientIp(req);

    // Rate-limiting check:
    // - Never throttle admin-only test submissions
    // - 60s cooldown on user feedback per UID + IP to prevent mail quota abuse
    // - 10s duplicate-click guard for summary_started / exam_started
    // - 3-minute cooldown for page visits keyed by IP + visitorId
    const lastNotifiedMap = getLastNotifiedMap();
    const nowMs = Date.now();
    pruneThrottleMap(lastNotifiedMap, nowMs);

    const cooldownPeriodMs =
      eventType === "feedback"
        ? 60 * 1000
        : eventType === "summary_started" || eventType === "exam_started"
          ? 10 * 1000
          : 3 * 60 * 1000;
    const identityKey = authenticatedUid || visitorId || "anon";
    const throttleKey = `${clientIp}_${identityKey}_${eventType}`;

    if (
      !isTest &&
      eventType !== "test" &&
      lastNotifiedMap[throttleKey] &&
      nowMs - lastNotifiedMap[throttleKey] < cooldownPeriodMs
    ) {
      if (eventType === "feedback") {
        return NextResponse.json(
          { error: "กรุณารอสักครู่ (ประมาณ 1 นาที) ก่อนส่งคำแนะนำอีกครั้ง" },
          { status: 429 }
        );
      }
      return NextResponse.json({
        success: true,
        throttled: true,
        message: "แจ้งเตือนถูกหน่วงเวลาเพื่อป้องกันการส่งอีเมลซ้ำซ้อน",
      });
    }

    lastNotifiedMap[throttleKey] = nowMs;

    // Determine user display label
    let displayName = typeof userName === "string" ? userName.trim() : "";
    if (!displayName) {
      const shortId = String(visitorId || "").slice(-5).toUpperCase();
      displayName = `ผู้เข้าชมเครื่อง [${detectedDevice}] ${shortId ? `#${shortId}` : ""}`.trim();
    }
    const cfg = resolveNotificationConfig();
    const targetEmail = cfg.primaryRecipient;
    const resendApiKey = cfg.resendApiKey;
    const webhookUrl = cfg.webhookUrl;

    const safeDisplayName = escapeHtml(displayName);
    const safeActionDetails = escapeHtml(String(actionDetails || ""));
    const safeDevice = escapeHtml(detectedDevice);
    const safeSource = escapeHtml(detectedSource);
    const safeVisitorId = escapeHtml(String(visitorId || "ไม่ระบุ"));
    const trimmedFeedback = typeof feedbackMessage === "string" ? feedbackMessage.trim().slice(0, 4000) : "";
    const safeFeedbackHtml = escapeHtml(trimmedFeedback).replace(/\n/g, "<br />");

    // Email Subject & Header Messaging
    let subject = `🔔 มีคนกดเข้าเว็บ QuizCraft: ${displayName} (ผ่าน ${detectedSource})`;
    let headerTitle = "QuizCraft • มีคนกดเข้าใช้งานเว็บไซต์";
    let statusBadgeTitle = "สถานะผู้เข้าชม";
    let statusHeadline = safeDisplayName;

    if (eventType === "summary_started") {
      subject = `📘 แจ้งเตือน QuizCraft: มีผู้ใช้ได้ใช้งานระบบการสรุปเนื้อหาแล้ว`;
      headerTitle = "QuizCraft • มีผู้ใช้ได้ใช้งานระบบการสรุปเนื้อหาแล้ว";
      statusBadgeTitle = "การใช้งานระบบสรุปเนื้อหา";
      statusHeadline = "มีผู้ใช้ได้ใช้งานระบบการสรุปเนื้อหาแล้ว";
    } else if (eventType === "exam_started") {
      subject = `📝 แจ้งเตือน QuizCraft: มีผู้ใช้ได้ใช้งานระบบข้อสอบแล้ว`;
      headerTitle = "QuizCraft • มีผู้ใช้ได้ใช้งานระบบข้อสอบแล้ว";
      statusBadgeTitle = "การใช้งานระบบข้อสอบ";
      statusHeadline = "มีผู้ใช้ได้ใช้งานระบบข้อสอบแล้ว";
    } else if (eventType === "feedback") {
      subject = `💬 คำแนะนำใหม่จากผู้ใช้ QuizCraft (${displayName})`;
      headerTitle = "QuizCraft • ได้รับคำแนะนำ / ฟีดแบคใหม่จากผู้ใช้";
      statusBadgeTitle = "คำแนะนำจากผู้ใช้งาน";
      statusHeadline = safeDisplayName;
    } else if (isTest) {
      subject = `🧪 [ทดสอบระบบ] การแจ้งเตือนอีเมล QuizCraft ใช้งานได้สมบูรณ์!`;
    }

    const feedbackBlockHtml =
      eventType === "feedback"
        ? `
          <div style="background-color: #f8fafc; border: 1px solid #cbd5e1; border-left: 4px solid #0f172a; border-radius: 8px; padding: 16px; margin-bottom: 20px;">
            <div style="font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; color: #475569; margin-bottom: 8px;">
              ข้อความคำแนะนำ / ฟีดแบค
            </div>
            <div style="font-size: 15px; line-height: 1.6; color: #0f172a; white-space: normal;">
              ${safeFeedbackHtml}
            </div>
          </div>
        `
        : "";

    // Modern, highly readable HTML email template with clear hierarchy
    const htmlEmail = `
      <div style="font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, sans-serif; max-width: 600px; margin: 0 auto; background-color: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden; color: #1e293b;">
        <div style="background-color: #0f172a; padding: 24px; text-align: left; border-bottom: 3px solid #0284c7;">
          <h1 style="color: #ffffff; margin: 0; font-size: 20px; font-weight: 700; letter-spacing: -0.5px;">
            ${headerTitle}
          </h1>
          <p style="color: #94a3b8; margin: 6px 0 0 0; font-size: 13px;">
            ระบบแจ้งเตือนอัตโนมัติจาก QuizCraft Studio
          </p>
        </div>

        <div style="padding: 24px;">
          <div style="background-color: #f0f9ff; border: 1px solid #bae6fd; border-radius: 8px; padding: 16px; margin-bottom: 20px;">
            <div style="font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; color: #0284c7; margin-bottom: 4px;">
              ${statusBadgeTitle}
            </div>
            <div style="font-size: 18px; font-weight: 700; color: #0f172a;">
              ${statusHeadline}
            </div>
            <div style="font-size: 13px; color: #0369a1; margin-top: 4px;">
              รายละเอียด: <strong>${safeActionDetails}</strong>
            </div>
          </div>

          ${feedbackBlockHtml}

          <table style="width: 100%; border-collapse: collapse; font-size: 14px; margin-bottom: 24px;">
            <tr>
              <td style="padding: 10px 0; border-bottom: 1px solid #f1f5f9; color: #64748b; width: 150px;">⏰ วันที่และเวลา:</td>
              <td style="padding: 10px 0; border-bottom: 1px solid #f1f5f9; font-weight: 600; color: #0f172a;">${thaiFormattedTime}</td>
            </tr>
            <tr>
              <td style="padding: 10px 0; border-bottom: 1px solid #f1f5f9; color: #64748b;">👤 ผู้ใช้งาน:</td>
              <td style="padding: 10px 0; border-bottom: 1px solid #f1f5f9; font-weight: 600; color: #0f172a;">${safeDisplayName}</td>
            </tr>
            <tr>
              <td style="padding: 10px 0; border-bottom: 1px solid #f1f5f9; color: #64748b;">📱 ชนิดอุปกรณ์:</td>
              <td style="padding: 10px 0; border-bottom: 1px solid #f1f5f9; font-weight: 600; color: #0f172a;">${safeDevice}</td>
            </tr>
            <tr>
              <td style="padding: 10px 0; border-bottom: 1px solid #f1f5f9; color: #64748b;">🌐 แหล่งที่มา (Traffic):</td>
              <td style="padding: 10px 0; border-bottom: 1px solid #f1f5f9; font-weight: 600; color: #0284c7;">${safeSource}</td>
            </tr>
            <tr>
              <td style="padding: 10px 0; border-bottom: 1px solid #f1f5f9; color: #64748b;">🆔 Visitor Machine ID:</td>
              <td style="padding: 10px 0; border-bottom: 1px solid #f1f5f9; font-family: monospace; font-size: 12px; color: #475569;">${safeVisitorId}</td>
            </tr>
          </table>

          <div style="text-align: center; margin-top: 24px;">
            <a href="https://quizcarft.vercel.app" style="display: inline-block; background-color: #0284c7; color: #ffffff; text-decoration: none; font-size: 14px; font-weight: 600; padding: 12px 24px; border-radius: 8px;">
              เปิดดูหน้าเว็บ QuizCraft
            </a>
          </div>
        </div>

        <div style="background-color: #f8fafc; padding: 16px 24px; border-top: 1px solid #e2e8f0; font-size: 12px; color: #94a3b8; text-align: center;">
          การแจ้งเตือนนี้ส่งอัตโนมัติจากระบบ QuizCraft ไปยัง ${escapeHtml(targetEmail)}
        </div>
      </div>
    `;

    let emailSent = false;
    let deliveryStatus = "Logged in server (Awaiting RESEND_API_KEY for SMTP dispatch)";

    // Send real email if Resend key is provided
    if (resendApiKey) {
      const emailResult = await sendResendEmailWithRetry({
        channel: "notify",
        displayName: "QuizCraft Alert",
        subject,
        html: htmlEmail,
      });
      if (emailResult.success) {
        emailSent = true;
        deliveryStatus = `ส่งอีเมลสำเร็จไปยัง ${cfg.recipients.join(", ")}`;
      } else {
        deliveryStatus = `ส่งอีเมลไม่สำเร็จ: ${emailResult.error}`;
      }
    } else {
      deliveryStatus = `บันทึกข้อมูลแล้ว (เพิ่ม RESEND_API_KEY ใน Vercel เพื่อส่งตรงเข้ากล่องจดหมาย)`;
    }

    // If webhook is provided, await push message before serverless exits
    if (webhookUrl) {
      const webhookMsg =
        eventType === "feedback"
          ? `💬 **QuizCraft Feedback** จาก ${displayName}: "${trimmedFeedback}" (${thaiFormattedTime})`
          : `🔔 **QuizCraft Alert:** ${displayName} — ${actionDetails} (${detectedDevice} / ${detectedSource}) เวลา ${thaiFormattedTime}`;
      await sendWebhookSafe(webhookUrl, webhookMsg);
    }

    // Save to in-memory notification records
    const logs = getNotificationLogs();
    const newRecord: NotificationRecord = {
      id: `notif_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      timestamp: thaiFormattedTime,
      eventType,
      userName: displayName,
      visitorId,
      device: detectedDevice,
      source: detectedSource,
      actionDetails:
        eventType === "feedback" ? `ฟีดแบค: ${trimmedFeedback}` : actionDetails,
      emailSent,
      emailDestination: targetEmail,
      deliveryStatus,
    };

    logs.unshift(newRecord);
    // Keep max 50 recent records in memory
    if (logs.length > 50) {
      logs.pop();
    }

    return NextResponse.json({
      success: true,
      emailSent,
      recordId: newRecord.id,
      timestamp: thaiFormattedTime,
    });
  } catch (error: unknown) {
    console.error("Notification API error:", error);
    return NextResponse.json(
      { error: "Failed to process notification" },
      { status: 500 }
    );
  }
}
