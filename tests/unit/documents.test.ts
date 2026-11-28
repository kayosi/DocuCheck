import { describe, expect, it, vi } from "vitest";

import { inspectDocument } from "@/features/documents/inspect";
import {
  cleanFilename,
  DOCUMENT_TYPES,
  documentTypeFor,
  downloadName,
  fileProblem,
  MAX_DOCUMENT_BYTES,
} from "@/features/documents/rules";
import { runScan, unconfiguredScanner } from "@/features/documents/scanner";

import { docx, pdf } from "./files";

describe("file rules", () => {
  it("accepts only PDF and .docx names", () => {
    expect(documentTypeFor("Essay.PDF")).toBe(DOCUMENT_TYPES.pdf);
    expect(documentTypeFor("essay.docx")).toBe(DOCUMENT_TYPES.docx);
    for (const name of ["essay.doc", "essay.docm", "essay.pdf.exe", "essay", "essay.zip"]) {
      expect(documentTypeFor(name)).toBeNull();
    }
  });

  it("limits size", () => {
    expect(fileProblem("a.pdf", MAX_DOCUMENT_BYTES)).toBeNull();
    expect(fileProblem("a.pdf", MAX_DOCUMENT_BYTES + 1)).toMatch(/25 MB/);
    expect(fileProblem("a.pdf", 0)).toMatch(/empty/);
  });

  it("makes names safe to store", () => {
    expect(cleanFilename("..\\folder/es\u0000say\n.pdf")).toBe(".._folder_essay.pdf");
    // A right-to-left override could make "fdp.exe" read as "exe.pdf".
    expect(cleanFilename("a‮fdp.exe")).toBe("afdp.exe");
    const long = cleanFilename(`${"é".repeat(400)}.docx`);
    expect(Array.from(long)).toHaveLength(200);
    expect(long.endsWith(".docx")).toBe(true);
  });

  it("makes download names safe to send", () => {
    expect(downloadName("DC-1001", 'Résumé "final" (2).pdf')).toBe(
      "DC-1001-Resume_final_2_.pdf",
    );
    expect(downloadName("DC-1001", "文件")).toBe("DC-1001-document");
  });
});

describe("PDF inspection", () => {
  const check = (bytes: Buffer) => inspectDocument(bytes, DOCUMENT_TYPES.pdf);

  it("accepts a complete PDF", () => {
    expect(check(pdf())).toEqual({ ok: true });
  });

  it.each([
    ["another file renamed", Buffer.from("MZ\x90\x00 not a pdf %%EOF")],
    ["a PDF header further in", Buffer.concat([Buffer.from("junk"), pdf()])],
    ["a truncated PDF", pdf().subarray(0, 20)],
    ["a protected PDF", pdf("trailer << /Encrypt 5 0 R >>")],
  ])("rejects %s", (_, bytes) => {
    expect(check(bytes)).toMatchObject({ ok: false });
  });

  it("does not mistake the word for protection", () => {
    expect(check(pdf("(How to /Encrypt a file)"))).toEqual({ ok: true });
  });
});

describe("Word inspection", () => {
  const check = (bytes: Buffer) => inspectDocument(bytes, DOCUMENT_TYPES.docx);

  it("accepts a Word document", () => {
    expect(check(docx())).toEqual({ ok: true });
  });

  it.each([
    ["a PDF renamed", pdf()],
    ["an ordinary ZIP", docx({ entries: [{ name: "notes.txt" }] })],
    ["macros", docx({ extra: [{ name: "word/vbaProject.bin" }] })],
    ["an encrypted part", docx({ extra: [{ name: "word/a.xml", flags: 1 }] })],
    ["a path outside the archive", docx({ extra: [{ name: "../../evil" }] })],
    ["an archive bomb", docx({ extra: [{ name: "word/big", size: 400 * 1024 * 1024 }] })],
    ["a truncated file", docx().subarray(0, 60)],
    [
      "an old or password protected file",
      Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0]), Buffer.alloc(100)]),
    ],
  ])("rejects %s", (_, bytes) => {
    expect(check(bytes)).toMatchObject({ ok: false });
  });
});

describe("malware scanning", () => {
  const file = { bytes: pdf(), sha256: "0".repeat(64) };

  it("never calls a file clean while no scanner is connected", async () => {
    await expect(runScan(unconfiguredScanner, file)).resolves.toBe("pending");
  });

  it("records a scanner failure instead of passing the file", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const broken = { name: "broken", scan: () => Promise.reject(new Error("offline")) };
    await expect(runScan(broken, file)).resolves.toBe("failed");
  });
});
