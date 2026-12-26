import {
  buildLoginRedirectPath,
  isProtectedPath,
  localizedFallbackPath,
  localizedLoginPath,
  splitLocalePath,
} from "@/lib/locale-path";

describe("locale-aware protected paths", () => {
  it("splits the /ar prefix and leaves other paths in English", () => {
    expect(splitLocalePath("/")).toEqual({ locale: "en", path: "/" });
    expect(splitLocalePath("/projects/42")).toEqual({ locale: "en", path: "/projects/42" });
    expect(splitLocalePath("/ar")).toEqual({ locale: "ar", path: "/" });
    expect(splitLocalePath("/ar/projects/42")).toEqual({ locale: "ar", path: "/projects/42" });
    // Similar-looking prefixes must not be treated as the Arabic locale.
    expect(splitLocalePath("/arabic")).toEqual({ locale: "en", path: "/arabic" });
    expect(splitLocalePath("/arctic/projects")).toEqual({ locale: "en", path: "/arctic/projects" });
  });

  it("matches protected routes exactly or by path segment", () => {
    expect(isProtectedPath("/profile")).toBe(true);
    expect(isProtectedPath("/projects")).toBe(true);
    expect(isProtectedPath("/projects/42/editor")).toBe(true);
    expect(isProtectedPath("/organizations/abc")).toBe(true);
    expect(isProtectedPath("/")).toBe(false);
    expect(isProtectedPath("/login")).toBe(false);
    expect(isProtectedPath("/project")).toBe(false);
    expect(isProtectedPath("/projects-public")).toBe(false);
  });

  it("builds localized login redirects with the sanitized original path", () => {
    const en = new URL(buildLoginRedirectPath({ pathname: "/projects", search: "", locale: "en" }), "https://spikeclip.app");
    expect(en.pathname).toBe("/login");
    expect(en.searchParams.get("callbackUrl")).toBe("/projects");

    const ar = new URL(
      buildLoginRedirectPath({ pathname: "/ar/projects/42", search: "?tab=clips", locale: "ar" }),
      "https://spikeclip.app",
    );
    expect(ar.pathname).toBe("/ar/login");
    expect(ar.searchParams.get("callbackUrl")).toBe("/ar/projects/42?tab=clips");
  });

  it("falls back to the localized projects route for unsafe callback paths", () => {
    const hostile = new URL(
      buildLoginRedirectPath({ pathname: "//evil.example", search: "", locale: "ar" }),
      "https://spikeclip.app",
    );
    expect(hostile.pathname).toBe("/ar/login");
    expect(hostile.searchParams.get("callbackUrl")).toBe(localizedFallbackPath("ar"));

    const withBreaks = new URL(
      buildLoginRedirectPath({ pathname: "/projects\r\nX-Injected: 1", search: "", locale: "en" }),
      "https://spikeclip.app",
    );
    expect(withBreaks.searchParams.get("callbackUrl")).toBe(localizedFallbackPath("en"));
  });

  it("exposes localized login helper paths", () => {
    expect(localizedLoginPath("en")).toBe("/login");
    expect(localizedLoginPath("ar")).toBe("/ar/login");
  });
});
