"use client";

import React, { useState, useCallback, useEffect, useRef } from "react";
import { Loader2, Play, Volume2, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { Header, AppPage, ChatMode } from "@/components/Header";
import { ChatComposer } from "@/components/ChatComposer";
import { ChatMessageList, type ChatMessage } from "@/components/ChatMessageList";
import { EmptyChatPersonaHero } from "@/components/EmptyChatPersonaHero";
import { LoginWelcomeView } from "@/components/LoginWelcomeView";
import { AppearanceModal } from "@/components/AppearanceModal";
import { useOpenSolverCore } from "@/hooks/useOpenSolverCore";
import dynamic from "next/dynamic";
import { useChatStream } from "@/hooks/useChatStream";
import { usePersonas } from "@/hooks/usePersonas";
import { useStudyHistory } from "@/hooks/useStudyHistory";
import { useStudyPlanner } from "@/hooks/useStudyPlanner";
import { useVoiceDubbing } from "@/hooks/useVoiceDubbing";
import type { StudyHistoryItem } from "@/lib/firestore-study-history";
import type { MistakeBankItem } from "@/types/study-plan";
import { type ChatUploadedFile, MAX_CHAT_FILES } from "@/lib/chat-files";
import { tableToTsv } from "@/lib/structured-table";
import { useLanguage } from "@/lib/language-context";
import { useTheme } from "@/lib/theme-context";
import { useFirebase } from "@/lib/firebase-context";
import { isValidGeminiApiKeyFormat } from "@/lib/custom-key";
import { notifyPageVisit } from "@/lib/analytics";

const LearningStudio = dynamic(
  () => import("@/components/LearningStudio").then((m) => m.LearningStudio),
  {
    ssr: false,
    loading: () => (
      <div className="flex-1 flex items-center justify-center bg-[#FAF9F5] text-[#6B6A65]">
        <Loader2 className="w-5 h-5 animate-spin" />
      </div>
    ),
  }
);

const StudyPlannerView = dynamic(
  () =>
    import("@/components/StudyPlannerView").then((m) => m.StudyPlannerView),
  {
    ssr: false,
    loading: () => (
      <div className="flex-1 flex items-center justify-center bg-[#FAF9F5] text-[#6B6A65]">
        <Loader2 className="w-5 h-5 animate-spin" />
      </div>
    ),
  }
);

const ApiKeyModal = dynamic(
  () => import("@/components/ApiKeyModal").then((m) => m.ApiKeyModal),
  { ssr: false }
);
const PersonaModal = dynamic(
  () => import("@/components/PersonaModal").then((m) => m.PersonaModal),
  { ssr: false }
);
const StudyHistoryModal = dynamic(
  () =>
    import("@/components/StudyHistoryModal").then((m) => m.StudyHistoryModal),
  { ssr: false }
);
const FeedbackModal = dynamic(
  () => import("@/components/FeedbackModal").then((m) => m.FeedbackModal),
  { ssr: false }
);
const VoiceSettingsModal = dynamic(
  () =>
    import("@/components/VoiceSettingsModal").then(
      (m) => m.VoiceSettingsModal
    ),
  { ssr: false }
);

function formatMessageForStudio(msg: ChatMessage): string {
  const parts: string[] = [];
  if (msg.content.trim()) {
    parts.push(msg.content.trim());
  }
  if (msg.tables && msg.tables.length > 0) {
    for (const tbl of msg.tables) {
      parts.push(`${tbl.title}\n${tableToTsv(tbl)}`);
    }
  }
  return parts.join("\n\n").trim();
}

function ChatWorkspace({ userId }: { userId: string }) {
  const { language } = useLanguage();
  const { settings: themeSettings } = useTheme();
  const { user } = useFirebase();
  const canUseVoice = Boolean(user?.uid);
  const recorderRef = useRef<{
    recordExamAttempt?: (payload: {
      subject: string;
      examTitle: string;
      correctCount: number;
      totalQuestions: number;
      scorePercentage: number;
      timeSpentSeconds: number;
      weakConcepts: string[];
      incorrectItems: {
        question: string;
        keyConcept: string;
        correctText: string;
        userChoiceText: string;
      }[];
    }) => void;
    recordStudyActivity?: (payload: {
      kind: "quiz" | "summary" | "flashcards" | "subjective" | "planner_task";
      subject: string;
      title: string;
      durationMinutes: number;
      itemCount: number;
    }) => void;
  }>({});

  const core = useOpenSolverCore({
    onExamSubmitted: (payload) => recorderRef.current.recordExamAttempt?.(payload),
    onSummaryGenerated: (payload) =>
      recorderRef.current.recordStudyActivity?.({
        kind: "summary",
        subject: payload.subject,
        title: payload.title,
        durationMinutes: payload.durationMinutes,
        itemCount: 1,
      }),
    onFlashcardsGenerated: (payload) =>
      recorderRef.current.recordStudyActivity?.({
        kind: "flashcards",
        subject: payload.topic,
        title: payload.topic,
        durationMinutes: Math.max(3, Math.round(payload.count * 0.8)),
        itemCount: payload.count,
      }),
    onSubjectiveGenerated: (payload) =>
      recorderRef.current.recordStudyActivity?.({
        kind: "subjective",
        subject: payload.title,
        title: payload.title,
        durationMinutes: Math.max(5, payload.count * 4),
        itemCount: payload.count,
      }),
  });
  const hasCustomVoiceKey = Boolean(
    core.customApiKey &&
      core.customApiKey.trim() &&
      isValidGeminiApiKeyFormat(core.customApiKey)
  );
  const personaState = usePersonas(userId, {
    customApiKey: core.customApiKey,
    isKeyReady: core.isStorageLoaded,
    language,
  });
  const historyState = useStudyHistory(userId);
  const planner = useStudyPlanner({
    userId,
    historyItems: historyState.items,
    customApiKey: core.customApiKey,
    language,
  });

  useEffect(() => {
    recorderRef.current = {
      recordExamAttempt: planner.recordExamAttempt,
      recordStudyActivity: planner.recordStudyActivity,
    };
  }, [planner.recordExamAttempt, planner.recordStudyActivity]);
  const [chatMode, setChatMode] = useState<ChatMode>(() => {
    if (typeof window === "undefined") return "tutor";
    try {
      const saved = window.localStorage.getItem("opensolver_chat_mode_v1");
      return saved === "casual" ? "casual" : "tutor";
    } catch {
      return "tutor";
    }
  });

  const handleChangeChatMode = (mode: ChatMode) => {
    setChatMode(mode);
    try {
      window.localStorage.setItem("opensolver_chat_mode_v1", mode);
    } catch {
      // ignore storage errors
    }
  };

  const chat = useChatStream({
    customApiKey: core.customApiKey,
    language,
    userId,
    chatMode,
    activePersona: personaState.activePersona
      ? {
          id: personaState.activePersona.id,
          name: personaState.activePersona.name,
          description: personaState.activePersona.description,
        }
      : null,
    activeEmotions: personaState.activeEmotions.map((em) => ({
      id: em.id,
      label: em.label,
      image: em.image,
    })),
  });

  const [activePage, setActivePage] = useState<AppPage>("chat");
  const [slideDirection, setSlideDirection] = useState<number>(1);
  const [chatInput, setChatInput] = useState<string>("");
  const [attachedHistoryItems, setAttachedHistoryItems] = useState<
    StudyHistoryItem[]
  >([]);
  const [attachedFiles, setAttachedFiles] = useState<ChatUploadedFile[]>([]);
  const [isApiKeyModalOpen, setIsApiKeyModalOpen] = useState<boolean>(false);
  const [isPersonaModalOpen, setIsPersonaModalOpen] = useState<boolean>(false);
  const [isStudyHistoryModalOpen, setIsStudyHistoryModalOpen] =
    useState<boolean>(false);
  const [isFeedbackOpen, setIsFeedbackOpen] = useState<boolean>(false);
  const [isVoiceSettingsOpen, setIsVoiceSettingsOpen] = useState<boolean>(false);
  const [isAppearanceModalOpen, setIsAppearanceModalOpen] =
    useState<boolean>(false);

  const voice = useVoiceDubbing({
    enabled: canUseVoice,
    customApiKey: core.customApiKey,
  });
  const prevStreamingRef = useRef<boolean>(false);
  const autoDubbedIdsRef = useRef<Set<string>>(new Set());

  const handleChangePage = (page: AppPage) => {
    if (page === activePage) return;
    const order: Record<AppPage, number> = { chat: 0, learn: 1, plan: 2 };
    setSlideDirection(order[page] > order[activePage] ? 1 : -1);
    setActivePage(page);
  };

  const handleAskTutorFromPlan = useCallback((prompt: string) => {
    setChatMode("tutor");
    try {
      window.localStorage.setItem("opensolver_chat_mode_v1", "tutor");
    } catch {
      // ignore storage errors
    }
    setChatInput(prompt);
    setSlideDirection(-1);
    setActivePage("chat");
  }, []);

  const handleStartLearnFromPlan = useCallback(
    (
      topicHint: string,
      options?: {
        suggestedAction?: "quiz" | "flashcards" | "summary" | "chat" | "subjective";
        subject?: string;
        sourceNotes?: string;
        autoStart?: boolean;
      }
    ) => {
      const normalizedTopic = topicHint.trim().toLowerCase();
      const normalizedSubject = (options?.subject || "").trim().toLowerCase();

      const focusPrompt = topicHint.trim()
        ? language === "en"
          ? `Focus on: ${topicHint}`
          : `เน้นโจทย์และประเด็นสำคัญเรื่อง: ${topicHint}`
        : "";
      if (focusPrompt) {
        core.setCustomPrompt(focusPrompt);
      }

      // Find best available study notes: explicit plan notes -> matching StudyHistory -> current notesText
      let matchedNotes = (options?.sourceNotes || "").trim();
      if (matchedNotes.length < 20 && historyState.items.length > 0) {
        const terms = [normalizedSubject, ...normalizedTopic.split(/[·,/]+/)]
          .map((t) => t.trim())
          .filter((t) => t.length >= 2);
        const matchedItems = historyState.items.filter((item) => {
          const hay = `${item.subject} ${item.title} ${item.content.slice(0, 400)}`.toLowerCase();
          return terms.some((term) => hay.includes(term));
        });
        if (matchedItems.length > 0) {
          matchedNotes = matchedItems
            .slice(0, 3)
            .map((i) => `${i.title}\n${i.content}`)
            .join("\n\n---\n\n")
            .slice(0, 12000);
        }
      }
      if (matchedNotes.length < 20 && core.notesText.trim().length >= 20) {
        matchedNotes = core.notesText.trim();
      }

      setSlideDirection(-1);
      setActivePage("learn");

      if (options?.autoStart && matchedNotes.length >= 20) {
        core.setNotesText(matchedNotes);
        const action = options.suggestedAction || "quiz";
        if (action === "flashcards") {
          void core.handleStartFlashcards(10, focusPrompt, matchedNotes);
          return;
        }
        if (action === "summary") {
          void core.handleSummarizeNotes(focusPrompt, matchedNotes);
          return;
        }
        if (action === "subjective") {
          void core.handleStartSubjective(3, focusPrompt, matchedNotes);
          return;
        }
        void core.handleStartQuiz({
          questionCount: 10,
          difficulty: "mixed",
          timerMinutes: 15,
          customPrompt: focusPrompt,
          notesOverride: matchedNotes,
        });
        return;
      }

      if (matchedNotes.length >= 20) {
        core.setNotesText(matchedNotes);
        core.setCurrentStep("mode-select");
      } else {
        core.setCurrentStep("input");
      }
    },
    [core, historyState.items, language]
  );

  const handleRepairMistakesFromPlan = useCallback(
    (items: MistakeBankItem[]) => {
      if (items.length === 0) return;
      const summaryLines = items
        .map(
          (m, idx) =>
            `${idx + 1}. [${m.subject}${m.keyConcept ? ` - ${m.keyConcept}` : ""}] ${m.question}\n   Correct answer: ${m.correctText}${m.userChoiceText ? `\n   Previous wrong choice: ${m.userChoiceText}` : ""}`
        )
        .join("\n\n");

      const repairNotes =
        language === "en"
          ? `TARGETED MISTAKE REPAIR MATERIAL:\n\n${summaryLines}`
          : `คลังข้อผิดพลาดสำหรับออกข้อสอบซ่อมเฉพาะจุด:\n\n${summaryLines}`;

      const repairPrompt =
        language === "en"
          ? "Create fresh conceptual variation questions testing the exact same concepts and traps from these missed questions so the student proves mastery without memorizing answers."
          : "สร้างโจทย์แนวใหม่ที่วัดมโนทัศน์และจุดหลอกเดียวกันกับข้อที่ผู้เรียนเคยทำผิดเหล่านี้ เพื่อเช็กว่าเข้าใจจริงแล้วโดยไม่ใช่วิธีจำตัวเลือกเดิม";

      core.setNotesText(repairNotes);
      core.setCustomPrompt(repairPrompt);
      setSlideDirection(-1);
      setActivePage("learn");
      void core.handleStartQuiz({
        questionCount: Math.max(5, Math.min(12, items.length)),
        difficulty: "analysis",
        timerMinutes: Math.max(8, Math.min(20, items.length * 2)),
        customPrompt: repairPrompt,
      });
    },
    [core, language]
  );

  const handleSendChat = useCallback(async () => {
    if (
      chat.isStreaming ||
      (!chatInput.trim() &&
        attachedHistoryItems.length === 0 &&
        attachedFiles.length === 0)
    ) {
      return;
    }

    const textToSend = chatInput;
    const historyToSend = attachedHistoryItems;
    const filesToSend = attachedFiles;

    setChatInput("");
    setAttachedHistoryItems([]);
    setAttachedFiles([]);

    await chat.sendMessage(textToSend, historyToSend, filesToSend);
  }, [chat, chatInput, attachedHistoryItems, attachedFiles]);

  const handleAddFiles = useCallback((files: ChatUploadedFile[]) => {
    setAttachedFiles((prev) => [...prev, ...files].slice(0, MAX_CHAT_FILES));
  }, []);

  const handleRemoveAttachedFile = useCallback((fileId: string) => {
    setAttachedFiles((prev) => prev.filter((f) => f.id !== fileId));
  }, []);

  const handleRemoveAttachedItem = useCallback((itemId: string) => {
    setAttachedHistoryItems((prev) => prev.filter((item) => item.id !== itemId));
  }, []);

  const handleConfirmStudyHistory = useCallback(
    (selectedItems: StudyHistoryItem[]) => {
      setAttachedHistoryItems((prev) => {
        const existing = new Set(prev.map((i) => i.id));
        const additions = selectedItems.filter((item) => !existing.has(item.id));
        return [...prev, ...additions];
      });
      setIsStudyHistoryModalOpen(false);
    },
    []
  );

  const { refreshActiveGreetings } = personaState;

  const handleNewChat = useCallback(() => {
    chat.clearChat();
    refreshActiveGreetings();
    setChatInput("");
    setAttachedHistoryItems([]);
    setAttachedFiles([]);
    setSlideDirection(-1);
    setActivePage("chat");
  }, [chat, refreshActiveGreetings]);

  const handleSelectChat = useCallback(
    (chatId: string) => {
      chat.selectChat(chatId);
      setSlideDirection(-1);
      setActivePage("chat");
    },
    [chat]
  );

  const handleCreateQuizFromMessage = useCallback(
    (msg: ChatMessage) => {
      const content = formatMessageForStudio(msg);
      if (!content) return;
      core.handleHomeworkConvertToQuiz(content);
      setSlideDirection(1);
      setActivePage("learn");
    },
    [core]
  );

  const handleSummarizeFromMessage = useCallback(
    (msg: ChatMessage) => {
      const content = formatMessageForStudio(msg);
      if (!content) return;
      setSlideDirection(1);
      setActivePage("learn");
      void core.handleHomeworkConvertToSummary(content);
    },
    [core]
  );

  const handlePlayMessageVoice = useCallback(
    async (msg: ChatMessage) => {
      if (!canUseVoice) return;
      const targetPersonaId = msg.personaId || personaState.activePersonaId;
      const targetPersona = personaState.personas.find(
        (p) => p.id === targetPersonaId
      );
      await voice.playMessageVoice(
        msg.id,
        msg.content,
        targetPersonaId,
        targetPersona?.description
      );
    },
    [
      canUseVoice,
      personaState.activePersonaId,
      personaState.personas,
      voice,
    ]
  );

  const autoPlayThai = canUseVoice && voice.settings.autoPlayThai;
  const isVoiceConfigured = canUseVoice && voice.isVoiceConfigured;
  const playMessageVoiceFn = voice.playMessageVoice;

  useEffect(() => {
    const wasStreaming = prevStreamingRef.current;
    prevStreamingRef.current = chat.isStreaming;

    if (
      canUseVoice &&
      wasStreaming &&
      !chat.isStreaming &&
      autoPlayThai &&
      isVoiceConfigured
    ) {
      const latestAi = [...chat.messages]
        .reverse()
        .find(
          (m) => m.role === "assistant" && m.status === "done" && m.content.trim()
        );
      if (latestAi && !autoDubbedIdsRef.current.has(latestAi.id)) {
        autoDubbedIdsRef.current.add(latestAi.id);
        const targetPersonaId =
          latestAi.personaId || personaState.activePersonaId;
        const targetPersona = personaState.personas.find(
          (p) => p.id === targetPersonaId
        );
        void playMessageVoiceFn(
          latestAi.id,
          latestAi.content,
          targetPersonaId,
          targetPersona?.description
        );
      }
    }
  }, [
    autoPlayThai,
    canUseVoice,
    chat.isStreaming,
    chat.messages,
    isVoiceConfigured,
    personaState.activePersonaId,
    personaState.personas,
    playMessageVoiceFn,
  ]);

  const hasMessages = chat.messages.length > 0;

  const hasWallpaper = Boolean(themeSettings.chatBgImage);

  return (
    <div className="h-dvh overflow-hidden flex flex-col bg-[var(--qc-bg)] text-[#1F1E1D]">
      <Header
        activePage={activePage}
        onChangePage={handleChangePage}
        onOpenApiKeyModal={() => setIsApiKeyModalOpen(true)}
        onOpenPersonaModal={() => setIsPersonaModalOpen(true)}
        onOpenVoiceSettings={
          canUseVoice ? () => setIsVoiceSettingsOpen(true) : undefined
        }
        onOpenAppearanceModal={() => setIsAppearanceModalOpen(true)}
        onOpenFeedback={() => setIsFeedbackOpen(true)}
        onNewChat={handleNewChat}
        personas={personaState.personas}
        activePersonaId={personaState.activePersonaId}
        activePersona={personaState.activePersona}
        isGeneratingGreetings={personaState.isGeneratingGreetings}
        onSelectPersona={personaState.selectPersona}
        savedChats={chat.savedChats}
        activeChatId={chat.activeChatId}
        onSelectChat={handleSelectChat}
        onTogglePinChat={chat.togglePinChat}
        onDeleteChat={chat.deleteChat}
        chatMode={chatMode}
        onChangeChatMode={handleChangeChatMode}
      />

      <div className="flex-1 min-h-0 relative overflow-hidden flex flex-col">
        <AnimatePresence mode="wait" initial={false} custom={slideDirection}>
          {activePage === "chat" ? (
            <motion.main
              key="chat-page"
              custom={slideDirection}
              initial={{ opacity: 0, x: slideDirection * -24 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: slideDirection * 24 }}
              transition={{ duration: 0.18, ease: "easeOut" }}
              className="relative flex-1 min-h-0 flex flex-col overflow-hidden"
            >
              {hasWallpaper && themeSettings.chatBgImage && (
                <div
                  className="absolute inset-0 pointer-events-none select-none overflow-hidden z-0"
                  aria-hidden="true"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={themeSettings.chatBgImage}
                    alt=""
                    decoding="async"
                    className={`w-full h-full ${
                      themeSettings.chatBgSize === "contain"
                        ? "object-contain"
                        : "object-cover"
                    }`}
                    style={
                      themeSettings.chatBgBlur > 0
                        ? {
                            filter: `blur(${themeSettings.chatBgBlur}px)`,
                            transform: "scale(1.04)",
                          }
                        : undefined
                    }
                  />
                  <div
                    className="absolute inset-0"
                    style={{
                      backgroundColor: `rgba(0, 0, 0, ${
                        themeSettings.chatBgDim / 100
                      })`,
                    }}
                  />
                </div>
              )}
              <div className="relative z-10 flex-1 min-h-0 flex flex-col">
              {hasMessages ? (
                <>
                  <ChatMessageList
                    messages={chat.messages}
                    onRetry={chat.retryMessage}
                    onFeedback={chat.toggleFeedback}
                    onEditUserMessage={chat.editAndResendMessage}
                    onCreateQuizFromMessage={handleCreateQuizFromMessage}
                    onSummarizeFromMessage={handleSummarizeFromMessage}
                    onPlayVoice={canUseVoice ? handlePlayMessageVoice : undefined}
                    loadingVoiceMsgId={canUseVoice ? voice.loadingMessageId : null}
                    playingVoiceMsgId={canUseVoice ? voice.playingMessageId : null}
                    personas={personaState.personas}
                    emotions={personaState.emotions}
                    activePersona={personaState.activePersona}
                  />
                  {canUseVoice &&
                    (voice.voiceError || voice.pendingAudio) &&
                    !isVoiceSettingsOpen && (
                      <div className="px-4 pb-1.5">
                        <div className="max-w-3xl mx-auto rounded-xl border border-[#DFDDD6] bg-white px-3 py-2 text-xs text-[#1F1E1D] flex flex-wrap items-center justify-between gap-2 shadow-xs">
                          <div className="flex items-center gap-2 min-w-0 flex-1">
                            <Volume2 className="w-3.5 h-3.5 text-[#6B6A65] shrink-0" />
                            <span className="truncate">
                              {voice.voiceError || "สร้างเสียงพากย์พร้อมเล่นแล้ว"}
                            </span>
                          </div>
                          {voice.pendingAudio && (
                            <button
                              type="button"
                              onClick={() => void voice.playPendingAudio()}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#1F1E1D] text-white text-xs font-medium cursor-pointer shrink-0"
                            >
                              <Play className="w-3 h-3" />
                              <span>เล่นเสียง</span>
                            </button>
                          )}
                          <div className="flex items-center gap-2 shrink-0">
                            {!hasCustomVoiceKey && (
                              <button
                                type="button"
                                onClick={() => {
                                  voice.clearVoiceError();
                                  setIsApiKeyModalOpen(true);
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#1F1E1D] text-white text-xs font-medium cursor-pointer shrink-0"
                              >
                                <span>ใส่ API Key</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                voice.clearVoiceError();
                                setIsVoiceSettingsOpen(true);
                              }}
                              className="font-medium underline underline-offset-2 cursor-pointer"
                            >
                              ตั้งค่าเสียง
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                voice.clearVoiceError();
                                voice.stopPlayback();
                              }}
                              aria-label="ปิดแจ้งเตือน"
                              className="p-0.5 text-[#6B6A65] hover:text-[#1F1E1D] cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  <div
                    className={`shrink-0 w-full px-3 sm:px-4 pb-3 sm:pb-4 pt-1 ${
                      hasWallpaper ? "bg-transparent" : "bg-[var(--qc-bg)]"
                    }`}
                  >
                    <div className="w-full max-w-3xl mx-auto">
                      <ChatComposer
                        value={chatInput}
                        onChange={setChatInput}
                        onSubmit={handleSendChat}
                        onStop={chat.stopStreaming}
                        isStreaming={chat.isStreaming}
                        attachedItems={attachedHistoryItems}
                        attachedFiles={attachedFiles}
                        onOpenStudyHistory={() =>
                          setIsStudyHistoryModalOpen(true)
                        }
                        onRemoveAttachedItem={handleRemoveAttachedItem}
                        onAddFiles={handleAddFiles}
                        onRemoveAttachedFile={handleRemoveAttachedFile}
                      />
                    </div>
                  </div>
                </>
              ) : (
                <div className="flex-1 min-h-0 flex flex-col justify-between sm:justify-center px-3 sm:px-4 pb-4 sm:pb-12">
                  <EmptyChatPersonaHero
                    activePersona={personaState.activePersona}
                    activeEmotions={personaState.activeEmotions}
                    greetings={personaState.activeGreetings}
                    isGeneratingGreetings={personaState.isGeneratingGreetings}
                  />
                  <div className="w-full max-w-3xl mx-auto shrink-0">
                    <ChatComposer
                      value={chatInput}
                      onChange={setChatInput}
                      onSubmit={handleSendChat}
                      onStop={chat.stopStreaming}
                      isStreaming={chat.isStreaming}
                      attachedItems={attachedHistoryItems}
                      attachedFiles={attachedFiles}
                      onOpenStudyHistory={() =>
                        setIsStudyHistoryModalOpen(true)
                      }
                      onRemoveAttachedItem={handleRemoveAttachedItem}
                      onAddFiles={handleAddFiles}
                      onRemoveAttachedFile={handleRemoveAttachedFile}
                    />
                  </div>
                </div>
              )}
              </div>
            </motion.main>
          ) : activePage === "learn" ? (
            <motion.main
              key="learn-page"
              custom={slideDirection}
              initial={{ opacity: 0, x: slideDirection * 24 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: slideDirection * -24 }}
              transition={{ duration: 0.18, ease: "easeOut" }}
              className="flex-1 min-h-0 flex flex-col"
            >
              <LearningStudio
                core={core}
                onOpenApiKeyModal={() => setIsApiKeyModalOpen(true)}
                onSaveHistoryItem={historyState.saveHistoryItem}
              />
            </motion.main>
          ) : (
            <motion.main
              key="plan-page"
              custom={slideDirection}
              initial={{ opacity: 0, x: slideDirection * 24 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: slideDirection * -24 }}
              transition={{ duration: 0.18, ease: "easeOut" }}
              className="flex-1 min-h-0 flex flex-col"
            >
              <StudyPlannerView
                plans={planner.plans}
                mistakes={planner.mistakes}
                analytics={planner.analytics}
                isEnrichingPlanId={planner.isEnrichingPlanId}
                plannerError={planner.plannerError}
                hasCustomKey={Boolean(core.customApiKey)}
                onDismissError={() => planner.setPlannerError(null)}
                onCreatePlan={planner.createPlan}
                onEnrichPlan={(plan) => planner.enrichPlanWithAi(plan)}
                onToggleTask={planner.toggleTaskCompleted}
                onRebalancePlan={planner.rebalancePlan}
                onDeletePlan={planner.deletePlan}
                onToggleMistakeResolved={planner.toggleMistakeResolved}
                onDeleteMistake={planner.deleteMistake}
                onRepairMistakes={handleRepairMistakesFromPlan}
                onExportJson={planner.exportStudyDataJson}
                onAskTutor={handleAskTutorFromPlan}
                onStartLearnPractice={handleStartLearnFromPlan}
                onOpenApiKeyModal={() => setIsApiKeyModalOpen(true)}
              />
            </motion.main>
          )}
        </AnimatePresence>
      </div>

      {isApiKeyModalOpen && (
        <ApiKeyModal
          isOpen={isApiKeyModalOpen}
          onClose={() => setIsApiKeyModalOpen(false)}
          onKeyChange={(key) => {
            core.setCustomApiKey(key);
            voice.clearVoiceError();
          }}
        />
      )}

      {isPersonaModalOpen && (
        <PersonaModal
          isOpen={isPersonaModalOpen}
          onClose={() => setIsPersonaModalOpen(false)}
          personas={personaState.personas}
          emotions={personaState.emotions}
          activePersonaId={personaState.activePersonaId}
          isLoading={personaState.isLoading}
          onCreatePersona={personaState.createPersona}
          onUpdatePersona={personaState.updatePersona}
          onSaveEmotionsForPersona={personaState.saveEmotionsForPersona}
          onDeletePersona={personaState.deletePersona}
          onSelectPersona={personaState.selectPersona}
        />
      )}

      {isStudyHistoryModalOpen && (
        <StudyHistoryModal
          isOpen={isStudyHistoryModalOpen}
          onClose={() => setIsStudyHistoryModalOpen(false)}
          items={historyState.items}
          isLoading={historyState.isLoading}
          alreadySelectedIds={attachedHistoryItems.map((i) => i.id)}
          onConfirmSelection={handleConfirmStudyHistory}
        />
      )}

      {isFeedbackOpen && (
        <FeedbackModal
          isOpen={isFeedbackOpen}
          onClose={() => setIsFeedbackOpen(false)}
        />
      )}

      <AppearanceModal
        isOpen={isAppearanceModalOpen}
        onClose={() => setIsAppearanceModalOpen(false)}
      />

      {canUseVoice && isVoiceSettingsOpen && (
        <VoiceSettingsModal
          isOpen={isVoiceSettingsOpen}
          onClose={() => setIsVoiceSettingsOpen(false)}
          settings={voice.settings}
          personas={personaState.personas}
          loadingMessageId={voice.loadingMessageId}
          playingMessageId={voice.playingMessageId}
          pendingAudio={voice.pendingAudio}
          voiceError={voice.voiceError}
          onClearVoiceError={voice.clearVoiceError}
          onUpdateSettings={voice.updateSettings}
          onAssignPersonaGeminiVoice={voice.assignGeminiVoiceToPersona}
          onTestVoice={voice.testVoice}
          onPlayPendingAudio={voice.playPendingAudio}
          onStopPlayback={voice.stopPlayback}
          hasCustomApiKey={hasCustomVoiceKey}
          onOpenApiKeyModal={() => {
            setIsVoiceSettingsOpen(false);
            setIsApiKeyModalOpen(true);
          }}
        />
      )}
    </div>
  );
}

export default function Home() {
  const { user, authReady } = useFirebase();
  const visitSentRef = useRef(false);
  const userVisitLabel = user?.displayName || user?.email || "";

  useEffect(() => {
    if (!authReady || visitSentRef.current) return;
    visitSentRef.current = true;
    void notifyPageVisit(userVisitLabel || undefined);
  }, [authReady, userVisitLabel]);

  if (!authReady) {
    return (
      <div className="h-dvh flex items-center justify-center bg-[var(--qc-bg)] text-[#1F1E1D]">
        <Loader2 className="w-6 h-6 animate-spin text-[#6B6A65]" />
      </div>
    );
  }

  if (!user) {
    return <LoginWelcomeView />;
  }

  return <ChatWorkspace key={user.uid} userId={user.uid} />;
}
