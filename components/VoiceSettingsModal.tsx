"use client";

import React, { useState, useEffect, useRef } from "react";
import {
  X,
  Volume2,
  Upload,
  Play,
  Square,
  Trash2,
  Loader2,
  Check,
  Copy,
  Link2,
  User,
  Terminal,
  Sparkles,
  Cloud,
  RotateCcw,
  Zap,
} from "lucide-react";
import { useLanguage } from "@/lib/language-context";
import { auth } from "@/lib/firebase";
import { AiPersona } from "@/lib/firestore-personas";
import {
  SavedCharacterVoice,
  VoiceDubbingSettings,
  VoiceBackendProvider,
  ColabEngine,
  GeminiVoiceName,
  GEMINI_VOICE_OPTIONS,
  GEMINI_STYLE_PRESETS,
  F5ModelVersion,
  DEFAULT_HF_SPACE_URL,
} from "@/lib/voice-storage";
import {
  COLAB_CELL_1_INSTALL,
  COLAB_CELL_2_SERVER,
} from "@/lib/colab-f5-tts-script";
import {
  FISH_SPEECH_CELL_1_INSTALL,
  FISH_SPEECH_CELL_2_SERVER,
} from "@/lib/colab-fish-speech-script";

import type { PendingVoiceAudio } from "@/hooks/useVoiceDubbing";

const FEMALE_GEMINI_VOICES = GEMINI_VOICE_OPTIONS.filter(
  (v) => v.gender === "female"
);
const MALE_GEMINI_VOICES = GEMINI_VOICE_OPTIONS.filter(
  (v) => v.gender === "male"
);

function extractHttpsUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const match = trimmed.match(/https:\/\/[^\s"'<>]+/i);
  const candidate = match ? match[0] : trimmed;
  return candidate.replace(/[.,;)\]]+$/, "").replace(/\/+$/, "");
}

interface VoiceSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: VoiceDubbingSettings;
  voices: SavedCharacterVoice[];
  personas: AiPersona[];
  loadingMessageId: string | null;
  playingMessageId: string | null;
  pendingAudio: PendingVoiceAudio | null;
  voiceError: string;
  onClearVoiceError: () => void;
  onUpdateSettings: (patch: Partial<VoiceDubbingSettings>) => void;
  onAddVoice: (input: {
    file: File;
    name: string;
    refText: string;
  }) => Promise<{ voice: SavedCharacterVoice; wasTrimmed: boolean }>;
  onUpdateVoiceMeta: (
    voiceId: string,
    patch: { name?: string; refText?: string }
  ) => Promise<void>;
  onDeleteVoice: (voiceId: string) => Promise<void>;
  onAssignPersonaVoice: (personaId: string, voiceId: string) => void;
  onAssignPersonaGeminiVoice: (
    personaId: string,
    voiceName: GeminiVoiceName | ""
  ) => void;
  onTestVoice: (
    voiceId: string,
    sampleText: string,
    overrides?: {
      provider?: VoiceBackendProvider;
      colabEngine?: ColabEngine;
      colabUrl?: string;
      hfSpaceUrl?: string;
      geminiVoice?: GeminiVoiceName;
      geminiStyle?: string;
    }
  ) => Promise<{
    ok: boolean;
    error?: string;
    modelUsed?: string;
    attempts?: number;
    audioBytes?: number;
  }>;
  onPreviewReference: (voiceId: string) => void;
  onPlayPendingAudio: () => void;
  onStopPlayback: () => void;
}

export function VoiceSettingsModal({
  isOpen,
  onClose,
  settings,
  voices,
  personas,
  loadingMessageId,
  playingMessageId,
  pendingAudio,
  voiceError,
  onClearVoiceError,
  onUpdateSettings,
  onAddVoice,
  onUpdateVoiceMeta,
  onDeleteVoice,
  onAssignPersonaVoice,
  onAssignPersonaGeminiVoice,
  onTestVoice,
  onPreviewReference,
  onPlayPendingAudio,
  onStopPlayback,
}: VoiceSettingsModalProps) {
  const { language } = useLanguage();
  const [activeTab, setActiveTab] = useState<"setup" | "colab">("setup");
  const [urlInput, setUrlInput] = useState<string>(settings.colabUrl);
  const [hfUrlInput, setHfUrlInput] = useState<string>(
    settings.hfSpaceUrl || DEFAULT_HF_SPACE_URL
  );
  const [isTestingConn, setIsTestingConn] = useState<boolean>(false);
  const [connStatus, setConnStatus] = useState<{
    type: "idle" | "success" | "error";
    message: string;
  }>({ type: "idle", message: "" });

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [voiceNameInput, setVoiceNameInput] = useState<string>("");
  const [refTextInput, setRefTextInput] = useState<string>("");
  const [isUploadingVoice, setIsUploadingVoice] = useState<boolean>(false);
  const [uploadStatus, setUploadStatus] = useState<{
    type: "idle" | "success" | "error";
    message: string;
  }>({ type: "idle", message: "" });

  const [sampleThaiText, setSampleThaiText] = useState<string>(
    settings.provider === "colab" && settings.colabEngine === "fish-speech"
      ? "Hello! How can I help you with your studies today?"
      : "สวัสดีครับ มีโจทย์หรือบทเรียนอะไรให้ช่วยอธิบายไหมครับ"
  );
  const [colabTabEngine, setColabTabEngine] = useState<ColabEngine>(
    settings.colabEngine || "f5-tts-th"
  );
  const [copiedCell, setCopiedCell] = useState<1 | 2 | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSaveAndTestHf = async (overrideUrl?: string) => {
    const clean =
      extractHttpsUrl(overrideUrl ?? hfUrlInput) || DEFAULT_HF_SPACE_URL;
    setHfUrlInput(clean);
    onUpdateSettings({ provider: "huggingface", hfSpaceUrl: clean });

    setIsTestingConn(true);
    setConnStatus({ type: "idle", message: "" });
    try {
      const idToken = await auth.currentUser?.getIdToken().catch(() => null);
      if (!idToken) {
        setConnStatus({
          type: "error",
          message: "กรุณาเข้าสู่ระบบด้วยบัญชี Google ก่อนใช้งาน",
        });
        return;
      }

      const res = await fetch("/api/tts-hf", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ action: "health", hfSpaceUrl: clean }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setConnStatus({
          type: "success",
          message: data.loaded
            ? `เชื่อมต่อ ${data.engine || "F5-TTS-THAI"} สำเร็จ! โมเดลพร้อมพากย์เสียงทันที`
            : `เชื่อมต่อ Hugging Face Space สำเร็จ! (การพากย์ครั้งแรกหลังพักเครื่องอาจใช้เวลาโหลดโมเดล ~1-2 นาที จากนั้นจะเร็วขึ้นเป็น ~10-15 วินาที)`,
        });
      } else {
        setConnStatus({
          type: "error",
          message:
            data?.error ||
            "ไม่สามารถติดต่อ Hugging Face Space ได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง",
        });
      }
    } catch {
      setConnStatus({
        type: "error",
        message: "ไม่สามารถตรวจสอบสถานะ Hugging Face Space ได้",
      });
    } finally {
      setIsTestingConn(false);
    }
  };

  const handleSaveAndTestColab = async () => {
    const clean = extractHttpsUrl(urlInput);
    setUrlInput(clean);
    onUpdateSettings({ provider: "colab", colabUrl: clean });
    if (!clean) {
      setConnStatus({
        type: "error",
        message:
          language === "en"
            ? "Please paste your Google Colab tunnel URL first."
            : "กรุณาวางลิงก์จาก Google Colab ก่อนกดทดสอบ",
      });
      return;
    }

    setIsTestingConn(true);
    setConnStatus({ type: "idle", message: "" });
    try {
      const idToken = await auth.currentUser?.getIdToken().catch(() => null);
      if (!idToken) {
        setConnStatus({
          type: "error",
          message: "กรุณาเข้าสู่ระบบด้วยบัญชี Google ก่อนใช้งาน",
        });
        return;
      }

      const res = await fetch("/api/tts-colab", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ action: "health", colabUrl: clean }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        const detectedEngine: ColabEngine =
          typeof data.engine === "string" &&
          data.engine.toLowerCase().includes("fish")
            ? "fish-speech"
            : "f5-tts-th";
        onUpdateSettings({ colabEngine: detectedEngine });
        setColabTabEngine(detectedEngine);
        const engineTitle =
          detectedEngine === "fish-speech" ? "Fish Speech 1.5" : "F5-TTS-THAI";

        if (data.hasGpu === false) {
          setConnStatus({
            type: "error",
            message:
              language === "en"
                ? "Connected, but Colab is running on CPU (no GPU). Switch Runtime > Change runtime type > T4 GPU or synthesis will stall/disconnect."
                : "เชื่อมต่อได้แล้ว แต่ Colab กำลังใช้ CPU (ไม่ได้เปิด T4 GPU) ทำให้ค้างและหลุดได้ ให้เปลี่ยน Runtime > Change runtime type > T4 GPU บน Colab ครับ",
          });
        } else {
          setConnStatus({
            type: "success",
            message:
              language === "en"
                ? `Connected to ${engineTitle} on Colab${data.device ? ` (${data.device})` : ""}.`
                : `เชื่อมต่อ ${engineTitle} สำเร็จ${data.device ? ` (${data.device})` : ""} พร้อมพากย์เสียงแล้ว`,
          });
        }
      } else {
        setConnStatus({
          type: "error",
          message:
            data?.error ||
            "เชื่อมต่อไม่สำเร็จ กรุณาตรวจสอบว่า Cell 2 บน Colab ยังรันอยู่",
        });
      }
    } catch {
      setConnStatus({
        type: "error",
        message: "ไม่สามารถตรวจสอบการเชื่อมต่อได้ กรุณาลองใหม่อีกครั้ง",
      });
    } finally {
      setIsTestingConn(false);
    }
  };

  const handleSaveVoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile) {
      setUploadStatus({
        type: "error",
        message: "กรุณาเลือกไฟล์เสียงตัวละคร (.wav, .mp3, .m4a) ก่อนบันทึก",
      });
      return;
    }
    if (!refTextInput.trim()) {
      setUploadStatus({
        type: "error",
        message:
          "กรุณาพิมพ์ข้อความที่ตัวละครพูดในคลิปเสียงนี้เพื่อให้โมเดลเลียนเสียงได้ตรง",
      });
      return;
    }

    setIsUploadingVoice(true);
    setUploadStatus({ type: "idle", message: "" });
    try {
      const { voice, wasTrimmed } = await onAddVoice({
        file: selectedFile,
        name: voiceNameInput,
        refText: refTextInput,
      });
      setSelectedFile(null);
      setVoiceNameInput("");
      setRefTextInput("");
      if (fileInputRef.current) fileInputRef.current.value = "";
      setUploadStatus({
        type: "success",
        message: wasTrimmed
          ? `บันทึกเสียง "${voice.name}" แล้ว (ตัดเอาเฉพาะ ${voice.durationSec} วินาทีแรกของคลิป ไม่บีบอัด/ไม่เร่งเสียง)`
          : `บันทึกเสียง "${voice.name}" (${voice.durationSec} วินาที) ลงในเครื่องเรียบร้อยแล้ว`,
      });
    } catch (err: any) {
      setUploadStatus({
        type: "error",
        message: err?.message || "ไม่สามารถบันทึกไฟล์เสียงนี้ได้",
      });
    } finally {
      setIsUploadingVoice(false);
    }
  };

  const handleCopyCell = async (cellNum: 1 | 2, code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCell(cellNum);
      setTimeout(() => {
        setCopiedCell((cur) => (cur === cellNum ? null : cur));
      }, 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1F1E1D]/45 backdrop-blur-[2px] p-3 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl max-h-[90dvh] flex flex-col rounded-2xl bg-[#FAF9F5] border border-[#E5E3DC] shadow-2xl overflow-hidden text-[#1F1E1D]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#ECEAE3] flex items-center justify-between gap-3 shrink-0 bg-[#FAF9F5]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#EFECE4] border border-[#E2DFD7] flex items-center justify-center shrink-0">
              <Volume2 className="w-4 h-4 text-[#1F1E1D]" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-[#1F1E1D] truncate">
                {language === "en"
                  ? "Thai AI Voice Dubbing"
                  : "เสียงพากย์ภาษาไทย AI"}
              </h2>
              <p className="text-xs text-[#6B6A65] truncate">
                {language === "en"
                  ? "Fast Gemini AI voice (~1-3s) or custom character voice cloning (Colab / Hugging Face)"
                  : "เสียง AI ด่วน (~1-3 วินาที) หรือโคลนเสียงตัวละครที่อัปโหลด (Colab / Hugging Face)"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={language === "en" ? "Close" : "ปิด"}
            className="p-2 rounded-xl text-[#6B6A65] hover:text-[#1F1E1D] hover:bg-[#EFECE4] transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-5 pt-3 pb-2 border-b border-[#ECEAE3] bg-[#F5F3EC]/60 flex gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab("setup")}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-medium transition-colors cursor-pointer ${
              activeTab === "setup"
                ? "bg-[#1F1E1D] text-white"
                : "bg-white border border-[#E2DFD7] text-[#6B6A65] hover:text-[#1F1E1D]"
            }`}
          >
            <Volume2 className="w-3.5 h-3.5" />
            <span>ตั้งค่าเสียงพากย์ ({voices.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("colab")}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-medium transition-colors cursor-pointer ${
              activeTab === "colab"
                ? "bg-[#1F1E1D] text-white"
                : "bg-white border border-[#E2DFD7] text-[#6B6A65] hover:text-[#1F1E1D]"
            }`}
          >
            <Terminal className="w-3.5 h-3.5" />
            <span>โค้ด Google Colab (สำรอง)</span>
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {voiceError && (
            <div className="rounded-xl border border-[#D4B8B4] bg-[#FDF4F3] px-3.5 py-2.5 text-xs text-[#8E2A23] flex items-center justify-between gap-2">
              <span>{voiceError}</span>
              <button
                type="button"
                onClick={onClearVoiceError}
                className="text-[#8E2A23] hover:opacity-75 cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {activeTab === "setup" ? (
            <>
              {/* 1. Backend Provider Selector */}
              <section className="rounded-2xl border border-[#E5E3DC] bg-white p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Zap className="w-4 h-4 text-[#1F1E1D]" />
                    <h3 className="text-sm font-semibold text-[#1F1E1D]">
                      1. เลือกเซิร์ฟเวอร์พากย์เสียง
                    </h3>
                  </div>
                  {settings.provider === "colab" && (
                    <button
                      type="button"
                      onClick={() => setActiveTab("colab")}
                      className="text-xs font-medium text-[#6B6A65] hover:text-[#1F1E1D] underline underline-offset-2 cursor-pointer"
                    >
                      ดูวิธีเปิดและก๊อปโค้ด Colab
                    </button>
                  )}
                </div>

                {/* Provider Switcher */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setConnStatus({ type: "idle", message: "" });
                      onUpdateSettings({ provider: "gemini" });
                    }}
                    className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                      settings.provider === "gemini"
                        ? "border-[#1F1E1D] bg-[#FAF9F5]"
                        : "border-[#E5E3DC] bg-white hover:bg-[#FAF9F5]/70"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-xs font-semibold text-[#1F1E1D] inline-flex items-center gap-1">
                        <Zap className="w-3.5 h-3.5 shrink-0" />
                        Gemini เสียงด่วน
                      </span>
                      {settings.provider === "gemini" && (
                        <span className="px-1.5 py-0.5 rounded bg-[#1F1E1D] text-white text-[10px] font-medium shrink-0">
                          เร็วสุด
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-[#6B6A65] mt-1 leading-snug">
                      ~1–3 วินาทีบนมือถือ ไม่ต้องเปิด Colab พูดไทยชัด ปรับโทนตามบุคลิกได้
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setConnStatus({ type: "idle", message: "" });
                      onUpdateSettings({ provider: "colab" });
                    }}
                    className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                      settings.provider === "colab"
                        ? "border-[#1F1E1D] bg-[#FAF9F5]"
                        : "border-[#E5E3DC] bg-white hover:bg-[#FAF9F5]/70"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-xs font-semibold text-[#1F1E1D] inline-flex items-center gap-1">
                        <Terminal className="w-3.5 h-3.5 shrink-0" />
                        Colab T4 GPU
                      </span>
                      {settings.provider === "colab" && (
                        <span className="px-1.5 py-0.5 rounded bg-[#1F1E1D] text-white text-[10px] font-medium shrink-0">
                          เลือกอยู่
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-[#6B6A65] mt-1 leading-snug">
                      ~3–6 วิ โคลนเสียงตัวละครที่อัปโหลดได้จริง (ต้องเปิด Colab บนคอม)
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setConnStatus({ type: "idle", message: "" });
                      onUpdateSettings({ provider: "huggingface" });
                    }}
                    className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                      settings.provider === "huggingface"
                        ? "border-[#1F1E1D] bg-[#FAF9F5]"
                        : "border-[#E5E3DC] bg-white hover:bg-[#FAF9F5]/70"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-xs font-semibold text-[#1F1E1D] inline-flex items-center gap-1">
                        <Cloud className="w-3.5 h-3.5 shrink-0" />
                        HF Space (CPU)
                      </span>
                      {settings.provider === "huggingface" && (
                        <span className="px-1.5 py-0.5 rounded bg-[#1F1E1D] text-white text-[10px] font-medium shrink-0">
                          เลือกอยู่
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-[#8E2A23] mt-1 leading-snug">
                      รอนานมาก (1–3 นาที/ประโยค) เพราะเซิร์ฟเวอร์ฟรี HF ไม่มี GPU
                    </p>
                  </button>
                </div>

                {settings.provider === "gemini" ? (
                  <div className="space-y-3 pt-1">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <label className="block text-xs font-medium text-[#1F1E1D]">
                            เสียงพากย์หลัก (Gemini 30 เสียง)
                          </label>
                          <span className="text-[11px] text-[#6B6A65]">
                            หญิง 14 · ชาย 16
                          </span>
                        </div>
                        <select
                          value={settings.geminiVoice}
                          onChange={(e) =>
                            onUpdateSettings({
                              geminiVoice: e.target.value as GeminiVoiceName,
                            })
                          }
                          className="w-full px-3 py-2 rounded-xl border border-[#DFDDD6] bg-[#FAF9F5] text-xs text-[#1F1E1D] focus:outline-none focus:border-[#1F1E1D]"
                        >
                          <optgroup label="เสียงผู้หญิง (14 เสียง)">
                            {FEMALE_GEMINI_VOICES.map((opt) => (
                              <option key={opt.id} value={opt.id}>
                                {opt.label}
                              </option>
                            ))}
                          </optgroup>
                          <optgroup label="เสียงผู้ชาย (16 เสียง)">
                            {MALE_GEMINI_VOICES.map((opt) => (
                              <option key={opt.id} value={opt.id}>
                                {opt.label}
                              </option>
                            ))}
                          </optgroup>
                        </select>
                        <p className="text-[11px] text-[#6B6A65] mt-1">
                          {GEMINI_VOICE_OPTIONS.find(
                            (v) => v.id === settings.geminiVoice
                          )?.desc || ""}
                        </p>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-[#1F1E1D] mb-1">
                          สไตล์น้ำเสียงเพิ่มเติม (ไม่บังคับ)
                        </label>
                        <input
                          type="text"
                          maxLength={160}
                          value={settings.geminiStyle}
                          onChange={(e) =>
                            onUpdateSettings({ geminiStyle: e.target.value })
                          }
                          placeholder="เว้นว่าง = ปรับตามบุคลิก AI อัตโนมัติ"
                          className="w-full px-3 py-2 rounded-xl border border-[#DFDDD6] bg-[#FAF9F5] text-xs text-[#1F1E1D] placeholder:text-[#8C8A84] focus:outline-none focus:border-[#1F1E1D]"
                        />
                        <div className="flex flex-wrap gap-1.5 mt-1.5">
                          {GEMINI_STYLE_PRESETS.map((preset) => {
                            const isActive =
                              settings.geminiStyle.trim() === preset.style;
                            return (
                              <button
                                key={preset.label}
                                type="button"
                                onClick={() =>
                                  onUpdateSettings({ geminiStyle: preset.style })
                                }
                                className={`px-2 py-0.5 rounded-lg border text-[11px] transition-colors cursor-pointer ${
                                  isActive
                                    ? "border-[#1F1E1D] bg-[#1F1E1D] text-white"
                                    : "border-[#DFDDD6] bg-[#FAF9F5] text-[#4A4945] hover:bg-[#EFECE4]"
                                }`}
                              >
                                {preset.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={sampleThaiText}
                        onChange={(e) => setSampleThaiText(e.target.value)}
                        placeholder="ประโยคภาษาไทยสำหรับกดทดสอบพากย์..."
                        className="flex-1 px-3 py-2 rounded-xl border border-[#DFDDD6] bg-[#FAF9F5] text-xs text-[#1F1E1D] focus:outline-none focus:border-[#1F1E1D]"
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          const isTesting = loadingMessageId === "test:gemini";
                          const isPlaying = playingMessageId === "test:gemini";
                          if (isTesting || isPlaying) {
                            onStopPlayback();
                            return;
                          }
                          setConnStatus({ type: "idle", message: "" });
                          const res = await onTestVoice(
                            "gemini",
                            sampleThaiText ||
                              "สวัสดีครับ มีโจทย์หรือบทเรียนอะไรให้ช่วยอธิบายไหมครับ",
                            {
                              provider: "gemini",
                              geminiVoice: settings.geminiVoice,
                              geminiStyle: settings.geminiStyle,
                            }
                          );
                          if (res.ok) {
                            const kb = res.audioBytes
                              ? `${Math.max(1, Math.round(res.audioBytes / 1024))} KB`
                              : "";
                            const meta = [
                              res.modelUsed,
                              kb,
                              res.attempts && res.attempts > 1
                                ? `ลอง ${res.attempts} ครั้ง`
                                : "",
                            ]
                              .filter(Boolean)
                              .join(" · ");
                            setConnStatus({
                              type: "success",
                              message: meta
                                ? `ส่งคำขอจริงและสร้างเสียงสำเร็จแล้ว (${meta})`
                                : "ส่งคำขอจริงและสร้างเสียงสำเร็จแล้ว",
                            });
                          } else if (res.error) {
                            setConnStatus({
                              type: "error",
                              message: res.error,
                            });
                          }
                        }}
                        className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#1F1E1D] hover:bg-[#33322F] text-white text-xs font-medium transition-colors cursor-pointer shrink-0"
                      >
                        {loadingMessageId === "test:gemini" ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : playingMessageId === "test:gemini" ? (
                          <Square className="w-3.5 h-3.5" />
                        ) : (
                          <Sparkles className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {loadingMessageId === "test:gemini"
                            ? "กำลังสร้าง..."
                            : playingMessageId === "test:gemini"
                              ? "หยุด"
                              : "ทดสอบเสียง Gemini"}
                        </span>
                      </button>
                    </div>
                  </div>
                ) : settings.provider === "huggingface" ? (
                  <div className="space-y-2.5 pt-1">
                    <div className="flex flex-col sm:flex-row gap-2">
                      <div className="flex-1 relative flex items-center">
                        <input
                          type="url"
                          value={hfUrlInput}
                          onChange={(e) => {
                            const raw = e.target.value;
                            const extracted = extractHttpsUrl(raw);
                            const nextVal = extracted.startsWith("https://")
                              ? extracted
                              : raw;
                            setHfUrlInput(nextVal);
                            setConnStatus({ type: "idle", message: "" });
                            if (
                              !nextVal.trim() ||
                              extracted.startsWith("https://")
                            ) {
                              onUpdateSettings({
                                hfSpaceUrl: extracted || DEFAULT_HF_SPACE_URL,
                              });
                            }
                          }}
                          placeholder={DEFAULT_HF_SPACE_URL}
                          className="w-full px-3.5 py-2 pr-9 rounded-xl border border-[#DFDDD6] bg-[#FAF9F5] text-xs sm:text-sm font-mono text-[#1F1E1D] placeholder:text-[#8C8A84] focus:outline-none focus:border-[#1F1E1D]"
                        />
                        {hfUrlInput !== DEFAULT_HF_SPACE_URL && (
                          <button
                            type="button"
                            onClick={() => {
                              setHfUrlInput(DEFAULT_HF_SPACE_URL);
                              onUpdateSettings({
                                hfSpaceUrl: DEFAULT_HF_SPACE_URL,
                              });
                              setConnStatus({ type: "idle", message: "" });
                            }}
                            title="กลับไปใช้ Space เริ่มต้น"
                            aria-label="กลับไปใช้ Space เริ่มต้น"
                            className="absolute right-2 p-1 rounded-md text-[#6B6A65] hover:text-[#1F1E1D] cursor-pointer"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleSaveAndTestHf()}
                        disabled={isTestingConn}
                        className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#1F1E1D] hover:bg-[#33322F] text-white text-xs sm:text-sm font-medium transition-colors cursor-pointer disabled:opacity-60 shrink-0"
                      >
                        {isTestingConn ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Check className="w-3.5 h-3.5" />
                        )}
                        <span>เช็คสถานะเซิร์ฟเวอร์</span>
                      </button>
                    </div>
                    <p className="text-[11px] text-[#8E2A23] leading-relaxed">
                      หมายเหตุ: Space ฟรีของ Hugging Face ประมวลผลบน CPU เท่านั้น (ไม่มี GPU) จึงใช้เวลา 1–3 นาทีต่อประโยค
                      หากต้องการความเร็ว ~1–3 วินาทีบนมือถือ แนะนำสลับเป็นโหมด &ldquo;Gemini เสียงด่วน&rdquo; ด้านบนครับ
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2.5 pt-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] font-medium text-[#6B6A65] mr-1">
                        โมเดลบน Colab:
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          onUpdateSettings({ colabEngine: "f5-tts-th" });
                          setColabTabEngine("f5-tts-th");
                          if (
                            sampleThaiText.trim() ===
                            "Hello! How can I help you with your studies today?"
                          ) {
                            setSampleThaiText(
                              "สวัสดีครับ มีโจทย์หรือบทเรียนอะไรให้ช่วยอธิบายไหมครับ"
                            );
                          }
                        }}
                        className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer ${
                          settings.colabEngine !== "fish-speech"
                            ? "border-[#1F1E1D] bg-[#1F1E1D] text-white"
                            : "border-[#DFDDD6] bg-[#FAF9F5] text-[#4A4945] hover:bg-[#EFECE4]"
                        }`}
                      >
                        F5-TTS-THAI (ภาษาไทย)
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onUpdateSettings({ colabEngine: "fish-speech" });
                          setColabTabEngine("fish-speech");
                          if (
                            sampleThaiText.trim() ===
                            "สวัสดีครับ มีโจทย์หรือบทเรียนอะไรให้ช่วยอธิบายไหมครับ"
                          ) {
                            setSampleThaiText(
                              "Hello! How can I help you with your studies today?"
                            );
                          }
                        }}
                        className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer ${
                          settings.colabEngine === "fish-speech"
                            ? "border-[#1F1E1D] bg-[#1F1E1D] text-white"
                            : "border-[#DFDDD6] bg-[#FAF9F5] text-[#4A4945] hover:bg-[#EFECE4]"
                        }`}
                      >
                        Fish Speech 1.5 (อังกฤษ / หลายภาษา)
                      </button>
                    </div>

                    <div className="flex flex-col sm:flex-row gap-2">
                      <div className="flex-1 relative flex items-center">
                        <Link2 className="w-3.5 h-3.5 text-[#8C8A84] absolute left-3 pointer-events-none" />
                        <input
                          type="url"
                          value={urlInput}
                          onChange={(e) => {
                            const raw = e.target.value;
                            const extracted = extractHttpsUrl(raw);
                            const nextVal = extracted.startsWith("https://")
                              ? extracted
                              : raw;
                            setUrlInput(nextVal);
                            setConnStatus({ type: "idle", message: "" });
                            if (
                              !nextVal.trim() ||
                              extracted.startsWith("https://")
                            ) {
                              onUpdateSettings({ colabUrl: extracted });
                            }
                          }}
                          placeholder="https://xxxx-xxxx.trycloudflare.com"
                          className="w-full pl-9 pr-3.5 py-2 rounded-xl border border-[#DFDDD6] bg-[#FAF9F5] text-sm font-mono text-[#1F1E1D] placeholder:text-[#8C8A84] focus:outline-none focus:border-[#1F1E1D]"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleSaveAndTestColab()}
                        disabled={isTestingConn}
                        className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#1F1E1D] hover:bg-[#33322F] text-white text-xs sm:text-sm font-medium transition-colors cursor-pointer disabled:opacity-60 shrink-0"
                      >
                        {isTestingConn ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Check className="w-3.5 h-3.5" />
                        )}
                        <span>บันทึกและทดสอบ</span>
                      </button>
                    </div>
                  </div>
                )}

                {connStatus.type !== "idle" && (
                  <p
                    className={`text-xs ${
                      connStatus.type === "success"
                        ? "text-[#256D3B]"
                        : "text-[#9A2E25]"
                    }`}
                  >
                    {connStatus.message}
                  </p>
                )}

                {settings.provider === "gemini" && pendingAudio?.keyId === "test:gemini" && (
                  <div className="rounded-xl border border-[#DFDDD6] bg-[#FAF9F5] p-2.5 flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={onPlayPendingAudio}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1F1E1D] text-white text-xs font-medium cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>กดเล่นเสียงที่สร้างเสร็จแล้ว</span>
                    </button>
                    <audio
                      controls
                      src={pendingAudio.url}
                      className="h-8 max-w-full flex-1 min-w-[180px]"
                    />
                  </div>
                )}
              </section>

              {settings.provider !== "gemini" && (
                <>
              {/* 2. Upload & Store Character Voice */}
              <section className="rounded-2xl border border-[#E5E3DC] bg-white p-4 space-y-3">
                <div className="flex items-center gap-2">
                  <Upload className="w-4 h-4 text-[#1F1E1D]" />
                  <h3 className="text-sm font-semibold text-[#1F1E1D]">
                    2. เพิ่มและเก็บไฟล์เสียงตัวละคร (เก็บถาวรในเครื่อง)
                  </h3>
                </div>
                <p className="text-xs text-[#6B6A65] leading-relaxed">
                  แนะนำไฟล์เสียงตัวละครพูดชัด ไม่มีเสียงเพลง/เสียงรบกวน ความยาว 3–10 วินาที
                  (หากคลิปยาวกว่า 10 วินาที ระบบจะตัดเอาเฉพาะ 10 วินาทีแรกด้วยคุณภาพและความเร็วเดิม 100% โดยไม่บีบอัดให้เสียงเพี้ยน)
                </p>

                <form onSubmit={handleSaveVoice} className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-[#1F1E1D] mb-1">
                        ไฟล์เสียงตัวละคร (.wav, .mp3, .m4a)
                      </label>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="audio/*,.wav,.mp3,.m4a,.ogg,.webm"
                        onChange={(e) => {
                          const file = e.target.files?.[0] || null;
                          setSelectedFile(file);
                          setUploadStatus({ type: "idle", message: "" });
                          if (file && !voiceNameInput.trim()) {
                            setVoiceNameInput(file.name.replace(/\.[^.]+$/, ""));
                          }
                        }}
                        className="block w-full text-xs text-[#6B6A65] file:mr-2.5 file:py-1.5 file:px-3 file:rounded-lg file:border file:border-[#DFDDD6] file:text-xs file:font-medium file:bg-[#FAF9F5] file:text-[#1F1E1D] hover:file:bg-[#EFECE4] file:cursor-pointer"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#1F1E1D] mb-1">
                        ชื่อเสียงตัวละคร
                      </label>
                      <input
                        type="text"
                        maxLength={50}
                        value={voiceNameInput}
                        onChange={(e) => setVoiceNameInput(e.target.value)}
                        placeholder="เช่น เสียงรุ่นพี่, ตัวละคร A"
                        className="w-full px-3 py-1.5 rounded-xl border border-[#DFDDD6] bg-[#FAF9F5] text-sm text-[#1F1E1D] placeholder:text-[#8C8A84] focus:outline-none focus:border-[#1F1E1D]"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#1F1E1D] mb-1">
                      ข้อความที่ตัวละครพูดในคลิปเสียงนี้ (สำคัญมากสำหรับ F5-TTS-THAI)
                    </label>
                    <input
                      type="text"
                      value={refTextInput}
                      onChange={(e) => setRefTextInput(e.target.value)}
                      placeholder="พิมพ์คำพูดในคลิปเสียงต้นแบบให้ตรงที่สุด เช่น สวัสดีค่ะ วันนี้มีอะไรให้ช่วยไหมคะ"
                      className="w-full px-3 py-2 rounded-xl border border-[#DFDDD6] bg-[#FAF9F5] text-sm text-[#1F1E1D] placeholder:text-[#8C8A84] focus:outline-none focus:border-[#1F1E1D]"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-[#6B6A65]">
                      {selectedFile
                        ? `เลือกแล้ว: ${selectedFile.name}`
                        : "ยังไม่ได้เลือกไฟล์เสียง"}
                    </span>
                    <button
                      type="submit"
                      disabled={isUploadingVoice}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1F1E1D] hover:bg-[#33322F] text-white text-xs font-medium transition-colors cursor-pointer disabled:opacity-60"
                    >
                      {isUploadingVoice ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Upload className="w-3.5 h-3.5" />
                      )}
                      <span>บันทึกไฟล์เสียงตัวละคร</span>
                    </button>
                  </div>

                  {uploadStatus.type !== "idle" && (
                    <p
                      className={`text-xs ${
                        uploadStatus.type === "success"
                          ? "text-[#256D3B]"
                          : "text-[#9A2E25]"
                      }`}
                    >
                      {uploadStatus.message}
                    </p>
                  )}
                </form>
              </section>

              {/* 3. Saved Character Voices List */}
              <section className="rounded-2xl border border-[#E5E3DC] bg-white p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-[#1F1E1D]">
                    3. เสียงตัวละครที่เก็บไว้ ({voices.length})
                  </h3>
                  {voices.length > 0 && (
                    <input
                      type="text"
                      value={sampleThaiText}
                      onChange={(e) => setSampleThaiText(e.target.value)}
                      placeholder={
                        settings.provider === "colab" &&
                        settings.colabEngine === "fish-speech"
                          ? "ข้อความภาษาอังกฤษหรือไทยสำหรับกดทดสอบพากย์..."
                          : "ประโยคภาษาไทยสำหรับกดทดสอบพากย์..."
                      }
                      className="sm:w-72 px-2.5 py-1 rounded-lg border border-[#DFDDD6] bg-[#FAF9F5] text-xs text-[#1F1E1D] focus:outline-none focus:border-[#1F1E1D]"
                    />
                  )}
                </div>

                {voiceError && (
                  <div className="rounded-xl border border-[#D4B8B4] bg-[#FDF4F3] px-3 py-2 text-xs text-[#8E2A23]">
                    {voiceError}
                  </div>
                )}

                {pendingAudio && (
                  <div className="rounded-xl border border-[#DFDDD6] bg-[#FAF9F5] p-2.5 flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={onPlayPendingAudio}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1F1E1D] text-white text-xs font-medium cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>กดเล่นเสียงที่สร้างเสร็จแล้ว</span>
                    </button>
                    <audio
                      controls
                      src={pendingAudio.url}
                      className="h-8 max-w-full flex-1 min-w-[180px]"
                    />
                  </div>
                )}

                {voices.length === 0 ? (
                  <p className="text-xs text-[#6B6A65] py-3 text-center">
                    ยังไม่มีไฟล์เสียงตัวละครที่บันทึกไว้ อัปโหลดไฟล์เสียงด้านบนได้เลย
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {voices.map((v) => {
                      const isActiveDefault =
                        settings.activeVoiceId === v.id ||
                        (!settings.activeVoiceId && voices[0]?.id === v.id);
                      const isPreviewPlaying = playingMessageId === `ref:${v.id}`;
                      const isTestLoading = loadingMessageId === `test:${v.id}`;
                      const isTestPlaying = playingMessageId === `test:${v.id}`;

                      return (
                        <div
                          key={v.id}
                          className={`rounded-xl border p-3 space-y-2 ${
                            isActiveDefault
                              ? "border-[#1F1E1D] bg-[#FAF9F5]"
                              : "border-[#E5E3DC] bg-[#FAF9F5]/60"
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="text-sm font-semibold text-[#1F1E1D] truncate">
                                  {v.name}
                                </span>
                                <span className="text-[11px] text-[#6B6A65]">
                                  {v.durationSec}s · WAV
                                </span>
                                {isActiveDefault && (
                                  <span className="px-2 py-0.5 rounded-md bg-[#1F1E1D] text-white text-[10px] font-medium">
                                    เสียงหลัก
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => onPreviewReference(v.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#DFDDD6] bg-white hover:bg-[#EFECE4] text-xs font-medium text-[#1F1E1D] cursor-pointer"
                              >
                                {isPreviewPlaying ? (
                                  <Square className="w-3 h-3" />
                                ) : (
                                  <Play className="w-3 h-3" />
                                )}
                                <span>{isPreviewPlaying ? "หยุดคลิป" : "ฟังต้นฉบับ"}</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => {
                                  if (isTestPlaying || isTestLoading) {
                                    onStopPlayback();
                                  } else {
                                    const cleanColabUrl = extractHttpsUrl(urlInput);
                                    const cleanHfUrl =
                                      extractHttpsUrl(hfUrlInput) ||
                                      DEFAULT_HF_SPACE_URL;
                                    if (
                                      settings.provider === "colab" &&
                                      cleanColabUrl &&
                                      cleanColabUrl !== settings.colabUrl
                                    ) {
                                      onUpdateSettings({ colabUrl: cleanColabUrl });
                                    } else if (
                                      settings.provider === "huggingface" &&
                                      cleanHfUrl !== settings.hfSpaceUrl
                                    ) {
                                      onUpdateSettings({ hfSpaceUrl: cleanHfUrl });
                                    }
                                    void onTestVoice(
                                      v.id,
                                      sampleThaiText ||
                                        (settings.provider === "colab" &&
                                        settings.colabEngine === "fish-speech"
                                          ? "Hello! Nice to meet you."
                                          : "สวัสดีครับ นี่คือเสียงพากย์ภาษาไทยทดสอบ"),
                                      {
                                        provider: settings.provider,
                                        colabEngine: settings.colabEngine,
                                        colabUrl: cleanColabUrl || undefined,
                                        hfSpaceUrl: cleanHfUrl,
                                      }
                                    );
                                  }
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#DFDDD6] bg-white hover:bg-[#EFECE4] text-xs font-medium text-[#1F1E1D] cursor-pointer"
                              >
                                {isTestLoading ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : isTestPlaying ? (
                                  <Square className="w-3 h-3" />
                                ) : (
                                  <Sparkles className="w-3 h-3" />
                                )}
                                <span>
                                  {isTestLoading
                                    ? "กำลังพากย์..."
                                    : isTestPlaying
                                      ? "หยุด"
                                      : "ทดสอบพากย์"}
                                </span>
                              </button>

                              {!isActiveDefault && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onUpdateSettings({ activeVoiceId: v.id })
                                  }
                                  className="px-2.5 py-1 rounded-lg border border-[#DFDDD6] bg-white hover:bg-[#EFECE4] text-xs font-medium text-[#1F1E1D] cursor-pointer"
                                >
                                  ตั้งเป็นเสียงหลัก
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() => void onDeleteVoice(v.id)}
                                aria-label="ลบไฟล์เสียง"
                                className="p-1.5 rounded-lg text-[#6B6A65] hover:text-[#9A2E25] hover:bg-[#EFECE4] cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            <span className="text-[11px] text-[#6B6A65] shrink-0">
                              คำพูดในคลิป:
                            </span>
                            <input
                              type="text"
                              defaultValue={v.refText}
                              onBlur={(e) => {
                                if (e.target.value.trim() !== v.refText) {
                                  void onUpdateVoiceMeta(v.id, {
                                    refText: e.target.value,
                                  });
                                }
                              }}
                              className="flex-1 px-2.5 py-1 rounded-lg border border-[#E5E3DC] bg-white text-xs text-[#1F1E1D] focus:outline-none focus:border-[#1F1E1D]"
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
                </>
              )}

              {/* Persona Voice Mapping & Playback Settings */}
              <section className="rounded-2xl border border-[#E5E3DC] bg-white p-4 space-y-4">
                <div className="flex items-center gap-2">
                  <User className="w-4 h-4 text-[#1F1E1D]" />
                  <h3 className="text-sm font-semibold text-[#1F1E1D]">
                    {settings.provider === "gemini"
                      ? "2. ตั้งค่าการพากย์ & จับคู่เสียงกับบุคลิก AI"
                      : "4. ตั้งค่าการพากย์ & จับคู่เสียงกับบุคลิก AI"}
                  </h3>
                </div>

                {/* Auto-play + Model + Speed */}
                <div className="space-y-3">
                  <label className="flex items-center justify-between gap-3 cursor-pointer">
                    <div>
                      <div className="text-xs font-medium text-[#1F1E1D]">
                        {settings.provider === "colab" &&
                        settings.colabEngine === "fish-speech"
                          ? "พากย์เสียงคำตอบ AI อัตโนมัติ (รองรับอังกฤษ & หลายภาษา)"
                          : "พากย์เสียงคำตอบ AI อัตโนมัติ (เฉพาะข้อความภาษาไทย)"}
                      </div>
                      <div className="text-[11px] text-[#6B6A65]">
                        {settings.provider === "colab" &&
                        settings.colabEngine === "fish-speech"
                          ? "เมื่อ AI ตอบข้อความเสร็จ จะส่งไปพากย์ผ่าน Fish Speech 1.5 ให้อัตโนมัติ"
                          : "เมื่อ AI ตอบข้อความภาษาไทยเสร็จ จะส่งไปพากย์และเล่นให้อัตโนมัติ"}
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.autoPlayThai}
                      onChange={(e) =>
                        onUpdateSettings({ autoPlayThai: e.target.checked })
                      }
                      className="w-4 h-4 accent-[#1F1E1D] cursor-pointer"
                    />
                  </label>

                  {settings.provider !== "gemini" &&
                    !(
                      settings.provider === "colab" &&
                      settings.colabEngine === "fish-speech"
                    ) && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                      <div>
                        <label className="block text-xs font-medium text-[#1F1E1D] mb-1">
                          รุ่นโมเดล F5-TTS-THAI
                        </label>
                        <select
                          value={
                            settings.provider === "huggingface"
                              ? "v1"
                              : settings.modelVersion
                          }
                          disabled={settings.provider === "huggingface"}
                          onChange={(e) =>
                            onUpdateSettings({
                              modelVersion: e.target.value as F5ModelVersion,
                            })
                          }
                          className="w-full px-3 py-1.5 rounded-xl border border-[#DFDDD6] bg-[#FAF9F5] text-xs text-[#1F1E1D] focus:outline-none focus:border-[#1F1E1D] disabled:opacity-60"
                        >
                          <option value="v1">
                            {settings.provider === "huggingface"
                              ? "v1 — ใช้โมเดลไทย v1 อัตโนมัติบน Hugging Face"
                              : "v1 — เสียงธรรมชาติ โคลนโทนตัวละครดีที่สุด"}
                          </option>
                          <option value="v2">v2 — เน้นออกเสียงคำไทยยากๆ แม่นขึ้น (IPA)</option>
                        </select>
                      </div>

                      <div>
                        <div className="flex items-center justify-between text-xs font-medium text-[#1F1E1D] mb-1">
                          <span>ความเร็วเสียงพูด (Speed)</span>
                          <span>{settings.speed.toFixed(2)}x</span>
                        </div>
                        <input
                          type="range"
                          min={0.7}
                          max={1.2}
                          step={0.05}
                          value={settings.speed}
                          onChange={(e) =>
                            onUpdateSettings({ speed: Number(e.target.value) })
                          }
                          className="w-full accent-[#1F1E1D] cursor-pointer"
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* Persona Voice Assignment (Gemini vs Character Upload) */}
                {settings.provider === "gemini" ? (
                  <div className="pt-2 border-t border-[#ECEAE3] space-y-2">
                    <div className="text-xs font-medium text-[#1F1E1D]">
                      เลือกเสียง Gemini แยกตามบุคลิก AI
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div className="flex items-center justify-between gap-2 rounded-xl border border-[#ECEAE3] bg-[#FAF9F5] px-3 py-2">
                        <span className="text-xs font-medium text-[#1F1E1D] truncate">
                          เริ่มต้น (Default)
                        </span>
                        <select
                          value={settings.personaGeminiVoiceMap["default"] || ""}
                          onChange={(e) =>
                            onAssignPersonaGeminiVoice(
                              "default",
                              e.target.value as GeminiVoiceName | ""
                            )
                          }
                          className="max-w-[160px] px-2 py-1 rounded-lg border border-[#DFDDD6] bg-white text-xs text-[#1F1E1D]"
                        >
                          <option value="">ใช้เสียงหลัก ({settings.geminiVoice})</option>
                          <optgroup label="เสียงผู้หญิง (14)">
                            {FEMALE_GEMINI_VOICES.map((opt) => (
                              <option key={opt.id} value={opt.id}>
                                {opt.label}
                              </option>
                            ))}
                          </optgroup>
                          <optgroup label="เสียงผู้ชาย (16)">
                            {MALE_GEMINI_VOICES.map((opt) => (
                              <option key={opt.id} value={opt.id}>
                                {opt.label}
                              </option>
                            ))}
                          </optgroup>
                        </select>
                      </div>

                      {personas.map((p) => (
                        <div
                          key={p.id}
                          className="flex items-center justify-between gap-2 rounded-xl border border-[#ECEAE3] bg-[#FAF9F5] px-3 py-2"
                        >
                          <span className="text-xs font-medium text-[#1F1E1D] truncate">
                            {p.name}
                          </span>
                          <select
                            value={settings.personaGeminiVoiceMap[p.id] || ""}
                            onChange={(e) =>
                              onAssignPersonaGeminiVoice(
                                p.id,
                                e.target.value as GeminiVoiceName | ""
                              )
                            }
                            className="max-w-[160px] px-2 py-1 rounded-lg border border-[#DFDDD6] bg-white text-xs text-[#1F1E1D]"
                          >
                            <option value="">ใช้เสียงหลัก ({settings.geminiVoice})</option>
                            <optgroup label="เสียงผู้หญิง (14)">
                              {FEMALE_GEMINI_VOICES.map((opt) => (
                                <option key={opt.id} value={opt.id}>
                                  {opt.label}
                                </option>
                              ))}
                            </optgroup>
                            <optgroup label="เสียงผู้ชาย (16)">
                              {MALE_GEMINI_VOICES.map((opt) => (
                                <option key={opt.id} value={opt.id}>
                                  {opt.label}
                                </option>
                              ))}
                            </optgroup>
                          </select>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  voices.length > 0 && (
                    <div className="pt-2 border-t border-[#ECEAE3] space-y-2">
                      <div className="text-xs font-medium text-[#1F1E1D]">
                        เลือกเสียงตัวละครแยกตามบุคลิก AI
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div className="flex items-center justify-between gap-2 rounded-xl border border-[#ECEAE3] bg-[#FAF9F5] px-3 py-2">
                          <span className="text-xs font-medium text-[#1F1E1D] truncate">
                            เริ่มต้น (Default)
                          </span>
                          <select
                            value={settings.personaVoiceMap["default"] || ""}
                            onChange={(e) =>
                              onAssignPersonaVoice("default", e.target.value)
                            }
                            className="max-w-[140px] px-2 py-1 rounded-lg border border-[#DFDDD6] bg-white text-xs text-[#1F1E1D]"
                          >
                            <option value="">ใช้เสียงหลัก</option>
                            {voices.map((v) => (
                              <option key={v.id} value={v.id}>
                                {v.name}
                              </option>
                            ))}
                          </select>
                        </div>

                        {personas.map((p) => (
                          <div
                            key={p.id}
                            className="flex items-center justify-between gap-2 rounded-xl border border-[#ECEAE3] bg-[#FAF9F5] px-3 py-2"
                          >
                            <span className="text-xs font-medium text-[#1F1E1D] truncate">
                              {p.name}
                            </span>
                            <select
                              value={settings.personaVoiceMap[p.id] || ""}
                              onChange={(e) =>
                                onAssignPersonaVoice(p.id, e.target.value)
                              }
                              className="max-w-[140px] px-2 py-1 rounded-lg border border-[#DFDDD6] bg-white text-xs text-[#1F1E1D]"
                            >
                              <option value="">ใช้เสียงหลัก</option>
                              {voices.map((v) => (
                                <option key={v.id} value={v.id}>
                                  {v.name}
                                </option>
                              ))}
                            </select>
                          </div>
                        ))}
                      </div>
                    </div>
                  )
                )}
              </section>
            </>
          ) : (
            /* Tab 2: Google Colab Copy-Paste Code */
            <div className="space-y-4">
              {/* Engine Selector for Colab Tab */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setColabTabEngine("f5-tts-th");
                    setCopiedCell(null);
                  }}
                  className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                    colabTabEngine === "f5-tts-th"
                      ? "border-[#1F1E1D] bg-white"
                      : "border-[#E5E3DC] bg-white/60 hover:bg-white"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#1F1E1D]">
                      F5-TTS-THAI (ภาษาไทย)
                    </span>
                    {colabTabEngine === "f5-tts-th" && (
                      <span className="px-1.5 py-0.5 rounded bg-[#1F1E1D] text-white text-[10px] font-medium">
                        กำลังดูอยู่
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-[#6B6A65] mt-1">
                    โคลนเสียงพูดภาษาไทยและวรรณยุกต์ได้แม่นยำที่สุด
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setColabTabEngine("fish-speech");
                    setCopiedCell(null);
                  }}
                  className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                    colabTabEngine === "fish-speech"
                      ? "border-[#1F1E1D] bg-white"
                      : "border-[#E5E3DC] bg-white/60 hover:bg-white"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#1F1E1D]">
                      Fish Speech 1.5 (อังกฤษ / หลายภาษา)
                    </span>
                    {colabTabEngine === "fish-speech" && (
                      <span className="px-1.5 py-0.5 rounded bg-[#1F1E1D] text-white text-[10px] font-medium">
                        กำลังดูอยู่
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-[#6B6A65] mt-1">
                    โคลนเสียงพูดภาษาอังกฤษ ญี่ปุ่น จีน เกาหลี บน T4 GPU ได้คมชัดมาก
                  </p>
                </button>
              </div>

              <div className="rounded-2xl border border-[#E5E3DC] bg-white p-4 space-y-2">
                <h3 className="text-sm font-semibold text-[#1F1E1D]">
                  {colabTabEngine === "fish-speech"
                    ? "วิธีเปิด Fish Speech 1.5 ฟรีบน Google Colab (4 ขั้นตอน)"
                    : "วิธีเปิดเซิร์ฟเวอร์โคลนเสียงฟรีบน Google Colab (4 ขั้นตอน)"}
                </h3>
                <ol className="list-decimal list-inside space-y-1.5 text-xs text-[#4A4945] leading-relaxed">
                  <li>
                    เปิด <span className="font-semibold text-[#1F1E1D]">colab.research.google.com</span> แล้วกดสร้าง Notebook ใหม่
                  </li>
                  <li>
                    ไปที่เมนู <span className="font-semibold text-[#1F1E1D]">Runtime &gt; Change runtime type</span> แล้วเลือกเป็น{" "}
                    <span className="font-semibold text-[#1F1E1D]">T4 GPU</span> (หากรันแล้วยังขึ้น CPU ให้กด{" "}
                    <span className="font-semibold text-[#1F1E1D]">Runtime &gt; Disconnect and delete runtime</span> แล้วเชื่อมต่อใหม่)
                  </li>
                  <li>
                    ก๊อปปี้ <span className="font-semibold text-[#1F1E1D]">Cell 1</span> ด้านล่างไปวางแล้วกดปุ่ม Play รอติดตั้งและโหลดโมเดล (~2-3 นาที)
                  </li>
                  <li>
                    เพิ่มช่องโค้ดใหม่ ก๊อปปี้ <span className="font-semibold text-[#1F1E1D]">Cell 2</span> ไปวางแล้วกด Play พอรอโหลดเสร็จจะได้ลิงก์{" "}
                    <span className="font-mono text-[#1F1E1D]">https://....trycloudflare.com</span> ให้นำมาวางในแท็บตั้งค่า (โหมด Colab T4 GPU)
                  </li>
                </ol>
              </div>

              {/* Cell 1 */}
              <div className="rounded-2xl border border-[#E5E3DC] bg-white overflow-hidden">
                <div className="px-4 py-2.5 border-b border-[#ECEAE3] bg-[#F5F3EC] flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#1F1E1D]">
                    {colabTabEngine === "fish-speech"
                      ? "Cell 1: ติดตั้ง Fish Speech 1.5"
                      : "Cell 1: ติดตั้ง F5-TTS-THAI"}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      handleCopyCell(
                        1,
                        colabTabEngine === "fish-speech"
                          ? FISH_SPEECH_CELL_1_INSTALL
                          : COLAB_CELL_1_INSTALL
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-[#DFDDD6] hover:bg-[#EFECE4] text-xs font-medium text-[#1F1E1D] cursor-pointer"
                  >
                    {copiedCell === 1 ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>คัดลอกแล้ว</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>คัดลอก Cell 1</span>
                      </>
                    )}
                  </button>
                </div>
                <pre className="p-3.5 text-[11px] font-mono text-[#1F1E1D] overflow-x-auto leading-relaxed bg-[#FAF9F5]">
                  {colabTabEngine === "fish-speech"
                    ? FISH_SPEECH_CELL_1_INSTALL
                    : COLAB_CELL_1_INSTALL}
                </pre>
              </div>

              {/* Cell 2 */}
              <div className="rounded-2xl border border-[#E5E3DC] bg-white overflow-hidden">
                <div className="px-4 py-2.5 border-b border-[#ECEAE3] bg-[#F5F3EC] flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#1F1E1D]">
                    {colabTabEngine === "fish-speech"
                      ? "Cell 2: เปิดเซิร์ฟเวอร์ Fish Speech 1.5 และแจกลิงก์"
                      : "Cell 2: เปิดเซิร์ฟเวอร์พากย์เสียงและแจกลิงก์"}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      handleCopyCell(
                        2,
                        colabTabEngine === "fish-speech"
                          ? FISH_SPEECH_CELL_2_SERVER
                          : COLAB_CELL_2_SERVER
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-[#DFDDD6] hover:bg-[#EFECE4] text-xs font-medium text-[#1F1E1D] cursor-pointer"
                  >
                    {copiedCell === 2 ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>คัดลอกแล้ว</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>คัดลอก Cell 2</span>
                      </>
                    )}
                  </button>
                </div>
                <pre className="p-3.5 text-[11px] font-mono text-[#1F1E1D] overflow-x-auto max-h-72 leading-relaxed bg-[#FAF9F5]">
                  {colabTabEngine === "fish-speech"
                    ? FISH_SPEECH_CELL_2_SERVER
                    : COLAB_CELL_2_SERVER}
                </pre>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
