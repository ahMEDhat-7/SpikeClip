import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
  Logger,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { Observable, finalize } from "rxjs";

type HttpRequestForLogging = {
  method?: string;
  route?: { path?: string };
  path?: string;
  originalUrl?: string;
  url?: string;
  headers?: Record<string, unknown>;
};

type HttpResponseForLogging = {
  statusCode?: number;
  setHeader?: (name: string, value: string) => void;
};

@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  private readonly logger = new Logger("HTTP");

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<HttpRequestForLogging>();
    const response = context.switchToHttp().getResponse<HttpResponseForLogging>();
    const method = request.method ?? "UNKNOWN";
    const suppliedRequestId = request.headers?.["x-request-id"];
    const requestId = typeof suppliedRequestId === "string" && /^[A-Za-z0-9._-]{1,64}$/.test(suppliedRequestId) ? suppliedRequestId : randomUUID();
    response.setHeader?.("x-request-id", requestId);
    // Prefer Express' matched route template. Fall back to pathname only;
    // never log query strings because signed URLs and OAuth parameters can
    // contain credentials or bearer-like values.
    const route = request.route?.path ?? request.path ?? this.pathname(request.originalUrl ?? request.url);
    const startedAt = Date.now();

    return next.handle().pipe(
      finalize(() => {
        const elapsedMs = Date.now() - startedAt;
        const statusCode = response.statusCode ?? 500;
        const message = `requestId=${requestId} ${method} ${route} ${statusCode} ${elapsedMs}ms`;
        if (statusCode >= 500) this.logger.error(message);
        else if (statusCode >= 400) this.logger.warn(message);
        else this.logger.log(message);
      }),
    );
  }

  private pathname(value: string | undefined): string {
    if (!value) return "/";
    const queryIndex = value.indexOf("?");
    return queryIndex === -1 ? value : value.slice(0, queryIndex);
  }
}
