"use client";

import React, { useState, useEffect, useMemo, useCallback } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Shuffle,
  Quote,
  AlertTriangle,
  Check,
  AlertCircle,
  Download,
  Clock,
} from "lucide-react";
import { Flashcard } from "@/types/exam";
import { useLanguage } from "@/lib/language-context";
import { useFirebase } from "@/lib/firebase-context";
import { SaveToHistoryButton } from "@/components/SaveToHistoryButton";
import {
  SrsCardState,
  SrsRating,
  computeNextSrsState,
  formatIntervalShort,
  isSrsCardDue,
  loadSrsCardMap,
  makeFlashcardSrsKey,
  previewSrsIntervals,
  saveSrsCardMap,
} from "@/lib/srs-flashcards";

interface FlashcardsViewProps {
  topic: string;
  cards: Flashcard[];
  onExit: () => void;
  hasCustomKey?: boolean;
  onOpenApiKeyModal?: () => void;
  onSaveToHistory?: () => Promise<void>;
  isSavedToHistory?: boolean;
}

export function FlashcardsView({
  topic,
  cards,
  onExit,
  onSaveToHistory,
  isSavedToHistory = false,
}: FlashcardsViewProps) {
  const { language } = useLanguage();
  const { user } = useFirebase();
  const srsUserId = user?.uid || "default";

  const [cardList, setCardList] = useState<Flashcard[]>(cards);
  const [currentIndex, setCurrentIndex] = useState<number>(0);
  const [isFlipped, setIsFlipped] = useState<boolean>(false);
  const [mastery, setMastery] = useState<Record<string, boolean>>({});
  const [srsMap, setSrsMap] = useState<Record<string, SrsCardState>>(() =>
    loadSrsCardMap(srsUserId)
  );
  const [onlyDue, setOnlyDue] = useState<boolean>(false);
  const [exportedMsg, setExportedMsg] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const timer = setTimeout(() => {
      setSrsMap(loadSrsCardMap(srsUserId));
      setNowMs(Date.now());
    }, 0);
    return () => clearTimeout(timer);
  }, [srsUserId]);

  const dueCount = useMemo(
    () =>
      cardList.filter((c) =>
        isSrsCardDue(srsMap[makeFlashcardSrsKey(c.term)], nowMs)
      ).length,
    [cardList, srsMap, nowMs]
  );

  const visibleCards = useMemo(() => {
    if (!onlyDue) return cardList;
    const due = cardList.filter((c) =>
      isSrsCardDue(srsMap[makeFlashcardSrsKey(c.term)], nowMs)
    );
    return due.length > 0 ? due : cardList;
  }, [cardList, onlyDue, srsMap, nowMs]);

  const total = visibleCards.length;
  const safeIndex = total > 0 ? currentIndex % total : 0;
  const currentCard = visibleCards[safeIndex];

  const masteredCount = Object.values(mastery).filter(Boolean).length;
  const masteryPercentage =
    cardList.length > 0
      ? Math.round((masteredCount / cardList.length) * 100)
      : 0;

  const currentSrsKey = currentCard
    ? makeFlashcardSrsKey(currentCard.term)
    : "";
  const currentSrsState = currentSrsKey ? srsMap[currentSrsKey] : undefined;
  const intervalPreviews = useMemo(
    () =>
      currentSrsKey
        ? previewSrsIntervals(currentSrsState, currentSrsKey, language)
        : { 1: "", 2: "", 3: "", 4: "" },
    [currentSrsKey, currentSrsState, language]
  );

  const handleFlip = () => {
    setIsFlipped((prev) => !prev);
  };

  const handleNext = useCallback(() => {
    if (total === 0) return;
    setIsFlipped(false);
    setCurrentIndex((prev) => (prev + 1) % total);
  }, [total]);

  const handlePrev = useCallback(() => {
    if (total === 0) return;
    setIsFlipped(false);
    setCurrentIndex((prev) => (prev - 1 + total) % total);
  }, [total]);

  const rateCardSrs = useCallback(
    (rating: SrsRating) => {
      if (!currentCard) return;
      const key = makeFlashcardSrsKey(currentCard.term);
      const now = Date.now();
      const updated = computeNextSrsState(srsMap[key], key, rating, now);
      const nextMap = { ...srsMap, [key]: updated };
      setSrsMap(nextMap);
      saveSrsCardMap(srsUserId, nextMap);
      setNowMs(now);

      setMastery((prev) => ({
        ...prev,
        [currentCard.id]: rating >= 3,
      }));
      handleNext();
    },
    [currentCard, handleNext, srsMap, srsUserId]
  );

  const handleShuffle = () => {
    setIsFlipped(false);
    const shuffled = [...cardList].sort(() => Math.random() - 0.5);
    setCardList(shuffled);
    setCurrentIndex(0);
  };

  const handleExportAnki = () => {
    // Format for Anki TSV import: Front \t Back \t Tags
    const ankiRows = cardList.map((card) => {
      const front = card.term.replace(/\t/g, " ").replace(/\n/g, "<br>");
      const back =
        `<div><strong>${language === "en" ? "Definition" : "นิยาม"}:</strong> ${card.definition.replace(/\n/g, "<br>")}</div>` +
        `<div style="margin-top:6px; color:#b45309;"><strong>${language === "en" ? "Exam Watchout" : "ข้อควรระวังในข้อสอบ"}:</strong> ${card.examWatchout.replace(/\n/g, "<br>")}</div>` +
        (card.sourceQuote
          ? `<div style="margin-top:6px; font-style:italic; font-size:11px; color:#64748b;">"${card.sourceQuote.replace(/\n/g, "<br>")}"</div>`
          : "");
      return `${front}\t${back}\tQuizCraft_${topic.replace(/\s+/g, "_")}`;
    });

    const fileContent =
      `#separator:tab\n#html:true\n#tags column:3\n` + ankiRows.join("\n");
    const blob = new Blob([fileContent], {
      type: "text/tab-separated-values;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `Anki_${topic.replace(/[^a-zA-Z0-9_\u0E00-\u0E7F]/g, "_")}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    setExportedMsg(
      language === "en"
        ? "Anki deck exported successfully!"
        : "ส่งออกไฟล์ Anki สำเร็จแล้ว!"
    );
    setTimeout(() => setExportedMsg(null), 3000);
  };

  // Keyboard shortcuts for Desktop & Tablet (Space, Arrows, 1-4 SRS ratings)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      if (e.code === "Space") {
        e.preventDefault();
        setIsFlipped((prev) => !prev);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        handleNext();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        handlePrev();
      } else if (e.key === "1") {
        e.preventDefault();
        rateCardSrs(1);
      } else if (e.key === "2") {
        e.preventDefault();
        rateCardSrs(2);
      } else if (e.key === "3") {
        e.preventDefault();
        rateCardSrs(3);
      } else if (e.key === "4") {
        e.preventDefault();
        rateCardSrs(4);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleNext, handlePrev, rateCardSrs]);

  if (!currentCard) return null;

  const isCurrentMastered = mastery[currentCard.id] === true;
  const isCurrentReview = mastery[currentCard.id] === false;
  const isDue = isSrsCardDue(currentSrsState, nowMs);

  return (
    <div className="max-w-4xl mx-auto space-y-5 pb-10">
      {/* Top Header */}
      <div className="bg-white rounded-2xl border border-[#E5E3DC] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <span className="text-xs font-semibold text-[#6B6A65] uppercase tracking-wider">
            {topic}
          </span>
          <h2 className="text-base sm:text-lg font-semibold text-[#1F1E1D] mt-0.5">
            {language === "en" ? "Concept Flashcards & Exam Traps" : "แฟลชการ์ดคีย์เวิร์ดสำคัญ"}
          </h2>
        </div>
        <div className="flex items-center flex-wrap gap-2">
          {onSaveToHistory && (
            <SaveToHistoryButton
              isSaved={isSavedToHistory}
              onSave={onSaveToHistory}
            />
          )}

          {/* Anki Export Button */}
          <button
            onClick={handleExportAnki}
            type="button"
            className="text-xs font-medium text-[#1F1E1D] px-3.5 py-2 rounded-xl border border-[#DFDDD6] bg-[#FAF9F5] hover:bg-[#EFECE4] transition-colors inline-flex items-center space-x-1.5 cursor-pointer"
            title={language === "en" ? "Export to Anki (.txt)" : "ส่งออกเป็นการ์ด Anki (.txt)"}
          >
            <Download className="w-3.5 h-3.5 text-[#6B6A65]" />
            <span>{language === "en" ? "Export Anki" : "ส่งออก Anki"}</span>
          </button>

          <button
            onClick={onExit}
            type="button"
            className="text-xs font-medium text-[#1F1E1D] px-3.5 py-2 rounded-xl border border-[#DFDDD6] bg-white hover:bg-[#FAF9F5] transition-colors cursor-pointer"
          >
            {language === "en" ? "Back to Modes" : "กลับหน้าหลัก"}
          </button>
        </div>
      </div>

      {exportedMsg && (
        <div className="p-3 bg-[#EFECE4] border border-[#DFDDD6] text-[#1F1E1D] text-xs sm:text-sm rounded-xl flex items-center justify-center gap-2 font-medium">
          <Check className="w-4 h-4 shrink-0" />
          <span>
            {exportedMsg} ({language === "en" ? "Ready for Anki Import" : "สามารถ Import เข้า Anki ได้ทันที"})
          </span>
        </div>
      )}

      {/* Progress, SRS Due Filter, and Mastery Bar */}
      <div className="bg-white rounded-2xl border border-[#E5E3DC] p-4 sm:p-5 space-y-2.5">
        <div className="flex items-center justify-between gap-2 flex-wrap text-xs sm:text-sm">
          <div className="flex items-center gap-2.5">
            <span className="font-medium text-[#1F1E1D]">
              {language === "en"
                ? `Card ${safeIndex + 1} of ${total}`
                : `การ์ดที่ ${safeIndex + 1} จาก ${total} ใบ`}
            </span>
            <button
              type="button"
              onClick={() => {
                setOnlyDue((prev) => !prev);
                setCurrentIndex(0);
                setIsFlipped(false);
              }}
              className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors cursor-pointer ${
                onlyDue
                  ? "bg-[#1F1E1D] text-white border-[#1F1E1D]"
                  : "bg-[#FAF9F5] text-[#6B6A65] border-[#DFDDD6] hover:text-[#1F1E1D]"
              }`}
            >
              {language === "en"
                ? `Due only (${dueCount})`
                : `เฉพาะถึงรอบทวน (${dueCount})`}
            </button>
          </div>
          <span className="text-[#1F1E1D] font-mono font-semibold">
            {language === "en"
              ? `Mastered: ${masteredCount}/${cardList.length} (${masteryPercentage}%)`
              : `แม่นยำแล้ว ${masteredCount}/${cardList.length} (${masteryPercentage}%)`}
          </span>
        </div>
        <div className="w-full bg-[#EFECE4] h-2 rounded-full overflow-hidden">
          <div
            className="bg-[#1F1E1D] h-full transition-all duration-300"
            style={{ width: `${masteryPercentage}%` }}
          />
        </div>
      </div>

      {/* Interactive Flip Card Container */}
      <div
        className="perspective-1000 min-h-[380px] sm:min-h-[430px] cursor-pointer select-none"
        onClick={handleFlip}
      >
        <div
          className={`w-full h-full min-h-[380px] sm:min-h-[430px] rounded-2xl border transition-all duration-300 p-6 sm:p-10 flex flex-col justify-between relative ${
            isFlipped
              ? "bg-[#FAF9F5] border-[#1F1E1D]"
              : "bg-white border-[#E5E3DC] hover:border-[#C9C6BE]"
          }`}
        >
          {/* Card Top Information */}
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-xs font-medium tracking-wider uppercase text-[#6B6A65]">
              {isFlipped
                ? language === "en"
                  ? "Explanation & Exam Traps (Back)"
                  : "คำอธิบาย & ข้อควรระวัง (ด้านหลัง)"
                : language === "en"
                ? "Key Term & Concept (Front)"
                : "คีย์เวิร์ดสำคัญ (ด้านหน้า)"}
            </span>
            <div className="flex items-center gap-2">
              <span
                className={`px-2.5 py-1 rounded-full text-[11px] font-medium border inline-flex items-center gap-1 ${
                  !currentSrsState
                    ? "bg-[#FAF9F5] text-[#6B6A65] border-[#DFDDD6]"
                    : isDue
                      ? "bg-[#F6EFE1] text-[#7D5313] border-[#E6D3B1]"
                      : "bg-[#E7F0EA] text-[#26543A] border-[#C6DDCE]"
                }`}
              >
                <Clock className="w-3 h-3 shrink-0" />
                <span>
                  {!currentSrsState
                    ? language === "en"
                      ? "New"
                      : "การ์ดใหม่"
                    : isDue
                      ? language === "en"
                        ? "Due now"
                        : "ถึงรอบทวน"
                      : language === "en"
                        ? `Next: ${formatIntervalShort(currentSrsState.intervalDays, "en")}`
                        : `ทวนอีก ${formatIntervalShort(currentSrsState.intervalDays, "th")}`}
                </span>
              </span>
              {isCurrentMastered && (
                <span className="px-3 py-1 rounded-full text-xs font-medium bg-[#1F1E1D] text-white inline-flex items-center">
                  <Check className="w-3.5 h-3.5 mr-1 inline shrink-0" />
                  {language === "en" ? "Mastered" : "แม่นยำแล้ว"}
                </span>
              )}
              {isCurrentReview && (
                <span className="px-3 py-1 rounded-full text-xs font-medium bg-[#EFECE4] text-[#1F1E1D] border border-[#DFDDD6] inline-flex items-center">
                  <AlertCircle className="w-3.5 h-3.5 mr-1 inline shrink-0" />
                  {language === "en" ? "Needs Review" : "ต้องทบทวนซ้ำ"}
                </span>
              )}
            </div>
          </div>

          {/* Card Center Content */}
          <div className="my-auto py-8 text-center space-y-4 max-w-2xl mx-auto w-full">
            {!isFlipped ? (
              <div className="space-y-3">
                <h3 className="text-2xl sm:text-3xl font-semibold text-[#1F1E1D] tracking-tight leading-tight">
                  {currentCard.term}
                </h3>
                <p className="text-xs text-[#6B6A65]">
                  {language === "en"
                    ? "(Press Spacebar or click card to flip)"
                    : "(กด Spacebar หรือคลิกการ์ดเพื่อพลิกดูเฉลย)"}
                </p>
              </div>
            ) : (
              <div className="space-y-5 text-left">
                <div className="text-base sm:text-lg text-[#1F1E1D] font-normal leading-relaxed">
                  {currentCard.definition}
                </div>

                {/* Exam Watchout */}
                <div className="p-4 bg-white rounded-xl border border-[#DFDDD6] text-xs sm:text-sm text-[#1F1E1D] space-y-1">
                  <div className="font-semibold flex items-center">
                    <AlertTriangle className="w-4 h-4 mr-1.5 text-[#1F1E1D] shrink-0" />
                    <span>{language === "en" ? "Exam Watchout & Pitfall:" : "ข้อควรระวังในห้องสอบ:"}</span>
                  </div>
                  <p className="leading-relaxed pl-5 text-[#4A4945]">
                    {currentCard.examWatchout}
                  </p>
                </div>

                {/* Source Quote */}
                {currentCard.sourceQuote && (
                  <div className="text-xs text-[#6B6A65] italic flex items-start space-x-1.5 pt-1">
                    <Quote className="w-4 h-4 text-[#9A9891] shrink-0 mt-0.5" />
                    <span className="line-clamp-2">&ldquo;{currentCard.sourceQuote}&rdquo;</span>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Flip Hint */}
          <div className="text-center text-xs text-[#6B6A65] border-t border-[#ECEAE3] pt-4 flex items-center justify-between">
            <span className="hidden sm:inline">
              {language === "en" ? "Press ← / → arrows to navigate" : "กดลูกศร ← / → เพื่อเลื่อนการ์ด"}
            </span>
            <span className="mx-auto sm:mx-0">
              {isFlipped
                ? language === "en"
                  ? "Click or press Spacebar to flip back"
                  : "คลิกหรือกด Spacebar เพื่อพลิกกลับ"
                : language === "en"
                ? "Click or press Spacebar to reveal answer"
                : "คลิกหรือกด Spacebar เพื่อดูเฉลย"}
            </span>
            <span className="hidden sm:inline">
              {language === "en"
                ? "Keys: 1 (Again) · 2 (Hard) · 3 (Good) · 4 (Easy)"
                : "กด 1 (ลืม) · 2 (ยาก) · 3 (จำได้) · 4 (แม่นมาก)"}
            </span>
          </div>
        </div>
      </div>

      {/* SM-2 Spaced Repetition & Navigation Control Bar */}
      <div className="bg-white rounded-2xl border border-[#E5E3DC] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        {/* Prev / Next */}
        <div className="flex items-center justify-between sm:justify-start gap-2 w-full lg:w-auto">
          <button
            type="button"
            onClick={handlePrev}
            className="px-4 py-2 rounded-xl text-xs sm:text-sm font-medium border border-[#DFDDD6] bg-white hover:bg-[#FAF9F5] text-[#1F1E1D] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <ChevronLeft className="w-4 h-4 text-[#6B6A65]" />
            <span>{language === "en" ? "Previous" : "การ์ดก่อนหน้า"}</span>
          </button>
          <button
            type="button"
            onClick={handleNext}
            className="px-4 py-2 rounded-xl text-xs sm:text-sm font-medium border border-[#DFDDD6] bg-white hover:bg-[#FAF9F5] text-[#1F1E1D] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <span>{language === "en" ? "Next" : "ถัดไป"}</span>
            <ChevronRight className="w-4 h-4 text-[#6B6A65]" />
          </button>
          <button
            type="button"
            onClick={handleShuffle}
            title={language === "en" ? "Shuffle cards" : "สลับลำดับการ์ด"}
            className="p-2 rounded-xl border border-[#DFDDD6] bg-white hover:bg-[#FAF9F5] text-[#1F1E1D] cursor-pointer transition-colors"
          >
            <Shuffle className="w-4 h-4" />
          </button>
        </div>

        {/* 4-Level SM-2 SRS Rating Buttons */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 w-full lg:w-auto">
          <button
            type="button"
            onClick={() => rateCardSrs(1)}
            className="px-3 py-2 rounded-xl bg-[#FDF8F6] hover:bg-[#F8E9E7] text-[#8E2B22] border border-[#E6C5C1] text-xs font-medium flex flex-col items-center justify-center cursor-pointer transition-colors"
          >
            <span>{language === "en" ? "Again (1)" : "ลืม (1)"}</span>
            <span className="text-[10px] opacity-80">{intervalPreviews[1]}</span>
          </button>
          <button
            type="button"
            onClick={() => rateCardSrs(2)}
            className="px-3 py-2 rounded-xl bg-[#FAF9F5] hover:bg-[#F6EFE1] text-[#7D5313] border border-[#E6D3B1] text-xs font-medium flex flex-col items-center justify-center cursor-pointer transition-colors"
          >
            <span>{language === "en" ? "Hard (2)" : "ยาก (2)"}</span>
            <span className="text-[10px] opacity-80">{intervalPreviews[2]}</span>
          </button>
          <button
            type="button"
            onClick={() => rateCardSrs(3)}
            className="px-3 py-2 rounded-xl bg-[#E7F0EA] hover:bg-[#D5E6DB] text-[#26543A] border border-[#C6DDCE] text-xs font-medium flex flex-col items-center justify-center cursor-pointer transition-colors"
          >
            <span>{language === "en" ? "Good (3)" : "จำได้ (3)"}</span>
            <span className="text-[10px] opacity-80">{intervalPreviews[3]}</span>
          </button>
          <button
            type="button"
            onClick={() => rateCardSrs(4)}
            className="px-3 py-2 rounded-xl bg-[#1F1E1D] hover:bg-[#33322F] text-white text-xs font-medium flex flex-col items-center justify-center cursor-pointer transition-colors"
          >
            <span>{language === "en" ? "Easy (4)" : "แม่นมาก (4)"}</span>
            <span className="text-[10px] opacity-80">{intervalPreviews[4]}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
