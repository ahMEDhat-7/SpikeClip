import { renderHook, act, waitFor } from "@testing-library/react";
import { useAuth, AuthProvider } from "@/application/hooks/use-auth";
import { useAuthApi } from "@/application/providers/api-provider";
import React from "react";

jest.mock("@/application/providers/api-provider", () => ({ useAuthApi: jest.fn() }));
const mockUseAuthApi = useAuthApi as jest.Mock;

// useAuth requires AuthProvider context. We can't use it standalone.
// This test validates the hook module exports correctly.

describe("useAuth", () => {
  it("exports useAuth function", () => {
    expect(typeof useAuth).toBe("function");
  });

  it("throws when used outside AuthProvider", () => {
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    const { result } = renderHook(() => {
      try {
        return useAuth();
      } catch (e) {
        return e;
      }
    });
    expect(result.current).toBeInstanceOf(Error);
    spy.mockRestore();
  });
});
