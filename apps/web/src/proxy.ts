import createMiddleware from "next-intl/middleware";
import { NextRequest, NextResponse } from "next/server";
import { routing } from "@/i18n/routing";
import { SESSION_COOKIE_NAME } from "@/lib/session-cookie";
import {
  buildLoginRedirectPath,
  isProtectedPath,
  splitLocalePath,
} from "@/lib/locale-path";

/**
 * Next.js 16 proxy (formerly middleware):
 *
 * 1. Locale negotiation runs first via next-intl: unprefixed English paths are
 *    rewritten internally, `/en/...` redirects to `/...`, and `/ar/...` keeps
 *    its prefix. Locale negotiation redirects (e.g. cookie-driven `/ar`) are
 *    returned as-is so the localized request is evaluated on the next hop.
 * 2. Auth gate runs against the locale-stripped path. Anonymous visitors to
 *    `/profile`, `/projects` or `/organizations` are redirected to the
 *    localized login page with a sanitized same-origin `callbackUrl` that
 *    keeps the locale prefix and query string.
 */
const intlMiddleware = createMiddleware(routing);

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  // 1. Locale first.
  const response = intlMiddleware(request);
  if (response.headers.has("location")) return response;

  // 2. Auth gate on the localized path.
  const { locale, path } = splitLocalePath(pathname);
  if (isProtectedPath(path)) {
    const sessionToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
    if (!sessionToken) {
      const loginUrl = new URL(
        buildLoginRedirectPath({ pathname, search, locale }),
        request.url,
      );
      return NextResponse.redirect(loginUrl);
    }
  }

  return response;
}

export const config = {
  // Everything except API routes, Next internals and static files.
  matcher: ["/((?!api|_next|_vercel|.*\\..*).*)"],
};
