"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { collection, doc, onSnapshot, query, where } from "firebase/firestore";
import { db, handleFirestoreError, OperationType } from "@/lib/firebase";
import { useFirebase } from "@/lib/firebase-context";
import { getCustomApiHeaders } from "@/lib/custom-key";
import {
  DEFAULT_PERSONA_KEY,
  STARTER_PERSONA_IDS,
  AiPersona,
  AiEmotion,
  EmotionDraft,
  normalizePersonaIcon,
  normalizePersonaImage,
  createPersonaInFirestore,
  updatePersonaInFirestore,
  syncEmotionsForPersonaInFirestore,
  deletePersonaInFirestore,
  setActivePersonaInFirestore,
} from "@/lib/firestore-personas";
import {
  deleteStoredGreetingsForPersona,
  getPersonaGreetingKey,
  getStoredGreetingsForPersona,
  loadStoredPersonaGreetingsRecord,
  saveGreetingsForPersona,
} from "@/lib/persona-greetings";

const CLEANED_STARTERS_PREFIX = "quizcraft_cleaned_starters_v1_";

interface UsePersonasOptions {
  customApiKey?: string | null;
  language?: "th" | "en";
}

function getDefaultPersonaIdentity(language: "th" | "en") {
  return {
    name: language === "en" ? "Default AI" : "เริ่มต้น",
    description:
      language === "en"
        ? "A warm, polite, clear AI assistant ready to help chat, answer questions, and tutor."
        : "เอไอผู้ช่วยมาตรฐาน พูดจาสุภาพ เป็นกันเอง อธิบายเข้าใจง่าย และพร้อมช่วยคุยหรือตอบคำถาม",
  };
}

export function usePersonas(userId: string, options?: UsePersonasOptions) {
  const { user, authReady } = useFirebase();
  const customApiKey = options?.customApiKey ?? null;
  const language: "th" | "en" = options?.language === "en" ? "en" : "th";

  const [personas, setPersonas] = useState<AiPersona[]>([]);
  const [emotions, setEmotions] = useState<AiEmotion[]>([]);
  const [activePersonaId, setActivePersonaId] = useState<string>("");
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [greetingsByPersona, setGreetingsByPersona] = useState<
    Record<string, string[]>
  >(() => loadStoredPersonaGreetingsRecord(userId));
  const [generatingGreetingPersonaId, setGeneratingGreetingPersonaId] =
    useState<string | null>(null);

  const cleanupAttemptedRef = useRef<string | null>(null);
  const customApiKeyRef = useRef<string | null>(customApiKey);
  const languageRef = useRef<"th" | "en">(language);
  const personasRef = useRef<AiPersona[]>(personas);
  const greetingsByPersonaRef =
    useRef<Record<string, string[]>>(greetingsByPersona);
  const inFlightGreetingKeysRef = useRef<Set<string>>(new Set());
  const autoCheckedKeysRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    customApiKeyRef.current = customApiKey;
  }, [customApiKey]);

  useEffect(() => {
    languageRef.current = language;
  }, [language]);

  useEffect(() => {
    personasRef.current = personas;
  }, [personas]);

  useEffect(() => {
    greetingsByPersonaRef.current = greetingsByPersona;
  }, [greetingsByPersona]);

  useEffect(() => {
    if (!authReady || !user || user.uid !== userId) {
      return;
    }

    const personasPath = `users/${userId}/personas`;
    const userPath = `users/${userId}`;

    const personasQuery = query(
      collection(db, "users", userId, "personas"),
      where("userId", "==", userId)
    );

    const unsubscribePersonas = onSnapshot(
      personasQuery,
      (snapshot) => {
        const list: AiPersona[] = snapshot.docs.map((d) => {
          const data = d.data();
          const createdAtMs =
            typeof data.createdAt?.toMillis === "function"
              ? data.createdAt.toMillis()
              : 0;
          return {
            id: typeof data.id === "string" ? data.id : d.id,
            userId: typeof data.userId === "string" ? data.userId : userId,
            name: typeof data.name === "string" ? data.name : "",
            description:
              typeof data.description === "string" ? data.description : "",
            profileIcon: normalizePersonaIcon(data.profileIcon),
            profileImage: normalizePersonaImage(data.profileImage),
            createdAtMs,
          };
        });

        list.sort((a, b) => {
          if (a.createdAtMs !== b.createdAtMs) {
            return a.createdAtMs - b.createdAtMs;
          }
          return a.id.localeCompare(b.id);
        });

        setPersonas(list);
        setIsLoading(false);

        // One-time cleanup of previously auto-seeded starter personas so the user starts with only Default ("เริ่มต้น")
        if (cleanupAttemptedRef.current !== userId) {
          cleanupAttemptedRef.current = userId;
          let alreadyCleaned = false;
          try {
            alreadyCleaned =
              typeof window !== "undefined" &&
              window.localStorage.getItem(`${CLEANED_STARTERS_PREFIX}${userId}`) ===
                "1";
          } catch {
            alreadyCleaned = false;
          }

          if (!alreadyCleaned) {
            try {
              if (typeof window !== "undefined") {
                window.localStorage.setItem(
                  `${CLEANED_STARTERS_PREFIX}${userId}`,
                  "1"
                );
              }
            } catch {
              // ignore storage errors
            }
            const leftoverStarters = list.filter((p) =>
              STARTER_PERSONA_IDS.includes(p.id)
            );
            if (leftoverStarters.length > 0) {
              Promise.all(
                leftoverStarters.map((p) =>
                  deletePersonaInFirestore({ userId, personaId: p.id })
                )
              ).catch((err) =>
                console.error("Failed to remove starter personas:", err)
              );
            }
          }
        }
      },
      (error) => {
        setIsLoading(false);
        handleFirestoreError(error, OperationType.LIST, personasPath);
      }
    );

    const emotionsPath = `users/${userId}/emotions`;
    const emotionsQuery = query(
      collection(db, "users", userId, "emotions"),
      where("userId", "==", userId)
    );

    const unsubscribeEmotions = onSnapshot(
      emotionsQuery,
      (snapshot) => {
        const list: AiEmotion[] = snapshot.docs.map((d) => {
          const data = d.data();
          const createdAtMs =
            typeof data.createdAt?.toMillis === "function"
              ? data.createdAt.toMillis()
              : 0;
          return {
            id: typeof data.id === "string" ? data.id : d.id,
            userId: typeof data.userId === "string" ? data.userId : userId,
            personaId:
              typeof data.personaId === "string"
                ? data.personaId
                : DEFAULT_PERSONA_KEY,
            label: typeof data.label === "string" ? data.label : "",
            image: normalizePersonaImage(data.image),
            createdAtMs,
          };
        });

        list.sort((a, b) => {
          if (a.createdAtMs !== b.createdAtMs) {
            return a.createdAtMs - b.createdAtMs;
          }
          return a.id.localeCompare(b.id);
        });

        setEmotions(list);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, emotionsPath);
      }
    );

    const userDocRef = doc(db, "users", userId);
    const unsubscribeUser = onSnapshot(
      userDocRef,
      (docSnap) => {
        if (docSnap.exists()) {
          const data = docSnap.data();
          const savedId =
            typeof data?.activePersonaId === "string"
              ? data.activePersonaId
              : "";
          setActivePersonaId(savedId);
        }
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, userPath);
      }
    );

    return () => {
      unsubscribePersonas();
      unsubscribeEmotions();
      unsubscribeUser();
    };
  }, [authReady, user, userId]);

  const emotionsRef = useRef<AiEmotion[]>(emotions);
  useEffect(() => {
    emotionsRef.current = emotions;
  }, [emotions]);

  const activePersona = useMemo<AiPersona | null>(() => {
    if (!activePersonaId) return null;
    return personas.find((p) => p.id === activePersonaId) || null;
  }, [personas, activePersonaId]);

  const activeEmotions = useMemo<AiEmotion[]>(() => {
    const key = activePersona ? activePersona.id : DEFAULT_PERSONA_KEY;
    return emotions.filter((e) => e.personaId === key);
  }, [emotions, activePersona]);

  const ensureGreetingsForPersona = useCallback(
    async (personaId: string, personaName: string, personaDescription: string) => {
      const personaKey = getPersonaGreetingKey(personaId);

      // Already cached in state or localStorage -> never regenerate
      const existingInState = greetingsByPersonaRef.current[personaKey];
      if (existingInState && existingInState.length > 0) {
        return;
      }

      const existingInStorage = getStoredGreetingsForPersona(
        userId,
        personaKey
      );
      if (existingInStorage && existingInStorage.length > 0) {
        setGreetingsByPersona((prev) => ({
          ...prev,
          [personaKey]: existingInStorage,
        }));
        return;
      }

      if (inFlightGreetingKeysRef.current.has(personaKey)) {
        return;
      }

      inFlightGreetingKeysRef.current.add(personaKey);
      setGeneratingGreetingPersonaId(personaKey);

      try {
        const res = await fetch("/api/generate-persona-greetings", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...getCustomApiHeaders(customApiKeyRef.current),
          },
          body: JSON.stringify({
            personaName,
            personaDescription,
            language: languageRef.current,
            customApiKey: customApiKeyRef.current || undefined,
          }),
        });

        if (!res.ok) {
          return;
        }

        const data = (await res.json()) as { greetings?: unknown };
        if (Array.isArray(data?.greetings) && data.greetings.length > 0) {
          const saved = saveGreetingsForPersona(
            userId,
            personaKey,
            data.greetings.filter((g): g is string => typeof g === "string")
          );
          if (saved.length > 0) {
            setGreetingsByPersona((prev) => ({
              ...prev,
              [personaKey]: saved,
            }));
          }
        }
      } catch (err) {
        console.warn("Failed to generate persona greetings:", err);
      } finally {
        inFlightGreetingKeysRef.current.delete(personaKey);
        setGeneratingGreetingPersonaId((curr) =>
          curr === personaKey ? null : curr
        );
      }
    },
    [userId]
  );

  // Trigger first-time generation automatically if the active persona on mount has no stored greetings yet
  useEffect(() => {
    if (isLoading) return;

    const targetKey = activePersona ? activePersona.id : DEFAULT_PERSONA_KEY;
    if (activePersonaId && !activePersona) {
      return;
    }

    if (greetingsByPersonaRef.current[targetKey]?.length) {
      return;
    }

    const attemptSignature = `${targetKey}:${customApiKey ? "with_key" : "env"}`;
    if (autoCheckedKeysRef.current.has(attemptSignature)) {
      return;
    }

    autoCheckedKeysRef.current.add(attemptSignature);
    const identity = activePersona
      ? { name: activePersona.name, description: activePersona.description }
      : getDefaultPersonaIdentity(languageRef.current);

    let cancelled = false;
    Promise.resolve().then(() => {
      if (!cancelled) {
        void ensureGreetingsForPersona(
          targetKey,
          identity.name,
          identity.description
        );
      }
    });

    return () => {
      cancelled = true;
    };
  }, [isLoading, activePersonaId, activePersona, customApiKey, ensureGreetingsForPersona]);

  const selectPersona = useCallback(
    async (personaId: string) => {
      setActivePersonaId(personaId);

      const targetPersona = personaId
        ? personasRef.current.find((p) => p.id === personaId) || null
        : null;
      const targetKey = getPersonaGreetingKey(personaId);
      const identity = targetPersona
        ? { name: targetPersona.name, description: targetPersona.description }
        : !personaId
          ? getDefaultPersonaIdentity(languageRef.current)
          : null;

      const greetingTask = identity
        ? ensureGreetingsForPersona(
            targetKey,
            identity.name,
            identity.description
          )
        : Promise.resolve();

      await Promise.all([
        setActivePersonaInFirestore({
          userId,
          activePersonaId: personaId,
        }),
        greetingTask,
      ]);
    },
    [userId, ensureGreetingsForPersona]
  );

  const createPersona = useCallback(
    async (input: {
      name: string;
      description: string;
      profileImage?: string;
      emotions?: EmotionDraft[];
      selectAfterCreate?: boolean;
    }) => {
      const newId = await createPersonaInFirestore({
        userId,
        name: input.name,
        description: input.description,
        profileImage: input.profileImage || "",
        emotions: input.emotions,
      });
      if (input.selectAfterCreate) {
        setActivePersonaId(newId);
        void ensureGreetingsForPersona(newId, input.name, input.description);
        await setActivePersonaInFirestore({
          userId,
          activePersonaId: newId,
        });
      }
      return newId;
    },
    [userId, ensureGreetingsForPersona]
  );

  const updatePersona = useCallback(
    async (input: {
      personaId: string;
      name: string;
      description: string;
      profileImage?: string;
      emotions?: EmotionDraft[];
    }) => {
      await updatePersonaInFirestore({
        userId,
        personaId: input.personaId,
        name: input.name,
        description: input.description,
        profileImage: input.profileImage || "",
      });
      if (input.emotions) {
        await syncEmotionsForPersonaInFirestore({
          userId,
          personaId: input.personaId,
          drafts: input.emotions,
          existingEmotions: emotionsRef.current,
        });
      }
    },
    [userId]
  );

  const saveEmotionsForPersona = useCallback(
    async (personaId: string, drafts: EmotionDraft[]) => {
      await syncEmotionsForPersonaInFirestore({
        userId,
        personaId,
        drafts,
        existingEmotions: emotionsRef.current,
      });
    },
    [userId]
  );

  const deletePersona = useCallback(
    async (personaId: string) => {
      const emotionIds = emotions
        .filter((e) => e.personaId === personaId)
        .map((e) => e.id);
      await deletePersonaInFirestore({
        userId,
        personaId,
        emotionIds,
      });
      deleteStoredGreetingsForPersona(userId, personaId);
      setGreetingsByPersona((prev) => {
        if (!(personaId in prev)) return prev;
        const next = { ...prev };
        delete next[personaId];
        return next;
      });
      if (activePersonaId === personaId) {
        setActivePersonaId("");
        await setActivePersonaInFirestore({
          userId,
          activePersonaId: "",
        });
      }
    },
    [userId, activePersonaId, emotions]
  );

  const activeGreetingKey = activePersona
    ? activePersona.id
    : DEFAULT_PERSONA_KEY;
  const activeGreetings = greetingsByPersona[activeGreetingKey] || [];
  const isGeneratingGreetings =
    generatingGreetingPersonaId === activeGreetingKey;

  return {
    personas,
    emotions,
    activeEmotions,
    activePersonaId,
    activePersona,
    activeGreetings,
    isGeneratingGreetings,
    generatingGreetingPersonaId,
    isLoading,
    selectPersona,
    createPersona,
    updatePersona,
    saveEmotionsForPersona,
    deletePersona,
  };
}
