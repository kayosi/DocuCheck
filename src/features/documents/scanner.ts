import "server-only";

import { logger } from "@/lib/logger";

import type { Database } from "@/lib/supabase/database.types";

export type ScanStatus = Database["public"]["Enums"]["scan_status"];

/**
 * The boundary for malware scanning. To connect a scanner, implement this
 * interface and return it from getMalwareScanner().
 *
 * - "clean" and "infected" are final.
 * - "pending" means the result will arrive later; record it with the
 *   record_document_scan database function (service role only).
 *
 * Checkers can only read documents marked "clean", so an unscanned file is never
 * released to them.
 */
export type MalwareScanner = {
  name: string;
  scan(file: { bytes: Buffer; sha256: string }): Promise<"clean" | "infected" | "pending">;
};

/** Used while no scanner is connected. It never claims a file is safe. */
export const unconfiguredScanner: MalwareScanner = {
  name: "none",
  scan: async () => "pending",
};

export function getMalwareScanner(): MalwareScanner {
  return unconfiguredScanner;
}

/** A scanner that fails leaves the file unreleased, to be scanned again. */
export async function runScan(
  scanner: MalwareScanner,
  file: { bytes: Buffer; sha256: string },
): Promise<ScanStatus> {
  try {
    return await scanner.scan(file);
  } catch (error) {
    logger.error("Malware scan failed", { scanner: scanner.name, error });
    return "failed";
  }
}
