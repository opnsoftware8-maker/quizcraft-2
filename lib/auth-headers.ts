import { auth } from "@/lib/firebase";
import { getOrCreateVisitorId } from "@/lib/analytics";

/**
 * Attaches the signed-in user's verified Firebase ID token (when available)
 * and a visitor correlation hint so the server can accurately audit API usage,
 * token counts, models, and unauthorized access attempts.
 */
export async function getFirebaseAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};

  if (typeof window !== "undefined") {
    try {
      const visitorId = getOrCreateVisitorId();
      if (visitorId) {
        headers["x-visitor-id"] = visitorId;
      }
    } catch {
      // Ignore storage access errors
    }

    try {
      const currentUser = auth.currentUser;
      if (currentUser) {
        const idToken = await currentUser.getIdToken();
        if (idToken) {
          headers.Authorization = `Bearer ${idToken}`;
        }
      }
    } catch {
      // Never block user API requests if token retrieval fails transiently
    }
  }

  return headers;
}
