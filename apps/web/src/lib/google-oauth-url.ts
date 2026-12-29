/**
 * Validate the authorization URL returned by Better Auth before navigating.
 * Both sign-in and account-linking flows must stay on Google's HTTPS OAuth
 * endpoint; an arbitrary response URL would become an open redirect.
 */
export function requireGoogleAuthorizationUrl(value: unknown): string {
  if (typeof value !== "string" || value.length > 4096) {
    throw new Error("Google sign-in returned an invalid authorization URL.");
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Google sign-in returned an invalid authorization URL.");
  }

  if (
    url.protocol !== "https:" ||
    url.hostname !== "accounts.google.com" ||
    url.port !== "" ||
    url.username !== "" ||
    url.password !== "" ||
    !url.pathname.startsWith("/o/oauth2/")
  ) {
    throw new Error("Google sign-in returned an untrusted authorization URL.");
  }

  return url.toString();
}
