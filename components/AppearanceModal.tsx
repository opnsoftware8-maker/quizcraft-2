"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  X,
  Upload,
  Trash2,
  RotateCcw,
  Palette,
  Image as ImageIcon,
  MessageSquare,
  Type,
  Check,
  Loader2,
  Sparkles,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useLanguage } from "@/lib/language-context";
import {
  BUBBLE_PRESETS,
  THEME_PRESETS,
  useTheme,
} from "@/lib/theme-context";
import { getReadableTextColor } from "@/lib/image-optimizer";

interface AppearanceModalProps {
  isOpen: boolean;
  onClose: () => void;
}

type TabKey = "brand" | "theme" | "wallpaper" | "bubbles";

function ColorPickerRow({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
}) {
  return (
    <label className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl bg-[var(--qc-surface)]/55 border border-[var(--qc-border)] cursor-pointer hover:bg-[var(--qc-surface)] transition-colors">
      <div className="min-w-0">
        <div className="text-sm font-medium text-[#1F1E1D] truncate">{label}</div>
        <div className="text-[11px] font-mono text-[#6B6A65] uppercase">{value}</div>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <span
          className="w-7 h-7 rounded-lg border border-black/15 shadow-2xs shrink-0"
          style={{ backgroundColor: value }}
          aria-hidden="true"
        />
        <input
          type="color"
          value={/^#[0-9a-fA-F]{6}$/.test(value) ? value : "#1F1E1D"}
          onChange={(e) => onChange(e.target.value.toUpperCase())}
          className="sr-only"
        />
      </div>
    </label>
  );
}

export function AppearanceModal({ isOpen, onClose }: AppearanceModalProps) {
  const { language } = useLanguage();
  const isEn = language === "en";
  const {
    settings,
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
  } = useTheme();

  const [activeTab, setActiveTab] = useState<TabKey>("brand");
  const [iconInfo, setIconInfo] = useState<string | null>(null);
  const [wallpaperInfo, setWallpaperInfo] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [isProcessingIcon, setIsProcessingIcon] = useState(false);
  const [isProcessingWallpaper, setIsProcessingWallpaper] = useState(false);
  const [isResetting, setIsResetting] = useState(false);

  const iconInputRef = useRef<HTMLInputElement>(null);
  const wallpaperInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [isOpen, onClose]);

  const handleIconSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setLocalError(null);
    clearStorageError();
    setIsProcessingIcon(true);
    try {
      const info = await setAppIconFile(file);
      setIconInfo(`${info.width}×${info.height}px · ~${info.approxKb} KB`);
    } catch (err) {
      setLocalError(
        err instanceof Error
          ? err.message
          : isEn
            ? "Could not process icon image."
            : "ไม่สามารถประมวลผลรูปไอคอนได้"
      );
    } finally {
      setIsProcessingIcon(false);
    }
  };

  const handleWallpaperSelect = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setLocalError(null);
    clearStorageError();
    setIsProcessingWallpaper(true);
    try {
      const info = await setWallpaperFile(file);
      setWallpaperInfo(`${info.width}×${info.height}px · ~${info.approxKb} KB`);
    } catch (err) {
      setLocalError(
        err instanceof Error
          ? err.message
          : isEn
            ? "Could not process background image."
            : "ไม่สามารถประมวลผลภาพพื้นหลังได้"
      );
    } finally {
      setIsProcessingWallpaper(false);
    }
  };

  const handleReset = async () => {
    setIsResetting(true);
    setLocalError(null);
    setIconInfo(null);
    setWallpaperInfo(null);
    try {
      await resetAppearance();
    } finally {
      setIsResetting(false);
    }
  };

  const tabs: { key: TabKey; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { key: "brand", label: isEn ? "Name & Icon" : "ชื่อ & ไอคอน", icon: Type },
    { key: "theme", label: isEn ? "Theme" : "สีธีม", icon: Palette },
    { key: "wallpaper", label: isEn ? "Background" : "พื้นหลังแชท", icon: ImageIcon },
    { key: "bubbles", label: isEn ? "Bubbles" : "บับเบิ้ล", icon: MessageSquare },
  ];

  const errorText = localError || storageError;
  const appInitial = (settings.appName.trim() || "Q").charAt(0).toUpperCase();

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="appearance-modal-title"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={onClose}
            className="fixed inset-0 bg-[#1F1E1D]/35 backdrop-blur-[2px]"
          />

          <motion.div
            initial={{ opacity: 0, y: 20, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.98 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 w-full sm:max-w-lg max-h-[90dvh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-[var(--qc-bg)] border border-[var(--qc-border)] shadow-2xl overflow-hidden text-[#1F1E1D]"
          >
            {/* Header */}
            <div className="px-5 py-4 border-b border-[var(--qc-border)] flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0"
                  style={{
                    backgroundColor: "var(--qc-accent)",
                    color: "var(--qc-accent-text)",
                  }}
                >
                  <Palette className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h2
                    id="appearance-modal-title"
                    className="text-base font-semibold text-[#1F1E1D] leading-tight truncate"
                  >
                    {isEn ? "App Appearance" : "ปรับแต่งหน้าตาแอป"}
                  </h2>
                  <p className="text-xs text-[#6B6A65] truncate">
                    {isEn
                      ? "Changes apply live and images stay crisp"
                      : "เปลี่ยนแล้วเห็นผลทันที พร้อมปรับภาพคมชัดไม่แตก"}
                  </p>
                </div>
              </div>

              <button
                type="button"
                id="appearance-modal-close-btn"
                onClick={onClose}
                aria-label={isEn ? "Close" : "ปิด"}
                className="p-2 rounded-lg text-[#6B6A65] hover:text-[#1F1E1D] hover:bg-[var(--qc-surface)] transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Navigation Tabs */}
            <div className="px-4 pt-3 pb-2 border-b border-[var(--qc-border)] shrink-0">
              <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-[var(--qc-surface)] border border-[var(--qc-border)]">
                {tabs.map((tab) => {
                  const Icon = tab.icon;
                  const active = activeTab === tab.key;
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      id={`appearance-tab-${tab.key}`}
                      onClick={() => {
                        setLocalError(null);
                        setActiveTab(tab.key);
                      }}
                      className={`flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 py-2 px-1.5 rounded-lg text-[11px] sm:text-xs font-medium transition-colors cursor-pointer ${
                        active
                          ? "bg-[var(--qc-accent)] text-[var(--qc-accent-text)] shadow-2xs"
                          : "text-[#6B6A65] hover:text-[#1F1E1D]"
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{tab.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Content Area */}
            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
              {errorText && (
                <div className="px-3.5 py-2.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 leading-relaxed flex items-start justify-between gap-2">
                  <span>{errorText}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setLocalError(null);
                      clearStorageError();
                    }}
                    className="p-0.5 text-red-500 hover:text-red-700 cursor-pointer shrink-0"
                    aria-label="dismiss"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {/* Live Preview Box (Compact & Always Helpful on Wallpaper / Bubble / Brand) */}
              {(activeTab === "wallpaper" || activeTab === "bubbles") && (
                <div className="relative h-44 rounded-2xl overflow-hidden border border-[var(--qc-border)] shadow-inner">
                  {/* Solid Base */}
                  <div
                    className="absolute inset-0"
                    style={{ backgroundColor: settings.bgColor }}
                  />
                  {/* Optimized Wallpaper Layer */}
                  {settings.chatBgImage && (
                    <>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={settings.chatBgImage}
                        alt=""
                        decoding="async"
                        className={`absolute inset-0 w-full h-full pointer-events-none select-none ${
                          settings.chatBgSize === "contain"
                            ? "object-contain"
                            : "object-cover"
                        }`}
                        style={
                          settings.chatBgBlur > 0
                            ? {
                                filter: `blur(${settings.chatBgBlur}px)`,
                                transform: "scale(1.04)",
                              }
                            : undefined
                        }
                      />
                      <div
                        className="absolute inset-0 pointer-events-none"
                        style={{
                          backgroundColor: `rgba(0, 0, 0, ${
                            settings.chatBgDim / 100
                          })`,
                        }}
                      />
                    </>
                  )}
                  {/* Mini Chat Conversation Preview */}
                  <div className="relative z-10 h-full p-3.5 flex flex-col justify-end gap-2.5">
                    <div className="flex justify-end">
                      <div
                        className="max-w-[78%] rounded-2xl rounded-br-md px-3.5 py-2 text-xs leading-relaxed shadow-xs"
                        style={{
                          backgroundColor: settings.userBubbleColor,
                          color: settings.userBubbleTextColor,
                        }}
                      >
                        {isEn
                          ? "Explain how this looks!"
                          : "ลองดูโทนสีบับเบิ้ลแบบนี้หน่อย"}
                      </div>
                    </div>
                    <div className="flex justify-start">
                      <div
                        className={`max-w-[82%] text-xs leading-relaxed ${
                          settings.aiBubbleEnabled
                            ? "rounded-2xl rounded-bl-md px-3.5 py-2 shadow-xs border"
                            : "px-1 py-0.5 rounded-lg"
                        }`}
                        style={
                          settings.aiBubbleEnabled
                            ? {
                                backgroundColor: settings.aiBubbleColor,
                                color: settings.aiBubbleTextColor,
                                borderColor: "var(--qc-ai-bubble-border)",
                              }
                            : {
                                color: settings.aiBubbleTextColor,
                                backgroundColor: settings.chatBgImage
                                  ? "rgba(255,255,255,0.78)"
                                  : "transparent",
                              }
                        }
                      >
                        {isEn
                          ? "Sharp, readable, and matches your style."
                          : "คมชัด อ่านง่าย และเข้ากับพื้นหลังสุดๆ"}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 1: NAME & ICON */}
              {activeTab === "brand" && (
                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="appearance-app-name-input"
                      className="block text-sm font-medium text-[#1F1E1D]"
                    >
                      {isEn ? "App Name" : "ชื่อแอป"}
                    </label>
                    <input
                      id="appearance-app-name-input"
                      type="text"
                      maxLength={40}
                      value={settings.appName}
                      onChange={(e) =>
                        updateAppearance({ appName: e.target.value })
                      }
                      placeholder="QuizCraft"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-[var(--qc-border)] focus:border-[var(--qc-accent)] outline-hidden text-[15px] sm:text-sm text-[#1F1E1D] placeholder:text-[#8C8A84]"
                    />
                    <p className="text-[11px] text-[#6B6A65]">
                      {isEn
                        ? "Updates in the menu, welcome screen, and browser tab title."
                        : "แสดงในแถบเมนู หน้าต้อนรับ และชื่อแท็บเบราว์เซอร์ทันที"}
                    </p>
                  </div>

                  <div className="space-y-2">
                    <div className="text-sm font-medium text-[#1F1E1D]">
                      {isEn ? "App Icon" : "ไอคอนแอป"}
                    </div>
                    <div className="p-3.5 rounded-2xl bg-[var(--qc-surface)]/50 border border-[var(--qc-border)] flex items-center gap-4">
                      <div
                        className="w-16 h-16 rounded-2xl overflow-hidden border border-[var(--qc-border)] shadow-xs flex items-center justify-center shrink-0"
                        style={{
                          backgroundColor: settings.appIcon
                            ? "#FFFFFF"
                            : "var(--qc-accent)",
                          color: "var(--qc-accent-text)",
                        }}
                      >
                        {settings.appIcon ? (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img
                            src={settings.appIcon}
                            alt={settings.appName || "App icon"}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <span className="text-2xl font-semibold">
                            {appInitial}
                          </span>
                        )}
                      </div>

                      <div className="flex-1 min-w-0 space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            id="appearance-upload-icon-btn"
                            disabled={isProcessingIcon}
                            onClick={() => iconInputRef.current?.click()}
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium cursor-pointer transition-opacity hover:opacity-90 disabled:opacity-60"
                            style={{
                              backgroundColor: "var(--qc-accent)",
                              color: "var(--qc-accent-text)",
                            }}
                          >
                            {isProcessingIcon ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Upload className="w-3.5 h-3.5" />
                            )}
                            <span>
                              {isEn ? "Upload Icon" : "อัปโหลดไอคอน"}
                            </span>
                          </button>

                          {settings.appIcon && (
                            <button
                              type="button"
                              id="appearance-remove-icon-btn"
                              onClick={() => {
                                clearAppIcon();
                                setIconInfo(null);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl text-xs font-medium text-[#6B6A65] hover:text-[#1F1E1D] hover:bg-[var(--qc-surface)] border border-[var(--qc-border)] cursor-pointer transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>{isEn ? "Remove" : "ลบ"}</span>
                            </button>
                          )}
                        </div>

                        <p className="text-[11px] text-[#6B6A65] leading-snug">
                          {iconInfo
                            ? isEn
                              ? `Optimized: ${iconInfo} (crisp square)`
                              : `ปรับขนาดแล้ว: ${iconInfo} (คมชัด ไม่แตก)`
                            : isEn
                              ? "Auto-optimized square crop up to 256×256 WebP/PNG without upscaling."
                              : "ครอปจัตุรัสคมชัดสูงสุด 256×256 WebP/PNG อัตโนมัติ ไม่ขยายภาพให้แตก"}
                        </p>
                      </div>
                    </div>

                    <input
                      ref={iconInputRef}
                      type="file"
                      accept="image/*"
                      onChange={handleIconSelect}
                      className="hidden"
                    />
                  </div>
                </div>
              )}

              {/* TAB 2: THEME COLORS */}
              {activeTab === "theme" && (
                <div className="space-y-4">
                  <div className="space-y-2">
                    <div className="text-xs font-semibold uppercase tracking-wider text-[#6B6A65]">
                      {isEn ? "Color Presets" : "โทนสีสำเร็จรูป"}
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {THEME_PRESETS.map((preset) => {
                        const isSelected =
                          settings.bgColor.toUpperCase() === preset.bgColor &&
                          settings.accentColor.toUpperCase() ===
                            preset.accentColor;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => applyThemePreset(preset)}
                            className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                              isSelected
                                ? "border-[var(--qc-accent)] bg-white shadow-xs"
                                : "border-[var(--qc-border)] bg-[var(--qc-surface)]/40 hover:bg-white"
                            }`}
                          >
                            <span className="flex -space-x-1.5 shrink-0">
                              <span
                                className="w-4 h-4 rounded-full border border-black/10"
                                style={{ backgroundColor: preset.bgColor }}
                              />
                              <span
                                className="w-4 h-4 rounded-full border border-black/10"
                                style={{ backgroundColor: preset.surfaceColor }}
                              />
                              <span
                                className="w-4 h-4 rounded-full border border-black/10"
                                style={{ backgroundColor: preset.accentColor }}
                              />
                            </span>
                            <span className="text-xs font-medium text-[#1F1E1D] truncate flex-1">
                              {preset.label}
                            </span>
                            {isSelected && (
                              <Check className="w-3.5 h-3.5 text-[#1F1E1D] shrink-0" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="text-xs font-semibold uppercase tracking-wider text-[#6B6A65]">
                      {isEn ? "Custom Colors" : "เลือกสีเอง"}
                    </div>
                    <div className="space-y-2">
                      <ColorPickerRow
                        label={isEn ? "App Background" : "สีพื้นหลังแอป"}
                        value={settings.bgColor}
                        onChange={(bgColor) => updateAppearance({ bgColor })}
                      />
                      <ColorPickerRow
                        label={isEn ? "Surface / Cards" : "สีพื้นผิวรอง / การ์ด"}
                        value={settings.surfaceColor}
                        onChange={(surfaceColor) =>
                          updateAppearance({ surfaceColor })
                        }
                      />
                      <ColorPickerRow
                        label={isEn ? "Primary Accent" : "สีหลัก / ปุ่มสำคัญ"}
                        value={settings.accentColor}
                        onChange={(accentColor) =>
                          updateAppearance({ accentColor })
                        }
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 3: CHAT WALLPAPER */}
              {activeTab === "wallpaper" && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      id="appearance-upload-wallpaper-btn"
                      disabled={isProcessingWallpaper}
                      onClick={() => wallpaperInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-medium cursor-pointer transition-opacity hover:opacity-90 disabled:opacity-60"
                      style={{
                        backgroundColor: "var(--qc-accent)",
                        color: "var(--qc-accent-text)",
                      }}
                    >
                      {isProcessingWallpaper ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Upload className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {settings.chatBgImage
                          ? isEn
                            ? "Change Background"
                            : "เปลี่ยนภาพพื้นหลัง"
                          : isEn
                            ? "Upload Background"
                            : "อัปโหลดภาพพื้นหลัง"}
                      </span>
                    </button>

                    {settings.chatBgImage && (
                      <button
                        type="button"
                        id="appearance-remove-wallpaper-btn"
                        onClick={() => {
                          void clearWallpaper();
                          setWallpaperInfo(null);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-medium text-[#6B6A65] hover:text-[#1F1E1D] hover:bg-[var(--qc-surface)] border border-[var(--qc-border)] cursor-pointer transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>{isEn ? "Remove" : "ลบภาพพื้นหลัง"}</span>
                      </button>
                    )}

                    <input
                      ref={wallpaperInputRef}
                      type="file"
                      accept="image/*"
                      onChange={handleWallpaperSelect}
                      className="hidden"
                    />
                  </div>

                  <p className="text-[11px] text-[#6B6A65] leading-relaxed">
                    {wallpaperInfo
                      ? isEn
                        ? `Optimized: ${wallpaperInfo} · stored in high clarity`
                        : `ปรับขนาดแล้ว: ${wallpaperInfo} · บันทึกแบบคมชัด ไม่แตก`
                      : isEn
                        ? "Auto-optimized up to 1920px WebP/JPEG keeping exact aspect ratio (never upscaled or stretched)."
                        : "ออปติไมซ์อัตโนมัติสูงสุด 1920px WebP/JPEG รักษาสัดส่วนจริง ไม่ยืดหรือขยายภาพให้แตก"}
                  </p>

                  {settings.chatBgImage && (
                    <div className="space-y-3 pt-1">
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs font-medium text-[#1F1E1D]">
                          <span>{isEn ? "Fit Mode" : "การจัดวางภาพ"}</span>
                        </div>
                        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[var(--qc-surface)] border border-[var(--qc-border)]">
                          {(["cover", "contain"] as const).map((mode) => (
                            <button
                              key={mode}
                              type="button"
                              onClick={() => updateAppearance({ chatBgSize: mode })}
                              className={`py-1.5 px-3 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                                settings.chatBgSize === mode
                                  ? "bg-[var(--qc-accent)] text-[var(--qc-accent-text)]"
                                  : "text-[#6B6A65] hover:text-[#1F1E1D]"
                              }`}
                            >
                              {mode === "cover"
                                ? isEn
                                  ? "Fill (Cover)"
                                  : "เต็มหน้าจอ (Cover)"
                                : isEn
                                  ? "Fit Full Image"
                                  : "แสดงครบทั้งภาพ"}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-[#1F1E1D]">
                            {isEn ? "Overlay Dim" : "ความเข้มพื้นหลัง (ให้อ่านง่าย)"}
                          </span>
                          <span className="font-mono text-[#6B6A65]">
                            {settings.chatBgDim}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={75}
                          step={1}
                          value={settings.chatBgDim}
                          onChange={(e) =>
                            updateAppearance({
                              chatBgDim: Number(e.target.value),
                            })
                          }
                          className="w-full accent-[var(--qc-accent)] cursor-pointer"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-[#1F1E1D]">
                            {isEn ? "Background Blur" : "ความเบลอพื้นหลัง"}
                          </span>
                          <span className="font-mono text-[#6B6A65]">
                            {settings.chatBgBlur}px
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={12}
                          step={1}
                          value={settings.chatBgBlur}
                          onChange={(e) =>
                            updateAppearance({
                              chatBgBlur: Number(e.target.value),
                            })
                          }
                          className="w-full accent-[var(--qc-accent)] cursor-pointer"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 4: MESSAGE BUBBLES */}
              {activeTab === "bubbles" && (
                <div className="space-y-4">
                  <div className="space-y-2">
                    <div className="text-xs font-semibold uppercase tracking-wider text-[#6B6A65]">
                      {isEn ? "Bubble Presets" : "โทนสีบับเบิ้ลสำเร็จรูป"}
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {BUBBLE_PRESETS.map((preset) => {
                        const isSelected =
                          settings.userBubbleColor.toUpperCase() ===
                            preset.userBubbleColor &&
                          settings.aiBubbleEnabled === preset.aiBubbleEnabled &&
                          settings.aiBubbleColor.toUpperCase() ===
                            preset.aiBubbleColor;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => applyBubblePreset(preset)}
                            className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-left transition-all cursor-pointer ${
                              isSelected
                                ? "border-[var(--qc-accent)] bg-white shadow-xs"
                                : "border-[var(--qc-border)] bg-[var(--qc-surface)]/40 hover:bg-white"
                            }`}
                          >
                            <span className="flex items-center -space-x-1 shrink-0">
                              <span
                                className="w-4 h-4 rounded-full border border-black/15"
                                style={{
                                  backgroundColor: preset.aiBubbleColor,
                                }}
                              />
                              <span
                                className="w-4 h-4 rounded-full border border-black/15"
                                style={{
                                  backgroundColor: preset.userBubbleColor,
                                }}
                              />
                            </span>
                            <span className="text-xs font-medium text-[#1F1E1D] truncate flex-1">
                              {preset.label}
                            </span>
                            {isSelected && (
                              <Check className="w-3.5 h-3.5 text-[#1F1E1D] shrink-0" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* User Bubble */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold uppercase tracking-wider text-[#6B6A65]">
                        {isEn ? "Your Message Bubble" : "บับเบิ้ลข้อความของคุณ"}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          updateAppearance({
                            userBubbleTextColor: getReadableTextColor(
                              settings.userBubbleColor
                            ),
                          })
                        }
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[#6B6A65] hover:text-[#1F1E1D] cursor-pointer"
                      >
                        <Sparkles className="w-3 h-3" />
                        <span>{isEn ? "Auto text color" : "ปรับสีตัวหนังสืออัตโนมัติ"}</span>
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <ColorPickerRow
                        label={isEn ? "Bubble Fill" : "สีพื้นหลังบับเบิ้ล"}
                        value={settings.userBubbleColor}
                        onChange={(userBubbleColor) =>
                          updateAppearance({
                            userBubbleColor,
                            userBubbleTextColor:
                              getReadableTextColor(userBubbleColor),
                          })
                        }
                      />
                      <ColorPickerRow
                        label={isEn ? "Text Color" : "สีข้อความ"}
                        value={settings.userBubbleTextColor}
                        onChange={(userBubbleTextColor) =>
                          updateAppearance({ userBubbleTextColor })
                        }
                      />
                    </div>
                  </div>

                  {/* AI Bubble */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold uppercase tracking-wider text-[#6B6A65]">
                        {isEn ? "AI Message Bubble" : "บับเบิ้ลข้อความ AI"}
                      </span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={settings.aiBubbleEnabled}
                        onClick={() =>
                          updateAppearance({
                            aiBubbleEnabled: !settings.aiBubbleEnabled,
                          })
                        }
                        className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors cursor-pointer shrink-0 ${
                          settings.aiBubbleEnabled
                            ? "bg-[var(--qc-accent)]"
                            : "bg-[#D5D2CA]"
                        }`}
                      >
                        <span
                          className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
                            settings.aiBubbleEnabled
                              ? "translate-x-6"
                              : "translate-x-1"
                          }`}
                        />
                      </button>
                    </div>

                    {settings.aiBubbleEnabled && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <ColorPickerRow
                          label={isEn ? "Bubble Fill" : "สีพื้นหลังบับเบิ้ล AI"}
                          value={settings.aiBubbleColor}
                          onChange={(aiBubbleColor) =>
                            updateAppearance({
                              aiBubbleColor,
                              aiBubbleTextColor:
                                getReadableTextColor(aiBubbleColor),
                            })
                          }
                        />
                        <ColorPickerRow
                          label={isEn ? "Text Color" : "สีข้อความ AI"}
                          value={settings.aiBubbleTextColor}
                          onChange={(aiBubbleTextColor) =>
                            updateAppearance({ aiBubbleTextColor })
                          }
                        />
                      </div>
                    )}
                    {!settings.aiBubbleEnabled && (
                      <p className="text-[11px] text-[#6B6A65]">
                        {isEn
                          ? "Enable to wrap AI replies in a crisp bubble card (recommended with background images)."
                          : "เปิดเพื่อให้ข้อความ AI อยู่ในกล่องบับเบิ้ล (แนะนำเมื่อใช้ภาพพื้นหลังแชท)"}
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Footer Actions */}
            <div className="px-5 py-3.5 border-t border-[var(--qc-border)] bg-[var(--qc-surface)]/45 flex items-center justify-between gap-3 shrink-0">
              <button
                type="button"
                id="appearance-reset-btn"
                disabled={isResetting}
                onClick={handleReset}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium text-[#6B6A65] hover:text-[#1F1E1D] hover:bg-[var(--qc-surface)] transition-colors cursor-pointer disabled:opacity-60"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{isEn ? "Reset Default" : "คืนค่าเริ่มต้น"}</span>
              </button>

              <button
                type="button"
                id="appearance-done-btn"
                onClick={onClose}
                className="px-5 py-2 rounded-xl text-xs sm:text-sm font-medium cursor-pointer transition-opacity hover:opacity-90"
                style={{
                  backgroundColor: "var(--qc-accent)",
                  color: "var(--qc-accent-text)",
                }}
              >
                {isEn ? "Done" : "เสร็จสิ้น"}
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
