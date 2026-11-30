import "server-only";

import { privateBucket } from "@/lib/storage";

import { DOCUMENT_BUCKET } from "./rules";

// Buyers' documents. Authorise the user before calling any of these.

export { DOWNLOAD_LINK_SECONDS } from "@/lib/storage";

export const { createUploadUrl, claimUpload, removeFile, createDownloadUrl } =
  privateBucket(DOCUMENT_BUCKET);
