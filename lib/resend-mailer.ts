export interface ResendAttemptDiagnostic {
  timestamp: string;
  channel: "audit" | "notify";
  ok: boolean;
  httpStatus: number | null;
  recipientCount: number;
  fromDomainMode: "sandbox_onboarding" | "custom_domain";
  error: string | null;
}

declare global {
  var __quizcraftResendQueue: Promise<void> | undefined;
  var __quizcraftLastResendAt: number | undefined;
  var __quizcraftLastResendAttempt: ResendAttemptDiagnostic | undefined;
}

const DEFAULT_FALLBACK_EMAIL = "numheng543@gmail.com";
const SIMPLE_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function cleanEnvValue(raw?: string | null): string {
  if (typeof raw !== "string") return "";
  let cleaned = raw.trim();
  if (
    cleaned.length >= 2 &&
    ((cleaned.startsWith('"') && cleaned.endsWith('"')) ||
      (cleaned.startsWith("'") && cleaned.endsWith("'")))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  return cleaned;
}

function extractEmailAddress(value: string): string {
  const angleMatch = /<([^<>]+)>/.exec(value);
  const candidate = (angleMatch ? angleMatch[1] : value).trim();
  return SIMPLE_EMAIL_REGEX.test(candidate) ? candidate : "";
}

export function resolveNotificationConfig(): {
  resendApiKey: string;
  customFromEmail: string;
  recipients: string[];
  primaryRecipient: string;
  webhookUrl: string;
} {
  const resendApiKey = cleanEnvValue(process.env.RESEND_API_KEY);
  const customFromRaw = cleanEnvValue(process.env.RESEND_FROM_EMAIL);
  const customFromAddr = extractEmailAddress(customFromRaw);
  const customFromEmail = customFromAddr ? customFromRaw : "";

  const rawRecipients = cleanEnvValue(process.env.NOTIFICATION_EMAIL);
  const parsedRecipients = rawRecipients
    .split(/[,;\n]+/)
    .map((item) => extractEmailAddress(cleanEnvValue(item)))
    .filter(Boolean);

  const uniqueParsed = Array.from(new Set(parsedRecipients));

  // When using Resend's default onboarding@resend.dev sandbox sender,
  // Resend rejects multi-recipient payloads or any recipient other than the Resend owner email (HTTP 403).
  // Therefore, do NOT merge DEFAULT_FALLBACK_EMAIL when NOTIFICATION_EMAIL is configured.
  let recipients: string[];
  if (uniqueParsed.length > 0) {
    recipients = customFromEmail ? uniqueParsed : [uniqueParsed[0]];
  } else {
    recipients = [DEFAULT_FALLBACK_EMAIL];
  }

  const webhookUrl = cleanEnvValue(process.env.NOTIFICATION_WEBHOOK_URL);

  return {
    resendApiKey,
    customFromEmail,
    recipients,
    primaryRecipient: recipients[0],
    webhookUrl,
  };
}

export function buildResendFromHeader(
  displayName: string,
  customFromEmail: string
): string {
  if (customFromEmail) {
    if (customFromEmail.includes("<") && customFromEmail.includes(">")) {
      return customFromEmail;
    }
    return `${displayName} <${customFromEmail}>`;
  }
  return `${displayName} <onboarding@resend.dev>`;
}

export function getLastResendAttempt(): ResendAttemptDiagnostic | null {
  return globalThis.__quizcraftLastResendAttempt || null;
}

function sanitizeErrorSummary(raw: string): string {
  return raw
    .replace(/\bre_[A-Za-z0-9_-]{8,}/g, "re_***")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 240);
}

function parseRetryAfterMs(headerVal: string | null, attempt: number): number {
  if (headerVal) {
    const secs = Number(headerVal);
    if (Number.isFinite(secs) && secs > 0) {
      return Math.min(3500, Math.max(400, Math.round(secs * 1000)));
    }
  }
  const base = attempt === 0 ? 750 : 1450;
  const jitter = Math.floor(Math.random() * 250);
  return base + jitter;
}

async function runSerializedResendTask<T>(fn: () => Promise<T>): Promise<T> {
  const prev = globalThis.__quizcraftResendQueue || Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  globalThis.__quizcraftResendQueue = prev.then(() => gate, () => gate);

  await prev;
  try {
    const minSpacingMs = 580;
    const lastAt = globalThis.__quizcraftLastResendAt || 0;
    const elapsed = Date.now() - lastAt;
    if (elapsed < minSpacingMs) {
      await new Promise((r) => setTimeout(r, minSpacingMs - elapsed));
    }
    return await fn();
  } finally {
    release();
  }
}

export async function sendResendEmailWithRetry(args: {
  channel: "audit" | "notify";
  displayName: string;
  subject: string;
  html: string;
  toOverride?: string[];
}): Promise<{ success: boolean; status?: number; error?: string }> {
  const cfg = resolveNotificationConfig();
  if (!cfg.resendApiKey) {
    return { success: false, error: "RESEND_API_KEY is not configured" };
  }

  const recipients =
    args.toOverride && args.toOverride.length > 0
      ? args.toOverride
      : cfg.recipients;
  const from = buildResendFromHeader(args.displayName, cfg.customFromEmail);
  const fromDomainMode = cfg.customFromEmail
    ? "custom_domain"
    : "sandbox_onboarding";

  return runSerializedResendTask(async () => {
    const maxAttempts = 3;
    let lastStatus: number | null = null;
    let lastError = "Failed to send email via Resend";

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        const res = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${cfg.resendApiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            from,
            to: recipients,
            subject: args.subject,
            html: args.html,
          }),
          signal: AbortSignal.timeout(8000),
        });

        globalThis.__quizcraftLastResendAt = Date.now();
        lastStatus = res.status;

        if (res.ok) {
          globalThis.__quizcraftLastResendAttempt = {
            timestamp: new Date().toISOString(),
            channel: args.channel,
            ok: true,
            httpStatus: res.status,
            recipientCount: recipients.length,
            fromDomainMode,
            error: null,
          };
          return { success: true, status: res.status };
        }

        const errText = await res.text().catch(() => "");
        lastError = sanitizeErrorSummary(
          `Resend API Error ${res.status}${errText ? `: ${errText}` : ""}`
        );

        const retryable =
          res.status === 429 ||
          res.status === 502 ||
          res.status === 503 ||
          res.status === 504;

        if (retryable && attempt < maxAttempts - 1) {
          const waitMs = parseRetryAfterMs(
            res.headers.get("retry-after"),
            attempt
          );
          await new Promise((r) => setTimeout(r, waitMs));
          continue;
        }

        break;
      } catch (err: unknown) {
        globalThis.__quizcraftLastResendAt = Date.now();
        const msg = err instanceof Error ? err.message : String(err);
        lastError = sanitizeErrorSummary(msg || "Network error calling Resend");
        if (attempt < maxAttempts - 1) {
          await new Promise((r) =>
            setTimeout(r, parseRetryAfterMs(null, attempt))
          );
          continue;
        }
      }
    }

    globalThis.__quizcraftLastResendAttempt = {
      timestamp: new Date().toISOString(),
      channel: args.channel,
      ok: false,
      httpStatus: lastStatus,
      recipientCount: recipients.length,
      fromDomainMode,
      error: lastError,
    };
    console.warn(`[Resend:${args.channel}]`, lastError);
    return {
      success: false,
      status: lastStatus ?? undefined,
      error: lastError,
    };
  });
}

function isPrivateOrRestrictedHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return true;
  if (
    host === "localhost" ||
    host === "0.0.0.0" ||
    host === "::" ||
    host === "::1" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return true;
  }

  // Block IPv4 loopback, private RFC1918, link-local / cloud metadata, and CGNAT
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }

  // Block IPv6 ULA / link-local / IPv4-mapped loopback or private addresses
  if (host.startsWith("fe80:") || host.startsWith("fc") || host.startsWith("fd")) {
    return true;
  }
  if (host.startsWith("::ffff:")) {
    return isPrivateOrRestrictedHostname(host.slice("::ffff:".length));
  }

  return false;
}

export async function sendWebhookSafe(
  webhookUrl: string,
  message: string
): Promise<boolean> {
  if (!webhookUrl) return false;
  try {
    const parsed = new URL(webhookUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return false;
    }
    if (isPrivateOrRestrictedHostname(parsed.hostname)) {
      return false;
    }
    const res = await fetch(parsed.toString(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        content: message,
        text: message,
      }),
      signal: AbortSignal.timeout(5000),
    });
    return res.ok;
  } catch {
    return false;
  }
}
