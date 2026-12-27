/**
 * Source duration parsing and formatting (C3, PRD §16 "3 hours max source").
 *
 * Source durations arrive in two shapes and both must be handled:
 *  - YouTube Data API `contentDetails.duration` → ISO 8601 ("PT1H2M30S");
 *  - internal persisted duration values → seconds (number or numeric string).
 *
 * The parser is pure domain logic (no provider imports) so validation,
 * acquisition and tests share exactly one interpretation of "how long is
 * this source". `null` means "unknown/unparseable" — callers must treat
 * unknown duration as "cannot validate", never as "zero".
 */

/** ISO 8601 duration (YouTube flavour): PnDTnHnMnS, e.g. "PT1H2M30S". */
const ISO_8601_DURATION =
  /^P(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/;

/**
 * Parse a source duration into whole seconds.
 *
 * Accepts ISO 8601 strings, seconds as number or numeric string.
 * Returns `null` for anything unparseable (including empty/zero-length
 * components like "PT" or "P"), so callers can distinguish "unknown"
 * from a genuine 0-second value.
 */
export function parseSourceDuration(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;

  if (typeof value === "number") {
    return Number.isFinite(value) && value >= 0 ? Math.round(value) : null;
  }

  const trimmed = value.trim();
  if (trimmed === "") return null;

  const iso = ISO_8601_DURATION.exec(trimmed);
  if (iso !== null) {
    const [, days, hours, minutes, seconds] = iso;
    if (days === undefined && hours === undefined && minutes === undefined && seconds === undefined) {
      return null; // "P" / "PT" carry no components
    }
    const total =
      (days !== undefined ? Number(days) : 0) * 86_400 +
      (hours !== undefined ? Number(hours) : 0) * 3_600 +
      (minutes !== undefined ? Number(minutes) : 0) * 60 +
      (seconds !== undefined ? Number(seconds) : 0);
    return Math.round(total);
  }

  const numeric = Number(trimmed);
  if (Number.isFinite(numeric) && numeric >= 0) return Math.round(numeric);
  return null;
}

/** Human duration for actionable error messages: "4h 12m", "45m", "30s". */
export function formatDurationHuman(totalSeconds: number): string {
  const seconds = Math.max(0, Math.round(totalSeconds));
  const hours = Math.floor(seconds / 3_600);
  const minutes = Math.floor((seconds % 3_600) / 60);
  const rest = seconds % 60;
  if (hours > 0) return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  if (minutes > 0) return rest > 0 ? `${minutes}m ${rest}s` : `${minutes}m`;
  return `${rest}s`;
}
