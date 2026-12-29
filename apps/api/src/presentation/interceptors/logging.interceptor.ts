import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
  Logger,
} from "@nestjs/common";
import { Observable, finalize } from "rxjs";

type HttpRequestForLogging = {
  method?: string;
  route?: { path?: string };
  path?: string;
  originalUrl?: string;
  url?: string;
};

type HttpResponseForLogging = {
  statusCode?: number;
};

@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  private readonly logger = new Logger("HTTP");

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<HttpRequestForLogging>();
    const response = context.switchToHttp().getResponse<HttpResponseForLogging>();
    const method = request.method ?? "UNKNOWN";
    // Prefer Express' matched route template. Fall back to pathname only;
    // never log query strings because signed URLs and OAuth parameters can
    // contain credentials or bearer-like values.
    const route = request.route?.path ?? request.path ?? this.pathname(request.originalUrl ?? request.url);
    const startedAt = Date.now();

    return next.handle().pipe(
      finalize(() => {
        const elapsedMs = Date.now() - startedAt;
        const statusCode = response.statusCode ?? 500;
        const message = `${method} ${route} ${statusCode} ${elapsedMs}ms`;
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
