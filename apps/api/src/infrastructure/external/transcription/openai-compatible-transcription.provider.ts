import { Injectable, Logger } from "@nestjs/common";
import { openAsBlob } from "node:fs";
import { basename } from "node:path";
import {
  TranscriptionResultSchema,
  directionForLanguage,
  type TranscriptionResult,
} from "@spikeclip/shared";
import {
  TranscriptionError,
  TranscriptionUnavailableError,
  type TranscribeInput,
  type TranscriptionOutcome,
  type TranscriptionProvider,
} from "./transcription-provider.interface";

const DEFAULT_ASR_API_URL = "https://api.openai.com/v1";
const DEFAULT_ASR_MODEL = "whisper-1";
const DEFAULT_ASR_TIMEOUT_MS = 120_000;

/** Truncated + redacted excerpt of an error body — never log raw payloads. */
function describeErrorBody(body: string): string {
  return body
    .replace(/Bearer\s+[^\s"]+/gi, "Bearer [redacted]")
    .replace(/api[\s-_]?key["']?\s*[:=]\s*"?[^\s",}]+/gi, "api key: [redacted]")
    .slice(0, 300);
}

function asFiniteNumber(value: unknown): number | null {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function normalizeWords(raw: unknown): Array<{ start: number; end: number; text: string }> | undefined {
  if (!Array.isArray(raw)) return undefined;
  const words: Array<{ start: number; end: number; text: string }> = [];
  for (const entry of raw) {
    if (typeof entry !== "object" || entry === null) continue;
    const w = entry as Record<string, unknown>;
    // Providers disagree on field names: whisper uses `word`, others `text`.
    const text = typeof w.word === "string" ? w.word.trim() : typeof w.text === "string" ? w.text.trim() : "";
    const start = asFiniteNumber(w.start);
    const end = asFiniteNumber(w.end);
    if (text === "" || start === null || end === null || start < 0 || end < start) continue;
    words.push({ start, end, text });
  }
  return words.length > 0 ? words : undefined;
}

function normalizeSegment(raw: unknown, fallbackLanguage: string | undefined): unknown | null {
  if (typeof raw !== "object" || raw === null) return null;
  const s = raw as Record<string, unknown>;
  const start = asFiniteNumber(s.start);
  const end = asFiniteNumber(s.end);
  if (start === null || end === null || start < 0 || end <= start) return null;
  const text = typeof s.text === "string" ? s.text.trim() : "";
  if (text === "") return null;
  const language = typeof s.language === "string" && s.language.length >= 2 ? s.language : fallbackLanguage;
  const words = normalizeWords(s.words);
  const segment: Record<string, unknown> = {
    start,
    end,
    text,
    direction: directionForLanguage(language),
  };
  if (language !== undefined) segment.language = language;
  if (words !== undefined) segment.words = words;
  return segment;
}

/**
 * Structural normalization pass over an untrusted provider payload: coerce
 * numbers, trim text, drop individually-broken segments, fill direction from
 * language. The result is then enforced against `TranscriptionResultSchema`
 * (fail-closed on anything still invalid).
 */
export function normalizeAsrPayload(raw: unknown): TranscriptionResult {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new TranscriptionError("ASR response is not an object", false);
  }
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.segments)) {
    throw new TranscriptionError("ASR response is missing a segments array", false);
  }
  const language = typeof obj.language === "string" && obj.language.length >= 2 ? obj.language : undefined;
  const segments = obj.segments
    .map((entry) => normalizeSegment(entry, language))
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);
  if (segments.length === 0) {
    throw new TranscriptionError("ASR response contained no valid segments", false);
  }
  const candidate = { ...(language !== undefined ? { language } : {}), segments };
  const parsed = TranscriptionResultSchema.safeParse(candidate);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .slice(0, 3)
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new TranscriptionError(`ASR response failed contract validation (${issues})`, false);
  }
  return parsed.data;
}

/**
 * OpenAI-compatible `/audio/transcriptions` adapter (whisper-style
 * `verbose_json` + word timestamps). Configuration via env:
 *
 * - `ASR_API_URL`   base URL (default https://api.openai.com/v1)
 * - `ASR_MODEL`     model name (default whisper-1; overridable, not pinned)
 * - `ASR_API_KEY`   required to be available
 * - `ASR_TIMEOUT_MS` request timeout (default 120000)
 */
@Injectable()
export class OpenAiCompatibleTranscriptionProvider implements TranscriptionProvider {
  readonly providerId = "openai-compatible";
  private readonly logger = new Logger(OpenAiCompatibleTranscriptionProvider.name);
  private readonly apiUrl: string;
  private readonly model: string;
  private readonly apiKey: string | undefined;
  private readonly timeoutMs: number;

  constructor() {
    this.apiUrl = (process.env.ASR_API_URL?.trim() || DEFAULT_ASR_API_URL).replace(/\/+$/, "");
    this.model = process.env.ASR_MODEL?.trim() || DEFAULT_ASR_MODEL;
    this.apiKey = process.env.ASR_API_KEY?.trim() || undefined;
    const timeout = Number(process.env.ASR_TIMEOUT_MS ?? DEFAULT_ASR_TIMEOUT_MS);
    this.timeoutMs = Number.isFinite(timeout) && timeout > 0 ? timeout : DEFAULT_ASR_TIMEOUT_MS;
  }

  isAvailable(): boolean {
    return this.apiKey !== undefined;
  }

  async transcribe(input: TranscribeInput): Promise<TranscriptionOutcome> {
    if (!this.apiKey) {
      throw new TranscriptionUnavailableError(
        "ASR provider is not configured: set ASR_API_KEY (optionally ASR_API_URL / ASR_MODEL)",
      );
    }

    const form = new FormData();
    form.append("file", await openAsBlob(input.audioPath), basename(input.audioPath));
    form.append("model", this.model);
    form.append("response_format", "verbose_json");
    form.append("word_timestamps", "true");
    if (input.languageHint !== undefined) form.append("language", input.languageHint);

    let response: Response;
    try {
      response = await fetch(`${this.apiUrl}/audio/transcriptions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${this.apiKey}` },
        body: form,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "unknown network error";
      this.logger.warn(`ASR request failed before a response: ${message}`);
      throw new TranscriptionError(`ASR request failed: ${message}`, true);
    }

    if (!response.ok) {
      const body = await response.text().catch(() => "");
      const transient = response.status === 429 || response.status >= 500;
      throw new TranscriptionError(
        `ASR request failed with status ${response.status}: ${describeErrorBody(body)}`,
        transient,
      );
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new TranscriptionError("ASR response body is not valid JSON", false);
    }

    const result = normalizeAsrPayload(payload);
    return { ...result, provider: this.providerId, model: this.model };
  }
}
