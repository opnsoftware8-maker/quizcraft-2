"use client";

import React, { useState, useCallback, useEffect, useRef } from "react";
import dynamic from "next/dynamic";
import { Loader2, Play, Volume2, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { Header, AppPage, ChatMode } from "@/components/Header";
import { ChatComposer } from "@/components/ChatComposer";
import { ChatMessageList, type ChatMessage } from "@/components/ChatMessageList";
import { EmptyChatPersonaHero } from "@/components/EmptyChatPersonaHero";
import { LoginWelcomeView } from "@/components/LoginWelcomeView";
import { useOpenSolverCore } from "@/hooks/useOpenSolverCore";
import { useChatStream } from "@/hooks/useChatStream";
import { usePersonas } from "@/hooks/usePersonas";
import { useStudyHistory } from "@/hooks/useStudyHistory";
import { useVoiceDubbing } from "@/hooks/useVoiceDubbing";
import type { StudyHistoryItem } from "@/lib/firestore-study-history";
import { type ChatUploadedFile, MAX_CHAT_FILES } from "@/lib/chat-files";
import { tableToTsv } from "@/lib/structured-table";
import { useLanguage } from "@/lib/language-context";
import { useFirebase } from "@/lib/firebase-context";
import { isVoiceOwnerAdmin } from "@/lib/voice-access";
import {
  subscribeMyVoiceAccess,
  subscribeVoiceAccessGrants,
  grantVoiceAccessByEmail,
  revokeVoiceAccessByUid,
  type VoiceAccessGrantRecord,
} from "@/lib/firestore-voice-access";
import { retryDynamicImport } from "@/lib/chunk-recovery";
import { notifyPageVisit } from "@/lib/analytics";

const LearningStudio = dynamic(
  () =>
    retryDynamicImport(() =>
      import("@/components/LearningStudio").then((m) => m.LearningStudio)
    ),
  { ssr: false }
);
const ApiKeyModal = dynamic(
  () =>
    retryDynamicImport(() =>
      import("@/components/ApiKeyModal").then((m) => m.ApiKeyModal)
    ),
  { ssr: false }
);
const PersonaModal = dynamic(
  () =>
    retryDynamicImport(() =>
      import("@/components/PersonaModal").then((m) => m.PersonaModal)
    ),
  { ssr: false }
);
const StudyHistoryModal = dynamic(
  () =>
    retryDynamicImport(() =>
      import("@/components/StudyHistoryModal").then((m) => m.StudyHistoryModal)
    ),
  { ssr: false }
);
const FeedbackModal = dynamic(
  () =>
    retryDynamicImport(() =>
      import("@/components/FeedbackModal").then((m) => m.FeedbackModal)
    ),
  { ssr: false }
);
const VoiceSettingsModal = dynamic(
  () =>
    retryDynamicImport(() =>
      import("@/components/VoiceSettingsModal").then(
        (m) => m.VoiceSettingsModal
      )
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
  const { user, authReady } = useFirebase();
  const isVoiceAdmin = isVoiceOwnerAdmin(user);
  const [hasDynamicVoiceGrant, setHasDynamicVoiceGrant] =
    useState<boolean>(false);
  const [grantedVoiceUsers, setGrantedVoiceUsers] = useState<
    VoiceAccessGrantRecord[]
  >([]);
  const canUseVoice =
    isVoiceAdmin || (Boolean(user?.uid) && hasDynamicVoiceGrant);
  const core = useOpenSolverCore();
  const personaState = usePersonas(userId, {
    customApiKey: core.customApiKey,
    isKeyReady: core.isStorageLoaded,
    language,
  });
  const historyState = useStudyHistory(userId);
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

  useEffect(() => {
    if (!authReady || !user?.uid || isVoiceAdmin) {
      return;
    }
    return subscribeMyVoiceAccess(user, setHasDynamicVoiceGrant);
  }, [authReady, user, isVoiceAdmin]);

  useEffect(() => {
    if (!authReady || !isVoiceAdmin || !isVoiceSettingsOpen || !user?.uid) {
      return;
    }
    return subscribeVoiceAccessGrants(user, setGrantedVoiceUsers);
  }, [authReady, isVoiceAdmin, isVoiceSettingsOpen, user]);

  const handleGrantVoiceEmail = useCallback(
    async (email: string) => {
      return grantVoiceAccessByEmail(email, user);
    },
    [user]
  );

  const handleRevokeVoiceAccess = useCallback(
    async (targetUid: string) => {
      return revokeVoiceAccessByUid(targetUid, user);
    },
    [user]
  );

  const voice = useVoiceDubbing({
    enabled: canUseVoice,
    customApiKey: core.customApiKey,
  });
  const prevStreamingRef = useRef<boolean>(false);
  const autoDubbedIdsRef = useRef<Set<string>>(new Set());

  const handleChangePage = (page: AppPage) => {
    if (page === activePage) return;
    setSlideDirection(page === "learn" ? 1 : -1);
    setActivePage(page);
  };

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

  return (
    <div className="h-dvh overflow-hidden flex flex-col bg-[#FAF9F5] text-[#1F1E1D]">
      <Header
        activePage={activePage}
        onChangePage={handleChangePage}
        onOpenApiKeyModal={() => setIsApiKeyModalOpen(true)}
        onOpenPersonaModal={() => setIsPersonaModalOpen(true)}
        onOpenVoiceSettings={
          canUseVoice ? () => setIsVoiceSettingsOpen(true) : undefined
        }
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
              className="flex-1 min-h-0 flex flex-col"
            >
              {hasMessages ? (
                <>
                  <ChatMessageList
                    messages={chat.messages}
                    onRetry={chat.retryMessage}
                    onFeedback={chat.toggleFeedback}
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
                  <div className="shrink-0 w-full px-3 sm:px-4 pb-3 sm:pb-4 pt-1 bg-[#FAF9F5]">
                    <div className="w-full max-w-3xl mx-auto">
                      <ChatComposer
                        value={chatInput}
                        onChange={setChatInput}
                        onSubmit={handleSendChat}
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
            </motion.main>
          ) : (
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
          )}
        </AnimatePresence>
      </div>

      <ApiKeyModal
        isOpen={isApiKeyModalOpen}
        onClose={() => setIsApiKeyModalOpen(false)}
        onKeyChange={(key) => core.setCustomApiKey(key)}
      />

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

      <StudyHistoryModal
        isOpen={isStudyHistoryModalOpen}
        onClose={() => setIsStudyHistoryModalOpen(false)}
        items={historyState.items}
        isLoading={historyState.isLoading}
        alreadySelectedIds={attachedHistoryItems.map((i) => i.id)}
        onConfirmSelection={handleConfirmStudyHistory}
      />

      <FeedbackModal
        isOpen={isFeedbackOpen}
        onClose={() => setIsFeedbackOpen(false)}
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
          isVoiceAdmin={isVoiceAdmin}
          grantedVoiceUsers={grantedVoiceUsers}
          onGrantVoiceEmail={handleGrantVoiceEmail}
          onRevokeVoiceAccess={handleRevokeVoiceAccess}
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
      <div className="h-dvh flex items-center justify-center bg-[#FAF9F5] text-[#1F1E1D]">
        <Loader2 className="w-6 h-6 animate-spin text-[#6B6A65]" />
      </div>
    );
  }

  if (!user) {
    return <LoginWelcomeView />;
  }

  return <ChatWorkspace key={user.uid} userId={user.uid} />;
}
