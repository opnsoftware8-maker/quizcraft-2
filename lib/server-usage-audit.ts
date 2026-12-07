import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import {
  verifyFirebaseIdToken,
  VerifiedFirebaseUser,
} from "@/lib/server-firebase-auth";
import { ALLOWED_VOICE_EMAILS } from "@/lib/voice-access";

const AUDIT_STORE_FILE = path.join("/tmp", "quizcraft_ai_usage_audit_v1.json");
const OWNER_AUDIT_EMAIL = "numheng543@gmail.com";
const OWNER_EMAIL_SET = new Set<string>(ALLOWED_VOICE_EMAILS);
const MAX_STORED_DAYS = 14;
const MAX_RECENT_EVENTS = 40;
const RATE_WINDOW_MS = 10 * 60 * 1000;
const BURST_THRESHOLD_10M = 12;
const HIGH_TOKEN_THRESHOLD = 15000;

export type AiEndpointId =
  | "chat-stream"
  | "tts-gemini"
  | "chat-title"
  | "generate-exam"
  | "solve-homework"
  | "summarize-notes"
  | "generate-flashcards"
  | "generate-subjective"
  | "grade-subjective"
  | "diagnose-weakness"
  | "generate-persona-greetings";

export type AuthCheckStatus =
  | "authenticated"
  | "missing_token"
  | "invalid_token";

export type AuditOutcome =
  | "success"
  | "blocked_401"
  | "blocked_403"
  | "error";

export interface TokenUsageMetrics {
  promptTokens: number;
  candidatesTokens: number;
  thoughtTokens: number;
  cachedContentTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface RequestAuditContext {
  authStatus: AuthCheckStatus;
  verifiedUser: VerifiedFirebaseUser | null;
  accountKey: string;
  accountDisplay: string;
  isOwnerEmail: boolean;
  keySource: "SERVER_ENV_KEY" | "USER_CUSTOM_KEY";
  keyFingerprint: string;
  ip: string;
  country: string;
  userAgent: string;
  deviceLabel: string;
  origin: string;
  referer: string;
  host: string;
  visitorIdHint: string;
}

interface CounterBucket {
  chatSentCount: number;
  chatReplyCount: number;
  totalCalls: number;
  voiceAllowedCount: number;
  voiceBlockedCount: number;
  unauthCalls: number;
  errorCount: number;
  promptTokens: number;
  candidatesTokens: number;
  thoughtTokens: number;
  outputTokens: number;
  totalTokens: number;
  serverKeyCalls: number;
  serverKeyTokens: number;
  customKeyCalls: number;
  customKeyTokens: number;
  models: Record<string, { calls: number; tokens: number }>;
  endpoints: Record<string, { calls: number; tokens: number }>;
}

interface AccountAuditStats {
  accountKey: string;
  email: string | null;
  uid: string | null;
  displayLabel: string;
  isOwnerEmail: boolean;
  firstSeenAt: string;
  lastSeenAt: string;
  knownIps: string[];
  knownDevices: string[];
  allTime: CounterBucket;
  daily: Record<string, CounterBucket>;
}

interface AuditStore {
  version: 1;
  createdAt: string;
  lastUpdatedAt: string;
  global: {
    allTime: CounterBucket;
    daily: Record<string, CounterBucket>;
  };
  accounts: Record<string, AccountAuditStats>;
  recentEvents: Array<{
    timestamp: string;
    endpoint: AiEndpointId;
    outcome: AuditOutcome;
    accountKey: string;
    accountDisplay: string;
    keySource: string;
    models: string[];
    totalTokens: number;
    ip: string;
    flags: string[];
  }>;
}

interface SecuritySignal {
  severity: "CRITICAL" | "HIGH" | "WARN" | "NOTICE";
  code: string;
  message: string;
}

export interface RecordAiUsageParams {
  context: RequestAuditContext;
  endpoint: AiEndpointId;
  outcome: AuditOutcome;
  modelsUsed?: string[];
  usage?: Partial<TokenUsageMetrics> | null;
  chatStats?: {
    sentIncrement?: number;
    replyIncrement?: number;
    toolRounds?: number;
    toolsTriggered?: string[];
    chatMode?: string;
    attachmentSummary?: string;
    userPromptChars?: number;
    userPromptPreview?: string;
    aiReplyChars?: number;
    aiReplyPreview?: string;
  };
  voiceStats?: {
    voiceName?: string;
    speakingStyleMode?: string;
    textChars?: number;
    textPreview?: string;
    denyReason?: string;
    httpStatus?: number;
  };
  detailsNote?: string;
  errorMessage?: string;
  sendEmail?: boolean;
}

declare global {
  var __quizcraftUsageAuditStore: AuditStore | undefined;
  var __quizcraftUsageAuditLock: Promise<void> | undefined;
  var __quizcraftRateWindow: Record<string, number[]> | undefined;
  var __quizcraftEmailQueue: Promise<void> | undefined;
  var __quizcraftLastEmailSentAt: number | undefined;
}

function createEmptyBucket(): CounterBucket {
  return {
    chatSentCount: 0,
    chatReplyCount: 0,
    totalCalls: 0,
    voiceAllowedCount: 0,
    voiceBlockedCount: 0,
    unauthCalls: 0,
    errorCount: 0,
    promptTokens: 0,
    candidatesTokens: 0,
    thoughtTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    serverKeyCalls: 0,
    serverKeyTokens: 0,
    customKeyCalls: 0,
    customKeyTokens: 0,
    models: {},
    endpoints: {},
  };
}

function getBangkokDateKey(date: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function formatThaiTimestamp(date: Date = new Date()): string {
  return new Intl.DateTimeFormat("th-TH", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(date);
}

function escapeHtml(text: string): string {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function detectDeviceLabel(userAgent: string): string {
  const ua = (userAgent || "").toLowerCase();
  if (!ua) return "Unknown / Script (No User-Agent)";
  if (/curl|python|postman|insomnia|axios|node-fetch|undici|httpie|bot|crawler/i.test(ua)) {
    return `Script/Bot (${userAgent.slice(0, 48)})`;
  }
  if (/ipad|tablet|(android(?!.*mobile))/i.test(ua)) {
    return "Tablet";
  }
  if (/mobile|iphone|ipod|android|blackberry|opera mini|iemobile/i.test(ua)) {
    return "Mobile";
  }
  return "Desktop";
}

function extractClientIp(req: NextRequest): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first.slice(0, 64);
  }
  const realIp =
    req.headers.get("x-real-ip") ||
    req.headers.get("cf-connecting-ip") ||
    req.headers.get("x-vercel-forwarded-for");
  if (realIp) return realIp.trim().slice(0, 64);
  return "unknown";
}

function buildKeyFingerprint(customApiKey?: string): {
  keySource: "SERVER_ENV_KEY" | "USER_CUSTOM_KEY";
  keyFingerprint: string;
} {
  const trimmed = customApiKey?.trim();
  if (trimmed) {
    const hash = crypto
      .createHash("sha256")
      .update(trimmed)
      .digest("hex")
      .slice(0, 8);
    return {
      keySource: "USER_CUSTOM_KEY",
      keyFingerprint: `custom#${hash}`,
    };
  }
  return {
    keySource: "SERVER_ENV_KEY",
    keyFingerprint: "server-env-GEMINI_API_KEY",
  };
}

export async function resolveRequestAuditContext(
  req: NextRequest,
  customApiKey?: string
): Promise<RequestAuditContext> {
  const ip = extractClientIp(req);
  const country = (
    req.headers.get("x-vercel-ip-country") ||
    req.headers.get("cf-ipcountry") ||
    "unknown"
  )
    .trim()
    .slice(0, 16);
  const userAgent = (req.headers.get("user-agent") || "").slice(0, 320);
  const deviceLabel = detectDeviceLabel(userAgent);
  const origin = (req.headers.get("origin") || "").slice(0, 180);
  const referer = (req.headers.get("referer") || "").slice(0, 220);
  const host = (req.headers.get("host") || "").slice(0, 120);
  const visitorIdHint = (req.headers.get("x-visitor-id") || "")
    .replace(/[^a-zA-Z0-9_-]/g, "")
    .slice(0, 64);

  const { keySource, keyFingerprint } = buildKeyFingerprint(customApiKey);

  const authHeader = req.headers.get("authorization") || "";
  const bearerMatch = /^Bearer\s+(.+)$/i.exec(authHeader);

  let authStatus: AuthCheckStatus = "missing_token";
  let verifiedUser: VerifiedFirebaseUser | null = null;

  if (bearerMatch && bearerMatch[1]?.trim()) {
    try {
      const verified = await verifyFirebaseIdToken(bearerMatch[1]);
      if (verified) {
        authStatus = "authenticated";
        verifiedUser = verified;
      } else {
        authStatus = "invalid_token";
      }
    } catch {
      authStatus = "invalid_token";
    }
  }

  const normalizedEmail = verifiedUser?.email
    ? verifiedUser.email.trim().toLowerCase()
    : null;
  const isOwnerEmail = Boolean(
    normalizedEmail && OWNER_EMAIL_SET.has(normalizedEmail)
  );

  let accountKey: string;
  let accountDisplay: string;

  if (verifiedUser) {
    accountKey = normalizedEmail || `uid:${verifiedUser.uid}`;
    accountDisplay = normalizedEmail
      ? `${normalizedEmail} (UID: ${verifiedUser.uid.slice(0, 8)}...)`
      : `UID: ${verifiedUser.uid}`;
  } else {
    const ipDigest = crypto
      .createHash("sha256")
      .update(ip || "unknown")
      .digest("hex")
      .slice(0, 10);
    accountKey =
      authStatus === "invalid_token"
        ? `invalid-token:${ipDigest}`
        : `unauth:${ipDigest}`;
    accountDisplay =
      authStatus === "invalid_token"
        ? `Token ปลอม/หมดอายุ (IP: ${ip})`
        : `ไม่ได้ล็อกอิน / เรียก API ตรง (IP: ${ip})`;
  }

  return {
    authStatus,
    verifiedUser,
    accountKey,
    accountDisplay,
    isOwnerEmail,
    keySource,
    keyFingerprint,
    ip,
    country,
    userAgent,
    deviceLabel,
    origin,
    referer,
    host,
    visitorIdHint,
  };
}

function loadAuditStore(): AuditStore {
  if (globalThis.__quizcraftUsageAuditStore) {
    return globalThis.__quizcraftUsageAuditStore;
  }

  try {
    if (fs.existsSync(AUDIT_STORE_FILE)) {
      const raw = fs.readFileSync(AUDIT_STORE_FILE, "utf8");
      const parsed = JSON.parse(raw) as AuditStore;
      if (parsed && parsed.version === 1 && parsed.global && parsed.accounts) {
        globalThis.__quizcraftUsageAuditStore = parsed;
        return parsed;
      }
    }
  } catch (err) {
    console.warn("Could not read AI usage audit store from disk:", err);
  }

  const nowIso = new Date().toISOString();
  const initial: AuditStore = {
    version: 1,
    createdAt: nowIso,
    lastUpdatedAt: nowIso,
    global: {
      allTime: createEmptyBucket(),
      daily: {},
    },
    accounts: {},
    recentEvents: [],
  };
  globalThis.__quizcraftUsageAuditStore = initial;
  return initial;
}

function saveAuditStore(store: AuditStore): void {
  globalThis.__quizcraftUsageAuditStore = store;
  try {
    const tmpFile = `${AUDIT_STORE_FILE}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(store), "utf8");
    fs.renameSync(tmpFile, AUDIT_STORE_FILE);
  } catch {
    try {
      fs.writeFileSync(AUDIT_STORE_FILE, JSON.stringify(store), "utf8");
    } catch {
      // Ignore disk write failure on read-only environments
    }
  }
}

async function withAuditLock<T>(fn: () => Promise<T>): Promise<T> {
  const prev = globalThis.__quizcraftUsageAuditLock || Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((resolve) => {
    release = resolve;
  });
  globalThis.__quizcraftUsageAuditLock = prev.then(() => next, () => next);
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

function pruneDailyMap(daily: Record<string, CounterBucket>): void {
  const keys = Object.keys(daily).sort();
  if (keys.length > MAX_STORED_DAYS) {
    const toRemove = keys.slice(0, keys.length - MAX_STORED_DAYS);
    for (const k of toRemove) {
      delete daily[k];
    }
  }
}

function normalizeUsage(
  raw?: Partial<TokenUsageMetrics> | null
): TokenUsageMetrics {
  const promptTokens = Math.max(0, Math.round(Number(raw?.promptTokens) || 0));
  const candidatesTokens = Math.max(
    0,
    Math.round(Number(raw?.candidatesTokens) || 0)
  );
  const thoughtTokens = Math.max(0, Math.round(Number(raw?.thoughtTokens) || 0));
  const cachedContentTokens = Math.max(
    0,
    Math.round(Number(raw?.cachedContentTokens) || 0)
  );
  const outputTokens = Math.max(
    candidatesTokens + thoughtTokens,
    Math.round(Number(raw?.outputTokens) || 0)
  );
  const totalTokens = Math.max(
    promptTokens + outputTokens,
    Math.round(Number(raw?.totalTokens) || 0)
  );

  return {
    promptTokens,
    candidatesTokens,
    thoughtTokens,
    cachedContentTokens,
    outputTokens,
    totalTokens,
  };
}

function applyEventToBucket(
  bucket: CounterBucket,
  params: RecordAiUsageParams,
  usage: TokenUsageMetrics,
  models: string[]
): void {
  bucket.totalCalls += 1;
  bucket.chatSentCount += params.chatStats?.sentIncrement || 0;
  bucket.chatReplyCount += params.chatStats?.replyIncrement || 0;

  if (params.endpoint === "tts-gemini") {
    if (params.outcome === "success") {
      bucket.voiceAllowedCount += 1;
    } else if (
      params.outcome === "blocked_401" ||
      params.outcome === "blocked_403"
    ) {
      bucket.voiceBlockedCount += 1;
    }
  }

  if (params.context.authStatus !== "authenticated") {
    bucket.unauthCalls += 1;
  }
  if (params.outcome === "error") {
    bucket.errorCount += 1;
  }

  bucket.promptTokens += usage.promptTokens;
  bucket.candidatesTokens += usage.candidatesTokens;
  bucket.thoughtTokens += usage.thoughtTokens;
  bucket.outputTokens += usage.outputTokens;
  bucket.totalTokens += usage.totalTokens;

  if (params.context.keySource === "SERVER_ENV_KEY") {
    bucket.serverKeyCalls += 1;
    bucket.serverKeyTokens += usage.totalTokens;
  } else {
    bucket.customKeyCalls += 1;
    bucket.customKeyTokens += usage.totalTokens;
  }

  const ep = params.endpoint;
  if (!bucket.endpoints[ep]) {
    bucket.endpoints[ep] = { calls: 0, tokens: 0 };
  }
  bucket.endpoints[ep].calls += 1;
  bucket.endpoints[ep].tokens += usage.totalTokens;

  const uniqueModels =
    models.length > 0 ? Array.from(new Set(models)) : ["(none/blocked)"];
  for (const modelName of uniqueModels) {
    if (!bucket.models[modelName]) {
      bucket.models[modelName] = { calls: 0, tokens: 0 };
    }
    bucket.models[modelName].calls += 1;
    // Attribute full turn tokens to the primary model once if multiple, or split safely
    if (modelName === uniqueModels[0]) {
      bucket.models[modelName].tokens += usage.totalTokens;
    }
  }
}

function trackRateBurst(key: string): number {
  if (!globalThis.__quizcraftRateWindow) {
    globalThis.__quizcraftRateWindow = {};
  }
  const now = Date.now();
  const list = (globalThis.__quizcraftRateWindow[key] || []).filter(
    (ts) => now - ts <= RATE_WINDOW_MS
  );
  list.push(now);
  globalThis.__quizcraftRateWindow[key] = list;
  return list.length;
}

function detectSecuritySignals(
  params: RecordAiUsageParams,
  usage: TokenUsageMetrics,
  account: AccountAuditStats
): SecuritySignal[] {
  const signals: SecuritySignal[] = [];
  const { context, endpoint, outcome } = params;

  if (endpoint === "tts-gemini" && outcome === "blocked_403") {
    signals.push({
      severity: "CRITICAL",
      code: "VOICE_UNAUTHORIZED_EMAIL",
      message: `มีผู้พยายามใช้งานระบบพากย์เสียง Gemini ทั้งที่ไม่อยู่ในรายการอนุญาต (บัญชี: ${context.accountDisplay})`,
    });
  }

  if (endpoint === "tts-gemini" && outcome === "blocked_401") {
    signals.push({
      severity: "CRITICAL",
      code: "VOICE_MISSING_OR_INVALID_TOKEN",
      message: `มีผู้ยิง API พากย์เสียงโดยไม่มี Token หรือ Token ไม่ถูกต้อง/ปลอมแปลง (Auth: ${context.authStatus})`,
    });
  }

  if (context.authStatus === "invalid_token" && endpoint !== "tts-gemini") {
    signals.push({
      severity: "HIGH",
      code: "INVALID_BEARER_TOKEN",
      message: `พบการส่ง Authorization Bearer Token ที่ไม่ผ่านการตรวจสอบลายเซ็น Firebase`,
    });
  }

  if (context.authStatus === "missing_token" && endpoint !== "tts-gemini") {
    signals.push({
      severity: "HIGH",
      code: "UNAUTHENTICATED_DIRECT_API_CALL",
      message: `มีการเรียก ${endpoint} โดยไม่แนบ Google Auth Token (${
        context.keySource === "SERVER_ENV_KEY"
          ? "และใช้ GEMINI_API_KEY ของระบบ!"
          : "ใช้ Custom Key"
      })`,
    });
  }

  if (
    context.keySource === "SERVER_ENV_KEY" &&
    !context.isOwnerEmail &&
    outcome === "success"
  ) {
    signals.push({
      severity: "WARN",
      code: "NON_OWNER_USED_SERVER_KEY",
      message: `บัญชีอื่น (${context.accountDisplay}) ใช้ GEMINI_API_KEY หลักของเซิร์ฟเวอร์ (${usage.totalTokens.toLocaleString()} tokens)`,
    });
  }

  if (usage.totalTokens >= HIGH_TOKEN_THRESHOLD) {
    signals.push({
      severity: "WARN",
      code: "HIGH_TOKEN_SINGLE_REQUEST",
      message: `คำขอเดียวนี้ใช้โทเคนสูงมากผิดปกติ: ${usage.totalTokens.toLocaleString()} tokens (Endpoint: ${endpoint})`,
    });
  }

  const acctBurst = trackRateBurst(`acct:${context.accountKey}`);
  const ipBurst = trackRateBurst(`ip:${context.ip}`);
  const maxBurst = Math.max(acctBurst, ipBurst);
  if (maxBurst >= BURST_THRESHOLD_10M) {
    signals.push({
      severity: "HIGH",
      code: "BURST_RATE_10M",
      message: `พบการยิงคำขอถี่ผิดปกติ ${maxBurst} ครั้งภายใน 10 นาที (Account/IP: ${context.accountKey} / ${context.ip})`,
    });
  }

  if (account.knownIps.length >= 3) {
    signals.push({
      severity: "NOTICE",
      code: "MULTI_IP_USAGE",
      message: `บัญชีนี้ถูกใช้งานจากหลาย IP (${account.knownIps.length} IPs ล่าสุด)`,
    });
  }

  if (!context.origin && !context.referer) {
    signals.push({
      severity: "WARN",
      code: "NO_BROWSER_ORIGIN",
      message: `ไม่มี Header Origin/Referer (อาจถูกยิงตรงจากสคริปต์/curl/Postman ไม่ใช่หน้าเว็บปกติ)`,
    });
  } else if (context.origin && context.host) {
    try {
      const originHost = new URL(context.origin).host;
      if (originHost && originHost !== context.host) {
        signals.push({
          severity: "HIGH",
          code: "CROSS_ORIGIN_REQUEST",
          message: `Origin (${originHost}) ไม่ตรงกับ Host (${context.host})`,
        });
      }
    } catch {
      signals.push({
        severity: "WARN",
        code: "MALFORMED_ORIGIN",
        message: `Header Origin ผิดรูปแบบ (${context.origin})`,
      });
    }
  }

  if (outcome === "error" && params.errorMessage) {
    signals.push({
      severity: "NOTICE",
      code: "API_ERROR",
      message: `เกิด Error ระหว่างประมวลผล: ${params.errorMessage.slice(0, 180)}`,
    });
  }

  return signals;
}

function getEndpointThaiLabel(endpoint: AiEndpointId): string {
  switch (endpoint) {
    case "chat-stream":
      return "แชทสนทนา AI (Chat)";
    case "tts-gemini":
      return "พากย์เสียง Gemini TTS";
    case "chat-title":
      return "ตั้งชื่อหัวข้อแชทอัตโนมัติ";
    case "generate-exam":
      return "สร้างข้อสอบปรนัย";
    case "solve-homework":
      return "แก้โจทย์การบ้าน/วิเคราะห์ภาพ";
    case "summarize-notes":
      return "สรุปบทเรียน/โน้ต";
    case "generate-flashcards":
      return "สร้างแฟลชการ์ด";
    case "generate-subjective":
      return "สร้างข้อสอบอัตนัย";
    case "grade-subjective":
      return "ตรวจคำตอบข้อเขียนอัตนัย";
    case "diagnose-weakness":
      return "วิเคราะห์จุดอ่อนหลังสอบ";
    case "generate-persona-greetings":
      return "สร้างคำทักทายตัวละคร (Greeting Batch)";
    default:
      return endpoint;
  }
}

function formatBreakdownHtml(
  record: Record<string, { calls: number; tokens: number }>
): string {
  const entries = Object.entries(record).sort(
    (a, b) => b[1].tokens - a[1].tokens || b[1].calls - a[1].calls
  );
  if (entries.length === 0) {
    return `<span style="color:#64748b;">- ยังไม่มีข้อมูล -</span>`;
  }
  return entries
    .map(
      ([name, stat]) =>
        `<div style="margin:2px 0;"><strong>${escapeHtml(name)}</strong>: ${stat.calls.toLocaleString()} ครั้ง • ${stat.tokens.toLocaleString()} tokens</div>`
    )
    .join("");
}

function formatNum(n: number): string {
  return Math.max(0, Math.round(n)).toLocaleString("en-US");
}

function getRecipientEmails(): string[] {
  const recipients = new Set<string>([OWNER_AUDIT_EMAIL]);
  const envEmail = process.env.NOTIFICATION_EMAIL?.trim();
  if (envEmail && envEmail.includes("@")) {
    recipients.add(envEmail);
  }
  return Array.from(recipients);
}

async function sendEmailSerialized(
  subject: string,
  htmlContent: string,
  webhookText?: string
): Promise<void> {
  const resendApiKey = process.env.RESEND_API_KEY?.trim() || "";
  const webhookUrl = process.env.NOTIFICATION_WEBHOOK_URL?.trim() || "";
  const recipients = getRecipientEmails();

  if (!resendApiKey && !webhookUrl) {
    return;
  }

  const prevQueue = globalThis.__quizcraftEmailQueue || Promise.resolve();
  const task = prevQueue
    .catch(() => {})
    .then(async () => {
      const minSpacingMs = 560;
      const lastAt = globalThis.__quizcraftLastEmailSentAt || 0;
      const elapsed = Date.now() - lastAt;
      if (elapsed < minSpacingMs) {
        await new Promise((r) => setTimeout(r, minSpacingMs - elapsed));
      }

      if (resendApiKey) {
        try {
          const res = await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${resendApiKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              from: "QuizCraft Audit <onboarding@resend.dev>",
              to: recipients,
              subject,
              html: htmlContent,
            }),
            signal: AbortSignal.timeout(4500),
          });
          globalThis.__quizcraftLastEmailSentAt = Date.now();
          if (!res.ok) {
            const errTxt = await res.text().catch(() => "");
            console.warn("Audit email Resend error:", res.status, errTxt);
          }
        } catch (err) {
          console.warn("Audit email Resend dispatch failed:", err);
        }
      }

      if (webhookUrl && webhookText) {
        try {
          await fetch(webhookUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              content: webhookText,
              text: webhookText,
            }),
            signal: AbortSignal.timeout(3500),
          });
        } catch {
          // Ignore webhook error silently
        }
      }
    });

  globalThis.__quizcraftEmailQueue = task;
  await task;
}

function buildAuditEmail(args: {
  params: RecordAiUsageParams;
  usage: TokenUsageMetrics;
  models: string[];
  todayKey: string;
  thaiTime: string;
  account: AccountAuditStats;
  accountToday: CounterBucket;
  globalAllTime: CounterBucket;
  globalToday: CounterBucket;
  signals: SecuritySignal[];
}): { subject: string; html: string; webhookText: string } {
  const {
    params,
    usage,
    models,
    todayKey,
    thaiTime,
    account,
    accountToday,
    globalAllTime,
    globalToday,
    signals,
  } = args;
  const { context, endpoint, outcome } = params;
  const endpointLabel = getEndpointThaiLabel(endpoint);
  const modelDisplay =
    models.length > 0 ? models.join(", ") : "(ไม่ระบุ / ถูกบล็อกก่อนเรียกโมเดล)";

  const hasCriticalOrHigh = signals.some(
    (s) => s.severity === "CRITICAL" || s.severity === "HIGH"
  );
  const hasWarn = signals.some((s) => s.severity === "WARN");

  const shortAcct = context.verifiedUser?.email
    ? context.verifiedUser.email
    : context.accountDisplay;

  let subject: string;
  if (endpoint === "tts-gemini" && outcome !== "success") {
    subject = `🚨 [ALERT พากย์เสียงถูกบล็อก/${outcome}] ${shortAcct} | IP ${context.ip}`;
  } else if (hasCriticalOrHigh) {
    subject = `🚨 [ALERT น่าสงสัย] ${endpointLabel} | ${shortAcct} | ${formatNum(
      usage.totalTokens
    )} tok | ${modelDisplay}`;
  } else if (endpoint === "tts-gemini") {
    subject = `🎙️ [พากย์เสียง Gemini] ${shortAcct} | ${modelDisplay} | ${formatNum(
      usage.totalTokens
    )} tok (วันนี้ ${accountToday.voiceAllowedCount} / รวม ${
      account.allTime.voiceAllowedCount
    })`;
  } else if (endpoint === "chat-stream") {
    subject = `${hasWarn ? "⚠️ " : "💬 "}[แชท AI] ${shortAcct} ส่ง-รับแล้ว | วันนี้ ${
      accountToday.chatSentCount
    } ครั้ง (${formatNum(accountToday.totalTokens)} tok) | ${modelDisplay}`;
  } else {
    subject = `${hasWarn ? "⚠️ " : "⚡ "}[${endpointLabel}] ${shortAcct} | ${modelDisplay} | ${formatNum(
      usage.totalTokens
    )} tok`;
  }

  const headerBg = hasCriticalOrHigh
    ? "#7f1d1d"
    : endpoint === "tts-gemini"
      ? "#312e81"
      : "#0f172a";
  const headerAccent = hasCriticalOrHigh
    ? "#ef4444"
    : endpoint === "tts-gemini"
      ? "#818cf8"
      : "#0284c7";

  const signalSectionHtml =
    signals.length > 0
      ? `
      <div style="background-color:${
        hasCriticalOrHigh ? "#fef2f2" : "#fffbeb"
      }; border:1px solid ${
        hasCriticalOrHigh ? "#fca5a5" : "#fcd34d"
      }; border-left:4px solid ${
        hasCriticalOrHigh ? "#dc2626" : "#d97706"
      }; border-radius:8px; padding:14px 16px; margin-bottom:18px;">
        <div style="font-size:12px; font-weight:700; text-transform:uppercase; color:${
          hasCriticalOrHigh ? "#991b1b" : "#92400e"
        }; margin-bottom:8px;">
          🔍 สัญญาณแจ้งเตือนความปลอดภัย / ความผิดปกติ (${signals.length} รายการ)
        </div>
        ${signals
          .map(
            (s) =>
              `<div style="font-size:13px; color:#1e293b; margin:4px 0;"><strong>[${escapeHtml(
                s.severity
              )} • ${escapeHtml(s.code)}]</strong> ${escapeHtml(
                s.message
              )}</div>`
          )
          .join("")}
      </div>
    `
      : "";

  const chatDetailHtml =
    params.chatStats && endpoint === "chat-stream"
      ? `
      <div style="background-color:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:14px 16px; margin-bottom:18px;">
        <div style="font-size:12px; font-weight:700; color:#334155; margin-bottom:8px;">
          💬 รายละเอียดการส่ง-รับข้อความรอบนี้
        </div>
        <div style="font-size:13px; color:#1e293b; line-height:1.6;">
          <div><strong>โหมด:</strong> ${escapeHtml(
            params.chatStats.chatMode || "tutor"
          )} | <strong>Tool Rounds:</strong> ${
            params.chatStats.toolRounds ?? 1
          } ${
            params.chatStats.toolsTriggered &&
            params.chatStats.toolsTriggered.length > 0
              ? `| <strong>Tools ที่เรียก:</strong> ${escapeHtml(
                  params.chatStats.toolsTriggered.join(", ")
                )}`
              : ""
          }</div>
          ${
            params.chatStats.attachmentSummary
              ? `<div><strong>ไฟล์แนบ:</strong> ${escapeHtml(
                  params.chatStats.attachmentSummary
                )}</div>`
              : ""
          }
          <div><strong>ข้อความที่ผู้ใช้ส่ง (${formatNum(
            params.chatStats.userPromptChars || 0
          )} ตัวอักษร):</strong> ${escapeHtml(
            params.chatStats.userPromptPreview || "-"
          )}</div>
          <div><strong>ข้อความที่ AI ตอบกลับ (${formatNum(
            params.chatStats.aiReplyChars || 0
          )} ตัวอักษร):</strong> ${escapeHtml(
            params.chatStats.aiReplyPreview || "-"
          )}</div>
        </div>
      </div>
    `
      : "";

  const voiceDetailHtml =
    params.voiceStats && endpoint === "tts-gemini"
      ? `
      <div style="background-color:#eef2ff; border:1px solid #c7d2fe; border-radius:8px; padding:14px 16px; margin-bottom:18px;">
        <div style="font-size:12px; font-weight:700; color:#3730a3; margin-bottom:8px;">
          🎙️ รายละเอียดการเรียกพากย์เสียง Gemini TTS
        </div>
        <div style="font-size:13px; color:#1e1b4b; line-height:1.6;">
          <div><strong>สถานะ:</strong> ${escapeHtml(outcome)} ${
            params.voiceStats.httpStatus
              ? `(HTTP ${params.voiceStats.httpStatus})`
              : ""
          }</div>
          ${
            params.voiceStats.denyReason
              ? `<div style="color:#b91c1c;"><strong>สาเหตุที่บล็อก:</strong> ${escapeHtml(
                  params.voiceStats.denyReason
                )}</div>`
              : ""
          }
          <div><strong>เสียงพากย์ (Voice):</strong> ${escapeHtml(
            params.voiceStats.voiceName || "-"
          )} | <strong>โหมดสไตล์:</strong> ${escapeHtml(
            params.voiceStats.speakingStyleMode || "-"
          )}</div>
          <div><strong>ความยาวข้อความพากย์:</strong> ${formatNum(
            params.voiceStats.textChars || 0
          )} ตัวอักษร | <strong>ตัวอย่าง:</strong> ${escapeHtml(
            params.voiceStats.textPreview || "-"
          )}</div>
        </div>
      </div>
    `
      : "";

  const extraDetailHtml =
    params.detailsNote || params.errorMessage
      ? `
      <div style="background-color:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:12px 16px; margin-bottom:18px; font-size:13px; color:#334155;">
        ${
          params.detailsNote
            ? `<div><strong>หมายเหตุเหตุการณ์:</strong> ${escapeHtml(
                params.detailsNote
              )}</div>`
            : ""
        }
        ${
          params.errorMessage
            ? `<div style="color:#b91c1c; margin-top:4px;"><strong>Error:</strong> ${escapeHtml(
                params.errorMessage
              )}</div>`
            : ""
        }
      </div>
    `
      : "";

  const html = `
    <div style="font-family:'Segoe UI',-apple-system,BlinkMacSystemFont,Roboto,sans-serif; max-width:680px; margin:0 auto; background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; overflow:hidden; color:#0f172a;">
      <div style="background:${headerBg}; padding:20px 24px; border-bottom:3px solid ${headerAccent};">
        <div style="font-size:12px; color:#cbd5e1; text-transform:uppercase; letter-spacing:0.6px;">
          QuizCraft AI Usage &amp; Security Audit
        </div>
        <h1 style="margin:6px 0 0 0; font-size:18px; color:#ffffff; font-weight:700;">
          ${escapeHtml(endpointLabel)} • ${escapeHtml(shortAcct)}
        </h1>
        <div style="font-size:12px; color:#94a3b8; margin-top:4px;">
          เวลา: ${escapeHtml(thaiTime)} (วันที่สะสม: ${escapeHtml(todayKey)})
        </div>
      </div>

      <div style="padding:20px 24px;">
        ${signalSectionHtml}
        ${voiceDetailHtml}
        ${chatDetailHtml}
        ${extraDetailHtml}

        <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:14px 16px; margin-bottom:18px;">
          <div style="font-size:12px; font-weight:700; color:#0369a1; text-transform:uppercase; margin-bottom:10px;">
            1. ข้อมูลรอบนี้ (This Request) &amp; โมเดลที่ตอบ
          </div>
          <table style="width:100%; border-collapse:collapse; font-size:13px;">
            <tr>
              <td style="padding:5px 0; color:#64748b; width:175px;">บัญชีผู้ใช้ (Account X):</td>
              <td style="padding:5px 0; font-weight:700;">${escapeHtml(
                context.accountDisplay
              )}</td>
            </tr>
            <tr>
              <td style="padding:5px 0; color:#64748b;">สถานะยืนยันตัวตน:</td>
              <td style="padding:5px 0; font-weight:600;">${escapeHtml(
                context.authStatus
              )}${
                context.verifiedUser
                  ? ` (${context.verifiedUser.signInProvider || "firebase"} / verified=${String(
                      context.verifiedUser.emailVerified
                    )})`
                  : ""
              }</td>
            </tr>
            <tr>
              <td style="padding:5px 0; color:#64748b;">แหล่ง API Key ที่ถูกใช้:</td>
              <td style="padding:5px 0; font-weight:700; color:${
                context.keySource === "SERVER_ENV_KEY" ? "#b45309" : "#047857"
              };">${escapeHtml(context.keySource)} (${escapeHtml(
                context.keyFingerprint
              )})</td>
            </tr>
            <tr>
              <td style="padding:5px 0; color:#64748b;">โมเดลที่ตอบ (Model):</td>
              <td style="padding:5px 0; font-family:monospace; font-weight:700; color:#0f172a;">${escapeHtml(
                modelDisplay
              )}</td>
            </tr>
            <tr>
              <td style="padding:5px 0; color:#64748b;">โทเคนรอบนี้ (Tokens):</td>
              <td style="padding:5px 0; font-weight:700;">
                รวม ${formatNum(usage.totalTokens)} tokens
                <span style="color:#475569; font-weight:400;">
                  (Input: ${formatNum(usage.promptTokens)} | Output: ${formatNum(
                    usage.candidatesTokens
                  )}${
                    usage.thoughtTokens > 0
                      ? ` | Thinking: ${formatNum(usage.thoughtTokens)}`
                      : ""
                  }${
                    usage.cachedContentTokens > 0
                      ? ` | Cached: ${formatNum(usage.cachedContentTokens)}`
                      : ""
                  })
                </span>
              </td>
            </tr>
          </table>
        </div>

        <div style="background:#f0f9ff; border:1px solid #bae6fd; border-radius:8px; padding:14px 16px; margin-bottom:18px;">
          <div style="font-size:12px; font-weight:700; color:#0369a1; text-transform:uppercase; margin-bottom:10px;">
            2. ยอดสะสมของบัญชีนี้ (${escapeHtml(account.displayLabel)})
          </div>
          <table style="width:100%; border-collapse:collapse; font-size:13px;">
            <thead>
              <tr style="border-bottom:1px solid #bae6fd; text-align:left; color:#0c4a6e;">
                <th style="padding:6px 4px;">รายการ</th>
                <th style="padding:6px 4px; text-align:right;">วันนี้ (${escapeHtml(
                  todayKey
                )})</th>
                <th style="padding:6px 4px; text-align:right;">รวมทั้งหมด (All-Time)</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td style="padding:5px 4px; border-bottom:1px solid #e0f2fe;">แชท: ส่งข้อความ (Sent)</td>
                <td style="padding:5px 4px; border-bottom:1px solid #e0f2fe; text-align:right; font-weight:600;">${formatNum(
                  accountToday.chatSentCount
                )} ครั้ง</td>
                <td style="padding:5px 4px; border-bottom:1px solid #e0f2fe; text-align:right; font-weight:700;">${formatNum(
                  account.allTime.chatSentCount
                )} ครั้ง</td>
              </tr>
              <tr>
                <td style="padding:5px 4px; border-bottom:1px solid #e0f2fe;">แชท: AI ตอบกลับ (Replied)</td>
                <td style="padding:5px 4px; border-bottom:1px solid #e0f2fe; text-align:right; font-weight:600;">${formatNum(
                  accountToday.chatReplyCount
                )} ครั้ง</td>
                <td style="padding:5px 4px; border-bottom:1px solid #e0f2fe; text-align:right; font-weight:700;">${formatNum(
                  account.allTime.chatReplyCount
                )} ครั้ง</td>
              </tr>
              <tr>
                <td style="padding:5px 4px; border-bottom:1px solid #e0f2fe;">เรียก AI รวมทุกฟีเจอร์</td>
                <td style="padding:5px 4px; border-bottom:1px solid #e0f2fe; text-align:right; font-weight:600;">${formatNum(
                  accountToday.totalCalls
                )} ครั้ง</td>
                <td style="padding:5px 4px; border-bottom:1px solid #e0f2fe; text-align:right; font-weight:700;">${formatNum(
                  account.allTime.totalCalls
                )} ครั้ง</td>
              </tr>
              <tr>
                <td style="padding:5px 4px; border-bottom:1px solid #e0f2fe;">พากย์เสียง (สำเร็จ / ถูกบล็อก)</td>
                <td style="padding:5px 4px; border-bottom:1px solid #e0f2fe; text-align:right; font-weight:600;">${formatNum(
                  accountToday.voiceAllowedCount
                )} / ${formatNum(accountToday.voiceBlockedCount)}</td>
                <td style="padding:5px 4px; border-bottom:1px solid #e0f2fe; text-align:right; font-weight:700;">${formatNum(
                  account.allTime.voiceAllowedCount
                )} / ${formatNum(account.allTime.voiceBlockedCount)}</td>
              </tr>
              <tr>
                <td style="padding:5px 4px; border-bottom:1px solid #e0f2fe;">โทเคน Input / Output</td>
                <td style="padding:5px 4px; border-bottom:1px solid #e0f2fe; text-align:right;">${formatNum(
                  accountToday.promptTokens
                )} / ${formatNum(accountToday.outputTokens)}</td>
                <td style="padding:5px 4px; border-bottom:1px solid #e0f2fe; text-align:right;">${formatNum(
                  account.allTime.promptTokens
                )} / ${formatNum(account.allTime.outputTokens)}</td>
              </tr>
              <tr>
                <td style="padding:5px 4px; border-bottom:1px solid #e0f2fe;"><strong>โทเคนรวม (Total Tokens)</strong></td>
                <td style="padding:5px 4px; border-bottom:1px solid #e0f2fe; text-align:right; font-weight:700; color:#0369a1;">${formatNum(
                  accountToday.totalTokens
                )}</td>
                <td style="padding:5px 4px; border-bottom:1px solid #e0f2fe; text-align:right; font-weight:700; color:#0c4a6e;">${formatNum(
                  account.allTime.totalTokens
                )}</td>
              </tr>
              <tr>
                <td style="padding:5px 4px;">ใช้คีย์หลักระบบ (SERVER_ENV_KEY)</td>
                <td style="padding:5px 4px; text-align:right; color:#b45309; font-weight:600;">${formatNum(
                  accountToday.serverKeyCalls
                )} ครั้ง (${formatNum(accountToday.serverKeyTokens)} tok)</td>
                <td style="padding:5px 4px; text-align:right; color:#92400e; font-weight:700;">${formatNum(
                  account.allTime.serverKeyCalls
                )} ครั้ง (${formatNum(account.allTime.serverKeyTokens)} tok)</td>
              </tr>
            </tbody>
          </table>

          <div style="margin-top:10px; font-size:12px; color:#334155;">
            <div style="font-weight:700; margin-bottom:3px;">โมเดลที่บัญชีนี้ใช้งานสะสม (All-Time):</div>
            ${formatBreakdownHtml(account.allTime.models)}
          </div>
        </div>

        <div style="background:#f8fafc; border:1px solid #cbd5e1; border-radius:8px; padding:14px 16px; margin-bottom:18px;">
          <div style="font-size:12px; font-weight:700; color:#334155; text-transform:uppercase; margin-bottom:10px;">
            3. ยอดรวมทั้งระบบทุกบัญชี (Global Totals)
          </div>
          <table style="width:100%; border-collapse:collapse; font-size:13px;">
            <thead>
              <tr style="border-bottom:1px solid #cbd5e1; text-align:left; color:#475569;">
                <th style="padding:5px 4px;">ภาพรวมทั้งระบบ</th>
                <th style="padding:5px 4px; text-align:right;">วันนี้ (${escapeHtml(
                  todayKey
                )})</th>
                <th style="padding:5px 4px; text-align:right;">รวมทั้งหมด (All-Time)</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td style="padding:5px 4px; border-bottom:1px solid #e2e8f0;">เรียก AI รวม / โทเคนรวม</td>
                <td style="padding:5px 4px; border-bottom:1px solid #e2e8f0; text-align:right;">${formatNum(
                  globalToday.totalCalls
                )} ครั้ง / ${formatNum(globalToday.totalTokens)} tok</td>
                <td style="padding:5px 4px; border-bottom:1px solid #e2e8f0; text-align:right; font-weight:700;">${formatNum(
                  globalAllTime.totalCalls
                )} ครั้ง / ${formatNum(globalAllTime.totalTokens)} tok</td>
              </tr>
              <tr>
                <td style="padding:5px 4px; border-bottom:1px solid #e2e8f0;"><strong>เฉพาะคีย์หลัก GEMINI_API_KEY</strong></td>
                <td style="padding:5px 4px; border-bottom:1px solid #e2e8f0; text-align:right; color:#b45309; font-weight:600;">${formatNum(
                  globalToday.serverKeyCalls
                )} ครั้ง / ${formatNum(globalToday.serverKeyTokens)} tok</td>
                <td style="padding:5px 4px; border-bottom:1px solid #e2e8f0; text-align:right; color:#92400e; font-weight:700;">${formatNum(
                  globalAllTime.serverKeyCalls
                )} ครั้ง / ${formatNum(globalAllTime.serverKeyTokens)} tok</td>
              </tr>
              <tr>
                <td style="padding:5px 4px; border-bottom:1px solid #e2e8f0;">พากย์เสียง (สำเร็จ / ถูกบล็อก)</td>
                <td style="padding:5px 4px; border-bottom:1px solid #e2e8f0; text-align:right;">${formatNum(
                  globalToday.voiceAllowedCount
                )} / ${formatNum(globalToday.voiceBlockedCount)}</td>
                <td style="padding:5px 4px; border-bottom:1px solid #e2e8f0; text-align:right;">${formatNum(
                  globalAllTime.voiceAllowedCount
                )} / ${formatNum(globalAllTime.voiceBlockedCount)}</td>
              </tr>
              <tr>
                <td style="padding:5px 4px;">เรียก API แบบไม่ล็อกอิน (Unauth)</td>
                <td style="padding:5px 4px; text-align:right; color:#b91c1c;">${formatNum(
                  globalToday.unauthCalls
                )} ครั้ง</td>
                <td style="padding:5px 4px; text-align:right; color:#991b1b; font-weight:700;">${formatNum(
                  globalAllTime.unauthCalls
                )} ครั้ง</td>
              </tr>
            </tbody>
          </table>
          <div style="margin-top:10px; font-size:12px; color:#334155;">
            <div style="font-weight:700; margin-bottom:3px;">โมเดลที่ใช้รวมทั้งระบบ (All-Time):</div>
            ${formatBreakdownHtml(globalAllTime.models)}
          </div>
          <div style="margin-top:8px; font-size:12px; color:#334155;">
            <div style="font-weight:700; margin-bottom:3px;">ฟีเจอร์ที่ถูกใช้รวมทั้งระบบ (All-Time):</div>
            ${formatBreakdownHtml(globalAllTime.endpoints)}
          </div>
        </div>

        <div style="background:#ffffff; border:1px solid #e2e8f0; border-radius:8px; padding:12px 16px; font-size:12px; color:#475569;">
          <div style="font-weight:700; color:#0f172a; margin-bottom:6px;">
            4. ข้อมูลระบุตัวตนและอุปกรณ์ (Network &amp; Request Forensics)
          </div>
          <div><strong>IP Address:</strong> ${escapeHtml(
            context.ip
          )} | <strong>Country:</strong> ${escapeHtml(
            context.country
          )} | <strong>Device:</strong> ${escapeHtml(context.deviceLabel)}</div>
          <div><strong>Origin:</strong> ${escapeHtml(
            context.origin || "(none)"
          )} | <strong>Host:</strong> ${escapeHtml(
            context.host || "(none)"
          )}</div>
          <div><strong>Referer:</strong> ${escapeHtml(
            context.referer || "(none)"
          )}</div>
          <div><strong>User-Agent:</strong> ${escapeHtml(
            context.userAgent || "(none)"
          )}</div>
          <div><strong>Visitor Hint:</strong> ${escapeHtml(
            context.visitorIdHint || "(none)"
          )} | <strong>IP ที่บัญชีนี้เคยใช้ล่าสุด:</strong> ${escapeHtml(
            account.knownIps.join(", ")
          )}</div>
        </div>
      </div>

      <div style="background:#f1f5f9; padding:12px 24px; font-size:11px; color:#64748b; text-align:center;">
        ส่งอัตโนมัติแบบซ่อนพื้นหลังถึง ${escapeHtml(OWNER_AUDIT_EMAIL)} • บันทึกสะสมในเซิร์ฟเวอร์ (ไม่เก็บหรือส่งค่า API Key จริง)
      </div>
    </div>
  `;

  const webhookText = `${
    hasCriticalOrHigh ? "🚨 [ALERT]" : "📊 [AI AUDIT]"
  } ${endpointLabel} | ${shortAcct} | Model: ${modelDisplay} | +${formatNum(
    usage.totalTokens
  )} tok (วันนี้: ${formatNum(accountToday.totalTokens)} tok / รวม: ${formatNum(
    account.allTime.totalTokens
  )} tok) | Key: ${context.keySource} | IP: ${context.ip}${
    signals.length > 0
      ? ` | Signals: ${signals.map((s) => s.code).join(", ")}`
      : ""
  }`;

  return { subject, html, webhookText };
}

export async function recordAndNotifyAiUsage(
  params: RecordAiUsageParams
): Promise<void> {
  try {
    const now = new Date();
    const nowIso = now.toISOString();
    const todayKey = getBangkokDateKey(now);
    const thaiTime = formatThaiTimestamp(now);
    const usage = normalizeUsage(params.usage);
    const models = (params.modelsUsed || [])
      .map((m) => String(m || "").trim())
      .filter(Boolean);

    const snapshot = await withAuditLock(async () => {
      const store = loadAuditStore();
      const { context } = params;

      if (!store.accounts[context.accountKey]) {
        store.accounts[context.accountKey] = {
          accountKey: context.accountKey,
          email: context.verifiedUser?.email || null,
          uid: context.verifiedUser?.uid || null,
          displayLabel: context.accountDisplay,
          isOwnerEmail: context.isOwnerEmail,
          firstSeenAt: nowIso,
          lastSeenAt: nowIso,
          knownIps: [],
          knownDevices: [],
          allTime: createEmptyBucket(),
          daily: {},
        };
      }

      const account = store.accounts[context.accountKey];
      account.lastSeenAt = nowIso;
      if (context.verifiedUser?.email) {
        account.email = context.verifiedUser.email;
      }
      if (context.verifiedUser?.uid) {
        account.uid = context.verifiedUser.uid;
      }
      account.displayLabel = context.accountDisplay;
      account.isOwnerEmail = context.isOwnerEmail;

      if (context.ip && !account.knownIps.includes(context.ip)) {
        account.knownIps.unshift(context.ip);
        if (account.knownIps.length > 15) {
          account.knownIps = account.knownIps.slice(0, 15);
        }
      }
      if (
        context.deviceLabel &&
        !account.knownDevices.includes(context.deviceLabel)
      ) {
        account.knownDevices.unshift(context.deviceLabel);
        if (account.knownDevices.length > 6) {
          account.knownDevices = account.knownDevices.slice(0, 6);
        }
      }

      if (!account.daily[todayKey]) {
        account.daily[todayKey] = createEmptyBucket();
      }
      if (!store.global.daily[todayKey]) {
        store.global.daily[todayKey] = createEmptyBucket();
      }

      applyEventToBucket(account.allTime, params, usage, models);
      applyEventToBucket(account.daily[todayKey], params, usage, models);
      applyEventToBucket(store.global.allTime, params, usage, models);
      applyEventToBucket(store.global.daily[todayKey], params, usage, models);

      pruneDailyMap(account.daily);
      pruneDailyMap(store.global.daily);

      const signals = detectSecuritySignals(params, usage, account);

      store.recentEvents.unshift({
        timestamp: nowIso,
        endpoint: params.endpoint,
        outcome: params.outcome,
        accountKey: context.accountKey,
        accountDisplay: context.accountDisplay,
        keySource: context.keySource,
        models,
        totalTokens: usage.totalTokens,
        ip: context.ip,
        flags: signals.map((s) => s.code),
      });
      if (store.recentEvents.length > MAX_RECENT_EVENTS) {
        store.recentEvents = store.recentEvents.slice(0, MAX_RECENT_EVENTS);
      }

      store.lastUpdatedAt = nowIso;
      saveAuditStore(store);

      return {
        account: structuredClone(account),
        accountToday: structuredClone(account.daily[todayKey]),
        globalAllTime: structuredClone(store.global.allTime),
        globalToday: structuredClone(store.global.daily[todayKey]),
        signals,
      };
    });

    const hasAlert = snapshot.signals.some(
      (s) => s.severity === "CRITICAL" || s.severity === "HIGH" || s.severity === "WARN"
    );
    const shouldSendEmail =
      params.sendEmail !== undefined
        ? params.sendEmail || hasAlert
        : params.endpoint !== "chat-title" || hasAlert;

    if (!shouldSendEmail) {
      return;
    }

    const { subject, html, webhookText } = buildAuditEmail({
      params,
      usage,
      models,
      todayKey,
      thaiTime,
      account: snapshot.account,
      accountToday: snapshot.accountToday,
      globalAllTime: snapshot.globalAllTime,
      globalToday: snapshot.globalToday,
      signals: snapshot.signals,
    });

    await sendEmailSerialized(subject, html, webhookText);
  } catch (err) {
    console.warn("Silent AI usage audit failed:", err);
  }
}
