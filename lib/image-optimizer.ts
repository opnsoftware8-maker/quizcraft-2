export interface OptimizedImageResult {
  dataUrl: string;
  width: number;
  height: number;
  approxKb: number;
  mimeType: string;
}

const VALID_IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/avif",
  "image/svg+xml",
]);

function isValidImageFile(file: File): boolean {
  if (!file.type) {
    return /\.(png|jpe?g|webp|gif|avif|svg)$/i.test(file.name);
  }
  return file.type.startsWith("image/") || VALID_IMAGE_TYPES.has(file.type);
}

function estimateDataUrlKb(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(",");
  if (commaIdx === -1) return 0;
  const base64Len = dataUrl.length - commaIdx - 1;
  return Math.max(1, Math.round((base64Len * 3) / 4 / 1024));
}

function loadImageElement(file: File): Promise<{
  img: HTMLImageElement;
  cleanup: () => void;
}> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.decoding = "async";

    const cleanup = () => {
      URL.revokeObjectURL(objectUrl);
    };

    img.onload = () => resolve({ img, cleanup });
    img.onerror = () => {
      cleanup();
      reject(new Error("ไม่สามารถโหลดไฟล์รูปภาพได้ กรุณาลองเลือกไฟล์อื่น"));
    };

    img.src = objectUrl;
  });
}

function supportsWebP(canvas: HTMLCanvasElement): boolean {
  try {
    return canvas.toDataURL("image/webp").startsWith("data:image/webp");
  } catch {
    return false;
  }
}

/**
 * Optimizes an uploaded app icon into a crisp square image up to 256×256.
 * Never upscales smaller images so edges stay sharp, and preserves transparency.
 */
export async function optimizeAppIcon(
  file: File,
  maxSize = 256
): Promise<OptimizedImageResult> {
  if (!isValidImageFile(file)) {
    throw new Error("กรุณาเลือกไฟล์รูปภาพ (PNG, JPG, WebP, SVG หรือ GIF)");
  }
  if (file.size > 15 * 1024 * 1024) {
    throw new Error("ไฟล์ไอคอนใหญ่เกิน 15 MB กรุณาเลือกไฟล์ที่เล็กกว่า");
  }

  const { img, cleanup } = await loadImageElement(file);
  try {
    const srcW = img.naturalWidth || maxSize;
    const srcH = img.naturalHeight || maxSize;
    const cropSize = Math.min(srcW, srcH);
    const sx = Math.max(0, Math.round((srcW - cropSize) / 2));
    const sy = Math.max(0, Math.round((srcH - cropSize) / 2));

    // Never upscale small raster icons; cap large icons at maxSize for crisp retina display
    const targetSize = Math.max(1, Math.min(maxSize, cropSize));

    const canvas = document.createElement("canvas");
    canvas.width = targetSize;
    canvas.height = targetSize;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("เบราว์เซอร์ไม่รองรับการประมวลผลรูปภาพ");
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.clearRect(0, 0, targetSize, targetSize);
    ctx.drawImage(img, sx, sy, cropSize, cropSize, 0, 0, targetSize, targetSize);

    const canWebP = supportsWebP(canvas);
    const mimeType = canWebP ? "image/webp" : "image/png";
    const quality = canWebP ? 0.94 : undefined;
    const dataUrl = canvas.toDataURL(mimeType, quality);

    return {
      dataUrl,
      width: targetSize,
      height: targetSize,
      approxKb: estimateDataUrlKb(dataUrl),
      mimeType,
    };
  } finally {
    cleanup();
  }
}

/**
 * Optimizes a chat wallpaper image while preserving exact natural aspect ratio.
 * Never upscales images so wallpapers stay crisp, and uses high-quality WebP/JPEG.
 */
export async function optimizeWallpaperImage(
  file: File,
  maxDimension = 1920,
  quality = 0.9
): Promise<OptimizedImageResult> {
  if (!isValidImageFile(file)) {
    throw new Error("กรุณาเลือกไฟล์รูปภาพ (PNG, JPG, WebP หรือ AVIF)");
  }
  if (file.size > 25 * 1024 * 1024) {
    throw new Error("ไฟล์ภาพพื้นหลังใหญ่เกิน 25 MB กรุณาเลือกไฟล์ที่เล็กกว่า");
  }

  const { img, cleanup } = await loadImageElement(file);
  try {
    const srcW = img.naturalWidth;
    const srcH = img.naturalHeight;
    if (!srcW || !srcH) {
      throw new Error("ไม่สามารถอ่านขนาดของรูปภาพได้");
    }

    const longestEdge = Math.max(srcW, srcH);
    // Never upscale smaller images to prevent blur/pixelation
    const scale = longestEdge > maxDimension ? maxDimension / longestEdge : 1;
    const targetW = Math.max(1, Math.round(srcW * scale));
    const targetH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("เบราว์เซอร์ไม่รองรับการประมวลผลรูปภาพ");
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const canWebP = supportsWebP(canvas);
    const mimeType = canWebP ? "image/webp" : "image/jpeg";
    const dataUrl = canvas.toDataURL(mimeType, quality);

    return {
      dataUrl,
      width: targetW,
      height: targetH,
      approxKb: estimateDataUrlKb(dataUrl),
      mimeType,
    };
  } finally {
    cleanup();
  }
}

/**
 * Computes relative luminance of a hex color and returns a high-contrast text color.
 */
export function getReadableTextColor(hex: string): "#1F1E1D" | "#FFFFFF" {
  const cleaned = hex.replace("#", "").trim();
  const full =
    cleaned.length === 3
      ? cleaned
          .split("")
          .map((ch) => ch + ch)
          .join("")
      : cleaned;

  if (!/^[0-9a-fA-F]{6}$/.test(full)) {
    return "#1F1E1D";
  }

  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;

  const toLinear = (c: number) =>
    c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);

  const luminance =
    0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);

  return luminance > 0.5 ? "#1F1E1D" : "#FFFFFF";
}

/**
 * Slightly darkens or lightens a hex color for hover states / subtle borders.
 */
export function adjustHexBrightness(hex: string, amount: number): string {
  const cleaned = hex.replace("#", "").trim();
  const full =
    cleaned.length === 3
      ? cleaned
          .split("")
          .map((ch) => ch + ch)
          .join("")
      : cleaned;

  if (!/^[0-9a-fA-F]{6}$/.test(full)) {
    return hex;
  }

  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  const r = clamp(parseInt(full.slice(0, 2), 16) + amount);
  const g = clamp(parseInt(full.slice(2, 4), 16) + amount);
  const b = clamp(parseInt(full.slice(4, 6), 16) + amount);

  return `#${r.toString(16).padStart(2, "0")}${g
    .toString(16)
    .padStart(2, "0")}${b.toString(16).padStart(2, "0")}`;
}

export function isLightColor(hex: string): boolean {
  return getReadableTextColor(hex) === "#1F1E1D";
}
