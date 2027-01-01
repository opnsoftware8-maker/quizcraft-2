"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import {
  Copy,
  Check,
  RotateCcw,
  ThumbsUp,
  ThumbsDown,
  BookOpen,
  ClipboardList,
  Sparkles,
  Calculator,
  Table2,
  Compass,
  PenLine,
  FileText,
  Volume2,
  Square,
  Loader2,
  Pencil,
  X,
} from "lucide-react";
import { MarkdownRenderer } from "@/components/MarkdownRenderer";
import { PersonaAvatar } from "@/components/PersonaAvatarIcon";
import { DataTableCard } from "@/components/DataTableCard";
import { DataTableModal } from "@/components/DataTableModal";
import { MathCanvasCard } from "@/components/MathCanvasCard";
import { MathCanvasModal } from "@/components/MathCanvasModal";
import { AiPersona, AiEmotion } from "@/lib/firestore-personas";
import { useLanguage } from "@/lib/language-context";
import { useTheme } from "@/lib/theme-context";
import { StructuredTableData, tableToTsv } from "@/lib/structured-table";
import { MathCanvasData } from "@/lib/math-canvas";
import {
  MistakeReviewData,
  extractLeakedToolPayloadsFromText,
  mistakeReviewToPlainText,
} from "@/lib/mistake-review";
import { MistakeReviewCard } from "@/components/MistakeReviewCard";
import { markdownToCleanPlainText } from "@/lib/plain-text";
import { type ChatUploadedFile, formatFileSize } from "@/lib/chat-files";

export interface ChatAttachmentMeta {
  id: string;
  type: "summary" | "quiz";
  title: string;
  subject: string;
}

export type ThinkingStage =
  | "analyzing"
  | "thinking"
  | "calculating"
  | "building_table"
  | "drawing_graph"
  | "composing";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  apiContent?: string;
  attachments?: ChatAttachmentMeta[];
  uploadedFiles?: ChatUploadedFile[];
  tables?: StructuredTableData[];
  mistakeReviews?: MistakeReviewData[];
  canvases?: MathCanvasData[];
  personaId?: string;
  personaName?: string;
  emotionId?: string;
  emotionLabel?: string;
  emotionImage?: string;
  thinkingStage?: ThinkingStage;
  status: "streaming" | "done" | "error";
  feedback: "up" | "down" | null;
}

interface ChatMessageListProps {
  messages: ChatMessage[];
  onRetry: (aiMessageId: string) => void;
  onFeedback: (aiMessageId: string, vote: "up" | "down") => void;
  onEditUserMessage?: (
    userMessageId: string,
    newContent: string,
    mode: "keep_latest" | "restart"
  ) => void;
  onCreateQuizFromMessage?: (msg: ChatMessage) => void;
  onSummarizeFromMessage?: (msg: ChatMessage) => void;
  onPlayVoice?: (msg: ChatMessage) => void;
  loadingVoiceMsgId?: string | null;
  playingVoiceMsgId?: string | null;
  personas?: AiPersona[];
  emotions?: AiEmotion[];
  activePersona?: AiPersona | null;
}

function getStageMeta(stage: ThinkingStage | undefined, language: "th" | "en") {
  const activeStage: ThinkingStage = stage || "analyzing";
  switch (activeStage) {
    case "calculating":
      return {
        key: "calculating",
        Icon: Calculator,
        label:
          language === "en"
            ? "Calculating formulas with Math.js..."
            : "กำลังคำนวณตัวเลขและสูตรด้วย Math.js...",
      };
    case "building_table":
      return {
        key: "building_table",
        Icon: Table2,
        label:
          language === "en"
            ? "Structuring comparison table..."
            : "กำลังจัดโครงสร้างตารางข้อมูล...",
      };
    case "drawing_graph":
      return {
        key: "drawing_graph",
        Icon: Compass,
        label:
          language === "en"
            ? "Plotting coordinate diagram..."
            : "กำลังวาดกราฟและพิกัดจำลอง...",
      };
    case "composing":
      return {
        key: "composing",
        Icon: PenLine,
        label:
          language === "en"
            ? "Preparing your answer..."
            : "กำลังเรียบเรียงคำตอบให้คุณ...",
      };
    case "thinking":
      return {
        key: "thinking",
        Icon: Sparkles,
        label:
          language === "en"
            ? "Thinking through the steps..."
            : "กำลังคิดวิเคราะห์ขั้นตอนคำตอบ...",
      };
    case "analyzing":
    default:
      return {
        key: "analyzing",
        Icon: Sparkles,
        label:
          language === "en"
            ? "Reading and analyzing your question..."
            : "กำลังอ่านและวิเคราะห์คำถาม...",
      };
  }
}

function ThinkingStatusIndicator({
  stage,
  language,
  compact = false,
}: {
  stage?: ThinkingStage;
  language: "th" | "en";
  compact?: boolean;
}) {
  const { key, Icon, label } = getStageMeta(stage, language);

  return (
    <div
      className={`inline-flex items-center gap-2.5 rounded-2xl border border-[#E5E3DC] bg-white/90 px-3 py-2 ${
        compact ? "mt-2.5" : "my-1"
      }`}
      aria-live="polite"
      aria-label={label}
    >
      {/* Pure GPU-composited pulsing orbital thinking icon */}
      <div className="relative flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#EFECE4] text-[#1F1E1D]">
        <span
          aria-hidden="true"
          className="thinking-orbital-ring pointer-events-none absolute inset-0 rounded-full border border-[#1F1E1D]/25"
        />
        <span
          key={key}
          className="thinking-stage-icon flex items-center justify-center"
        >
          <Icon className="h-3.5 w-3.5 text-[#1F1E1D]" />
        </span>
      </div>

      {/* Smooth stage label */}
      <div className="min-w-0 overflow-hidden">
        <span
          key={key}
          className="thinking-stage-label block text-[13.5px] font-medium leading-snug"
        >
          {label}
        </span>
      </div>

      {/* Pure GPU-composited wave dots */}
      <div className="flex items-center gap-1 pl-0.5 shrink-0" aria-hidden="true">
        <span className="thinking-wave-dot thinking-wave-dot-1 h-1.5 w-1.5 rounded-full bg-[#6B6A65]" />
        <span className="thinking-wave-dot thinking-wave-dot-2 h-1.5 w-1.5 rounded-full bg-[#6B6A65]" />
        <span className="thinking-wave-dot thinking-wave-dot-3 h-1.5 w-1.5 rounded-full bg-[#6B6A65]" />
      </div>
    </div>
  );
}

function UserMessageEditor({
  initialContent,
  hasAttachmentsOrFiles,
  hasSubsequentTurns,
  language,
  onCancel,
  onSubmit,
}: {
  initialContent: string;
  hasAttachmentsOrFiles: boolean;
  hasSubsequentTurns: boolean;
  language: "th" | "en";
  onCancel: () => void;
  onSubmit: (newContent: string, mode: "keep_latest" | "restart") => void;
}) {
  const [draft, setDraft] = useState<string>(initialContent);
  const [branchMode, setBranchMode] = useState<"keep_latest" | "restart">(
    "keep_latest"
  );
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.focus();
    const len = el.value.length;
    el.setSelectionRange(len, len);
  }, []);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 56), 224)}px`;
  }, [draft]);

  const canSubmit = draft.trim().length > 0 || hasAttachmentsOrFiles;

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!canSubmit) return;
    onSubmit(draft, hasSubsequentTurns ? branchMode : "restart");
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="w-full max-w-[94%] sm:max-w-[82%] rounded-2xl border border-[#CFCBC2] bg-white p-3.5 shadow-[0_2px_12px_rgba(31,30,29,0.06)] flex flex-col gap-3"
    >
      <textarea
        ref={textareaRef}
        rows={2}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onCancel();
          } else if (
            e.key === "Enter" &&
            !e.shiftKey &&
            !e.nativeEvent.isComposing
          ) {
            e.preventDefault();
            handleSubmit();
          }
        }}
        placeholder={
          language === "en"
            ? "Edit your question..."
            : "แก้ไขข้อความคำถามของคุณ..."
        }
        className="w-full bg-[#FAF9F5] border border-[#E5E3DC] focus:border-[#1F1E1D] rounded-xl px-3 py-2 text-[15.5px] leading-relaxed text-[#1F1E1D] placeholder:text-[#8C8A84] outline-hidden resize-none max-h-56 overflow-y-auto"
      />

      {hasSubsequentTurns && (
        <div
          role="radiogroup"
          aria-label={
            language === "en"
              ? "Choose how to handle later messages"
              : "เลือกวิธีจัดการข้อความหลังจากจุดนี้"
          }
          className="grid grid-cols-1 sm:grid-cols-2 gap-2"
        >
          <button
            type="button"
            role="radio"
            aria-checked={branchMode === "keep_latest"}
            onClick={() => setBranchMode("keep_latest")}
            className={`flex items-start gap-2.5 text-left rounded-xl border px-3 py-2 transition-colors cursor-pointer ${
              branchMode === "keep_latest"
                ? "border-[#1F1E1D] bg-[#FAF9F5]"
                : "border-[#E5E3DC] bg-white hover:bg-[#FAF9F5]"
            }`}
          >
            <span
              aria-hidden="true"
              className={`mt-0.5 w-4 h-4 rounded flex items-center justify-center border shrink-0 transition-colors ${
                branchMode === "keep_latest"
                  ? "bg-[#1F1E1D] border-[#1F1E1D] text-white"
                  : "bg-white border-[#CFCBC2] text-transparent"
              }`}
            >
              <Check className="w-3 h-3" />
            </span>
            <span className="min-w-0">
              <span className="block text-xs font-semibold text-[#1F1E1D]">
                {language === "en" ? "Keep latest content" : "คงเนื้อหาล่าสุด"}
              </span>
              <span className="block text-[11px] text-[#6B6A65] leading-snug mt-0.5">
                {language === "en"
                  ? "Keep later messages and re-answer this turn"
                  : "เก็บข้อความถัดไปไว้และถามใหม่เฉพาะจุดนี้"}
              </span>
            </span>
          </button>

          <button
            type="button"
            role="radio"
            aria-checked={branchMode === "restart"}
            onClick={() => setBranchMode("restart")}
            className={`flex items-start gap-2.5 text-left rounded-xl border px-3 py-2 transition-colors cursor-pointer ${
              branchMode === "restart"
                ? "border-[#1F1E1D] bg-[#FAF9F5]"
                : "border-[#E5E3DC] bg-white hover:bg-[#FAF9F5]"
            }`}
          >
            <span
              aria-hidden="true"
              className={`mt-0.5 w-4 h-4 rounded flex items-center justify-center border shrink-0 transition-colors ${
                branchMode === "restart"
                  ? "bg-[#1F1E1D] border-[#1F1E1D] text-white"
                  : "bg-white border-[#CFCBC2] text-transparent"
              }`}
            >
              <Check className="w-3 h-3" />
            </span>
            <span className="min-w-0">
              <span className="block text-xs font-semibold text-[#1F1E1D]">
                {language === "en"
                  ? "Restart from this point"
                  : "เริ่มต้นใหม่จากจุดนี้"}
              </span>
              <span className="block text-[11px] text-[#6B6A65] leading-snug mt-0.5">
                {language === "en"
                  ? "Remove later messages and restart here"
                  : "ลบข้อความหลังจากจุดนี้และเริ่มถามใหม่"}
              </span>
            </span>
          </button>
        </div>
      )}

      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-medium text-[#6B6A65] hover:text-[#1F1E1D] hover:bg-[#EFECE4] transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <X className="w-3.5 h-3.5" />
          <span>{language === "en" ? "Cancel" : "ยกเลิก"}</span>
        </button>
        <button
          type="submit"
          disabled={!canSubmit}
          className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
            canSubmit
              ? "bg-[#1F1E1D] hover:bg-[#33322F] text-white cursor-pointer"
              : "bg-[#1F1E1D]/35 text-white cursor-not-allowed"
          }`}
        >
          <Check className="w-3.5 h-3.5" />
          <span>
            {language === "en" ? "Save & Ask again" : "บันทึกและถามใหม่"}
          </span>
        </button>
      </div>
    </form>
  );
}

interface ChatMessageRowProps {
  msg: ChatMessage;
  language: "th" | "en";
  isCopied: boolean;
  isEditing?: boolean;
  hasSubsequentTurns?: boolean;
  avatarImage?: string;
  avatarAlt: string;
  onCopy: (msg: ChatMessage) => void;
  onRetry: (aiMessageId: string) => void;
  onFeedback: (aiMessageId: string, vote: "up" | "down") => void;
  onStartEdit?: (msgId: string) => void;
  onCancelEdit?: () => void;
  onConfirmEdit?: (
    userMessageId: string,
    newContent: string,
    mode: "keep_latest" | "restart"
  ) => void;
  onCreateQuizFromMessage?: (msg: ChatMessage) => void;
  onSummarizeFromMessage?: (msg: ChatMessage) => void;
  onPlayVoice?: (msg: ChatMessage) => void;
  isVoiceLoading?: boolean;
  isVoicePlaying?: boolean;
  onExpandTable: (table: StructuredTableData) => void;
  onExpandCanvas: (canvas: MathCanvasData) => void;
  userBubbleColor: string;
  userBubbleTextColor: string;
  aiBubbleEnabled: boolean;
  aiBubbleColor: string;
  aiBubbleTextColor: string;
  hasWallpaper: boolean;
}

const actionBtnBase =
  "inline-flex items-center gap-1.5 p-1.5 rounded-lg text-[#6B6A65] hover:text-[#1F1E1D] hover:bg-[#EFECE4] transition-colors cursor-pointer";

const MemoizedChatMessageRow = React.memo(function ChatMessageRow({
  msg,
  language,
  isCopied,
  isEditing = false,
  hasSubsequentTurns = false,
  avatarImage,
  avatarAlt,
  onCopy,
  onRetry,
  onFeedback,
  onStartEdit,
  onCancelEdit,
  onConfirmEdit,
  onCreateQuizFromMessage,
  onSummarizeFromMessage,
  onPlayVoice,
  isVoiceLoading,
  isVoicePlaying,
  onExpandTable,
  onExpandCanvas,
  userBubbleColor,
  userBubbleTextColor,
  aiBubbleEnabled,
  aiBubbleColor,
  aiBubbleTextColor,
  hasWallpaper,
}: ChatMessageRowProps) {
  const isUser = msg.role === "user";
  const isActivelyStreaming = !isUser && msg.status === "streaming";
  const recovered = React.useMemo(() => {
    if (isUser || isActivelyStreaming || !msg.content) {
      return {
        cleanText: msg.content,
        tables: [] as StructuredTableData[],
        mistakeReviews: [] as MistakeReviewData[],
        canvases: [] as MathCanvasData[],
      };
    }
    return extractLeakedToolPayloadsFromText(msg.content, msg.id);
  }, [isUser, isActivelyStreaming, msg.content, msg.id]);

  const renderedText = recovered.cleanText;
  const renderedTables = React.useMemo(
    () => (isUser ? [] : [...(msg.tables || []), ...recovered.tables]),
    [isUser, msg.tables, recovered.tables]
  );
  const renderedMistakeReviews = React.useMemo(
    () => (isUser ? [] : [...(msg.mistakeReviews || []), ...recovered.mistakeReviews]),
    [isUser, msg.mistakeReviews, recovered.mistakeReviews]
  );
  const renderedCanvases = React.useMemo(
    () => (isUser ? [] : [...(msg.canvases || []), ...recovered.canvases]),
    [isUser, msg.canvases, recovered.canvases]
  );

  if (isUser) {
    return (
      <div className="flex flex-col items-end gap-2 w-full">
        {msg.uploadedFiles && msg.uploadedFiles.length > 0 && (
          <div className="flex flex-wrap justify-end gap-2 max-w-[84%] sm:max-w-[74%]">
            {msg.uploadedFiles.map((file) => {
              const imageSrc =
                file.kind === "image"
                  ? file.previewUrl ||
                    (file.base64Data
                      ? `data:${file.mimeType || "image/jpeg"};base64,${file.base64Data}`
                      : "")
                  : "";

              if (file.kind === "image" && imageSrc) {
                return (
                  <div
                    key={file.id}
                    className="overflow-hidden rounded-2xl border border-[#E5E3DC] bg-white shadow-[0_1px_6px_rgba(31,30,29,0.05)] max-w-[260px]"
                  >
                    <Image
                      src={imageSrc}
                      alt={file.name}
                      width={260}
                      height={200}
                      referrerPolicy="no-referrer"
                      className="max-h-56 w-auto max-w-full object-contain bg-[#FAF9F5]"
                    />
                    <div className="px-2.5 py-1.5 border-t border-[#ECEAE3] bg-white flex items-center justify-between gap-2 text-[11px] text-[#6B6A65]">
                      <span className="truncate font-medium text-[#1F1E1D]">
                        {file.name}
                      </span>
                      <span className="shrink-0">{formatFileSize(file.size)}</span>
                    </div>
                  </div>
                );
              }

              return (
                <div
                  key={file.id}
                  className="inline-flex items-center gap-2 rounded-2xl bg-white border border-[#E5E3DC] px-3 py-2 text-xs text-[#1F1E1D]"
                >
                  <FileText className="w-4 h-4 text-[#6B6A65] shrink-0" />
                  <div className="min-w-0 max-w-[180px]">
                    <div className="font-medium truncate">{file.name}</div>
                    <div className="text-[11px] text-[#6B6A65]">
                      {file.kind === "pdf" ? "PDF" : file.kind === "image" ? (language === "en" ? "Image" : "รูปภาพ") : (language === "en" ? "File" : "ไฟล์")} · {formatFileSize(file.size)}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {msg.attachments && msg.attachments.length > 0 && (
          <div className="flex flex-wrap justify-end gap-1.5 max-w-[84%] sm:max-w-[74%]">
            {msg.attachments.map((att) => {
              const TypeIcon = att.type === "summary" ? BookOpen : ClipboardList;
              const typeLabel =
                att.type === "summary"
                  ? language === "en"
                    ? "Summary"
                    : "สรุปเนื้อหา"
                  : language === "en"
                    ? "Quiz"
                    : "แบบทดสอบ";
              return (
                <div
                  key={att.id}
                  className="inline-flex items-center gap-2 rounded-2xl bg-white border border-[#E5E3DC] px-3 py-1.5 text-xs text-[#1F1E1D]"
                >
                  <TypeIcon className="w-3.5 h-3.5 text-[#6B6A65] shrink-0" />
                  <span className="font-medium truncate max-w-[160px]">
                    {att.title}
                  </span>
                  <span className="text-[11px] text-[#6B6A65] shrink-0">
                    · {typeLabel}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {isEditing && onConfirmEdit && onCancelEdit ? (
          <UserMessageEditor
            initialContent={msg.content}
            hasAttachmentsOrFiles={Boolean(
              (msg.attachments && msg.attachments.length > 0) ||
                (msg.uploadedFiles && msg.uploadedFiles.length > 0)
            )}
            hasSubsequentTurns={hasSubsequentTurns}
            language={language}
            onCancel={onCancelEdit}
            onSubmit={(newContent, mode) =>
              onConfirmEdit(msg.id, newContent, mode)
            }
          />
        ) : (
          <>
            {msg.content.trim().length > 0 && (
              <div
                className="max-w-[84%] sm:max-w-[74%] rounded-3xl rounded-br-lg px-4 py-2.5 text-[15.5px] leading-relaxed whitespace-pre-wrap break-words shadow-xs"
                style={{
                  backgroundColor: userBubbleColor,
                  color: userBubbleTextColor,
                }}
              >
                {msg.content}
              </div>
            )}
            {onStartEdit && (
              <button
                type="button"
                onClick={() => onStartEdit(msg.id)}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs transition-colors cursor-pointer ${
                  hasWallpaper
                    ? "bg-white/80 backdrop-blur-xs text-[#1F1E1D] hover:bg-white shadow-2xs"
                    : "text-[#6B6A65] hover:text-[#1F1E1D] hover:bg-[var(--qc-surface)]"
                }`}
                aria-label={
                  language === "en" ? "Edit message" : "แก้ไขข้อความ"
                }
                title={language === "en" ? "Edit & ask again" : "แก้ไขและถามใหม่"}
              >
                <Pencil className="w-3.5 h-3.5 shrink-0" />
                <span>{language === "en" ? "Edit" : "แก้ไข"}</span>
              </button>
            )}
          </>
        )}
      </div>
    );
  }

  const hasTables = renderedTables.length > 0;
  const hasMistakeReviews = renderedMistakeReviews.length > 0;
  const hasCanvases = renderedCanvases.length > 0;
  const hasText = renderedText.trim().length > 0;
  const showThinkingBelowOrInline = isActivelyStreaming && !hasText;

  return (
    <div className="flex flex-col items-start w-full">
      {/* Persona / Emotion Profile Avatar above AI response bubble */}
      <div className="mb-1.5 flex items-center gap-2">
        <PersonaAvatar
          profileImage={avatarImage}
          alt={msg.emotionLabel ? `${avatarAlt} (${msg.emotionLabel})` : avatarAlt}
          sizeClass={msg.emotionLabel ? "w-9 h-9" : "w-8 h-8"}
        />
        {msg.emotionLabel && (
          <span className="inline-flex items-center px-2 py-0.5 rounded-lg bg-white border border-[#E5E3DC] text-[11px] font-medium text-[#1F1E1D]">
            {msg.emotionLabel}
          </span>
        )}
      </div>

      <div className="w-full">
        {hasText && (
          <div
            className={
              aiBubbleEnabled
                ? "inline-block max-w-full rounded-3xl rounded-tl-lg px-4 py-3 border shadow-xs"
                : hasWallpaper
                  ? "inline-block max-w-full rounded-2xl px-3.5 py-2.5 bg-white/85 backdrop-blur-xs shadow-xs"
                  : ""
            }
            style={
              aiBubbleEnabled
                ? {
                    backgroundColor: aiBubbleColor,
                    color: aiBubbleTextColor,
                    borderColor: "var(--qc-ai-bubble-border)",
                  }
                : undefined
            }
          >
            <MarkdownRenderer
              content={renderedText}
              isStreaming={isActivelyStreaming}
            />
          </div>
        )}
        {renderedMistakeReviews.map((rev) => (
          <MistakeReviewCard key={rev.id} review={rev} />
        ))}
        {renderedTables.map((tbl) => (
          <DataTableCard
            key={tbl.id}
            table={tbl}
            onExpand={onExpandTable}
          />
        ))}
        {renderedCanvases.map((cv) => (
          <MathCanvasCard
            key={cv.id}
            canvas={cv}
            onExpand={onExpandCanvas}
          />
        ))}

        {showThinkingBelowOrInline && (
          <div
            className={
              hasWallpaper || aiBubbleEnabled
                ? "inline-flex rounded-2xl px-3 py-1.5 bg-white/85 backdrop-blur-xs shadow-xs"
                : ""
            }
          >
            <ThinkingStatusIndicator
              stage={msg.thinkingStage}
              language={language}
              compact={hasTables || hasMistakeReviews || hasCanvases}
            />
          </div>
        )}
      </div>

      {/* Action Buttons under completed AI responses */}
      {msg.status !== "streaming" && (
        <div
          className={`mt-2.5 flex flex-wrap items-center gap-1 ${
            hasWallpaper
              ? "inline-flex rounded-xl bg-white/85 backdrop-blur-xs px-1.5 py-1 shadow-xs border border-black/5"
              : ""
          }`}
        >
          {/* 1. Copy */}
          <button
            type="button"
            onClick={() => onCopy(msg)}
            className={actionBtnBase}
            aria-label={language === "en" ? "Copy response" : "คัดลอกคำตอบ"}
            title={language === "en" ? "Copy" : "คัดลอก"}
          >
            {isCopied ? (
              <>
                <Check className="w-4 h-4 shrink-0" />
                <span className="text-xs font-medium">
                  {language === "en" ? "Copied" : "คัดลอกแล้ว"}
                </span>
              </>
            ) : (
              <Copy className="w-4 h-4 shrink-0" />
            )}
          </button>

          {/* 2. Retry */}
          <button
            type="button"
            onClick={() => onRetry(msg.id)}
            className={actionBtnBase}
            aria-label={language === "en" ? "Retry response" : "ลองใหม่"}
            title={language === "en" ? "Retry" : "ลองใหม่"}
          >
            <RotateCcw className="w-4 h-4 shrink-0" />
          </button>

          {/* 3. Thumbs Up */}
          <button
            type="button"
            onClick={() => onFeedback(msg.id, "up")}
            aria-pressed={msg.feedback === "up"}
            className={`inline-flex items-center gap-1.5 p-1.5 rounded-lg transition-colors cursor-pointer ${
              msg.feedback === "up"
                ? "bg-[#E6E2D8] text-[#1F1E1D]"
                : "text-[#6B6A65] hover:text-[#1F1E1D] hover:bg-[#EFECE4]"
            }`}
            aria-label={language === "en" ? "Good response" : "เยี่ยม"}
            title={language === "en" ? "Helpful" : "เยี่ยม"}
          >
            <ThumbsUp
              className="w-4 h-4 shrink-0"
              fill={msg.feedback === "up" ? "currentColor" : "none"}
            />
          </button>

          {/* 4. Thumbs Down */}
          <button
            type="button"
            onClick={() => onFeedback(msg.id, "down")}
            aria-pressed={msg.feedback === "down"}
            className={`inline-flex items-center gap-1.5 p-1.5 rounded-lg transition-colors cursor-pointer ${
              msg.feedback === "down"
                ? "bg-[#E6E2D8] text-[#1F1E1D]"
                : "text-[#6B6A65] hover:text-[#1F1E1D] hover:bg-[#EFECE4]"
            }`}
            aria-label={language === "en" ? "Bad response" : "แย่"}
            title={language === "en" ? "Not helpful" : "แย่"}
          >
            <ThumbsDown
              className="w-4 h-4 shrink-0"
              fill={msg.feedback === "down" ? "currentColor" : "none"}
            />
          </button>

          {/* Gemini Voice Dubbing */}
          {msg.status === "done" && hasText && onPlayVoice && (
            <button
              type="button"
              onClick={() => onPlayVoice(msg)}
              className={`inline-flex items-center gap-1.5 px-2 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                isVoicePlaying || isVoiceLoading
                  ? "bg-[#1F1E1D] text-white"
                  : "text-[#6B6A65] hover:text-[#1F1E1D] hover:bg-[#EFECE4]"
              }`}
              aria-label={
                isVoiceLoading
                  ? language === "en"
                    ? "Synthesizing voice..."
                    : "กำลังสร้างเสียงพากย์..."
                  : isVoicePlaying
                    ? language === "en"
                      ? "Stop voice"
                      : "หยุดเสียงพากย์"
                    : language === "en"
                      ? "Listen with Gemini voice"
                      : "ฟังเสียงพากย์ Gemini"
              }
              title={
                isVoiceLoading
                  ? language === "en"
                    ? "Synthesizing..."
                    : "กำลังสร้างเสียงพากย์..."
                  : isVoicePlaying
                    ? language === "en"
                      ? "Stop"
                      : "หยุดเสียงพากย์"
                    : language === "en"
                      ? "Listen"
                      : "ฟังเสียง"
              }
            >
              {isVoiceLoading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : isVoicePlaying ? (
                <Square className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <Volume2 className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>
                {isVoiceLoading
                  ? language === "en"
                    ? "Synthesizing..."
                    : "กำลังพากย์..."
                  : isVoicePlaying
                    ? language === "en"
                      ? "Stop"
                      : "หยุด"
                    : language === "en"
                      ? "Listen"
                      : "ฟังเสียง"}
              </span>
            </button>
          )}

          {/* 5 & 6. Create Quiz + Summarize directly from this response */}
          {msg.status === "done" &&
            (hasText || hasTables || hasMistakeReviews || hasCanvases) &&
            (onCreateQuizFromMessage || onSummarizeFromMessage) && (
              <>
                <span
                  className="mx-1 h-4 w-px bg-[#E5E3DC]"
                  aria-hidden="true"
                />
                {onCreateQuizFromMessage && (
                  <button
                    type="button"
                    onClick={() => onCreateQuizFromMessage(msg)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-[#1F1E1D] bg-[#EFECE4]/70 hover:bg-[#EFECE4] transition-colors cursor-pointer"
                    aria-label={
                      language === "en"
                        ? "Create quiz from this response"
                        : "ทำแบบทดสอบจากคำตอบนี้"
                    }
                  >
                    <ClipboardList className="w-3.5 h-3.5 shrink-0 text-[#6B6A65]" />
                    <span>{language === "en" ? "Create Quiz" : "ทำแบบทดสอบ"}</span>
                  </button>
                )}
                {onSummarizeFromMessage && (
                  <button
                    type="button"
                    onClick={() => onSummarizeFromMessage(msg)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-[#1F1E1D] bg-[#EFECE4]/70 hover:bg-[#EFECE4] transition-colors cursor-pointer"
                    aria-label={
                      language === "en"
                        ? "Summarize this response"
                        : "สรุปเนื้อหาจากคำตอบนี้"
                    }
                  >
                    <BookOpen className="w-3.5 h-3.5 shrink-0 text-[#6B6A65]" />
                    <span>{language === "en" ? "Summarize" : "สรุปเนื้อหา"}</span>
                  </button>
                )}
              </>
            )}
        </div>
      )}
    </div>
  );
});

export function ChatMessageList({
  messages,
  onRetry,
  onFeedback,
  onEditUserMessage,
  onCreateQuizFromMessage,
  onSummarizeFromMessage,
  onPlayVoice,
  loadingVoiceMsgId,
  playingVoiceMsgId,
  personas = [],
  emotions = [],
  activePersona = null,
}: ChatMessageListProps) {
  const { language } = useLanguage();
  const { settings: themeSettings } = useTheme();
  const hasWallpaper = Boolean(themeSettings.chatBgImage);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const innerListRef = useRef<HTMLDivElement>(null);
  const scrollRafRef = useRef<number | null>(null);
  const shouldAutoScrollRef = useRef<boolean>(true);
  const prevMessageCountRef = useRef<number>(messages.length);
  const lastScrollHeightRef = useRef<number>(0);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [expandedTable, setExpandedTable] = useState<StructuredTableData | null>(
    null
  );
  const [expandedCanvas, setExpandedCanvas] = useState<MathCanvasData | null>(
    null
  );

  const handleStartEdit = useCallback((msgId: string) => {
    setEditingMsgId(msgId);
  }, []);

  const handleCancelEdit = useCallback(() => {
    setEditingMsgId(null);
  }, []);

  const handleConfirmEdit = useCallback(
    (
      userMessageId: string,
      newContent: string,
      mode: "keep_latest" | "restart"
    ) => {
      setEditingMsgId(null);
      onEditUserMessage?.(userMessageId, newContent, mode);
    },
    [onEditUserMessage]
  );

  const handleScroll = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    shouldAutoScrollRef.current = distanceFromBottom < 120;
  }, []);

  useEffect(() => {
    const isNewMessageAdded = messages.length > prevMessageCountRef.current;
    prevMessageCountRef.current = messages.length;

    if (isNewMessageAdded) {
      shouldAutoScrollRef.current = true;
    }

    if (!shouldAutoScrollRef.current) return;

    if (scrollRafRef.current !== null) {
      cancelAnimationFrame(scrollRafRef.current);
    }

    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      const el = scrollContainerRef.current;
      if (!el) return;
      const nextHeight = el.scrollHeight;
      if (isNewMessageAdded || nextHeight !== lastScrollHeightRef.current) {
        lastScrollHeightRef.current = nextHeight;
        el.scrollTop = nextHeight;
      }
    });
  }, [messages]);

  useEffect(() => {
    const innerEl = innerListRef.current;
    if (!innerEl || typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver(() => {
      if (!shouldAutoScrollRef.current) return;
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
      }
      scrollRafRef.current = requestAnimationFrame(() => {
        scrollRafRef.current = null;
        const el = scrollContainerRef.current;
        if (!el || !shouldAutoScrollRef.current) return;
        const nextHeight = el.scrollHeight;
        if (nextHeight !== lastScrollHeightRef.current) {
          lastScrollHeightRef.current = nextHeight;
          el.scrollTop = nextHeight;
        }
      });
    });

    observer.observe(innerEl);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
      }
    };
  }, []);

  const handleCopy = useCallback(async (msg: ChatMessage) => {
    const parts: string[] = [];
    const recovered = extractLeakedToolPayloadsFromText(msg.content, msg.id);
    if (recovered.cleanText.trim()) {
      parts.push(markdownToCleanPlainText(recovered.cleanText));
    }
    const allReviews = [...(msg.mistakeReviews || []), ...recovered.mistakeReviews];
    for (const rev of allReviews) {
      parts.push(mistakeReviewToPlainText(rev));
    }
    const allTables = [...(msg.tables || []), ...recovered.tables];
    for (const tbl of allTables) {
      parts.push(`${tbl.title}\n${tableToTsv(tbl)}`);
    }
    const allCanvases = [...(msg.canvases || []), ...recovered.canvases];
    for (const cv of allCanvases) {
      parts.push(`[${cv.title}]`);
    }
    const text = parts.join("\n\n");
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(msg.id);
      setTimeout(() => {
        setCopiedId((current) => (current === msg.id ? null : current));
      }, 1800);
    } catch {
      // ignore clipboard failures
    }
  }, []);

  return (
    <div
      ref={scrollContainerRef}
      onScroll={handleScroll}
      className="chat-scroll-container flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-4 pt-3 pb-6"
    >
      <div ref={innerListRef} className="w-full max-w-3xl mx-auto flex flex-col gap-5">
        {messages.map((msg, idx) => {
          let avatarImage: string | undefined;
          let avatarAlt = "AI";
          if (msg.role === "assistant") {
            const targetPersonaKey =
              msg.personaId !== undefined
                ? msg.personaId || "default"
                : activePersona?.id || "default";

            if (msg.personaId !== undefined) {
              if (msg.personaId === "") {
                avatarImage = "";
                avatarAlt = language === "en" ? "Default" : "เริ่มต้น";
              } else {
                const matched = personas.find((p) => p.id === msg.personaId);
                avatarImage = matched?.profileImage || "";
                avatarAlt = matched?.name || msg.personaName || "AI";
              }
            } else {
              avatarImage = activePersona?.profileImage || "";
              avatarAlt = activePersona?.name || "AI";
            }

            if (msg.emotionId || msg.emotionLabel) {
              const matchedEmotion =
                emotions.find((e) => msg.emotionId && e.id === msg.emotionId) ||
                emotions.find(
                  (e) =>
                    e.personaId === targetPersonaKey &&
                    msg.emotionLabel &&
                    e.label.toLowerCase() === msg.emotionLabel.toLowerCase()
                );
              if (matchedEmotion?.image) {
                avatarImage = matchedEmotion.image;
              } else if (msg.emotionImage) {
                avatarImage = msg.emotionImage;
              }
            }
          }

          const hasSubsequentTurns =
            msg.role === "user" &&
            (messages[idx + 1]?.role === "assistant" ? idx + 2 : idx + 1) <
              messages.length;

          return (
            <MemoizedChatMessageRow
              key={msg.id}
              msg={msg}
              language={language}
              isCopied={copiedId === msg.id}
              isEditing={editingMsgId === msg.id}
              hasSubsequentTurns={hasSubsequentTurns}
              avatarImage={avatarImage}
              avatarAlt={avatarAlt}
              onCopy={handleCopy}
              onRetry={onRetry}
              onFeedback={onFeedback}
              onStartEdit={onEditUserMessage ? handleStartEdit : undefined}
              onCancelEdit={handleCancelEdit}
              onConfirmEdit={onEditUserMessage ? handleConfirmEdit : undefined}
              onCreateQuizFromMessage={onCreateQuizFromMessage}
              onSummarizeFromMessage={onSummarizeFromMessage}
              onPlayVoice={onPlayVoice}
              isVoiceLoading={loadingVoiceMsgId === msg.id}
              isVoicePlaying={playingVoiceMsgId === msg.id}
              onExpandTable={setExpandedTable}
              onExpandCanvas={setExpandedCanvas}
              userBubbleColor={themeSettings.userBubbleColor}
              userBubbleTextColor={themeSettings.userBubbleTextColor}
              aiBubbleEnabled={themeSettings.aiBubbleEnabled}
              aiBubbleColor={themeSettings.aiBubbleColor}
              aiBubbleTextColor={themeSettings.aiBubbleTextColor}
              hasWallpaper={hasWallpaper}
            />
          );
        })}

        <div className="h-2 shrink-0" />
      </div>

      <DataTableModal
        table={expandedTable}
        onClose={() => setExpandedTable(null)}
      />

      <MathCanvasModal
        canvas={expandedCanvas}
        onClose={() => setExpandedCanvas(null)}
      />
    </div>
  );
}
