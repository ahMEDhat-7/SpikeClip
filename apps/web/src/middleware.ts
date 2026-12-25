import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE_NAME } from "@/lib/session-cookie";
import { sanitizeCallbackUrl } from "@/lib/callback-url";

/**
 * S-C (C2): gate the routes that actually exist. `/projects` and
 * `/organizations` were missing, so an anonymous visitor got a page that only
 * failed later with API 401s instead of a login redirect carrying
 * `callbackUrl`. The project studio lives under `/projects/[id]/studio` and is
 * covered by `/projects`. `/invite/[token]` stays public — the API enforces auth when
 * the invitation is accepted.
 */
const protectedRoutes = ["/profile", "/projects", "/organizations"];

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  const isProtected = protectedRoutes.some((route) => pathname.startsWith(route));

  if (isProtected) {
    const sessionToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;

    if (!sessionToken) {
      const loginUrl = new URL("/login", request.url);
      // Same-origin path only (open-redirect fix, C1).
      const redirect = sanitizeCallbackUrl(pathname, "/projects");
      loginUrl.searchParams.set("callbackUrl", redirect);
      return NextResponse.redirect(loginUrl);
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/profile/:path*",
    "/projects/:path*",
    "/organizations/:path*",
  ],
};
