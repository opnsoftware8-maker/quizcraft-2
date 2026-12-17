"use client";

import { useState, useRef, useCallback, useEffect } from "react";
import type { ChatMessage, ThinkingStage } from "@/components/ChatMessageList";
import type { ChatMode } from "@/components/Header";
import { getCustomApiHeaders } from "@/lib/custom-key";
import { getFirebaseAuthHeaders } from "@/lib/auth-headers";
import { Language } from "@/lib/i18n";
import {
  makeSafeFirestoreId,
  persistNewChatWithUserMessage,
  persistChatMessage,
  updateAssistantMessageContent,
  updateMessageFeedbackInFirestore,
  deleteChatMessagesInFirestore,
} from "@/lib/firestore-chat";
import { StudyHistoryItem } from "@/lib/firestore-study-history";
import {
  SavedChatSession,
  loadBrowserChats,
  saveBrowserChats,
  sortBrowserChats,
  deriveFallbackChatTitle,
} from "@/lib/browser-chats";
import {
  StructuredTableData,
  sanitizeStructuredTables,
  tableToTsv,
} from "@/lib/structured-table";
import { MathCanvasData, sanitizeMathCanvases } from "@/lib/math-canvas";
import {
  MistakeReviewData,
  extractLeakedToolPayloadsFromText,
  mistakeReviewToPlainText,
  sanitizeMistakeReviews,
} from "@/lib/mistake-review";
import type { ChatUploadedFile } from "@/lib/chat-files";

type ApiChatFilePayload = {
  name: string;
  mimeType: string;
  kind: "image" | "pdf" | "text";
  base64Data?: string;
  textContent?: string;
};

function toApiFiles(
  files?: ChatUploadedFile[],
  includeBinaryData = true
): ApiChatFilePayload[] | undefined {
  if (!files || files.length === 0) return undefined;
  return files.map((f) => {
    let base64Data = includeBinaryData ? f.base64Data : undefined;
    if (
      includeBinaryData &&
      !base64Data &&
      f.kind === "image" &&
      f.previewUrl?.startsWith("data:")
    ) {
      const commaIdx = f.previewUrl.indexOf(",");
      if (commaIdx >= 0) {
        base64Data = f.previewUrl.slice(commaIdx + 1);
      }
    }
    return {
      name: f.name,
      mimeType: f.mimeType,
      kind: f.kind,
      ...(base64Data ? { base64Data } : {}),
      ...(f.textContent !== undefined ? { textContent: f.textContent } : {}),
    };
  });
}

const MAX_HISTORY_BASE64_BUDGET = 8_000_000;

function formatMessageTextForApi(m: ChatMessage): string {
  const parts: string[] = [];
  const base = (m.apiContent || m.content).trim();
  if (base) parts.push(base);
  if (m.mistakeReviews && m.mistakeReviews.length > 0) {
    parts.push(
      m.mistakeReviews
        .map((r) => `[Mistake Review: ${r.title}]\n${mistakeReviewToPlainText(r)}`)
        .join("\n\n")
    );
  }
  if (m.tables && m.tables.length > 0) {
    parts.push(
      m.tables.map((t) => `[Table: ${t.title}]\n${tableToTsv(t)}`).join("\n\n")
    );
  }
  if (m.canvases && m.canvases.length > 0) {
    parts.push(
      m.canvases
        .map(
          (c) =>
            `[Graph Canvas: ${c.title} (${c.gridMode}, X:[${c.xMin},${c.xMax}], Y:[${c.yMin},${c.yMax}])]`
        )
        .join("\n")
    );
  }
  return parts.join("\n\n");
}

function buildHistoryForApi(
  rawMessages: ChatMessage[]
): Array<{
  role: "user" | "assistant";
  content: string;
  files?: ApiChatFilePayload[];
}> {
  const eligible = rawMessages.filter(
    (m) =>
      m.status !== "error" &&
      (formatMessageTextForApi(m).trim().length > 0 ||
        Boolean(m.uploadedFiles && m.uploadedFiles.length > 0))
  );

  // Allocate base64 budget from newest message backwards so the current/recent turn
  // always retains full image/PDF data without hitting payload limits on long chats.
  let remainingBase64Budget = MAX_HISTORY_BASE64_BUDGET;
  const includeBinaryFlags = new Array<boolean>(eligible.length).fill(false);

  for (let i = eligible.length - 1; i >= 0; i--) {
    const files = eligible[i].uploadedFiles;
    if (!files || files.length === 0) continue;
    const candidateFiles = toApiFiles(files, true) || [];
    const totalChars = candidateFiles.reduce(
      (sum, f) => sum + (f.base64Data?.length || 0),
      0
    );
    if (i === eligible.length - 1 || totalChars <= remainingBase64Budget) {
      includeBinaryFlags[i] = true;
      remainingBase64Budget = Math.max(0, remainingBase64Budget - totalChars);
    }
  }

  return eligible.map((m, idx) => {
    const files = toApiFiles(m.uploadedFiles, includeBinaryFlags[idx]);
    return {
      role: m.role,
      content: formatMessageTextForApi(m),
      ...(files ? { files } : {}),
    };
  });
}

function formatAttachmentsForApi(
  items: StudyHistoryItem[],
  language: Language
): string {
  return items
    .map((item, idx) => {
      const typeLabel =
        item.type === "summary"
          ? language === "en"
            ? "Summary"
            : "สรุปเนื้อหา"
          : language === "en"
            ? "Quiz"
            : "แบบทดสอบ";
      return `--- ${
        language === "en"
          ? "Attached Study Material"
          : "เนื้อหาจากประวัติการเรียนรู้ที่แนบ"
      } #${idx + 1} (${typeLabel}) ---\n${
        language === "en" ? "Title" : "หัวข้อ"
      }: ${item.title}\n${
        item.subject
          ? `${language === "en" ? "Subject" : "วิชา"}: ${item.subject}\n`
          : ""
      }${item.content}`;
    })
    .join("\n\n");
}

const VALID_THINKING_STAGES = new Set<ThinkingStage>([
  "analyzing",
  "thinking",
  "calculating",
  "building_table",
  "drawing_graph",
  "composing",
]);

const graphemeSegmenter: { segment: (input: string) => Iterable<{ segment: string }> } | null =
  typeof Intl !== "undefined" && typeof (Intl as any).Segmenter === "function"
    ? new (Intl as any).Segmenter("th", { granularity: "grapheme" })
    : null;

function splitGraphemes(input: string): string[] {
  if (!input) return [];
  if (graphemeSegmenter) {
    const out: string[] = [];
    for (const seg of graphemeSegmenter.segment(input)) {
      out.push(seg.segment);
    }
    return out;
  }
  return Array.from(input);
}

interface ActivePersonaOption {
  id: string;
  name: string;
  description: string;
}

interface ActiveEmotionOption {
  id: string;
  label: string;
  image: string;
}

export type EditMessageBranchMode = "keep_latest" | "restart";

interface UseChatStreamOptions {
  customApiKey: string | null;
  language: Language;
  userId?: string | null;
  activePersona?: ActivePersonaOption | null;
  activeEmotions?: ActiveEmotionOption[];
  chatMode?: ChatMode;
}

export function useChatStream({
  customApiKey,
  language,
  userId,
  activePersona = null,
  activeEmotions = [],
  chatMode = "tutor",
}: UseChatStreamOptions) {
  const storageOwnerId = userId || "local";
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isStreaming, setIsStreaming] = useState<boolean>(false);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [savedChats, setSavedChats] = useState<SavedChatSession[]>(() =>
    loadBrowserChats(storageOwnerId)
  );

  const abortControllerRef = useRef<AbortController | null>(null);
  const abortReasonRef = useRef<"stop" | "reset" | null>(null);
  const messagesRef = useRef<ChatMessage[]>([]);
  const activeChatIdRef = useRef<string | null>(null);
  const savedChatsRef = useRef<SavedChatSession[]>(savedChats);
  const activePersonaRef = useRef<ActivePersonaOption | null>(activePersona);
  const activeEmotionsRef = useRef<ActiveEmotionOption[]>(activeEmotions);
  const chatModeRef = useRef<ChatMode>(chatMode);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    savedChatsRef.current = savedChats;
  }, [savedChats]);

  useEffect(() => {
    activePersonaRef.current = activePersona;
  }, [activePersona]);

  useEffect(() => {
    activeEmotionsRef.current = activeEmotions;
  }, [activeEmotions]);

  useEffect(() => {
    chatModeRef.current = chatMode;
  }, [chatMode]);

  useEffect(() => {
    return () => {
      if (abortControllerRef.current) {
        abortReasonRef.current = "reset";
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
      activeChatIdRef.current = null;
    };
  }, [userId]);

  const commitBrowserChats = useCallback(
    (updater: (prev: SavedChatSession[]) => SavedChatSession[]) => {
      const next = sortBrowserChats(updater(savedChatsRef.current));
      savedChatsRef.current = next;
      setSavedChats(next);
      saveBrowserChats(storageOwnerId, next);
    },
    [storageOwnerId]
  );

  const generateAiTitleInBackground = useCallback(
    async (
      chatId: string,
      firstUserText: string,
      firstAssistantReply: string
    ) => {
      const existing = savedChatsRef.current.find((c) => c.id === chatId);
      if (!existing || existing.hasAiTitle) return;

      try {
        const authHeaders = await getFirebaseAuthHeaders();
        const res = await fetch("/api/chat-title", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...authHeaders,
            ...getCustomApiHeaders(customApiKey),
          },
          body: JSON.stringify({
            userMessage: firstUserText,
            assistantReply: firstAssistantReply.slice(0, 800),
            language,
            customApiKey: customApiKey || undefined,
          }),
        });
        if (!res.ok) return;
        const data = await res.json().catch(() => null);
        const aiTitle =
          typeof data?.title === "string" ? data.title.trim() : "";
        if (!aiTitle) return;

        commitBrowserChats((prev) =>
          prev.map((c) =>
            c.id === chatId ? { ...c, title: aiTitle, hasAiTitle: true } : c
          )
        );
      } catch {
        // Silent fallback keeps initial summarized title
      }
    },
    [commitBrowserChats, customApiKey, language]
  );

  const streamAssistantReply = useCallback(
    async (
      targetAiId: string,
      conversationHistory: Array<{
        role: "user" | "assistant";
        content: string;
        files?: ApiChatFilePayload[];
      }>,
      chatIdForPersist: string | null,
      isRetryPersist: boolean
    ) => {
      if (abortControllerRef.current) {
        abortReasonRef.current = "reset";
        abortControllerRef.current.abort();
      }
      abortReasonRef.current = null;
      const controller = new AbortController();
      abortControllerRef.current = controller;

      setIsStreaming(true);

      let pendingGraphemes: string[] = [];
      let readOffset = 0;
      let streamFinished = false;
      let rawServerText = "";
      let accumulatedText = "";
      let accumulatedTables: StructuredTableData[] = [];
      let accumulatedMistakeReviews: MistakeReviewData[] = [];
      let accumulatedCanvases: MathCanvasData[] = [];
      let selectedEmotion: { id: string; label: string; image: string } | null =
        null;
      let currentStage: ThinkingStage = "analyzing";
      let hasServerStageOrOutput = false;
      let stageTimer1: number | null = null;
      let stageTimer2: number | null = null;

      const clearStageTimers = () => {
        if (stageTimer1 !== null) {
          window.clearTimeout(stageTimer1);
          stageTimer1 = null;
        }
        if (stageTimer2 !== null) {
          window.clearTimeout(stageTimer2);
          stageTimer2 = null;
        }
      };

      const commitMessagesSync = (
        updater: (prev: ChatMessage[]) => ChatMessage[]
      ): ChatMessage[] => {
        const next = updater(messagesRef.current);
        messagesRef.current = next;
        setMessages(next);
        return next;
      };

      const updateTargetStage = (stage: ThinkingStage) => {
        if (currentStage === stage) return;
        currentStage = stage;
        commitMessagesSync((prev) =>
          prev.map((m) =>
            m.id === targetAiId && m.status === "streaming"
              ? { ...m, thinkingStage: stage }
              : m
          )
        );
      };

      stageTimer1 = window.setTimeout(() => {
        if (!hasServerStageOrOutput && !controller.signal.aborted) {
          updateTargetStage("thinking");
        }
      }, 950);

      stageTimer2 = window.setTimeout(() => {
        if (!hasServerStageOrOutput && !controller.signal.aborted) {
          updateTargetStage("composing");
        }
      }, 2600);

      const updateTargetContent = (
        content: string,
        status: ChatMessage["status"]
      ): ChatMessage[] =>
        commitMessagesSync((prev) =>
          prev.map((m) =>
            m.id === targetAiId
              ? {
                  ...m,
                  content,
                  status,
                  thinkingStage: status === "streaming" ? currentStage : undefined,
                  ...(selectedEmotion
                    ? {
                        emotionId: selectedEmotion.id,
                        emotionLabel: selectedEmotion.label,
                        emotionImage: selectedEmotion.image,
                      }
                    : {}),
                  ...(accumulatedTables.length > 0
                    ? { tables: accumulatedTables }
                    : {}),
                  ...(accumulatedMistakeReviews.length > 0
                    ? { mistakeReviews: accumulatedMistakeReviews }
                    : {}),
                  ...(accumulatedCanvases.length > 0
                    ? { canvases: accumulatedCanvases }
                    : {}),
                }
              : m
          )
        );

      const applyEmotionToTarget = (emotion: {
        id: string;
        label: string;
        image: string;
      }) => {
        selectedEmotion = emotion;
        commitMessagesSync((prev) =>
          prev.map((m) =>
            m.id === targetAiId
              ? {
                  ...m,
                  emotionId: emotion.id,
                  emotionLabel: emotion.label,
                  emotionImage: emotion.image,
                }
              : m
          )
        );
      };

      const appendTableToTarget = (table: StructuredTableData) => {
        accumulatedTables = [...accumulatedTables, table];
        commitMessagesSync((prev) =>
          prev.map((m) =>
            m.id === targetAiId
              ? { ...m, tables: accumulatedTables, thinkingStage: currentStage }
              : m
          )
        );
      };

      const appendMistakeReviewToTarget = (review: MistakeReviewData) => {
        accumulatedMistakeReviews = [...accumulatedMistakeReviews, review];
        commitMessagesSync((prev) =>
          prev.map((m) =>
            m.id === targetAiId
              ? {
                  ...m,
                  mistakeReviews: accumulatedMistakeReviews,
                  thinkingStage: currentStage,
                }
              : m
          )
        );
      };

      const appendCanvasToTarget = (canvas: MathCanvasData) => {
        accumulatedCanvases = [...accumulatedCanvases, canvas];
        commitMessagesSync((prev) =>
          prev.map((m) =>
            m.id === targetAiId
              ? { ...m, canvases: accumulatedCanvases, thinkingStage: currentStage }
              : m
          )
        );
      };

      const dripPromise = new Promise<void>((resolve) => {
        let rafId: number | null = null;
        let fallbackIntervalId: number | null = null;
        let resolved = false;
        let lastFrameTs = performance.now();
        let lastCommitTs = performance.now();
        let streamFinishedAt: number | null = null;
        let currentRate = 68; // graphemes per second (smoothly eased)
        let carry = 0;

        const finishDrip = () => {
          if (resolved) return;
          resolved = true;
          if (rafId !== null) {
            cancelAnimationFrame(rafId);
            rafId = null;
          }
          if (fallbackIntervalId !== null) {
            window.clearInterval(fallbackIntervalId);
            fallbackIntervalId = null;
          }
          if (typeof document !== "undefined") {
            document.removeEventListener("visibilitychange", onVisibilityOrInterval);
          }
          clearStageTimers();
          resolve();
        };

        const flushAllRemainingGraphemes = (now: number) => {
          const backlog = pendingGraphemes.length - readOffset;
          if (backlog > 0) {
            const sliceText = pendingGraphemes.slice(readOffset).join("");
            pendingGraphemes = [];
            readOffset = 0;
            carry = 0;
            accumulatedText += sliceText;
            lastCommitTs = now;
            updateTargetContent(accumulatedText, "streaming");
          }
        };

        const step = (now: number) => {
          if (resolved) return;

          if (controller.signal.aborted) {
            finishDrip();
            return;
          }

          if (streamFinished && streamFinishedAt === null) {
            streamFinishedAt = now;
          }

          const dt = Math.min(0.08, Math.max(0.004, (now - lastFrameTs) / 1000));
          lastFrameTs = now;

          const backlog = pendingGraphemes.length - readOffset;
          const isHidden =
            typeof document !== "undefined" && document.hidden === true;

          if (backlog > 0) {
            const forceFlushAll =
              (streamFinished &&
                (isHidden ||
                  (streamFinishedAt !== null && now - streamFinishedAt >= 260))) ||
              isHidden;

            if (forceFlushAll) {
              flushAllRemainingGraphemes(now);
            } else {
              const targetRate = streamFinished
                ? Math.max(260, backlog * 10)
                : 68 + Math.min(260, Math.sqrt(backlog) * 14);
              currentRate += (targetRate - currentRate) * Math.min(1, dt * 8);
              carry += currentRate * dt;

              const shouldCommit =
                now - lastCommitTs >= 15 || (streamFinished && carry >= backlog);

              if (shouldCommit && carry >= 1) {
                const takeCount = Math.min(backlog, Math.floor(carry));
                if (takeCount > 0) {
                  carry -= takeCount;
                  const sliceText = pendingGraphemes
                    .slice(readOffset, readOffset + takeCount)
                    .join("");
                  readOffset += takeCount;

                  if (readOffset > 256) {
                    pendingGraphemes = pendingGraphemes.slice(readOffset);
                    readOffset = 0;
                  }

                  accumulatedText += sliceText;
                  lastCommitTs = now;
                  updateTargetContent(accumulatedText, "streaming");
                }
              }
            }
          }

          if (streamFinished && pendingGraphemes.length - readOffset === 0) {
            finishDrip();
            return;
          }

          rafId = requestAnimationFrame(step);
        };

        const onVisibilityOrInterval = () => {
          if (resolved) return;
          const now = performance.now();
          if (controller.signal.aborted) {
            finishDrip();
            return;
          }
          if (streamFinished && streamFinishedAt === null) {
            streamFinishedAt = now;
          }
          const isHidden =
            typeof document !== "undefined" && document.hidden === true;
          // If tab is hidden or rAF has been stalled > 140ms, step manually
          if (
            isHidden ||
            (streamFinished &&
              streamFinishedAt !== null &&
              now - streamFinishedAt >= 260) ||
            now - lastFrameTs >= 140
          ) {
            if (isHidden || streamFinished) {
              flushAllRemainingGraphemes(now);
              if (streamFinished) {
                finishDrip();
                return;
              }
            }
          }
        };

        if (typeof document !== "undefined") {
          document.addEventListener("visibilitychange", onVisibilityOrInterval);
        }
        fallbackIntervalId = window.setInterval(onVisibilityOrInterval, 120);
        rafId = requestAnimationFrame(step);
      });

      try {
        const currentPersona = activePersonaRef.current;
        const currentEmotions = activeEmotionsRef.current;
        const authHeaders = await getFirebaseAuthHeaders();
        const response = await fetch("/api/chat-stream", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...authHeaders,
            ...getCustomApiHeaders(customApiKey),
          },
          body: JSON.stringify({
            messages: conversationHistory,
            language,
            chatMode: chatModeRef.current,
            customApiKey: customApiKey || undefined,
            persona: currentPersona
              ? {
                  name: currentPersona.name,
                  description: currentPersona.description,
                }
              : undefined,
            emotions:
              currentEmotions.length > 0
                ? currentEmotions.map((em) => ({
                    id: em.id,
                    label: em.label,
                  }))
                : undefined,
          }),
          signal: controller.signal,
        });

        if (!response.ok || !response.body) {
          let errMsg =
            language === "en"
              ? "Unable to connect to AI right now. Please check your Gemini API Key."
              : "ไม่สามารถเชื่อมต่อกับ AI ได้ กรุณาตรวจสอบ Gemini API Key แล้วลองใหม่อีกครั้ง";
          try {
            const errJson = await response.json();
            if (errJson?.error) errMsg = errJson.error;
          } catch {
            // ignore non-json body
          }
          streamFinished = true;
          await dripPromise;
          const snapshotMessages = updateTargetContent(errMsg, "error");
          if (chatIdForPersist && activeChatIdRef.current === chatIdForPersist) {
            commitBrowserChats((prev) =>
              prev.map((c) =>
                c.id === chatIdForPersist
                  ? { ...c, messages: snapshotMessages, updatedAt: Date.now() }
                  : c
              )
            );
          }
          return;
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let sseBuffer = "";
        let receivedDoneEvent = false;

        const processSseEvent = (evt: string) => {
          const lines = evt.split(/\r?\n/);
          for (const line of lines) {
            if (!line.startsWith("data:")) continue;
            const payload = line.slice(5).trim();
            if (!payload) continue;
            if (payload === "[DONE]") {
              receivedDoneEvent = true;
              streamFinished = true;
              continue;
            }
            try {
              const parsed = JSON.parse(payload);
              if (parsed?.error) {
                throw new Error(parsed.error);
              }
              if (
                typeof parsed?.status === "string" &&
                VALID_THINKING_STAGES.has(parsed.status as ThinkingStage)
              ) {
                hasServerStageOrOutput = true;
                clearStageTimers();
                updateTargetStage(parsed.status as ThinkingStage);
              }
              if (
                parsed?.emotion &&
                typeof parsed.emotion.label === "string" &&
                parsed.emotion.label.trim().length > 0
              ) {
                const emotionId =
                  typeof parsed.emotion.id === "string" ? parsed.emotion.id : "";
                const emotionLabel = parsed.emotion.label.trim();
                const matched =
                  activeEmotionsRef.current.find(
                    (em) =>
                      (emotionId && em.id === emotionId) ||
                      em.label.toLowerCase() === emotionLabel.toLowerCase()
                  ) || null;
                applyEmotionToTarget({
                  id: matched?.id || emotionId,
                  label: matched?.label || emotionLabel,
                  image: matched?.image || "",
                });
              }
              if (typeof parsed?.chunk === "string" && parsed.chunk.length > 0) {
                hasServerStageOrOutput = true;
                clearStageTimers();
                rawServerText += parsed.chunk;
                const graphemes = splitGraphemes(parsed.chunk);
                if (graphemes.length > 0) {
                  pendingGraphemes.push(...graphemes);
                }
              }
              if (parsed?.table) {
                hasServerStageOrOutput = true;
                clearStageTimers();
                const validTables = sanitizeStructuredTables([parsed.table]);
                if (validTables && validTables.length > 0) {
                  appendTableToTarget(validTables[0]);
                }
              }
              if (parsed?.mistakeReview) {
                hasServerStageOrOutput = true;
                clearStageTimers();
                const validReviews = sanitizeMistakeReviews([parsed.mistakeReview]);
                if (validReviews && validReviews.length > 0) {
                  appendMistakeReviewToTarget(validReviews[0]);
                }
              }
              if (parsed?.canvas) {
                hasServerStageOrOutput = true;
                clearStageTimers();
                const validCanvases = sanitizeMathCanvases([parsed.canvas]);
                if (validCanvases && validCanvases.length > 0) {
                  appendCanvasToTarget(validCanvases[0]);
                }
              }
            } catch (parseErr: any) {
              if (parseErr?.message && !String(parseErr.message).includes("JSON")) {
                throw parseErr;
              }
            }
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            sseBuffer += decoder.decode();
            break;
          }

          sseBuffer += decoder.decode(value, { stream: true });
          const events = sseBuffer.split(/\r?\n\r?\n/);
          sseBuffer = events.pop() || "";

          for (const evt of events) {
            if (evt.trim()) {
              processSseEvent(evt);
            }
          }
        }

        if (sseBuffer.trim()) {
          const trailingEvents = sseBuffer.split(/\r?\n\r?\n/);
          for (const evt of trailingEvents) {
            if (evt.trim()) {
              processSseEvent(evt);
            }
          }
        }

        streamFinished = true;
        await dripPromise;

        let finalizedStop = false;
        const finalizeStoppedByUser = () => {
          if (finalizedStop) return;
          finalizedStop = true;

          const visibleRaw =
            accumulatedText.trim().length > 0 ? accumulatedText : rawServerText;
          const cleanedBase = visibleRaw.replace(
            /^\s*\[\[EMOTION:[^\]\n]{1,80}\]\]\s*/i,
            ""
          );
          const recovered = extractLeakedToolPayloadsFromText(
            cleanedBase,
            targetAiId
          );
          if (recovered.mistakeReviews.length > 0) {
            accumulatedMistakeReviews = [
              ...accumulatedMistakeReviews,
              ...recovered.mistakeReviews,
            ];
          }
          if (recovered.tables.length > 0) {
            accumulatedTables = [...accumulatedTables, ...recovered.tables];
          }
          if (recovered.canvases.length > 0) {
            accumulatedCanvases = [...accumulatedCanvases, ...recovered.canvases];
          }
          const sanitized = recovered.cleanText.trimEnd();
          const hasAnyOutput =
            sanitized.trim().length > 0 ||
            accumulatedTables.length > 0 ||
            accumulatedMistakeReviews.length > 0 ||
            accumulatedCanvases.length > 0;

          const finalText = hasAnyOutput
            ? sanitized
            : language === "en"
              ? "Response stopped."
              : "หยุดการตอบคำถามนี้แล้ว";

          const snapshotMessages = updateTargetContent(finalText, "done");

          if (chatIdForPersist && activeChatIdRef.current === chatIdForPersist) {
            const now = Date.now();
            commitBrowserChats((prev) =>
              prev.map((c) =>
                c.id === chatIdForPersist
                  ? { ...c, messages: snapshotMessages, updatedAt: now }
                  : c
              )
            );
          }

          if (hasAnyOutput && userId && chatIdForPersist) {
            const firestoreText =
              sanitized ||
              [
                ...accumulatedMistakeReviews.map((r) => `[Review] ${r.title}`),
                ...accumulatedTables.map((t) => `[Table] ${t.title}`),
                ...accumulatedCanvases.map((c) => `[Graph] ${c.title}`),
              ].join("\n") ||
              " ";
            if (isRetryPersist) {
              updateAssistantMessageContent({
                userId,
                chatId: chatIdForPersist,
                messageId: targetAiId,
                content: firestoreText,
              }).catch((err) => console.error("Firestore stop sync error:", err));
            } else {
              persistChatMessage({
                userId,
                chatId: chatIdForPersist,
                messageId: targetAiId,
                role: "assistant",
                content: firestoreText,
              }).catch((err) =>
                console.error("Firestore stop message sync error:", err)
              );
            }
          }
        };

        if (controller.signal.aborted) {
          if (abortReasonRef.current === "stop") {
            finalizeStoppedByUser();
          }
        } else {
          const rawComplete =
            rawServerText.length >= accumulatedText.length
              ? rawServerText
              : accumulatedText;
          const completeText = rawComplete.replace(
            /^\s*\[\[EMOTION:[^\]\n]{1,80}\]\]\s*/i,
            ""
          );
          const recovered = extractLeakedToolPayloadsFromText(
            completeText,
            targetAiId
          );
          if (recovered.mistakeReviews.length > 0) {
            accumulatedMistakeReviews = [
              ...accumulatedMistakeReviews,
              ...recovered.mistakeReviews,
            ];
          }
          if (recovered.tables.length > 0) {
            accumulatedTables = [...accumulatedTables, ...recovered.tables];
          }
          if (recovered.canvases.length > 0) {
            accumulatedCanvases = [...accumulatedCanvases, ...recovered.canvases];
          }
          const sanitizedAccumulated = recovered.cleanText;

          const hasAnyOutput =
            sanitizedAccumulated.length > 0 ||
            accumulatedTables.length > 0 ||
            accumulatedMistakeReviews.length > 0 ||
            accumulatedCanvases.length > 0;

          let finalText: string;
          let finalStatus: ChatMessage["status"];

          if (!receivedDoneEvent) {
            const interruptedNote =
              language === "en"
                ? "(Connection interrupted before the reply finished. Please click Retry.)"
                : "(การเชื่อมต่อขาดช่วงก่อนได้รับคำตอบครบ กดปุ่มลองใหม่ได้ทันที)";
            finalText = sanitizedAccumulated
              ? `${sanitizedAccumulated}\n\n${interruptedNote}`
              : interruptedNote;
            finalStatus = "error";
          } else {
            finalText =
              sanitizedAccumulated ||
              (accumulatedTables.length > 0 ||
              accumulatedMistakeReviews.length > 0 ||
              accumulatedCanvases.length > 0
                ? ""
                : language === "en"
                  ? "No response received. Please try again."
                  : "ไม่ได้รับข้อความตอบกลับ กรุณากดลองใหม่อีกครั้ง");
            finalStatus = hasAnyOutput ? "done" : "error";
          }

          const snapshotMessages = updateTargetContent(finalText, finalStatus);

          if (chatIdForPersist && activeChatIdRef.current === chatIdForPersist) {
            const now = Date.now();
            commitBrowserChats((prev) =>
              prev.map((c) =>
                c.id === chatIdForPersist
                  ? { ...c, messages: snapshotMessages, updatedAt: now }
                  : c
              )
            );

            if (finalStatus === "done") {
              const firstUserMsg = snapshotMessages.find((m) => m.role === "user");
              const titleInput =
                firstUserMsg?.attachments && firstUserMsg.attachments.length > 0
                  ? `${firstUserMsg.attachments.map((a) => a.title).join(", ")}: ${
                      firstUserMsg.content
                    }`
                  : firstUserMsg?.uploadedFiles &&
                      firstUserMsg.uploadedFiles.length > 0
                    ? `${firstUserMsg.uploadedFiles.map((f) => f.name).join(", ")}${
                        firstUserMsg.content ? `: ${firstUserMsg.content}` : ""
                      }`
                    : firstUserMsg?.content || "";
              if (titleInput) {
                generateAiTitleInBackground(chatIdForPersist, titleInput, finalText);
              }
            }
          }

          if (finalStatus === "done" && userId && chatIdForPersist) {
            const firestoreText =
              finalText ||
              [
                ...accumulatedMistakeReviews.map((r) => `[Review] ${r.title}`),
                ...accumulatedTables.map((t) => `[Table] ${t.title}`),
                ...accumulatedCanvases.map((c) => `[Graph] ${c.title}`),
              ].join("\n") ||
              " ";
            if (isRetryPersist) {
              updateAssistantMessageContent({
                userId,
                chatId: chatIdForPersist,
                messageId: targetAiId,
                content: firestoreText,
              }).catch((err) => console.error("Firestore retry sync error:", err));
            } else {
              persistChatMessage({
                userId,
                chatId: chatIdForPersist,
                messageId: targetAiId,
                role: "assistant",
                content: firestoreText,
              }).catch((err) => console.error("Firestore AI message sync error:", err));
            }
          }
        }
      } catch (err: any) {
        clearStageTimers();
        streamFinished = true;
        if (err?.name === "AbortError" || controller.signal.aborted) {
          if (abortReasonRef.current === "stop") {
            const visibleRaw =
              accumulatedText.trim().length > 0 ? accumulatedText : rawServerText;
            const cleanedBase = visibleRaw.replace(
              /^\s*\[\[EMOTION:[^\]\n]{1,80}\]\]\s*/i,
              ""
            );
            const recovered = extractLeakedToolPayloadsFromText(
              cleanedBase,
              targetAiId
            );
            if (recovered.mistakeReviews.length > 0) {
              accumulatedMistakeReviews = [
                ...accumulatedMistakeReviews,
                ...recovered.mistakeReviews,
              ];
            }
            if (recovered.tables.length > 0) {
              accumulatedTables = [...accumulatedTables, ...recovered.tables];
            }
            if (recovered.canvases.length > 0) {
              accumulatedCanvases = [
                ...accumulatedCanvases,
                ...recovered.canvases,
              ];
            }
            const sanitized = recovered.cleanText.trimEnd();
            const hasAnyOutput =
              sanitized.trim().length > 0 ||
              accumulatedTables.length > 0 ||
              accumulatedMistakeReviews.length > 0 ||
              accumulatedCanvases.length > 0;
            const finalText = hasAnyOutput
              ? sanitized
              : language === "en"
                ? "Response stopped."
                : "หยุดการตอบคำถามนี้แล้ว";
            const snapshotMessages = updateTargetContent(finalText, "done");
            if (chatIdForPersist && activeChatIdRef.current === chatIdForPersist) {
              commitBrowserChats((prev) =>
                prev.map((c) =>
                  c.id === chatIdForPersist
                    ? { ...c, messages: snapshotMessages, updatedAt: Date.now() }
                    : c
                )
              );
            }
            if (hasAnyOutput && userId && chatIdForPersist) {
              const firestoreText =
                sanitized ||
                [
                  ...accumulatedMistakeReviews.map((r) => `[Review] ${r.title}`),
                  ...accumulatedTables.map((t) => `[Table] ${t.title}`),
                  ...accumulatedCanvases.map((c) => `[Graph] ${c.title}`),
                ].join("\n") ||
                " ";
              if (isRetryPersist) {
                updateAssistantMessageContent({
                  userId,
                  chatId: chatIdForPersist,
                  messageId: targetAiId,
                  content: firestoreText,
                }).catch((e) => console.error("Firestore stop sync error:", e));
              } else {
                persistChatMessage({
                  userId,
                  chatId: chatIdForPersist,
                  messageId: targetAiId,
                  role: "assistant",
                  content: firestoreText,
                }).catch((e) =>
                  console.error("Firestore stop message sync error:", e)
                );
              }
            }
          }
          return;
        }
        await dripPromise;
        const message =
          err?.message ||
          (language === "en"
            ? "An error occurred while streaming response."
            : "เกิดข้อผิดพลาดระหว่างรับคำตอบจาก AI");
        const partialText =
          rawServerText.length >= accumulatedText.length
            ? rawServerText
            : accumulatedText;
        const snapshotMessages = updateTargetContent(
          partialText ? `${partialText}\n\n${message}` : message,
          "error"
        );
        if (chatIdForPersist && activeChatIdRef.current === chatIdForPersist) {
          commitBrowserChats((prev) =>
            prev.map((c) =>
              c.id === chatIdForPersist
                ? { ...c, messages: snapshotMessages, updatedAt: Date.now() }
                : c
            )
          );
        }
      } finally {
        clearStageTimers();
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
          abortReasonRef.current = null;
          setIsStreaming(false);
        }
      }
    },
    [
      commitBrowserChats,
      customApiKey,
      generateAiTitleInBackground,
      language,
      userId,
    ]
  );

  const sendMessage = useCallback(
    async (
      rawText: string,
      attachedHistory: StudyHistoryItem[] = [],
      uploadedFiles: ChatUploadedFile[] = []
    ) => {
      const text = rawText.trim();
      if (
        (!text && attachedHistory.length === 0 && uploadedFiles.length === 0) ||
        isStreaming
      ) {
        return;
      }

      const hasFiles = uploadedFiles.length > 0;
      const displayContent = text
        ? text
        : attachedHistory.length > 0
          ? language === "en"
            ? "Help me review and discuss the attached study materials."
            : "ช่วยอธิบายและพูดคุยเกี่ยวกับเนื้อหาที่แนบมานี้"
          : "";

      const defaultFileApiPrompt =
        language === "en"
          ? "Please read the attached homework image(s) or file(s), solve every problem, and clearly show both the final answer and step-by-step reasoning."
          : "ช่วยอ่านรูปภาพหรือไฟล์การบ้านที่แนบมานี้ แล้วช่วยทำพร้อมแสดงคำตอบและวิธีคิดทีละขั้นตอน";

      const baseApiPrompt =
        text ||
        (hasFiles
          ? defaultFileApiPrompt
          : displayContent);

      const apiContent =
        attachedHistory.length > 0
          ? `${formatAttachmentsForApi(attachedHistory, language)}\n\n${
              language === "en"
                ? "User Message"
                : "คำถามหรือข้อความจากผู้ใช้"
            }:\n${baseApiPrompt}`
          : baseApiPrompt;

      const fileNamesTag = hasFiles
        ? `[${language === "en" ? "Attached Files" : "ไฟล์ที่แนบ"}: ${uploadedFiles
            .map((f) => f.name)
            .join(", ")}]`
        : "";

      const historyTag =
        attachedHistory.length > 0
          ? `[${attachedHistory.map((i) => i.title).join(", ")}]`
          : "";

      const firestoreContent =
        [historyTag, fileNamesTag, displayContent]
          .filter(Boolean)
          .join("\n")
          .slice(0, 45000) || defaultFileApiPrompt;

      const attachmentMetas =
        attachedHistory.length > 0
          ? attachedHistory.map((item) => ({
              id: item.id,
              type: item.type,
              title: item.title,
              subject: item.subject,
            }))
          : undefined;

      const userMsgId = makeSafeFirestoreId("user");
      const userMsg: ChatMessage = {
        id: userMsgId,
        role: "user",
        content: displayContent,
        apiContent,
        attachments: attachmentMetas,
        uploadedFiles: hasFiles ? uploadedFiles : undefined,
        status: "done",
        feedback: null,
      };

      const currentPersona = activePersonaRef.current;
      const aiMsgId = makeSafeFirestoreId("ai");
      const aiMsg: ChatMessage = {
        id: aiMsgId,
        role: "assistant",
        content: "",
        personaId: currentPersona ? currentPersona.id : "",
        personaName: currentPersona ? currentPersona.name : "",
        thinkingStage: "analyzing",
        status: "streaming",
        feedback: null,
      };

      const isFirstMessageInSession = !activeChatIdRef.current;
      const chatId = activeChatIdRef.current || makeSafeFirestoreId("chat");
      activeChatIdRef.current = chatId;
      setActiveChatId(chatId);

      const nextMessages = [...messagesRef.current, userMsg, aiMsg];
      messagesRef.current = nextMessages;
      setMessages(nextMessages);

      // Save immediately to browser localStorage
      const now = Date.now();
      const fallbackTitle = deriveFallbackChatTitle(
        displayContent,
        attachmentMetas,
        uploadedFiles
      );
      commitBrowserChats((prev) => {
        const exists = prev.some((c) => c.id === chatId);
        if (exists) {
          return prev.map((c) =>
            c.id === chatId
              ? { ...c, messages: nextMessages, updatedAt: now }
              : c
          );
        }
        return [
          {
            id: chatId,
            title: fallbackTitle,
            hasAiTitle: false,
            isPinned: false,
            pinnedAt: null,
            createdAt: now,
            updatedAt: now,
            messages: nextMessages,
          },
          ...prev,
        ];
      });

      if (userId) {
        if (isFirstMessageInSession) {
          persistNewChatWithUserMessage({
            userId,
            chatId,
            userMessageId: userMsgId,
            userContent: firestoreContent,
          }).catch((err) => console.error("Firestore initial chat sync error:", err));
        } else {
          persistChatMessage({
            userId,
            chatId,
            messageId: userMsgId,
            role: "user",
            content: firestoreContent,
          }).catch((err) => console.error("Firestore user message sync error:", err));
        }
      }

      const historyForApi = buildHistoryForApi([
        ...messagesRef.current.slice(0, -2),
        userMsg,
      ]);

      await streamAssistantReply(aiMsgId, historyForApi, chatId, false);
    },
    [commitBrowserChats, isStreaming, language, streamAssistantReply, userId]
  );

  const retryMessage = useCallback(
    async (aiMessageId: string) => {
      if (isStreaming) return;

      const current = messagesRef.current;
      const targetIndex = current.findIndex((m) => m.id === aiMessageId);
      if (targetIndex === -1) return;

      const targetMsg = current[targetIndex];
      const wasPreviousError = targetMsg.status === "error";

      const historyUpToPrompt = buildHistoryForApi(current.slice(0, targetIndex));

      if (historyUpToPrompt.length === 0) return;

      const currentPersona = activePersonaRef.current;
      const nextMessages = current.map((m) =>
        m.id === aiMessageId
          ? {
              ...m,
              content: "",
              tables: undefined,
              mistakeReviews: undefined,
              canvases: undefined,
              emotionId: undefined,
              emotionLabel: undefined,
              emotionImage: undefined,
              personaId: currentPersona ? currentPersona.id : "",
              personaName: currentPersona ? currentPersona.name : "",
              thinkingStage: "analyzing" as const,
              status: "streaming" as const,
              feedback: null,
            }
          : m
      );
      messagesRef.current = nextMessages;
      setMessages(nextMessages);

      await streamAssistantReply(
        aiMessageId,
        historyUpToPrompt,
        activeChatIdRef.current,
        !wasPreviousError
      );
    },
    [isStreaming, streamAssistantReply]
  );

  const toggleFeedback = useCallback(
    (aiMessageId: string, vote: "up" | "down") => {
      let nextVote: "up" | "down" | null = null;
      const nextMessages = messagesRef.current.map((m) => {
        if (m.id !== aiMessageId) return m;
        nextVote = m.feedback === vote ? null : vote;
        return { ...m, feedback: nextVote };
      });
      messagesRef.current = nextMessages;
      setMessages(nextMessages);

      const currentChatId = activeChatIdRef.current;
      if (currentChatId) {
        commitBrowserChats((prev) =>
          prev.map((c) =>
            c.id === currentChatId ? { ...c, messages: nextMessages } : c
          )
        );
      }

      if (userId && currentChatId) {
        updateMessageFeedbackInFirestore({
          userId,
          chatId: currentChatId,
          messageId: aiMessageId,
          feedback: nextVote,
        }).catch((err) => console.error("Firestore feedback sync error:", err));
      }
    },
    [commitBrowserChats, userId]
  );

  const stopStreaming = useCallback(() => {
    if (!abortControllerRef.current) return;
    abortReasonRef.current = "stop";
    abortControllerRef.current.abort();
  }, []);

  const editAndResendMessage = useCallback(
    async (
      userMessageId: string,
      rawNewText: string,
      branchMode: EditMessageBranchMode = "keep_latest"
    ) => {
      if (abortControllerRef.current) {
        abortReasonRef.current = "reset";
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
        setIsStreaming(false);
      }

      const current = messagesRef.current;
      const userIndex = current.findIndex(
        (m) => m.id === userMessageId && m.role === "user"
      );
      if (userIndex === -1) return;

      const oldUserMsg = current[userIndex];
      const hasAttachments = Boolean(
        oldUserMsg.attachments && oldUserMsg.attachments.length > 0
      );
      const hasFiles = Boolean(
        oldUserMsg.uploadedFiles && oldUserMsg.uploadedFiles.length > 0
      );
      const trimmed = rawNewText.trim();

      if (!trimmed && !hasAttachments && !hasFiles) {
        return;
      }

      const displayContent = trimmed
        ? trimmed
        : hasAttachments
          ? language === "en"
            ? "Help me review and discuss the attached study materials."
            : "ช่วยอธิบายและพูดคุยเกี่ยวกับเนื้อหาที่แนบมานี้"
          : "";

      const defaultFileApiPrompt =
        language === "en"
          ? "Please read the attached homework image(s) or file(s), solve every problem, and clearly show both the final answer and step-by-step reasoning."
          : "ช่วยอ่านรูปภาพหรือไฟล์การบ้านที่แนบมานี้ แล้วช่วยทำพร้อมแสดงคำตอบและวิธีคิดทีละขั้นตอน";

      const baseApiPrompt =
        trimmed || (hasFiles ? defaultFileApiPrompt : displayContent);

      let updatedApiContent = baseApiPrompt;
      if (hasAttachments && oldUserMsg.apiContent) {
        const enMarker = "\n\nUser Message:\n";
        const thMarker = "\n\nคำถามหรือข้อความจากผู้ใช้:\n";
        const enIdx = oldUserMsg.apiContent.indexOf(enMarker);
        const thIdx = oldUserMsg.apiContent.indexOf(thMarker);
        if (enIdx !== -1) {
          updatedApiContent = `${oldUserMsg.apiContent.slice(
            0,
            enIdx + enMarker.length
          )}${baseApiPrompt}`;
        } else if (thIdx !== -1) {
          updatedApiContent = `${oldUserMsg.apiContent.slice(
            0,
            thIdx + thMarker.length
          )}${baseApiPrompt}`;
        }
      }

      const fileNamesTag = hasFiles
        ? `[${language === "en" ? "Attached Files" : "ไฟล์ที่แนบ"}: ${oldUserMsg.uploadedFiles!
            .map((f) => f.name)
            .join(", ")}]`
        : "";
      const historyTag = hasAttachments
        ? `[${oldUserMsg.attachments!.map((i) => i.title).join(", ")}]`
        : "";
      const firestoreContent =
        [historyTag, fileNamesTag, displayContent]
          .filter(Boolean)
          .join("\n")
          .slice(0, 45000) || defaultFileApiPrompt;

      const newUserMsgId = makeSafeFirestoreId("user");
      const updatedUserMsg: ChatMessage = {
        ...oldUserMsg,
        id: newUserMsgId,
        content: displayContent,
        apiContent: updatedApiContent,
        status: "done",
        feedback: null,
      };

      const existingAiMsg =
        current[userIndex + 1]?.role === "assistant"
          ? current[userIndex + 1]
          : null;
      const tailStartIndex = existingAiMsg ? userIndex + 2 : userIndex + 1;
      const hasSubsequentTurns = tailStartIndex < current.length;
      const effectiveMode: EditMessageBranchMode = hasSubsequentTurns
        ? branchMode
        : "restart";

      const currentPersona = activePersonaRef.current;
      let nextMessages: ChatMessage[];
      let targetAiId: string;
      let isRetryPersist: boolean;
      let firestoreIdsToDelete: string[];

      if (effectiveMode === "keep_latest") {
        const tailMessages = current.slice(tailStartIndex);
        if (existingAiMsg) {
          targetAiId = existingAiMsg.id;
          isRetryPersist = true;
          const resetAiMsg: ChatMessage = {
            ...existingAiMsg,
            content: "",
            tables: undefined,
            mistakeReviews: undefined,
            canvases: undefined,
            emotionId: undefined,
            emotionLabel: undefined,
            emotionImage: undefined,
            personaId: currentPersona ? currentPersona.id : "",
            personaName: currentPersona ? currentPersona.name : "",
            thinkingStage: "analyzing",
            status: "streaming",
            feedback: null,
          };
          nextMessages = [
            ...current.slice(0, userIndex),
            updatedUserMsg,
            resetAiMsg,
            ...tailMessages,
          ];
        } else {
          targetAiId = makeSafeFirestoreId("ai");
          isRetryPersist = false;
          const newAiMsg: ChatMessage = {
            id: targetAiId,
            role: "assistant",
            content: "",
            personaId: currentPersona ? currentPersona.id : "",
            personaName: currentPersona ? currentPersona.name : "",
            thinkingStage: "analyzing",
            status: "streaming",
            feedback: null,
          };
          nextMessages = [
            ...current.slice(0, userIndex),
            updatedUserMsg,
            newAiMsg,
            ...tailMessages,
          ];
        }
        firestoreIdsToDelete = [oldUserMsg.id];
      } else {
        targetAiId = makeSafeFirestoreId("ai");
        isRetryPersist = false;
        const newAiMsg: ChatMessage = {
          id: targetAiId,
          role: "assistant",
          content: "",
          personaId: currentPersona ? currentPersona.id : "",
          personaName: currentPersona ? currentPersona.name : "",
          thinkingStage: "analyzing",
          status: "streaming",
          feedback: null,
        };
        firestoreIdsToDelete = [
          oldUserMsg.id,
          ...current.slice(userIndex + 1).map((m) => m.id),
        ];
        nextMessages = [...current.slice(0, userIndex), updatedUserMsg, newAiMsg];
      }

      const chatId = activeChatIdRef.current || makeSafeFirestoreId("chat");
      activeChatIdRef.current = chatId;
      setActiveChatId(chatId);

      messagesRef.current = nextMessages;
      setMessages(nextMessages);

      const now = Date.now();
      const updatedFallbackTitle =
        userIndex === 0
          ? deriveFallbackChatTitle(
              displayContent,
              updatedUserMsg.attachments,
              updatedUserMsg.uploadedFiles
            )
          : null;

      commitBrowserChats((prev) =>
        prev.map((c) =>
          c.id === chatId
            ? {
                ...c,
                ...(updatedFallbackTitle && !c.hasAiTitle
                  ? { title: updatedFallbackTitle }
                  : {}),
                messages: nextMessages,
                updatedAt: now,
              }
            : c
        )
      );

      if (userId) {
        deleteChatMessagesInFirestore({
          userId,
          chatId,
          messageIds: firestoreIdsToDelete,
        })
          .then(() =>
            persistChatMessage({
              userId,
              chatId,
              messageId: newUserMsgId,
              role: "user",
              content: firestoreContent,
            })
          )
          .catch((err) =>
            console.error("Firestore edit message sync error:", err)
          );
      }

      const historyForApi = buildHistoryForApi([
        ...current.slice(0, userIndex),
        updatedUserMsg,
      ]);

      await streamAssistantReply(targetAiId, historyForApi, chatId, isRetryPersist);
    },
    [commitBrowserChats, language, streamAssistantReply, userId]
  );

  const selectChat = useCallback((chatId: string) => {
    if (abortControllerRef.current) {
      abortReasonRef.current = "reset";
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setIsStreaming(false);

    const target = savedChatsRef.current.find((c) => c.id === chatId);
    if (!target) return;

    activeChatIdRef.current = target.id;
    setActiveChatId(target.id);
    messagesRef.current = target.messages;
    setMessages(target.messages);
  }, []);

  const togglePinChat = useCallback(
    (chatId: string) => {
      const now = Date.now();
      commitBrowserChats((prev) =>
        prev.map((c) => {
          if (c.id !== chatId) return c;
          const nextPinned = !c.isPinned;
          return {
            ...c,
            isPinned: nextPinned,
            pinnedAt: nextPinned ? now : null,
          };
        })
      );
    },
    [commitBrowserChats]
  );

  const deleteChat = useCallback(
    (chatId: string) => {
      commitBrowserChats((prev) => prev.filter((c) => c.id !== chatId));

      if (activeChatIdRef.current === chatId) {
        if (abortControllerRef.current) {
          abortReasonRef.current = "reset";
          abortControllerRef.current.abort();
          abortControllerRef.current = null;
        }
        activeChatIdRef.current = null;
        setActiveChatId(null);
        setIsStreaming(false);
        messagesRef.current = [];
        setMessages([]);
      }
    },
    [commitBrowserChats]
  );

  const clearChat = useCallback(() => {
    if (abortControllerRef.current) {
      abortReasonRef.current = "reset";
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    activeChatIdRef.current = null;
    setActiveChatId(null);
    setIsStreaming(false);
    messagesRef.current = [];
    setMessages([]);
  }, []);

  return {
    messages,
    isStreaming,
    savedChats,
    activeChatId,
    sendMessage,
    stopStreaming,
    editAndResendMessage,
    retryMessage,
    toggleFeedback,
    selectChat,
    togglePinChat,
    deleteChat,
    clearChat,
  };
}
