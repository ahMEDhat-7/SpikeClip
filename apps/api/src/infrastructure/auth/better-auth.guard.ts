import {
  Injectable,
  CanActivate,
  ExecutionContext,
  UnauthorizedException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { fromNodeHeaders } from "better-auth/node";
import { auth } from "./better-auth.config";
import { IS_PUBLIC_KEY } from "./public.decorator";

/**
 * Better Auth session guard — the single global APP_GUARD (FR-001,
 * SECURITY-AUTH.md §1).
 *
 * It resolves the session from the `better-auth.session_token` cookie via
 * `auth.api.getSession`, then attaches `req.user = { userId, email }` — the
 * exact shape the legacy passport `JwtStrategy.validate()` produced — so none
 * of the ~71 guarded routes change.
 *
 * Authentication (who is the user) is resolved here; authorization (roles,
 * ownership, tenant scope) stays in RolesGuard and the services. Never treat
 * authentication as authorization.
 */
@Injectable()
export class BetterAuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<{
      headers: Parameters<typeof fromNodeHeaders>[0];
      user?: { userId: string; email: string };
    }>();

    let session: Awaited<ReturnType<typeof auth.api.getSession>>;
    try {
      session = await auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
    } catch {
      // Malformed/expired cookie or a storage failure must not leak details.
      throw new UnauthorizedException();
    }

    if (!session?.user) {
      throw new UnauthorizedException();
    }

    request.user = {
      userId: session.user.id,
      email: session.user.email,
    };
    return true;
  }
}
