import { markdownToCleanPlainText } from "@/lib/plain-text";

export type GeminiVoiceName = "Kore" | "Zephyr" | "Puck" | "Charon" | "Fenrir";

export type VoiceSpeakingStyleMode = "auto" | "neutral";

export interface GeminiVoiceOption {
  id: GeminiVoiceName;
  labelTh: string;
  labelEn: string;
  descTh: string;
  descEn: string;
}

export const GEMINI_VOICE_OPTIONS: GeminiVoiceOption[] = [
  {
    id: "Kore",
    labelTh: "Kore (นุ่มนวล ชัดเจน)",
    labelEn: "Kore (Warm & Clear)",
    descTh: "โทนเสียงสมดุล ฟังสบาย เหมาะสำหรับสอนและอธิบายทั่วไป",
    descEn: "Balanced, clear voice suited for tutoring and general replies.",
  },
  {
    id: "Zephyr",
    labelTh: "Zephyr (สดใส เป็นกันเอง)",
    labelEn: "Zephyr (Bright & Friendly)",
    descTh: "น้ำเสียงอ่อนโยน เบาสบาย และเข้าถึงง่าย",
    descEn: "Gentle, airy, and approachable conversational tone.",
  },
  {
    id: "Puck",
    labelTh: "Puck (กระฉับกระเฉง มีชีวิตชีวา)",
    labelEn: "Puck (Upbeat & Energetic)",
    descTh: "น้ำเสียงคล่องแคล่ว สนุกสนาน มีพลัง",
    descEn: "Lively, expressive, and energetic delivery.",
  },
  {
    id: "Charon",
    labelTh: "Charon (สุขุม น่าเชื่อถือ)",
    labelEn: "Charon (Calm & Steady)",
    descTh: "โทนเสียงเรียบขรึม มั่นคง เหมาะกับเนื้อหาวิชาการ",
    descEn: "Composed, authoritative, and steady academic tone.",
  },
  {
    id: "Fenrir",
    labelTh: "Fenrir (ทุ้มลึก ชัดถ้อยชัดคำ)",
    labelEn: "Fenrir (Deep & Bold)",
    descTh: "โทนเสียงต่ำ หนักแน่น และมีเอกลักษณ์",
    descEn: "Deep, grounded, and expressive vocal presence.",
  },
];

export const VALID_GEMINI_VOICES = new Set<GeminiVoiceName>(
  GEMINI_VOICE_OPTIONS.map((v) => v.id)
);

export interface VoiceDubbingSettings {
  autoPlayThai: boolean;
  geminiVoice: GeminiVoiceName;
  personaGeminiVoiceMap: Record<string, GeminiVoiceName>;
  speakingStyleMode: VoiceSpeakingStyleMode;
}

export const DEFAULT_VOICE_SETTINGS: VoiceDubbingSettings = {
  autoPlayThai: false,
  geminiVoice: "Kore",
  personaGeminiVoiceMap: {},
  speakingStyleMode: "auto",
};

const SETTINGS_STORAGE_KEY = "quizcraft_gemini_voice_settings_v1";

export function loadVoiceSettings(): VoiceDubbingSettings {
  if (typeof window === "undefined") return DEFAULT_VOICE_SETTINGS;
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_VOICE_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<VoiceDubbingSettings>;

    const geminiVoice: GeminiVoiceName =
      typeof parsed.geminiVoice === "string" &&
      VALID_GEMINI_VOICES.has(parsed.geminiVoice as GeminiVoiceName)
        ? (parsed.geminiVoice as GeminiVoiceName)
        : "Kore";

    const personaGeminiVoiceMap: Record<string, GeminiVoiceName> = {};
    if (
      parsed.personaGeminiVoiceMap &&
      typeof parsed.personaGeminiVoiceMap === "object"
    ) {
      for (const [k, v] of Object.entries(parsed.personaGeminiVoiceMap)) {
        if (
          typeof v === "string" &&
          VALID_GEMINI_VOICES.has(v as GeminiVoiceName)
        ) {
          personaGeminiVoiceMap[k] = v as GeminiVoiceName;
        }
      }
    }

    const speakingStyleMode: VoiceSpeakingStyleMode =
      parsed.speakingStyleMode === "neutral" ? "neutral" : "auto";

    return {
      autoPlayThai: Boolean(parsed.autoPlayThai),
      geminiVoice,
      personaGeminiVoiceMap,
      speakingStyleMode,
    };
  } catch {
    return DEFAULT_VOICE_SETTINGS;
  }
}

export function saveVoiceSettings(settings: VoiceDubbingSettings): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage errors
  }
}

export function resolveGeminiVoiceForPersona(
  settings: VoiceDubbingSettings,
  personaId?: string
): GeminiVoiceName {
  const key = personaId && personaId.trim() ? personaId.trim() : "default";
  const mapped = settings.personaGeminiVoiceMap[key];
  if (mapped && VALID_GEMINI_VOICES.has(mapped)) {
    return mapped;
  }
  return settings.geminiVoice;
}

const EMOJI_STRIP_REGEX =
  /(?:\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*)|[\u{1F1E6}-\u{1F1FF}]|[\u2600-\u27BF]\uFE0F?|\d\uFE0F?\u20E3|\uFE0F/gu;

export function prepareTextForGeminiSpeech(rawMarkdown: string): string {
  if (!rawMarkdown) return "";

  let cleaned = markdownToCleanPlainText(rawMarkdown);
  cleaned = cleaned
    .replace(EMOJI_STRIP_REGEX, "")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[•▪▫◦]/g, ", ")
    .replace(/\s*\n+\s*/g, ". ")
    .replace(/\s{2,}/g, " ")
    .trim();

  if (cleaned.length > 2400) {
    cleaned = cleaned.slice(0, 2400).trim();
  }
  return cleaned;
}
