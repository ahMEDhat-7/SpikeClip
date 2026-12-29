import { requireGoogleAuthorizationUrl } from "@/lib/google-oauth-url";

describe("requireGoogleAuthorizationUrl", () => {
  it("accepts Google's HTTPS OAuth authorization endpoint", () => {
    expect(
      requireGoogleAuthorizationUrl("https://accounts.google.com/o/oauth2/v2/auth?client_id=test"),
    ).toBe("https://accounts.google.com/o/oauth2/v2/auth?client_id=test");
  });

  it.each([
    "http://accounts.google.com/o/oauth2/auth",
    "https://google.com/o/oauth2/auth",
    "https://accounts.google.com.evil.example/o/oauth2/auth",
    "https://attacker.example/collect",
    "https://user:password@accounts.google.com/o/oauth2/auth",
    "https://accounts.google.com/redirect",
    "not-a-url",
    null,
    42,
  ])("rejects an untrusted authorization target: %s", (value) => {
    expect(() => requireGoogleAuthorizationUrl(value)).toThrow();
  });
});
