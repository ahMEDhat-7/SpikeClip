import "@testing-library/jest-dom";
import { authApi } from "../infrastructure/api/auth-api.client";

const mockFetch = jest.fn();
global.fetch = mockFetch;

beforeEach(() => {
  mockFetch.mockReset();
});

const profileBody = {
  id: "1",
  email: "test@example.com",
  name: "Test",
  plan: "free",
  analysesUsed: 0,
  analysesLimit: 3,
  scenesLimit: 10,
  clipsUsed: 0,
  clipsLimit: 3,
  createdAt: "2026-01-01T00:00:00Z",
};

describe("authApi", () => {
  describe("signUp", () => {
    it("POSTs to the Better Auth sign-up endpoint then loads /api/me", async () => {
      mockFetch
        .mockResolvedValueOnce({ ok: true, json: async () => ({ token: "t" }) })
        .mockResolvedValueOnce({ ok: true, json: async () => profileBody });

      const result = await authApi.signUp({
        email: "new@example.com",
        password: "password123",
        name: "New",
      });

      expect(mockFetch).toHaveBeenNthCalledWith(
        1,
        expect.stringContaining("/api/auth/sign-up/email"),
        expect.objectContaining({
          method: "POST",
          credentials: "include",
          body: JSON.stringify({
            email: "new@example.com",
            password: "password123",
            name: "New",
          }),
        })
      );
      expect(mockFetch).toHaveBeenNthCalledWith(
        2,
        expect.stringContaining("/api/me"),
        expect.objectContaining({ credentials: "include" })
      );
      expect(result.email).toBe("test@example.com");
    });

    it("surfaces the server message on failure", async () => {
      mockFetch.mockResolvedValue({
        ok: false,
        json: async () => ({ message: "User already exists" }),
      });

      await expect(
        authApi.signUp({ email: "x@example.com", password: "password123" })
      ).rejects.toThrow("User already exists");
    });
  });

  describe("signIn", () => {
    it("POSTs to the Better Auth sign-in endpoint", async () => {
      mockFetch
        .mockResolvedValueOnce({ ok: true, json: async () => ({ token: "t" }) })
        .mockResolvedValueOnce({ ok: true, json: async () => profileBody });

      await authApi.signIn({ email: "a@example.com", password: "password123" });

      expect(mockFetch).toHaveBeenNthCalledWith(
        1,
        expect.stringContaining("/api/auth/sign-in/email"),
        expect.objectContaining({ method: "POST", credentials: "include" })
      );
    });

    it("throws a readable error on bad credentials", async () => {
      mockFetch.mockResolvedValue({
        ok: false,
        json: async () => ({ code: "INVALID_EMAIL_OR_PASSWORD" }),
      });

      await expect(
        authApi.signIn({ email: "a@example.com", password: "nope" })
      ).rejects.toThrow("Incorrect email or password.");
    });
  });

  describe("getGoogleSignInUrl", () => {
    it("POSTs to sign-in/social and returns the provider redirect URL", async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({ url: "https://accounts.google.com/o/oauth2/auth?x=1" }),
      });

      const url = await authApi.getGoogleSignInUrl("/projects");

      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining("/api/auth/sign-in/social"),
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ provider: "google", callbackURL: "/projects" }),
        })
      );
      expect(url).toBe("https://accounts.google.com/o/oauth2/auth?x=1");
    });

    it("rejects a redirect URL that is not Google's HTTPS OAuth endpoint", async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({ url: "https://attacker.example/collect" }),
      });

      await expect(authApi.getGoogleSignInUrl("/projects")).rejects.toThrow(
        /untrusted authorization URL/,
      );
    });

    it("sanitizes an off-origin callback before sending it to Better Auth", async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({ url: "https://accounts.google.com/o/oauth2/v2/auth?x=1" }),
      });

      await authApi.getGoogleSignInUrl("//attacker.example");

      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining("/api/auth/sign-in/social"),
        expect.objectContaining({
          body: JSON.stringify({ provider: "google", callbackURL: "/" }),
        }),
      );
    });

    it("rejects when the provider omits the redirect URL", async () => {
      mockFetch.mockResolvedValue({ ok: true, json: async () => ({}) });

      await expect(authApi.getGoogleSignInUrl("/projects")).rejects.toThrow(
        /invalid authorization URL/,
      );
    });
  });

  describe("logout", () => {
    it("POSTs to the Better Auth sign-out endpoint", async () => {
      mockFetch.mockResolvedValue({ ok: true });

      await authApi.logout();

      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining("/api/auth/sign-out"),
        expect.objectContaining({ method: "POST", credentials: "include" })
      );
    });

    it("surfaces sign-out failures so callers can distinguish an unsuccessful request", async () => {
      mockFetch.mockResolvedValue({
        ok: false,
        status: 503,
        json: async () => ({ message: "Authentication service unavailable" }),
      });

      await expect(authApi.logout()).rejects.toThrow("Authentication service unavailable");
    });
  });

  describe("getProfile", () => {
    it("passes an AbortSignal to profile reads", async () => {
      const controller = new AbortController();
      mockFetch.mockResolvedValue({ ok: true, json: async () => profileBody });

      await authApi.getProfile(controller.signal);

      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining("/api/me"),
        expect.objectContaining({ credentials: "include", signal: controller.signal })
      );
    });

    it("rejects malformed profile data instead of trusting an unchecked API payload", async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({ ...profileBody, plan: "enterprise", analysesUsed: "0" }),
      });

      await expect(authApi.getProfile()).rejects.toThrow("invalid account profile");
    });

    it("rejects invalid usage limits from the profile endpoint", async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({ ...profileBody, clipsLimit: -2 }),
      });

      await expect(authApi.getProfile()).rejects.toThrow("invalid account profile");
    });

    it("returns user data on success", async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => profileBody,
      });

      const result = await authApi.getProfile();
      expect(result?.email).toBe("test@example.com");
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining("/api/me"),
        expect.objectContaining({ credentials: "include" })
      );
    });

    it("returns null only when the session is unauthorized", async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 401 });

      const result = await authApi.getProfile();
      expect(result).toBeNull();
    });

    it("surfaces profile service failures instead of treating them as sign-out", async () => {
      mockFetch.mockResolvedValue({
        ok: false,
        status: 503,
        json: async () => ({ message: "Profile service unavailable" }),
      });

      await expect(authApi.getProfile()).rejects.toThrow("Profile service unavailable");
    });
  });

  describe("updateProfile", () => {
    it("sends PATCH request with data", async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: async () => ({ ...profileBody, name: "Updated" }),
      });

      const result = await authApi.updateProfile({ name: "Updated" });

      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining("/api/me"),
        expect.objectContaining({
          method: "PATCH",
          body: JSON.stringify({ name: "Updated" }),
        })
      );
      expect(result.name).toBe("Updated");
    });
  });
});
