import { ArgumentsHost, HttpException, HttpStatus } from "@nestjs/common";
import { GlobalExceptionFilter } from "../exception.filter";
import { BudgetExceededError } from "../../../domain/exceptions/budget-exceeded.exception";
import { JobNotFoundException } from "../../../domain/exceptions/job-not-found.exception";

/** Minimal express-shaped host for the global filter (C3c). */
function host(): { host: ArgumentsHost; res: Record<string, unknown> } {
  const res = {
    statusCode: 0,
    body: undefined as unknown,
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(payload: unknown) {
      res.body = payload;
      return res;
    },
  };
  const req = { method: "POST", url: "/projects/p/transcribe" };
  const ctx = { getRequest: () => req, getResponse: () => res };
  return {
    host: { switchToHttp: () => ctx } as unknown as ArgumentsHost,
    res: res as unknown as Record<string, unknown>,
  };
}

describe("GlobalExceptionFilter (C3c budget denial)", () => {
  const filter = new GlobalExceptionFilter();

  it("maps BudgetExceededError to 402 with a user-safe message", () => {
    const h = host();
    filter.catch(new BudgetExceededError("over-budget"), h.host);

    expect(h.res.statusCode).toBe(402);
    const body = h.res.body as { statusCode: number; message: string };
    expect(body.statusCode).toBe(402);
    expect(body.message).toBe(new BudgetExceededError("over-budget").message);
    expect(body.message).not.toContain("MAX_MONTHLY_COST_USD");
    expect(body.message).not.toContain("SELECT");
  });

  it("denies with 402 for a misconfigured or unreadable cap too", () => {
    for (const reason of ["misconfigured", "usage-unavailable"] as const) {
      const h = host();
      filter.catch(new BudgetExceededError(reason), h.host);
      expect(h.res.statusCode).toBe(402);
      expect((h.res.body as { message: string }).message).toBe(
        new BudgetExceededError(reason).message,
      );
    }
  });

  it("keeps other domain and HTTP errors on their existing statuses", () => {
    const job = host();
    filter.catch(new JobNotFoundException("job-1"), job.host);
    expect(job.res.statusCode).toBe(404);

    const http = host();
    filter.catch(new HttpException("nope", HttpStatus.NOT_FOUND), http.host);
    expect(http.res.statusCode).toBe(404);
  });
});
