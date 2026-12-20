import { sanitizeCallbackUrl, loginRedirectForCurrentLocation } from "@/lib/callback-url";

/**
 * S-C (C1) — `callbackUrl` open-redirect regression tests. The old check
 * (`startsWith("/") && !includes("://")`) accepted `//evil.com` and
 * `/\evil.com`, both of which the browser resolves off-origin.
 */
describe("sanitizeCallbackUrl", () => {
  it("accepts same-origin paths with query strings", () => {
    expect(sanitizeCallbackUrl("/projects/abc?tab=clips", "/")).toBe("/projects/abc?tab=clips");
    expect(sanitizeCallbackUrl("/profile", "/projects")).toBe("/profile");
    expect(sanitizeCallbackUrl("/", "/projects")).toBe("/");
  });

  it("rejects protocol-relative URLs (the open redirect)", () => {
    expect(sanitizeCallbackUrl("//evil.com", "/projects")).toBe("/projects");
    expect(sanitizeCallbackUrl("//evil.com/path", "/projects")).toBe("/projects");
  });

  it("rejects backslash variants that browsers normalize to off-origin", () => {
    expect(sanitizeCallbackUrl("/\\evil.com", "/projects")).toBe("/projects");
    expect(sanitizeCallbackUrl("/foo\\bar", "/projects")).toBe("/projects");
  });

  it("rejects scheme smuggling and control characters", () => {
    expect(sanitizeCallbackUrl("javascript:alert(1)", "/projects")).toBe("/projects");
    expect(sanitizeCallbackUrl("/foo:bar", "/projects")).toBe("/projects");
    expect(sanitizeCallbackUrl("/projects\r\nSet-Cookie: x=1", "/projects")).toBe("/projects");
    expect(sanitizeCallbackUrl("/projects\u0000", "/projects")).toBe("/projects");
  });

  it("rejects empty, non-string and overlong values", () => {
    expect(sanitizeCallbackUrl("", "/projects")).toBe("/projects");
    expect(sanitizeCallbackUrl(null, "/projects")).toBe("/projects");
    expect(sanitizeCallbackUrl(undefined, "/projects")).toBe("/projects");
    expect(sanitizeCallbackUrl(`/p${"a".repeat(2000)}`, "/projects")).toBe("/projects");
  });
});

describe("loginRedirectForCurrentLocation", () => {
  it("carries path and query as the callback", () => {
    expect(loginRedirectForCurrentLocation("/projects/abc", "?tab=clips")).toBe(
      `/login?callbackUrl=${encodeURIComponent("/projects/abc?tab=clips")}`,
    );
  });

  it("never redirects the login page onto itself", () => {
    expect(loginRedirectForCurrentLocation("/login", "?callbackUrl=/projects")).toBeNull();
    expect(loginRedirectForCurrentLocation("/login/error", "")).toBeNull();
  });
});
