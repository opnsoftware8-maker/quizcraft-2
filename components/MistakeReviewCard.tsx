"use client";

import React from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ClipboardList,
  Lightbulb,
  X,
  XCircle,
} from "lucide-react";
import type { MistakeReviewData } from "@/lib/mistake-review";
import { useLanguage } from "@/lib/language-context";

interface MistakeReviewCardProps {
  review: MistakeReviewData;
}

export function MistakeReviewCard({ review }: MistakeReviewCardProps) {
  const { language } = useLanguage();

  const wrongCount = review.items.filter((it) => it.status !== "correct").length;
  const totalCount = review.items.length;

  return (
    <div className="my-3 w-full rounded-2xl border border-[#E5E3DC] bg-white overflow-hidden">
      {/* Monochrome Card Header */}
      <div className="px-4 py-3 border-b border-[#E5E3DC] bg-[#FAF9F5] flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <ClipboardList className="w-4 h-4 text-[#1F1E1D] shrink-0" />
          <h4 className="text-[14px] font-semibold text-[#1F1E1D] truncate">
            {review.title}
          </h4>
        </div>

        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg border border-[#DFDDD6] bg-white text-[11.5px] font-medium text-[#1F1E1D] tabular-nums shrink-0">
          <XCircle className="w-3.5 h-3.5 text-[#6B6A65] shrink-0" />
          <span>
            {wrongCount > 0
              ? language === "en"
                ? `${wrongCount} missed`
                : `ผิด ${wrongCount} ข้อ`
              : language === "en"
                ? `${totalCount} items`
                : `${totalCount} ข้อ`}
          </span>
        </span>
      </div>

      {/* Monochrome Mistake & Explanation Items */}
      <div className="divide-y divide-[#E5E3DC] bg-white">
        {review.items.map((item, idx) => {
          const isCorrect = item.status === "correct";
          return (
            <div
              key={`${review.id}-item-${idx}`}
              className="p-3.5 sm:p-4 space-y-2.5"
            >
              {/* Item Title & Status Symbol */}
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <span
                    className={`w-6 h-6 rounded-lg flex items-center justify-center text-xs font-semibold shrink-0 mt-0.5 ${
                      isCorrect
                        ? "bg-[#1F1E1D] text-white"
                        : "bg-[#EFECE4] text-[#1F1E1D] border border-[#D4D1C8]"
                    }`}
                  >
                    {item.questionNumber || idx + 1}
                  </span>
                  <div className="text-[14px] font-semibold text-[#1F1E1D] leading-snug break-words">
                    {item.topic}
                  </div>
                </div>

                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-medium shrink-0 border ${
                    isCorrect
                      ? "bg-[#EFECE4] text-[#1F1E1D] border-[#D4D1C8]"
                      : "bg-[#FAF9F5] text-[#6B6A65] border-[#DFDDD6]"
                  }`}
                >
                  {isCorrect ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#1F1E1D] shrink-0" />
                  ) : (
                    <XCircle className="w-3.5 h-3.5 text-[#6B6A65] shrink-0" />
                  )}
                  <span>
                    {isCorrect
                      ? language === "en"
                        ? "Correct"
                        : "ถูกต้อง"
                      : language === "en"
                        ? "Incorrect"
                        : "ตอบผิด"}
                  </span>
                </span>
              </div>

              {/* Wrong vs Right Comparison Blocks (Monochrome Symbols Only) */}
              <div className="space-y-2 pl-0 sm:pl-8.5">
                {item.wrongAnswer && (
                  <div className="rounded-xl border border-[#DFDDD6] bg-[#FAF9F5] px-3 py-2 flex items-start gap-2.5">
                    <X
                      className="w-4 h-4 text-[#6B6A65] shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="text-[11px] font-medium text-[#6B6A65]">
                        {language === "en"
                          ? "What was wrong / misconception"
                          : "สิ่งที่ตอบผิด / เข้าใจผิด"}
                      </div>
                      <p className="text-[13.5px] text-[#4A4945] leading-relaxed break-words">
                        {item.wrongAnswer}
                      </p>
                    </div>
                  </div>
                )}

                <div className="rounded-xl border border-[#1F1E1D]/25 bg-[#EFECE4] px-3 py-2 flex items-start gap-2.5">
                  <Check
                    className="w-4 h-4 text-[#1F1E1D] shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="text-[11px] font-semibold text-[#1F1E1D]">
                      {language === "en" ? "Correct answer" : "สิ่งที่ถูกต้อง"}
                    </div>
                    <p className="text-[13.5px] font-medium text-[#1F1E1D] leading-relaxed break-words">
                      {item.correctAnswer}
                    </p>
                  </div>
                </div>

                {item.explanation && (
                  <div className="rounded-xl border border-[#E5E3DC] bg-white px-3 py-2 flex items-start gap-2.5">
                    <Lightbulb
                      className="w-4 h-4 text-[#1F1E1D] shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="text-[11px] font-semibold text-[#1F1E1D]">
                        {language === "en" ? "Explanation" : "คำอธิบาย"}
                      </div>
                      <p className="text-[13px] text-[#4A4945] leading-relaxed break-words">
                        {item.explanation}
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Optional Footer Takeaway */}
      {review.summary && (
        <div className="px-4 py-2.5 border-t border-[#E5E3DC] bg-[#FAF9F5] flex items-start gap-2 text-xs text-[#4A4945]">
          <AlertCircle className="w-3.5 h-3.5 text-[#1F1E1D] shrink-0 mt-0.5" />
          <span className="leading-relaxed">{review.summary}</span>
        </div>
      )}
    </div>
  );
}
