export interface VoiceAccessUserLike {
  uid?: string | null;
  email?: string | null;
  emailVerified?: boolean | null;
  providerData?: Array<{ providerId?: string | null } | null> | null;
}

export function isVoiceAccessAllowed(
  user: VoiceAccessUserLike | null | undefined
): boolean {
  if (!user) {
    return false;
  }

  if (Array.isArray(user.providerData) && user.providerData.length > 0) {
    return user.providerData.some(
      (provider) => provider?.providerId === "google.com"
    );
  }

  return Boolean(user.uid || user.email);
}
