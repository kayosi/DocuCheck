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
