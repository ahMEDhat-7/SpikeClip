import type { TranscriptionResult } from "@spikeclip/shared";

export const TRANSCRIPTION_PROVIDER = "TRANSCRIPTION_PROVIDER";

export interface TranscribeInput {
  /** Local path to an audio file (WAV 16 kHz mono, produced by FFmpeg). */
  audioPath: string;
  /** BCP-47 hint when the caller already knows the source language. */
  languageHint?: string;
}

/** Result plus the provenance that gets persisted on the ContentMap row. */
export interface TranscriptionOutcome extends TranscriptionResult {
  provider: string;
  model: string;
}

/**
 * Failure classification: transient errors may be retried by the queue;
 * permanent ones (unavailable provider, contract violations) must not be.
 */
export class TranscriptionError extends Error {
  constructor(
    message: string,
    readonly transient: boolean,
  ) {
    super(message);
    this.name = "TranscriptionError";
  }
}

/** ASR is not configured (e.g. ASR_API_KEY unset) — actionable, permanent. */
export class TranscriptionUnavailableError extends TranscriptionError {
  constructor(message: string) {
    super(message, false);
    this.name = "TranscriptionUnavailableError";
  }
}

/**
 * Port for Stage 04 audio-track transcription (docs/AI-ENGINE.md §Provider
 * interfaces). The adapter validates and normalizes provider output into
 * `TranscriptionResult` — callers never see raw provider payloads.
 */
export interface TranscriptionProvider {
  /** Stable identifier stored as ContentMap.provider provenance. */
  readonly providerId: string;
  /** False when configuration is missing; the worker fails fast with advice. */
  isAvailable(): boolean;
  transcribe(input: TranscribeInput): Promise<TranscriptionOutcome>;
}
