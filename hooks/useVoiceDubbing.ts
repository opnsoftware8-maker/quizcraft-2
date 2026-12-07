"use client";

import { useState, useRef, useCallback, useEffect } from "react";
import { auth } from "@/lib/firebase";
import {
  getCustomApiHeaders,
  getStoredCustomApiKey,
  isValidGeminiApiKeyFormat,
} from "@/lib/custom-key";
import {
  DEFAULT_VOICE_SETTINGS,
  GeminiVoiceName,
  VoiceDubbingSettings,
  loadVoiceSettings,
  prepareTextForGeminiSpeech,
  resolveGeminiVoiceForPersona,
  saveVoiceSettings,
} from "@/lib/voice-storage";

export interface PendingVoiceAudio {
  messageId: string;
  objectUrl: string;
  label: string;
}

interface UseVoiceDubbingOptions {
  enabled: boolean;
  customApiKey?: string | null;
}

function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = window.atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType || "audio/wav" });
}

export function useVoiceDubbing({
  enabled,
  customApiKey,
}: UseVoiceDubbingOptions) {
  const [settings, setSettings] = useState<VoiceDubbingSettings>(() =>
    typeof window !== "undefined" ? loadVoiceSettings() : DEFAULT_VOICE_SETTINGS
  );
  const [loadingMessageId, setLoadingMessageId] = useState<string | null>(null);
  const [playingMessageId, setPlayingMessageId] = useState<string | null>(null);
  const [pendingAudio, setPendingAudio] = useState<PendingVoiceAudio | null>(
    null
  );
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const activeObjectUrlRef = useRef<string | null>(null);
  const pendingObjectUrlRef = useRef<string | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const audioCacheRef = useRef<Map<string, Blob>>(new Map());
  const settingsRef = useRef<VoiceDubbingSettings>(settings);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  const revokeActiveUrl = useCallback(() => {
    if (activeObjectUrlRef.current) {
      URL.revokeObjectURL(activeObjectUrlRef.current);
      activeObjectUrlRef.current = null;
    }
  }, []);

  const clearPendingAudio = useCallback(() => {
    if (pendingObjectUrlRef.current) {
      URL.revokeObjectURL(pendingObjectUrlRef.current);
      pendingObjectUrlRef.current = null;
    }
    setPendingAudio(null);
  }, []);

  const stopPlayback = useCallback(() => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.onended = null;
      audioRef.current.onerror = null;
      audioRef.current.src = "";
      audioRef.current = null;
    }
    revokeActiveUrl();
    clearPendingAudio();
    setLoadingMessageId(null);
    setPlayingMessageId(null);
  }, [clearPendingAudio, revokeActiveUrl]);

  useEffect(() => {
    if (!enabled) {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.onended = null;
        audioRef.current.onerror = null;
        audioRef.current.src = "";
        audioRef.current = null;
      }
      revokeActiveUrl();
    }
  }, [enabled, revokeActiveUrl]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.src = "";
      }
      if (activeObjectUrlRef.current) {
        URL.revokeObjectURL(activeObjectUrlRef.current);
      }
      if (pendingObjectUrlRef.current) {
        URL.revokeObjectURL(pendingObjectUrlRef.current);
      }
    };
  }, []);

  const updateSettings = useCallback(
    (patch: Partial<VoiceDubbingSettings>) => {
      setSettings((prev) => {
        const next: VoiceDubbingSettings = { ...prev, ...patch };
        saveVoiceSettings(next);
        settingsRef.current = next;
        return next;
      });
    },
    []
  );

  const assignGeminiVoiceToPersona = useCallback(
    (personaId: string, voiceName: GeminiVoiceName | "") => {
      const key = personaId.trim() || "default";
      setSettings((prev) => {
        const nextMap = { ...prev.personaGeminiVoiceMap };
        if (!voiceName) {
          delete nextMap[key];
        } else {
          nextMap[key] = voiceName;
        }
        const next: VoiceDubbingSettings = {
          ...prev,
          personaGeminiVoiceMap: nextMap,
        };
        saveVoiceSettings(next);
        settingsRef.current = next;
        return next;
      });
    },
    []
  );

  const clearVoiceError = useCallback(() => {
    setVoiceError(null);
  }, []);

  const playBlobForMessage = useCallback(
    async (messageId: string, blob: Blob, label: string) => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.onended = null;
        audioRef.current.onerror = null;
        audioRef.current = null;
      }
      revokeActiveUrl();
      clearPendingAudio();

      const objectUrl = URL.createObjectURL(blob);
      activeObjectUrlRef.current = objectUrl;

      const audio = new Audio(objectUrl);
      audioRef.current = audio;

      audio.onended = () => {
        if (audioRef.current === audio) {
          audioRef.current = null;
        }
        revokeActiveUrl();
        setPlayingMessageId((curr) => (curr === messageId ? null : curr));
      };

      audio.onerror = () => {
        if (audioRef.current === audio) {
          audioRef.current = null;
        }
        revokeActiveUrl();
        setPlayingMessageId((curr) => (curr === messageId ? null : curr));
        setVoiceError("ไม่สามารถเล่นไฟล์เสียงที่สร้างขึ้นได้");
      };

      try {
        setPlayingMessageId(messageId);
        await audio.play();
      } catch (playErr: unknown) {
        setPlayingMessageId(null);
        const name = (playErr as { name?: string })?.name || "";
        if (name === "NotAllowedError") {
          // Transfer ownership of objectUrl to pendingAudio banner
          activeObjectUrlRef.current = null;
          pendingObjectUrlRef.current = objectUrl;
          setPendingAudio({ messageId, objectUrl, label });
        } else {
          revokeActiveUrl();
          setVoiceError("ไม่สามารถเล่นเสียงอัตโนมัติได้ กรุณากดเล่นอีกครั้ง");
        }
      }
    },
    [clearPendingAudio, revokeActiveUrl]
  );

  const playPendingAudio = useCallback(async () => {
    const pending = pendingAudio;
    if (!pending) return;

    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.onended = null;
      audioRef.current.onerror = null;
      audioRef.current = null;
    }
    revokeActiveUrl();

    const objectUrl = pending.objectUrl;
    pendingObjectUrlRef.current = null;
    activeObjectUrlRef.current = objectUrl;
    setPendingAudio(null);

    const audio = new Audio(objectUrl);
    audioRef.current = audio;

    audio.onended = () => {
      if (audioRef.current === audio) {
        audioRef.current = null;
      }
      revokeActiveUrl();
      setPlayingMessageId((curr) => (curr === pending.messageId ? null : curr));
    };

    audio.onerror = () => {
      if (audioRef.current === audio) {
        audioRef.current = null;
      }
      revokeActiveUrl();
      setPlayingMessageId((curr) => (curr === pending.messageId ? null : curr));
      setVoiceError("ไม่สามารถเล่นไฟล์เสียงได้");
    };

    try {
      setPlayingMessageId(pending.messageId);
      await audio.play();
    } catch {
      setPlayingMessageId(null);
      revokeActiveUrl();
      setVoiceError("ไม่สามารถเล่นไฟล์เสียงได้");
    }
  }, [pendingAudio, revokeActiveUrl]);

  const synthesizeAndPlay = useCallback(
    async (params: {
      messageId: string;
      speechText: string;
      voiceName: GeminiVoiceName;
      personaDescription?: string;
      speakingStyleMode: "auto" | "neutral";
      label: string;
    }): Promise<{ ok: boolean; reason?: string }> => {
      if (!enabled) {
        return { ok: false, reason: "unauthorized" };
      }

      const activeCustomKey =
        (customApiKey && customApiKey.trim()) || getStoredCustomApiKey() || "";
      if (!activeCustomKey || !isValidGeminiApiKeyFormat(activeCustomKey)) {
        setVoiceError(
          "ระบบพากย์เสียงต้องใช้ Gemini API Key ส่วนตัวของคุณเองเท่านั้น กรุณาเพิ่มคีย์ที่เมนู Gemini API Key ก่อนใช้งาน"
        );
        return { ok: false, reason: "custom_key_required" };
      }

      const {
        messageId,
        speechText,
        voiceName,
        personaDescription,
        speakingStyleMode,
        label,
      } = params;

      const cacheKey = `${messageId}:${voiceName}:${speakingStyleMode}:${speechText.slice(0, 64)}`;
      const cachedBlob = audioCacheRef.current.get(cacheKey);
      if (cachedBlob) {
        await playBlobForMessage(messageId, cachedBlob, label);
        return { ok: true };
      }

      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      setVoiceError(null);
      setLoadingMessageId(messageId);

      try {
        const currentUser = auth.currentUser;
        if (!currentUser) {
          setVoiceError("กรุณาเข้าสู่ระบบด้วยบัญชี Google ก่อนใช้งานเสียงพากย์");
          return { ok: false, reason: "unauthenticated" };
        }

        const idToken = await currentUser.getIdToken();
        const res = await fetch("/api/tts-gemini", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${idToken}`,
            ...getCustomApiHeaders(activeCustomKey),
          },
          body: JSON.stringify({
            text: speechText,
            voiceName,
            personaDescription,
            speakingStyleMode,
            customApiKey: activeCustomKey,
          }),
          signal: controller.signal,
        });

        const data = (await res.json().catch(() => null)) as {
          audioBase64?: string;
          mimeType?: string;
          error?: string;
        } | null;

        if (!res.ok || !data?.audioBase64) {
          const msg =
            data?.error ||
            "ไม่สามารถสร้างเสียงพากย์จาก Gemini ได้ในขณะนี้";
          setVoiceError(msg);
          return { ok: false, reason: "api_error" };
        }

        const blob = base64ToBlob(
          data.audioBase64,
          data.mimeType || "audio/wav"
        );
        if (audioCacheRef.current.size > 20) {
          const oldestKey = audioCacheRef.current.keys().next().value;
          if (oldestKey) audioCacheRef.current.delete(oldestKey);
        }
        audioCacheRef.current.set(cacheKey, blob);

        if (controller.signal.aborted) {
          return { ok: false, reason: "aborted" };
        }

        setLoadingMessageId((curr) => (curr === messageId ? null : curr));
        await playBlobForMessage(messageId, blob, label);
        return { ok: true };
      } catch (err: unknown) {
        if ((err as { name?: string })?.name === "AbortError") {
          return { ok: false, reason: "aborted" };
        }
        setVoiceError(
          (err as Error)?.message ||
            "เกิดข้อผิดพลาดระหว่างเชื่อมต่อระบบพากย์เสียง Gemini"
        );
        return { ok: false, reason: "network_error" };
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
        setLoadingMessageId((curr) => (curr === messageId ? null : curr));
      }
    },
    [customApiKey, enabled, playBlobForMessage]
  );

  const playMessageVoice = useCallback(
    async (
      messageId: string,
      rawContent: string,
      personaId?: string,
      personaDescription?: string
    ): Promise<{ ok: boolean; reason?: string }> => {
      if (!enabled) {
        return { ok: false, reason: "unauthorized" };
      }

      if (playingMessageId === messageId || loadingMessageId === messageId) {
        stopPlayback();
        return { ok: true };
      }

      const speechText = prepareTextForGeminiSpeech(rawContent);
      if (!speechText) {
        setVoiceError("ข้อความนี้ไม่มีเนื้อหาสำหรับอ่านออกเสียง");
        return { ok: false, reason: "empty_text" };
      }

      const activeSettings = settingsRef.current;
      const voiceName = resolveGeminiVoiceForPersona(activeSettings, personaId);

      return synthesizeAndPlay({
        messageId,
        speechText,
        voiceName,
        personaDescription,
        speakingStyleMode: activeSettings.speakingStyleMode,
        label: speechText.slice(0, 48),
      });
    },
    [
      enabled,
      loadingMessageId,
      playingMessageId,
      stopPlayback,
      synthesizeAndPlay,
    ]
  );

  const testVoice = useCallback(
    async (
      voiceNameOverride?: GeminiVoiceName,
      sampleText?: string
    ): Promise<{ ok: boolean; reason?: string }> => {
      if (!enabled) {
        return { ok: false, reason: "unauthorized" };
      }

      const testMsgId = `__voice_test_${voiceNameOverride || settingsRef.current.geminiVoice}__`;
      if (playingMessageId === testMsgId || loadingMessageId === testMsgId) {
        stopPlayback();
        return { ok: true };
      }

      const voiceName = voiceNameOverride || settingsRef.current.geminiVoice;
      const text =
        sampleText?.trim() ||
        "สวัสดีครับ นี่คือเสียงพากย์จาก Gemini สำหรับผู้ช่วยการเรียนรู้ของคุณ";

      return synthesizeAndPlay({
        messageId: testMsgId,
        speechText: text,
        voiceName,
        speakingStyleMode: settingsRef.current.speakingStyleMode,
        label: `ทดสอบเสียง ${voiceName}`,
      });
    },
    [
      enabled,
      loadingMessageId,
      playingMessageId,
      stopPlayback,
      synthesizeAndPlay,
    ]
  );

  const hasCustomKey = Boolean(
    customApiKey &&
      customApiKey.trim() &&
      isValidGeminiApiKeyFormat(customApiKey)
  );

  return {
    settings,
    isVoiceConfigured: enabled && hasCustomKey,
    needsCustomKey: !hasCustomKey,
    loadingMessageId: enabled ? loadingMessageId : null,
    playingMessageId: enabled ? playingMessageId : null,
    pendingAudio: enabled ? pendingAudio : null,
    voiceError: enabled ? voiceError : null,
    clearVoiceError,
    updateSettings,
    assignGeminiVoiceToPersona,
    playMessageVoice,
    testVoice,
    playPendingAudio,
    stopPlayback,
  };
}
