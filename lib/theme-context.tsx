"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  adjustHexBrightness,
  getReadableTextColor,
  isLightColor,
  optimizeAppIcon,
  optimizeWallpaperImage,
} from "@/lib/image-optimizer";

export interface AppearanceSettings {
  appName: string;
  appIcon: string | null;
  bgColor: string;
  surfaceColor: string;
  accentColor: string;
  userBubbleColor: string;
  userBubbleTextColor: string;
  aiBubbleEnabled: boolean;
  aiBubbleColor: string;
  aiBubbleTextColor: string;
  chatBgDim: number;
  chatBgBlur: number;
  chatBgSize: "cover" | "contain";
}

export interface FullAppearanceState extends AppearanceSettings {
  chatBgImage: string | null;
}

export interface ThemePreset {
  id: string;
  label: string;
  bgColor: string;
  surfaceColor: string;
  accentColor: string;
  userBubbleColor: string;
  userBubbleTextColor: string;
  aiBubbleEnabled: boolean;
  aiBubbleColor: string;
  aiBubbleTextColor: string;
}

export interface BubblePreset {
  id: string;
  label: string;
  userBubbleColor: string;
  userBubbleTextColor: string;
  aiBubbleEnabled: boolean;
  aiBubbleColor: string;
  aiBubbleTextColor: string;
}

export const DEFAULT_APPEARANCE: AppearanceSettings = {
  appName: "QuizCraft",
  appIcon: null,
  bgColor: "#FAF9F5",
  surfaceColor: "#EFECE4",
  accentColor: "#1F1E1D",
  userBubbleColor: "#EFECE4",
  userBubbleTextColor: "#1F1E1D",
  aiBubbleEnabled: false,
  aiBubbleColor: "#FFFFFF",
  aiBubbleTextColor: "#1F1E1D",
  chatBgDim: 18,
  chatBgBlur: 0,
  chatBgSize: "cover",
};

export const THEME_PRESETS: ThemePreset[] = [
  {
    id: "parchment",
    label: "Parchment",
    bgColor: "#FAF9F5",
    surfaceColor: "#EFECE4",
    accentColor: "#1F1E1D",
    userBubbleColor: "#EFECE4",
    userBubbleTextColor: "#1F1E1D",
    aiBubbleEnabled: false,
    aiBubbleColor: "#FFFFFF",
    aiBubbleTextColor: "#1F1E1D",
  },
  {
    id: "ocean",
    label: "Ocean Slate",
    bgColor: "#F2F6FA",
    surfaceColor: "#E1EAF4",
    accentColor: "#1E4B7A",
    userBubbleColor: "#1E4B7A",
    userBubbleTextColor: "#FFFFFF",
    aiBubbleEnabled: true,
    aiBubbleColor: "#FFFFFF",
    aiBubbleTextColor: "#1E293B",
  },
  {
    id: "sage",
    label: "Sage Calm",
    bgColor: "#F3F6F2",
    surfaceColor: "#E2EAE0",
    accentColor: "#2F5233",
    userBubbleColor: "#2F5233",
    userBubbleTextColor: "#FFFFFF",
    aiBubbleEnabled: true,
    aiBubbleColor: "#FFFFFF",
    aiBubbleTextColor: "#1E2920",
  },
  {
    id: "sakura",
    label: "Sakura Blush",
    bgColor: "#FDF5F7",
    surfaceColor: "#F6E4EA",
    accentColor: "#9D3F5F",
    userBubbleColor: "#9D3F5F",
    userBubbleTextColor: "#FFFFFF",
    aiBubbleEnabled: true,
    aiBubbleColor: "#FFFFFF",
    aiBubbleTextColor: "#331E26",
  },
  {
    id: "lavender",
    label: "Soft Iris",
    bgColor: "#F6F4FB",
    surfaceColor: "#E8E3F4",
    accentColor: "#4E3A85",
    userBubbleColor: "#4E3A85",
    userBubbleTextColor: "#FFFFFF",
    aiBubbleEnabled: true,
    aiBubbleColor: "#FFFFFF",
    aiBubbleTextColor: "#241E36",
  },
  {
    id: "sunset",
    label: "Warm Amber",
    bgColor: "#FCF7F0",
    surfaceColor: "#F3E6D3",
    accentColor: "#8C4A1E",
    userBubbleColor: "#8C4A1E",
    userBubbleTextColor: "#FFFFFF",
    aiBubbleEnabled: true,
    aiBubbleColor: "#FFFFFF",
    aiBubbleTextColor: "#2D2118",
  },
];

export const BUBBLE_PRESETS: BubblePreset[] = [
  {
    id: "minimal",
    label: "Minimal",
    userBubbleColor: "#EFECE4",
    userBubbleTextColor: "#1F1E1D",
    aiBubbleEnabled: false,
    aiBubbleColor: "#FFFFFF",
    aiBubbleTextColor: "#1F1E1D",
  },
  {
    id: "chat-blue",
    label: "Sky Chat",
    userBubbleColor: "#2563EB",
    userBubbleTextColor: "#FFFFFF",
    aiBubbleEnabled: true,
    aiBubbleColor: "#FFFFFF",
    aiBubbleTextColor: "#1E293B",
  },
  {
    id: "forest",
    label: "Mint Green",
    userBubbleColor: "#15803D",
    userBubbleTextColor: "#FFFFFF",
    aiBubbleEnabled: true,
    aiBubbleColor: "#F0FDF4",
    aiBubbleTextColor: "#14532D",
  },
  {
    id: "rose",
    label: "Rose Soft",
    userBubbleColor: "#BE185D",
    userBubbleTextColor: "#FFFFFF",
    aiBubbleEnabled: true,
    aiBubbleColor: "#FFF1F5",
    aiBubbleTextColor: "#4A152B",
  },
  {
    id: "ink",
    label: "Dark Ink",
    userBubbleColor: "#1F1E1D",
    userBubbleTextColor: "#FAF9F5",
    aiBubbleEnabled: true,
    aiBubbleColor: "#FFFFFF",
    aiBubbleTextColor: "#1F1E1D",
  },
  {
    id: "glass-soft",
    label: "Warm Cream",
    userBubbleColor: "#E8DCC8",
    userBubbleTextColor: "#2B241C",
    aiBubbleEnabled: true,
    aiBubbleColor: "#FAF8F4",
    aiBubbleTextColor: "#1F1E1D",
  },
];

const STORAGE_KEY = "quizcraft_appearance_v1";
const WALLPAPER_STORAGE_FALLBACK_KEY = "quizcraft_wallpaper_fallback_v1";
const IDB_NAME = "quizcraft_media_db";
const IDB_STORE = "appearance_media";
const IDB_WALLPAPER_KEY = "chat_wallpaper";

function openMediaDb(): Promise<IDBDatabase | null> {
  if (typeof window === "undefined" || !("indexedDB" in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGetWallpaper(): Promise<string | null> {
  const db = await openMediaDb();
  if (!db) {
    try {
      return window.localStorage.getItem(WALLPAPER_STORAGE_FALLBACK_KEY);
    } catch {
      return null;
    }
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).get(IDB_WALLPAPER_KEY);
      req.onsuccess = () => {
        const val = req.result;
        resolve(typeof val === "string" ? val : null);
      };
      req.onerror = () => resolve(null);
      tx.oncomplete = () => db.close();
    } catch {
      db.close();
      resolve(null);
    }
  });
}

async function idbSetWallpaper(dataUrl: string | null): Promise<boolean> {
  const db = await openMediaDb();
  if (!db) {
    try {
      if (dataUrl) {
        window.localStorage.setItem(WALLPAPER_STORAGE_FALLBACK_KEY, dataUrl);
      } else {
        window.localStorage.removeItem(WALLPAPER_STORAGE_FALLBACK_KEY);
      }
      return true;
    } catch {
      return false;
    }
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readwrite");
      const store = tx.objectStore(IDB_STORE);
      if (dataUrl) {
        store.put(dataUrl, IDB_WALLPAPER_KEY);
      } else {
        store.delete(IDB_WALLPAPER_KEY);
      }
      tx.oncomplete = () => {
        db.close();
        try {
          window.localStorage.removeItem(WALLPAPER_STORAGE_FALLBACK_KEY);
        } catch {
          // ignore
        }
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

function sanitizeHex(value: unknown, fallback: string): string {
  if (typeof value === "string" && /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(value.trim())) {
    return value.trim().toUpperCase();
  }
  return fallback;
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function parseStoredSettings(raw: string | null): AppearanceSettings {
  if (!raw) return { ...DEFAULT_APPEARANCE };
  try {
    const parsed = JSON.parse(raw) as Partial<AppearanceSettings>;
    return {
      appName:
        typeof parsed.appName === "string" && parsed.appName.trim()
          ? parsed.appName.trim().slice(0, 40)
          : DEFAULT_APPEARANCE.appName,
      appIcon:
        typeof parsed.appIcon === "string" && parsed.appIcon.startsWith("data:image/")
          ? parsed.appIcon
          : null,
      bgColor: sanitizeHex(parsed.bgColor, DEFAULT_APPEARANCE.bgColor),
      surfaceColor: sanitizeHex(parsed.surfaceColor, DEFAULT_APPEARANCE.surfaceColor),
      accentColor: sanitizeHex(parsed.accentColor, DEFAULT_APPEARANCE.accentColor),
      userBubbleColor: sanitizeHex(
        parsed.userBubbleColor,
        DEFAULT_APPEARANCE.userBubbleColor
      ),
      userBubbleTextColor: sanitizeHex(
        parsed.userBubbleTextColor,
        DEFAULT_APPEARANCE.userBubbleTextColor
      ),
      aiBubbleEnabled: Boolean(parsed.aiBubbleEnabled),
      aiBubbleColor: sanitizeHex(parsed.aiBubbleColor, DEFAULT_APPEARANCE.aiBubbleColor),
      aiBubbleTextColor: sanitizeHex(
        parsed.aiBubbleTextColor,
        DEFAULT_APPEARANCE.aiBubbleTextColor
      ),
      chatBgDim: clampNumber(parsed.chatBgDim, 0, 75, DEFAULT_APPEARANCE.chatBgDim),
      chatBgBlur: clampNumber(parsed.chatBgBlur, 0, 12, DEFAULT_APPEARANCE.chatBgBlur),
      chatBgSize: parsed.chatBgSize === "contain" ? "contain" : "cover",
    };
  } catch {
    return { ...DEFAULT_APPEARANCE };
  }
}

function applyCssVariables(settings: AppearanceSettings) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const accentText = getReadableTextColor(settings.accentColor);
  const accentHover = adjustHexBrightness(
    settings.accentColor,
    isLightColor(settings.accentColor) ? -18 : 22
  );
  const borderColor = adjustHexBrightness(
    settings.surfaceColor,
    isLightColor(settings.surfaceColor) ? -14 : 18
  );
  const aiBubbleBorder = adjustHexBrightness(
    settings.aiBubbleColor,
    isLightColor(settings.aiBubbleColor) ? -18 : 24
  );

  root.style.setProperty("--qc-bg", settings.bgColor);
  root.style.setProperty("--qc-surface", settings.surfaceColor);
  root.style.setProperty("--qc-border", borderColor);
  root.style.setProperty("--qc-accent", settings.accentColor);
  root.style.setProperty("--qc-accent-hover", accentHover);
  root.style.setProperty("--qc-accent-text", accentText);
  root.style.setProperty("--qc-user-bubble", settings.userBubbleColor);
  root.style.setProperty("--qc-user-bubble-text", settings.userBubbleTextColor);
  root.style.setProperty("--qc-ai-bubble", settings.aiBubbleColor);
  root.style.setProperty("--qc-ai-bubble-border", aiBubbleBorder);
  root.style.setProperty("--qc-ai-bubble-text", settings.aiBubbleTextColor);
}

function syncFavicon(iconDataUrl: string | null) {
  if (typeof document === "undefined") return;
  const head = document.head;
  if (!head) return;

  const updateLink = (rel: string, href: string) => {
    let link = head.querySelector(`link[rel="${rel}"][data-qc-dynamic="true"]`) as HTMLLinkElement | null;
    if (!link) {
      link = document.createElement("link");
      link.rel = rel;
      link.setAttribute("data-qc-dynamic", "true");
      head.appendChild(link);
    }
    link.href = href;
  };

  if (iconDataUrl) {
    updateLink("icon", iconDataUrl);
    updateLink("apple-touch-icon", iconDataUrl);
  } else {
    head
      .querySelectorAll('link[data-qc-dynamic="true"]')
      .forEach((node) => node.remove());
  }
}

function syncDocumentTitle(appName: string) {
  if (typeof document === "undefined") return;
  const safeName = appName.trim() || DEFAULT_APPEARANCE.appName;
  document.title = safeName;
}

interface ThemeContextValue {
  settings: FullAppearanceState;
  isHydrated: boolean;
  updateAppearance: (patch: Partial<AppearanceSettings>) => void;
  applyThemePreset: (preset: ThemePreset) => void;
  applyBubblePreset: (preset: BubblePreset) => void;
  setAppIconFile: (file: File) => Promise<{ width: number; height: number; approxKb: number }>;
  setWallpaperFile: (file: File) => Promise<{ width: number; height: number; approxKb: number }>;
  clearAppIcon: () => void;
  clearWallpaper: () => Promise<void>;
  resetAppearance: () => Promise<void>;
  storageError: string | null;
  clearStorageError: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [appearance, setAppearance] = useState<AppearanceSettings>(DEFAULT_APPEARANCE);
  const [chatBgImage, setChatBgImage] = useState<string | null>(null);
  const [isHydrated, setIsHydrated] = useState(false);
  const [storageError, setStorageError] = useState<string | null>(null);

  // Hydrate saved settings + wallpaper on mount
  useEffect(() => {
    let active = true;
    try {
      const saved = parseStoredSettings(window.localStorage.getItem(STORAGE_KEY));
      setAppearance(saved);
      applyCssVariables(saved);
      syncDocumentTitle(saved.appName);
      syncFavicon(saved.appIcon);
    } catch {
      applyCssVariables(DEFAULT_APPEARANCE);
    }

    idbGetWallpaper()
      .then((wp) => {
        if (active && wp) {
          setChatBgImage(wp);
        }
      })
      .finally(() => {
        if (active) setIsHydrated(true);
      });

    return () => {
      active = false;
    };
  }, []);

  // Persist appearance settings & sync live CSS variables, title, and favicon
  useEffect(() => {
    if (!isHydrated) return;
    applyCssVariables(appearance);
    syncDocumentTitle(appearance.appName);
    syncFavicon(appearance.appIcon);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(appearance));
    } catch {
      setStorageError("พื้นที่จัดเก็บในเบราว์เซอร์เต็ม ไม่สามารถบันทึกการตั้งค่าทั้งหมดได้");
    }
  }, [appearance, isHydrated]);

  const updateAppearance = useCallback((patch: Partial<AppearanceSettings>) => {
    setStorageError(null);
    setAppearance((prev) => ({
      ...prev,
      ...patch,
      appName:
        patch.appName !== undefined
          ? patch.appName.slice(0, 40)
          : prev.appName,
    }));
  }, []);

  const applyThemePreset = useCallback((preset: ThemePreset) => {
    setStorageError(null);
    setAppearance((prev) => ({
      ...prev,
      bgColor: preset.bgColor,
      surfaceColor: preset.surfaceColor,
      accentColor: preset.accentColor,
      userBubbleColor: preset.userBubbleColor,
      userBubbleTextColor: preset.userBubbleTextColor,
      aiBubbleEnabled: preset.aiBubbleEnabled,
      aiBubbleColor: preset.aiBubbleColor,
      aiBubbleTextColor: preset.aiBubbleTextColor,
    }));
  }, []);

  const applyBubblePreset = useCallback((preset: BubblePreset) => {
    setStorageError(null);
    setAppearance((prev) => ({
      ...prev,
      userBubbleColor: preset.userBubbleColor,
      userBubbleTextColor: preset.userBubbleTextColor,
      aiBubbleEnabled: preset.aiBubbleEnabled,
      aiBubbleColor: preset.aiBubbleColor,
      aiBubbleTextColor: preset.aiBubbleTextColor,
    }));
  }, []);

  const setAppIconFile = useCallback(async (file: File) => {
    setStorageError(null);
    const result = await optimizeAppIcon(file, 256);
    setAppearance((prev) => ({ ...prev, appIcon: result.dataUrl }));
    return {
      width: result.width,
      height: result.height,
      approxKb: result.approxKb,
    };
  }, []);

  const setWallpaperFile = useCallback(async (file: File) => {
    setStorageError(null);
    // Primary high-resolution optimization (max 1920px longest edge, never upscaled)
    let result = await optimizeWallpaperImage(file, 1920, 0.9);
    let saved = await idbSetWallpaper(result.dataUrl);

    // Fallback compression only if storage quota rejects the primary image
    if (!saved) {
      result = await optimizeWallpaperImage(file, 1280, 0.82);
      saved = await idbSetWallpaper(result.dataUrl);
    }

    if (!saved) {
      const msg = "พื้นที่จัดเก็บไม่พอสำหรับภาพพื้นหลังนี้ กรุณาลองเลือกภาพที่มีขนาดเล็กลง";
      setStorageError(msg);
      throw new Error(msg);
    }

    setChatBgImage(result.dataUrl);
    return {
      width: result.width,
      height: result.height,
      approxKb: result.approxKb,
    };
  }, []);

  const clearAppIcon = useCallback(() => {
    setStorageError(null);
    setAppearance((prev) => ({ ...prev, appIcon: null }));
  }, []);

  const clearWallpaper = useCallback(async () => {
    setStorageError(null);
    await idbSetWallpaper(null);
    setChatBgImage(null);
  }, []);

  const resetAppearance = useCallback(async () => {
    setStorageError(null);
    await idbSetWallpaper(null);
    setChatBgImage(null);
    setAppearance({ ...DEFAULT_APPEARANCE });
    try {
      window.localStorage.removeItem(STORAGE_KEY);
      window.localStorage.removeItem(WALLPAPER_STORAGE_FALLBACK_KEY);
    } catch {
      // ignore
    }
  }, []);

  const clearStorageError = useCallback(() => {
    setStorageError(null);
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({
      settings: {
        ...appearance,
        chatBgImage,
      },
      isHydrated,
      updateAppearance,
      applyThemePreset,
      applyBubblePreset,
      setAppIconFile,
      setWallpaperFile,
      clearAppIcon,
      clearWallpaper,
      resetAppearance,
      storageError,
      clearStorageError,
    }),
    [
      appearance,
      chatBgImage,
      isHydrated,
      updateAppearance,
      applyThemePreset,
      applyBubblePreset,
      setAppIconFile,
      setWallpaperFile,
      clearAppIcon,
      clearWallpaper,
      resetAppearance,
      storageError,
      clearStorageError,
    ]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    return {
      settings: { ...DEFAULT_APPEARANCE, chatBgImage: null },
      isHydrated: false,
      updateAppearance: () => {},
      applyThemePreset: () => {},
      applyBubblePreset: () => {},
      setAppIconFile: async () => ({ width: 0, height: 0, approxKb: 0 }),
      setWallpaperFile: async () => ({ width: 0, height: 0, approxKb: 0 }),
      clearAppIcon: () => {},
      clearWallpaper: async () => {},
      resetAppearance: async () => {},
      storageError: null,
      clearStorageError: () => {},
    };
  }
  return ctx;
}
