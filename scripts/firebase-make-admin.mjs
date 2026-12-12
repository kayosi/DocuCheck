// Gives an existing Firebase user the administrator role.
//
//   node scripts/firebase-make-admin.mjs you@example.com
//
// The person must already have signed up on the site (so a Firebase user exists).
// Uses the Admin SDK with Application Default Credentials: run
// `gcloud auth application-default login` first, and set FIREBASE_PROJECT_ID.
import { applicationDefault, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";

const email = process.argv[2];
const projectId = process.env.FIREBASE_PROJECT_ID;
if (!email || !projectId) {
  console.error("Usage: FIREBASE_PROJECT_ID=your-project node scripts/firebase-make-admin.mjs you@example.com");
  process.exit(1);
}

const app = initializeApp({ credential: applicationDefault(), projectId });
const auth = getAuth(app);
const db = getFirestore(app);

const user = await auth.getUserByEmail(email).catch(() => null);
if (!user) {
  console.error(`No Firebase user has the email ${email}. Create the account on the site first.`);
  process.exit(1);
}
await auth.setCustomUserClaims(user.uid, { role: "admin" });
await auth.revokeRefreshTokens(user.uid); // forces a fresh sign-in that carries the new role
await db.doc(`users/${user.uid}`).set(
  { role: "admin", status: "active", email, updatedAt: new Date().toISOString() },
  { merge: true },
);
console.log(`${email} is now an administrator. They must sign in again.`);
