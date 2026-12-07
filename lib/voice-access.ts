export const ALLOWED_VOICE_EMAILS = [
  "opnsoftware8@gmail.com",
  "numheng543@gmail.com",
] as const;

const ALLOWED_VOICE_EMAIL_SET = new Set<string>(ALLOWED_VOICE_EMAILS);

export interface VoiceAccessUserLike {
  email?: string | null;
  emailVerified?: boolean | null;
  signInProvider?: string | null;
  providerData?: Array<{ providerId?: string | null }> | null;
}

export function isValidGoogleVoiceCandidate(
  user: VoiceAccessUserLike | null | undefined
): boolean {
  if (!user?.email) return false;

  if (user.emailVerified === false) {
    return false;
  }

  if (
    typeof user.signInProvider === "string" &&
    user.signInProvider !== "google.com"
  ) {
    return false;
  }

  if (
    Array.isArray(user.providerData) &&
    user.providerData.length > 0 &&
    !user.providerData.some((p) => p?.providerId === "google.com")
  ) {
    return false;
  }

  return true;
}

export function isVoiceAccessAllowed(
  user: VoiceAccessUserLike | null | undefined
): boolean {
  if (!isValidGoogleVoiceCandidate(user) || !user?.email) {
    return false;
  }

  const normalizedEmail = user.email.trim().toLowerCase();
  return ALLOWED_VOICE_EMAIL_SET.has(normalizedEmail);
}

export function isVoiceOwnerAdmin(
  user: VoiceAccessUserLike | null | undefined
): boolean {
  return isVoiceAccessAllowed(user);
}
