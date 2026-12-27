import "server-only";

import { backend } from "@/lib/backend";
import { AppError, publicMessageFor } from "@/lib/errors";
import { logger } from "@/lib/logger";

import { privateBucket } from "@/lib/storage";

import { createDownloadUrl } from "./storage";

const PRIVATE = { "cache-control": "private, no-store", "referrer-policy": "no-referrer" };

const refuse = (status: number, message: string) =>
  new Response(message, {
    status,
    headers: { ...PRIVATE, "content-type": "text/plain; charset=utf-8" },
  });

/** The same answer for a bad address and a file the viewer may not have. */
export const fileNotFound = () => refuse(404, "File not found.");

type Download = { storagePath: string; name: string; infected: boolean };

/**
 * Looks the file up for this viewer on every request, then redirects to a link
 * that expires in a minute. No permanent file address is ever given out.
 * `find` must return null unless the viewer may have the file.
 */
export async function sendDocument(
  find: () => Promise<Download | null>,
  bucket?: string,
): Promise<Response> {
  try {
    const file = await find();
    if (!file) return fileNotFound();
    if (file.infected) {
      return refuse(403, "This file failed the security scan and cannot be downloaded.");
    }
    // Buyers' documents are on Cloud Storage under Firebase. Other buckets move with their phases.
    const url =
      !bucket && backend() === "firebase"
        ? await (await import("@/lib/firebase/object-store")).cloudObjectStore().createDownloadUrl(file.storagePath, file.name)
        : bucket
          ? await privateBucket(bucket).createDownloadUrl(file.storagePath, file.name)
          : await createDownloadUrl(file.storagePath, file.name);
    return new Response(null, { status: 303, headers: { ...PRIVATE, location: url } });
  } catch (error) {
    logger.error("Document download failed", { error });
    const status = error instanceof AppError && error.code === "UNAVAILABLE" ? 503 : 500;
    return refuse(status, publicMessageFor(error));
  }
}
