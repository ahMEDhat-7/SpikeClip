/**
 * B4 — minimal ZIP writer for export packages (FR-017).
 *
 * Deliberately dependency-free: an export package only ever contains files we
 * produced ourselves (rendered MP4s, `metadata.json`, thumbnails), so STORED
 * (no compression) is both sufficient and optimal — MP4 payload is already
 * entropy-coded. Keeping the writer in-repo also means package bytes are
 * deterministic for a given input, which makes packaging testable without a
 * network round-trip or a third-party binary.
 *
 * Format (PKWARE APPNOTE, no ZIP64):
 *   local file header*  →  central directory record*  →  EOCD
 *
 * Deliberate limits, enforced rather than silently wrong:
 *   - ≤ 65535 entries and ≤ 4 GiB total (no ZIP64 support);
 *   - entry names are validated against zip-slip (`..`, absolute paths,
 *     backslashes, NUL) because the archive is later extracted by users;
 *   - a fixed DOS timestamp keeps output reproducible.
 */

const CRC32_TABLE = ((): Uint32Array => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

/** Standard CRC-32 (IEEE), as required by the ZIP local/central headers. */
export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = CRC32_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export interface ZipEntry {
  /** Archive path, `/`-separated, relative, no leading slash. */
  readonly name: string;
  readonly data: Uint8Array;
}

/** 1980-01-01 00:00:00 — the DOS epoch; fixed so archives are reproducible. */
const DOS_DATE = ((1980 - 1980) << 9) | (1 << 5) | 1; // 0x0021
const DOS_TIME = 0;

const MAX_ENTRIES = 0xffff;
const MAX_TOTAL_BYTES = 0xffffffff;
const FLAG_UTF8 = 0x0800;
const METHOD_STORED = 0;

export class ZipError extends Error {}

/**
 * Validate an entry name. Rejects anything that could escape an extraction
 * directory (zip-slip) or that some tools mishandle.
 */
export function assertSafeEntryName(name: string): void {
  if (name.length === 0) throw new ZipError("Zip entry name must not be empty");
  if (name.length > 0xffff) throw new ZipError(`Zip entry name too long: ${name.slice(0, 40)}…`);
  if (name.includes("\0")) throw new ZipError("Zip entry name must not contain NUL");
  if (name.includes("\\")) {
    throw new ZipError(`Zip entry name must use "/" separators: ${name}`);
  }
  if (name.startsWith("/")) throw new ZipError(`Zip entry name must be relative: ${name}`);
  if (/^[a-zA-Z]:/.test(name)) throw new ZipError(`Zip entry name must not be absolute: ${name}`);
  for (const segment of name.split("/")) {
    if (segment === ".." || segment === ".") {
      throw new ZipError(`Zip entry name must not contain "." or "..": ${name}`);
    }
  }
}

class ByteWriter {
  private buf: Uint8Array;
  private len = 0;

  constructor(initialCapacity = 1024) {
    this.buf = new Uint8Array(initialCapacity);
  }

  get length(): number {
    return this.len;
  }

  private ensure(extra: number): void {
    if (this.len + extra <= this.buf.length) return;
    let next = this.buf.length * 2;
    while (next < this.len + extra) next *= 2;
    const grown = new Uint8Array(next);
    grown.set(this.buf.subarray(0, this.len));
    this.buf = grown;
  }

  u8(value: number): void {
    this.ensure(1);
    this.buf[this.len++] = value & 0xff;
  }

  u16(value: number): void {
    this.ensure(2);
    this.buf[this.len++] = value & 0xff;
    this.buf[this.len++] = (value >>> 8) & 0xff;
  }

  u32(value: number): void {
    this.ensure(4);
    this.buf[this.len++] = value & 0xff;
    this.buf[this.len++] = (value >>> 8) & 0xff;
    this.buf[this.len++] = (value >>> 16) & 0xff;
    this.buf[this.len++] = (value >>> 24) & 0xff;
  }

  bytes(data: Uint8Array): void {
    this.ensure(data.length);
    this.buf.set(data, this.len);
    this.len += data.length;
  }

  take(): Uint8Array {
    return this.buf.slice(0, this.len);
  }
}

/**
 * Build a ZIP archive from `entries`.
 *
 * Entries are stored in the given order (callers sort for determinism when
 * they care). Names are encoded as UTF-8 with the language flag set.
 */
export function createZip(entries: readonly ZipEntry[]): Uint8Array {
  if (entries.length > MAX_ENTRIES) {
    throw new ZipError(`Zip supports at most ${MAX_ENTRIES} entries, got ${entries.length}`);
  }

  const encoder = new TextEncoder();
  const writer = new ByteWriter();
  const central: Array<{
    name: Uint8Array;
    crc: number;
    size: number;
    offset: number;
  }> = [];

  let total = 0;
  for (const entry of entries) {
    assertSafeEntryName(entry.name);
    const nameBytes = encoder.encode(entry.name);
    if (nameBytes.length > 0xffff) {
      throw new ZipError(`Zip entry name too long: ${entry.name.slice(0, 40)}…`);
    }
    total += entry.data.length;
    if (total > MAX_TOTAL_BYTES) {
      throw new ZipError("Zip archive exceeds the 4 GiB non-ZIP64 limit");
    }

    const offset = writer.length;
    const crc = crc32(entry.data);

    // Local file header
    writer.u32(0x04034b50);
    writer.u16(20); // version needed to extract
    writer.u16(FLAG_UTF8);
    writer.u16(METHOD_STORED);
    writer.u16(DOS_TIME);
    writer.u16(DOS_DATE);
    writer.u32(crc);
    writer.u32(entry.data.length); // compressed size
    writer.u32(entry.data.length); // uncompressed size
    writer.u16(nameBytes.length);
    writer.u16(0); // extra length
    writer.bytes(nameBytes);
    writer.bytes(entry.data);

    central.push({ name: nameBytes, crc, size: entry.data.length, offset });
  }

  const centralOffset = writer.length;
  for (const record of central) {
    writer.u32(0x02014b50);
    writer.u16(20); // version made by
    writer.u16(20); // version needed
    writer.u16(FLAG_UTF8);
    writer.u16(METHOD_STORED);
    writer.u16(DOS_TIME);
    writer.u16(DOS_DATE);
    writer.u32(record.crc);
    writer.u32(record.size);
    writer.u32(record.size);
    writer.u16(record.name.length);
    writer.u16(0); // extra length
    writer.u16(0); // comment length
    writer.u16(0); // disk number start
    writer.u16(0); // internal attributes
    writer.u32(0); // external attributes
    writer.u32(record.offset);
    writer.bytes(record.name);
  }
  const centralSize = writer.length - centralOffset;

  // End of central directory
  writer.u32(0x06054b50);
  writer.u16(0); // disk number
  writer.u16(0); // disk with central directory
  writer.u16(central.length);
  writer.u16(central.length);
  writer.u32(centralSize);
  writer.u32(centralOffset);
  writer.u16(0); // comment length

  return writer.take();
}

/**
 * Total bytes an archive will occupy, without building it — used to fail fast
 * before a long download loop.
 */
export function zipSizeUpperBound(entries: readonly ZipEntry[]): number {
  // Per entry: 30-byte local header + name + data, plus 46 + name in the
  // central directory, plus the 22-byte EOCD.
  let size = 22;
  const encoder = new TextEncoder();
  for (const entry of entries) {
    const nameLength = encoder.encode(entry.name).length;
    size += 30 + nameLength + entry.data.length + 46 + nameLength;
  }
  return size;
}
