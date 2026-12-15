import { ZodType } from "zod";
import { BadRequestException } from "@nestjs/common";

/**
 * Parse untrusted input with a zod schema and surface failures as a 400 with
 * a single, human-readable reason (never a stack trace, never the raw issue
 * dump). Used wherever a request body or path segment carries user input —
 * the global ValidationPipe only handles class-validator DTOs, and several
 * controllers deliberately pass plain typed bodies.
 */
export function parseInput<T>(schema: ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    const issue = result.error.issues[0];
    if (issue === undefined) throw new BadRequestException("Invalid request");
    const path = issue.path.length > 0 ? issue.path.join(".") : "input";
    throw new BadRequestException(`${path}: ${issue.message}`);
  }
  return result.data;
}
