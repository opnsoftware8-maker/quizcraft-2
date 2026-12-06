import { markdownToCleanPlainText } from "@/lib/plain-text";

export type F5ModelVersion = "v1" | "v2";
export type VoiceBackendProvider = "gemini" | "colab" | "huggingface";
export type ColabEngine = "f5-tts-th" | "fish-speech";
export const GEMINI_VOICE_OPTIONS = [
  // Female Voices (14)
  { id: "Kore", gender: "female", label: "Kore (หญิง · นุ่มนวล ชัดเจน)", desc: "โทนเสียงสุภาพ อ่อนโยน ฟังสบาย" },
  { id: "Zephyr", gender: "female", label: "Zephyr (หญิง · สดใส กระฉับกระเฉง)", desc: "โทนเสียงร่าเริง เป็นมิตร สดใส" },
  { id: "Leda", gender: "female", label: "Leda (หญิง · เสียงวัยรุ่น น่ารัก)", desc: "โทนเสียงอ่อนเยาว์ สดใส มีชีวิตชีวา" },
  { id: "Aoede", gender: "female", label: "Aoede (หญิง · โปร่งสบาย ฟังเพลิน)", desc: "โทนเสียงพริ้วสบายๆ เป็นธรรมชาติ" },
  { id: "Callirrhoe", gender: "female", label: "Callirrhoe (หญิง · ชิลล์ เป็นกันเอง)", desc: "โทนเสียงผ่อนคลาย คุยสบายไม่เกร็ง" },
  { id: "Autonoe", gender: "female", label: "Autonoe (หญิง · สดใส มีพลัง)", desc: "โทนเสียงแจ่มใส กระตือรือร้น" },
  { id: "Despina", gender: "female", label: "Despina (หญิง · ลื่นไหล นุ่มนวล)", desc: "โทนเสียงเนียนนุ่ม ฟังลื่นหู" },
  { id: "Erinome", gender: "female", label: "Erinome (หญิง · ใสกังวาน ชัดถ้อยชัดคำ)", desc: "โทนเสียงคมชัด เหมาะอ่านบทเรียน" },
  { id: "Laomedeia", gender: "female", label: "Laomedeia (หญิง · ร่าเริง สนุกสนาน)", desc: "โทนเสียงคึกคัก สดใสชวนคุย" },
  { id: "Achernar", gender: "female", label: "Achernar (หญิง · อ่อนโยน นุ่มเบา)", desc: "โทนเสียงเบาละมุน ใจดี อบอุ่น" },
  { id: "Gacrux", gender: "female", label: "Gacrux (หญิง · สุขุม เป็นผู้ใหญ่)", desc: "โทนเสียงนิ่ง มีวุฒิภาวะ น่าเชื่อถือ" },
  { id: "Pulcherrima", gender: "female", label: "Pulcherrima (หญิง · มั่นใจ เปิดเผย)", desc: "โทนเสียงพูดตรงไปตรงมา ชัดเจน" },
  { id: "Vindemiatrix", gender: "female", label: "Vindemiatrix (หญิง · สุภาพ อ่อนหวาน)", desc: "โทนเสียงอ่อนโยน ใจเย็น น่าฟัง" },
  { id: "Sulafat", gender: "female", label: "Sulafat (หญิง · อบอุ่น เป็นมิตร)", desc: "โทนเสียงอบอุ่น ปลอบโยน ชวนสบายใจ" },

  // Male Voices (16)
  { id: "Puck", gender: "male", label: "Puck (ชาย · ขี้เล่น ร่าเริง)", desc: "โทนเสียงสนุก เป็นกันเอง มีอารมณ์ขัน" },
  { id: "Charon", gender: "male", label: "Charon (ชาย · สุขุม อธิบายชัด)", desc: "โทนเสียงนิ่ง ชัดถ้อยชัดคำ น่าเชื่อถือ" },
  { id: "Fenrir", gender: "male", label: "Fenrir (ชาย · ทุ้ม มีพลัง เร้าใจ)", desc: "โทนเสียงเข้ม หนักแน่น ดุดันมีพลัง" },
  { id: "Orus", gender: "male", label: "Orus (ชาย · หนักแน่น จริงจัง)", desc: "โทนเสียงมั่นคง เด็ดขาด จริงจัง" },
  { id: "Enceladus", gender: "male", label: "Enceladus (ชาย · ทุ้มนุ่ม ลึกซึ้ง)", desc: "โทนเสียงนุ่มละมุน มีลมหายใจ ดูลึกลับอบอุ่น" },
  { id: "Iapetus", gender: "male", label: "Iapetus (ชาย · ใสชัดเจน ฟังง่าย)", desc: "โทนเสียงโปร่ง ชัดเจน ฟังสบายหู" },
  { id: "Umbriel", gender: "male", label: "Umbriel (ชาย · สบายๆ เป็นกันเอง)", desc: "โทนเสียงชิลล์ ผ่อนคลาย ไม่เป็นทางการ" },
  { id: "Algieba", gender: "male", label: "Algieba (ชาย · ทุ้มนุ่ม ลื่นไหล)", desc: "โทนเสียงหล่อ นุ่มลึก ชวนฟัง" },
  { id: "Algenib", gender: "male", label: "Algenib (ชาย · แหบเท่ มีเสน่ห์)", desc: "โทนเสียงสากเท่ ดูเก๋าและน่าเกรงขาม" },
  { id: "Rasalgethi", gender: "male", label: "Rasalgethi (ชาย · อธิบายเก่ง ชัดเจน)", desc: "โทนเสียงคล้ายผู้บรรยายความรู้ ฟังเพลิน" },
  { id: "Alnilam", gender: "male", label: "Alnilam (ชาย · เข้มแข็ง น่าเกรงขาม)", desc: "โทนเสียงหนักแน่น ภูมิฐาน มีอำนาจ" },
  { id: "Schedar", gender: "male", label: "Schedar (ชาย · เรียบนิ่ง สม่ำเสมอ)", desc: "โทนเสียงราบเรียบ ใจเย็น คุมอารมณ์นิ่ง" },
  { id: "Achird", gender: "male", label: "Achird (ชาย · เป็นมิตร ใจดี)", desc: "โทนเสียงรุ่นพี่ใจดี อบอุ่น เข้าถึงง่าย" },
  { id: "Zubenelgenubi", gender: "male", label: "Zubenelgenubi (ชาย · คุยเล่น ธรรมชาติ)", desc: "โทนเสียงเพื่อนคุยเล่น สบายๆ เป็นธรรมชาติ" },
  { id: "Sadachbia", gender: "male", label: "Sadachbia (ชาย · กระฉับกระเฉง)", desc: "โทนเสียงตื่นตัว สดชื่น มีชีวิตชีวา" },
  { id: "Sadaltager", gender: "male", label: "Sadaltager (ชาย · รอบรู้ อาจารย์)", desc: "โทนเสียงผู้รู้ สุขุม เหมือนอาจารย์ใจดี" },
] as const;

export type GeminiVoiceName = (typeof GEMINI_VOICE_OPTIONS)[number]["id"];

export const GEMINI_STYLE_PRESETS: ReadonlyArray<{
  label: string;
  style: string;
}> = [
  { label: "อัตโนมัติตามบุคลิก AI", style: "" },
  { label: "อ่อนโยน ใจดี", style: "พูดน้ำเสียงอ่อนโยน ใจดี อบอุ่น เป็นกันเอง" },
  { label: "สดใส ขี้เล่น", style: "พูดน้ำเสียงสดใส ร่าเริง ขี้เล่น มีชีวิตชีวา" },
  { label: "ครูอธิบายชัด", style: "พูดน้ำเสียงชัดเจน สุภาพ เหมือนครูใจดีอธิบายให้เข้าใจง่าย" },
  { label: "สุขุม น่าเชื่อถือ", style: "พูดน้ำเสียงสุขุม จริงจัง หนักแน่น น่าเชื่อถือ" },
  { label: "เท่ ลึกลับ", style: "พูดน้ำเสียงทุ้มนุ่ม เท่ สุขุม มีเสน่ห์ลึกลับ" },
  { label: "พากย์อนิเมะ", style: "พูดน้ำเสียงเหมือนตัวละครอนิเมะ แสดงอารมณ์ชัดเจนมีพลัง" },
  { label: "เล่านิทานอบอุ่น", style: "พูดน้ำเสียงนุ่มนวล ช้าลงเล็กน้อย เหมือนเล่านิทานอย่างอบอุ่น" },
];

export const DEFAULT_HF_SPACE_URL =
  "https://paomailbox-voiceclone-th-api.hf.space";

export interface SavedCharacterVoice {
  id: string;
  name: string;
  fileName: string;
  mimeType: string;
  audioBase64: string;
  durationSec: number;
  refText: string;
  createdAt: number;
}

export interface VoiceDubbingSettings {
  settingsVersion: number;
  provider: VoiceBackendProvider;
  colabEngine: ColabEngine;
  geminiVoice: GeminiVoiceName;
  geminiStyle: string;
  personaGeminiVoiceMap: Record<string, GeminiVoiceName>;
  hfSpaceUrl: string;
  colabUrl: string;
  autoPlayThai: boolean;
  modelVersion: F5ModelVersion;
  speed: number;
  step: number;
  cfg: number;
  activeVoiceId: string;
  personaVoiceMap: Record<string, string>;
}

export const DEFAULT_VOICE_SETTINGS: VoiceDubbingSettings = {
  settingsVersion: 2,
  provider: "gemini",
  colabEngine: "f5-tts-th",
  geminiVoice: "Kore",
  geminiStyle: "",
  personaGeminiVoiceMap: {},
  hfSpaceUrl: DEFAULT_HF_SPACE_URL,
  colabUrl: "",
  autoPlayThai: false,
  modelVersion: "v1",
  speed: 0.95,
  step: 16,
  cfg: 2.0,
  activeVoiceId: "",
  personaVoiceMap: {},
};

export const VALID_GEMINI_VOICES = new Set<string>(
  GEMINI_VOICE_OPTIONS.map((v) => v.id)
);

const SETTINGS_STORAGE_KEY = "quizcraft_voice_settings_v1";
const DB_NAME = "quizcraft_voice_db";
const DB_VERSION = 1;
const STORE_NAME = "voices";
const MAX_REF_SECONDS = 10;

export function loadVoiceSettings(): VoiceDubbingSettings {
  if (typeof window === "undefined") return DEFAULT_VOICE_SETTINGS;
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_VOICE_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<VoiceDubbingSettings>;
    const rawHf =
      typeof parsed.hfSpaceUrl === "string" ? parsed.hfSpaceUrl.trim() : "";

    let provider: VoiceBackendProvider = "gemini";
    if (parsed.settingsVersion === 2) {
      if (parsed.provider === "colab" || parsed.provider === "huggingface") {
        provider = parsed.provider;
      } else {
        provider = "gemini";
      }
    } else if (parsed.provider === "colab" && parsed.colabUrl?.trim()) {
      provider = "colab";
    } else {
      // Automatically migrate slow v1 huggingface default to fast Gemini AI voice
      provider = "gemini";
    }

    const geminiVoice: GeminiVoiceName =
      typeof parsed.geminiVoice === "string" &&
      VALID_GEMINI_VOICES.has(parsed.geminiVoice as GeminiVoiceName)
        ? (parsed.geminiVoice as GeminiVoiceName)
        : "Kore";

    const rawPersonaGeminiMap =
      parsed.personaGeminiVoiceMap &&
      typeof parsed.personaGeminiVoiceMap === "object"
        ? parsed.personaGeminiVoiceMap
        : {};
    const personaGeminiVoiceMap: Record<string, GeminiVoiceName> = {};
    for (const [k, v] of Object.entries(rawPersonaGeminiMap)) {
      if (typeof v === "string" && VALID_GEMINI_VOICES.has(v as GeminiVoiceName)) {
        personaGeminiVoiceMap[k] = v as GeminiVoiceName;
      }
    }

    const colabEngine: ColabEngine =
      parsed.colabEngine === "fish-speech" ? "fish-speech" : "f5-tts-th";

    return {
      settingsVersion: 2,
      provider,
      colabEngine,
      geminiVoice,
      geminiStyle:
        typeof parsed.geminiStyle === "string" ? parsed.geminiStyle.trim() : "",
      personaGeminiVoiceMap,
      hfSpaceUrl: rawHf || DEFAULT_HF_SPACE_URL,
      colabUrl: typeof parsed.colabUrl === "string" ? parsed.colabUrl.trim() : "",
      autoPlayThai: Boolean(parsed.autoPlayThai),
      modelVersion: parsed.modelVersion === "v2" ? "v2" : "v1",
      speed:
        typeof parsed.speed === "number" && Number.isFinite(parsed.speed)
          ? Math.max(0.6, Math.min(1.3, parsed.speed))
          : 0.95,
      step:
        typeof parsed.step === "number" && Number.isFinite(parsed.step)
          ? Math.max(12, Math.min(40, Math.round(parsed.step)))
          : 16,
      cfg:
        typeof parsed.cfg === "number" && Number.isFinite(parsed.cfg)
          ? Math.max(1.0, Math.min(4.0, parsed.cfg))
          : 2.0,
      activeVoiceId:
        typeof parsed.activeVoiceId === "string" ? parsed.activeVoiceId : "",
      personaVoiceMap:
        parsed.personaVoiceMap && typeof parsed.personaVoiceMap === "object"
          ? parsed.personaVoiceMap
          : {},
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

function openVoiceDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === "undefined" || !window.indexedDB) {
      reject(new Error("เบราว์เซอร์นี้ไม่รองรับการเก็บไฟล์เสียงในเครื่อง"));
      return;
    }
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(req.error || new Error("ไม่สามารถเปิดฐานข้อมูลเสียงได้"));
  });
}

export async function listSavedVoices(): Promise<SavedCharacterVoice[]> {
  if (typeof window === "undefined" || !window.indexedDB) return [];
  const db = await openVoiceDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const store = tx.objectStore(STORE_NAME);
    const req = store.getAll();
    req.onsuccess = () => {
      const items = Array.isArray(req.result)
        ? (req.result as SavedCharacterVoice[])
        : [];
      items.sort((a, b) => b.createdAt - a.createdAt);
      resolve(items);
    };
    req.onerror = () =>
      reject(req.error || new Error("โหลดไฟล์เสียงตัวละครไม่สำเร็จ"));
    tx.oncomplete = () => db.close();
  });
}

export async function upsertSavedVoice(
  voice: SavedCharacterVoice
): Promise<void> {
  const db = await openVoiceDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const req = store.put(voice);
    req.onsuccess = () => resolve();
    req.onerror = () =>
      reject(req.error || new Error("บันทึกไฟล์เสียงตัวละครไม่สำเร็จ"));
    tx.oncomplete = () => db.close();
  });
}

export async function removeSavedVoice(voiceId: string): Promise<void> {
  const db = await openVoiceDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const req = store.delete(voiceId);
    req.onsuccess = () => resolve();
    req.onerror = () =>
      reject(req.error || new Error("ลบไฟล์เสียงตัวละครไม่สำเร็จ"));
    tx.oncomplete = () => db.close();
  });
}

function encodeFloat32MonoWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const numSamples = samples.length;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, "RIFF");
  view.setUint32(4, 36 + numSamples * 2, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, "data");
  view.setUint32(40, numSamples * 2, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(
      offset,
      clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff,
      true
    );
    offset += 2;
  }

  return new Uint8Array(buffer);
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export async function convertAudioFileToWavBase64(file: File): Promise<{
  audioBase64: string;
  durationSec: number;
  wasTrimmed: boolean;
}> {
  if (!file.type.startsWith("audio/") && !/\.(wav|mp3|m4a|ogg|aac|webm|flac)$/i.test(file.name)) {
    throw new Error("กรุณาเลือกไฟล์เสียง (.wav, .mp3, .m4a, .ogg)");
  }
  if (file.size > 30 * 1024 * 1024) {
    throw new Error("ไฟล์เสียงมีขนาดใหญ่เกิน 30 MB");
  }

  const arrayBuffer = await file.arrayBuffer();
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) {
    throw new Error("เบราว์เซอร์นี้ไม่รองรับการแปลงไฟล์เสียง");
  }

  const ctx = new AudioCtx();
  try {
    const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
    const nativeSampleRate = Math.max(8000, Math.round(decoded.sampleRate || 44100));
    const totalDuration = decoded.duration;
    const maxFrames = Math.max(1, Math.floor(MAX_REF_SECONDS * nativeSampleRate));
    const sliceFrames = Math.min(decoded.length, maxFrames);
    const wasTrimmed = decoded.length > maxFrames || totalDuration > MAX_REF_SECONDS;
    const clippedDuration = sliceFrames / nativeSampleRate;

    // Strictly slice the first MAX_REF_SECONDS at original sample rate & speed (no time-compression or resampler distortion)
    const pcm = new Float32Array(sliceFrames);
    const channels = Math.max(1, decoded.numberOfChannels);
    for (let ch = 0; ch < channels; ch++) {
      const chData = decoded.getChannelData(ch);
      for (let i = 0; i < sliceFrames; i++) {
        pcm[i] += chData[i] / channels;
      }
    }

    // Only attenuate slightly if mixed sum exceeds 0.99 to prevent digital clipping
    let peak = 0;
    for (let i = 0; i < sliceFrames; i++) {
      const abs = Math.abs(pcm[i]);
      if (abs > peak) peak = abs;
    }
    if (peak > 0.99) {
      const scale = 0.98 / peak;
      for (let i = 0; i < sliceFrames; i++) {
        pcm[i] *= scale;
      }
    }

    const wavBytes = encodeFloat32MonoWav(pcm, nativeSampleRate);

    return {
      audioBase64: uint8ToBase64(wavBytes),
      durationSec: Number(clippedDuration.toFixed(1)),
      wasTrimmed,
    };
  } finally {
    await ctx.close().catch(() => {});
  }
}

export function resolveVoiceForPersona(
  voices: SavedCharacterVoice[],
  settings: VoiceDubbingSettings,
  personaId?: string
): SavedCharacterVoice | null {
  if (voices.length === 0) return null;
  const key = personaId && personaId.trim() ? personaId.trim() : "default";
  const mappedId = settings.personaVoiceMap[key];
  if (mappedId) {
    const foundMapped = voices.find((v) => v.id === mappedId);
    if (foundMapped) return foundMapped;
  }
  if (settings.activeVoiceId) {
    const foundActive = voices.find((v) => v.id === settings.activeVoiceId);
    if (foundActive) return foundActive;
  }
  return voices[0];
}

/**
 * Prepares AI reply text strictly for Thai-only F5-TTS-THAI dubbing:
 * strips markdown, URLs, code blocks, and non-Thai English clutter while
 * keeping Thai phrasing, numbers, and natural pauses intact.
 */
export function prepareThaiSpeechText(raw: string): string {
  if (!raw) return "";

  // Strip fenced code blocks completely so code isn't read aloud
  const withoutCode = raw.replace(/```[\s\S]*?```/g, " ");
  let plain = markdownToCleanPlainText(withoutCode);

  plain = plain
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/\[\[EMOTION:[^\]]*\]\]/gi, " ")
    .replace(/\|/g, " ")
    .replace(/×/g, " คูณ ")
    .replace(/÷/g, " หาร ")
    .replace(/=/g, " เท่ากับ ")
    .replace(/%/g, " เปอร์เซ็นต์ ")
    .replace(/[•▪▫◦★☆◆◇■□●○]/g, " ")
    .replace(/[~_*^`#<>{}[\]\\…]/g, " ")
    .replace(/\.{2,}/g, " ")
    // Remove purely English words/tokens since user requested Thai-only dubbing
    .replace(/\b[A-Za-z][A-Za-z0-9._-]*\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  // Require at least some Thai characters
  if (!/[\u0E00-\u0E7F]/.test(plain)) {
    return "";
  }

  return plain;
}

/**
 * Prepares AI reply text for multilingual/English models like Fish Speech 1.5:
 * keeps English and Thai wording intact while stripping markdown, URLs, and code blocks.
 */
export function prepareMultilingualSpeechText(raw: string): string {
  if (!raw) return "";

  const withoutCode = raw.replace(/```[\s\S]*?```/g, " ");
  let plain = markdownToCleanPlainText(withoutCode);

  plain = plain
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/\[\[EMOTION:[^\]]*\]\]/gi, " ")
    .replace(/\|/g, " ")
    .replace(/[~_*^`#<>{}[\]\\…]/g, " ")
    .replace(/\.{2,}/g, ". ")
    .replace(/\s+/g, " ")
    .trim();

  if (!/[A-Za-z\u0E00-\u0E7F]/.test(plain)) {
    return "";
  }

  return plain;
}

/**
 * Splits prepared Thai speech text into progressive chunks so the first
 * sentence begins playing rapidly while subsequent chunks prefetch.
 */
export function splitThaiSpeechChunks(
  cleanThai: string,
  firstMaxLen = 140,
  nextMaxLen = 240
): string[] {
  const normalized = cleanThai.replace(/\s+/g, " ").trim();
  if (!normalized) return [];

  const rawSegments = normalized
    .split(/(?<=[!?।\n])\s+|(?:\s{2,})/)
    .map((s) => s.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  for (const seg of rawSegments) {
    const limit = chunks.length === 0 ? firstMaxLen : nextMaxLen;
    if (seg.length <= limit) {
      chunks.push(seg);
      continue;
    }

    const words = seg.split(" ");
    let buf = "";
    for (const word of words) {
      const curLimit = chunks.length === 0 ? firstMaxLen : nextMaxLen;
      const candidate = buf ? `${buf} ${word}` : word;
      if (candidate.length <= curLimit) {
        buf = candidate;
      } else {
        if (buf) {
          chunks.push(buf);
          buf = "";
        }
        const newLimit = chunks.length === 0 ? firstMaxLen : nextMaxLen;
        if (word.length > newLimit) {
          for (let i = 0; i < word.length; i += newLimit) {
            chunks.push(word.slice(i, i + newLimit));
          }
        } else {
          buf = word;
        }
      }
    }
    if (buf) {
      chunks.push(buf);
    }
  }

  return chunks;
}

/**
 * Splits English / multilingual speech text cleanly on sentence punctuation (., !, ?).
 */
export function splitMultilingualSpeechChunks(
  cleanText: string,
  firstMaxLen = 200,
  nextMaxLen = 300
): string[] {
  const normalized = cleanText.replace(/\s+/g, " ").trim();
  if (!normalized) return [];

  const rawSegments = normalized
    .split(/(?<=[.!?।\n])\s+|(?:\s{2,})/)
    .map((s) => s.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  for (const seg of rawSegments) {
    const limit = chunks.length === 0 ? firstMaxLen : nextMaxLen;
    if (seg.length <= limit) {
      chunks.push(seg);
      continue;
    }

    const words = seg.split(" ");
    let buf = "";
    for (const word of words) {
      const curLimit = chunks.length === 0 ? firstMaxLen : nextMaxLen;
      const candidate = buf ? `${buf} ${word}` : word;
      if (candidate.length <= curLimit) {
        buf = candidate;
      } else {
        if (buf) {
          chunks.push(buf);
          buf = "";
        }
        const newLimit = chunks.length === 0 ? firstMaxLen : nextMaxLen;
        if (word.length > newLimit) {
          for (let i = 0; i < word.length; i += newLimit) {
            chunks.push(word.slice(i, i + newLimit));
          }
        } else {
          buf = word;
        }
      }
    }
    if (buf) {
      chunks.push(buf);
    }
  }

  return chunks;
}
