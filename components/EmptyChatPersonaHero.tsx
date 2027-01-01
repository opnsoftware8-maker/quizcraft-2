"use client";

import React, { useEffect, useMemo, useState } from "react";
import Image from "next/image";
import { Loader2 } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import type { AiEmotion, AiPersona } from "@/lib/firestore-personas";
import { useLanguage } from "@/lib/language-context";
import { useTheme } from "@/lib/theme-context";

const IMAGE_CYCLE_INTERVAL_MS = 25000; // 25 seconds (within 20-30s)
const TYPING_CHAR_MS = 48;
const COOLDOWN_HOLD_MS = 4500;
const DELETING_CHAR_MS = 24;
const PAUSE_AFTER_DELETE_MS = 2000;

const graphemeSegmenter: {
  segment: (input: string) => Iterable<{ segment: string }>;
} | null =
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

function buildShuffledIndices(length: number, avoidFirst?: number): number[] {
  const arr = Array.from({ length }, (_, i) => i);
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  if (
    avoidFirst !== undefined &&
    arr.length > 1 &&
    arr[0] === avoidFirst
  ) {
    [arr[0], arr[1]] = [arr[1], arr[0]];
  }
  return arr;
}

function GreetingTypewriter({
  greetings,
  hasWallpaper,
}: {
  greetings: string[];
  hasWallpaper: boolean;
}) {
  const [displayedText, setDisplayedText] = useState<string>("");

  useEffect(() => {
    if (greetings.length === 0) return;

    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;

    let queue = buildShuffledIndices(greetings.length);
    let lastShownIndex: number | undefined;

    const pickNextGreeting = (): string => {
      if (queue.length === 0) {
        queue = buildShuffledIndices(greetings.length, lastShownIndex);
      }
      const nextIdx = queue.shift() ?? 0;
      lastShownIndex = nextIdx;
      return greetings[nextIdx] || greetings[0] || "";
    };

    let currentGraphemes = splitGraphemes(pickNextGreeting());
    let charPos = 0;
    let phase: "typing" | "cooldown" | "deleting" | "pause" = "typing";

    const tick = () => {
      if (cancelled) return;

      if (phase === "typing") {
        if (charPos < currentGraphemes.length) {
          charPos += 1;
          setDisplayedText(currentGraphemes.slice(0, charPos).join(""));
          timerId = setTimeout(tick, TYPING_CHAR_MS);
        } else {
          phase = "cooldown";
          timerId = setTimeout(tick, COOLDOWN_HOLD_MS);
        }
        return;
      }

      if (phase === "cooldown") {
        phase = "deleting";
        timerId = setTimeout(tick, DELETING_CHAR_MS);
        return;
      }

      if (phase === "deleting") {
        if (charPos > 0) {
          charPos -= 1;
          setDisplayedText(currentGraphemes.slice(0, charPos).join(""));
          timerId = setTimeout(tick, DELETING_CHAR_MS);
        } else {
          phase = "pause";
          timerId = setTimeout(tick, PAUSE_AFTER_DELETE_MS);
        }
        return;
      }

      // phase === "pause": 2s elapsed, pick a new random greeting and type again
      currentGraphemes = splitGraphemes(pickNextGreeting());
      charPos = 0;
      phase = "typing";
      timerId = setTimeout(tick, 40);
    };

    timerId = setTimeout(tick, 180);

    return () => {
      cancelled = true;
      if (timerId) {
        clearTimeout(timerId);
      }
    };
  }, [greetings]);

  return (
    <p
      className={`text-base sm:text-[17px] font-medium text-[#1F1E1D]/90 leading-relaxed text-center max-w-md min-h-[3.25rem] flex items-center justify-center ${
        hasWallpaper
          ? "px-4 py-2 rounded-2xl bg-white/85 backdrop-blur-xs shadow-xs"
          : ""
      }`}
      aria-live="polite"
    >
      <span>
        {displayedText}
        <span
          className="inline-block w-[2px] h-[1.05em] bg-[#1F1E1D]/70 ml-0.5 align-middle animate-cursor-blink"
          aria-hidden="true"
        />
      </span>
    </p>
  );
}

interface EmptyChatPersonaHeroProps {
  activePersona: AiPersona | null;
  activeEmotions: AiEmotion[];
  greetings: string[];
  isGeneratingGreetings: boolean;
}

export function EmptyChatPersonaHero({
  activePersona,
  activeEmotions,
  greetings,
  isGeneratingGreetings,
}: EmptyChatPersonaHeroProps) {
  const { language } = useLanguage();
  const { settings } = useTheme();
  const hasWallpaper = Boolean(settings.chatBgImage);
  const [imageTick, setImageTick] = useState<number>(0);

  const personaId = activePersona?.id || "default";
  const personaProfileImage = activePersona?.profileImage || "";
  const personaName = activePersona?.name || "";

  // Bundle main persona profile image with all of its emotion images (images only, deduplicated)
  const bundledImages = useMemo<string[]>(() => {
    const pool: string[] = [];
    if (personaProfileImage) {
      pool.push(personaProfileImage);
    }
    for (const emotion of activeEmotions) {
      if (emotion.image) {
        pool.push(emotion.image);
      }
    }
    return Array.from(new Set(pool));
  }, [personaProfileImage, activeEmotions]);

  const imagesSignature = useMemo(
    () =>
      `${personaId}:${bundledImages.length}:${bundledImages[0]?.slice(-16) || ""}`,
    [personaId, bundledImages]
  );

  // Cycle bundled profile + emotion images every 25 seconds (within 20-30s)
  useEffect(() => {
    if (bundledImages.length <= 1) return;
    const intervalId = setInterval(() => {
      setImageTick((prev) => prev + 1);
    }, IMAGE_CYCLE_INTERVAL_MS);
    return () => clearInterval(intervalId);
  }, [bundledImages.length, imagesSignature]);

  const safeImageIndex =
    bundledImages.length > 0 ? imageTick % bundledImages.length : 0;
  const currentImage = bundledImages[safeImageIndex] || "";
  const altLabel =
    personaName || (language === "en" ? "Default AI" : "เริ่มต้น");

  const greetingsSignature = useMemo(
    () => `${personaId}:${greetings.length}:${greetings[0] || ""}`,
    [personaId, greetings]
  );

  return (
    <div className="flex-1 flex flex-col items-center justify-center px-6 py-8 select-none">
      {/* Circular Profile Image (cycles persona + emotion photos every 25s; image only, no emotion status text) */}
      <div className="relative w-24 h-24 sm:w-28 sm:h-28 rounded-full bg-white border border-[#DFDDD6] shadow-xs overflow-hidden flex items-center justify-center shrink-0">
        {currentImage ? (
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={`${safeImageIndex}:${currentImage.slice(-24)}`}
              initial={{ opacity: 0, scale: 0.97 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.97 }}
              transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
              className="absolute inset-0"
            >
              <Image
                src={currentImage}
                alt={altLabel}
                fill
                sizes="(max-width: 640px) 96px, 112px"
                referrerPolicy="no-referrer"
                className="object-cover"
              />
            </motion.div>
          </AnimatePresence>
        ) : (
          <span className="w-full h-full bg-white" aria-hidden="true" />
        )}
      </div>

      {/* Typewriter Greeting or First-Selection Loading Indicator Underneath */}
      <div className="mt-5 w-full flex items-center justify-center px-2">
        {greetings.length > 0 ? (
          <GreetingTypewriter
            key={greetingsSignature}
            greetings={greetings}
            hasWallpaper={hasWallpaper}
          />
        ) : isGeneratingGreetings ? (
          <div
            className={`min-h-[3.25rem] inline-flex items-center gap-2 text-sm text-[#6B6A65] ${
              hasWallpaper
                ? "px-4 py-2 rounded-2xl bg-white/85 backdrop-blur-xs shadow-xs"
                : ""
            }`}
          >
            <Loader2 className="w-4 h-4 animate-spin text-[#1F1E1D]" />
            <span>
              {language === "en"
                ? "Preparing greetings..."
                : "กำลังสร้างคำทักทาย..."}
            </span>
          </div>
        ) : (
          <div className="min-h-[3.25rem]" aria-hidden="true" />
        )}
      </div>
    </div>
  );
}
