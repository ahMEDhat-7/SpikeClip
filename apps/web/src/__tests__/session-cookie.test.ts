import {
  readSessionCookie,
  SESSION_COOKIE_NAME,
  SECURE_SESSION_COOKIE_NAME,
} from "@/lib/session-cookie";

describe("readSessionCookie", () => {
  const jar = (entries: Record<string, string>) => ({
    get: (name: string) => (name in entries ? { value: entries[name] } : undefined),
  });

  it("accepts the __Secure- prefixed cookie issued over HTTPS", () => {
    expect(readSessionCookie(jar({ [SECURE_SESSION_COOKIE_NAME]: "secure-token" }))).toBe(
      "secure-token",
    );
  });

  it("accepts the unprefixed cookie issued over HTTP localhost", () => {
    expect(readSessionCookie(jar({ [SESSION_COOKIE_NAME]: "dev-token" }))).toBe("dev-token");
  });

  it("prefers the secure form when both are present", () => {
    expect(
      readSessionCookie(
        jar({ [SESSION_COOKIE_NAME]: "old", [SECURE_SESSION_COOKIE_NAME]: "new" }),
      ),
    ).toBe("new");
  });

  it("returns undefined when no session cookie is present", () => {
    expect(readSessionCookie(jar({ NEXT_LOCALE: "ar" }))).toBeUndefined();
  });
});
