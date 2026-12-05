import { markdownToCleanPlainText } from "@/lib/plain-text";

export type F5ModelVersion = "v1" | "v2";
export type VoiceBackendProvider = "huggingface" | "colab";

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
  provider: VoiceBackendProvider;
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
  provider: "huggingface",
  hfSpaceUrl: DEFAULT_HF_SPACE_URL,
  colabUrl: "",
  autoPlayThai: false,
  modelVersion: "v1",
  speed: 0.95,
  step: 20,
  cfg: 2.0,
  activeVoiceId: "",
  personaVoiceMap: {},
};

const SETTINGS_STORAGE_KEY = "quizcraft_voice_settings_v1";
const DB_NAME = "quizcraft_voice_db";
const DB_VERSION = 1;
const STORE_NAME = "voices";
const MAX_REF_SECONDS = 10;
const TARGET_SAMPLE_RATE = 24000;

export function loadVoiceSettings(): VoiceDubbingSettings {
  if (typeof window === "undefined") return DEFAULT_VOICE_SETTINGS;
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_VOICE_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<VoiceDubbingSettings>;
    const rawHf =
      typeof parsed.hfSpaceUrl === "string" ? parsed.hfSpaceUrl.trim() : "";
    return {
      provider: parsed.provider === "colab" ? "colab" : "huggingface",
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
          : 20,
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
    const totalDuration = decoded.duration;
    const clippedDuration = Math.min(totalDuration, MAX_REF_SECONDS);
    const wasTrimmed = totalDuration > MAX_REF_SECONDS;
    const targetFrames = Math.max(1, Math.floor(clippedDuration * TARGET_SAMPLE_RATE));

    const offline = new OfflineAudioContext(1, targetFrames, TARGET_SAMPLE_RATE);
    const source = offline.createBufferSource();

    // Mix down to mono cleanly before resampling
    const monoBuffer = offline.createBuffer(
      1,
      Math.min(decoded.length, Math.floor(clippedDuration * decoded.sampleRate)),
      decoded.sampleRate
    );
    const monoData = monoBuffer.getChannelData(0);
    const channels = decoded.numberOfChannels;
    for (let ch = 0; ch < channels; ch++) {
      const chData = decoded.getChannelData(ch);
      for (let i = 0; i < monoData.length; i++) {
        monoData[i] += chData[i] / channels;
      }
    }

    source.buffer = monoBuffer;
    source.connect(offline.destination);
    source.start(0);
    const rendered = await offline.startRendering();
    const pcm = rendered.getChannelData(0);
    const wavBytes = encodeFloat32MonoWav(pcm, TARGET_SAMPLE_RATE);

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
