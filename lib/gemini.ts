import { GoogleGenAI, GenerateContentResponse } from "@google/genai";
import type { TokenUsageMetrics } from "@/lib/server-usage-audit";
import { cleanEnvValue } from "@/lib/resend-mailer";

let defaultAiClient: GoogleGenAI | null = null;
let defaultTtsAiClient: GoogleGenAI | null = null;

export class MissingGeminiKeyError extends Error {
  readonly code = "MISSING_API_KEY";

  constructor(
    message = "ไม่พบ Gemini API Key กรุณาระบุในหน้าต่างตั้งค่า API Key ของแอป หรือตั้งค่า GEMINI_API_KEY ในระบบ (Settings > Secrets)"
  ) {
    super(message);
    this.name = "MissingGeminiKeyError";
  }
}

export function isMissingGeminiKeyError(error: unknown): boolean {
  return (
    error instanceof MissingGeminiKeyError ||
    (typeof error === "object" &&
      error !== null &&
      ((error as { code?: unknown }).code === "MISSING_API_KEY" ||
        (error as { name?: unknown }).name === "MissingGeminiKeyError"))
  );
}

export function hasGeminiApiKey(customApiKey?: string): boolean {
  return Boolean(
    cleanEnvValue(customApiKey) || cleanEnvValue(process.env.GEMINI_API_KEY)
  );
}

export function getAiClient(customApiKey?: string): GoogleGenAI {
  const custom = cleanEnvValue(customApiKey);
  const key = custom || cleanEnvValue(process.env.GEMINI_API_KEY);
  if (!key) {
    throw new MissingGeminiKeyError();
  }

  // If a custom key is provided, create a client for that specific request
  if (custom) {
    return new GoogleGenAI({
      apiKey: custom,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }

  // Otherwise reuse cached default system client
  if (!defaultAiClient) {
    defaultAiClient = new GoogleGenAI({
      apiKey: key,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return defaultAiClient;
}

export function getTtsAiClient(customApiKey?: string): GoogleGenAI {
  const custom = cleanEnvValue(customApiKey);
  const key = custom || cleanEnvValue(process.env.GEMINI_API_KEY);
  if (!key) {
    throw new MissingGeminiKeyError();
  }

  if (custom) {
    return new GoogleGenAI({
      apiKey: custom,
      apiVersion: "v1beta",
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
  }

  if (!defaultTtsAiClient) {
    defaultTtsAiClient = new GoogleGenAI({
      apiKey: key,
      apiVersion: "v1beta",
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
  }
  return defaultTtsAiClient;
}

export function getCustomOnlyTtsAiClient(customApiKey?: string): GoogleGenAI {
  const custom = cleanEnvValue(customApiKey);
  if (!custom) {
    throw new MissingGeminiKeyError(
      "การใช้งานระบบพากย์เสียงต้องใช้ Gemini API Key ส่วนตัวของคุณเองเท่านั้น กรุณาเพิ่มคีย์ในเมนู Gemini API Key"
    );
  }

  return new GoogleGenAI({
    apiKey: custom,
    apiVersion: "v1beta",
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

export const ai = {
  get models() {
    return getAiClient().models;
  },
};

// Primary cost-efficient production model: gemini-3.1-flash-lite with resilient fallback
export const TEXT_MODELS = [
  "gemini-3.1-flash-lite",
  "gemini-4-hydrogen",
];

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getErrorInfo(error: any): { msg: string; lower: string; code: unknown } {
  const msg = String(error?.message || error?.toString() || "");
  const code = error?.status || error?.code || error?.error?.code;
  return { msg, lower: msg.toLowerCase(), code };
}

export function isHighDemandError(error: any): boolean {
  const { lower, code } = getErrorInfo(error);
  return (
    code === 503 ||
    code === 429 ||
    lower.includes("503") ||
    lower.includes("429") ||
    lower.includes("unavailable") ||
    lower.includes("high demand") ||
    lower.includes("resource_exhausted") ||
    lower.includes("resource exhausted") ||
    lower.includes("too many requests") ||
    lower.includes("overloaded") ||
    lower.includes("quota")
  );
}

function isAuthOrKeyError(error: any): boolean {
  const { lower, code } = getErrorInfo(error);
  return (
    code === 401 ||
    code === 403 ||
    lower.includes("api_key_invalid") ||
    lower.includes("api key not valid") ||
    lower.includes("permission_denied") ||
    lower.includes("unauthenticated")
  );
}

export function extractUsageMetadata(
  response: GenerateContentResponse | null | undefined
): TokenUsageMetrics {
  const um = response?.usageMetadata;
  const promptTokens = Math.max(0, Number(um?.promptTokenCount) || 0);
  const candidatesTokens = Math.max(0, Number(um?.candidatesTokenCount) || 0);
  const thoughtTokens = Math.max(0, Number(um?.thoughtsTokenCount) || 0);
  const cachedContentTokens = Math.max(
    0,
    Number(um?.cachedContentTokenCount) || 0
  );
  const outputTokens = candidatesTokens + thoughtTokens;
  const totalTokens = Math.max(
    promptTokens + outputTokens,
    Number(um?.totalTokenCount) || 0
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

export async function generateContentWithMeta(options: {
  contents: any;
  config?: any;
  models?: string[];
  apiKey?: string;
}): Promise<{
  response: GenerateContentResponse;
  model: string;
  usage: TokenUsageMetrics;
}> {
  const models =
    options.models && options.models.length > 0 ? options.models : TEXT_MODELS;
  let lastError: any = null;
  let lastHighDemandError: any = null;
  const client = getAiClient(options.apiKey);

  const retryDelaysMs = [0, 900, 1800];

  for (let pass = 0; pass < retryDelaysMs.length; pass++) {
    if (pass > 0) {
      if (!lastHighDemandError) break;
      const jitter = Math.floor(Math.random() * 250);
      await sleep(retryDelaysMs[pass] + jitter);
    }

    const passModels =
      pass === 0
        ? models
        : Array.from(
            new Set(
              [
                models[0],
                "gemini-3.1-flash-lite",
                "gemini-4-hydrogen",
              ].filter((m): m is string => Boolean(m) && models.includes(m))
            )
          );

    for (let m = 0; m < passModels.length; m++) {
      const model = passModels[m];
      try {
        const response = await client.models.generateContent({
          model,
          contents: options.contents,
          config: options.config,
        });

        if (response && response.text) {
          return {
            response,
            model,
            usage: extractUsageMetadata(response),
          };
        }
      } catch (err: any) {
        lastError = err;

        if (isAuthOrKeyError(err)) {
          pass = retryDelaysMs.length;
          break;
        }

        if (isHighDemandError(err)) {
          lastHighDemandError = err;
        }
      }
    }
  }

  const finalError = lastHighDemandError || lastError;
  console.warn(
    "All Gemini models failed to generate content:",
    finalError?.message || finalError
  );

  if (finalError && isAuthOrKeyError(finalError)) {
    throw new Error(
      "Gemini API Key ไม่ถูกต้องหรือไม่มีสิทธิ์เข้าถึงโมเดล กรุณาตรวจสอบรหัส API Key ในหน้าต่างตั้งค่า"
    );
  }

  if (finalError && isHighDemandError(finalError)) {
    throw new Error(
      "โมเดล AI กำลังมีผู้ใช้งานหนาแน่นชั่วคราว (Model High Demand) กรุณากดปุ่มลองใหม่อีกครั้งในไม่กี่วินาที"
    );
  }

  const errMsg = String(finalError?.message || "");
  if (errMsg.includes("400")) {
    throw new Error(
      "Gemini API Key ไม่ถูกต้อง กรุณาตรวจสอบรหัส API Key ในหน้าต่างตั้งค่า"
    );
  }

  throw (
    finalError ||
    new Error("ไม่สามารถประมวลผลผ่านระบบ AI ได้ กรุณาลองใหม่อีกครั้ง")
  );
}

export async function generateContentWithFallback(options: {
  contents: any;
  config?: any;
  models?: string[];
  apiKey?: string;
}) {
  const { response } = await generateContentWithMeta(options);
  return response;
}

export async function generateChatStreamWithFallback(options: {
  contents: any;
  config?: any;
  models?: string[];
  apiKey?: string;
}) {
  const defaultStreamModels = TEXT_MODELS;
  const models =
    options.models && options.models.length > 0
      ? options.models
      : defaultStreamModels;
  let lastError: any = null;
  let lastHighDemandError: any = null;
  const client = getAiClient(options.apiKey);

  const retryDelaysMs = [0, 900, 1800];

  for (let pass = 0; pass < retryDelaysMs.length; pass++) {
    if (pass > 0) {
      if (!lastHighDemandError) break;
      const jitter = Math.floor(Math.random() * 250);
      await sleep(retryDelaysMs[pass] + jitter);
    }

    const passModels =
      pass === 0
        ? models
        : Array.from(
            new Set(
              [
                "gemini-3.1-flash-lite",
                "gemini-4-hydrogen",
                models[0],
              ].filter((m): m is string => Boolean(m) && models.includes(m))
            )
          );

    for (let m = 0; m < passModels.length; m++) {
      const model = passModels[m];
      try {
        const stream = await client.models.generateContentStream({
          model,
          contents: options.contents,
          config: options.config,
        });
        return { stream, model };
      } catch (err: any) {
        lastError = err;

        if (isAuthOrKeyError(err)) {
          pass = retryDelaysMs.length;
          break;
        }

        if (isHighDemandError(err)) {
          lastHighDemandError = err;
        }
      }
    }
  }

  const finalError = lastHighDemandError || lastError;
  console.warn(
    "All Gemini models failed to stream content:",
    finalError?.message || finalError
  );

  if (finalError && isAuthOrKeyError(finalError)) {
    throw new Error(
      "Gemini API Key ไม่ถูกต้องหรือไม่มีสิทธิ์เข้าถึงโมเดล กรุณาตรวจสอบรหัส API Key ในหน้าต่างตั้งค่า"
    );
  }

  if (finalError && isHighDemandError(finalError)) {
    throw new Error(
      "โมเดล AI กำลังมีผู้ใช้งานหนาแน่นชั่วคราว (Model High Demand) กรุณากดปุ่มลองใหม่อีกครั้งในไม่กี่วินาที"
    );
  }

  const errMsg = String(finalError?.message || "");
  if (errMsg.includes("400")) {
    throw new Error(
      "Gemini API Key ไม่ถูกต้อง กรุณาตรวจสอบรหัส API Key ในหน้าต่างตั้งค่า"
    );
  }

  throw (
    finalError ||
    new Error("ไม่สามารถเชื่อมต่อระบบสนทนา AI ได้ กรุณาลองใหม่อีกครั้ง")
  );
}
