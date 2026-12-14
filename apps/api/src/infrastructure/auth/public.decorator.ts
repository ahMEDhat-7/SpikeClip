import { SetMetadata } from "@nestjs/common";

/**
 * Marks a route/controller as reachable without a session (SECURITY-AUTH.md §1).
 *
 * This is the ONLY opt-out from the global {@link BetterAuthGuard}. It used to
 * live in `jwt-auth.guard.ts` next to the passport JWT guard; it now sits in its
 * own module because the passport guard is gone and every guarded route must
 * import the decorator from a stable path.
 */
export const IS_PUBLIC_KEY = "isPublic";
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
