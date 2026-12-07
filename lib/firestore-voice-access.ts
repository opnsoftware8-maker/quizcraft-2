import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type QueryDocumentSnapshot,
} from "firebase/firestore";
import type { User } from "firebase/auth";
import { db, handleFirestoreError, OperationType } from "@/lib/firebase";
import {
  ALLOWED_VOICE_EMAILS,
  isValidGoogleVoiceCandidate,
  isVoiceOwnerAdmin,
} from "@/lib/voice-access";

export interface VoiceAccessGrantRecord {
  uid: string;
  email: string;
  displayName: string;
  enabled: boolean;
  grantedByUid: string;
  grantedByEmail: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export type GrantVoiceAccessResult =
  | {
      ok: true;
      alreadyEnabled: boolean;
      grantedUser: {
        uid: string;
        email: string;
        displayName: string;
      };
    }
  | {
      ok: false;
      reason:
        | "unauthorized"
        | "invalid_email"
        | "already_owner"
        | "not_found";
    };

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SAFE_UID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;

export function subscribeMyVoiceAccess(
  user: User | null | undefined,
  onGrantChange: (granted: boolean) => void
): () => void {
  if (!user?.uid || !isValidGoogleVoiceCandidate(user)) {
    onGrantChange(false);
    return () => {};
  }

  if (isVoiceOwnerAdmin(user)) {
    onGrantChange(true);
    return () => {};
  }

  const grantPath = `voiceAccess/${user.uid}`;
  const grantRef = doc(db, "voiceAccess", user.uid);
  const expectedEmail = (user.email || "").trim().toLowerCase();

  return onSnapshot(
    grantRef,
    (snap) => {
      if (!snap.exists()) {
        onGrantChange(false);
        return;
      }
      const data = snap.data();
      const isEnabled = data?.enabled === true;
      const docEmail =
        typeof data?.email === "string" ? data.email.trim().toLowerCase() : "";
      const docUid = typeof data?.uid === "string" ? data.uid : "";
      onGrantChange(
        isEnabled && docUid === user.uid && docEmail === expectedEmail
      );
    },
    (err) => {
      onGrantChange(false);
      handleFirestoreError(err, OperationType.GET, grantPath);
    }
  );
}

export function subscribeVoiceAccessGrants(
  adminUser: User | null | undefined,
  onGrantsChange: (grants: VoiceAccessGrantRecord[]) => void
): () => void {
  if (!adminUser?.uid || !isVoiceOwnerAdmin(adminUser)) {
    onGrantsChange([]);
    return () => {};
  }

  const grantsQuery = query(collection(db, "voiceAccess"), limit(100));

  return onSnapshot(
    grantsQuery,
    (snapshot) => {
      const list: VoiceAccessGrantRecord[] = snapshot.docs
        .map((d) => {
          const data = d.data();
          const createdAtMs =
            typeof data.createdAt?.toMillis === "function"
              ? data.createdAt.toMillis()
              : 0;
          const updatedAtMs =
            typeof data.updatedAt?.toMillis === "function"
              ? data.updatedAt.toMillis()
              : createdAtMs;
          return {
            uid: typeof data.uid === "string" ? data.uid : d.id,
            email: typeof data.email === "string" ? data.email : "",
            displayName:
              typeof data.displayName === "string" ? data.displayName : "",
            enabled: data.enabled === true,
            grantedByUid:
              typeof data.grantedByUid === "string" ? data.grantedByUid : "",
            grantedByEmail:
              typeof data.grantedByEmail === "string"
                ? data.grantedByEmail
                : "",
            createdAtMs,
            updatedAtMs,
          };
        })
        .filter((item) => item.enabled && item.email.length > 0)
        .sort((a, b) => b.updatedAtMs - a.updatedAtMs || a.email.localeCompare(b.email));

      onGrantsChange(list);
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, "voiceAccess");
    }
  );
}

export async function grantVoiceAccessByEmail(
  emailInput: string,
  adminUser: User | null | undefined
): Promise<GrantVoiceAccessResult> {
  if (!adminUser?.uid || !adminUser.email || !isVoiceOwnerAdmin(adminUser)) {
    return { ok: false, reason: "unauthorized" };
  }

  const rawTrimmed = emailInput.trim();
  const normalizedEmail = rawTrimmed.toLowerCase();
  if (
    normalizedEmail.length < 3 ||
    normalizedEmail.length > 320 ||
    !EMAIL_PATTERN.test(normalizedEmail)
  ) {
    return { ok: false, reason: "invalid_email" };
  }

  if (
    (ALLOWED_VOICE_EMAILS as readonly string[]).includes(normalizedEmail)
  ) {
    return { ok: false, reason: "already_owner" };
  }

  let targetUid = "";
  let targetEmail = "";
  let targetDisplayName = "";

  try {
    const exactLowerQuery = query(
      collection(db, "users"),
      where("email", "==", normalizedEmail),
      limit(1)
    );
    const exactSnap = await getDocs(exactLowerQuery);
    let matchedDoc: QueryDocumentSnapshot | null = exactSnap.docs[0] ?? null;

    if (!matchedDoc && rawTrimmed !== normalizedEmail) {
      const exactRawQuery = query(
        collection(db, "users"),
        where("email", "==", rawTrimmed),
        limit(1)
      );
      const rawSnap = await getDocs(exactRawQuery);
      matchedDoc = rawSnap.docs[0] ?? null;
    }

    // Fallback case-insensitive scan (bounded) for older user docs saved with mixed case
    if (!matchedDoc) {
      const boundedUsersQuery = query(collection(db, "users"), limit(100));
      const boundedSnap = await getDocs(boundedUsersQuery);
      matchedDoc =
        boundedSnap.docs.find((d) => {
          const dataEmail = d.data()?.email;
          return (
            typeof dataEmail === "string" &&
            dataEmail.trim().toLowerCase() === normalizedEmail
          );
        }) ?? null;
    }

    if (!matchedDoc) {
      return { ok: false, reason: "not_found" };
    }

    const userData = matchedDoc.data();
    targetUid =
      typeof userData?.uid === "string" ? userData.uid : matchedDoc.id;
    targetEmail =
      typeof userData?.email === "string"
        ? userData.email.trim().toLowerCase()
        : normalizedEmail;
    targetDisplayName =
      typeof userData?.displayName === "string"
        ? userData.displayName.trim().slice(0, 120)
        : "";
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, "users");
  }

  if (!SAFE_UID_PATTERN.test(targetUid)) {
    return { ok: false, reason: "not_found" };
  }

  const grantPath = `voiceAccess/${targetUid}`;
  const grantRef = doc(db, "voiceAccess", targetUid);
  const adminEmail = adminUser.email.trim().toLowerCase().slice(0, 320);

  let existingSnap;
  try {
    existingSnap = await getDoc(grantRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, grantPath);
  }

  const wasAlreadyEnabled =
    existingSnap.exists() && existingSnap.data()?.enabled === true;

  if (!existingSnap.exists()) {
    try {
      await setDoc(grantRef, {
        uid: targetUid,
        email: targetEmail.slice(0, 320),
        displayName: targetDisplayName,
        enabled: true,
        grantedByUid: adminUser.uid,
        grantedByEmail: adminEmail,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, grantPath);
    }
  } else {
    try {
      await updateDoc(grantRef, {
        enabled: true,
        displayName: targetDisplayName,
        grantedByUid: adminUser.uid,
        grantedByEmail: adminEmail,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, grantPath);
    }
  }

  return {
    ok: true,
    alreadyEnabled: wasAlreadyEnabled,
    grantedUser: {
      uid: targetUid,
      email: targetEmail,
      displayName: targetDisplayName,
    },
  };
}

export async function revokeVoiceAccessByUid(
  targetUid: string,
  adminUser: User | null | undefined
): Promise<void> {
  if (!adminUser?.uid || !isVoiceOwnerAdmin(adminUser)) {
    throw new Error("Unauthorized");
  }
  const safeUid = targetUid.trim();
  if (!SAFE_UID_PATTERN.test(safeUid)) {
    throw new Error("Invalid user ID");
  }

  const grantPath = `voiceAccess/${safeUid}`;
  try {
    await deleteDoc(doc(db, "voiceAccess", safeUid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, grantPath);
  }
}
