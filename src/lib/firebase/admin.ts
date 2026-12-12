import "server-only";

import { applicationDefault, getApps, initializeApp, type App } from "firebase-admin/app";
import { getAuth, type Auth } from "firebase-admin/auth";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";

import { firestoreStore } from "@/lib/store/firestore";
import type { Store } from "@/lib/store/types";

// Server-side Firebase. On Firebase App Hosting the credentials come from the
// service account the backend runs as, so there is no key file and nothing to
// leak. For local work either point GOOGLE_APPLICATION_CREDENTIALS at a key you
// keep outside the repository, or use the emulators (see docs/HOSTING-FIREBASE.md).
// None of this may be imported from client code: "server-only" enforces that.

function app(): App {
  return (
    getApps()[0] ??
    initializeApp({
      credential: applicationDefault(),
      projectId: process.env.FIREBASE_PROJECT_ID,
      storageBucket: process.env.FIREBASE_STORAGE_BUCKET,
    })
  );
}

let firestore: Firestore | undefined;
export function db(): Firestore {
  if (!firestore) {
    firestore = getFirestore(app());
    // Business code writes null, never undefined; this only guards against slips.
    firestore.settings({ ignoreUndefinedProperties: true });
  }
  return firestore;
}

export const adminAuth = (): Auth => getAuth(app());
export const documentBucket = () => getStorage(app()).bucket();
export const store = (): Store => firestoreStore(db());
