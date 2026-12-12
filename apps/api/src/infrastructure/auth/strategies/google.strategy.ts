import { Injectable, Logger } from "@nestjs/common";
import { PassportStrategy } from "@nestjs/passport";
import { Strategy, VerifyCallback } from "passport-google-oauth20";
import { AuthService } from "../auth.service";

@Injectable()
export class GoogleStrategy extends PassportStrategy(Strategy, "google") {
  private readonly logger = new Logger(GoogleStrategy.name);

  constructor(private readonly authService: AuthService) {
    const youtubeScopes = [
      "email",
      "profile",
      "https://www.googleapis.com/auth/youtube.readonly",
      "https://www.googleapis.com/auth/yt-analytics.readonly",
    ];

    // The redirect URI sent to Google must be the *public* callback URL that
    // is registered in the Google Cloud OAuth client. In containerised
    // deployments BACKEND_URL is often an internal service URL (or the
    // bare `http://localhost` default), neither of which matches the
    // registered URI. GOOGLE_CALLBACK_URL exists so the public origin can be
    // configured independently; BACKEND_URL remains the fallback for local
    // development.
    const callbackURL =
      process.env.GOOGLE_CALLBACK_URL ||
      `${process.env.BACKEND_URL || "http://localhost:3001"}/api/auth/google/callback`;

    super({
      clientID: process.env.GOOGLE_CLIENT_ID!,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
      callbackURL,
      scope: youtubeScopes,
      state: false,
    } as any);
  }

  async validate(
    accessToken: string,
    refreshToken: string,
    profile: { id: string; emails?: { value: string }[]; displayName?: string },
    done: VerifyCallback
  ): Promise<void> {
    const { id, emails, displayName } = profile;
    const email = emails?.[0]?.value;

    if (!email) {
      done(new Error("No email from Google"), undefined);
      return;
    }

    try {
      const user = await this.authService.findOrCreateOAuthUser({
        provider: "google",
        providerId: id,
        email,
        name: displayName || email.split("@")[0],
        youtubeTokens: {
          accessToken,
          refreshToken: refreshToken || undefined,
          expiresAt: new Date(Date.now() + 3600 * 1000),
        },
      });
      done(null, user);
    } catch (err) {
      done(err as Error, undefined);
    }
  }
}
