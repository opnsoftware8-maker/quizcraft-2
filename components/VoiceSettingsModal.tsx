"use client";

import React from "react";
import {
  X,
  Volume2,
  Play,
  Square,
  Loader2,
  Check,
  Sparkles,
  UserCog,
  Key,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useLanguage } from "@/lib/language-context";
import type { AiPersona } from "@/lib/firestore-personas";
import {
  GEMINI_VOICE_OPTIONS,
  GeminiVoiceName,
  VoiceDubbingSettings,
} from "@/lib/voice-storage";
import type { PendingVoiceAudio } from "@/hooks/useVoiceDubbing";
import { PersonaAvatar } from "@/components/PersonaAvatarIcon";

interface VoiceSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: VoiceDubbingSettings;
  personas: AiPersona[];
  loadingMessageId: string | null;
  playingMessageId: string | null;
  pendingAudio: PendingVoiceAudio | null;
  voiceError: string | null;
  onClearVoiceError: () => void;
  onUpdateSettings: (patch: Partial<VoiceDubbingSettings>) => void;
  onAssignPersonaGeminiVoice: (
    personaId: string,
    voiceName: GeminiVoiceName | ""
  ) => void;
  onTestVoice: (voiceName?: GeminiVoiceName) => Promise<unknown>;
  onPlayPendingAudio: () => Promise<void>;
  onStopPlayback: () => void;
  hasCustomApiKey: boolean;
  onOpenApiKeyModal: () => void;
}

export function VoiceSettingsModal({
  isOpen,
  onClose,
  settings,
  personas,
  loadingMessageId,
  playingMessageId,
  pendingAudio,
  voiceError,
  onClearVoiceError,
  onUpdateSettings,
  onAssignPersonaGeminiVoice,
  onTestVoice,
  onPlayPendingAudio,
  onStopPlayback,
  hasCustomApiKey,
  onOpenApiKeyModal,
}: VoiceSettingsModalProps) {
  const { language } = useLanguage();
  const isEn = language === "en";

  const isTestingDefault =
    loadingMessageId?.startsWith("__voice_test_") ||
    playingMessageId?.startsWith("__voice_test_");

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={onClose}
            className="fixed inset-0 bg-[#1F1E1D]/35 backdrop-blur-[2px]"
          />

          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="voice-settings-modal-title"
            initial={{ opacity: 0, scale: 0.97, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 8 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 w-full max-w-xl max-h-[88dvh] flex flex-col rounded-3xl bg-[#FAF9F5] border border-[#E5E3DC] shadow-2xl overflow-hidden text-[#1F1E1D]"
          >
            {/* Header */}
            <div className="px-5 py-4 border-b border-[#ECEAE3] flex items-center justify-between gap-3 shrink-0 bg-white/70">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-[#EFECE4] border border-[#E2DFD7] flex items-center justify-center shrink-0">
                  <Volume2 className="w-4.5 h-4.5 text-[#1F1E1D]" />
                </div>
                <div className="min-w-0">
                  <h2
                    id="voice-settings-modal-title"
                    className="text-base font-semibold text-[#1F1E1D] truncate"
                  >
                    {isEn ? "Gemini AI Voice Dubbing" : "เสียงพากย์ AI (Gemini)"}
                  </h2>
                  <p className="text-xs text-[#6B6A65] truncate">
                    {isEn
                      ? "Powered by Gemini TTS for Thai & English replies"
                      : "พากย์เสียงคำตอบภาษาไทยและอังกฤษด้วย Gemini TTS"}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={onClose}
                aria-label={isEn ? "Close" : "ปิดหน้าต่าง"}
                className="p-2 rounded-xl text-[#6B6A65] hover:text-[#1F1E1D] hover:bg-[#EFECE4] transition-colors cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {/* Custom API Key Requirement Notice */}
              <div className="rounded-2xl border border-[#DFDDD6] bg-white p-3.5 flex flex-wrap items-center justify-between gap-3 shadow-2xs">
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <div className="w-8 h-8 rounded-xl bg-[#EFECE4] border border-[#E2DFD7] flex items-center justify-center shrink-0">
                    <Key className="w-4 h-4 text-[#1F1E1D]" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs sm:text-sm font-semibold text-[#1F1E1D]">
                      {hasCustomApiKey
                        ? isEn
                          ? "Using your personal Gemini API Key"
                          : "กำลังใช้งานด้วย Gemini API Key ส่วนตัว"
                        : isEn
                          ? "Personal Custom API Key Required"
                          : "ต้องใช้ Gemini API Key ส่วนตัวของคุณเท่านั้น"}
                    </div>
                    <p className="text-[11px] text-[#6B6A65] leading-snug mt-0.5">
                      {hasCustomApiKey
                        ? isEn
                          ? "Voice synthesis uses the custom key saved in your browser."
                          : "ระบบพากย์เสียงจะใช้โควตาจากคีย์ส่วนตัวที่คุณตั้งค่าไว้เท่านั้น"
                        : isEn
                          ? "Voice dubbing is open to everyone using your own Gemini API Key only (system key is not used)."
                          : "ระบบพากย์เสียงเปิดให้ทุกคนใช้งานได้โดยต้องกรอกคีย์ส่วนตัวของคุณเองเท่านั้น (จะไม่ใช้คีย์กลางของระบบ)"}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onOpenApiKeyModal}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#1F1E1D] text-white text-xs font-medium hover:bg-[#343230] transition-colors cursor-pointer shrink-0"
                >
                  <Key className="w-3.5 h-3.5" />
                  <span>
                    {hasCustomApiKey
                      ? isEn
                        ? "Edit Key"
                        : "แก้ไขคีย์"
                      : isEn
                        ? "Set API Key"
                        : "ใส่ API Key"}
                  </span>
                </button>
              </div>

              {/* Error or Pending Playback Alert */}
              {(voiceError || pendingAudio) && (
                <div className="rounded-2xl border border-[#DFDDD6] bg-white p-3.5 text-xs flex flex-wrap items-center justify-between gap-2 shadow-2xs">
                  <span className="text-[#1F1E1D] flex-1 min-w-0">
                    {voiceError ||
                      (isEn
                        ? "Voice clip ready to play"
                        : "สร้างเสียงพากย์พร้อมเล่นแล้ว")}
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    {pendingAudio && (
                      <button
                        type="button"
                        onClick={() => void onPlayPendingAudio()}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#1F1E1D] text-white font-medium cursor-pointer"
                      >
                        <Play className="w-3 h-3" />
                        <span>{isEn ? "Play" : "เล่นเสียง"}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        onClearVoiceError();
                        if (pendingAudio) onStopPlayback();
                      }}
                      className="px-2 py-1 rounded-lg text-[#6B6A65] hover:bg-[#EFECE4] hover:text-[#1F1E1D] cursor-pointer"
                    >
                      {isEn ? "Dismiss" : "ปิด"}
                    </button>
                  </div>
                </div>
              )}

              {/* Auto-Play & Style Preferences */}
              <div className="rounded-2xl border border-[#E5E3DC] bg-white p-4 space-y-4">
                <label className="flex items-start justify-between gap-3 cursor-pointer">
                  <div className="space-y-0.5">
                    <div className="text-sm font-medium text-[#1F1E1D]">
                      {isEn
                        ? "Auto-play voice after AI finishes"
                        : "พากย์เสียงอัตโนมัติหลัง AI ตอบเสร็จ"}
                    </div>
                    <div className="text-xs text-[#6B6A65]">
                      {isEn
                        ? "Automatically read new assistant responses aloud using Gemini."
                        : "อ่านออกเสียงคำตอบใหม่ของ AI โดยอัตโนมัติทันทีที่ตอบจบ"}
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.autoPlayThai}
                    onChange={(e) =>
                      onUpdateSettings({ autoPlayThai: e.target.checked })
                    }
                    className="mt-1 h-4 w-4 accent-[#1F1E1D] rounded cursor-pointer shrink-0"
                  />
                </label>

                <div className="pt-3 border-t border-[#ECEAE3] flex items-start justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="text-sm font-medium text-[#1F1E1D] flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-[#6B6A65]" />
                      <span>
                        {isEn
                          ? "Adapt tone to active persona"
                          : "ปรับน้ำเสียงตามบุคลิกที่เลือก"}
                      </span>
                    </div>
                    <div className="text-xs text-[#6B6A65]">
                      {isEn
                        ? "Match speaking style to your character's personality description."
                        : "ให้ Gemini ปรับอารมณ์และจังหวะการพูดตามบุคลิกของตัวละคร"}
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.speakingStyleMode === "auto"}
                    onChange={(e) =>
                      onUpdateSettings({
                        speakingStyleMode: e.target.checked ? "auto" : "neutral",
                      })
                    }
                    className="mt-1 h-4 w-4 accent-[#1F1E1D] rounded cursor-pointer shrink-0"
                  />
                </div>
              </div>

              {/* Default Gemini Voice Picker */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-[#1F1E1D]">
                      {isEn ? "Default Gemini Voice" : "เสียงเริ่มต้นของ Gemini"}
                    </h3>
                    <p className="text-xs text-[#6B6A65]">
                      {isEn
                        ? "Select the primary voice used when chatting."
                        : "เลือกโทนเสียงหลักสำหรับใช้อ่านคำตอบในแชท"}
                    </p>
                  </div>

                  {isTestingDefault && (
                    <button
                      type="button"
                      onClick={onStopPlayback}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#1F1E1D] text-white text-xs font-medium cursor-pointer"
                    >
                      <Square className="w-3 h-3" />
                      <span>{isEn ? "Stop" : "หยุด"}</span>
                    </button>
                  )}
                </div>

                <div className="space-y-2">
                  {GEMINI_VOICE_OPTIONS.map((opt) => {
                    const isSelected = settings.geminiVoice === opt.id;
                    const testId = `__voice_test_${opt.id}__`;
                    const isRowLoading = loadingMessageId === testId;
                    const isRowPlaying = playingMessageId === testId;

                    return (
                      <div
                        key={opt.id}
                        className={`flex items-center justify-between gap-3 rounded-2xl border px-3.5 py-2.5 transition-colors ${
                          isSelected
                            ? "bg-[#EFECE4] border-[#1F1E1D]/30"
                            : "bg-white border-[#E5E3DC] hover:border-[#CFCBC2]"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateSettings({ geminiVoice: opt.id })
                          }
                          className="flex-1 min-w-0 text-left flex items-start gap-2.5 cursor-pointer"
                        >
                          <span
                            className={`mt-0.5 w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                              isSelected
                                ? "bg-[#1F1E1D] border-[#1F1E1D] text-white"
                                : "border-[#CFCBC2] bg-white"
                            }`}
                          >
                            {isSelected && <Check className="w-2.5 h-2.5" />}
                          </span>
                          <div className="min-w-0">
                            <div className="text-xs sm:text-sm font-medium text-[#1F1E1D]">
                              {isEn ? opt.labelEn : opt.labelTh}
                            </div>
                            <div className="text-[11px] text-[#6B6A65] leading-snug">
                              {isEn ? opt.descEn : opt.descTh}
                            </div>
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => void onTestVoice(opt.id)}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-medium transition-colors cursor-pointer shrink-0 ${
                            isRowPlaying || isRowLoading
                              ? "bg-[#1F1E1D] text-white"
                              : "bg-[#FAF9F5] border border-[#E2DFD7] text-[#1F1E1D] hover:bg-[#EFECE4]"
                          }`}
                        >
                          {isRowLoading ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : isRowPlaying ? (
                            <Square className="w-3.5 h-3.5" />
                          ) : (
                            <Play className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {isRowLoading
                              ? isEn
                                ? "Loading..."
                                : "กำลังสร้าง..."
                              : isRowPlaying
                                ? isEn
                                  ? "Stop"
                                  : "หยุด"
                                : isEn
                                  ? "Test"
                                  : "ทดลองฟัง"}
                          </span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Per-Persona Voice Assignment */}
              <div className="space-y-2.5">
                <div className="flex items-center gap-1.5">
                  <UserCog className="w-4 h-4 text-[#6B6A65]" />
                  <h3 className="text-sm font-semibold text-[#1F1E1D]">
                    {isEn
                      ? "Voice per Persona (Optional)"
                      : "กำหนดเสียงเฉพาะแต่ละบุคลิก (ไม่บังคับ)"}
                  </h3>
                </div>

                <div className="rounded-2xl border border-[#E5E3DC] bg-white divide-y divide-[#ECEAE3]">
                  {/* Default Persona */}
                  <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <PersonaAvatar
                        alt={isEn ? "Default" : "เริ่มต้น"}
                        sizeClass="w-7 h-7"
                      />
                      <span className="text-xs sm:text-sm font-medium text-[#1F1E1D] truncate">
                        {isEn ? "Default AI" : "เริ่มต้น"}
                      </span>
                    </div>
                    <select
                      value={settings.personaGeminiVoiceMap["default"] || ""}
                      onChange={(e) =>
                        onAssignPersonaGeminiVoice(
                          "default",
                          (e.target.value as GeminiVoiceName | "") || ""
                        )
                      }
                      aria-label={isEn ? "Default AI voice" : "เสียงสำหรับบุคลิกเริ่มต้น"}
                      className="rounded-xl border border-[#E2DFD7] bg-[#FAF9F5] px-2.5 py-1.5 text-xs text-[#1F1E1D] outline-hidden cursor-pointer"
                    >
                      <option value="">
                        {isEn
                          ? `Use Default (${settings.geminiVoice})`
                          : `ใช้ค่าเริ่มต้น (${settings.geminiVoice})`}
                      </option>
                      {GEMINI_VOICE_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.id}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Custom Personas */}
                  {personas.map((persona) => (
                    <div
                      key={persona.id}
                      className="px-3.5 py-2.5 flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <PersonaAvatar
                          profileImage={persona.profileImage}
                          alt={persona.name}
                          sizeClass="w-7 h-7"
                        />
                        <span className="text-xs sm:text-sm font-medium text-[#1F1E1D] truncate">
                          {persona.name}
                        </span>
                      </div>
                      <select
                        value={
                          settings.personaGeminiVoiceMap[persona.id] || ""
                        }
                        onChange={(e) =>
                          onAssignPersonaGeminiVoice(
                            persona.id,
                            (e.target.value as GeminiVoiceName | "") || ""
                          )
                        }
                        aria-label={`Voice for ${persona.name}`}
                        className="rounded-xl border border-[#E2DFD7] bg-[#FAF9F5] px-2.5 py-1.5 text-xs text-[#1F1E1D] outline-hidden cursor-pointer"
                      >
                        <option value="">
                          {isEn
                            ? `Use Default (${settings.geminiVoice})`
                            : `ใช้ค่าเริ่มต้น (${settings.geminiVoice})`}
                        </option>
                        {GEMINI_VOICE_OPTIONS.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.id}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className="px-5 py-3.5 border-t border-[#ECEAE3] bg-white/70 flex items-center justify-end shrink-0">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl bg-[#1F1E1D] text-white text-xs sm:text-sm font-medium hover:bg-[#343230] transition-colors cursor-pointer"
              >
                {isEn ? "Done" : "เสร็จสิ้น"}
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
