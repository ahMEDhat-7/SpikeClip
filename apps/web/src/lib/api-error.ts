import { redirectToLoginOnUnauthorized } from "@/lib/callback-url";

export interface ApiErrorOptions {
  readonly redirectOnUnauthorized?: boolean;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string | null;
  readonly retryable: boolean;

  constructor(message: string, status: number, code: string | null = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.retryable = status === 408 || status === 425 || status === 429 || status >= 500;
  }
}

interface ApiErrorBody {
  readonly message?: unknown;
  readonly detail?: unknown;
  readonly code?: unknown;
  readonly error?: unknown;
}

const STATUS_MESSAGES: Readonly<Record<number, string>> = {
  400: "Some of the submitted information is invalid. Check it and try again.",
  401: "Your session has expired. Sign in again to continue.",
  403: "You do not have permission to perform this action.",
  404: "The requested item could not be found.",
  409: "This item changed while you were working. Refresh and try again.",
  413: "The selected file is too large.",
  422: "The request could not be processed. Check the supplied information.",
  429: "Too many requests. Please wait a moment and try again.",
  502: "The service is temporarily unavailable. Please try again shortly.",
  503: "The service is temporarily unavailable. Please try again shortly.",
  504: "The service took too long to respond. Please try again.",
};

function isSafeMessage(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 500;
}

/** Convert API problem responses into a consistent, UI-safe error contract. */
export async function throwApiError(
  response: Response,
  fallback: string,
  options: ApiErrorOptions = {},
): Promise<never> {
  const body = (await response.json().catch(() => null)) as ApiErrorBody | null;
  const serverMessage = isSafeMessage(body?.detail)
    ? body.detail
    : isSafeMessage(body?.message)
      ? body.message
      : null;
  const message = serverMessage ?? STATUS_MESSAGES[response.status] ?? fallback;
  const code = typeof body?.code === "string" && body.code.length <= 100 ? body.code : null;

  if (
    response.status === 401 &&
    options.redirectOnUnauthorized &&
    typeof window !== "undefined"
  ) {
    redirectToLoginOnUnauthorized(window.location.pathname);
  }

  throw new ApiError(message, response.status, code);
}
