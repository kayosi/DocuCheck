// Tiny development fixtures: just enough structure for the file checks.

export const pdf = (body = "1 0 obj << >> endobj") =>
  Buffer.from(`%PDF-1.7\n${body}\n%%EOF\n`, "latin1");

type Entry = { name: string; flags?: number; size?: number };

const REQUIRED: Entry[] = [{ name: "[Content_Types].xml" }, { name: "word/document.xml" }];

/** A ZIP with empty parts: local headers, then the directory and end record. */
export function docx(options: { entries?: Entry[]; extra?: Entry[] } = {}) {
  const entries = [...(options.entries ?? REQUIRED), ...(options.extra ?? [])];
  const locals: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(name.length, 26);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(entry.flags ?? 0, 8);
    central.writeUInt32LE(entry.size ?? 0, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);

    locals.push(local, name);
    directory.push(central, name);
    offset += local.length + name.length;
  }
  const directoryBytes = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directoryBytes.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directoryBytes, end]);
}
