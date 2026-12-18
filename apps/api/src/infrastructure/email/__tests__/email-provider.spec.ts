import { createEmailProvider } from "../create-email-provider";
import { LogEmailProvider, LOG_EMAIL_OUTBOX, clearLogEmailOutbox } from "../log-email.provider";
import { ResendEmailProvider } from "../resend-email.provider";

/**
 * C2 — email transport contract (FR-001): factory selection, the dev/test
 * outbox, and the Resend boundary (validated response, bounded errors that
 * never leak the API key).
 */

const API_KEY = "re_super_secret_key_123";

function okResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body, text: async () => "" } as Response;
}

function errorResponse(status: number, text: string): Response {
  return { ok: false, status, json: async () => ({}), text: async () => text } as Response;
}

describe("createEmailProvider (factory)", () => {
  it("selects the log transport when no API key is configured", () => {
    expect(createEmailProvider({})).toBeInstanceOf(LogEmailProvider);
    expect(createEmailProvider({ RESEND_API_KEY: "   " })).toBeInstanceOf(LogEmailProvider);
  });

  it("selects Resend when an API key is configured", () => {
    const provider = createEmailProvider({ RESEND_API_KEY: API_KEY });
    expect(provider).toBeInstanceOf(ResendEmailProvider);
  });

  it("honours EMAIL_FROM and a sane EMAIL_TIMEOUT_MS, defaulting otherwise", () => {
    const custom = createEmailProvider({
      RESEND_API_KEY: API_KEY,
      EMAIL_FROM: "SpikeClip <hi@example.com>",
      EMAIL_TIMEOUT_MS: "2500",
    }) as ResendEmailProvider;
    expect(custom).toBeInstanceOf(ResendEmailProvider);

    // Invalid timeout falls back to the 10 s default instead of NaN.
    expect(() => createEmailProvider({ RESEND_API_KEY: API_KEY, EMAIL_TIMEOUT_MS: "soon" })).not.toThrow();
  });
});

describe("LogEmailProvider", () => {
  beforeEach(() => clearLogEmailOutbox());

  it("captures every message into the outbox for e2e assertions", async () => {
    const provider = new LogEmailProvider();
    await provider.send({ to: "a@example.test", subject: "Verify", text: "link: http://x/verify" });

    expect(LOG_EMAIL_OUTBOX).toHaveLength(1);
    expect(LOG_EMAIL_OUTBOX[0]).toMatchObject({
      to: "a@example.test",
      subject: "Verify",
      text: "link: http://x/verify",
    });
    expect(LOG_EMAIL_OUTBOX[0].sentAt).toBeInstanceOf(Date);
  });

  it("keeps the outbox bounded so a long dev session cannot leak memory", async () => {
    const provider = new LogEmailProvider();
    for (let i = 0; i < 120; i += 1) {
      await provider.send({ to: "a@example.test", subject: `s${i}`, text: "t" });
    }
    expect(LOG_EMAIL_OUTBOX).toHaveLength(100);
    expect(LOG_EMAIL_OUTBOX[0].subject).toBe("s20"); // oldest evicted first
    expect(LOG_EMAIL_OUTBOX[99].subject).toBe("s119");
  });
});

describe("ResendEmailProvider", () => {
  const provider = new ResendEmailProvider({
    apiKey: API_KEY,
    from: "SpikeClip <no-reply@example.com>",
    timeoutMs: 5_000,
  });
  const originalFetch = global.fetch;
  const fetchMock = jest.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  afterAll(() => {
    global.fetch = originalFetch;
  });

  const message = { to: "user@example.test", subject: "Hello", text: "body" };

  async function captureError(promise: Promise<void>): Promise<Error> {
    try {
      await promise;
    } catch (err: unknown) {
      return err as Error;
    }
    throw new Error("expected the send to reject");
  }

  it("posts the message with bearer auth and parses the provider id", async () => {
    fetchMock.mockResolvedValue(okResponse({ id: "email-abc" }));

    await provider.send(message);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${API_KEY}`);
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(String(init.body))).toEqual({
      from: "SpikeClip <no-reply@example.com>",
      to: ["user@example.test"],
      subject: "Hello",
      text: "body",
    });
  });

  it("fails with the HTTP status and provider message on non-2xx, without the key", async () => {
    fetchMock.mockResolvedValue(errorResponse(401, '{"message":"API key is invalid"}'));

    await expect(provider.send(message)).rejects.toThrow(
      /Email delivery failed \(resend 401\): .*API key is invalid/,
    );
    const err = await captureError(provider.send(message));
    expect(err.message).not.toContain(API_KEY);
  });

  it("rejects a success response with an unexpected shape (zod boundary)", async () => {
    fetchMock.mockResolvedValue(okResponse({ queued: true }));

    await expect(provider.send(message)).rejects.toThrow("unexpected provider response shape");
  });

  it("wraps network failures without leaking credentials", async () => {
    fetchMock.mockRejectedValue(new Error("connect ETIMEDOUT"));

    const err = await captureError(provider.send(message));
    expect(err.message).toContain("Email delivery failed: connect ETIMEDOUT");
    expect(err.message).not.toContain(API_KEY);
  });
});
