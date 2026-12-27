/**
 * Private file storage, as the application needs it. One implementation talks to
 * Cloud Storage (src/lib/firebase/object-store.ts); tests use a fake. Authorise
 * the user before calling any of these: they check nothing themselves.
 */
export interface ObjectStore {
  /** A short-lived URL that lets a browser write one new file at `path`. */
  createUploadUrl(path: string, options: { mimeType: string; maxBytes: number }): Promise<string>;
  /**
   * Moves an uploaded file out of reach of its upload URL, then reads it. Safe to
   * repeat: after a move that already happened, the file is read from `to`.
   * Returns null if there is no such file.
   */
  claimUpload(from: string, to: string): Promise<Buffer | null>;
  /** Best effort: a file left behind is unreachable and can be swept up later. */
  removeFile(path: string): Promise<void>;
  /** A link that expires, which saves the file under `filename`. */
  createDownloadUrl(path: string, filename: string): Promise<string>;
}

export const DOWNLOAD_LINK_SECONDS = 60;
export const UPLOAD_LINK_SECONDS = 15 * 60;
