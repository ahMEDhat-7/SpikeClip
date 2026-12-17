/**
 * M1-10 — v1 RFC 9457 problem-details filter (C-17).
 *
 * Applied ONLY to the v1 controllers via `@UseExceptionsFilter` on each
 * controller class (controller-level filters take precedence over the
 * global `GlobalExceptionFilter` only for those routes), so legacy routes
 * keep their existing error shape untouched.
 *
 * Body shape (§14.1): `{ type, title, status, detail, code, traceId,
 * errors? }`, `Content-Type: application/problem+json`.
 *
 * - `traceId`: read from incoming `x-request-id` else `crypto.randomUUID()`;
 *   set on the response header `x-trace-id` and returned in the body.
 * - `detail` is sanitized: no stderr, filesystem paths, storage keys or
 *   signed URLs (H-10, I-28).
 * - Closed `code` set (21 values); anything not recognised → `INTERNAL`.
 * - `ThrottlerException` → `RATE_LIMITED` + `Retry-After`.
 * - `BudgetExceededError` (C3c, PRD §16) → `BUDGET_EXCEEDED` + 402.
 */
import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from "@nestjs/common";
import { ThrottlerException } from "@nestjs/throttler";
import { Request, Response } from "express";
import { randomUUID } from "node:crypto";
import { BudgetExceededError } from "../../domain/exceptions/budget-exceeded.exception";
import {
  V1ApiException,
  V1ResourceNotFound,
  type V1FieldError,
  type V1ProblemCode,
} from "./v1-exceptions";

const CONTENT_TYPE = "application/problem+json";

/** Strip filesystem paths, URLs, signatures and raw payloads from detail. */
function sanitizeDetail(input: string): string {
  return input
    .replace(/https?:\/\/[^\s]+/g, "[url]")
    .replace(/[?&]sig=[a-f0-9]+/gi, "[sig]")
    .replace(/[/\\][^\s:"'<>]{3,}/g, "[path]")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .slice(0, 500);
}

interface ProblemBody {
  type: string;
  title: string;
  status: number;
  detail: string;
  code: V1ProblemCode;
  traceId: string;
  errors?: V1FieldError[];
}

const TITLES: Record<number, string> = {
  400: "Bad request",
  401: "Unauthorized",
  402: "Payment required",
  403: "Forbidden",
  404: "Not found",
  409: "Conflict",
  410: "Gone",
  413: "Payload too large",
  422: "Unprocessable content",
  429: "Too many requests",
  500: "Internal server error",
};

@Catch()
export class V1ProblemDetailsFilter implements ExceptionFilter {
  private readonly logger = new Logger(V1ProblemDetailsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const request = ctx.getRequest<Request>();
    const response = ctx.getResponse<Response>();

    const traceId: string =
      (typeof request.header("x-request-id") === "string"
        ? request.header("x-request-id")
        : "") || randomUUID();

    let status: number;
    let code: V1ProblemCode;
    let detail: string;
    let fieldErrors: readonly V1FieldError[] | undefined;
    let retryAfter = false;

    if (exception instanceof V1ApiException) {
      status = exception.status;
      code = exception.code;
      detail = sanitizeDetail(exception.message);
      fieldErrors = exception.fieldErrors;
      retryAfter = code === "RATE_LIMITED";
    } else if (exception instanceof V1ResourceNotFound) {
      // 404 without a closed code: `INTERNAL` is the only code fixed to
      // 404-adjacent semantics we may emit without leaking existence —
      // the spec's closed set has no generic 404 code (TECH-13: no
      // existence leak either way).
      status = HttpStatus.NOT_FOUND;
      code = this.codeForStatus(status);
      detail = sanitizeDetail(exception.message);
    } else if (exception instanceof BudgetExceededError) {
      // C3c — PRD §16 monthly cost cap: 402 with the closed code, so a
      // client can distinguish "over budget" from any other failure.
      status = HttpStatus.PAYMENT_REQUIRED;
      code = "BUDGET_EXCEEDED";
      detail = sanitizeDetail(exception.message);
    } else if (exception instanceof ThrottlerException) {
      status = HttpStatus.TOO_MANY_REQUESTS;
      code = "RATE_LIMITED";
      detail = "Rate limit exceeded. Please try again in a moment.";
      retryAfter = true;
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      code = this.codeForStatus(status);
      const raw = exception.getResponse();
      const message =
        typeof raw === "string"
          ? raw
          : ((raw as { message?: unknown }).message ?? exception.message);
      detail = sanitizeDetail(Array.isArray(message) ? String(message[0]) : String(message));
    } else if (exception instanceof Error) {
      status = HttpStatus.INTERNAL_SERVER_ERROR;
      code = "INTERNAL";
      detail = "Internal server error";
    } else {
      status = HttpStatus.INTERNAL_SERVER_ERROR;
      code = "INTERNAL";
      detail = "Internal server error";
    }

    this.logger.error(
      `${request.method} ${request.url} - ${status} ${code} traceId=${traceId}`,
      exception instanceof Error ? exception.stack : undefined,
    );

    if (!response.headersSent) {
      response.setHeader("x-trace-id", traceId);
      if (retryAfter) response.setHeader("Retry-After", "60");
      response.status(status).set("Content-Type", CONTENT_TYPE).json(this.body(status, code, detail, traceId, fieldErrors));
    }
  }

  private body(
    status: number,
    code: V1ProblemCode,
    detail: string,
    traceId: string,
    fieldErrors?: readonly V1FieldError[],
  ): ProblemBody {
    const doc: ProblemBody = {
      type: "about:blank",
      title: TITLES[status] ?? "Error",
      status,
      detail,
      code,
      traceId,
    };
    if (fieldErrors !== undefined && fieldErrors.length > 0) {
      doc.errors = fieldErrors.map((f) => ({ ...f }));
    }
    return doc;
  }

  /**
   * Status → code for exceptions not carrying a v1 code (guard failures,
   * Nest defaults). All 21 codes keep their fixed mapping; status 4xx/5xx
   * that no closed code owns map to the closest stable code so the body
   * always carries a closed-code value.
   */
  private codeForStatus(status: number): V1ProblemCode {
    switch (status) {
      case 400:
        return "INVALID_IDENTIFIER";
      case 401:
        return "INTERNAL";
      case 402:
        return "BUDGET_EXCEEDED";
      case 403:
        return "INTERNAL";
      case 404:
        return "INTERNAL";
      case 413:
        return "PAYLOAD_TOO_LARGE";
      case 429:
        return "RATE_LIMITED";
      case 409:
        return "INTERNAL";
      default:
        return status >= 400 && status < 500 ? "INTERNAL" : "INTERNAL";
    }
  }
}
