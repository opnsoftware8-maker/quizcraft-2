"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import {
  SavedCharacterVoice,
  VoiceDubbingSettings,
  VoiceBackendProvider,
  ColabEngine,
  GeminiVoiceName,
  DEFAULT_VOICE_SETTINGS,
  DEFAULT_HF_SPACE_URL,
  loadVoiceSettings,
  saveVoiceSettings,
  listSavedVoices,
  upsertSavedVoice,
  removeSavedVoice,
  convertAudioFileToWavBase64,
  resolveVoiceForPersona,
  prepareThaiSpeechText,
  prepareMultilingualSpeechText,
  splitThaiSpeechChunks,
  splitMultilingualSpeechChunks,
} from "@/lib/voice-storage";
import { getCustomApiHeaders } from "@/lib/custom-key";
import { auth } from "@/lib/firebase";

const SILENT_WAV_DATA_URI =
  "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";

export interface PendingVoiceAudio {
  keyId: string;
  url: string;
}

export function useVoiceDubbing({
  enabled = true,
  customApiKey = null,
}: {
  enabled?: boolean;
  customApiKey?: string | null;
} = {}) {
  const [settings, setSettings] = useState<VoiceDubbingSettings>(() =>
    enabled ? loadVoiceSettings() : DEFAULT_VOICE_SETTINGS
  );
  const [voices, setVoices] = useState<SavedCharacterVoice[]>([]);
  const [isVoicesLoaded, setIsVoicesLoaded] = useState<boolean>(false);
  const [loadingMessageId, setLoadingMessageId] = useState<string | null>(null);
  const [playingMessageId, setPlayingMessageId] = useState<string | null>(null);
  const [pendingAudio, setPendingAudio] = useState<PendingVoiceAudio | null>(
    null
  );
  const [voiceError, setVoiceError] = useState<string>("");

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const currentUrlRef = useRef<string | null>(null);
  const pendingUrlRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const playbackSessionRef = useRef<number>(0);
  const wavCacheRef = useRef<Map<string, Blob[]>>(new Map());
  const settingsRef = useRef<VoiceDubbingSettings>(settings);
  const voicesRef = useRef<SavedCharacterVoice[]>(voices);
  const customApiKeyRef = useRef<string | null>(customApiKey);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    voicesRef.current = voices;
  }, [voices]);

  useEffect(() => {
    customApiKeyRef.current = customApiKey;
  }, [customApiKey]);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    let active = true;
    listSavedVoices()
      .then((loaded) => {
        if (!active) return;
        setVoices(loaded);
        setIsVoicesLoaded(true);
      })
      .catch(() => {
        if (!active) return;
        setIsVoicesLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [enabled]);

  const clearPendingAudio = useCallback(() => {
    if (pendingUrlRef.current) {
      URL.revokeObjectURL(pendingUrlRef.current);
      pendingUrlRef.current = null;
    }
    setPendingAudio(null);
  }, []);

  const stopPlayback = useCallback(() => {
    playbackSessionRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    if (audioRef.current) {
      audioRef.current.onended = null;
      audioRef.current.onerror = null;
      audioRef.current.pause();
      audioRef.current.removeAttribute("src");
      audioRef.current.load();
    }
    if (currentUrlRef.current) {
      URL.revokeObjectURL(currentUrlRef.current);
      currentUrlRef.current = null;
    }
    clearPendingAudio();
    setLoadingMessageId(null);
    setPlayingMessageId(null);
  }, [clearPendingAudio]);

  useEffect(() => {
    return () => {
      stopPlayback();
    };
  }, [stopPlayback]);

  // Unlock persistent HTMLAudioElement synchronously inside user tap so mobile
  // browsers allow playback after async network synthesis completes.
  const unlockAudioForMobile = useCallback(() => {
    if (typeof window === "undefined") return;
    try {
      if (!audioRef.current) {
        audioRef.current = new Audio();
        audioRef.current.preload = "auto";
      }
      const el = audioRef.current;
      el.muted = true;
      el.src = SILENT_WAV_DATA_URI;
      const playPromise = el.play();
      if (playPromise && typeof playPromise.then === "function") {
        playPromise
          .then(() => {
            el.pause();
            el.currentTime = 0;
            el.muted = false;
          })
          .catch(() => {
            el.muted = false;
          });
      } else {
        el.muted = false;
      }
    } catch {
      // ignore unlock errors
    }
  }, []);

  const updateSettings = useCallback(
    (
      updater:
        | Partial<VoiceDubbingSettings>
        | ((prev: VoiceDubbingSettings) => VoiceDubbingSettings)
    ) => {
      setSettings((prev) => {
        const rawNext =
          typeof updater === "function" ? updater(prev) : { ...prev, ...updater };
        const next: VoiceDubbingSettings = {
          ...rawNext,
          settingsVersion: 2,
        };
        saveVoiceSettings(next);
        settingsRef.current = next;
        return next;
      });
    },
    []
  );

  const addVoiceFromFile = useCallback(
    async (input: { file: File; name: string; refText: string }) => {
      const converted = await convertAudioFileToWavBase64(input.file);
      const id = `voice_${Date.now().toString(36)}_${Math.random()
        .toString(36)
        .slice(2, 7)}`;
      const newVoice: SavedCharacterVoice = {
        id,
        name: input.name.trim() || input.file.name.replace(/\.[^.]+$/, ""),
        fileName: input.file.name,
        mimeType: "audio/wav",
        audioBase64: converted.audioBase64,
        durationSec: converted.durationSec,
        refText: input.refText.trim(),
        createdAt: Date.now(),
      };
      await upsertSavedVoice(newVoice);
      setVoices((prev) => [newVoice, ...prev]);
      if (!settingsRef.current.activeVoiceId) {
        updateSettings({ activeVoiceId: newVoice.id });
      }
      return { voice: newVoice, wasTrimmed: converted.wasTrimmed };
    },
    [updateSettings]
  );

  const updateVoiceMeta = useCallback(
    async (voiceId: string, patch: { name?: string; refText?: string }) => {
      const target = voicesRef.current.find((v) => v.id === voiceId);
      if (!target) return;
      const updated: SavedCharacterVoice = {
        ...target,
        ...(patch.name !== undefined
          ? { name: patch.name.trim() || target.name }
          : {}),
        ...(patch.refText !== undefined ? { refText: patch.refText.trim() } : {}),
      };
      await upsertSavedVoice(updated);
      setVoices((prev) => prev.map((v) => (v.id === voiceId ? updated : v)));
    },
    []
  );

  const removeVoice = useCallback(
    async (voiceId: string) => {
      await removeSavedVoice(voiceId);
      const remaining = voicesRef.current.filter((v) => v.id !== voiceId);
      setVoices(remaining);

      updateSettings((prev) => {
        const nextMap: Record<string, string> = {};
        for (const [k, v] of Object.entries(prev.personaVoiceMap)) {
          if (v !== voiceId) nextMap[k] = v;
        }
        return {
          ...prev,
          activeVoiceId:
            prev.activeVoiceId === voiceId
              ? remaining[0]?.id || ""
              : prev.activeVoiceId,
          personaVoiceMap: nextMap,
        };
      });
    },
    [updateSettings]
  );

  const assignVoiceToPersona = useCallback(
    (personaId: string, voiceId: string) => {
      const key = personaId || "default";
      updateSettings((prev) => {
        const nextMap = { ...prev.personaVoiceMap };
        if (!voiceId) {
          delete nextMap[key];
        } else {
          nextMap[key] = voiceId;
        }
        return {
          ...prev,
          personaVoiceMap: nextMap,
        };
      });
    },
    [updateSettings]
  );

  const assignGeminiVoiceToPersona = useCallback(
    (personaId: string, geminiVoice: GeminiVoiceName | "") => {
      const key = personaId || "default";
      updateSettings((prev) => {
        const nextMap = { ...prev.personaGeminiVoiceMap };
        if (!geminiVoice) {
          delete nextMap[key];
        } else {
          nextMap[key] = geminiVoice;
        }
        return {
          ...prev,
          personaGeminiVoiceMap: nextMap,
        };
      });
    },
    [updateSettings]
  );

  const playSingleBlob = useCallback(
    (keyId: string, blob: Blob, sessionId: number, onDone?: () => void) => {
      if (sessionId !== playbackSessionRef.current) return;
      if (currentUrlRef.current) {
        URL.revokeObjectURL(currentUrlRef.current);
        currentUrlRef.current = null;
      }

      const url = URL.createObjectURL(blob);
      currentUrlRef.current = url;

      if (!audioRef.current) {
        audioRef.current = new Audio();
      }
      const audio = audioRef.current;
      audio.muted = false;
      audio.src = url;
      setPlayingMessageId(keyId);

      audio.onended = () => {
        if (currentUrlRef.current === url) {
          URL.revokeObjectURL(url);
          currentUrlRef.current = null;
        }
        if (sessionId !== playbackSessionRef.current) return;
        if (onDone) {
          onDone();
        } else {
          setPlayingMessageId(null);
        }
      };

      audio.onerror = () => {
        setVoiceError("ไม่สามารถเล่นไฟล์เสียงที่สร้างกลับมาได้");
        stopPlayback();
      };

      audio.play().catch(() => {
        const fallbackUrl = URL.createObjectURL(blob);
        if (pendingUrlRef.current) {
          URL.revokeObjectURL(pendingUrlRef.current);
        }
        pendingUrlRef.current = fallbackUrl;
        if (currentUrlRef.current === url) {
          URL.revokeObjectURL(url);
          currentUrlRef.current = null;
        }
        setPlayingMessageId(null);
        setPendingAudio({ keyId, url: fallbackUrl });
        setVoiceError(
          "สร้างเสียงพากย์เสร็จแล้ว กดปุ่มเล่นเสียงด้านล่างเพื่อฟัง (เบราว์เซอร์บล็อกเล่นอัตโนมัติ)"
        );
      });
    },
    [stopPlayback]
  );

  const playPendingAudio = useCallback(() => {
    if (!pendingAudio) return;
    const { keyId, url } = pendingAudio;
    if (!audioRef.current) {
      audioRef.current = new Audio();
    }
    const audio = audioRef.current;
    audio.muted = false;
    audio.src = url;
    setVoiceError("");
    setPlayingMessageId(keyId);

    audio.onended = () => {
      clearPendingAudio();
      setPlayingMessageId(null);
    };
    audio.onerror = () => {
      clearPendingAudio();
      setPlayingMessageId(null);
      setVoiceError("ไม่สามารถเล่นไฟล์เสียงที่สร้างกลับมาได้");
    };
    audio.play().catch(() => {
      setPlayingMessageId(null);
    });
  }, [clearPendingAudio, pendingAudio]);

  const playChunkSequence = useCallback(
    (
      keyId: string,
      sessionId: number,
      totalChunks: number,
      getChunkBlob: (index: number) => Promise<Blob>
    ) => {
      const stepPlay = async (index: number) => {
        if (sessionId !== playbackSessionRef.current) return;
        try {
          const blob = await getChunkBlob(index);
          if (sessionId !== playbackSessionRef.current) return;
          setLoadingMessageId(null);
          playSingleBlob(keyId, blob, sessionId, () => {
            if (index + 1 < totalChunks) {
              setLoadingMessageId(keyId);
              void stepPlay(index + 1);
            } else {
              setLoadingMessageId(null);
              setPlayingMessageId(null);
            }
          });
        } catch (err: unknown) {
          if (sessionId !== playbackSessionRef.current) return;
          if (err instanceof Error && err.name === "AbortError") return;
          const msg =
            err instanceof Error
              ? err.message
              : "เกิดข้อผิดพลาดระหว่างสร้างเสียงพากย์";
          setVoiceError(msg);
          setLoadingMessageId(null);
          setPlayingMessageId(null);
        }
      };

      void stepPlay(0);
    },
    [playSingleBlob]
  );

  const synthesizeAndPlay = useCallback(
    async (options: {
      targetKey: string;
      rawText: string;
      personaId?: string;
      personaStyleHint?: string;
      voice?: SavedCharacterVoice | null;
      providerOverride?: VoiceBackendProvider;
      colabEngineOverride?: ColabEngine;
      colabUrlOverride?: string;
      hfSpaceUrlOverride?: string;
      geminiVoiceOverride?: GeminiVoiceName;
      geminiStyleOverride?: string;
      skipCache?: boolean;
    }): Promise<{
      ok: boolean;
      error?: string;
      reason?: "missing_config" | "no_thai";
      modelUsed?: string;
      attempts?: number;
      audioBytes?: number;
    }> => {
      if (!enabled) {
        return { ok: false };
      }

      const currentSettings = settingsRef.current;
      const provider: VoiceBackendProvider =
        options.providerOverride ?? currentSettings.provider ?? "gemini";
      const colabEngine: ColabEngine =
        options.colabEngineOverride ?? currentSettings.colabEngine ?? "f5-tts-th";
      const colabUrl = (options.colabUrlOverride ?? currentSettings.colabUrl)
        .trim()
        .replace(/\/+$/, "");
      const hfSpaceUrl =
        (options.hfSpaceUrlOverride ?? currentSettings.hfSpaceUrl)
          .trim()
          .replace(/\/+$/, "") || DEFAULT_HF_SPACE_URL;

      if (provider === "colab" && !colabUrl) {
        const msg = "กรุณาใส่ลิงก์ Google Colab ก่อนกดสร้างเสียงพากย์";
        setVoiceError(msg);
        return { ok: false, error: msg, reason: "missing_config" };
      }

      if (provider !== "gemini" && !options.voice) {
        const msg = "กรุณาอัปโหลดไฟล์เสียงตัวละครในเมนูเสียงพากย์ AI ก่อนใช้งาน";
        setVoiceError(msg);
        return { ok: false, error: msg, reason: "missing_config" };
      }

      const allowEnglish = provider === "colab" && colabEngine === "fish-speech";
      const cleanSpeech = allowEnglish
        ? prepareMultilingualSpeechText(options.rawText)
        : prepareThaiSpeechText(options.rawText);
      if (!cleanSpeech) {
        const msg = allowEnglish
          ? "ข้อความนี้ไม่มีตัวอักษรไทยหรืออังกฤษสำหรับพากย์เสียง"
          : "ข้อความนี้ไม่มีภาษาไทย (ระบบตั้งค่าไว้พากย์ภาษาไทยเท่านั้น)";
        setVoiceError(msg);
        return { ok: false, error: msg, reason: "no_thai" };
      }

      const idToken = await auth.currentUser?.getIdToken().catch(() => null);
      if (!idToken) {
        const msg = "กรุณาเข้าสู่ระบบด้วยบัญชี Google ก่อนใช้งาน";
        setVoiceError(msg);
        return { ok: false, error: msg };
      }

      const personaKey =
        options.personaId && options.personaId.trim()
          ? options.personaId.trim()
          : "default";
      const resolvedGeminiVoice: GeminiVoiceName =
        options.geminiVoiceOverride ??
        currentSettings.personaGeminiVoiceMap[personaKey] ??
        currentSettings.geminiVoice ??
        "Kore";
      const sanitizedPersonaHint = options.personaStyleHint
        ? options.personaStyleHint
            .replace(/[*_`#>\[\]{}|\\]/g, " ")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 90)
        : "";
      const resolvedGeminiStyle = (
        options.geminiStyleOverride ??
        (currentSettings.geminiStyle || sanitizedPersonaHint || "")
      ).trim();

      const cacheKey = [
        provider,
        provider === "gemini"
          ? `${resolvedGeminiVoice}:${resolvedGeminiStyle}`
          : provider === "colab"
            ? `${colabEngine}:${colabUrl}:${options.voice?.id}:${options.voice?.refText}:${currentSettings.modelVersion}:${currentSettings.step}:${currentSettings.cfg}`
            : `${hfSpaceUrl}:${options.voice?.id}:${options.voice?.refText}`,
        currentSettings.speed,
        cleanSpeech,
      ].join("|");

      if (!options.skipCache) {
        const cachedBlobs = wavCacheRef.current.get(cacheKey);
        if (cachedBlobs && cachedBlobs.length > 0) {
          stopPlayback();
          const sessionId = playbackSessionRef.current;
          playChunkSequence(
            options.targetKey,
            sessionId,
            cachedBlobs.length,
            async (idx) => cachedBlobs[idx]
          );
          return { ok: true };
        }
      }

      const chunks = allowEnglish
        ? splitMultilingualSpeechChunks(cleanSpeech, 220, 320)
        : splitThaiSpeechChunks(
            cleanSpeech,
            provider === "gemini" ? 480 : provider === "huggingface" ? 80 : 120,
            provider === "gemini" ? 720 : provider === "huggingface" ? 110 : 180
          );

      if (chunks.length === 0) {
        return { ok: false, reason: "no_thai" };
      }

      stopPlayback();
      const sessionId = playbackSessionRef.current;
      setVoiceError("");
      setLoadingMessageId(options.targetKey);

      const controller = new AbortController();
      abortRef.current = controller;

      let firstModelUsed: string | undefined;
      let firstAttempts: number | undefined;

      const fetchChunkBlob = async (chunkText: string): Promise<Blob> => {
        if (provider === "gemini") {
          const res = await fetch("/api/tts-gemini", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${idToken}`,
              ...getCustomApiHeaders(customApiKeyRef.current),
            },
            body: JSON.stringify({
              text: chunkText,
              voiceName: resolvedGeminiVoice,
              voiceStyle: resolvedGeminiStyle || undefined,
              customApiKey: customApiKeyRef.current || undefined,
            }),
            signal: controller.signal,
          });
          if (!res.ok) {
            const errJson = await res.json().catch(() => null);
            throw new Error(
              errJson?.error || `สร้างเสียง Gemini ไม่สำเร็จ (${res.status})`
            );
          }
          if (!firstModelUsed) {
            firstModelUsed = res.headers.get("X-TTS-Model") || undefined;
            const attemptsHdr = Number(res.headers.get("X-TTS-Attempts") || "");
            if (Number.isFinite(attemptsHdr) && attemptsHdr > 0) {
              firstAttempts = attemptsHdr;
            }
          }
          return res.blob();
        }

        const targetVoice = options.voice!;
        const endpoint =
          provider === "colab" ? "/api/tts-colab" : "/api/tts-hf";
        const payload =
          provider === "colab"
            ? {
                colabUrl,
                text: chunkText,
                refAudioBase64: targetVoice.audioBase64,
                refText: targetVoice.refText,
                model: currentSettings.modelVersion,
                speed: currentSettings.speed,
                step: currentSettings.step,
                cfg: currentSettings.cfg,
              }
            : {
                hfSpaceUrl,
                text: chunkText,
                refAudioBase64: targetVoice.audioBase64,
                refText: targetVoice.refText,
                speed: currentSettings.speed,
              };

        const res = await fetch(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });

        if (!res.ok) {
          const errJson = await res.json().catch(() => null);
          throw new Error(
            errJson?.error || `สร้างเสียงพากย์ไม่สำเร็จ (${res.status})`
          );
        }
        return res.blob();
      };

      try {
        // Start fetching chunk 0 first so audio begins as quickly as possible
        const chunkPromises: Promise<Blob>[] = [];
        const resolvedBlobs: Blob[] = [];

        const firstBlob = await fetchChunkBlob(chunks[0]);
        if (controller.signal.aborted || sessionId !== playbackSessionRef.current) {
          return { ok: false };
        }
        resolvedBlobs[0] = firstBlob;
        chunkPromises[0] = Promise.resolve(firstBlob);

        // Prefetch remaining chunks sequentially in background while chunk 0 plays
        let chain: Promise<void> = Promise.resolve();
        for (let i = 1; i < chunks.length; i++) {
          const idx = i;
          const p = chain.then(async () => {
            if (provider === "gemini") {
              await new Promise((r) => setTimeout(r, 300));
            }
            if (
              controller.signal.aborted ||
              sessionId !== playbackSessionRef.current
            ) {
              throw new DOMException("Aborted", "AbortError");
            }
            const b = await fetchChunkBlob(chunks[idx]);
            resolvedBlobs[idx] = b;
            return b;
          });
          chunkPromises[idx] = p;
          chain = p.then(
            () => undefined,
            () => undefined
          );
        }

        // Save full sequence to cache once all chunks resolve
        void Promise.all(chunkPromises)
          .then((all) => {
            if (
              !controller.signal.aborted &&
              sessionId === playbackSessionRef.current
            ) {
              if (wavCacheRef.current.size > 20) {
                const firstKey = wavCacheRef.current.keys().next().value;
                if (firstKey) wavCacheRef.current.delete(firstKey);
              }
              wavCacheRef.current.set(cacheKey, all);
            }
          })
          .catch(() => {});

        playChunkSequence(
          options.targetKey,
          sessionId,
          chunks.length,
          (idx) => chunkPromises[idx]
        );
        return {
          ok: true,
          modelUsed: firstModelUsed,
          attempts: firstAttempts,
          audioBytes: firstBlob.size,
        };
      } catch (err: any) {
        if (err?.name === "AbortError") {
          return { ok: false };
        }
        const msg =
          err?.message ||
          (provider === "gemini"
            ? "ไม่สามารถสร้างเสียง Gemini ได้"
            : provider === "colab"
              ? "ไม่สามารถสร้างเสียงพากย์จาก Google Colab ได้"
              : "ไม่สามารถสร้างเสียงพากย์จาก Hugging Face Space ได้");
        setVoiceError(msg);
        setLoadingMessageId(null);
        return { ok: false, error: msg };
      }
    },
    [enabled, playChunkSequence, stopPlayback]
  );

  const playMessageVoice = useCallback(
    async (
      messageId: string,
      rawText: string,
      personaId?: string,
      personaStyleHint?: string
    ): Promise<{
      ok: boolean;
      error?: string;
      reason?: "missing_config" | "no_thai";
    }> => {
      if (!enabled) {
        return { ok: false };
      }
      if (playingMessageId === messageId || loadingMessageId === messageId) {
        stopPlayback();
        return { ok: true };
      }

      unlockAudioForMobile();

      const provider = settingsRef.current.provider ?? "gemini";
      const resolved =
        provider === "gemini"
          ? null
          : resolveVoiceForPersona(
              voicesRef.current,
              settingsRef.current,
              personaId
            );

      if (provider !== "gemini" && !resolved) {
        const msg = "กรุณาอัปโหลดไฟล์เสียงตัวละครในเมนูเสียงพากย์ AI ก่อนใช้งาน";
        setVoiceError(msg);
        return { ok: false, error: msg, reason: "missing_config" };
      }

      return synthesizeAndPlay({
        targetKey: messageId,
        rawText,
        personaId,
        personaStyleHint,
        voice: resolved,
      });
    },
    [
      enabled,
      loadingMessageId,
      playingMessageId,
      stopPlayback,
      synthesizeAndPlay,
      unlockAudioForMobile,
    ]
  );

  const testVoice = useCallback(
    async (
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
    ) => {
      if (!enabled) {
        return { ok: false };
      }
      const testKey = `test:${voiceId}`;
      if (playingMessageId === testKey || loadingMessageId === testKey) {
        stopPlayback();
        return { ok: true };
      }

      unlockAudioForMobile();

      const activeProvider =
        overrides?.provider ?? settingsRef.current.provider ?? "gemini";
      if (activeProvider === "gemini") {
        return synthesizeAndPlay({
          targetKey: testKey,
          rawText: sampleText,
          providerOverride: "gemini",
          geminiVoiceOverride: overrides?.geminiVoice,
          geminiStyleOverride: overrides?.geminiStyle,
          skipCache: true,
        });
      }

      const target = voicesRef.current.find((v) => v.id === voiceId);
      if (!target) {
        return { ok: false, error: "ไม่พบไฟล์เสียงตัวละครที่เลือก" };
      }
      return synthesizeAndPlay({
        targetKey: testKey,
        rawText: sampleText,
        voice: target,
        providerOverride: overrides?.provider,
        colabEngineOverride: overrides?.colabEngine,
        colabUrlOverride: overrides?.colabUrl,
        hfSpaceUrlOverride: overrides?.hfSpaceUrl,
      });
    },
    [
      enabled,
      loadingMessageId,
      playingMessageId,
      stopPlayback,
      synthesizeAndPlay,
      unlockAudioForMobile,
    ]
  );

  const previewReferenceClip = useCallback(
    (voiceId: string) => {
      if (!enabled) return;
      const previewKey = `ref:${voiceId}`;
      if (playingMessageId === previewKey) {
        stopPlayback();
        return;
      }
      unlockAudioForMobile();
      const target = voicesRef.current.find((v) => v.id === voiceId);
      if (!target) return;
      try {
        const bin = atob(target.audioBase64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) {
          bytes[i] = bin.charCodeAt(i);
        }
        const blob = new Blob([bytes], {
          type: target.mimeType || "audio/wav",
        });
        stopPlayback();
        const sessionId = playbackSessionRef.current;
        playSingleBlob(previewKey, blob, sessionId);
      } catch {
        setVoiceError("ไม่สามารถเล่นไฟล์เสียงต้นแบบได้");
      }
    },
    [enabled, playSingleBlob, playingMessageId, stopPlayback, unlockAudioForMobile]
  );

  const isVoiceConfigured =
    enabled &&
    (settings.provider === "gemini" ||
      (voices.length > 0 &&
        (settings.provider === "huggingface" ||
          Boolean(settings.colabUrl.trim()))));

  return {
    settings: enabled ? (settings ?? DEFAULT_VOICE_SETTINGS) : DEFAULT_VOICE_SETTINGS,
    voices: enabled ? voices : [],
    isVoicesLoaded: enabled ? isVoicesLoaded : true,
    isVoiceConfigured,
    loadingMessageId,
    playingMessageId,
    pendingAudio: enabled ? pendingAudio : null,
    voiceError,
    clearVoiceError: () => setVoiceError(""),
    updateSettings,
    addVoiceFromFile,
    updateVoiceMeta,
    removeVoice,
    assignVoiceToPersona,
    assignGeminiVoiceToPersona,
    playMessageVoice,
    testVoice,
    previewReferenceClip,
    playPendingAudio,
    stopPlayback,
  };
}
