import "server-only";

import { AppError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

import { DOCUMENT_BUCKET } from "./rules";

// Private object storage. The bucket has no access policies, so only these
// service-role calls can reach it. Authorise the user before calling any of them.

/** Long enough to start a download, short enough to be useless if shared later. */
export const DOWNLOAD_LINK_SECONDS = 60;

const bucket = () => createSupabaseAdminClient().storage.from(DOCUMENT_BUCKET);

const unavailable = (cause: unknown) =>
  new AppError("UNAVAILABLE", "File storage is not responding. Try again shortly.", { cause });

/** A one-time URL that lets a browser write one new file at `path`. */
export async function createUploadUrl(path: string): Promise<string> {
  const { data, error } = await bucket().createSignedUploadUrl(path);
  if (error) throw unavailable(error);
  return data.signedUrl;
}

/**
 * Moves an uploaded file out of reach of its upload URL, then reads it. Safe to
 * repeat: after a move that already happened, the file is read from `to`.
 * Returns null if there is no such file.
 */
export async function claimUpload(from: string, to: string): Promise<Buffer | null> {
  const moved = await bucket().move(from, to);
  const file = await bucket().download(to);
  if (file.error) {
    logger.warn("Uploaded file could not be read", { error: file.error, moved: moved.error });
    return null;
  }
  return Buffer.from(await file.data.arrayBuffer());
}

/** Best effort: a file left behind is unreachable and can be swept up later. */
export async function removeFile(path: string): Promise<void> {
  const { error } = await bucket().remove([path]);
  if (error) logger.warn("File could not be removed", { error });
}

export async function createDownloadUrl(path: string, filename: string): Promise<string> {
  const { data, error } = await bucket().createSignedUrl(path, DOWNLOAD_LINK_SECONDS, {
    download: filename,
  });
  if (error) throw unavailable(error);
  return data.signedUrl;
}
