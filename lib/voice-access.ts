export const ALLOWED_VOICE_EMAIL = "numheng543@gmail.com";

export interface VoiceAccessUserLike {
  email?: string | null;
  emailVerified?: boolean | null;
  providerData?: Array<{ providerId?: string | null } | null> | null;
}

export function isVoiceAccessAllowed(
  user: VoiceAccessUserLike | null | undefined
): boolean {
  if (!user || !user.email || user.emailVerified !== true) {
    return false;
  }

  const normalizedEmail = user.email.trim().toLowerCase();
  if (normalizedEmail !== ALLOWED_VOICE_EMAIL) {
    return false;
  }

  if (Array.isArray(user.providerData) && user.providerData.length > 0) {
    const hasGoogleProvider = user.providerData.some(
      (provider) => provider?.providerId === "google.com"
    );
    if (!hasGoogleProvider) {
      return false;
    }
  }

  return true;
}
