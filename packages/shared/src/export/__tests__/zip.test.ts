import { crc32, createZip, assertSafeEntryName, zipSizeUpperBound, ZipError } from "../zip";

const enc = new TextEncoder();
const dec = new TextDecoder();

/** Minimal ZIP reader — parses EOCD → central directory → local headers. */
function readZip(bytes: Uint8Array): {
  entries: Array<{ name: string; data: Uint8Array; crc: number; offset: number }>;
  comment: string;
} {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // EOCD is at the end, possibly preceded by a comment of length 0 here.
  const eocdOffset = bytes.length - 22;
  expect(view.getUint32(eocdOffset, true)).toBe(0x06054b50);
  const count = view.getUint16(eocdOffset + 10, true);
  const centralSize = view.getUint32(eocdOffset + 12, true);
  const centralOffset = view.getUint32(eocdOffset + 16, true);
  const commentLength = view.getUint16(eocdOffset + 20, true);
  const comment = dec.decode(bytes.subarray(eocdOffset + 22, eocdOffset + 22 + commentLength));

  const entries: Array<{ name: string; data: Uint8Array; crc: number; offset: number }> = [];
  let cursor = centralOffset;
  for (let i = 0; i < count; i++) {
    expect(view.getUint32(cursor, true)).toBe(0x02014b50);
    const flags = view.getUint16(cursor + 8, true);
    const method = view.getUint16(cursor + 10, true);
    const crc = view.getUint32(cursor + 16, true);
    const size = view.getUint32(cursor + 20, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const name = dec.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength));
    entries.push({ name, data: new Uint8Array(0), crc, offset: localOffset });

    // Cross-check against the local header the reader would actually use.
    expect(view.getUint32(localOffset, true)).toBe(0x04034b50);
    expect(view.getUint16(localOffset + 8, true)).toBe(method);
    expect(view.getUint32(localOffset + 14, true)).toBe(crc);
    expect(view.getUint32(localOffset + 18, true)).toBe(size);
    expect(flags & 0x0800).toBe(0x0800); // UTF-8 names
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    entries[entries.length - 1].data = bytes.subarray(dataStart, dataStart + size);

    cursor += 46 + nameLength + extraLength + commentLen;
  }
  expect(cursor).toBe(centralOffset + centralSize);
  return { entries, comment };
}

describe("crc32", () => {
  it("matches the standard CRC-32 check value", () => {
    expect(crc32(new Uint8Array(0))).toBe(0);
    expect(crc32(enc.encode("123456789"))).toBe(0xcbf43926);
    expect(crc32(enc.encode("The quick brown fox jumps over the lazy dog"))).toBe(0x414fa339);
  });
});

describe("createZip", () => {
  it("produces an archive a reader can round-trip", () => {
    const zip = createZip([
      { name: "metadata.json", data: enc.encode('{"formatVersion":1}\n') },
      { name: "clips/clip-01.mp4", data: enc.encode("fake-mp4-bytes") },
    ]);

    const { entries } = readZip(zip);
    expect(entries.map((e) => e.name)).toEqual(["metadata.json", "clips/clip-01.mp4"]);
    expect(dec.decode(entries[0].data)).toBe('{"formatVersion":1}\n');
    expect(dec.decode(entries[1].data)).toBe("fake-mp4-bytes");
    expect(entries[1].crc).toBe(crc32(enc.encode("fake-mp4-bytes")));
  });

  it("handles empty entries and binary payloads", () => {
    const zip = createZip([
      { name: "empty.txt", data: new Uint8Array(0) },
      { name: "binary.bin", data: new Uint8Array([0, 255, 128, 7]) },
    ]);
    const { entries } = readZip(zip);
    expect(entries[0].data.length).toBe(0);
    expect([...entries[1].data]).toEqual([0, 255, 128, 7]);
  });

  it("encodes non-ASCII entry names as UTF-8", () => {
    const zip = createZip([{ name: "ملخص/مقطع-01.mp4", data: enc.encode("x") }]);
    const { entries } = readZip(zip);
    expect(entries[0].name).toBe("ملخص/مقطع-01.mp4");
  });

  it("is deterministic for identical input", () => {
    const entries = [
      { name: "a.txt", data: enc.encode("one") },
      { name: "b/c.txt", data: enc.encode("two") },
    ];
    expect([...createZip(entries)]).toEqual([...createZip(entries)]);
  });

  it("reports an upper bound that the real archive never exceeds", () => {
    const entries = [
      { name: "metadata.json", data: enc.encode("{}") },
      { name: "clips/clip-01.mp4", data: new Uint8Array(1000) },
    ];
    expect(createZip(entries).length).toBeLessThanOrEqual(zipSizeUpperBound(entries));
  });

  it("rejects zip-slip and malformed entry names", () => {
    expect(() => createZip([{ name: "../escape.txt", data: enc.encode("x") }])).toThrow(ZipError);
    expect(() => createZip([{ name: "/absolute.txt", data: enc.encode("x") }])).toThrow(ZipError);
    expect(() => createZip([{ name: "a/../b.txt", data: enc.encode("x") }])).toThrow(ZipError);
    expect(() => createZip([{ name: "a\\b.txt", data: enc.encode("x") }])).toThrow(ZipError);
    expect(() => createZip([{ name: "", data: enc.encode("x") }])).toThrow(ZipError);
    expect(() => createZip([{ name: "C:/win.txt", data: enc.encode("x") }])).toThrow(ZipError);
  });

  it("accepts harmless relative names", () => {
    expect(() => assertSafeEntryName("clips/clip-01.mp4")).not.toThrow();
    expect(() => assertSafeEntryName(".hidden")).not.toThrow();
    expect(() => assertSafeEntryName("metadata.json")).not.toThrow();
  });
});
