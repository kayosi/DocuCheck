import "server-only";

import { AppError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { DOWNLOAD_LINK_SECONDS, UPLOAD_LINK_SECONDS, type ObjectStore } from "@/lib/object-store";

import { documentBucket } from "./admin";

// Cloud Storage for Firebase, private. Browsers get only short-lived signed
// URLs. Signing needs the backend's service account to hold "Service Account
// Token Creator" on itself (docs/FIREBASE_STEP_BY_STEP.md); without it the calls
// below fail and the site says storage is unavailable.

const unavailable = (cause: unknown) =>
  new AppError("UNAVAILABLE", "File storage is not responding. Try again shortly.", { cause });

export function cloudObjectStore(): ObjectStore {
  const bucket = () => documentBucket();
  return {
    async createUploadUrl(path, { mimeType, maxBytes }) {
      try {
        const [url] = await bucket()
          .file(path)
          .getSignedUrl({
            version: "v4",
            action: "write",
            expires: Date.now() + UPLOAD_LINK_SECONDS * 1000,
            contentType: mimeType,
            // Storage rejects an upload larger than this. The browser must send the same header.
            extensionHeaders: { "x-goog-content-length-range": `0,${maxBytes}` },
          });
        return url;
      } catch (error) {
        logger.error("Upload link could not be signed", { error });
        throw unavailable(error);
      }
    },

    async claimUpload(from, to) {
      const file = bucket().file(from);
      try {
        await file.move(to);
      } catch (error) {
        // Already moved by an earlier attempt: fall through and read the target.
        logger.warn("Upload could not be moved", { error });
      }
      try {
        const [bytes] = await bucket().file(to).download();
        return bytes;
      } catch (error) {
        logger.warn("Uploaded file could not be read", { error });
        return null;
      }
    },

    async removeFile(path) {
      await bucket()
        .file(path)
        .delete({ ignoreNotFound: true })
        .catch((error) => logger.warn("File could not be removed", { error }));
    },

    async createDownloadUrl(path, filename) {
      try {
        const safe = filename.replace(/["\\\r\n]/g, "_");
        const [url] = await bucket()
          .file(path)
          .getSignedUrl({
            version: "v4",
            action: "read",
            expires: Date.now() + DOWNLOAD_LINK_SECONDS * 1000,
            responseDisposition: `attachment; filename="${safe}"`,
          });
        return url;
      } catch (error) {
        logger.error("Download link could not be signed", { error });
        throw unavailable(error);
      }
    },
  };
}

/** What the health check needs from a Cloud Storage bucket. Tests pass a fake. */
export type BucketProbe = {
  name: string;
  exists(): Promise<[boolean]>;
  publicMembers(): Promise<string[]>;
  canSign(): Promise<void>;
};

/** Is the bucket there, private, and able to hand out signed links? */
export async function checkBucket(bucket: BucketProbe): Promise<import("@/lib/storage").BucketCheck> {
  const name = bucket.name;
  try {
    const [exists] = await bucket.exists();
    if (!exists) return { bucket: name, problem: "missing_bucket" };
  } catch (error) {
    const denied = /permission|forbidden|403|unauthori[sz]ed/i.test(String((error as Error)?.message ?? error));
    return { bucket: name, problem: denied ? "bad_key" : "unreachable" };
  }
  try {
    const members = await bucket.publicMembers();
    if (members.some((m) => m === "allUsers" || m === "allAuthenticatedUsers")) return { bucket: name, problem: "public_bucket" };
  } catch {
    // The policy could not be read: not proof of a problem; signing below still checks access.
  }
  try {
    await bucket.canSign();
  } catch {
    return { bucket: name, problem: "cannot_sign" };
  }
  return { bucket: name, problem: null };
}

export async function checkCloudStorage(): Promise<import("@/lib/storage").BucketCheck[]> {
  const b = documentBucket();
  return [
    await checkBucket({
      name: b.name,
      exists: () => b.exists(),
      publicMembers: async () => {
        const [policy] = await b.iam.getPolicy({ requestedPolicyVersion: 3 });
        return (policy.bindings ?? []).flatMap((binding) => binding.members ?? []);
      },
      canSign: async () => {
        await b.file("health-check").getSignedUrl({ version: "v4", action: "read", expires: Date.now() + 60_000 });
      },
    }),
  ];
}
