import { DOCUMENT_TYPES, type DocumentMimeType } from "./rules";

// Checks that a file really is what its name claims. This is validation, not
// malware scanning: see scanner.ts.

export type Inspection = { ok: true } | { ok: false; reason: string };

const reject = (reason: string): Inspection => ({ ok: false, reason });

export function inspectDocument(bytes: Buffer, mimeType: DocumentMimeType): Inspection {
  return mimeType === DOCUMENT_TYPES.pdf ? inspectPdf(bytes) : inspectDocx(bytes);
}

function inspectPdf(bytes: Buffer): Inspection {
  if (bytes.subarray(0, 5).toString("latin1") !== "%PDF-") {
    return reject("This is not a PDF file.");
  }
  if (!bytes.subarray(-2048).includes("%%EOF")) {
    return reject("This PDF is incomplete or damaged. Export it again.");
  }
  // An encryption dictionary: a reference or an inline dictionary.
  if (/\/Encrypt\s*(?:\d+\s+\d+\s+R|<<)/.test(bytes.toString("latin1"))) {
    return reject("This PDF is password protected. Remove the protection and try again.");
  }
  return { ok: true };
}

const OLD_OFFICE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0]);
const END_OF_DIRECTORY = 0x06054b50;
const DIRECTORY_ENTRY = 0x02014b50;
const LOCAL_HEADER = 0x04034b50;
const MAX_ENTRIES = 5000;
const MAX_UNPACKED_BYTES = 300 * 1024 * 1024;

const DAMAGED = "This Word file is damaged. Save it again as .docx.";

/**
 * Reads the ZIP directory of a .docx file without unpacking anything, so a
 * hostile archive cannot exhaust memory here.
 */
function inspectDocx(bytes: Buffer): Inspection {
  if (bytes.subarray(0, 4).equals(OLD_OFFICE)) {
    return reject(
      "This Word file is password protected or in the old .doc format. Save it as an unprotected .docx.",
    );
  }
  if (bytes.length < 22 || bytes.readUInt32LE(0) !== LOCAL_HEADER) {
    return reject("This is not a Word (.docx) file.");
  }

  const end = findEndOfDirectory(bytes);
  if (end < 0) return reject(DAMAGED);
  const count = bytes.readUInt16LE(end + 10);
  let offset = bytes.readUInt32LE(end + 16);
  if (count > MAX_ENTRIES) return reject("This Word file contains too many parts.");

  const names = new Set<string>();
  let unpacked = 0;
  for (let i = 0; i < count; i += 1) {
    if (offset + 46 > bytes.length || bytes.readUInt32LE(offset) !== DIRECTORY_ENTRY) {
      return reject(DAMAGED);
    }
    const flags = bytes.readUInt16LE(offset + 8);
    const nameLength = bytes.readUInt16LE(offset + 28);
    const extraLength = bytes.readUInt16LE(offset + 30);
    const commentLength = bytes.readUInt16LE(offset + 32);
    const name = bytes.toString("utf8", offset + 46, offset + 46 + nameLength);
    if (flags & 1) return reject("This Word file is password protected.");
    if (name.startsWith("/") || name.split(/[/\\]/).includes("..")) return reject(DAMAGED);
    unpacked += bytes.readUInt32LE(offset + 24);
    names.add(name.toLowerCase());
    offset += 46 + nameLength + extraLength + commentLength;
  }

  if (unpacked > MAX_UNPACKED_BYTES) {
    return reject("This Word file is too large when opened.");
  }
  if (!names.has("[content_types].xml") || !names.has("word/document.xml")) {
    return reject("This is not a Word (.docx) file.");
  }
  if ([...names].some((name) => name.endsWith("vbaproject.bin"))) {
    return reject("Word files with macros are not accepted.");
  }
  return { ok: true };
}

/** The end record sits at the end of the file, before an optional comment. */
function findEndOfDirectory(bytes: Buffer): number {
  const earliest = Math.max(0, bytes.length - 22 - 0xffff);
  for (let i = bytes.length - 22; i >= earliest; i -= 1) {
    if (bytes.readUInt32LE(i) === END_OF_DIRECTORY) return i;
  }
  return -1;
}
