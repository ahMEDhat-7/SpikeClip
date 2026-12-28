import { renderWithIntl } from "./test-utils";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { PipelineRunPanel } from "@/presentation/components/projects/PipelineRunPanel";
import { usePipelineRuns } from "@/application/hooks/use-pipeline-runs";
import type { PipelineRunView } from "@/domain/ports/project-api.port";

/**
 * S-C (C5) — pipeline progress screen: stage rail rendering, start/cancel
 * wiring and the rights-confirmed source filter. The hook is mocked; the API
 * contract itself is covered by the S-B e2e suite.
 */

jest.mock("@/application/hooks/use-pipeline-runs", () => ({
  usePipelineRuns: jest.fn(),
}));

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
}));

const mockedHook = usePipelineRuns as jest.MockedFunction<typeof usePipelineRuns>;

function makeRun(overrides: Partial<PipelineRunView> = {}): PipelineRunView {
  return {
    id: "run-1111-2222",
    projectId: "proj-1",
    sourceId: "source-1",
    mode: "assisted",
    status: "running",
    currentStage: "content-understanding",
    errorMessage: null,
    settings: {},
    createdAt: "2026-12-20T10:00:00.000Z",
    startedAt: "2026-12-20T10:00:01.000Z",
    completedAt: null,
    stages: [
      {
        stage: "acquisition",
        order: 1,
        status: "completed",
        attempts: 1,
        errorMessage: null,
        startedAt: null,
        completedAt: null,
        durationMs: 1000,
        artifact: null,
      },
      {
        stage: "content-understanding",
        order: 3,
        status: "running",
        attempts: 2,
        errorMessage: null,
        startedAt: null,
        completedAt: null,
        durationMs: null,
        artifact: null,
      },
      {
        stage: "export",
        order: 11,
        status: "failed",
        attempts: 1,
        errorMessage: "packaging exploded",
        startedAt: null,
        completedAt: null,
        durationMs: null,
        artifact: null,
      },
    ],
    ...overrides,
  };
}

const sources = [
  { id: "source-1", title: "Owned video", youtubeUrl: "https://youtu.be/a", rightsConfirmed: true, mediaStatus: "available" },
  { id: "source-2", title: "Unconfirmed", youtubeUrl: "https://youtu.be/b", rightsConfirmed: false, mediaStatus: "pending" },
];

function renderPanel(
  hook: Partial<ReturnType<typeof usePipelineRuns>> = {},
) {
  const defaults: ReturnType<typeof usePipelineRuns> = {
    runs: [],
    activeRun: null,
    loading: false,
    error: null,
    starting: false,
    cancelling: false,
    start: jest.fn(),
    cancel: jest.fn(),
    refresh: jest.fn(),
    ...hook,
  };
  mockedHook.mockReturnValue(defaults);
  renderWithIntl(<PipelineRunPanel projectId="proj-1" sources={sources} />);
  return defaults;
}

describe("PipelineRunPanel (S-C C5)", () => {
  it("shows an empty state before any run exists", () => {
    renderPanel();
    expect(screen.getByText(/No runs yet/)).toBeInTheDocument();
  });

  it("only offers sources with confirmed rights and uploaded media", () => {
    renderPanel();
    const select = screen.getByRole("combobox");
    const options = Array.from(select.querySelectorAll("option"));
    expect(options.map((option) => option.textContent)).toEqual([
      "Select a source…",
      "Owned video",
    ]);
  });

  it("starts a run with the selected source and a per-click idempotency key", async () => {
    const start = jest.fn().mockResolvedValue(makeRun());
    renderPanel({ start });

    fireEvent.change(screen.getByRole("combobox"), { target: { value: "source-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Start pipeline run" }));

    await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    const body = start.mock.calls[0][0] as { sourceId: string; idempotencyKey?: string };
    expect(body.sourceId).toBe("source-1");
    expect(body.idempotencyKey).toContain("source-1");
  });

  it("preselects the only eligible source", () => {
    renderPanel();
    expect(screen.getByRole("combobox")).toHaveValue("source-1");
  });

  it("refuses to start without a selected source", () => {
    const start = jest.fn();
    renderPanel({ start });
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Start pipeline run" }));
    expect(start).not.toHaveBeenCalled();
  });

  it("renders the stage rail with status, attempts and failure detail", () => {
    renderPanel({ runs: [makeRun()] });
    expect(screen.getByTestId("pipeline-run")).toHaveAttribute("data-status", "running");
    expect(screen.getByTestId("stage-acquisition")).toHaveAttribute("data-status", "completed");
    expect(screen.getByTestId("stage-content-understanding")).toHaveAttribute("data-status", "running");
    expect(screen.getByText("attempt 2")).toBeInTheDocument();
    expect(screen.getByText("packaging exploded")).toBeInTheDocument();
    expect(screen.getByText(/1\/3 stages · Transcribe & understand/)).toBeInTheDocument();
  });

  it("offers cancel only for active runs", () => {
    const cancel = jest.fn();
    renderPanel({ runs: [makeRun()], cancel });
    fireEvent.click(screen.getByRole("button", { name: /Cancel run/ }));
    expect(cancel).toHaveBeenCalledWith("run-1111-2222");
  });

  it("refreshes project details when a run transitions from active to terminal", async () => {
    const onRunSettled = jest.fn();
    const activeRun = makeRun();
    const terminalRun = makeRun({ status: "completed", currentStage: null });
    mockedHook.mockReturnValue({
      runs: [activeRun],
      activeRun,
      loading: false,
      error: null,
      starting: false,
      cancelling: false,
      start: jest.fn(),
      cancel: jest.fn(),
      refresh: jest.fn(),
    });

    const view = renderWithIntl(
      <PipelineRunPanel projectId="proj-1" sources={sources} onRunSettled={onRunSettled} />,
    );

    mockedHook.mockReturnValue({
      runs: [terminalRun],
      activeRun: null,
      loading: false,
      error: null,
      starting: false,
      cancelling: false,
      start: jest.fn(),
      cancel: jest.fn(),
      refresh: jest.fn(),
    });
    view.rerender(
      <PipelineRunPanel projectId="proj-1" sources={sources} onRunSettled={onRunSettled} />,
    );

    await waitFor(() => expect(onRunSettled).toHaveBeenCalledTimes(1));
  });

  it("hides cancel for terminal runs", () => {
    renderPanel({ runs: [makeRun({ status: "completed", currentStage: null })] });
    expect(screen.queryByRole("button", { name: /Cancel run/ })).not.toBeInTheDocument();
  });

  it("surfaces hook errors", () => {
    renderPanel({ error: "HTTP 403" });
    expect(screen.getByRole("alert")).toHaveTextContent("HTTP 403");
  });
});
