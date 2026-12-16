import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { NextFunction, Request, Response } from "express";
import { MAX_UPLOAD_SIZE_BYTES, UPLOAD_MAX_SIZE_BYTES } from "@spikeclip/shared";
import { uploadCapMiddleware } from "../upload-cap.middleware";

/**
 * C3 — platform upload ceiling (PRD §16: "2 GiB max upload, enforced
 * server-side on every acquisition and upload path").
 *
 * 1. the middleware rejects an oversized declared Content-Length with the
 *    GlobalExceptionFilter envelope, without buffering;
 * 2. the invariant that every multipart endpoint sets a multer `fileSize`
 *    limit (so chunked uploads are bounded too) is enforced by reading the
 *    controllers — a new upload route that forgets `limits` fails here.
 */

function makeReq(contentLength?: string): Request {
  return {
    headers: contentLength === undefined ? {} : { "content-length": contentLength },
    originalUrl: "/api/projects/p1/clips/editor-export?x=1",
  } as unknown as Request;
}

function makeRes() {
  const res = {
    status: jest.fn().mockReturnThis(),
    json: jest.fn().mockReturnThis(),
  };
  return res as unknown as Response & { status: jest.Mock; json: jest.Mock };
}

describe("uploadCapMiddleware", () => {
  it("rejects a declared size above the 2 GiB ceiling with a 413 envelope", () => {
    const res = makeRes();
    const next = jest.fn();

    uploadCapMiddleware(makeReq(String(MAX_UPLOAD_SIZE_BYTES + 1)), res, next as NextFunction);

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(413);
    const body = res.json.mock.calls[0][0] as { statusCode: number; message: string };
    expect(body.statusCode).toBe(413);
    expect(body.message).toContain("2 GiB");
    expect(body.message).toContain("smaller file");
  });

  it("passes a request at or below the ceiling", () => {
    const res = makeRes();
    const next = jest.fn();

    uploadCapMiddleware(makeReq(String(MAX_UPLOAD_SIZE_BYTES)), res, next as NextFunction);
    uploadCapMiddleware(makeReq("1048576"), res, next as NextFunction);

    expect(next).toHaveBeenCalledTimes(2);
    expect(res.status).not.toHaveBeenCalled();
  });

  it("passes requests with no or non-numeric Content-Length (bounded by endpoint limits)", () => {
    const res = makeRes();
    const next = jest.fn();

    uploadCapMiddleware(makeReq(undefined), res, next as NextFunction);
    uploadCapMiddleware(makeReq("not-a-number"), res, next as NextFunction);

    expect(next).toHaveBeenCalledTimes(2);
    expect(res.status).not.toHaveBeenCalled();
  });
});

describe("upload limit invariants (C3)", () => {
  it("keeps the video product limit at or below the platform ceiling", () => {
    expect(UPLOAD_MAX_SIZE_BYTES).toBeLessThanOrEqual(MAX_UPLOAD_SIZE_BYTES);
  });

  it("every multipart endpoint declares a multer fileSize limit", () => {
    const controllers = [
      "studio/studio.controller.ts",
      "projects/clip.controller.ts",
      "music/music.controller.ts",
    ];
    for (const relative of controllers) {
      const source = readFileSync(join(__dirname, "..", relative), "utf8");
      const segments = source.split("FileInterceptor(").slice(1);
      expect(segments.length).toBeGreaterThan(0);
      for (const segment of segments) {
        // The options object starts right after the call; require a fileSize
        // limit inside it so a chunked upload is always bounded.
        expect(segment.slice(0, 600)).toContain("fileSize");
      }
    }
  });
});
