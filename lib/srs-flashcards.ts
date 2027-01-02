export type SrsRating = 1 | 2 | 3 | 4; // 1=Again, 2=Hard, 3=Good, 4=Easy

export interface SrsCardState {
  cardKey: string;
  repetitions: number;
  intervalDays: number;
  easeFactor: number; // Starts at 2.5 (SM-2)
  dueAtMs: number;
  lastReviewedMs: number;
  lastRating?: SrsRating;
}

const SRS_PREFIX = "quizcraft_srs_flashcards_v1:";
const DAY_MS = 24 * 60 * 60 * 1000;

export function makeFlashcardSrsKey(term: string): string {
  return term.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 180);
}

export function createInitialSrsState(
  cardKey: string,
  nowMs: number = Date.now()
): SrsCardState {
  return {
    cardKey,
    repetitions: 0,
    intervalDays: 0,
    easeFactor: 2.5,
    dueAtMs: nowMs,
    lastReviewedMs: 0,
  };
}

/**
 * Standard SM-2 spaced repetition update:
 * - Rating 1 (Again): resets repetitions to 0, review in ~10 minutes (same day)
 * - Rating 2 (Hard): gentle growth (~1.2x), slight ease drop
 * - Rating 3 (Good): 1d -> 6d -> interval * easeFactor
 * - Rating 4 (Easy): 4d -> interval * easeFactor * 1.3, ease boost
 */
export function computeNextSrsState(
  prev: SrsCardState | undefined,
  cardKey: string,
  rating: SrsRating,
  nowMs: number = Date.now()
): SrsCardState {
  const base = prev || createInitialSrsState(cardKey, nowMs);
  let { repetitions, intervalDays, easeFactor } = base;

  if (rating === 1) {
    repetitions = 0;
    intervalDays = 0;
    easeFactor = Math.max(1.3, easeFactor - 0.2);
    return {
      cardKey,
      repetitions,
      intervalDays,
      easeFactor: Number(easeFactor.toFixed(2)),
      dueAtMs: nowMs + 10 * 60 * 1000, // 10 minutes
      lastReviewedMs: nowMs,
      lastRating: rating,
    };
  }

  if (rating === 2) {
    // Hard
    if (repetitions === 0) {
      intervalDays = 1;
    } else if (repetitions === 1) {
      intervalDays = 3;
    } else {
      intervalDays = Math.max(intervalDays + 1, Math.round(intervalDays * 1.2));
    }
    repetitions += 1;
    easeFactor = Math.max(1.3, easeFactor - 0.15);
  } else if (rating === 3) {
    // Good
    if (repetitions === 0) {
      intervalDays = 1;
    } else if (repetitions === 1) {
      intervalDays = 6;
    } else {
      intervalDays = Math.max(intervalDays + 1, Math.round(intervalDays * easeFactor));
    }
    repetitions += 1;
  } else {
    // Easy (4)
    if (repetitions === 0) {
      intervalDays = 4;
    } else if (repetitions === 1) {
      intervalDays = 8;
    } else {
      intervalDays = Math.max(
        intervalDays + 2,
        Math.round(intervalDays * easeFactor * 1.3)
      );
    }
    repetitions += 1;
    easeFactor = Math.min(3.0, easeFactor + 0.15);
  }

  return {
    cardKey,
    repetitions,
    intervalDays,
    easeFactor: Number(easeFactor.toFixed(2)),
    dueAtMs: nowMs + intervalDays * DAY_MS,
    lastReviewedMs: nowMs,
    lastRating: rating,
  };
}

export function formatIntervalShort(
  days: number,
  language: "th" | "en"
): string {
  if (days <= 0) {
    return language === "en" ? "< 1 day" : "วันนี้";
  }
  if (days === 1) {
    return language === "en" ? "1 day" : "1 วัน";
  }
  return language === "en" ? `${days} days` : `${days} วัน`;
}

export function previewSrsIntervals(
  prev: SrsCardState | undefined,
  cardKey: string,
  language: "th" | "en"
): Record<SrsRating, string> {
  const now = Date.now();
  return {
    1: formatIntervalShort(
      computeNextSrsState(prev, cardKey, 1, now).intervalDays,
      language
    ),
    2: formatIntervalShort(
      computeNextSrsState(prev, cardKey, 2, now).intervalDays,
      language
    ),
    3: formatIntervalShort(
      computeNextSrsState(prev, cardKey, 3, now).intervalDays,
      language
    ),
    4: formatIntervalShort(
      computeNextSrsState(prev, cardKey, 4, now).intervalDays,
      language
    ),
  };
}

export function isSrsCardDue(
  state: SrsCardState | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!state) return true;
  return state.dueAtMs <= nowMs;
}

export function loadSrsCardMap(
  userId: string = "default"
): Record<string, SrsCardState> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(`${SRS_PREFIX}${userId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, SrsCardState>)
      : {};
  } catch {
    return {};
  }
}

export function saveSrsCardMap(
  userId: string = "default",
  map: Record<string, SrsCardState>
): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(`${SRS_PREFIX}${userId}`, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}
