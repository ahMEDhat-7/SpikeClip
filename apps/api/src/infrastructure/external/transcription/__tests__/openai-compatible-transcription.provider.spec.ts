import { tmpdir } from "node:os";
import { join } from "node:path";
import { unlink, writeFile } from "node:fs/promises";
import {
  OpenAiCompatibleTranscriptionProvider,
  normalizeAsrPayload,
} from "../openai-compatible-transcription.provider";
import {
  TranscriptionError,
  TranscriptionUnavailableError,
} from "../transcription-provider.interface";

describe("normalizeAsrPayload", () => {
  it("normalizes a whisper verbose_json payload", () => {
    const result = normalizeAsrPayload({
      language: "ar",
      duration: 12.5,
      text: "ignored top-level text",
      segments: [
        { id: 0, seek: 0, start: 0, end: 2.4, text: "  مرحبا بالعالم  ", tokens: [] },
        { id: 1, seek: 0, start: 2.4, end: 5, text: "أهلا وسهلا", language: "ar" },
      ],
    });
    expect(result.language).toBe("ar");
    expect(result.segments).toHaveLength(2);
    expect(result.segments[0]?.text).toBe("مرحبا بالعالم");
    expect(result.segments[0]?.direction).toBe("rtl");
    expect(result.segments[1]?.direction).toBe("rtl");
  });

  it("fills direction from the top-level language for segments without one", () => {
    const result = normalizeAsrPayload({
      language: "en",
      segments: [{ start: 0, end: 1, text: "hello" }],
    });
    expect(result.segments[0]?.direction).toBe("ltr");
    expect(result.segments[0]?.language).toBe("en");
  });

  it("keeps per-segment language for code-switching", () => {
    const result = normalizeAsrPayload({
      language: "ar",
      segments: [
        { start: 0, end: 1, text: "أهلا" },
        { start: 1, end: 2, text: "and then", language: "en" },
      ],
    });
    expect(result.segments[1]?.language).toBe("en");
    expect(result.segments[1]?.direction).toBe("ltr");
  });

  it("coerces string numbers and normalizes whisper word field names", () => {
    const result = normalizeAsrPayload({
      segments: [{ start: "0", end: "1.5", text: "hi", words: [{ word: " hi ", start: 0, end: 1.5 }] }],
    });
    expect(result.segments[0]?.start).toBe(0);
    expect(result.segments[0]?.end).toBe(1.5);
    expect(result.segments[0]?.words).toEqual([{ start: 0, end: 1.5, text: "hi" }]);
  });

  it("drops individually-broken segments but keeps valid ones", () => {
    const result = normalizeAsrPayload({
      segments: [
        { start: 0, end: 0, text: "zero length" },
        { start: 1, end: 0.5, text: "backwards" },
        { start: 2, end: 3, text: "" },
        { start: 3, end: 4, text: "keep me" },
        null,
        "not an object",
      ],
    });
    expect(result.segments).toHaveLength(1);
    expect(result.segments[0]?.text).toBe("keep me");
  });

  it("throws a permanent TranscriptionError for non-object payloads", () => {
    expect(() => normalizeAsrPayload(null)).toThrow(TranscriptionError);
    expect(() => normalizeAsrPayload("text")).toThrow(TranscriptionError);
    expect(() => normalizeAsrPayload([])).toThrow(TranscriptionError);
    try {
      normalizeAsrPayload(null);
    } catch (error) {
      expect((error as TranscriptionError).transient).toBe(false);
    }
  });

  it("throws when segments is missing or entirely invalid", () => {
    expect(() => normalizeAsrPayload({ language: "en" })).toThrow(/segments array/);
    expect(() => normalizeAsrPayload({ segments: [] })).toThrow(/no valid segments/);
    expect(() => normalizeAsrPayload({ segments: [{ start: 0, end: 0, text: "x" }] })).toThrow(
      /no valid segments/,
    );
  });

  it("fails closed when a segment violates the contract after normalization", () => {
    // Length limits are not enforced by the normalizer, so an over-long
    // language tag must be caught by the schema (fail-closed).
    expect(() =>
      normalizeAsrPayload({
        segments: [{ start: 0, end: 1, text: "ok", language: "x".repeat(40) }],
      }),
    ).toThrow(/contract validation/);
  });
});

describe("OpenAiCompatibleTranscriptionProvider", () => {
  const ORIGINAL_ENV = { ...process.env };
  const AUDIO_PATH = join(tmpdir(), `spikeclip-asr-test-${process.pid}.wav`);

  beforeAll(async () => {
    await writeFile(AUDIO_PATH, Buffer.from("RIFFfake"));
  });

  afterAll(async () => {
    await unlink(AUDIO_PATH).catch(() => undefined);
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    jest.restoreAllMocks();
  });

  function withAsrEnv(overrides: Record<string, string | undefined>): void {
    delete process.env.ASR_API_KEY;
    delete process.env.ASR_API_URL;
    delete process.env.ASR_MODEL;
    delete process.env.ASR_TIMEOUT_MS;
    for (const [key, value] of Object.entries(overrides)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }

  it("is unavailable without ASR_API_KEY", () => {
    withAsrEnv({});
    expect(new OpenAiCompatibleTranscriptionProvider().isAvailable()).toBe(false);
  });

  it("is available with ASR_API_KEY", () => {
    withAsrEnv({ ASR_API_KEY: "test-key" });
    expect(new OpenAiCompatibleTranscriptionProvider().isAvailable()).toBe(true);
  });

  it("rejects transcription with an actionable unavailable error before any network call", async () => {
    withAsrEnv({});
    const provider = new OpenAiCompatibleTranscriptionProvider();
    const fetchSpy = jest.spyOn(globalThis, "fetch");
    await expect(provider.transcribe({ audioPath: AUDIO_PATH })).rejects.toBeInstanceOf(
      TranscriptionUnavailableError,
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("never includes the API key in thrown errors", async () => {
    withAsrEnv({ ASR_API_KEY: "super-secret-key-123" });
    const provider = new OpenAiCompatibleTranscriptionProvider();
    jest.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: false,
      status: 401,
      text: async () => `{"error":"invalid api key: super-secret-key-123"}`,
    } as Response);

    const error = await provider.transcribe({ audioPath: AUDIO_PATH }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TranscriptionError);
    expect((error as Error).message).not.toContain("super-secret-key-123");
    expect((error as TranscriptionError).transient).toBe(false);
  });

  it("classifies 429 and 5xx as transient and other 4xx as permanent", async () => {
    withAsrEnv({ ASR_API_KEY: "k" });
    const provider = new OpenAiCompatibleTranscriptionProvider();

    jest.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: false,
      status: 429,
      text: async () => "rate limited",
    } as Response);
    const tooMany = await provider.transcribe({ audioPath: AUDIO_PATH }).catch((e: unknown) => e);
    expect((tooMany as TranscriptionError).transient).toBe(true);

    jest.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: false,
      status: 503,
      text: async () => "unavailable",
    } as Response);
    const serverErr = await provider.transcribe({ audioPath: AUDIO_PATH }).catch((e: unknown) => e);
    expect((serverErr as TranscriptionError).transient).toBe(true);

    jest.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: false,
      status: 400,
      text: async () => "bad file",
    } as Response);
    const badReq = await provider.transcribe({ audioPath: AUDIO_PATH }).catch((e: unknown) => e);
    expect((badReq as TranscriptionError).transient).toBe(false);
  });

  it("normalizes a successful response and stamps provider/model provenance", async () => {
    withAsrEnv({ ASR_API_KEY: "k", ASR_MODEL: "whisper-large-3" });
    const provider = new OpenAiCompatibleTranscriptionProvider();
    jest.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        language: "ar",
        segments: [{ start: 0, end: 1, text: "أهلا" }],
      }),
    } as Response);

    const outcome = await provider.transcribe({ audioPath: AUDIO_PATH });
    expect(outcome.provider).toBe("openai-compatible");
    expect(outcome.model).toBe("whisper-large-3");
    expect(outcome.language).toBe("ar");
    expect(outcome.segments[0]?.direction).toBe("rtl");
  });

  it("sends verbose_json and word_timestamps on the wire", async () => {
    withAsrEnv({ ASR_API_KEY: "k" });
    const provider = new OpenAiCompatibleTranscriptionProvider();
    const fetchSpy = jest.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ segments: [{ start: 0, end: 1, text: "hi" }] }),
    } as Response);

    await provider.transcribe({ audioPath: AUDIO_PATH });
    const [, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    const form = init.body as FormData;
    expect(form.get("response_format")).toBe("verbose_json");
    expect(form.get("word_timestamps")).toBe("true");
    expect(form.get("model")).toBeTruthy();
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer k");
  });

  it("treats a non-JSON success body as a permanent error", async () => {
    withAsrEnv({ ASR_API_KEY: "k" });
    const provider = new OpenAiCompatibleTranscriptionProvider();
    jest.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      json: async (): Promise<unknown> => {
        throw new Error("invalid json");
      },
    } as unknown as Response);

    const error = await provider.transcribe({ audioPath: AUDIO_PATH }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TranscriptionError);
    expect((error as TranscriptionError).transient).toBe(false);
    expect((error as Error).message).toMatch(/not valid JSON/);
  });
});
