import type { ScanStatus } from "./scanner";

export type UploadTicket = {
  uploadId: string;
  uploadUrl: string;
  /** Headers the browser must send with the raw file to the Cloud Storage link. */
  headers: Record<string, string>;
};

export type UploadOutcome =
  | { accepted: true; scanStatus: ScanStatus }
  | { accepted: false; reason: string };
