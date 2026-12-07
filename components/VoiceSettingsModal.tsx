"use client";

import React, { useState } from "react";
import {
  X,
  Volume2,
  Play,
  Square,
  Loader2,
  Check,
  Sparkles,
  UserCog,
  ShieldCheck,
  UserPlus,
  Trash2,
  AlertCircle,
  CheckCircle2,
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
import type {
  GrantVoiceAccessResult,
  VoiceAccessGrantRecord,
} from "@/lib/firestore-voice-access";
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
  isVoiceAdmin?: boolean;
  grantedVoiceUsers?: VoiceAccessGrantRecord[];
  onGrantVoiceEmail?: (email: string) => Promise<GrantVoiceAccessResult>;
  onRevokeVoiceAccess?: (uid: string) => Promise<void>;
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
  isVoiceAdmin = false,
  grantedVoiceUsers = [],
  onGrantVoiceEmail,
  onRevokeVoiceAccess,
}: VoiceSettingsModalProps) {
  const { language } = useLanguage();
  const isEn = language === "en";

  const [grantEmailInput, setGrantEmailInput] = useState<string>("");
  const [isGrantSubmitting, setIsGrantSubmitting] = useState<boolean>(false);
  const [revokingUid, setRevokingUid] = useState<string | null>(null);
  const [adminFeedback, setAdminFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const handleGrantSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onGrantVoiceEmail || isGrantSubmitting) return;
    const trimmed = grantEmailInput.trim();
    if (!trimmed) return;

    setIsGrantSubmitting(true);
    setAdminFeedback(null);

    try {
      const result = await onGrantVoiceEmail(trimmed);
      if (result.ok) {
        setGrantEmailInput("");
        const label = result.grantedUser.displayName
          ? `${result.grantedUser.displayName} (${result.grantedUser.email})`
          : result.grantedUser.email;
        setAdminFeedback({
          type: "success",
          text: result.alreadyEnabled
            ? isEn
              ? `${label} already has Gemini voice dubbing access.`
              : `${label} มีสิทธิ์ใช้งานระบบพากย์เสียงอยู่แล้ว`
            : isEn
              ? `Unlocked Gemini voice dubbing for ${label}.`
              : `ปลดล็อกสิทธิ์ระบบพากย์เสียงให้ ${label} เรียบร้อยแล้ว`,
        });
      } else {
        const errorByReason: Record<
          Extract<GrantVoiceAccessResult, { ok: false }>["reason"],
          string
        > = {
          invalid_email: isEn
            ? "Please enter a valid email address."
            : "กรุณากรอกรูปแบบอีเมลให้ถูกต้อง",
          already_owner: isEn
            ? "This owner email already has full voice access."
            : "อีเมลเจ้าของระบบนี้มีสิทธิ์ใช้งานพากย์เสียงอยู่แล้ว",
          not_found: isEn
            ? "No Firebase user found for this email. They must sign in to QuizCraft with Google at least once first."
            : "ไม่พบผู้ใช้นี้ในระบบ Firebase (ผู้ใช้ต้องเคยเข้าสู่ระบบ QuizCraft ด้วย Google อย่างน้อย 1 ครั้งก่อน)",
          unauthorized: isEn
            ? "Only the authorized owner accounts can grant voice access."
            : "เฉพาะบัญชีเจ้าของระบบที่กำหนดเท่านั้นที่สามารถปลดล็อกสิทธิ์ได้",
        };
        setAdminFeedback({
          type: "error",
          text: errorByReason[result.reason],
        });
      }
    } catch {
      setAdminFeedback({
        type: "error",
        text: isEn
          ? "Could not unlock this email right now. Please try again."
          : "ไม่สามารถปลดล็อกสิทธิ์ได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง",
      });
    } finally {
      setIsGrantSubmitting(false);
    }
  };

  const handleRevoke = async (grant: VoiceAccessGrantRecord) => {
    if (!onRevokeVoiceAccess || revokingUid) return;
    setRevokingUid(grant.uid);
    setAdminFeedback(null);
    try {
      await onRevokeVoiceAccess(grant.uid);
      setAdminFeedback({
        type: "success",
        text: isEn
          ? `Revoked voice access for ${grant.email}.`
          : `ถอนสิทธิ์พากย์เสียงของ ${grant.email} เรียบร้อยแล้ว`,
      });
    } catch {
      setAdminFeedback({
        type: "error",
        text: isEn
          ? "Could not revoke access right now. Please try again."
          : "ไม่สามารถถอนสิทธิ์ได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง",
      });
    } finally {
      setRevokingUid(null);
    }
  };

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

              {/* Admin-only Voice Access Management */}
              {isVoiceAdmin && (
                <div className="space-y-2.5 pt-2 border-t border-[#ECEAE3]">
                  <div className="flex items-start gap-2">
                    <ShieldCheck className="w-4 h-4 text-[#1F1E1D] mt-0.5 shrink-0" />
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold text-[#1F1E1D]">
                        {isEn
                          ? "Voice Access Management (Admin)"
                          : "จัดการสิทธิ์ผู้ใช้งานพากย์เสียง (Admin)"}
                      </h3>
                      <p className="text-xs text-[#6B6A65]">
                        {isEn
                          ? "Enter the email of an existing Firebase user who has signed in to QuizCraft to unlock Gemini voice dubbing for them."
                          : "กรอกอีเมลของผู้ใช้ที่มีบัญชีในระบบ Firebase แล้ว (เคยเข้าสู่ระบบด้วย Google อย่างน้อย 1 ครั้ง) เพื่อปลดล็อกระบบพากย์เสียงให้ใช้งานได้ทันที"}
                      </p>
                    </div>
                  </div>

                  <div className="rounded-2xl border border-[#E5E3DC] bg-white p-3.5 space-y-3">
                    <form
                      onSubmit={(e) => void handleGrantSubmit(e)}
                      className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2"
                    >
                      <input
                        type="email"
                        value={grantEmailInput}
                        onChange={(e) => setGrantEmailInput(e.target.value)}
                        placeholder={
                          isEn
                            ? "user@gmail.com"
                            : "กรอกอีเมลผู้ใช้ใน Firebase เช่น user@gmail.com"
                        }
                        disabled={isGrantSubmitting}
                        aria-label={
                          isEn
                            ? "Firebase user email to unlock voice dubbing"
                            : "อีเมลผู้ใช้ Firebase ที่ต้องการปลดล็อกสิทธิ์พากย์เสียง"
                        }
                        className="flex-1 min-w-0 rounded-xl border border-[#E2DFD7] bg-[#FAF9F5] px-3 py-2 text-xs sm:text-sm text-[#1F1E1D] placeholder:text-[#8C8A84] outline-hidden focus:border-[#1F1E1D]"
                      />
                      <button
                        type="submit"
                        disabled={
                          isGrantSubmitting || !grantEmailInput.trim()
                        }
                        className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1F1E1D] text-white text-xs sm:text-sm font-medium hover:bg-[#343230] disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer shrink-0"
                      >
                        {isGrantSubmitting ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <UserPlus className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {isGrantSubmitting
                            ? isEn
                              ? "Unlocking..."
                              : "กำลังปลดล็อก..."
                            : isEn
                              ? "Unlock Voice"
                              : "ปลดล็อกสิทธิ์"}
                        </span>
                      </button>
                    </form>

                    {adminFeedback && (
                      <div
                        className={`rounded-xl border px-3 py-2 text-xs flex items-start gap-2 ${
                          adminFeedback.type === "success"
                            ? "border-[#CFCBC2] bg-[#F5F3EC] text-[#1F1E1D]"
                            : "border-[#D6C7C4] bg-[#FAF4F3] text-[#7A2E26]"
                        }`}
                      >
                        {adminFeedback.type === "success" ? (
                          <CheckCircle2 className="w-3.5 h-3.5 mt-0.5 shrink-0 text-[#1F1E1D]" />
                        ) : (
                          <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0 text-[#7A2E26]" />
                        )}
                        <span className="leading-snug">{adminFeedback.text}</span>
                      </div>
                    )}

                    <div className="pt-1 border-t border-[#ECEAE3]">
                      <div className="text-[11px] font-medium text-[#6B6A65] mb-2">
                        {isEn
                          ? `Unlocked Firebase Users (${grantedVoiceUsers.length})`
                          : `บัญชีที่ได้รับสิทธิ์พากย์เสียงแล้ว (${grantedVoiceUsers.length})`}
                      </div>

                      {grantedVoiceUsers.length === 0 ? (
                        <div className="text-xs text-[#8C8A84] py-1">
                          {isEn
                            ? "No additional Firebase users unlocked yet."
                            : "ยังไม่มีบัญชีผู้ใช้เพิ่มเติมที่ถูกปลดล็อก"}
                        </div>
                      ) : (
                        <div className="divide-y divide-[#ECEAE3] max-h-48 overflow-y-auto">
                          {grantedVoiceUsers.map((grant) => {
                            const isRevoking = revokingUid === grant.uid;
                            return (
                              <div
                                key={grant.uid}
                                className="py-2 flex items-center justify-between gap-2.5"
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="text-xs font-medium text-[#1F1E1D] truncate">
                                    {grant.displayName || grant.email}
                                  </div>
                                  <div className="text-[11px] text-[#6B6A65] truncate">
                                    {grant.email}
                                    {grant.grantedByEmail
                                      ? isEn
                                        ? ` · by ${grant.grantedByEmail}`
                                        : ` · อนุมัติโดย ${grant.grantedByEmail}`
                                      : ""}
                                  </div>
                                </div>

                                <button
                                  type="button"
                                  disabled={Boolean(revokingUid)}
                                  onClick={() => void handleRevoke(grant)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#E2DFD7] bg-[#FAF9F5] text-[11px] font-medium text-[#1F1E1D] hover:bg-[#EFECE4] disabled:opacity-50 cursor-pointer shrink-0"
                                >
                                  {isRevoking ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Trash2 className="w-3 h-3" />
                                  )}
                                  <span>
                                    {isEn ? "Revoke" : "ถอนสิทธิ์"}
                                  </span>
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}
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
