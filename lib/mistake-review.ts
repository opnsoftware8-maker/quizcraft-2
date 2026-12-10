import { normalizeTableToolArgs, type StructuredTableData } from "@/lib/structured-table";
import { normalizeMathCanvasToolArgs, type MathCanvasData } from "@/lib/math-canvas";

export interface MistakeReviewItem {
  questionNumber: string;
  topic: string;
  wrongAnswer: string;
  correctAnswer: string;
  explanation?: string;
  status: "wrong" | "correct";
}

export interface MistakeReviewData {
  id: string;
  title: string;
  items: MistakeReviewItem[];
  summary?: string;
}

const EMOJI_STRIP_REGEX =
  /(?:\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*)|[\u{1F1E6}-\u{1F1FF}]|[\u2600-\u27BF]\uFE0F?|\d\uFE0F?\u20E3|\uFE0F/gu;

function cleanText(value: unknown, fallback = ""): string {
  if (value === null || value === undefined) return fallback;
  const raw =
    typeof value === "string"
      ? value
      : typeof value === "number" || typeof value === "boolean"
        ? String(value)
        : "";
  const cleaned = raw
    .replace(EMOJI_STRIP_REGEX, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || fallback;
}

export function normalizeMistakeReviewToolArgs(
  rawArgs: unknown,
  idSeed: string
): MistakeReviewData | null {
  if (!rawArgs || typeof rawArgs !== "object") return null;
  const args = rawArgs as Record<string, unknown>;

  const rawItems = Array.isArray(args.items)
    ? args.items
    : Array.isArray(args.mistakes)
      ? args.mistakes
      : Array.isArray(args.questions)
        ? args.questions
        : null;

  if (!rawItems || rawItems.length === 0) return null;

  const items: MistakeReviewItem[] = [];
  for (let i = 0; i < Math.min(rawItems.length, 100); i++) {
    const entry = rawItems[i];
    if (!entry || typeof entry !== "object") continue;
    const obj = entry as Record<string, unknown>;

    const questionNumber = cleanText(
      obj.questionNumber ?? obj.number ?? obj.no ?? obj.index,
      String(i + 1)
    );
    const topic = cleanText(
      obj.topic ?? obj.question ?? obj.concept ?? obj.subject ?? obj.title,
      ""
    );
    const wrongAnswer = cleanText(
      obj.userWrongAnswer ??
        obj.wrongAnswer ??
        obj.misconception ??
        obj.userAnswer ??
        obj.mistake,
      ""
    );
    const correctAnswer = cleanText(
      obj.correctAnswer ?? obj.rightAnswer ?? obj.truth ?? obj.answer,
      ""
    );
    const explanation = cleanText(
      obj.explanation ?? obj.reason ?? obj.detail ?? obj.note,
      ""
    );
    const isCorrect =
      obj.isCorrect === true || obj.status === "correct";

    if (!wrongAnswer && !correctAnswer && !topic) continue;

    items.push({
      questionNumber,
      topic: topic || `ข้อที่ ${questionNumber}`,
      wrongAnswer,
      correctAnswer: correctAnswer || "-",
      ...(explanation ? { explanation } : {}),
      status: isCorrect ? "correct" : "wrong",
    });
  }

  if (items.length === 0) return null;

  const title = cleanText(args.title, "สรุปข้อที่ผิดและคำอธิบาย");
  const summary = cleanText(args.summary, "");

  return {
    id: `mrv-${idSeed}`,
    title,
    items,
    ...(summary ? { summary } : {}),
  };
}

const MISTAKE_HEADER_HINT_REGEX =
  /(?:ผิด|เข้าใจผิด|พลาด|คลาดเคลื่อน|คำตอบที่เลือก|คำตอบของคุณ|wrong|mistake|misconception|incorrect|error|user answer|your answer)/i;
const CORRECT_HEADER_HINT_REGEX =
  /(?:ถูก|ความจริง|เฉลย|คำตอบที่ถูก|correct|right|truth|answer key|solution)/i;
const QUESTION_HEADER_HINT_REGEX =
  /(?:ข้อ|หัวข้อ|คำถาม|เรื่อง|question|topic|no\.?|#)/i;
const EXPLANATION_HEADER_HINT_REGEX =
  /(?:อธิบาย|เหตุผล|หมายเหตุ|explanation|reason|detail|why)/i;

/**
 * Converts a table emitted via render_data_table (or leaked JSON) into a MistakeReviewData card
 * whenever the table represents wrong-vs-correct quiz feedback.
 */
export function tryConvertTableToMistakeReview(
  table: StructuredTableData
): MistakeReviewData | null {
  if (!table || table.columns.length < 2 || table.rows.length === 0) {
    return null;
  }

  const cols = table.columns.map((c) => c.trim());
  const wrongColIdx = cols.findIndex((c) => MISTAKE_HEADER_HINT_REGEX.test(c));
  const correctColIdx = cols.findIndex((c) => CORRECT_HEADER_HINT_REGEX.test(c));

  const titleSuggestsMistakes = MISTAKE_HEADER_HINT_REGEX.test(table.title);
  if (wrongColIdx === -1 || (correctColIdx === -1 && !titleSuggestsMistakes)) {
    return null;
  }

  const numColIdx = cols.findIndex(
    (c, idx) =>
      idx !== wrongColIdx &&
      idx !== correctColIdx &&
      QUESTION_HEADER_HINT_REGEX.test(c)
  );
  const explanationColIdx = cols.findIndex(
    (c, idx) =>
      idx !== wrongColIdx &&
      idx !== correctColIdx &&
      idx !== numColIdx &&
      EXPLANATION_HEADER_HINT_REGEX.test(c)
  );

  const items: MistakeReviewItem[] = table.rows.map((row, idx) => {
    const rawNum = numColIdx >= 0 ? cleanText(row[numColIdx], "") : "";
    const questionNumber =
      rawNum && rawNum.length <= 12 ? rawNum : String(idx + 1);
    const topic =
      rawNum && rawNum.length > 12
        ? rawNum
        : numColIdx >= 0 && rawNum
          ? `ข้อที่ ${rawNum}`
          : `ข้อที่ ${idx + 1}`;
    const wrongAnswer = cleanText(row[wrongColIdx], "");
    const resolvedCorrectIdx =
      correctColIdx >= 0
        ? correctColIdx
        : cols.findIndex((_, cIdx) => cIdx !== wrongColIdx && cIdx !== numColIdx);
    const correctAnswer =
      resolvedCorrectIdx >= 0 ? cleanText(row[resolvedCorrectIdx], "-") : "-";
    const explanation =
      explanationColIdx >= 0 ? cleanText(row[explanationColIdx], "") : "";

    return {
      questionNumber,
      topic,
      wrongAnswer: wrongAnswer === "-" ? "" : wrongAnswer,
      correctAnswer,
      ...(explanation && explanation !== "-" ? { explanation } : {}),
      status: "wrong" as const,
    };
  });

  if (items.length === 0) return null;

  return {
    id: table.id.replace(/^tbl-/, "mrv-"),
    title: table.title,
    items,
    ...(table.summary ? { summary: table.summary } : {}),
  };
}

export function sanitizeMistakeReviews(
  raw: unknown
): MistakeReviewData[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const valid: MistakeReviewData[] = [];
  for (const item of raw) {
    if (
      item &&
      typeof item === "object" &&
      typeof item.id === "string" &&
      typeof item.title === "string" &&
      Array.isArray(item.items) &&
      item.items.length > 0
    ) {
      const normalized = normalizeMistakeReviewToolArgs(item, item.id);
      if (normalized) {
        valid.push({
          ...normalized,
          id: item.id,
        });
      }
    }
  }
  return valid.length > 0 ? valid : undefined;
}

export function mistakeReviewToPlainText(review: MistakeReviewData): string {
  const lines: string[] = [review.title];
  for (const item of review.items) {
    lines.push(
      `${item.topic || `ข้อ ${item.questionNumber}`}${
        item.wrongAnswer ? `\n  ผิด: ${item.wrongAnswer}` : ""
      }\n  ถูก: ${item.correctAnswer}${
        item.explanation ? `\n  คำอธิบาย: ${item.explanation}` : ""
      }`
    );
  }
  if (review.summary) {
    lines.push(review.summary);
  }
  return lines.join("\n\n");
}

const DOUBLE_BRACKET_EMOTION_LINE_REGEX =
  /(^|\n)[ \t]*\[\[\s*(?:EMOTION|EMOTE|EMOTICON)(?:\s*:[^\]\n]{0,120})?\s*\]\][ \t]*(?:\r?\n)?/gi;
const DOUBLE_BRACKET_EMOTION_INLINE_REGEX =
  /[ \t]*\[\[\s*(?:EMOTION|EMOTE|EMOTICON)(?:\s*:[^\]\n]{0,120})?\s*\]\][ \t]*/gi;
const SINGLE_BRACKET_EMOTION_LINE_REGEX =
  /(^|\n)[ \t]*\[\s*(?:EMOTION|EMOTE|EMOTICON)(?:\s*:[^\]\n]{0,80})?\s*\][ \t]*(?:\r?\n|$)/gi;

/**
 * Strips any leaked emotion/emote control tags (such as `[[Emote]]`, `[[EMOTION:Happy]]`,
 * `[[EMOTE:...]]`) outside fenced code blocks while preserving surrounding spacing cleanly.
 */
export function stripLeakedEmotionTags(rawText: string): string {
  if (!rawText) return "";
  if (!/\[(?:EMOT|\s*\[?\s*EMOT)/i.test(rawText)) {
    return rawText;
  }

  const segments = rawText.split(/(```[\s\S]*?```)/g);
  return segments
    .map((segment, idx) => {
      if (idx % 2 === 1) return segment;
      let cleaned = segment.replace(DOUBLE_BRACKET_EMOTION_LINE_REGEX, "$1");
      cleaned = cleaned.replace(
        DOUBLE_BRACKET_EMOTION_INLINE_REGEX,
        (match, offset, source) => {
          const prev = offset > 0 ? source[offset - 1] : "";
          const next = source[offset + match.length] || "";
          return prev && next && prev !== "\n" && next !== "\n" ? " " : "";
        }
      );
      cleaned = cleaned.replace(SINGLE_BRACKET_EMOTION_LINE_REGEX, "$1");
      return cleaned;
    })
    .join("");
}

const TOOL_NARRATION_LINE_REGEX =
  /^[^\n]*(?:เรียกใช้\s*(?:เครื่องมือ\s*)?(?:render_data_table|render_mistake_review|render_math_canvas|calculate_math)|(?:calling|invoking|using)\s+(?:tool\s+)?(?:render_data_table|render_mistake_review|render_math_canvas|calculate_math)|call:\s*(?:render_data_table|render_mistake_review|render_math_canvas|calculate_math)|`(?:render_data_table|render_mistake_review|render_math_canvas|calculate_math)`)[^\n]*$/gim;

/**
 * Safely parses strict JSON or JS/Python-style object literals (single-quoted strings,
 * unquoted identifier keys, True/False/None, trailing commas, or bare `key: val, ...` pairs)
 * without using eval().
 */
export function parseLooseObjectLiteral(
  rawInput: string
): Record<string, unknown> | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  const directCandidate = trimmed.startsWith("{") ? trimmed : `{${trimmed}}`;
  try {
    const parsed = JSON.parse(directCandidate);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Fall through to loose object literal normalizer
  }

  let normalized = "";
  let i = 0;
  const len = directCandidate.length;

  while (i < len) {
    const ch = directCandidate[i];

    // Double-quoted string
    if (ch === '"') {
      normalized += '"';
      i++;
      while (i < len) {
        const sc = directCandidate[i];
        if (sc === "\\") {
          const next = directCandidate[i + 1] ?? "";
          normalized += "\\" + next;
          i += 2;
          continue;
        }
        if (sc === '"') {
          normalized += '"';
          i++;
          break;
        }
        if (sc === "\n") {
          normalized += "\\n";
        } else if (sc === "\r") {
          normalized += "\\r";
        } else if (sc === "\t") {
          normalized += "\\t";
        } else {
          normalized += sc;
        }
        i++;
      }
      continue;
    }

    // Single-quoted string -> JSON double-quoted string
    if (ch === "'") {
      normalized += '"';
      i++;
      while (i < len) {
        const sc = directCandidate[i];
        if (sc === "\\") {
          const next = directCandidate[i + 1] ?? "";
          if (next === "'") {
            normalized += "'";
          } else if (next === '"') {
            normalized += '\\"';
          } else {
            normalized += "\\" + next;
          }
          i += 2;
          continue;
        }
        if (sc === "'") {
          normalized += '"';
          i++;
          break;
        }
        if (sc === '"') {
          normalized += '\\"';
        } else if (sc === "\n") {
          normalized += "\\n";
        } else if (sc === "\r") {
          normalized += "\\r";
        } else if (sc === "\t") {
          normalized += "\\t";
        } else {
          normalized += sc;
        }
        i++;
      }
      continue;
    }

    // Identifier: could be an unquoted object key (`foo:`) or Python/JS keyword
    if (/[a-zA-Z_$]/.test(ch)) {
      let end = i + 1;
      while (end < len && /[a-zA-Z0-9_$]/.test(directCandidate[end])) {
        end++;
      }
      const ident = directCandidate.slice(i, end);

      let wsEnd = end;
      while (wsEnd < len && /\s/.test(directCandidate[wsEnd])) {
        wsEnd++;
      }

      if (directCandidate[wsEnd] === ":") {
        normalized += `"${ident}"`;
        i = end;
        continue;
      }

      if (ident === "True") {
        normalized += "true";
      } else if (ident === "False") {
        normalized += "false";
      } else if (ident === "None" || ident === "undefined") {
        normalized += "null";
      } else {
        normalized += ident;
      }
      i = end;
      continue;
    }

    // Strip trailing commas before `}` or `]`
    if (ch === ",") {
      let lookahead = i + 1;
      while (lookahead < len && /\s/.test(directCandidate[lookahead])) {
        lookahead++;
      }
      if (
        directCandidate[lookahead] === "}" ||
        directCandidate[lookahead] === "]"
      ) {
        i++;
        continue;
      }
    }

    normalized += ch;
    i++;
  }

  try {
    const parsed = JSON.parse(normalized);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    return null;
  }

  return null;
}

function findMatchingDelimiter(
  text: string,
  openIndex: number,
  openChar: string,
  closeChar: string
): number {
  let depth = 0;
  let quote: '"' | "'" | null = null;
  let escaped = false;

  for (let j = openIndex; j < text.length; j++) {
    const ch = text[j];
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === openChar) {
      depth++;
    } else if (ch === closeChar) {
      depth--;
      if (depth === 0) {
        return j;
      }
    }
  }

  return -1;
}

/**
 * Extracts any leaked raw tool JSON or pseudo tool-call blocks (such as `[[call:render_math_canvas(...)]]`,
 * `{ "title": ..., "columns": ..., "rows": ... }`, `{ "title": ..., "items": ... }`, or orphan `gridMode: ... )]]`)
 * and returns sanitized prose + recovered UI cards.
 */
export function extractLeakedToolPayloadsFromText(
  rawText: string,
  idSeedPrefix = "recovered"
): {
  cleanText: string;
  tables: StructuredTableData[];
  mistakeReviews: MistakeReviewData[];
  canvases: MathCanvasData[];
} {
  if (!rawText) {
    return { cleanText: "", tables: [], mistakeReviews: [], canvases: [] };
  }

  let working = rawText;
  const tables: StructuredTableData[] = [];
  const mistakeReviews: MistakeReviewData[] = [];
  const canvases: MathCanvasData[] = [];
  let matchCount = 0;

  const tryAcceptParsedObject = (
    parsed: Record<string, unknown>,
    preferredTool?: string
  ): boolean => {
    const idx = matchCount++;
    const lowerTool = (preferredTool || "").toLowerCase();

    if (lowerTool === "calculate_math") {
      return true;
    }

    if (
      lowerTool === "render_math_canvas" ||
      "gridMode" in parsed ||
      "boards" in parsed ||
      "scene3d" in parsed ||
      "functions" in parsed ||
      "curves" in parsed ||
      "shapes" in parsed ||
      "angles" in parsed ||
      "equalAspect" in parsed ||
      "params" in parsed ||
      "animation" in parsed ||
      "steps" in parsed ||
      "readouts" in parsed ||
      ("lines" in parsed && Array.isArray(parsed.lines)) ||
      ("annotations" in parsed && Array.isArray(parsed.annotations)) ||
      ("xMin" in parsed && "xMax" in parsed && "yMin" in parsed && "yMax" in parsed)
    ) {
      const cv = normalizeMathCanvasToolArgs(parsed, `${idSeedPrefix}-c-${idx}`);
      if (cv) {
        canvases.push(cv);
        return true;
      }
    }

    if (
      lowerTool === "render_mistake_review" ||
      (Array.isArray(parsed.items) &&
        parsed.items.some(
          (it) =>
            it &&
            typeof it === "object" &&
            ("correctAnswer" in it ||
              "userWrongAnswer" in it ||
              "wrongAnswer" in it)
        ))
    ) {
      const mrv = normalizeMistakeReviewToolArgs(
        parsed,
        `${idSeedPrefix}-m-${idx}`
      );
      if (mrv) {
        mistakeReviews.push(mrv);
        return true;
      }
    }

    if (
      lowerTool === "render_data_table" ||
      (Array.isArray(parsed.columns) && Array.isArray(parsed.rows)) ||
      Array.isArray(parsed.records)
    ) {
      const tbl = normalizeTableToolArgs(parsed, `${idSeedPrefix}-t-${idx}`);
      if (tbl) {
        const converted = tryConvertTableToMistakeReview(tbl);
        if (converted) {
          mistakeReviews.push(converted);
        } else {
          tables.push(tbl);
        }
        return true;
      }
    }

    return false;
  };

  const removeSpans = (
    source: string,
    spans: Array<{ start: number; end: number }>
  ): string => {
    if (spans.length === 0) return source;
    let rebuilt = "";
    let cursor = 0;
    for (const span of spans) {
      rebuilt += source.slice(cursor, span.start);
      cursor = span.end;
    }
    rebuilt += source.slice(cursor);
    return rebuilt;
  };

  // Pass 1: Extract pseudo-function tool calls like `[[call:render_math_canvas(...)]]`, `call:tool(...)`, or `tool(...)`
  const callSpans: Array<{ start: number; end: number }> = [];
  const callHeaderRegex =
    /(?:\[\[\s*call:\s*|\bcall:\s*)?(render_math_canvas|render_data_table|render_mistake_review|calculate_math)\s*\(/gi;
  let headerMatch: RegExpExecArray | null;
  let searchFrom = 0;

  while (searchFrom < working.length) {
    callHeaderRegex.lastIndex = searchFrom;
    headerMatch = callHeaderRegex.exec(working);
    if (!headerMatch) break;

    const toolName = headerMatch[1];
    const openParenIdx = working.indexOf("(", headerMatch.index);
    if (openParenIdx === -1) {
      searchFrom = headerMatch.index + headerMatch[0].length;
      continue;
    }

    const closeParenIdx = findMatchingDelimiter(working, openParenIdx, "(", ")");
    if (closeParenIdx === -1) {
      searchFrom = openParenIdx + 1;
      continue;
    }

    const innerArgs = working.slice(openParenIdx + 1, closeParenIdx);
    const parsed = parseLooseObjectLiteral(innerArgs);
    if (parsed && tryAcceptParsedObject(parsed, toolName)) {
      let removeStart = headerMatch.index;
      let removeEnd = closeParenIdx + 1;

      const afterClose = working.slice(removeEnd);
      const bracketCloseMatch = afterClose.match(/^\s*\]\]/);
      if (bracketCloseMatch) {
        removeEnd += bracketCloseMatch[0].length;
      }

      const beforeSlice = working.slice(0, removeStart);
      const prefixNarrMatch = beforeSlice.match(
        /(?:^|\n)\s*(?:[-*•]\s*)?(?:เรียกใช้(?:\s*เครื่องมือ)?|calling|invoking|using)\s*:?\s*$/i
      );
      if (prefixNarrMatch && prefixNarrMatch.index !== undefined) {
        removeStart = prefixNarrMatch.index;
      }

      const openFenceMatch = working
        .slice(0, removeStart)
        .match(/```(?:json|python|js|ts|javascript)?\s*$/i);
      if (openFenceMatch && openFenceMatch.index !== undefined) {
        removeStart = openFenceMatch.index;
      }
      const closeFenceMatch = working.slice(removeEnd).match(/^\s*```/);
      if (closeFenceMatch) {
        removeEnd += closeFenceMatch[0].length;
      }

      callSpans.push({ start: removeStart, end: removeEnd });
      searchFrom = removeEnd;
    } else {
      searchFrom = closeParenIdx + 1;
    }
  }
  working = removeSpans(working, callSpans);

  // Pass 2: Extract orphan leaked canvas arg tails like `gridMode: 'invisible', title: '...', ... )]]`
  const orphanSpans: Array<{ start: number; end: number }> = [];
  const orphanRegex = /(?:^|\n)\s*["']?gridMode["']?\s*:/gi;
  let orphanMatch: RegExpExecArray | null;
  let orphanFrom = 0;

  while (orphanFrom < working.length) {
    orphanRegex.lastIndex = orphanFrom;
    orphanMatch = orphanRegex.exec(working);
    if (!orphanMatch) break;

    const startIdx =
      working[orphanMatch.index] === "\n"
        ? orphanMatch.index + 1
        : orphanMatch.index;

    // Scan forward balancing braces/brackets until top-level `)` or `)]]` or end of line
    let braceDepth = 0;
    let bracketDepth = 0;
    let quote: '"' | "'" | null = null;
    let esc = false;
    let endIdx = -1;
    let rawEndIdx = working.length;

    for (let j = startIdx; j < working.length; j++) {
      const ch = working[j];
      if (quote) {
        if (esc) {
          esc = false;
        } else if (ch === "\\") {
          esc = true;
        } else if (ch === quote) {
          quote = null;
        }
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === "{") {
        braceDepth++;
      } else if (ch === "}") {
        braceDepth = Math.max(0, braceDepth - 1);
      } else if (ch === "[") {
        bracketDepth++;
      } else if (ch === "]") {
        if (bracketDepth > 0) {
          bracketDepth--;
        }
      } else if (ch === ")" && braceDepth === 0 && bracketDepth === 0) {
        endIdx = j;
        rawEndIdx = j + 1;
        const afterParen = working.slice(rawEndIdx);
        const closeBrackets = afterParen.match(/^\s*\]\]/);
        if (closeBrackets) {
          rawEndIdx += closeBrackets[0].length;
        }
        break;
      }
    }

    const candidateBody =
      endIdx !== -1
        ? working.slice(startIdx, endIdx)
        : working.slice(startIdx);
    const parsed = parseLooseObjectLiteral(candidateBody);
    if (parsed && tryAcceptParsedObject(parsed, "render_math_canvas")) {
      orphanSpans.push({ start: startIdx, end: rawEndIdx });
      orphanFrom = rawEndIdx;
    } else {
      orphanFrom = startIdx + orphanMatch[0].length;
    }
  }
  working = removeSpans(working, orphanSpans);

  // Strip remaining single-line tool narration lines
  working = working.replace(TOOL_NARRATION_LINE_REGEX, "");

  // Pass 3: Scan balanced `{ ... }` JSON or loose object blocks (including optional ```json ... ``` wrappers)
  const braceSpans: Array<{ start: number; end: number }> = [];
  let i = 0;
  while (i < working.length) {
    if (working[i] === "{") {
      const j = findMatchingDelimiter(working, i, "{", "}");
      if (j !== -1) {
        const candidate = working.slice(i, j + 1);
        if (
          /(?:rows|columns|items|records|gridMode|boards|scene3d|functions|curves|shapes|angles|lines|annotations|params|animation|steps|readouts)/i.test(
            candidate
          )
        ) {
          const parsed = parseLooseObjectLiteral(candidate);
          if (parsed && tryAcceptParsedObject(parsed)) {
            let removeStart = i;
            let removeEnd = j + 1;

            const openFenceMatch = working
              .slice(0, removeStart)
              .match(/```(?:json|js|javascript)?\s*$/i);
            if (openFenceMatch && openFenceMatch.index !== undefined) {
              removeStart = openFenceMatch.index;
            }
            const closeFenceMatch = working.slice(removeEnd).match(/^\s*```/);
            if (closeFenceMatch) {
              removeEnd += closeFenceMatch[0].length;
            }

            braceSpans.push({ start: removeStart, end: removeEnd });
            i = removeEnd;
            continue;
          }
        }
      }
    }
    i++;
  }
  working = removeSpans(working, braceSpans);

  const cleaned = stripLeakedEmotionTags(working)
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return { cleanText: cleaned, tables, mistakeReviews, canvases };
}
