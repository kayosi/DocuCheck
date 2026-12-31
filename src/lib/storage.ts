import "server-only";

import { AppError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

// Private object storage. The buckets have no access policies, so only these
// service-role calls can reach them. Authorise the user before calling any.

/** Long enough to start a download, short enough to be useless if shared later. */
export const DOWNLOAD_LINK_SECONDS = 60;

const PDF = "application/pdf";
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const IMAGES = ["image/png", "image/jpeg"];
const MB = 1024 * 1024;

/** The same buckets the migrations create, so a missing one can be recreated. */
const BUCKETS: Record<string, { fileSizeLimit: number; allowedMimeTypes: string[] }> = {
  documents: { fileSizeLimit: 25 * MB, allowedMimeTypes: [PDF, DOCX] },
  reports: { fileSizeLimit: 25 * MB, allowedMimeTypes: [PDF, ...IMAGES] },
  "payment-evidence": { fileSizeLimit: 10 * MB, allowedMimeTypes: [PDF, ...IMAGES] },
  chat: { fileSizeLimit: 10 * MB, allowedMimeTypes: [PDF, DOCX, ...IMAGES] },
  homework: { fileSizeLimit: 25 * MB, allowedMimeTypes: [PDF, DOCX, ...IMAGES] },
};

export type StorageProblem = "missing_bucket" | "bad_key" | "unreachable";

type StorageFailure = { message?: string; status?: number | string; statusCode?: number | string };

/** Tells apart the three causes that all used to read "not responding". */
export function classifyStorageError(error: unknown): StorageProblem {
  const e = (error ?? {}) as StorageFailure;
  const message = String(e.message ?? "");
  const status = Number(e.status ?? e.statusCode);
  if (/bucket not found/i.test(message) || status === 404) return "missing_bucket";
  if (
    status === 401 ||
    status === 403 ||
    /jwt|jws|api key|apikey|unauthori[sz]ed|signature|not authorized/i.test(message)
  ) {
    return "bad_key";
  }
  return "unreachable";
}

const PUBLIC_MESSAGE: Record<StorageProblem, string> = {
  missing_bucket: "File storage is not set up yet. The site team has been alerted.",
  bad_key: "File storage is not set up correctly. The site team has been alerted.",
  unreachable: "File storage is not responding. Try again shortly.",
};

const unavailable = (cause: unknown, bucket: string) => {
  const problem = classifyStorageError(cause);
  // The real reason goes to the logs; the visitor sees only a plain sentence.
  logger.error("File storage request failed", { bucket, problem, error: cause });
  return new AppError("UNAVAILABLE", PUBLIC_MESSAGE[problem], { cause });
};

async function createMissingBucket(name: string): Promise<boolean> {
  const config = BUCKETS[name];
  if (!config) return false;
  const { error } = await createSupabaseAdminClient().storage.createBucket(name, {
    public: false,
    ...config,
  });
  if (error && !/already exists|duplicate/i.test(error.message)) {
    logger.error("Could not create the storage bucket", { bucket: name, error });
    return false;
  }
  logger.warn("Created a storage bucket that was missing", { bucket: name });
  return true;
}

export type BucketCheck = { bucket: string; problem: StorageProblem | "public_bucket" | "cannot_sign" | null };

/** Checks each private bucket, for the administrator's health page. */
export async function checkStorage(): Promise<BucketCheck[]> {
  const client = createSupabaseAdminClient();
  return Promise.all(
    Object.keys(BUCKETS).map(async (bucket): Promise<BucketCheck> => {
      const { data, error } = await client.storage.getBucket(bucket);
      if (error || !data) return { bucket, problem: classifyStorageError(error) };
      return { bucket, problem: data.public ? "public_bucket" : null };
    }),
  );
}

export function privateBucket(name: string) {
  const bucket = () => createSupabaseAdminClient().storage.from(name);
  return {
    /** A one-time URL that lets a browser write one new file at `path`. */
    async createUploadUrl(path: string): Promise<string> {
      let result = await bucket().createSignedUploadUrl(path);
      // A bucket that was never created is rebuilt once, then the call is repeated.
      if (result.error && classifyStorageError(result.error) === "missing_bucket") {
        if (await createMissingBucket(name)) result = await bucket().createSignedUploadUrl(path);
      }
      if (result.error) throw unavailable(result.error, name);
      return result.data.signedUrl;
    },

    /**
     * Moves an uploaded file out of reach of its upload URL, then reads it. Safe to
     * repeat: after a move that already happened, the file is read from `to`.
     * Returns null if there is no such file.
     */
    async claimUpload(from: string, to: string): Promise<Buffer | null> {
      const moved = await bucket().move(from, to);
      const file = await bucket().download(to);
      if (file.error) {
        logger.warn("Uploaded file could not be read", {
          error: file.error,
          moved: moved.error,
        });
        return null;
      }
      return Buffer.from(await file.data.arrayBuffer());
    },

    /** Best effort: a file left behind is unreachable and can be swept up later. */
    async removeFile(path: string): Promise<void> {
      const { error } = await bucket().remove([path]);
      if (error) logger.warn("File could not be removed", { error });
    },

    async createDownloadUrl(path: string, filename: string): Promise<string> {
      const { data, error } = await bucket().createSignedUrl(path, DOWNLOAD_LINK_SECONDS, {
        download: filename,
      });
      if (error) throw unavailable(error, name);
      return data.signedUrl;
    },
  };
}
