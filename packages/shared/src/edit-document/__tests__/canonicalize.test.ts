import { canonicalizeDocument } from "../canonicalize";

function bytes(s: string): Uint8Array {
  return canonicalizeDocument(JSON.parse(s));
}
function txt(b: Uint8Array): string {
  return Buffer.from(b).toString("utf8");
}

describe("RFC 8785 JCS canonicalizer", () => {
  it("sorts object keys in UTF-16 code unit order with no whitespace", () => {
    expect(txt(bytes('{"b":1,"a":{"d":2,"c":3}}'))).toBe('{"a":{"c":3,"d":2},"b":1}');
  });

  it("keeps arrays in order (JCS never reorders arrays)", () => {
    expect(txt(bytes('[3,1,2]'))).toBe("[3,1,2]");
  });

  it("escapes quotes, backslash and control characters", () => {
    expect(txt(bytes('{"a":"q\\" s\\\\ l\\n t"}'))).toBe('{"a":"q\\" s\\\\ l\\n t"}');
    // Tab becomes \t; a raw U+0001 becomes \u0001
    const raw = canonicalizeDocument({ a: "x\ty\u0001z" });
    expect(Buffer.from(raw).toString("utf8")).toBe('{"a":"x\\ty\\u0001z"}');
  });

  it("keeps non-ASCII characters (e.g. Arabic) literal in UTF-8", () => {
    const raw = canonicalizeDocument({ a: "مرحبا" });
    expect(Buffer.from(raw).toString("utf8")).toBe('{"a":"مرحبا"}');
  });

  it("serializes ECMAScript numbers (integers, finite decimals, no -0)", () => {
    expect(txt(bytes('{"a":29.97,"b":48000}'))).toBe('{"a":29.97,"b":48000}');
    expect(txt(bytes('{"a":1e21}'))).toBe('{"a":1e+21}');
    expect(txt(bytes('{"a":0}'))).toBe('{"a":0}');
  });

  it("handles null, booleans, empty containers and nesting depth", () => {
    expect(txt(bytes('{"a":null,"b":true,"c":false,"d":[],"e":{}}'))).toBe(
      '{"a":null,"b":true,"c":false,"d":[],"e":{}}',
    );
    const deep = { a: { b: { c: { d: [1, { e: "f" }] } } } };
    expect(txt(canonicalizeDocument(deep))).toBe('{"a":{"b":{"c":{"d":[1,{"e":"f"}]}}}}');
  });

  it("throws on undefined and unsupported value types (no silent output)", () => {
    expect(() => canonicalizeDocument({ a: undefined })).toThrow(TypeError);
    expect(() => canonicalizeDocument({ a: () => 0 })).toThrow(TypeError);
  });

  it("is deterministic across key insertion orders", () => {
    const a = canonicalizeDocument({ x: 1, m: 2, B: 3, "1": 4 });
    const b = canonicalizeDocument({ "1": 4, B: 3, m: 2, x: 1 });
    expect([...a]).toEqual([...b]);
  });
});
