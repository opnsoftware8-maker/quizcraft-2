import firebaseConfig from "@/firebase-applet-config.json";
import type { VerifiedFirebaseUser } from "@/lib/server-firebase-auth";
import {
  isValidGoogleVoiceCandidate,
  isVoiceAccessAllowed,
} from "@/lib/voice-access";

const SAFE_UID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;

interface FirestoreRestDoc {
  fields?: {
    uid?: { stringValue?: string };
    email?: { stringValue?: string };
    enabled?: { booleanValue?: boolean };
  };
}

export async function checkServerVoiceAccess(
  verifiedUser: VerifiedFirebaseUser,
  rawIdToken: string
): Promise<boolean> {
  // Fast path for the two permanent owner accounts
  if (isVoiceAccessAllowed(verifiedUser)) {
    return true;
  }

  if (
    !isValidGoogleVoiceCandidate(verifiedUser) ||
    !verifiedUser.email ||
    !SAFE_UID_PATTERN.test(verifiedUser.uid)
  ) {
    return false;
  }

  const token = rawIdToken.trim();
  if (!token) return false;

  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId
  )}/databases/${encodeURIComponent(
    firebaseConfig.firestoreDatabaseId
  )}/documents/voiceAccess/${encodeURIComponent(verifiedUser.uid)}`;

  try {
    const res = await fetch(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
      },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });

    if (!res.ok) {
      return false;
    }

    const doc = (await res.json()) as FirestoreRestDoc;
    const enabled = doc.fields?.enabled?.booleanValue === true;
    const docUid = doc.fields?.uid?.stringValue || "";
    const docEmail = (doc.fields?.email?.stringValue || "").trim().toLowerCase();
    const userEmail = verifiedUser.email.trim().toLowerCase();

    return enabled && docUid === verifiedUser.uid && docEmail === userEmail;
  } catch (err) {
    console.warn("Server voice access lookup failed:", err);
    return false;
  }
}
