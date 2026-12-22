import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { afterAll } from "vitest";

import { firestoreStore } from "@/lib/store/firestore";

import { creditRuleChecks, storeContract } from "../store/contract";

// The same suite the memory store passes, against the real Firestore emulator.
// If this fails where the memory suite passes, the memory store has drifted from
// Firestore or the Firestore adapter has a bug. Fix whichever is wrong.
if (!process.env.FIRESTORE_EMULATOR_HOST) {
  throw new Error("Run this with: npm run test:emulator (it starts the Firestore emulator).");
}

const app = initializeApp({ projectId: "demo-academic-tools-hub" }, `emulator-${Date.now()}`);
const db = getFirestore(app);
db.settings({ ignoreUndefinedProperties: true });
afterAll(async () => {
  await db.terminate();
});

storeContract("firestore store", () => firestoreStore(db));
creditRuleChecks();
