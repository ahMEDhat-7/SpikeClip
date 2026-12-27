import { renderWithIntl } from "./test-utils";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { ExportPackagesCard } from "@/presentation/components/projects/ExportPackagesCard";
import { ApiProvider } from "@/application/providers/api-provider";
import type { ExportPackageView } from "@/domain/ports/project-api.port";

/**
 * S-C (C7) — export package card: list/create/download wiring against the
 * `ProjectApiPort` (mocked at the fetch level so the real client runs).
 */

const listExports = jest.fn();
const createExport = jest.fn();
const downloadExport = jest.fn();

function jsonResponse(body: unknown, status = 200): Promise<Response> {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
  } as Response);
}

function makePackage(overrides: Partial<ExportPackageView> = {}): ExportPackageView {
  return {
    id: "exp-1234-5678",
    projectId: "proj-1",
    status: "ready",
    clipCount: 3,
    includedCount: 3,
    excludedCount: 0,
    bytes: 1024,
    errorMessage: null,
    attempt: 1,
    createdAt: "2026-12-20T10:00:00.000Z",
    completedAt: "2026-12-20T10:01:00.000Z",
    ...overrides,
  };
}

function renderCard(hasCompletedClips = true) {
  return renderWithIntl(
    <ApiProvider>
      <ExportPackagesCard projectId="proj-1" hasCompletedClips={hasCompletedClips} />
    </ApiProvider>,
  );
}

describe("ExportPackagesCard (S-C C7)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    global.fetch = jest.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/download")) return downloadExport();
      if (init?.method === "POST" && url.endsWith("/exports")) return createExport();
      if (url.endsWith("/exports")) return listExports();
      return jsonResponse({ error: "unexpected" }, 500);
    }) as jest.Mock;
  });

  it("lists packages with status and inclusion counts", async () => {
    listExports.mockReturnValue(jsonResponse([makePackage()]));
    renderCard();

    expect(await screen.findByTestId("export-package")).toHaveAttribute("data-status", "ready");
    expect(screen.getByText(/3\/3 clips included/)).toBeInTheDocument();
    expect(screen.getByText(/1\.0 KB/)).toBeInTheDocument();
  });

  it("shows an empty state when there are no packages", async () => {
    listExports.mockReturnValue(jsonResponse([]));
    renderCard();
    expect(await screen.findByText("No packages yet.")).toBeInTheDocument();
  });

  it("creates a package and refreshes the list", async () => {
    listExports.mockReturnValue(jsonResponse([]));
    createExport.mockReturnValue(jsonResponse(makePackage({ status: "queued" }), 201));

    renderCard();
    await screen.findByText("No packages yet.");

    fireEvent.click(screen.getByRole("button", { name: "Create export package" }));
    await waitFor(() => expect(createExport).toHaveBeenCalledTimes(1));
  });

  it("disables creation when the project has no completed renders", async () => {
    listExports.mockReturnValue(jsonResponse([]));
    renderCard(false);
    await screen.findByText("No packages yet.");
    expect(screen.getByRole("button", { name: "Create export package" })).toBeDisabled();
    expect(screen.getByText(/render at least one clip first/)).toBeInTheDocument();
  });

  it("opens the signed URL issued by the download route", async () => {
    listExports.mockReturnValue(jsonResponse([makePackage()]));
    downloadExport.mockReturnValue(jsonResponse({ url: "https://storage.example/zip?sig=x" }));
    const open = jest.fn();
    const originalOpen = window.open;
    window.open = open as unknown as typeof window.open;

    try {
      renderCard();
      fireEvent.click(await screen.findByRole("button", { name: /Download package/ }));
      await waitFor(() => expect(downloadExport).toHaveBeenCalledTimes(1));
      expect(open).toHaveBeenCalledWith(
        "https://storage.example/zip?sig=x",
        "_blank",
        "noopener,noreferrer",
      );
    } finally {
      window.open = originalOpen;
    }
  });

  it("offers no download button until the package is ready", async () => {
    listExports.mockReturnValue(jsonResponse([makePackage({ status: "queued" })]));
    renderCard();
    await screen.findByTestId("export-package");
    expect(screen.queryByRole("button", { name: /Download package/ })).not.toBeInTheDocument();
  });
});
