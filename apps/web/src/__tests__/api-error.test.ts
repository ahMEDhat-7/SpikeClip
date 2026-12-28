import { ApiError, throwApiError } from "@/lib/api-error";

describe("throwApiError", () => {
  it("normalizes status, stable code and retryability", async () => {
    const response = new Response(JSON.stringify({ detail: "Quota is exhausted.", code: "BUDGET_EXCEEDED" }), {
      status: 429,
      headers: { "Content-Type": "application/json" },
    });

    await expect(throwApiError(response, "Fallback")).rejects.toMatchObject({
      name: "ApiError",
      message: "Quota is exhausted.",
      status: 429,
      code: "BUDGET_EXCEEDED",
      retryable: true,
    });
  });

  it("uses safe status messages when the body is malformed", async () => {
    const response = new Response("not-json", { status: 403 });
    try {
      await throwApiError(response, "Fallback");
      throw new Error("Expected API error");
    } catch (error) {
      expect(error).toBeInstanceOf(ApiError);
      expect(error).toMatchObject({
        message: "You do not have permission to perform this action.",
        status: 403,
        retryable: false,
      });
    }
  });

  it("does not expose oversized server messages", async () => {
    const response = new Response(JSON.stringify({ message: "x".repeat(501) }), { status: 500 });
    await expect(throwApiError(response, "Safe fallback")).rejects.toMatchObject({
      message: "Safe fallback",
      status: 500,
      retryable: true,
    });
  });
});
