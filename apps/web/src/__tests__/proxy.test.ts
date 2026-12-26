/** @jest-environment node */
import { NextRequest } from "next/server";

jest.mock("next-intl/middleware", () => {
  const { NextResponse } = require("next/server") as typeof import("next/server");
  return {
    __esModule: true,
    default: () => (request: NextRequest) => {
      if (request.nextUrl.pathname === "/locale-redirect") {
        return NextResponse.redirect(new URL("/ar", request.url));
      }
      return NextResponse.next();
    },
  };
});

import { config, proxy } from "@/proxy";
import { SESSION_COOKIE_NAME } from "@/lib/session-cookie";

function request(path: string, cookie?: string): NextRequest {
  const req = new NextRequest(new URL(path, "https://spikeclip.app"));
  if (cookie) req.cookies.set(SESSION_COOKIE_NAME, cookie);
  return req;
}

describe("proxy (locale first, then auth gate)", () => {
  it("passes through the locale middleware result for public routes", async () => {
    const response = await proxy(request("/features"));
    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
  });

  it("returns locale negotiation redirects untouched", async () => {
    const response = await proxy(request("/locale-redirect"));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("https://spikeclip.app/ar");
  });

  it("redirects unauthenticated visitors to the English login", async () => {
    const response = await proxy(request("/projects"));
    expect(response.status).toBe(307);
    const location = new URL(response.headers.get("location") ?? "");
    expect(location.pathname).toBe("/login");
    expect(location.searchParams.get("callbackUrl")).toBe("/projects");
  });

  it("preserves the Arabic locale and query string in the login redirect", async () => {
    const response = await proxy(request("/ar/projects/42?tab=clips"));
    expect(response.status).toBe(307);
    const location = new URL(response.headers.get("location") ?? "");
    expect(location.pathname).toBe("/ar/login");
    expect(location.searchParams.get("callbackUrl")).toBe("/ar/projects/42?tab=clips");
  });

  it("guards /profile and /organizations as well as /projects", async () => {
    for (const path of ["/profile", "/organizations"]) {
      const response = await proxy(request(path));
      expect(response.status).toBe(307);
      expect(response.headers.get("location")).toContain(`/login?callbackUrl=${encodeURIComponent(path)}`);
    }
  });

  it("allows authenticated visitors through protected routes", async () => {
    const response = await proxy(request("/ar/projects", "session-token"));
    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
  });

  it("excludes /api, Next internals and static files from the matcher", () => {
    expect(config.matcher).toEqual(["/((?!api|_next|_vercel|.*\\..*).*)"]);
  });
});
