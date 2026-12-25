import { ArgumentsHost, HttpException, HttpStatus } from "@nestjs/common";
import { ThrottlerException } from "@nestjs/throttler";
import type { NextFunction, Request, Response } from "express";
import { asciiFilenameFallback, encodeContentDisposition, isSafeFilename, rfc5987Value, toSingleString } from "../v1-filename";
import {
  resolveTtlSeconds,
  V1RenderDownloadSigner,
  V1_DEFAULT_DOWNLOAD_TTL_SEC,
} from "../v1-render-download-signer";
import { v1BodyCapMiddleware, V1_MAX_BODY_BYTES } from "../v1-body-cap.middleware";
import { V1ProblemDetailsFilter } from "../v1-problem-details.filter";
import { V1ApiException, V1_CODE_STATUS, type V1ProblemCode } from "../v1-exceptions";
import { BudgetExceededError } from "../../../domain/exceptions/budget-exceeded.exception";

describe("v1 filename encoder (TECH-11)", () => {
  it("rejects CRLF, NUL, quote and control chars", () => {
    expect(isSafeFilename("ok.mp4")).toBe(true);
    expect(isSafeFilename("bad\r\nX-Injected: 1")).toBe(false);
    expect(isSafeFilename("bad\u0000name")).toBe(false);
    expect(isSafeFilename('bad"name')).toBe(false);
    expect(isSafeFilename("bad\u0001name")).toBe(false);
  });

  it("always emits an ASCII fallback", () => {
    expect(asciiFilenameFallback("clip.mp4")).toBe("clip.mp4");
    expect(asciiFilenameFallback("مرحبا")).toBe("download.bin");
    expect(asciiFilenameFallback("a b.mp4")).toBe("ab.mp4");
  });

  it("round-trips Arabic via RFC 5987 percent-encoding", () => {
    const ar = "مقطع-عربي.mp4";
    const header = encodeContentDisposition(ar);
    expect(header).toMatch(/filename="[A-Za-z0-9._-]+"/);
    expect(header).toContain(`filename*=UTF-8''${rfc5987Value(ar)}`);
    const decoded = decodeURIComponent(rfc5987Value(ar));
    expect(decoded).toBe(ar);
    expect(encodeContentDisposition("مرحبا")).toContain('filename="download.bin"');
  });

  it("keeps attr-chars verbatim", () => {
    expect(rfc5987Value("clip_1-2.mp4")).toBe("clip_1-2.mp4");
  });

  describe("toSingleString (query param may be array or string — CodeQL type confusion)", () => {
    it("passes a scalar through", () => {
      expect(toSingleString("clip.mp4")).toBe("clip.mp4");
    });
    it("returns undefined for undefined/null", () => {
      expect(toSingleString(undefined)).toBeUndefined();
      expect(toSingleString(null)).toBeUndefined();
    });
    it("takes the first value of an array (repeated ?name=…)", () => {
      expect(toSingleString(["a.mp4", "b.mp4"])).toBe("a.mp4");
    });
    it("returns undefined for an empty array (?name=)", () => {
      expect(toSingleString([])).toBeUndefined();
    });
  });
});

describe("v1 download signer (C-15/TECH-16)", () => {
  const signer = new V1RenderDownloadSigner(() => "test-signing-secret");

  it("defaults to 60 s and clamps [30,300]", () => {
    expect(V1_DEFAULT_DOWNLOAD_TTL_SEC).toBe(60);
    expect(resolveTtlSeconds(undefined)).toBe(60);
    expect(resolveTtlSeconds("10")).toBe(30);
    expect(resolveTtlSeconds("9999")).toBe(300);
    expect(resolveTtlSeconds("90")).toBe(90);
  });

  it("issues and verifies a signature", () => {
    const signed = signer.issue("render-1", "clip.mp4");
    expect(signed.url).toContain("/api/v1/renders/render-1/file?");
    expect(signed.signature).toMatch(/^[a-f0-9]{32}$/);
    const verdict = signer.verify("render-1", String(signed.expires), signed.signature);
    expect(verdict.ok).toBe(true);
  });

  it("rejects expired and tampered URLs", () => {
    expect(signer.verify("render-1", String(Math.floor(Date.now() / 1000) - 10), "deadbeef").kind).toBe("expired");
    expect(signer.verify("render-1", "not-a-number", "deadbeef").kind).toBe("invalid");
    const signed = signer.issue("render-1", "clip.mp4");
    expect(signer.verify("render-1", String(signed.expires), "0".repeat(32)).kind).toBe("invalid");
    expect(signer.verify("render-2", String(signed.expires), signed.signature).kind).toBe("invalid");
  });
});

describe("v1 body cap middleware (D1)", () => {
  function run(path: string, contentLength: number | undefined): { status?: number; next: boolean } {
    let status: number | undefined;
    let next = false;
    const req = {
      originalUrl: path,
      headers: contentLength === undefined ? {} : { "content-length": String(contentLength) },
      header: () => undefined,
    } as unknown as Request;
    const res = {
      setHeader: () => undefined,
      status: (s: number) => {
        status = s;
        return { set: () => ({ json: () => undefined }), json: () => undefined } as unknown as Response;
      },
    } as unknown as Response;
    v1BodyCapMiddleware(req, res, (() => { next = true; }) as NextFunction);
    return { status, next };
  }

  it("rejects >1 MiB v1 bodies with 413 before parsing", () => {
    const r = run("/api/v1/clips/c1/edits", V1_MAX_BODY_BYTES + 1);
    expect(r.status).toBe(413);
    expect(r.next).toBe(false);
  });

  it("allows at-limit and non-v1 paths", () => {
    expect(run("/api/v1/clips/c1/edits", V1_MAX_BODY_BYTES).next).toBe(true);
    expect(run("/api/clips/anything", V1_MAX_BODY_BYTES * 10).next).toBe(true);
    expect(run("/api/v1/clips/c1/edits", undefined).next).toBe(true);
  });
});

describe("v1 problem-details filter (C-17)", () => {
  const filter = new V1ProblemDetailsFilter();

  function host(): { host: ArgumentsHost; res: Record<string, unknown> } {
    const headers: Record<string, string> = {};
    const res = {
      headersSent: false,
      headers,
      setHeader: (k: string, v: string) => { headers[k] = v; },
      set: () => res,
      status: (s: number) => { res.statusCode = s; return res; },
      json: (b: unknown) => { res.body = b; return res; },
      statusCode: 0,
      body: undefined as unknown,
    };
    const req = { method: "POST", url: "/api/v1/clips/c1/edits", header: () => undefined };
    const ctx = {
      getRequest: () => req,
      getResponse: () => res,
    };
    return {
      host: { switchToHttp: () => ctx } as unknown as ArgumentsHost,
      res: res as unknown as Record<string, unknown>,
    };
  }

  it("emits RFC 9457 body with closed code and traceId", () => {
    const h = host();
    filter.catch(new V1ApiException("REVISION_CONFLICT", "Revision conflict."), h.host);
    const body = h.res.body as Record<string, unknown>;
    expect(body).toMatchObject({
      type: "about:blank",
      status: 409,
      code: "REVISION_CONFLICT",
      detail: "Revision conflict.",
    });
    expect(typeof body.traceId).toBe("string");
    expect((h.res as { headers: Record<string, string> }).headers["x-trace-id"]).toBe(body.traceId);
  });

  it("sanitizes paths/URLs and adds Retry-After for rate limiting", () => {
    const h = host();
    filter.catch(new ThrottlerException(), h.host);
    expect((h.res as { statusCode: number }).statusCode).toBe(429);
    expect((h.res.body as Record<string, unknown>).code).toBe("RATE_LIMITED");
    expect((h.res as { headers: Record<string, string> }).headers["Retry-After"]).toBe("60");

    const h2 = host();
    filter.catch(new V1ApiException("INVALID_COMMAND", "bad /var/secret/path https://x.local/sig?sig=abc"), h2.host);
    const detail = (h2.res.body as { detail: string }).detail;
    expect(detail).not.toContain("/var/secret/path");
    expect(detail).not.toContain("https://x.local");
  });

  it("maps guard HttpExceptions into a closed code", () => {
    const h = host();
    filter.catch(new HttpException("nope", HttpStatus.FORBIDDEN), h.host);
    expect((h.res.body as { code: string }).code).toBe("INTERNAL");
    expect((h.res as { statusCode: number }).statusCode).toBe(403);
  });

  it("keeps every closed code to its fixed status", () => {
    const codes = Object.keys(V1_CODE_STATUS) as V1ProblemCode[];
    expect(codes).toHaveLength(21);
    for (const code of codes) {
      const h = host();
      filter.catch(new V1ApiException(code, "detail"), h.host);
      expect((h.res as { statusCode: number }).statusCode).toBe(V1_CODE_STATUS[code]);
      expect((h.res.body as { code: string }).code).toBe(code);
    }
  });

  it("maps BudgetExceededError to 402 with the closed BUDGET_EXCEEDED code (C3c)", () => {
    const h = host();
    filter.catch(new BudgetExceededError("over-budget"), h.host);

    expect((h.res as { statusCode: number }).statusCode).toBe(402);
    const body = h.res.body as { code: string; title: string; detail: string };
    expect(body.code).toBe("BUDGET_EXCEEDED");
    expect(body.title).toBe("Payment required");
    expect(body.detail).toBe(new BudgetExceededError("over-budget").message);
    // The cap is an operator setting: never echoed back to a client.
    expect(body.detail).not.toContain("MAX_MONTHLY_COST_USD");
  });

  it("maps a bare 402 HttpException onto the closed budget code", () => {
    const h = host();
    filter.catch(new HttpException("Payment required", 402), h.host);
    expect((h.res as { statusCode: number }).statusCode).toBe(402);
    expect((h.res.body as { code: string }).code).toBe("BUDGET_EXCEEDED");
  });
});
