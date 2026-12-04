import { DEFAULT_PERSONA_KEY } from "@/lib/firestore-personas";

const GREETINGS_STORAGE_PREFIX = "quizcraft_persona_greetings_v1_";

export interface StoredPersonaGreetingsEntry {
  greetings: string[];
  createdAt: number;
}

export type StoredPersonaGreetingsMap = Record<
  string,
  StoredPersonaGreetingsEntry
>;

export function getPersonaGreetingKey(personaId: string): string {
  const trimmed = personaId.trim();
  return trimmed || DEFAULT_PERSONA_KEY;
}

function getStorageKey(userId: string): string {
  return `${GREETINGS_STORAGE_PREFIX}${userId || "local"}`;
}

export function loadStoredPersonaGreetingsMap(
  userId: string
): StoredPersonaGreetingsMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(getStorageKey(userId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const result: StoredPersonaGreetingsMap = {};
    for (const [key, val] of Object.entries(
      parsed as Record<string, unknown>
    )) {
      if (
        val &&
        typeof val === "object" &&
        Array.isArray((val as StoredPersonaGreetingsEntry).greetings)
      ) {
        const cleanList = (val as StoredPersonaGreetingsEntry).greetings
          .filter((item): item is string => typeof item === "string")
          .map((item) => item.trim())
          .filter(Boolean);
        if (cleanList.length > 0) {
          result[key] = {
            greetings: cleanList,
            createdAt:
              typeof (val as StoredPersonaGreetingsEntry).createdAt === "number"
                ? (val as StoredPersonaGreetingsEntry).createdAt
                : Date.now(),
          };
        }
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function loadStoredPersonaGreetingsRecord(
  userId: string
): Record<string, string[]> {
  const map = loadStoredPersonaGreetingsMap(userId);
  const record: Record<string, string[]> = {};
  for (const [key, entry] of Object.entries(map)) {
    record[key] = entry.greetings;
  }
  return record;
}

export function getStoredGreetingsForPersona(
  userId: string,
  personaId: string
): string[] | null {
  const key = getPersonaGreetingKey(personaId);
  const map = loadStoredPersonaGreetingsMap(userId);
  const entry = map[key];
  return entry && entry.greetings.length > 0 ? entry.greetings : null;
}

export function saveGreetingsForPersona(
  userId: string,
  personaId: string,
  greetings: string[]
): string[] {
  const clean = Array.from(
    new Set(
      greetings
        .filter((g): g is string => typeof g === "string")
        .map((g) => g.trim())
        .filter(Boolean)
    )
  ).slice(0, 1000);

  if (clean.length === 0) return [];

  if (typeof window !== "undefined") {
    try {
      const map = loadStoredPersonaGreetingsMap(userId);
      const key = getPersonaGreetingKey(personaId);
      map[key] = {
        greetings: clean,
        createdAt: Date.now(),
      };
      window.localStorage.setItem(getStorageKey(userId), JSON.stringify(map));
    } catch {
      // Ignore storage quota errors
    }
  }

  return clean;
}

export function deleteStoredGreetingsForPersona(
  userId: string,
  personaId: string
): void {
  if (typeof window === "undefined") return;
  try {
    const map = loadStoredPersonaGreetingsMap(userId);
    const key = getPersonaGreetingKey(personaId);
    if (key in map) {
      delete map[key];
      window.localStorage.setItem(getStorageKey(userId), JSON.stringify(map));
    }
  } catch {
    // Ignore storage errors
  }
}
